//! P1 line definitions used by both catalog validation and execution.

use regex::Regex;
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::sync::LazyLock;

use crate::MAX_PART_WINDOW_LINES;

pub struct BudgetPart<'a> {
    pub page: u32,
    pub document: String,
    pub pattern: &'a str,
    pub year_header: Option<Vec<&'a str>>,
    pub before: usize,
    pub after: usize,
    pub positions: Vec<(&'a str, usize)>,
}

fn window(raw: Option<&Value>) -> Result<usize, &'static str> {
    match raw {
        None | Some(Value::Null) => Ok(0),
        Some(v) => v
            .as_i64()
            .filter(|v| (0..=MAX_PART_WINDOW_LINES).contains(v))
            .map(|v| v as usize)
            .ok_or("lines_before and lines_after must be whole numbers from 0 to 12"),
    }
}

fn year_header(raw: &Value) -> Result<Vec<&str>, &'static str> {
    static PRINTED_YEAR: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\A[0-9]{4} *- *[0-9]{2}(?:[0-9]{2})?\z").expect("valid printed year")
    });
    const MESSAGE: &str = "year_header must be a list of 1 to 12 printed fiscal years";
    let years = raw
        .as_array()
        .filter(|v| (1..=12).contains(&v.len()))
        .ok_or(MESSAGE)?;
    let mut tokens = Vec::new();
    for year in years {
        let label = year
            .as_str()
            .filter(|s| s.len() <= 16 && PRINTED_YEAR.is_match(s))
            .ok_or(MESSAGE)?;
        tokens.extend(label.split_whitespace());
    }
    Ok(tokens)
}

/// Reject the whole head if a malformed part could leave a different set of
/// columns available to the comparison. Preserve the single-part shorthand.
pub fn budget_parts(spec: &Map<String, Value>) -> Result<Vec<BudgetPart<'_>>, &'static str> {
    let parts: Vec<_> = match spec.get("parts") {
        None | Some(Value::Null) => vec![spec],
        Some(Value::Array(arr)) if arr.is_empty() => vec![spec],
        Some(Value::Array(arr)) if arr.len() <= 30 => arr
            .iter()
            .map(|v| v.as_object().ok_or("each part must be an object"))
            .collect::<Result<_, _>>()?,
        _ => return Err("parts must be a list of at most 30 entries"),
    };
    let mut names = BTreeSet::new();
    let mut result = Vec::with_capacity(parts.len());
    for part in parts {
        let page = part
            .get("page")
            .and_then(|v| match v {
                Value::String(s) => s.trim().parse::<u32>().ok(),
                _ => v.as_u64().and_then(|n| u32::try_from(n).ok()),
            })
            .filter(|&p| p > 0)
            .ok_or("page must be a positive integer")?;
        let document = match part.get("document") {
            None | Some(Value::Null) => "primary".to_string(),
            Some(Value::String(s)) if s.trim().is_empty() => "primary".to_string(),
            Some(Value::String(s)) => s.trim().to_ascii_lowercase(),
            _ => return Err("document must be primary or secondary"),
        };
        if !matches!(document.as_str(), "primary" | "secondary") {
            return Err("document must be primary or secondary");
        }
        let figures = part
            .get("values")
            .and_then(Value::as_object)
            .filter(|v| !v.is_empty())
            .ok_or("values must map figures to printed positions")?;
        let mut used = BTreeSet::new();
        let mut positions = Vec::with_capacity(figures.len());
        for (name, index) in figures {
            if name.trim().is_empty() || name.trim() != name {
                return Err("figure names must be nonempty and trimmed");
            }
            if !names.insert(name) {
                return Err("figure defined twice in one budget head");
            }
            let index = index
                .as_u64()
                .and_then(|i| usize::try_from(i).ok())
                .ok_or("figure position must be a nonnegative integer")?;
            if !used.insert(index) {
                return Err("two figures use the same printed position");
            }
            positions.push((name.as_str(), index));
        }
        result.push(BudgetPart {
            page,
            document,
            pattern: part
                .get("pattern")
                .and_then(Value::as_str)
                .unwrap_or_default(),
            year_header: part
                .get("year_header")
                .filter(|v| !v.is_null())
                .map(year_header)
                .transpose()?,
            before: window(part.get("lines_before"))?,
            after: window(part.get("lines_after"))?,
            positions,
        });
    }
    Ok(result)
}

pub struct Comparison<'a> {
    pub a: &'a str,
    pub b: &'a str,
    pub threshold: f64,
    pub label: Option<&'a str>,
    pub kind: &'a str,
}

/// Omitted comparisons use the historical same-year rule. Never substitute
/// that rule for an explicit malformed list, threshold or field name.
pub fn comparisons(ctx: &Map<String, Value>) -> Result<Vec<Comparison<'_>>, &'static str> {
    if ctx
        .get("flag_re_equals_be")
        .is_some_and(|v| !v.is_null() && !v.is_boolean())
    {
        return Err("requires a boolean flag_re_equals_be");
    }
    let rows = match ctx.get("comparisons") {
        None | Some(Value::Null) => &[][..],
        Some(Value::Array(rows)) => rows.as_slice(),
        _ => return Err("must be a list of comparisons"),
    };
    if rows.is_empty() {
        return Ok(vec![Comparison {
            a: "re",
            b: "be",
            label: Some("Revised estimate vs budget estimate (same year)"),
            kind: "re_be",
            threshold: 10.0,
        }]);
    }
    let mut seen = BTreeSet::new();
    let mut comparisons = Vec::with_capacity(rows.len());
    for row in rows {
        let field = |k: &str| {
            row.get(k)
                .and_then(Value::as_str)
                .filter(|v| !v.is_empty() && v.trim() == *v)
                .ok_or("each comparison must name both figures")
        };
        let (a, b) = (field("a")?, field("b")?);
        if a == b || !seen.insert((a, b)) {
            return Err("each pair must be unique and compare distinct figures");
        }
        let threshold = match row.get("threshold_pct") {
            None | Some(Value::Null) => Some(10.0),
            Some(Value::String(s)) => s.trim().parse::<f64>().ok(),
            Some(v) => v.as_f64(),
        }
        .filter(|v| v.is_finite() && *v >= 0.0)
        .ok_or("threshold_pct must be finite and nonnegative")?;
        comparisons.push(Comparison {
            a,
            b,
            threshold,
            label: row.get("label").and_then(Value::as_str),
            kind: row.get("kind").and_then(Value::as_str).unwrap_or("re_be"),
        });
    }
    Ok(comparisons)
}
