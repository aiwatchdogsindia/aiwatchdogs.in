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
        | "the dadra and nagar haveli and daman and diu"
        | "dadra and nagar haveli daman and diu"
        | "the dadra and nagar haveli daman and diu"
        | "daman and diu dadra and nagar haveli"
        | "dadra nagar haveli and daman diu"
        | "dadra nagar haveli daman diu"
        | "dnh and dd"
        | "dnh dd"
        | "dnhdd"
        | "d and n haveli and d and d"
        | "daman and diu"
        | "dadra and nagar haveli" => "dadra-nagar-haveli-daman-diu".to_string(),
        "andaman and nicobar islands"
        | "andaman and nicobar"
        | "andaman nicobar islands"
        | "andaman nicobar"
        | "a and n islands"
        | "a n islands" => "andaman-nicobar-islands".to_string(),
        "jammu and kashmir" | "jammu kashmir" | "j and k" => "jammu-kashmir".to_string(),
        "nct of delhi" | "nct delhi" | "national capital territory of delhi" => "delhi".to_string(),
        "all india" => "india".to_string(),
        "orissa" => "odisha".to_string(),
        "pondicherry" => "puducherry".to_string(),
        other => other.replace(' ', "-"),
    }
}

#[cfg(test)]
mod tests {
    use super::canonical_state_key;

    #[test]
    fn canonicalizes_indian_state_and_ut_aliases() {
        for (raw, expected) in [
            (
                "Dadra & Nagar Haveli, Daman & Diu",
                "dadra-nagar-haveli-daman-diu",
            ),
            (
                "The Dadra and Nagar Haveli and Daman and Diu",
                "dadra-nagar-haveli-daman-diu",
            ),
            (
                "Dadra & Nagar Haveli & Daman & Diu",
                "dadra-nagar-haveli-daman-diu",
            ),
            ("Andaman & Nicobar", "andaman-nicobar-islands"),
            ("A & N Islands", "andaman-nicobar-islands"),
            ("A.N. Islands", "andaman-nicobar-islands"),
            ("NCT Delhi", "delhi"),
            ("NCT of Delhi", "delhi"),
            ("All India", "india"),
            ("All-India", "india"),
            ("Jammu & Kashmir", "jammu-kashmir"),
            ("J & K", "jammu-kashmir"),
            ("Orissa", "odisha"),
            ("Pondicherry", "puducherry"),
        ] {
            assert_eq!(canonical_state_key(raw), expected, "{raw}");
        }
    }
}
