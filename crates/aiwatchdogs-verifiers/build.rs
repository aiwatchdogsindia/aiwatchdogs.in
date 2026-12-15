//! Keep standalone W1 workers independent of the original source checkout.
use std::path::{Path, PathBuf};

#[path = "src/website_directory.rs"]
mod website_directory;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = Path::new("../../projects/gov-in-public-information");
    println!("cargo:rerun-if-changed={}", dir.display());
    println!("cargo:rerun-if-changed=src/website_directory.rs");
    let scopes_path = dir.join("host-scopes.json");
    println!("cargo:rerun-if-changed={}", scopes_path.display());
    let mut batch_paths: Vec<PathBuf> = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if name.starts_with("batch-") && name.ends_with(".csv") {
                batch_paths.push(path);
            }
        }
    }
    batch_paths.sort();
    for path in &batch_paths {
        println!("cargo:rerun-if-changed={}", path.display());
    }
    let mut hosts: Vec<_> = website_directory::non_union_hosts(dir)?
        .into_iter()
        .collect();
    hosts.sort_unstable();
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("Cargo build directory"));
    std::fs::write(out.join("w1-non-union.txt"), hosts.join("\n"))?;
    Ok(())
}
