#![forbid(unsafe_code)]
#![allow(dead_code)]

use std::path::{Path, PathBuf};
use tokio::sync::{RwLock, RwLockReadGuard, RwLockWriteGuard};

/// Process-global read/write lock protecting environment variable and working directory state
/// within a single integration test binary.
///
/// Non-mutating tests acquire a shared read lock (`EnvGuard::read().await`) so they execute
/// fully in parallel. Env-mutating tests acquire an exclusive write lock (`EnvGuard::write().await`)
/// so no concurrent test can observe transient mutations (e.g. `AIWATCHDOGS_REQUIRE_POSTGRES=1`,
/// `AIWATCHDOGS_TOKEN_PEPPER`, `VERCEL=1`, `AIWATCHDOGS_REQUIRE_GITHUB_VERIFIED_QUORUM=1`).
static ENV_LOCK: RwLock<()> = RwLock::const_new(());

pub struct EnvGuard {
    saved: Vec<(String, Option<String>)>,
    saved_cwd: Option<PathBuf>,
    // Declared last so `Drop::drop` restores env vars and cwd before releasing the write lock.
    _lock: RwLockWriteGuard<'static, ()>,
}

impl EnvGuard {
    /// Acquire shared read access for tests that do not mutate process-global env vars.
    pub async fn read() -> RwLockReadGuard<'static, ()> {
        ENV_LOCK.read().await
    }

    /// Acquire shared read access from a synchronous `#[test]` outside any Tokio runtime.
    pub fn read_blocking() -> RwLockReadGuard<'static, ()> {
        ENV_LOCK.blocking_read()
    }

    /// Acquire exclusive write access for tests that mutate process-global env vars or cwd.
    pub async fn write() -> Self {
        let lock = ENV_LOCK.write().await;
        Self {
            saved: Vec::new(),
            saved_cwd: None,
            _lock: lock,
        }
    }

    /// Acquire exclusive write access from a synchronous `#[test]` outside any Tokio runtime.
    pub fn write_blocking() -> Self {
        let lock = ENV_LOCK.blocking_write();
        Self {
            saved: Vec::new(),
            saved_cwd: None,
            _lock: lock,
        }
    }

    pub fn set(&mut self, key: &str, val: &str) {
        if !self.saved.iter().any(|(k, _)| k == key) {
            self.saved.push((key.to_string(), std::env::var(key).ok()));
        }
        std::env::set_var(key, val);
    }

    pub fn remove(&mut self, key: &str) {
        if !self.saved.iter().any(|(k, _)| k == key) {
            self.saved.push((key.to_string(), std::env::var(key).ok()));
        }
        std::env::remove_var(key);
    }

    pub fn set_current_dir(&mut self, dir: &Path) -> std::io::Result<()> {
        if self.saved_cwd.is_none() {
            self.saved_cwd = Some(std::env::current_dir()?);
        }
        std::env::set_current_dir(dir)
    }

    /// Restore all env vars and cwd modified so far while keeping the exclusive write lock held.
    pub fn restore(&mut self) {
        if let Some(prev_cwd) = self.saved_cwd.take() {
            let _ = std::env::set_current_dir(prev_cwd);
        }
        for (k, prev) in self.saved.drain(..).rev() {
            match prev {
                Some(v) => std::env::set_var(&k, v),
                None => std::env::remove_var(&k),
            }
        }
    }
}

impl Drop for EnvGuard {
    fn drop(&mut self) {
        self.restore();
    }
}

/// Strip comments and string/char literals while preserving newlines so brace matching and
/// identifier checks in `assert_every_test_holds_env_lock` never misfire on string contents.
fn strip_rust_comments_and_strings(src: &str) -> String {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        // Line comment
        if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'/' {
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        // Nested block comment
        if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
            let mut depth = 1usize;
            i += 2;
            while i < len && depth > 0 {
                if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
                    depth += 1;
                    i += 2;
                } else if bytes[i] == b'*' && i + 1 < len && bytes[i + 1] == b'/' {
                    depth -= 1;
                    i += 2;
                } else {
                    if bytes[i] == b'\n' {
                        out.push('\n');
                    }
                    i += 1;
                }
            }
            continue;
        }
        // Raw string literal: r"...", r#"..."#, br"...", br#"..."#
        let is_raw_str = (bytes[i] == b'r'
            && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_')))
            || (bytes[i] == b'b'
                && i + 1 < len
                && bytes[i + 1] == b'r'
                && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_')));
        if is_raw_str {
            let start = if bytes[i] == b'b' { i + 2 } else { i + 1 };
            let mut j = start;
            while j < len && bytes[j] == b'#' {
                j += 1;
            }
            if j < len && bytes[j] == b'"' {
                let hashes = j - start;
                i = j + 1;
                out.push_str("\"\"");
                while i < len {
                    if bytes[i] == b'"' {
                        let mut h = 0;
                        while h < hashes && i + 1 + h < len && bytes[i + 1 + h] == b'#' {
                            h += 1;
                        }
                        if h == hashes {
                            i += 1 + hashes;
                            break;
                        }
                    }
                    if bytes[i] == b'\n' {
                        out.push('\n');
                    }
                    i += 1;
                }
                continue;
            }
        }
        // Normal string literal
        if bytes[i] == b'"' {
            i += 1;
            out.push_str("\"\"");
            while i < len {
                if bytes[i] == b'\\' {
                    i += 2;
                    continue;
                }
                if bytes[i] == b'"' {
                    i += 1;
                    break;
                }
                if bytes[i] == b'\n' {
                    out.push('\n');
                }
                i += 1;
            }
            continue;
        }
        // Char literal (distinguished from lifetime `'a`)
        if bytes[i] == b'\'' {
            if i + 2 < len && bytes[i + 1] == b'\\' {
                // Escaped char like '\'', '\n', '\x7f', '\u{...}'
                let mut j = i + 2;
                while j < len && bytes[j] != b'\'' && bytes[j] != b'\n' {
                    j += 1;
                }
                if j < len && bytes[j] == b'\'' {
                    out.push_str("''");
                    i = j + 1;
                    continue;
                }
            } else if i + 2 < len && bytes[i + 2] == b'\'' && bytes[i + 1] != b'\n' {
                out.push_str("''");
                i += 3;
                continue;
            }
        }

        if let Some(ch) = src[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

/// Structural regression guard: asserts that every `#[test]` / `#[tokio::test]` function in an
/// env-mutating test file acquires `EnvGuard` (`read`/`write`) and never mutates process env vars
/// or cwd directly outside `EnvGuard`.
pub fn assert_every_test_holds_env_lock(src: &str, file_label: &str) {
    let cleaned = strip_rust_comments_and_strings(src);

    for forbidden in ["set_var(", "remove_var(", "set_current_dir("] {
        // Allow `env.set_current_dir(` (method call on EnvGuard), forbid `std::env::set_current_dir(` / `env::set_current_dir(`
        if forbidden == "set_current_dir(" {
            assert!(
                !cleaned.contains("env::set_current_dir("),
                "{file_label}: raw env::set_current_dir() found; use EnvGuard::set_current_dir() so cwd is always restored under the write lock"
            );
        } else {
            assert!(
                !cleaned.contains(forbidden),
                "{file_label}: raw {forbidden} found; mutate process env vars only via EnvGuard::set()/remove()"
            );
        }
    }

    let bytes = cleaned.as_bytes();
    let len = bytes.len();
    let mut pos = 0usize;
    let mut checked = 0usize;

    while pos < len {
        let rest = &cleaned[pos..];
        let next_sync = rest.find("#[test]");
        let next_async = rest.find("#[tokio::test");
        let rel = match (next_sync, next_async) {
            (Some(a), Some(b)) => a.min(b),
            (Some(a), None) => a,
            (None, Some(b)) => b,
            (None, None) => break,
        };
        let attr_start = pos + rel;
        let is_async_attr = cleaned[attr_start..].starts_with("#[tokio::test");

        // Find the `fn <name>` following this attribute (skipping other attributes).
        let after_attr = &cleaned[attr_start..];
        let Some(fn_rel) = after_attr.find("fn ") else {
            break;
        };
        let fn_pos = attr_start + fn_rel;
        let name_start = fn_pos + 3;
        let name_end = cleaned[name_start..]
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .map(|o| name_start + o)
            .unwrap_or(len);
        let fn_name = &cleaned[name_start..name_end];

        let Some(brace_rel) = cleaned[name_end..].find('{') else {
            break;
        };
        let body_start = name_end + brace_rel;
        let mut depth = 0usize;
        let mut body_end = body_start;
        for (idx, ch) in cleaned[body_start..].char_indices() {
            match ch {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        body_end = body_start + idx + 1;
                        break;
                    }
                }
                _ => {}
            }
        }
        assert!(
            body_end > body_start,
            "{file_label}: unbalanced braces in {fn_name}"
        );
        let body = &cleaned[body_start..body_end];
        pos = body_end;

        if fn_name == "meta_every_test_in_file_holds_env_lock" {
            continue;
        }
        checked += 1;

        let has_read =
            body.contains("EnvGuard::read(") || body.contains("EnvGuard::read_blocking(");
        let has_write =
            body.contains("EnvGuard::write(") || body.contains("EnvGuard::write_blocking(");
        assert!(
            has_read || has_write,
            "{file_label}: test `{fn_name}` does not acquire EnvGuard::read/write — add `let _env = EnvGuard::{}();` to prevent process-global env races",
            if is_async_attr { "read().await" } else { "read_blocking" }
        );
        assert!(
            !(has_read && has_write),
            "{file_label}: test `{fn_name}` acquires BOTH EnvGuard::read and EnvGuard::write — use EnvGuard::write only to avoid RwLock upgrade deadlock"
        );
        if is_async_attr {
            assert!(
                !body.contains("EnvGuard::read_blocking(")
                    && !body.contains("EnvGuard::write_blocking("),
                "{file_label}: async test `{fn_name}` must use EnvGuard::read().await / write().await, not blocking_*()"
            );
        }
    }

    assert!(
        checked > 0,
        "{file_label}: meta_every_test_in_file_holds_env_lock found 0 tests to validate"
    );
}
