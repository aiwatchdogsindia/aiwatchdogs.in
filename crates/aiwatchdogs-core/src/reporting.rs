//! Reporting dates and task field selection shared by workers and public summaries.

use chrono::{DateTime, FixedOffset, NaiveDate, NaiveDateTime};
use serde_json::{Map, Value};

/// Parse an RFC 3339 timezone-aware timestamp and convert it to an Indian Standard Time (UTC+05:30)
/// calendar date so midnight-IST timestamps serialized in UTC do not shift backward by one day.
pub fn parse_rfc3339_date_ist(raw: &str) -> Option<NaiveDate> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let dt = DateTime::parse_from_rfc3339(trimmed).ok()?;
    let ist = FixedOffset::east_opt(5 * 3600 + 30 * 60)?;
    Some(dt.with_timezone(&ist).date_naive())
}

/// Return the first non-null, non-blank-string, non-empty-array JSON value matching any key in `keys`.
pub fn first_non_blank_value<'a>(map: &'a Map<String, Value>, keys: &[&str]) -> Option<&'a Value> {
    for &key in keys {
        if let Some(val) = map.get(key) {
            let is_blank = match val {
                Value::Null => true,
                Value::String(s) => s.trim().is_empty(),
                Value::Array(arr) => arr.is_empty(),
                _ => false,
            };
            if !is_blank {
                return Some(val);
            }
        }
    }
    None
}

/// Convert offset timestamps to India time. Local dates and times already
/// describe the reporting calendar. Never accept just a timestamp prefix.
pub fn parse_reporting_date(raw: &str) -> Option<NaiveDate> {
    let text = raw.trim();
    parse_rfc3339_date_ist(text)
        .or_else(|| {
            ["%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"]
                .iter()
                .find_map(|fmt| NaiveDate::parse_from_str(text, fmt).ok())
        })
        .or_else(|| {
            [
                "%Y-%m-%dT%H:%M:%S%.f",
                "%Y-%m-%d %H:%M:%S%.f",
                "%Y-%m-%dT%H:%M",
                "%Y-%m-%d %H:%M",
            ]
            .iter()
            .find_map(|fmt| {
                NaiveDateTime::parse_from_str(text, fmt)
                    .ok()
                    .map(|dt| dt.date())
            })
        })
}

/// Server-provided cutoffs in priority order, before any worker-supplied fields.
pub fn task_reporting_dates(payload: &Map<String, Value>) -> impl Iterator<Item = &Value> {
    [
        Some(payload),
        payload.get("context").and_then(Value::as_object),
        payload
            .get("audit_context_fields")
            .and_then(Value::as_object),
    ]
    .into_iter()
    .flatten()
    .filter_map(|obj| first_non_blank_value(obj, &["as_of_date"]))
}
