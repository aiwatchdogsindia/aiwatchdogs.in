//! Reading fields shared by the catalog, hub protocol, and CLI.

mod bundle;
pub(crate) use bundle::safe_page_texts_path;
pub use bundle::{load_pinned_reading_bundle, pinned_page_texts_path};

use serde_json::{json, Map, Value};

pub const MAX_EXTRACTION_ROWS: usize = 5_000;

pub const MAX_READING_PAGES: usize = 50_000;

pub fn reading_page_count(raw: Option<&Value>) -> Result<Option<usize>, String> {
    raw.filter(|v| !v.is_null())
        .map(|v| {
            page_number(v, MAX_READING_PAGES).ok_or_else(|| {
                format!("page_count must be an integer between 1 and {MAX_READING_PAGES}.")
            })
        })
        .transpose()
}

fn page_number(value: &Value, max: usize) -> Option<usize> {
    usize::try_from(value.as_u64()?)
        .ok()
        .filter(|p| (1..=max).contains(p))
}

/// A nonempty target list takes precedence over the inclusive table range.
/// Validate the whole selected list before using any of its pages.
#[derive(Debug, Default, PartialEq, Eq)]
pub enum ReadingPageSelection {
    #[default]
    All,
    Table([usize; 2]),
    Targets(Vec<usize>),
}

impl ReadingPageSelection {
    pub fn parse(
        table: Option<&Value>,
        target: Option<&Value>,
        page_count: Option<usize>,
    ) -> Result<Self, String> {
        let limit = page_count
            .unwrap_or(MAX_READING_PAGES)
            .min(MAX_READING_PAGES);
        if let Some(raw) = target.filter(|v| !v.is_null()) {
            let list = raw
                .as_array()
                .ok_or("target_pages must be a list of page numbers.")?;
            if list.len() > MAX_READING_PAGES {
                return Err(format!(
                    "target_pages cannot exceed {MAX_READING_PAGES} entries."
                ));
            }
            if !list.is_empty() {
                let mut pages = list
                    .iter()
                    .enumerate()
                    .map(|(i, v)| {
                        page_number(v, limit).ok_or_else(|| {
                            format!("target_pages[{i}] must be an integer between 1 and {limit}.")
                        })
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                pages.sort_unstable();
                pages.dedup();
                return Ok(Self::Targets(pages));
            }
        }
        let Some(raw) = table.filter(|v| !v.is_null()) else {
            return Ok(Self::All);
        };
        let error = "table_pages must be [start_page, end_page].";
        let Some([start, end]) = raw.as_array().map(Vec::as_slice) else {
            return Err(error.into());
        };
        let start = page_number(start, MAX_READING_PAGES).ok_or(error)?;
        let end = page_number(end, MAX_READING_PAGES)
            .filter(|p| *p >= start)
            .ok_or(error)?;
        if end > limit {
            return Err(format!(
                "table_pages end_page ({end}) exceeds page_count ({limit})."
            ));
        }
        Ok(Self::Table([start, end]))
    }

    pub fn contains(&self, page: usize) -> bool {
        match self {
            Self::All => page > 0,
            Self::Table([start, end]) => (*start..=*end).contains(&page),
            Self::Targets(pages) => pages.binary_search(&page).is_ok(),
        }
    }

    pub fn first_page(&self) -> Option<usize> {
        match self {
            Self::All => None,
            Self::Table([start, _]) => Some(*start),
            Self::Targets(pages) => pages.first().copied(),
        }
    }

    pub fn selected_count(&self) -> Option<usize> {
        match self {
            Self::All => None,
            Self::Table([start, end]) => Some(end - start + 1),
            Self::Targets(pages) => Some(pages.len()),
        }
    }

    pub fn hints(&self) -> (Option<&[usize]>, Option<&[usize]>) {
        match self {
            Self::All => (None, None),
            Self::Table(range) => (Some(range), None),
            Self::Targets(pages) => (None, Some(pages)),
        }
    }
}

pub const ECI_SEGMENT_REPORT: &str = "eci_assembly_segment_electors";

/// A short printed region name in the pinned election table. This field
/// belongs to a reviewed assignment and is never inherited from discovery.
pub fn eci_state_label(value: &Value) -> Option<&str> {
    let state = value.as_str()?.trim();
    (state.len() <= 64
        && state.bytes().any(|b| b.is_ascii_alphabetic())
        && state
            .bytes()
            .all(|b| b.is_ascii_alphabetic() || matches!(b, b' ' | b'&')))
    .then_some(state)
}

/// These are extraction settings only. A project schema cannot supply
/// provenance, sibling IDs, a slot, or a local text bundle path.
fn extraction_settings(parent: &Value) -> Map<String, Value> {
    let mut fields = Map::new();
    if let Some(schema) = parent.get("extraction_schema") {
        for key in [
            "document_type",
            "extraction_goal",
            "required_fields",
            "numeric_fields",
            "min_rows",
            "spawn_cross_check",
            "expected_grand_total",
        ] {
            if let Some(value) = schema.get(key).filter(|v| !v.is_null()) {
                fields.insert(key.to_owned(), value.clone());
            }
        }
    }
    fields
}

/// Initialize each reading from the reviewed project, independently of
/// what a discoverer suggests about the source's contents or totals.
pub fn discovery_reading_settings(payload: &Value) -> Map<String, Value> {
    let discovery = payload
        .pointer("/context/discovery")
        .or_else(|| payload.pointer("/context/source_discovery"))
        .unwrap_or(&Value::Null);
    let mut fields = extraction_settings(discovery);
    if let Some(question) = discovery.get("audit_question").and_then(Value::as_str) {
        fields.insert("audit_question".into(), json!(question));
    }
    if fields
        .get("document_type")
        .and_then(Value::as_str)
        .is_none_or(|s| s.trim().is_empty())
    {
        fields.insert("document_type".into(), json!("public_record"));
    }
    if fields
        .get("min_rows")
        .and_then(Value::as_u64)
        .is_none_or(|n| !(1..=MAX_EXTRACTION_ROWS as u64).contains(&n))
    {
        fields.insert("min_rows".into(), json!(1));
    }
    fields
}

/// Resolve direct and nested R1 schemas consistently. Direct, populated
/// settings take priority. Pre-existing discovered tasks can lack a type.
pub fn reading_settings(payload: &Map<String, Value>) -> Map<String, Value> {
    let reading = payload
        .get("context")
        .and_then(|v| v.get("reading"))
        .unwrap_or(&Value::Null);
    let mut fields = resolved_fields(reading);
    if [payload, &fields].iter().any(|m| {
        m.get("discovered_by_task_id")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.trim().is_empty())
    }) && fields
        .get("document_type")
        .and_then(Value::as_str)
        .is_none_or(|s| s.trim().is_empty())
    {
        fields.insert("document_type".into(), json!("public_record"));
    }
    fields
}

pub(crate) fn resolved_fields(reading: &Value) -> Map<String, Value> {
    let mut fields = extraction_settings(reading);
    if let Some(direct) = reading.as_object() {
        for (key, value) in direct {
            if key == "extraction_schema" {
                continue;
            }
            if fields.contains_key(key)
                && (value.is_null()
                    || value.as_str().is_some_and(|s| s.trim().is_empty())
                    || value.as_array().is_some_and(Vec::is_empty)
                    || value.as_object().is_some_and(Map::is_empty))
            {
                continue;
            }
            fields.insert(key.to_owned(), value.clone());
        }
    }
    fields
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_reading_settings_copy_only_project_fields_and_keep_minimum() {
        let payload = json!({"context":{"source_discovery":{
            "audit_question":"Which districts are covered?",
            "extraction_schema": {
                "min_rows": 3, "numeric_fields":["wards"], "slot":99,
                "page_texts_path":"wrong.json","second_model_for_task_id":"wrong"
            }
        }}});
        assert_eq!(
            Value::Object(discovery_reading_settings(&payload)),
            json!({
                "min_rows":3, "numeric_fields":["wards"], "document_type":"public_record",
                "audit_question":"Which districts are covered?"
            })
        );
    }

    #[test]
    fn discovery_reading_settings_replaces_blank_document_type_and_nonpositive_min_rows() {
        let payload = json!({"context":{"discovery":{
            "audit_question":"Which districts are covered?",
            "extraction_schema": {
                "document_type": "   ",
                "min_rows": 0
            }
        }}});
        assert_eq!(
            Value::Object(discovery_reading_settings(&payload)),
            json!({
                "document_type": "public_record",
                "min_rows": 1,
                "audit_question": "Which districts are covered?"
            })
        );
    }
}
