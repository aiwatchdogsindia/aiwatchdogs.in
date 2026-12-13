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
        digest.update(std::fs::read(dir.join(name)).unwrap());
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
