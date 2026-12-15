//! Source digests for audit results. The protocol envelope checksum is separate.

use crate::HubError;
use serde_json::Value;

/// Manifest inputs may be top-level fields or nested in the task context.
pub(crate) fn task_field<'a>(payload: &'a Value, keys: &[&str]) -> Option<&'a str> {
    [payload, &payload["context"]].into_iter().find_map(|obj| {
        keys.iter().find_map(|k| {
            obj.get(*k)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
    })
}

pub(crate) const PRIMARY_PINS: &[&str] = &["expected_sha256", "artifact_sha256"];
pub(crate) const SECONDARY_PINS: &[&str] = &["secondary_expected_sha256", "secondary_sha256"];

fn read_digest(objects: &[&Value], keys: &[&str]) -> Result<Option<String>, HubError> {
    let mut digest = None;
    for obj in objects {
        for &key in keys {
            let Some(value) = obj.get(key).filter(|v| !v.is_null()) else {
                continue;
            };
            let Some(raw) = value.as_str().map(str::trim) else {
                return Err(HubError::unprocessable(format!(
                    "{key} must be a SHA-256 string."
                )));
            };
            if raw.is_empty() {
                continue;
            }
            if raw.len() != 64 || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(HubError::unprocessable(format!(
                    "{key} must be a 64-character hexadecimal SHA-256 digest."
                )));
            }
            let normalized = raw.to_ascii_lowercase();
            if digest.as_ref().is_some_and(|old| old != &normalized) {
                return Err(HubError::unprocessable(format!(
                    "Conflicting values for {}.",
                    keys[0]
                )));
            }
            digest = Some(normalized);
        }
    }
    Ok(digest)
}

/// Read a validated 64-character lowercase hex SHA-256 strictly from top-level keys
/// (never descending into unvalidated `context`), returning `None` if absent or malformed.
pub(crate) fn top_level_digest(obj: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|&k| {
        obj.get(k)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .map(str::to_ascii_lowercase)
    })
}

pub(crate) struct Digests {
    pub primary: Option<String>,
    pub secondary: Option<String>,
}

impl Digests {
    pub fn task(payload: &Value) -> Result<Self, HubError> {
        let objects = &[payload, &payload["context"]];
        Ok(Self {
            primary: read_digest(objects, PRIMARY_PINS)?,
            secondary: read_digest(objects, SECONDARY_PINS)?,
        })
    }

    /// Best-effort variant used on `dispute` verdicts so a malformed pin stored on a DB task
    /// row never blocks peers from disputing the finding.
    pub fn task_lenient(payload: &Value) -> Self {
        let objects = &[payload, &payload["context"]];
        Self {
            primary: read_digest(objects, PRIMARY_PINS).ok().flatten(),
            secondary: read_digest(objects, SECONDARY_PINS).ok().flatten(),
        }
    }

    /// Expectations are never observations. Only accept a reviewer's own
    /// reported values here, including aliases from earlier CLI versions.
    pub fn observed(objects: &[&Value]) -> Result<Self, HubError> {
        Ok(Self {
            primary: read_digest(
                objects,
                &[
                    "artifact_sha256",
                    "observed_artifact_sha256",
                    "observed_sha256",
                    "sha256",
                ],
            )?,
            secondary: read_digest(
                objects,
                &[
                    "secondary_sha256",
                    "secondary_artifact_sha256",
                    "observed_secondary_artifact_sha256",
                    "observed_secondary_sha256",
                    "secondary_observed_sha256",
                ],
            )?,
        })
    }

    /// Findings and clearances inherit missing source pins. Confirmations
    /// instead need an independent observation for each pinned document.
    pub fn bind_result(&self, objects: &[&Value]) -> Result<Self, HubError> {
        let observed = Self::observed(objects)?;
        let bind = |reported: Option<String>, pin: &Option<String>, keys: &[&str], label: &str| {
            let declared = read_digest(objects, keys)?;
            let bound = pin.as_ref().or(reported.as_ref());
            if let Some(expected) = bound {
                if [reported.as_ref(), declared.as_ref()]
                    .into_iter()
                    .flatten()
                    .any(|value| value != expected)
                {
                    return Err(HubError::unprocessable(format!(
                        "{label} does not match the pinned source digest."
                    )));
                }
            }
            Ok(reported.or_else(|| pin.clone()))
        };
        Ok(Self {
            primary: bind(
                observed.primary,
                &self.primary,
                &["expected_sha256"],
                "artifact_sha256",
            )?,
            secondary: bind(
                observed.secondary,
                &self.secondary,
                &["secondary_expected_sha256", "expected_secondary_sha256"],
                "secondary_sha256",
            )?,
        })
    }
}
