//! Metric validation and structured paths shared by the CLI and the hub.
//! A literal key such as "FY.25" must never be parsed as two object keys.

use crate::MAX_VALUE_PII_DEPTH;
use serde_json::{json, Map, Value};
use std::fmt::Write;

pub const CANONICAL_CHECKS: &[&str] = &[
    "bytes_digest",
    "deterministic_reproduction",
    "metric_tolerance",
    "neutrality_privacy",
];

pub const KNOWN_DISPUTE_VERDICTS: &[&str] = &[
    "dispute",
    "reject_false_positive",
    "needs_review",
    "flag_pii_or_legal",
];

fn metric_placeholder(key: &str, value: &Value, depth: usize) -> Value {
    if depth > MAX_VALUE_PII_DEPTH {
        return Value::Null;
    }
    match value {
        Value::Number(_) => json!("<number>"),
        Value::Bool(_) => json!("<true | false>"),
        Value::String(_) => json!(format!("<{key}>")),
        Value::Object(entries) => Value::Object(
            entries
                .iter()
                .map(|(k, v)| (k.clone(), metric_placeholder(k, v, depth + 1)))
                .collect(),
        ),
        Value::Array(items) => Value::Array(
            items
                .iter()
                .map(|v| metric_placeholder(key, v, depth + 1))
                .collect(),
        ),
        Value::Null => Value::Null,
    }
}

/// Shared prompts for manual verification and adjudication. The form
/// preserves the evidence structure without entering any observations.
pub fn peer_review_fields(metrics: Option<&Value>) -> Map<String, Value> {
    let checks: Map<String, Value> = CANONICAL_CHECKS
        .iter()
        .map(|key| ((*key).to_string(), json!("<pass | fail | unrecorded>")))
        .collect();
    let reproduced: Map<String, Value> = metrics
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(key, value)| (key.clone(), metric_placeholder(key, value, 1)))
        .collect();
    let mut fields = Map::new();
    fields.insert(
        "verdict".into(),
        json!(format!(
            "<confirm | {}>",
            KNOWN_DISPUTE_VERDICTS.join(" | ")
        )),
    );
    fields.insert("checks".into(), Value::Object(checks));
    fields.insert("reproduced_metrics".into(), Value::Object(reproduced));
    fields
}

/// Scan workload is a task metric. A task can emit many leads with overlapping
/// exposures, or carry no financial information at all.
pub fn reported_audited_inr(metrics: &Value, payload: &Value) -> Result<Option<f64>, String> {
    const MAX_AUDITED_INR: f64 = 1e14;
    let mut canonical = None;
    for raw in [metrics, payload]
        .into_iter()
        .filter_map(|src| src.get("monetary_audited_inr"))
        .filter(|v| !v.is_null())
    {
        let amount = raw.as_f64()
            .filter(|n| (0.0..=MAX_AUDITED_INR).contains(n))
            .ok_or_else(|| format!(
                "metrics.monetary_audited_inr must be a finite number within [0, {MAX_AUDITED_INR:.0}]."
            ))?;
        if canonical.is_some_and(|prior| prior != amount) {
            return Err(String::from(
                "Conflicting values for monetary_audited_inr and metrics.monetary_audited_inr.",
            ));
        }
        canonical = Some(amount);
    }
    Ok(canonical)
}

/// Legacy clients send totals at the top level, newer clients in metrics.
/// Validate both representations and persist the same values used to
/// increment counters. Catalog refreshes rebuild counts from these metrics.
pub fn normalize_clearance_metrics(
    metrics: &mut Value,
    payload: &Value,
) -> Result<(i64, f64), String> {
    // VB-M24: Bound unverified clearance totals per task.
    const MAX_CLEARED_COUNT: i64 = 100_000;
    let audited = reported_audited_inr(metrics, payload)?;
    let fields = metrics
        .as_object_mut()
        .ok_or_else(|| String::from("A clearance requires an object for metrics."))?;
    if let Some(amount) = audited {
        fields.insert("monetary_audited_inr".into(), json!(amount));
    }
    for key in [
        "records_scanned",
        "records_checked",
        "unevaluable_count",
        "cleared_count",
    ] {
        let mut canonical = None;
        for raw in [fields.get(key), payload.get(key)]
            .into_iter()
            .flatten()
            .filter(|v| !v.is_null())
        {
            let normalized = match key {
                "cleared_count" => {
                    let count = raw.as_i64()
                        .filter(|v| (1..=MAX_CLEARED_COUNT).contains(v))
                        .ok_or_else(|| format!(
                            "metrics.cleared_count must be a positive integer within [1, {MAX_CLEARED_COUNT}]."
                        ))?;
                    json!(count)
                }
                "unevaluable_count" => {
                    if crate::numbers::to_int_opt(Some(raw)) != Some(0) {
                        return Err(String::from(
                            "metrics.unevaluable_count must be 0 for a clearance. Release unevaluable records as unevaluable_source.",
                        ));
                    }
                    json!(0)
                }
                _ => {
                    let count = crate::numbers::to_int_opt(Some(raw))
                        .filter(|n| *n > 0)
                        .ok_or_else(|| format!(
                            "metrics.{key} must be a positive integer. Release empty records as content_not_found or unevaluable_source."
                        ))?;
                    json!(count)
                }
            };
            if canonical.as_ref().is_some_and(|prior| prior != &normalized) {
                return Err(format!("Conflicting values for {key} and metrics.{key}."));
            }
            canonical = Some(normalized);
        }
        if let Some(value) = canonical {
            fields.insert(key.to_owned(), value);
        }
    }
    Ok((
        fields
            .get("cleared_count")
            .and_then(Value::as_i64)
            .unwrap_or(1),
        audited.unwrap_or(0.0),
    ))
}

#[derive(Clone, Copy, Debug)]
enum Step<'a> {
    Field(&'a str),
    Index(usize),
}

#[derive(Debug)]
pub struct MetricLeaf<'a> {
    pub root: &'a str,
    steps: Vec<Step<'a>>,
    pub value: &'a Value,
}

impl MetricLeaf<'_> {
    pub fn is_nested(&self) -> bool {
        !self.steps.is_empty()
    }

    pub fn field_name(&self) -> Option<&str> {
        match self.steps.last() {
            Some(Step::Field(key)) => Some(key),
            Some(Step::Index(_)) => None,
            None => Some(self.root),
        }
    }

    pub fn lookup<'a>(&self, other: &'a Map<String, Value>) -> Option<&'a Value> {
        let mut value = other.get(self.root)?;
        for step in &self.steps {
            value = match *step {
                Step::Field(key) => value.as_object()?.get(key)?,
                Step::Index(i) => value.as_array()?.get(i)?,
            };
        }
        Some(value)
    }

    /// Only unambiguous paths can also appear in older flat review payloads.
    pub fn allows_flat_alias(&self) -> bool {
        let plain = |s: &str| !s.is_empty() && !s.contains(['.', '[', ']']);
        self.is_nested()
            && plain(self.root)
            && self.steps.iter().all(|step| match step {
                Step::Field(key) => plain(key),
                Step::Index(_) => true,
            })
    }

    pub fn label(&self) -> String {
        let mut label = self.root.to_owned();
        for step in &self.steps {
            match step {
                Step::Field(key) => {
                    label.push('.');
                    label.push_str(key);
                }
                Step::Index(i) => {
                    let _ = write!(label, "[{i}]");
                }
            }
        }
        label
    }
}

pub fn metric_leaves(metrics: &Map<String, Value>) -> Result<Vec<MetricLeaf<'_>>, &'static str> {
    fn visit<'a>(
        root: &'a str,
        value: &'a Value,
        steps: &mut Vec<Step<'a>>,
        out: &mut Vec<MetricLeaf<'a>>,
    ) -> Result<(), &'static str> {
        if steps.len() >= MAX_VALUE_PII_DEPTH {
            return Err("Metric nesting exceeds the supported depth");
        }
        match value {
            Value::Object(obj) => {
                for (key, child) in obj {
                    steps.push(Step::Field(key));
                    visit(root, child, steps, out)?;
                    steps.pop();
                }
            }
            Value::Array(items) => {
                for (i, child) in items.iter().enumerate() {
                    steps.push(Step::Index(i));
                    visit(root, child, steps, out)?;
                    steps.pop();
                }
            }
            _ => out.push(MetricLeaf {
                root,
                steps: steps.clone(),
                value,
            }),
        }
        Ok(())
    }

    let mut out = Vec::new();
    let mut steps = Vec::new();
    for (key, value) in metrics {
        visit(key, value, &mut steps, &mut out)?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn nested_metric_paths_distinguish_objects_indices_and_literal_delimiters() {
        let metrics = json!({"a":[{"b":1}], "a[0]":{"b":2}, "a[0].b":3, "":{"0":"empty key"}});
        let root = metrics.as_object().unwrap();
        let leaves = metric_leaves(root).unwrap();
        assert_eq!(leaves.len(), 4);
        assert_eq!(
            leaves
                .iter()
                .filter(|leaf| leaf.allows_flat_alias())
                .count(),
            1
        );
        for leaf in leaves {
            assert_eq!(leaf.lookup(root), Some(leaf.value));
        }
        let mut deep = json!(5);
        for _ in 0..MAX_VALUE_PII_DEPTH {
            deep = json!([deep]);
        }
        assert!(metric_leaves(json!({"too_deep":deep}).as_object().unwrap()).is_err());
    }
}
