//! Structured metric paths shared between peer workers and the hub.
//! A literal key such as "FY.25" must never be parsed as two object keys.

use crate::MAX_VALUE_PII_DEPTH;
use serde_json::{Map, Value};
use std::fmt::Write;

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
