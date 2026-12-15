//! Reading fields shared by the catalog, hub protocol, and CLI.

use serde_json::{json, Map, Value};

pub const MAX_EXTRACTION_ROWS: usize = 5_000;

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
