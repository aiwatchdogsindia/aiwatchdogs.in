//! Shared UDISE+ identities for catalog validation and four-table state joins.
use regex::Regex;
use std::sync::LazyLock;

static NON_ALNUM_SPACE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[^a-z0-9\s]+").expect("valid NON_ALNUM_SPACE_RE"));

pub fn canonical_state_key(name: &str) -> String {
    let replaced = name.replace('&', " and ").to_lowercase();
    let cleaned = NON_ALNUM_SPACE_RE
        .replace_all(&replaced, " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    match cleaned.as_str() {
        "daman and diu and dadra and nagar haveli"
        | "dadra and nagar haveli and daman and diu"
        | "daman and diu"
        | "dadra and nagar haveli" => "dadra-nagar-haveli-daman-diu".to_string(),
        "andaman and nicobar islands" => "andaman-nicobar-islands".to_string(),
        "jammu and kashmir" => "jammu-kashmir".to_string(),
        "nct of delhi" => "delhi".to_string(),
        other => other.replace(' ', "-"),
    }
}
