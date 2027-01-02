//! Canonical keys for comparing coding agents, models and handles without homoglyph,
//! punctuation or zero-width tricks.

use regex::Regex;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

/// Fold common Cyrillic, Greek, and fullwidth ASCII lookalikes to canonical lowercase ASCII
/// so decorative homoglyphs cannot bypass pairwise handle/harness/model independence checks.
pub fn fold_confusable_char(ch: char) -> char {
    match ch {
        '\u{0430}' | '\u{0410}' | '\u{03B1}' | '\u{0391}' => 'a',
        '\u{0432}' | '\u{0412}' | '\u{0392}' => 'b',
        '\u{0441}' | '\u{0421}' | '\u{03F2}' => 'c',
        '\u{0501}' => 'd',
        '\u{0435}' | '\u{0415}' | '\u{03B5}' | '\u{0395}' => 'e',
        '\u{04BB}' | '\u{041D}' | '\u{0397}' => 'h',
        '\u{0456}' | '\u{0406}' | '\u{03B9}' | '\u{0399}' => 'i',
        '\u{0458}' | '\u{0408}' => 'j',
        '\u{043A}' | '\u{041A}' | '\u{03BA}' | '\u{039A}' => 'k',
        '\u{043C}' | '\u{041C}' | '\u{039C}' => 'm',
        '\u{043E}' | '\u{041E}' | '\u{03BF}' | '\u{039F}' => 'o',
        '\u{0440}' | '\u{0420}' | '\u{03C1}' | '\u{03A1}' => 'p',
        '\u{0455}' | '\u{0405}' => 's',
        '\u{0442}' | '\u{0422}' | '\u{03C4}' | '\u{03A4}' => 't',
        '\u{0443}' | '\u{0423}' | '\u{03C5}' | '\u{03A5}' => 'y',
        '\u{0445}' | '\u{0425}' | '\u{03C7}' | '\u{03A7}' => 'x',
        '\u{03BD}' => 'v',
        '\u{039D}' => 'n',
        '\u{0396}' => 'z',
        '\u{FF10}'..='\u{FF19}' => char::from_u32(ch as u32 - 0xFF10 + '0' as u32).unwrap_or(ch),
        '\u{FF21}'..='\u{FF3A}' => char::from_u32(ch as u32 - 0xFF21 + 'a' as u32).unwrap_or(ch),
        '\u{FF41}'..='\u{FF5A}' => char::from_u32(ch as u32 - 0xFF41 + 'a' as u32).unwrap_or(ch),
        other => other.to_ascii_lowercase(),
    }
}

/// Strip Unicode control (`Cc`), invisible format (`Cf`, e.g. ZWSP/WJ/SHY/bidi), and
/// nonspacing combining marks (`Mn`) after NFKD decomposition.
pub fn strip_invisible_and_marks(raw: &str) -> String {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"[\p{Cc}\p{Cf}\p{Mn}]").expect("valid Cc/Cf/Mn regex"));
    let nfkd: String = raw.trim().nfkd().collect();
    re.replace_all(&nfkd, "").into_owned()
}

/// Produce a canonical hyphen-normalized independence key after NFKD normalization, stripping
/// invisible/format/combining chars, and homoglyph folding so trivial punctuation/wrapper/
/// zero-width/homoglyph tricks collapse to the same key.
pub fn canonical_independence_key(raw: &str) -> String {
    let cleaned = strip_invisible_and_marks(raw);
    let mut out = String::with_capacity(cleaned.len());
    let mut prev_sep = false;
    for ch in cleaned.chars() {
        let lower = fold_confusable_char(ch);
        if lower.is_ascii_alphanumeric() {
            out.push(lower);
            prev_sep = false;
        } else if !out.is_empty() && !prev_sep {
            out.push('-');
            prev_sep = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    out
}

/// Canonicalize common coding-agent product spellings (returns `None` if not a built-in alias).
pub fn canonical_coding_agent_alias(normalized_space_key: &str) -> Option<&'static str> {
    match normalized_space_key {
        "claude code" | "claudecode" => Some("Claude Code"),
        "codex" | "codex cli" | "openai codex" => Some("Codex"),
        "gemini cli" | "gemini" | "google gemini" | "google gemini cli" => Some("Gemini CLI"),
        "antigravity" | "antigravity cli" | "google antigravity" | "agy" => Some("Antigravity"),
        "cursor" | "cursor agent" | "cursor cli" => Some("Cursor"),
        "github copilot" | "github copilot cli" | "copilot" | "copilot cli" => {
            Some("GitHub Copilot")
        }
        "windsurf" | "windsurf ide" => Some("Windsurf"),
        "aider" => Some("Aider"),
        "cline" => Some("Cline"),
        "opencode" | "open code" => Some("OpenCode"),
        "roo code" | "roocode" => Some("Roo Code"),
        "devin" => Some("Devin"),
        "amp" | "amp cli" => Some("Amp"),
        "kiro" | "kiro agent" => Some("Kiro"),
        "hermes agent" | "hermes" => Some("Hermes Agent"),
        "grok build" | "grok" | "grok agent" | "grok cli" | "xai grok" => Some("Grok Build"),
        "muse code" | "musecode" | "muse" => Some("Muse Code"),
        "chatgpt" => Some("ChatGPT"),
        _ => None,
    }
}

/// Normalize a raw harness string into an independence comparison key (confusable-safe,
/// zero-width-safe, and punctuation-safe: folds homoglyphs and separators BEFORE alias lookup).
pub fn norm_harness_key(raw: &str) -> String {
    let folded = canonical_independence_key(raw);
    if folded.is_empty() {
        return String::new();
    }
    let space_key = folded.replace('-', " ");
    match canonical_coding_agent_alias(&space_key) {
        Some(alias) => canonical_independence_key(alias),
        None => folded,
    }
}

pub fn norm_model_key(raw: &str) -> String {
    canonical_independence_key(raw)
}
