//! Source digests for audit results. The protocol envelope checksum is separate.

use crate::HubError;
use serde_json::Value;

pub(crate) use aiwatchdogs_core::evidence::{task_field, PRIMARY_PINS, SECONDARY_PINS};

fn read_digest(objects: &[&Value], keys: &[&str]) -> Result<Option<String>, HubError> {
    aiwatchdogs_core::evidence::read_digest(objects, keys).map_err(HubError::unprocessable)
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
