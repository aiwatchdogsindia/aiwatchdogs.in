//! Shared by the build-time snapshot and runtime W1 directory loader.
use std::collections::HashSet;
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde::Deserialize;

static GOV_OR_NIC_DOMAIN_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov|nic)\.in\z")
        .expect("valid static regex")
});

/// Preserve the assigned hostname, including an explicit www label. An FQDN
/// dot and ASCII case do not distinguish two assignments.
pub fn normalize_website_domain(raw: &str) -> String {
    raw.trim().trim_end_matches('.').to_ascii_lowercase()
}

pub fn website_domain_header(name: &str) -> bool {
    ["domain", "host", "hostname"]
        .iter()
        .any(|key| name.trim().eq_ignore_ascii_case(key))
}

/// A report treats bare and www variants as one observation, but the
/// exact hostname in the assignment determines what the worker must visit.
#[derive(Default)]
pub(crate) struct WebsiteHosts {
    domains: HashSet<String>,
    distinct: HashSet<String>,
}

impl WebsiteHosts {
    pub(crate) fn insert(&mut self, raw: &str, record: usize) -> Result<(), String> {
        let domain = normalize_website_domain(raw);
        if !is_valid_gov_domain(&domain) {
            return Err(format!(
                "Invalid or missing website host at record {record}"
            ));
        }
        if !self
            .distinct
            .insert(domain.strip_prefix("www.").unwrap_or(&domain).to_owned())
        {
            return Err(format!("Repeated website host at record {record}"));
        }
        self.domains.insert(domain);
        Ok(())
    }

    pub(crate) fn finish(self) -> Result<HashSet<String>, String> {
        if self.domains.is_empty() {
            return Err("Website batch contained zero domains".into());
        }
        Ok(self.domains)
    }
}

/// Read the same assigned hosts in the CLI and the hub. Accept the historical
/// headerless first column as well as a named column in any position.
pub fn website_batch_domains(bytes: &[u8]) -> Result<HashSet<String>, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "Website batch must be UTF-8")?;
    let mut reader = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .trim(csv::Trim::All)
        .from_reader(text.trim_start_matches('\u{feff}').trim_start().as_bytes());
    let mut hosts = WebsiteHosts::default();
    let mut column = None;
    for (index, record) in reader.records().enumerate() {
        let row = record.map_err(|e| format!("Invalid website batch CSV: {e}"))?;
        if row.iter().all(str::is_empty) {
            continue;
        }
        if column.is_none() {
            let mut headers = row
                .iter()
                .enumerate()
                .filter(|(_, name)| website_domain_header(name));
            if let Some((i, _)) = headers.next() {
                if headers.next().is_some()
                    || row
                        .iter()
                        .filter(|key| key.eq_ignore_ascii_case("url"))
                        .count()
                        > 1
                {
                    return Err("Website batch has multiple domain or URL columns".into());
                }
                column = Some(i);
                continue;
            }
            column = Some(0);
        }
        hosts.insert(row.get(column.unwrap_or_default()).unwrap_or(""), index + 1)?;
    }
    hosts.finish()
}

/// Return true if `domain` is a valid lowercase `.gov.in` or `.nic.in` hostname (<= 253 chars).
pub fn is_valid_gov_domain(domain: &str) -> bool {
    let host = normalize_website_domain(domain);
    host.len() <= 253 && GOV_OR_NIC_DOMAIN_RE.is_match(&host)
}

#[derive(Deserialize)]
struct Scopes {
    total_web_hosts: usize,
    union_hosts: Vec<String>,
}

fn bare_host(host: &str) -> String {
    let host = normalize_website_domain(host);
    host.strip_prefix("www.").unwrap_or(&host).to_owned()
}

/// Only use a complete snapshot. Missing or malformed batches must not cause
/// a partial directory to replace the one bundled with a worker.
pub fn non_union_hosts(dir: &Path) -> Result<HashSet<String>, Box<dyn std::error::Error>> {
    let scopes: Scopes = serde_json::from_slice(&std::fs::read(dir.join("host-scopes.json"))?)?;
    let mut hosts = HashSet::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with("batch-") || !name.ends_with(".csv") {
            continue;
        }
        for domain in website_batch_domains(&std::fs::read(entry.path())?)? {
            if !hosts.insert(bare_host(&domain)) {
                return Err(format!("Duplicate W1 domain {domain} in {name}").into());
            }
        }
    }
    if hosts.is_empty() || hosts.len() != scopes.total_web_hosts {
        return Err("W1 batches do not match the directory size".into());
    }
    for host in scopes.union_hosts {
        if !hosts.remove(&bare_host(&host)) {
            return Err(format!("Unknown or duplicate W1 Union host {host}").into());
        }
    }
    Ok(hosts)
}
