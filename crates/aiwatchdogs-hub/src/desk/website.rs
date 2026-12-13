//! Scoped W1 matrix scores. The same observation may contribute to one
//! checkpoint but be out of scope for another that uses the same indicator.
use super::*;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Scope {
    All,
    Union,
    Ministry,
    NonExempt,
    Unknown,
}

impl Scope {
    fn read(item: &Value) -> Self {
        match item["applicability"].as_str() {
            None | Some("all_gov_in_websites") => Self::All,
            Some("central_govt_and_union_bodies") => Self::Union,
            Some("ministries_and_departments") => Self::Ministry,
            Some("all_public_authorities_non_exempt") => Self::NonExempt,
            Some(_) => Self::Unknown,
        }
    }
}

struct Eligible {
    union: bool,
    ministry: bool,
    non_exempt: bool,
}

impl Eligible {
    fn permits(&self, scope: Scope) -> bool {
        match scope {
            Scope::All => true,
            Scope::Union => self.union,
            Scope::Ministry => self.ministry,
            Scope::NonExempt => self.non_exempt,
            Scope::Unknown => false,
        }
    }
}

struct Indicator {
    key: String,
    scope: Scope,
    assessed: usize,
    observed: usize,
}

struct Score {
    indicators: Vec<Indicator>,
    hosts: usize,
}

impl Score {
    fn new(item: &Value, scope: impl Fn(&str) -> Scope) -> Self {
        let indicators = item["w1_check_keys"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(|key| Indicator {
                key: key.to_owned(),
                scope: scope(key),
                assessed: 0,
                observed: 0,
            })
            .collect();
        Self {
            indicators,
            hosts: 0,
        }
    }

    fn record(&mut self, eligible: &Eligible, results: &HashMap<&str, bool>) {
        let mut assessed = false;
        for check in &mut self.indicators {
            if !eligible.permits(check.scope) {
                continue;
            }
            if let Some(&found) = results.get(check.key.as_str()) {
                check.assessed += 1;
                check.observed += usize::from(found);
                assessed = true;
            }
        }
        // Count the union of hosts assessed for at least one contributing
        // check. The maximum count of any individual check may be smaller.
        self.hosts += usize::from(assessed);
    }

    fn percentage(&self) -> Option<f64> {
        // Keep equal weight per measured indicator and round only the result.
        let mut sum = 0.0;
        let mut n = 0;
        for i in &self.indicators {
            if i.assessed > 0 {
                sum += i.observed as f64 / i.assessed as f64;
                n += 1;
            }
        }
        (n > 0).then(|| round2(100.0 * sum / f64::from(n)))
    }
}

pub(super) struct MatrixScores {
    union: HashSet<String>,
    ministries: HashSet<String>,
    checkpoints: Vec<Score>,
    sections: Vec<Score>,
}

impl MatrixScores {
    pub(super) fn new(matrix: &Value, host_scopes: &Value) -> Self {
        let host_set = |name: &str| {
            host_scopes[name]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(|h| {
                    gigw_matrix::normalize_website_domain(h)
                        .trim_start_matches("www.")
                        .to_owned()
                })
                .collect()
        };
        let mut scopes = HashMap::new();
        let mut section_scopes: HashMap<&str, Option<Scope>> = HashMap::new();
        let checkpoints = matrix["checkpoints"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|item| {
                let scope = Scope::read(item);
                let section = item["section_id"].as_str().unwrap_or_default();
                let score = Score::new(item, |_| scope);
                if !score.indicators.is_empty() {
                    section_scopes
                        .entry(section)
                        .and_modify(|existing| {
                            if *existing != Some(scope) {
                                *existing = None;
                            }
                        })
                        .or_insert(Some(scope));
                    for check in &score.indicators {
                        scopes.insert((section, check.key.clone()), scope);
                    }
                }
                score
            })
            .collect();
        let sections = matrix["sections"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|section| {
                let id = section["id"].as_str().unwrap_or_default();
                let fallback = section_scopes
                    .get(id)
                    .copied()
                    .flatten()
                    .unwrap_or(Scope::All);
                Score::new(section, |key| {
                    scopes
                        .get(&(id, key.to_owned()))
                        .copied()
                        .unwrap_or(fallback)
                })
            })
            .collect();
        Self {
            union: host_set("union_hosts"),
            ministries: host_set("ministry_dept_hosts"),
            checkpoints,
            sections,
        }
    }

    pub(super) fn observe(&mut self, obs: &gigw_matrix::WebsiteObservation<'_>) {
        // Access failures remain visible in the separate coverage summary.
        if obs.outcome != "observed" {
            return;
        }
        let host = obs.domain.strip_prefix("www.").unwrap_or(&obs.domain);
        let eligible = Eligible {
            union: self.union.contains(host),
            ministry: self.ministries.contains(host),
            non_exempt: !gigw_matrix::is_rti_sec24_exempt(host),
        };
        let results = obs
            .indicators()
            .filter_map(|(key, state)| match state {
                "observed" => Some((key, true)),
                "not_observed" => Some((key, false)),
                _ => None,
            })
            .collect();
        for score in self.checkpoints.iter_mut().chain(&mut self.sections) {
            score.record(&eligible, &results);
        }
    }

    pub(super) fn apply(self, matrix: &mut Value) {
        if let Some(items) = matrix["checkpoints"].as_array_mut() {
            for (item, score) in items.iter_mut().zip(self.checkpoints) {
                if !score.indicators.is_empty() {
                    item["observed_pct"] = json!(score.percentage());
                    item["applicable_hosts_assessed"] = json!(score.hosts);
                }
            }
        }
        if let Some(sections) = matrix["sections"].as_array_mut() {
            for (section, score) in sections.iter_mut().zip(self.sections) {
                section["avg_observed_pct"] = json!(score.percentage());
                section["applicable_hosts_assessed"] = json!(score.hosts);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matrix_scopes_match_the_full_directory_and_preserve_manual_checks() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../projects/gov-in-public-information");
        let load = |name: &str| -> Value {
            serde_json::from_slice(&std::fs::read(dir.join(name)).unwrap()).unwrap()
        };
        let coverage = load("coverage.json");
        let scopes = load("host-scopes.json");
        let mut matrix = load("conformity-matrix.json");
        let mut scores = MatrixScores::new(&matrix, &scopes);
        for idx in 1..=coverage["total_tasks"].as_u64().unwrap() {
            let bytes = std::fs::read(dir.join(format!("batch-{idx:04}.csv"))).unwrap();
            for host in gigw_matrix::website_batch_domains(&bytes).unwrap() {
                // Every sampled host has the same two synthetic indicators.
                let row = json!({"domain":host,"outcome":"observed","checks":{"open_data_link":"observed","hindi_english_bilingual":"observed"}});
                scores.observe(&gigw_matrix::website_rows(&row)[0]);
            }
        }
        scores.apply(&mut matrix);
        let items = matrix["checkpoints"].as_array().unwrap();
        for (id, key) in [
            ("NDSAP-01", "ministry_dept_hosts"),
            ("OLA-3-3-web", "union_hosts"),
        ] {
            let item = items.iter().find(|c| c["id"] == id).unwrap();
            assert_eq!(item["applicable_hosts_assessed"], coverage[key]);
            assert_eq!(item["observed_pct"], 100.0);
        }
        for item in items
            .iter()
            .filter(|c| c["verification_mode"] != "automated_http_html")
        {
            assert!(item["observed_pct"].is_null());
        }
    }

    #[test]
    fn rti_act_section_excludes_sec24_exempt_agencies_on_unmapped_checks() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../projects/gov-in-public-information");
        let load = |name: &str| -> Value {
            serde_json::from_slice(&std::fs::read(dir.join(name)).unwrap()).unwrap()
        };
        let scopes = load("host-scopes.json");
        let mut matrix = load("conformity-matrix.json");
        let mut scores = MatrixScores::new(&matrix, &scopes);
        for (domain, acts_state) in [
            ("bsf.gov.in", "observed"),
            ("drdo.gov.in", "observed"),
            ("meity.gov.in", "not_observed"),
        ] {
            let row = json!({
                "domain": domain,
                "outcome": "observed",
                "checks": {
                    "acts_tenders_link": acts_state,
                    "rti_link": "observed",
                    "pio_faa_disclosure": "observed",
                    "bilingual_unicode": "observed"
                }
            });
            scores.observe(&gigw_matrix::website_rows(&row)[0]);
        }
        scores.apply(&mut matrix);
        let rti_section = matrix["sections"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["id"] == "rti_act")
            .expect("rti_act section");
        // Only non-exempt meity.gov.in should be assessed in `rti_act` (never bsf.gov.in or drdo.gov.in).
        assert_eq!(rti_section["applicable_hosts_assessed"], json!(1));
        // 3 of 4 indicators observed for meity.gov.in -> 75.0%
        assert_eq!(rti_section["avg_observed_pct"], json!(75.0));
    }
}
