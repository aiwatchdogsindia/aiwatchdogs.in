//! Evidence metadata shared by native tasks and protocol units.

use serde_json::Value;

/// Manifest inputs may be top-level fields or nested in the task context.
pub fn task_field<'a>(payload: &'a Value, keys: &[&str]) -> Option<&'a str> {
    [payload, &payload["context"]].into_iter().find_map(|obj| {
        keys.iter().find_map(|k| {
            obj.get(*k)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
    })
}

pub const PRIMARY_PINS: &[&str] = &["expected_sha256", "artifact_sha256"];
pub const SECONDARY_PINS: &[&str] = &["secondary_expected_sha256", "secondary_sha256"];

/// Normalize all representations of one document digest. Optional fields
/// can be absent or blank. Every populated alias must agree.
pub fn read_digest(objects: &[&Value], keys: &[&str]) -> Result<Option<String>, String> {
    let mut digest = None;
    for obj in objects {
        for &key in keys {
            let Some(value) = obj.get(key).filter(|v| !v.is_null()) else {
                continue;
            };
            let Some(raw) = value.as_str().map(str::trim) else {
                return Err(format!("{key} must be a SHA-256 string."));
            };
            if raw.is_empty() {
                continue;
            }
            if raw.len() != 64 || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(format!(
                    "{key} must be a 64-character hexadecimal SHA-256 digest."
                ));
            }
            let normalized = raw.to_ascii_lowercase();
            if digest.as_ref().is_some_and(|old| old != &normalized) {
                return Err(format!("Conflicting values for {}.", keys[0]));
            }
            digest = Some(normalized);
        }
    }
    Ok(digest)
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn task_aliases_agree_across_the_payload_and_context() {
        let pin = "ab".repeat(32);
        let source = json!({"expected_sha256":pin.to_uppercase(),"artifact_sha256":"  ",
            "context":{"artifact_sha256":pin, "retrieval_url":"https://example.org/file.csv"}});
        assert_eq!(
            task_field(&source, &["retrieval_url"]),
            Some("https://example.org/file.csv")
        );
        assert_eq!(
            read_digest(&[&source, &source["context"]], PRIMARY_PINS).unwrap(),
            Some(pin)
        );
        for invalid in [json!(false), json!("bad"), json!("f".repeat(64))] {
            assert!(read_digest(
                &[&source, &json!({"artifact_sha256":invalid})],
                PRIMARY_PINS
            )
            .is_err());
        }
        assert_eq!(read_digest(&[&source], SECONDARY_PINS).unwrap(), None);
    }
}
