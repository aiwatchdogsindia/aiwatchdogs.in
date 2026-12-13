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
