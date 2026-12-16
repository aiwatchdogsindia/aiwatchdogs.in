//! Reconstruct the shared rule fingerprints independently from the source tree.
use aiwatchdogs_engines::{registry::get_engine_fingerprint, Context};
use sha2::{Digest, Sha256};
use std::path::Path;

fn source_digest(krate: &str, names: &[&str]) -> String {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(krate)
        .join("src");
    let mut digest = Sha256::new();
    for &name in names {
        digest.update(name.as_bytes());
        digest.update([0]);
        if name == "reading_verifier.sha256" {
            let reading = source_digest(krate, &["reading_verifier.rs", "reading_verifier/eci.rs"]);
            digest.update(reading.as_bytes());
        } else {
            digest.update(std::fs::read(dir.join(name)).unwrap());
        }
        digest.update([0]);
    }
    hex::encode(digest.finalize())
}

#[test]
fn shared_project_rules_are_part_of_the_recorded_script_hash() {
    let sources = source_digest(
        "aiwatchdogs-projects",
        &[
            "police.rs",
            "reading.rs",
            "reading/bundle.rs",
            "redos.rs",
            "schema.rs",
            "udise.rs",
        ],
    );
    for code in ["P1", "P5", "R1", "W1"] {
        let mut manifest = get_engine_fingerprint(code, &Context::new(), None).unwrap();
        assert_eq!(manifest["projects_sha256"], sources, "{code}");
        let fields = manifest.as_object_mut().unwrap();
        let expected = fields.remove("combined_hash").unwrap();
        fields.remove("effective_config");
        let sorted: std::collections::BTreeMap<_, _> = fields.iter().collect();
        assert_eq!(
            expected,
            hex::encode(Sha256::digest(serde_json::to_vec(&sorted).unwrap())),
            "{code}"
        );
    }
}

#[test]
fn website_fingerprint_tracks_the_active_exclusions_independently_of_order() {
    // The verifier intentionally snapshots its scope once per worker. Give
    // each fixture its own process without changing the parent environment.
    const PROBE: &str = "AWD_TEST_W1_SCOPE_HASH";
    if let Some(path) = std::env::var_os(PROBE) {
        let fp = get_engine_fingerprint("W1", &Context::new(), None).unwrap();
        std::fs::write(path, fp["combined_hash"].as_str().unwrap()).unwrap();
        return;
    }

    let run = |batch: &str, union: &str| {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("gov-in-public-information");
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("batch-0001.csv"), batch).unwrap();
        std::fs::write(
            dir.join("host-scopes.json"),
            serde_json::json!({
                "total_web_hosts": 3, "union_hosts":[union]
            })
            .to_string(),
        )
        .unwrap();
        let path = root.path().join("result");
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "website_fingerprint_tracks_the_active_exclusions_independently_of_order",
            ])
            .env(PROBE, &path)
            .env("AIWATCHDOGS_PROJECTS_DIR", root.path())
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        std::fs::read_to_string(&path).unwrap()
    };
    let batch = "domain\na.gov.in\nb.gov.in\nc.gov.in\n";
    let base = run(batch, "a.gov.in");
    assert_eq!(
        base,
        run("domain\nC.gov.in\na.gov.in\nb.gov.in\n", "a.gov.in")
    );
    assert_ne!(base, run(batch, "b.gov.in"));
}

#[test]
fn verifier_digest_includes_the_directory_loader_and_build_snapshot_rules() {
    let sources = source_digest(
        "aiwatchdogs-verifiers",
        &[
            "lib.rs",
            "gigw_matrix.rs",
            "reading_verifier.sha256",
            "swarm_verifier.rs",
            "website_directory.rs",
            "../build.rs",
        ],
    );
    for code in ["W1", "R1"] {
        let manifest = get_engine_fingerprint(code, &Context::new(), None).unwrap();
        assert_eq!(manifest["verifiers_sha256"], sources, "{code}");
        if code == "R1" {
            assert_eq!(
                manifest["engine_module_sha256"],
                source_digest(
                    "aiwatchdogs-verifiers",
                    &["reading_verifier.rs", "reading_verifier/eci.rs"]
                )
            );
        }
    }
}

#[test]
fn method_fingerprints_record_the_locked_protocol_dependency() {
    let lock = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../Cargo.lock");
    let text = std::fs::read_to_string(lock).unwrap().replace("\r\n", "\n");
    let mut packages: Vec<String> = Vec::new();
    for section in text.split("[[package]]").skip(1) {
        let mut identity: Vec<&str> = Vec::new();
        let mut is_protocol = false;
        for raw_line in section.lines() {
            let line = raw_line.trim();
            if line.starts_with('[') {
                break;
            }
            if line == r#"name = "crowdsourcecompute""# {
                is_protocol = true;
            }
            if line.starts_with("name = ")
                || line.starts_with("version = ")
                || line.starts_with("source = ")
                || line.starts_with("checksum = ")
            {
                identity.push(line);
            }
        }
        if is_protocol && identity.len() >= 2 {
            packages.push(identity.join("\n"));
        }
    }
    assert!(!packages.is_empty());
    packages.sort();
    let expected = hex::encode(Sha256::digest(packages.join("\n\n").as_bytes()));
    for code in ["M8", "P1", "UB1", "R1", "W1"] {
        let fp = get_engine_fingerprint(code, &Context::new(), None).unwrap();
        assert_eq!(fp["crowdsourcecompute_sha256"], expected, "{code}");
    }
}
