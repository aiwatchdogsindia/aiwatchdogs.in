use aiwatchdogs_core::compute_sha256;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

const MAX_AWARDS: usize = 1024;
/// Groups and shared awards sent to the page. The totals still cover all of them.
const MAX_GROUPS_SHOWN: usize = 50;
const MAX_OVERLAPS_SHOWN: usize = 100;

pub(super) fn enabled() -> bool {
    !std::env::var("AIWATCHDOGS_P7_EVIDENCE_GROUPS").is_ok_and(|v| v == "0")
}

fn field<'a>(obj: &'a Value, key: &str) -> Option<&'a str> {
    obj.get(key)?
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn identifier(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && !s.chars().any(char::is_control)
}

fn digest(payload: &Value) -> Option<String> {
    let value = field(payload, "expected_sha256")?;
    (value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| value.to_ascii_lowercase())
}

fn context(payload: &Value) -> Option<&Value> {
    payload.pointer("/context/only_one_bid")
}

/// The catalog's supplier key is a normalized name, not a legal identity.
/// Before submission the catalog's example related IDs can be incomplete, so
/// scheduling only uses this as a soft same-source/buyer/name preference.
pub(super) fn dispatch_cohort(payload: &Value) -> Option<(String, String, String)> {
    let ctx = context(payload)?;
    if !matches!(field(ctx, "audit_mode"), Some("both" | "repeat_winner")) {
        return None;
    }
    Some((
        digest(payload)?,
        field(ctx, "authority_key")?.to_owned(),
        field(ctx.get("cohort_filter")?, "normalized_winner_key")?.to_owned(),
    ))
}

/// Portal and buyer scope stable tender IDs across revised copies of a source.
pub(super) fn award_scope(payload: &Value) -> Option<(&str, &str, &str)> {
    let ctx = context(payload)?;
    let tender = field(ctx.get("record_selector")?, "tender_id")?;
    Some((
        field(ctx, "portal_key")?,
        field(ctx, "authority_key")?,
        tender,
    ))
}

fn ids<'a>(values: impl Iterator<Item = Option<&'a str>>) -> Option<BTreeSet<String>> {
    let mut set = BTreeSet::new();
    for (idx, v) in values.enumerate() {
        let id = v?.trim();
        if idx >= MAX_AWARDS || !identifier(id) {
            return None;
        }
        set.insert(id.to_owned());
    }
    (!set.is_empty()).then_some(set)
}

/// Preserve complete, pinned portable-client evidence through the native
/// anomaly-metrics storage path without replacing native findings' metrics.
pub(super) fn portable_awards(payload: &Value, evidence: &Value) -> Option<BTreeSet<String>> {
    let (_, _, target) = award_scope(payload)?;
    if !field(evidence, "source_sha256")?.eq_ignore_ascii_case(&digest(payload)?)
        || field(evidence, "tender_id")? != target
    {
        return None;
    }
    let set = ids(evidence
        .get("related_record_ids")?
        .as_array()?
        .iter()
        .map(Value::as_str))?;
    (set.contains(target) && evidence.get("winner_total_wins")?.as_u64()? == set.len() as u64)
        .then_some(set)
}

#[derive(Default)]
pub(super) struct Groups {
    groups: BTreeMap<String, Value>,
    awards: BTreeMap<(String, String, String), BTreeSet<String>>,
    tenders: BTreeSet<(String, String, String)>,
    ungrouped: usize,
}

impl Groups {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn add(
        &mut self,
        payload: &Value,
        metrics: &Value,
        citations: &Value,
        ruleset: &str,
        finding_id: &str,
        task_id: &str,
        status: &str,
    ) {
        if self
            .insert(
                payload, metrics, citations, ruleset, finding_id, task_id, status,
            )
            .is_none()
        {
            self.ungrouped += 1;
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn insert(
        &mut self,
        payload: &Value,
        metrics: &Value,
        citations: &Value,
        ruleset: &str,
        finding_id: &str,
        task_id: &str,
        status: &str,
    ) -> Option<()> {
        let (portal, buyer, tender) = award_scope(payload)?;
        self.tenders
            .insert((portal.into(), buyer.into(), tender.into()));
        let (sha, _, supplier) = dispatch_cohort(payload)?;
        let awards = if let Some(values) = metrics.get("complete_award_ids") {
            let set = ids(values.as_array()?.iter().map(Value::as_str))?;
            if let Some(count) = metrics.get("winner_total_wins") {
                if count.as_u64()? != set.len() as u64 {
                    return None;
                }
            }
            set
        } else if let Some(values) = metrics.get("related_tender_ids") {
            // Legacy engine output capped this list at ten. Never use a sample
            // as an exact group, even if every displayed ID matches.
            let set = ids(values.as_array()?.iter().map(Value::as_str))?;
            if metrics.get("winner_total_wins")?.as_u64()? != set.len() as u64 {
                return None;
            }
            set
        } else {
            // Historical portable submissions persisted the cohort as a typed
            // citation. Only consume a single same-source literal ID list.
            let mut matching = citations.as_array()?.iter().filter(|c| {
                field(c, "role") == Some("repeat_winner_cohort")
                    && field(c, "source_sha256").is_some_and(|s| s.eq_ignore_ascii_case(&sha))
            });
            let excerpt = field(matching.next()?, "excerpt")?;
            if matching.next().is_some()
                || !excerpt.split(',').all(|v| {
                    !v.trim().is_empty()
                        && v.trim()
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'/'))
                })
            {
                return None;
            }
            let set = ids(excerpt.split(',').map(Some))?;
            if metrics.get("winner_total_wins")?.as_u64()? != set.len() as u64 {
                return None;
            }
            set
        };
        if !awards.contains(tender) {
            return None;
        }
        // JSON tuples retain field boundaries and distinguish an unspecified
        // historical ruleset from every explicitly versioned ruleset.
        let version = (!ruleset.trim().is_empty()).then_some(ruleset.trim());
        let key = json!([
            "p7-evidence-v1",
            sha,
            version,
            portal,
            buyer,
            supplier,
            awards
        ]);
        let id = format!("p7-v1-{}", compute_sha256(key.to_string().as_bytes()));
        let group = self.groups.entry(id.clone()).or_insert_with(|| {
            json!({
                "id": id, "buyer": buyer, "portal": portal, "supplier_name_key": supplier,
                "source_sha256": sha, "ruleset_version": version, "award_ids": awards, "members": []
            })
        });
        group["members"].as_array_mut()?.push(json!({
            "finding_id": finding_id, "task_id": task_id, "tender_id": tender, "status": status
        }));
        for award in awards {
            self.awards
                .entry((portal.into(), buyer.into(), award))
                .or_default()
                .insert(id.clone());
        }
        Some(())
    }

    pub(super) fn finish(self) -> Value {
        let award_count = self.awards.len();
        let group_count = self.groups.len();
        let mut groups: Vec<Value> = self.groups.into_values().collect();
        // Groups with the most findings first; ties keep their ID order.
        groups.sort_by_key(|g| std::cmp::Reverse(g["members"].as_array().map_or(0, Vec::len)));
        groups.truncate(MAX_GROUPS_SHOWN);
        let mut overlaps: Vec<_> = self
            .awards
            .into_iter()
            .filter(|(_, groups)| groups.len() > 1)
            .map(|((portal, buyer, award), groups)| {
                json!({
                    "portal": portal, "buyer": buyer, "award_id": award, "group_ids": groups
                })
            })
            .collect();
        let overlap_count = overlaps.len();
        overlaps.truncate(MAX_OVERLAPS_SHOWN);
        json!({"tender_count": self.tenders.len(), "group_count": group_count,
            "award_count": award_count, "ungrouped_finding_count": self.ungrouped,
            "groups": groups, "overlapping_award_count": overlap_count,
            "overlapping_awards": overlaps})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(buyer: &str, supplier: &str, tender: &str, sha: char) -> Value {
        json!({"expected_sha256":sha.to_string().repeat(64),"context":{"only_one_bid":{
            "authority_key":buyer,"portal_key":"portal","audit_mode":"repeat_winner",
            "cohort_filter":{"normalized_winner_key":supplier},"record_selector":{"tender_id":tender}
        }}})
    }

    #[test]
    fn exact_groups_keep_members_and_partial_overlaps() {
        let mut g = Groups::default();
        for (i, (buyer, supplier, tender, sha, version, awards)) in [
            ("b", "acme", "1", 'a', "v1", vec!["1", "2"]),
            ("b", "acme", "2", 'a', "v1", vec!["2", "1", "2"]),
            ("b", "acme", "1", 'a', "v1", vec!["1", "3"]),
            ("c", "acme", "1", 'a', "v1", vec!["1", "2"]),
            ("b", "acme ltd", "1", 'a', "v1", vec!["1", "2"]),
            ("b", "acme", "1", 'b', "v1", vec!["1", "2"]),
            ("b", "acme", "1", 'a', "v2", vec!["1", "2"]),
        ]
        .into_iter()
        .enumerate()
        {
            g.add(
                &task(buyer, supplier, tender, sha),
                &json!({"complete_award_ids":awards}),
                &Value::Null,
                version,
                &i.to_string(),
                tender,
                if i == 0 { "verified" } else { "peer_review" },
            );
        }
        let out = g.finish();
        assert_eq!(out["group_count"], 6);
        assert_eq!(out["tender_count"], 3);
        assert_eq!(out["award_count"], 5);
        assert_eq!(out["overlapping_awards"].as_array().unwrap().len(), 2);
        let shared = out["groups"]
            .as_array()
            .unwrap()
            .iter()
            .find(|g| g["members"].as_array().unwrap().len() == 2)
            .unwrap();
        assert_ne!(
            shared["members"][0]["status"],
            shared["members"][1]["status"]
        );
    }

    #[test]
    fn page_lists_are_capped_but_totals_are_not() {
        let mut g = Groups::default();
        for i in 0..120 {
            let tender = i.to_string();
            let awards = json!({"complete_award_ids": [tender, "shared"]});
            let payload = task("b", &format!("s{i}"), &tender, 'a');
            g.add(
                &payload,
                &awards,
                &Value::Null,
                "v1",
                &tender,
                &tender,
                "verified",
            );
        }
        // One more finding in an existing group puts that group first.
        let payload = task("b", "s119", "shared", 'a');
        let awards = json!({"complete_award_ids": ["119", "shared"]});
        g.add(
            &payload,
            &awards,
            &Value::Null,
            "v1",
            "extra",
            "t",
            "verified",
        );
        let out = g.finish();
        assert_eq!(out["group_count"], 120);
        assert_eq!(out["groups"].as_array().unwrap().len(), MAX_GROUPS_SHOWN);
        assert_eq!(out["groups"][0]["members"].as_array().unwrap().len(), 2);
        assert_eq!(out["overlapping_award_count"], 1);
    }

    #[test]
    fn truncated_and_unpinned_lists_stay_ungrouped() {
        let payload = task("b", "s", "1", 'a');
        let evidence = json!({"tender_id":"1","source_sha256":"b".repeat(64),"winner_total_wins":2,"related_record_ids":["1","2"]});
        assert!(portable_awards(&payload, &evidence).is_none());
        let citation =
            json!([{"role":"repeat_winner_cohort","source_sha256":"a".repeat(64),"excerpt":"1,2"}]);
        let mut g = Groups::default();
        for metrics in [
            json!({}),
            json!({"winner_total_wins":3}),
            json!({"related_tender_ids":["1","2"],"winner_total_wins":3}),
        ] {
            g.add(&payload, &metrics, &citation, "", "f", "t", "peer_review");
        }
        assert_eq!(g.finish()["ungrouped_finding_count"], 3);
    }
}
