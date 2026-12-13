#![forbid(unsafe_code)]

use std::collections::HashSet;
use std::path::Path;

use aiwatchdogs_connectors::{parse_csv_bytes, DEFAULT_MAX_PARSE_ROWS};
use aiwatchdogs_core::safety::compute_sha256;
use aiwatchdogs_engines::gigw_matrix::{
    validate_website_report, website_batch_domains, TOTAL_DIRECTORY_HOSTS,
};
use aiwatchdogs_engines::gov_pages::observe_html_pages;
use serde_json::Value;

/// Exercise the actual assigned URL shapes and both sides of the W1 report
/// contract offline. All sites get identical synthetic HTML.
#[test]
fn every_pinned_website_batch_round_trips_through_the_observer_and_validator() {
    let root =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../projects/gov-in-public-information");
    let project: Value =
        serde_json::from_slice(&std::fs::read(root.with_extension("json")).unwrap()).unwrap();
    let html = "<title>Public services</title><main>Official department information and services for citizens.</main>";
    let mut hosts = HashSet::new();
    for task in project["tasks"].as_array().unwrap() {
        let payload = &task["payload"];
        let source = payload["retrieval_url"].as_str().unwrap();
        let name = source.rsplit('/').next().unwrap();
        let bytes = std::fs::read(root.join(name)).unwrap();
        assert_eq!(payload["expected_sha256"], compute_sha256(&bytes), "{name}");
        let (rows, _) = parse_csv_bytes(&bytes, source, DEFAULT_MAX_PARSE_ROWS).unwrap();
        let mut expected = website_batch_domains(&bytes).unwrap();
        let mut batch = Vec::new();
        for row in rows {
            let domain = row["domain"].as_str().unwrap();
            let url = row["url"].as_str().unwrap();
            assert!(
                hosts.insert(domain.trim_start_matches("www.").to_ascii_lowercase()),
                "duplicate host in {name}"
            );
            let report = observe_html_pages(domain, &[(url.into(), html.into(), vec![])]);
            assert_eq!(report["outcome"], "observed", "{name} {domain}");
            assert!(
                expected.remove(report["domain"].as_str().unwrap()),
                "{name} {domain}"
            );
            batch.push(report);
        }
        assert!(expected.is_empty(), "{name}");
        validate_website_report(&Value::Array(batch)).unwrap_or_else(|err| panic!("{name} {err}"));
    }
    assert_eq!(hosts.len(), TOTAL_DIRECTORY_HOSTS);
}
