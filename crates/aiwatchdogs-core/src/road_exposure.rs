//! OR1 reports can repeat a detailed observation in the executive summary.
//! Use the same rule within a worker assignment and across a project's tasks.
use std::collections::HashSet;

use serde_json::{Map, Value};

/// Convert a positive rupee amount to integer paise with headroom for summing.
pub fn amount_to_paise(amt: f64) -> Option<i128> {
    if !amt.is_finite() || amt <= 0.0 {
        return None;
    }
    let scaled = amt * 100.0;
    if !scaled.is_finite() || scaled >= 1e36 {
        return None;
    }
    let rounded = scaled.round();
    if !rounded.is_finite() || rounded >= 1e36 {
        return None;
    }
    let paise = rounded as i128;
    (paise > 0).then_some(paise)
}

/// Separate detailed payments remain additive, even when their values match.
/// A summary counts once only if there is no corresponding detail. The engine
/// hashes the source digest, section, signal and amount into the reference key.
#[derive(Default)]
pub struct RoadExposure {
    direct: i128,
    details: HashSet<(String, i128)>,
    summaries: HashSet<(String, i128)>,
}

impl RoadExposure {
    pub fn record(&mut self, amount: f64, metrics: Option<&Map<String, Value>>) {
        let Some(paise) = amount_to_paise(amount) else {
            return;
        };
        let field = |name: &str| metrics?.get(name)?.as_str();
        let key = field("exposure_reference_key").filter(|key| {
            key.len() == 64
                && key
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        });
        if let Some(key) = key {
            match field("exposure_reference_kind") {
                Some("summary") => {
                    self.summaries.insert((key.to_owned(), paise));
                    return;
                }
                Some("detail") => {
                    self.details.insert((key.to_owned(), paise));
                }
                _ => {}
            }
        }
        self.direct = self.direct.saturating_add(paise);
    }

    pub fn total_inr(&self) -> f64 {
        let paise = self
            .summaries
            .difference(&self.details)
            .fold(self.direct, |sum, (_, value)| sum.saturating_add(*value));
        paise as f64 / 100.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_matching_summaries_are_collapsed_in_any_arrival_order() {
        let summary =
            json!({"exposure_reference_key":"b".repeat(64),"exposure_reference_kind":"summary"});
        let detail =
            json!({"exposure_reference_key":"b".repeat(64),"exposure_reference_kind":"detail"});
        let legacy =
            json!({"exposure_reference_key":"unknown","exposure_reference_kind":"summary"});
        let records = [
            (&summary, 1.50),
            (&summary, 1.50),
            (&detail, 1.50),
            (&detail, 1.50),
            (&summary, 1.51),
            (&summary, 1.51),
            (&legacy, 2.0),
            (&legacy, 2.0),
        ];
        for order in [records, {
            let mut reversed = records;
            reversed.reverse();
            reversed
        }] {
            let mut total = RoadExposure::default();
            for (row, amount) in order {
                total.record(amount, row.as_object());
            }
            assert_eq!(total.total_inr(), 8.51);
        }
    }

    #[test]
    fn amount_to_paise_rejects_sub_half_paisa_amounts_that_round_to_zero() {
        assert_eq!(amount_to_paise(0.0), None);
        assert_eq!(amount_to_paise(-1.0), None);
        assert_eq!(amount_to_paise(0.001), None);
        assert_eq!(amount_to_paise(0.0049), None);
        assert_eq!(amount_to_paise(0.005), Some(1));
        assert_eq!(amount_to_paise(0.01), Some(1));
        assert_eq!(amount_to_paise(12.34), Some(1234));
        assert_eq!(amount_to_paise(f64::NAN), None);
        assert_eq!(amount_to_paise(f64::INFINITY), None);

        let summary =
            json!({"exposure_reference_key":"a".repeat(64),"exposure_reference_kind":"summary"});
        let mut exposure = RoadExposure::default();
        exposure.record(0.001, summary.as_object());
        assert_eq!(exposure.total_inr(), 0.0);
        assert!(exposure.summaries.is_empty());
    }
}
