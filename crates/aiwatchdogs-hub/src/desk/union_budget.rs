//! Resolve the UB1 comparison before using any derived amounts. An actuals
//! report can include a revised cut for context, even when the two differ.
use super::{round2, Value};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Comparison {
    Actual,
    Revised,
    Unknown,
}

pub(super) struct Shortfall {
    pub basis: Comparison,
    pub budget: Option<f64>,
    pub revised: Option<f64>,
    pub actual: Option<f64>,
    pub amount: Option<f64>,
    pub pct: Option<f64>,
}

impl Shortfall {
    pub fn from_metrics(m: &Value, rule: &str, stored_inr: f64) -> Self {
        use Comparison::*;
        // A canonical null is a withdrawal, even if a legacy alias survives.
        let value = |key: &str| m.get(key).or_else(|| m.get(format!("{key}_crore")));
        let number = |key: &str| {
            value(key)
                .and_then(Value::as_f64)
                .filter(|n| *n >= 0.0 && (n * 1e7).is_finite())
        };
        let comparison = m
            .get("compare")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let basis = match comparison.as_str() {
            "actual_vs_budget_estimate" | "actual" => Actual,
            "revised_vs_budget_estimate" | "revised" | "re_only" => Revised,
            _ if rule.starts_with("UB1-RE-") => Revised,
            _ if rule.starts_with("UB1-ACTUAL-") => Actual,
            _ if value("actual").is_some() || value("unspent").is_some() => Actual,
            _ if value("revised_estimate").is_some() || value("revised_cut").is_some() => Revised,
            _ => Unknown,
        };
        let budget = number("budget_estimate").filter(|v| *v > 0.0);
        let revised = number("revised_estimate");
        let actual = if basis == Actual {
            number("actual")
        } else {
            None
        };
        let comparison_amount = |measure: &str, gap: &str, observed: Option<f64>| {
            if (value("budget_estimate").is_some() && budget.is_none())
                || (value(measure).is_some() && observed.is_none())
                || (value(gap).is_some() && number(gap).is_none())
            {
                None
            } else if let (Some(be), Some(observed)) = (budget, observed) {
                Some(round2(be - observed))
            } else {
                number(gap)
            }
        };
        let has_figures = [
            "budget_estimate",
            "revised_estimate",
            "actual",
            "unspent",
            "revised_cut",
        ]
        .iter()
        .any(|key| value(key).is_some());
        let amount = match basis {
            _ if !has_figures => Some(stored_inr / 1e7),
            Actual => comparison_amount("actual", "unspent", actual),
            Revised => comparison_amount("revised_estimate", "revised_cut", revised),
            Unknown => None,
        }
        .filter(|n| n.is_finite() && *n > 0.0 && budget.is_none_or(|be| *n <= be));
        let pct = amount
            .and_then(|n| match (budget, basis) {
                (Some(be), _) => Some(round2(100.0 * n / be)),
                (_, Actual) => number("unspent_pct"),
                (_, Revised) => number("revised_cut_pct"),
                _ => None,
            })
            .filter(|v| *v <= 100.0);
        Self {
            basis,
            budget,
            revised,
            actual,
            amount,
            pct,
        }
    }
}

fn normalize_amounts(metrics: &mut serde_json::Map<String, Value>) {
    for key in [
        "budget_estimate",
        "actual",
        "revised_estimate",
        "unspent",
        "revised_cut",
    ] {
        if let Some(value) = metrics.remove(&format!("{key}_crore")) {
            metrics.entry(key).or_insert(value);
        }
    }
}

/// Merge corrected figures before recalculating their dependent amounts. An
/// explicit null removes evidence and must win over an older alias or result.
pub(super) fn merge_correction(
    current: &Value,
    update: &Value,
    rule: &str,
) -> (Value, Option<f64>) {
    let mut merged = current.as_object().cloned().unwrap_or_default();
    let mut patch = update.as_object().cloned().unwrap_or_default();
    normalize_amounts(&mut patch);
    let changed = |key: &str| patch.contains_key(key);
    let figures = [
        "budget_estimate",
        "revised_estimate",
        "actual",
        "unspent",
        "revised_cut",
    ];
    let changed_amount = figures.iter().any(|key| changed(key));
    if changed_amount {
        normalize_amounts(&mut merged);
        if !changed("rows_added") {
            merged.remove("rows_added");
        }
    }
    if changed("actual") && !changed("actual_printed") {
        merged.remove("actual_printed");
    }
    if changed("revised_estimate") && !changed("revised_printed") {
        merged.remove("revised_printed");
    }
    merged.extend(patch.clone());
    let budget = merged.get("budget_estimate").and_then(Value::as_f64);
    for (measure, gap, ratio) in [
        ("actual", "unspent", "unspent_pct"),
        ("revised_estimate", "revised_cut", "revised_cut_pct"),
    ] {
        let inputs = changed("budget_estimate") || changed(measure);
        if inputs && !changed(gap) {
            let amount = budget
                .zip(merged.get(measure).and_then(Value::as_f64))
                .map(|(be, observed)| be - observed)
                .filter(|diff| (diff * 1e7).is_finite());
            if let Some(amount) = amount {
                merged.insert(gap.to_string(), Value::from(round2(amount)));
            } else {
                merged.remove(gap);
            }
        }
        if (inputs || changed(gap)) && !changed(ratio) {
            let pct = budget
                .filter(|be| *be > 0.0)
                .zip(merged.get(gap).and_then(Value::as_f64))
                .map(|(be, diff)| 100.0 * (diff / be))
                .filter(|pct| (pct * 100.0).is_finite());
            if let Some(pct) = pct {
                merged.insert(ratio.to_string(), Value::from(round2(pct)));
            } else {
                merged.remove(ratio);
            }
        }
    }
    let result = Value::Object(merged);
    let gap = Shortfall::from_metrics(&result, rule, 0.0);
    let affected = changed("budget_estimate")
        || changed("compare")
        || match gap.basis {
            Comparison::Actual => changed("actual") || changed("unspent"),
            Comparison::Revised => changed("revised_estimate") || changed("revised_cut"),
            Comparison::Unknown => false,
        };
    let exposure = affected.then(|| round2(gap.amount.unwrap_or_default() * 1e7));
    (result, exposure)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn merge_correction_clears_stale_printed_flags_when_figures_change() {
        let current = json!({
            "compare": "actual_vs_budget_estimate",
            "budget_estimate": 100.0,
            "revised_estimate": 0.0,
            "revised_printed": false,
            "actual": 0.0,
            "actual_printed": false,
            "unspent": 100.0,
            "unspent_pct": 100.0
        });
        let (merged, exposure) = merge_correction(
            &current,
            &json!({"actual": 60.0, "revised_estimate": 80.0}),
            "UB1",
        );
        assert_eq!(merged["actual"], json!(60.0));
        assert_eq!(merged["revised_estimate"], json!(80.0));
        assert!(merged.get("actual_printed").is_none());
        assert!(merged.get("revised_printed").is_none());
        assert_eq!(merged["unspent"], json!(40.0));
        assert_eq!(exposure, Some(40.0 * 1e7));

        let (explicit, _) = merge_correction(
            &current,
            &json!({"actual": 0.0, "actual_printed": true}),
            "UB1",
        );
        assert_eq!(explicit["actual_printed"], json!(true));
    }
}
