//! Project catalog loader, header indexer, and alias/code maps.

use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use aiwatchdogs_core::safety::compute_sha256;
use serde::de::{IgnoredAny, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::schema::{
    former_slugs, project_mission_id, validate_project, CANONICAL_PROJECT_CODES, DEFAULT_PRIORITY,
    KNOWN_METHODOLOGIES, MAX_FORMER_SLUGS, PROJECT_CODE_RE, RESERVED_MISSION_SLUGS, SHA256_RE,
    SLUG_RE, VALID_PILLARS, VALID_STATUSES,
};

pub const POLICE_FINANCES_PROJECT_SLUG: &str = "police-finances";
pub const GOV_IN_PUBLIC_INFORMATION_PROJECT_SLUG: &str = "gov-in-public-information";
pub const UNION_BUDGET_PROJECT_SLUG: &str = "union-budget-unspent-funds";
pub const ONE_ROAD_TWO_BILLS_PROJECT_SLUG: &str = "one-road-two-bills";
pub const ONE_TEACHER_FIVE_GRADES_PROJECT_SLUG: &str = "one-teacher-five-grades";
pub const PARLIAMENTS_TO_DO_LIST_PROJECT_SLUG: &str = "parliaments-to-do-list";
pub const ONLY_ONE_BID_PROJECT_SLUG: &str = "only-one-bid";
pub const SOVEREIGN_LIES_PROJECT_SLUG: &str = "sovereign-lies";
pub const AUDITING_GOVERNMENT_EXAMS_PROJECT_SLUG: &str = "auditing-government-exams";
pub const INNOCENT_BUT_LOCKED_UP_PROJECT_SLUG: &str = "innocent-but-locked-up";

/// Canonical slug-to-code lookup backed by [`CANONICAL_PROJECT_CODES`] (B-ARCH-9).
pub fn canonical_project_code(slug: &str) -> Option<&'static str> {
    let norm = slug.trim();
    CANONICAL_PROJECT_CODES
        .iter()
        .find(|&&(s, _)| s.eq_ignore_ascii_case(norm))
        .map(|&(_, code)| code)
}

pub const TRUST_ANCHOR_REPO_URL: &str = "https://github.com/aiwatchdogsindia/aiwatchdogs.in";

/// Maximum size permitted when reading any project manifest JSON file on disk (64 MiB).
const MAX_PROJECT_JSON_BYTES: u64 = 64 * 1024 * 1024;
const FILES_FINGERPRINT_PREFIX: &[u8] = b"files-v3:";
static ATOMIC_TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[cfg(unix)]
fn unix_o_nofollow() -> i32 {
    #[cfg(any(
        target_os = "macos",
        target_os = "ios",
        target_os = "freebsd",
        target_os = "openbsd",
        target_os = "netbsd",
        target_os = "dragonfly"
    ))]
    {
        0x0100
    }
    #[cfg(all(
        target_os = "linux",
        any(
            target_arch = "arm",
            target_arch = "aarch64",
            target_arch = "powerpc",
            target_arch = "powerpc64"
        )
    ))]
    {
        0o100000
    }
    #[cfg(all(
        target_os = "linux",
        not(any(
            target_arch = "arm",
            target_arch = "aarch64",
            target_arch = "powerpc",
            target_arch = "powerpc64"
        ))
    ))]
    {
        0o400000
    }
    #[cfg(not(any(
        target_os = "macos",
        target_os = "ios",
        target_os = "freebsd",
        target_os = "openbsd",
        target_os = "netbsd",
        target_os = "dragonfly",
        target_os = "linux"
    )))]
    {
        0
    }
}

fn open_regular_file_nofollow(path: &Path) -> std::io::Result<fs::File> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let flag = unix_o_nofollow();
        if flag != 0 {
            opts.custom_flags(flag);
        }
    }
    opts.open(path)
}

fn meta_to_index_entry(path: &Path, meta: &fs::Metadata) -> CatalogIndexFileMeta {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let len = meta.len();
    let (mtime_secs, mtime_nanos) = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or((None, None), |d| {
            (Some(d.as_secs() as i64), Some(d.subsec_nanos()))
        });
    CatalogIndexFileMeta {
        name,
        len,
        mtime_secs,
        mtime_nanos,
    }
}

fn is_regular_non_symlink_file(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|meta| meta.file_type().is_file() && !meta.file_type().is_symlink())
        .unwrap_or(false)
}

fn read_regular_project_file_and_meta(
    path: &Path,
    limit: u64,
) -> Result<(Vec<u8>, CatalogIndexFileMeta), String> {
    let sym_meta = fs::symlink_metadata(path).map_err(|e| {
        format!(
            "Failed reading metadata for project manifest '{}': {e}",
            path.display()
        )
    })?;
    if sym_meta.file_type().is_symlink() || !sym_meta.file_type().is_file() {
        return Err(format!(
            "Refused non-regular or symlink project manifest '{}'.",
            path.display()
        ));
    }
    if sym_meta.len() > limit {
        return Err(format!(
            "Project manifest '{}' size ({} bytes) exceeds maximum limit of {} bytes.",
            path.display(),
            sym_meta.len(),
            limit
        ));
    }
    let file = open_regular_file_nofollow(path)
        .map_err(|e| format!("Failed opening project manifest '{}': {e}", path.display()))?;
    let fd_meta = file.metadata().map_err(|e| {
        format!(
            "Failed inspecting opened project manifest '{}': {e}",
            path.display()
        )
    })?;
    if !fd_meta.file_type().is_file() {
        return Err(format!(
            "Refused non-regular or symlink project manifest '{}'.",
            path.display()
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if fd_meta.dev() != sym_meta.dev() || fd_meta.ino() != sym_meta.ino() {
            return Err(format!(
                "Refused project manifest '{}' replaced during open (TOCTOU mismatch).",
                path.display()
            ));
        }
    }
    if fd_meta.len() > limit {
        return Err(format!(
            "Project manifest '{}' size ({} bytes) exceeds maximum limit of {} bytes.",
            path.display(),
            fd_meta.len(),
            limit
        ));
    }
    let entry_meta = meta_to_index_entry(path, &fd_meta);
    let mut bytes = Vec::with_capacity((fd_meta.len() as usize).min(1024 * 1024));
    file.take(limit.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Failed reading project manifest '{}': {e}", path.display()))?;
    if bytes.len() as u64 > limit {
        return Err(format!(
            "Project manifest '{}' exceeded maximum read limit of {} bytes.",
            path.display(),
            limit
        ));
    }
    Ok((bytes, entry_meta))
}

fn read_regular_manifest_bytes_and_meta(
    path: &Path,
) -> Result<(Vec<u8>, CatalogIndexFileMeta), String> {
    read_regular_project_file_and_meta(path, MAX_PROJECT_JSON_BYTES)
}

/// Use the same file checks and size limit for published website batches
/// and for the evidence used to verify a submission.
pub fn read_website_batch_file(
    projects_dir: &Path,
    mission_slug: &str,
    filename: &str,
) -> Result<Vec<u8>, String> {
    // Match the CLI's 8 MiB maximum protocol input.
    const MAX_WEBSITE_BATCH_BYTES: u64 = 8 * 1024 * 1024;
    if mission_slug.is_empty()
        || !mission_slug
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        || !filename.ends_with(".csv")
        || filename.contains(['/', '\\', ':'])
        || filename.contains("..")
    {
        return Err("Invalid website batch filename or project slug".into());
    }
    let root = projects_dir
        .canonicalize()
        .map_err(|_| "Missing projects directory")?;
    let directory = root.join(mission_slug);
    if directory.canonicalize().as_ref().ok() != Some(&directory) {
        return Err("Invalid website batch directory".into());
    }
    read_regular_project_file_and_meta(&directory.join(filename), MAX_WEBSITE_BATCH_BYTES)
        .map(|(bytes, _)| bytes)
        .map_err(|_| format!("Assigned W1 batch CSV '{mission_slug}/{filename}' is unavailable or exceeds the size limit"))
}

pub(crate) fn read_regular_project_bytes_bounded(path: &Path) -> Result<Vec<u8>, String> {
    read_regular_manifest_bytes_and_meta(path).map(|(bytes, _)| bytes)
}

/// One loaded project manifest file on disk (valid or invalid).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectFile {
    pub path: PathBuf,
    pub data: Value,
    pub errors: Vec<String>,
}

impl ProjectFile {
    pub fn is_valid(&self) -> bool {
        self.errors.is_empty()
    }

    pub fn filename(&self) -> String {
        self.path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    }

    pub fn stem(&self) -> String {
        self.path
            .file_stem()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    }

    pub fn slug(&self) -> &str {
        self.data.get("slug").and_then(Value::as_str).unwrap_or("")
    }

    pub fn project_code(&self) -> Option<String> {
        self.data
            .get("project_code")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    }

    pub fn methodology_code(&self) -> Option<String> {
        self.data
            .get("methodology_code")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    }

    pub fn title(&self) -> &str {
        self.data.get("title").and_then(Value::as_str).unwrap_or("")
    }

    pub fn pillar(&self) -> &str {
        self.data
            .get("pillar")
            .and_then(Value::as_str)
            .unwrap_or("")
    }

    pub fn status(&self) -> &str {
        self.data
            .get("status")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("active")
    }

    pub fn priority(&self) -> u32 {
        self.data
            .get("priority")
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok())
            .unwrap_or(DEFAULT_PRIORITY)
    }

    pub fn formerly(&self) -> Vec<String> {
        former_slugs(&self.data)
    }

    pub fn task_count(&self) -> usize {
        self.data
            .get("tasks")
            .and_then(Value::as_array)
            .map_or(0, Vec::len)
    }
}

/// Metadata and diagnostics for a project manifest file that failed validation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvalidProjectFile {
    pub path: PathBuf,
    pub filename: String,
    pub stem: String,
    pub slug: Option<String>,
    pub formerly: Vec<String>,
    pub errors: Vec<String>,
}

/// Result of loading and cross-validating all project manifests in a `projects/` directory.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogLoadResult {
    pub valid: Vec<ProjectFile>,
    pub invalid: Vec<InvalidProjectFile>,
    pub all_present_stems: Vec<String>,
}

impl CatalogLoadResult {
    /// Return mission IDs (`project-<slug>`) for all invalid files present on disk so Hub sync
    /// preserves their last working database copy instead of archiving them.
    pub fn invalid_present_mission_ids(&self) -> Vec<String> {
        let mut ids: HashSet<String> = HashSet::new();
        for inv in &self.invalid {
            if !inv.stem.is_empty() && SLUG_RE.is_match(&inv.stem) {
                ids.insert(project_mission_id(&inv.stem));
            }
            if let Some(ref slug) = inv.slug {
                if SLUG_RE.is_match(slug) {
                    ids.insert(project_mission_id(slug));
                }
            }
            for old in &inv.formerly {
                if SLUG_RE.is_match(old) {
                    ids.insert(project_mission_id(old));
                }
            }
        }
        let mut out: Vec<String> = ids.into_iter().collect();
        out.sort();
        out
    }
}

/// Prebuilt lightweight catalog index filename inside `projects/` (leading `_` is skipped by
/// `try_project_paths`, avoiding ~68 MiB full manifest reads during fast-path Hub cold starts).
pub const CATALOG_INDEX_FILENAME: &str = "_catalog_index.json";

/// File metadata used to validate that a prebuilt `_catalog_index.json` matches the on-disk
/// manifest directory via `stat()` without re-reading manifest bytes.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct CatalogIndexFileMeta {
    pub name: String,
    pub len: u64,
    #[serde(default)]
    pub mtime_secs: Option<i64>,
    #[serde(default)]
    pub mtime_nanos: Option<u32>,
}

/// Prebuilt fingerprint + header index written at build time (`_catalog_index.json`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct CatalogIndex {
    pub version: u32,
    pub fingerprint_hex: String,
    pub files: Vec<CatalogIndexFileMeta>,
    pub headers: Vec<ProjectHeader>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub archived_slugs: Vec<String>,
}

/// Lightweight project header extracted without loading full task payloads into memory.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ProjectHeader {
    pub slug: String,
    pub project_code: Option<String>,
    pub methodology_code: Option<String>,
    pub title: String,
    pub pillar: String,
    pub status: String,
    pub priority: u32,
    pub formerly: Vec<String>,
    pub task_count: usize,
}

/// Fallible directory scanner that returns `Err` whenever `projects_dir` cannot be read or any
/// directory entry fails I/O, rather than silently returning an empty catalog (D-79).
pub fn try_project_paths(projects_dir: &Path) -> Result<Vec<PathBuf>, String> {
    if !projects_dir.is_dir() {
        return Err(format!(
            "Projects directory does not exist or is not a directory: {}",
            projects_dir.display()
        ));
    }
    let entries = fs::read_dir(projects_dir).map_err(|e| {
        format!(
            "Failed to read projects directory '{}': {e}",
            projects_dir.display()
        )
    })?;
    let mut paths: Vec<PathBuf> = Vec::new();
    for entry_res in entries {
        let entry = entry_res.map_err(|e| {
            format!(
                "Failed reading entry in projects directory '{}': {e}",
                projects_dir.display()
            )
        })?;
        let p = entry.path();
        if p.extension().is_some_and(|ext| ext == "json")
            && p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|name| !name.starts_with('_'))
        {
            // A stat failure is not a deletion. Never silently archive a project
            // because its directory entry could not be classified.
            let kind = entry.file_type().map_err(|e| {
                format!(
                    "Failed reading file type for project '{}': {e}",
                    p.display()
                )
            })?;
            if kind.is_file() {
                paths.push(p);
            }
        }
    }
    paths.sort();
    Ok(paths)
}

/// Return all sorted `*.json` paths in `projects_dir`, skipping `_`-prefixed templates.
pub fn project_paths(projects_dir: &Path) -> Vec<PathBuf> {
    try_project_paths(projects_dir).unwrap_or_default()
}

/// Locate the default `projects/` directory from environment variables or current working directory.
pub fn default_projects_dir() -> PathBuf {
    if let Ok(explicit) = std::env::var("AIWATCHDOGS_PROJECTS_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    let mut candidates = Vec::new();
    if let Ok(repo_root) = std::env::var("AIWATCHDOGS_REPO_ROOT") {
        let trimmed = repo_root.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed).join("projects"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("projects"));
    }
    for cand in &candidates {
        if cand.is_dir() {
            return cand.clone();
        }
    }
    candidates
        .into_iter()
        .next()
        .unwrap_or_else(|| PathBuf::from("projects"))
}

fn fingerprint_manifest_paths(
    paths: &[PathBuf],
    collect_headers: bool,
) -> (String, Vec<CatalogIndexFileMeta>, Vec<ProjectHeader>) {
    let mut buf = Vec::new();
    buf.extend_from_slice(FILES_FINGERPRINT_PREFIX);
    let mut files_meta = Vec::with_capacity(paths.len());
    let mut headers: Vec<ProjectHeader> = if collect_headers {
        Vec::with_capacity(paths.len())
    } else {
        Vec::new()
    };

    for path in paths {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let name_bytes = name.as_bytes();
        let name_len = u32::try_from(name_bytes.len()).unwrap_or(u32::MAX);
        match read_regular_manifest_bytes_and_meta(path) {
            Ok((bytes, meta)) => {
                let file_hash = compute_sha256(&bytes);
                buf.extend_from_slice(&name_len.to_be_bytes());
                buf.extend_from_slice(name_bytes);
                buf.extend_from_slice(&(bytes.len() as u64).to_be_bytes());
                buf.extend_from_slice(file_hash.as_bytes());
                files_meta.push(meta);
                if collect_headers {
                    if let Some(h) = parse_header_from_bytes(path, &bytes) {
                        headers.push(h);
                    }
                }
            }
            Err(err) => {
                let sym = fs::symlink_metadata(path).ok();
                let meta_len = sym.as_ref().map(|m| m.len()).unwrap_or(0);
                let (mtime_secs, mtime_nanos) = sym
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or((None, None), |d| {
                        (Some(d.as_secs() as i64), Some(d.subsec_nanos()))
                    });
                files_meta.push(CatalogIndexFileMeta {
                    name: name.clone(),
                    len: meta_len,
                    mtime_secs,
                    mtime_nanos,
                });
                let err_tag = if err.contains("exceeds maximum") || err.contains("exceeded maximum")
                {
                    "oversized"
                } else if err.contains("symlink") || err.contains("non-regular") {
                    "non-regular"
                } else {
                    "read-error"
                };
                buf.extend_from_slice(&name_len.to_be_bytes());
                buf.extend_from_slice(name_bytes);
                buf.extend_from_slice(b":invalid:");
                buf.extend_from_slice(err_tag.as_bytes());
                buf.extend_from_slice(&meta_len.to_be_bytes());
            }
        }
    }
    (compute_sha256(&buf), files_meta, headers)
}

/// Fallible SHA-256 fingerprint across all non-template project JSON files on disk (D-79).
///
/// Isolates per-file oversized/symlink/read failures into deterministic sentinels so one bad
/// manifest file cannot abort Hub catalog sync for all remaining valid projects.
pub fn try_files_fingerprint(projects_dir: &Path) -> Result<String, String> {
    let paths = try_project_paths(projects_dir)?;
    let (fp, _, _) = fingerprint_manifest_paths(&paths, false);
    Ok(fp)
}

/// Compute a deterministic SHA-256 fingerprint across all non-template project JSON files on disk.
pub fn files_fingerprint(projects_dir: &Path) -> String {
    try_files_fingerprint(projects_dir).unwrap_or_else(|_| compute_sha256(FILES_FINGERPRINT_PREFIX))
}

/// Fallible catalog loader that surfaces unreadable `projects_dir` errors instead of treating an
/// unreadable directory as an empty catalog (D-79).
pub fn try_load_projects(projects_dir: &Path) -> Result<CatalogLoadResult, String> {
    let paths = try_project_paths(projects_dir)?;
    Ok(load_projects_from_paths(paths))
}

/// Load and cross-validate every non-template `*.json` file in `projects_dir`.
///
/// Validates each file individually BEFORE reserving global `slug`, `project_code`, `formerly`,
/// and `task_id` ownership across valid files only, so an invalid draft NEVER disqualifies a
/// valid project, and valid-vs-valid conflicts are reported on BOTH conflicting owners.
pub fn load_projects(projects_dir: &Path) -> CatalogLoadResult {
    let paths = project_paths(projects_dir);
    load_projects_from_paths(paths)
}

fn load_projects_from_paths(paths: Vec<PathBuf>) -> CatalogLoadResult {
    let mut all_present_stems: Vec<String> = Vec::with_capacity(paths.len());
    let mut files: Vec<ProjectFile> = Vec::with_capacity(paths.len());

    for path in paths {
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        all_present_stems.push(stem.clone());

        let raw_bytes = match read_regular_project_bytes_bounded(&path) {
            Ok(b) => b,
            Err(exc) => {
                files.push(ProjectFile {
                    path,
                    data: Value::Object(Map::new()),
                    errors: vec![format!("Invalid JSON: {exc}")],
                });
                continue;
            }
        };
        let raw_text = match String::from_utf8(raw_bytes) {
            Ok(t) => t,
            Err(exc) => {
                files.push(ProjectFile {
                    path,
                    data: Value::Object(Map::new()),
                    errors: vec![format!("Invalid JSON: {exc}")],
                });
                continue;
            }
        };
        let parsed: Value = match serde_json::from_str(&raw_text) {
            Ok(v) => v,
            Err(exc) => {
                files.push(ProjectFile {
                    path,
                    data: Value::Object(Map::new()),
                    errors: vec![format!("Invalid JSON: {exc}")],
                });
                continue;
            }
        };
        let errs = validate_project(&parsed, Some(&stem));
        let stored_data = if parsed.is_object() {
            parsed
        } else {
            Value::Object(Map::new())
        };
        files.push(ProjectFile {
            path,
            data: stored_data,
            errors: errs,
        });
    }

    // Step 1: Partition individually valid vs invalid files BEFORE reserving global IDs.
    let valid_indices: Vec<usize> = files
        .iter()
        .enumerate()
        .filter_map(|(idx, pf)| (pf.errors.is_empty() && pf.data.is_object()).then_some(idx))
        .collect();
    let invalid_indices: Vec<usize> = files
        .iter()
        .enumerate()
        .filter_map(|(idx, pf)| (!pf.errors.is_empty()).then_some(idx))
        .collect();

    let mut slug_owners: HashMap<String, Vec<usize>> = HashMap::new();
    let mut code_owners: HashMap<String, Vec<usize>> = HashMap::new();
    let mut former_owners: HashMap<String, Vec<usize>> = HashMap::new();
    let mut task_id_owners: HashMap<String, Vec<usize>> = HashMap::new();

    for &idx in &valid_indices {
        let pf = &files[idx];
        let slug = pf.slug();
        if !slug.is_empty() {
            slug_owners.entry(slug.to_string()).or_default().push(idx);
        }
        if let Some(pcode) = pf.project_code() {
            code_owners.entry(pcode).or_default().push(idx);
        }
        for old in pf.formerly() {
            former_owners.entry(old).or_default().push(idx);
        }
        if let Some(tasks_list) = pf.data.get("tasks").and_then(Value::as_array) {
            let mut seen_in_file: HashSet<&str> = HashSet::new();
            for task in tasks_list {
                if let Some(tid) = task.get("id").and_then(Value::as_str) {
                    if !tid.is_empty() && seen_in_file.insert(tid) {
                        task_id_owners.entry(tid.to_string()).or_default().push(idx);
                    }
                }
            }
        }
    }

    let names: Vec<String> = files.iter().map(ProjectFile::filename).collect();

    // Step 2: Report valid-vs-valid conflicts on ALL conflicting owners.
    let mut pending_errors: Vec<(usize, String)> = Vec::new();

    for (slug_val, owners) in &slug_owners {
        if owners.len() > 1 {
            for &idx in owners {
                let others = format_other_filenames(owners, idx, &names);
                pending_errors.push((
                    idx,
                    format!("Slug '{slug_val}' is already used by {others}."),
                ));
            }
        }
    }

    for (code_val, owners) in &code_owners {
        if owners.len() > 1 {
            for &idx in owners {
                let others = format_other_filenames(owners, idx, &names);
                pending_errors.push((
                    idx,
                    format!("project_code '{code_val}' is already used by {others}."),
                ));
            }
        }
    }

    for (old_slug, owners) in &former_owners {
        if let Some(current_owners) = slug_owners.get(old_slug) {
            for &idx in owners {
                let others = format_other_filenames(current_owners, idx, &names);
                if !others.is_empty() {
                    pending_errors.push((
                        idx,
                        format!("'formerly' entry '{old_slug}' is the current slug of {others}."),
                    ));
                }
            }
        }
        if owners.len() > 1 {
            for &idx in owners {
                let others = format_other_filenames(owners, idx, &names);
                pending_errors.push((
                    idx,
                    format!("'formerly' entry '{old_slug}' is also claimed by {others}."),
                ));
            }
        }
    }

    for (tid, owners) in &task_id_owners {
        if owners.len() > 1 {
            for &idx in owners {
                let others = format_other_filenames(owners, idx, &names);
                pending_errors.push((idx, format!("Task id '{tid}' is already used by {others}.")));
            }
        }
    }

    // Step 3: Report collisions with valid projects on invalid files ONLY (never tainting valid projects).
    for &idx in &invalid_indices {
        let pf = &files[idx];
        let Some(obj) = pf.data.as_object() else {
            continue;
        };
        if obj.is_empty() {
            continue;
        }
        let slug = pf.slug();
        if !slug.is_empty() {
            if let Some(owners) = slug_owners.get(slug) {
                let others = format_other_filenames(owners, idx, &names);
                if !others.is_empty() {
                    pending_errors
                        .push((idx, format!("Slug '{slug}' is already used by {others}.")));
                }
            }
        }
        if let Some(pcode) = pf.project_code() {
            if let Some(owners) = code_owners.get(&pcode) {
                let others = format_other_filenames(owners, idx, &names);
                if !others.is_empty() {
                    pending_errors.push((
                        idx,
                        format!("project_code '{pcode}' is already used by {others}."),
                    ));
                }
            }
        }
        for old in pf.formerly() {
            if let Some(owners) = slug_owners.get(&old) {
                let others = format_other_filenames(owners, idx, &names);
                if !others.is_empty() {
                    pending_errors.push((
                        idx,
                        format!("'formerly' entry '{old}' is the current slug of {others}."),
                    ));
                }
            }
        }
        if let Some(tasks_list) = obj.get("tasks").and_then(Value::as_array) {
            for task in tasks_list {
                if let Some(tid) = task.get("id").and_then(Value::as_str) {
                    if let Some(owners) = task_id_owners.get(tid) {
                        let others = format_other_filenames(owners, idx, &names);
                        if !others.is_empty() {
                            pending_errors.push((
                                idx,
                                format!("Task id '{tid}' is already used by {others}."),
                            ));
                        }
                    }
                }
            }
        }
    }

    for (idx, err) in pending_errors {
        files[idx].errors.push(err);
    }

    let mut valid = Vec::new();
    let mut invalid = Vec::new();
    for pf in files {
        if pf.errors.is_empty() {
            valid.push(pf);
        } else {
            let filename = pf.filename();
            let stem = pf.stem();
            let slug = {
                let s = pf.slug();
                (!s.is_empty()).then(|| s.to_string())
            };
            let formerly = pf.formerly();
            invalid.push(InvalidProjectFile {
                path: pf.path,
                filename,
                stem,
                slug,
                formerly,
                errors: pf.errors,
            });
        }
    }

    CatalogLoadResult {
        valid,
        invalid,
        all_present_stems,
    }
}

fn format_other_filenames(owners: &[usize], self_idx: usize, names: &[String]) -> String {
    let mut others: Vec<&str> = owners
        .iter()
        .copied()
        .filter(|&o| o != self_idx)
        .map(|o| names[o].as_str())
        .collect();
    others.sort_unstable();
    others.dedup();
    others.join(", ")
}

// ============================================================================
// Streaming Lightweight Header Deserializer (skips multi-MB task bodies)
// ============================================================================

#[derive(Default)]
struct TaskCountArray(usize);

impl<'de> Deserialize<'de> for TaskCountArray {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct CountVisitor;

        impl<'de> Visitor<'de> for CountVisitor {
            type Value = TaskCountArray;

            fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                formatter.write_str("a JSON array of tasks")
            }

            fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
            where
                A: SeqAccess<'de>,
            {
                let mut count = 0usize;
                while seq.next_element::<IgnoredAny>()?.is_some() {
                    count += 1;
                }
                Ok(TaskCountArray(count))
            }
        }

        deserializer.deserialize_seq(CountVisitor)
    }
}

/// Three-state JSON field distinguishing omitted keys (`Missing`), explicit `null` (`Null`), and
/// present non-null values (`Value(T)`), avoiding Serde's `Option<Value>` null-swallowing trap.
#[derive(Default)]
enum FieldState<T> {
    #[default]
    Missing,
    Null,
    Value(T),
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for FieldState<T> {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        match Option::<T>::deserialize(deserializer)? {
            None => Ok(FieldState::Null),
            Some(v) => Ok(FieldState::Value(v)),
        }
    }
}

#[derive(Deserialize)]
struct RawHeaderDoc {
    #[serde(default)]
    slug: FieldState<Value>,
    #[serde(default)]
    project_code: FieldState<Value>,
    #[serde(default)]
    methodology_code: FieldState<Value>,
    #[serde(default)]
    title: FieldState<Value>,
    #[serde(default)]
    pillar: FieldState<Value>,
    #[serde(default)]
    status: FieldState<Value>,
    #[serde(default)]
    priority: FieldState<Value>,
    #[serde(default)]
    formerly: FieldState<Value>,
    #[serde(default)]
    tasks: FieldState<TaskCountArray>,
    #[serde(default)]
    planned_tasks: FieldState<TaskCountArray>,
}

fn is_valid_project_code_for_slug(code: &str, slug: &str) -> bool {
    if code.contains('\n') || code.contains('\r') || !PROJECT_CODE_RE.is_match(code.trim()) {
        return false;
    }
    let trimmed = code.trim();
    if trimmed[1..].parse::<u32>().is_err()
        || canonical_project_code(slug).is_some_and(|assigned| assigned != trimmed)
    {
        return false;
    }
    if let Some(&(owner_slug, _)) = CANONICAL_PROJECT_CODES
        .iter()
        .find(|&&(_, c)| c.eq_ignore_ascii_case(trimmed))
    {
        if !slug.eq_ignore_ascii_case(owner_slug) {
            return false;
        }
    }
    true
}

fn is_valid_project_header(h: &ProjectHeader) -> bool {
    if !(3..=64).contains(&h.slug.chars().count())
        || !SLUG_RE.is_match(&h.slug)
        || RESERVED_MISSION_SLUGS.contains(&h.slug.as_str())
    {
        return false;
    }
    if !(VALID_STATUSES.contains(&h.status.as_str()) || h.status == "archived") {
        return false;
    }
    if h.status == "active" && h.task_count == 0 {
        return false;
    }
    if let Some(ref code) = h.project_code {
        if !is_valid_project_code_for_slug(code, &h.slug) {
            return false;
        }
    }
    let meth = h.methodology_code.as_deref();
    if h.task_count > 0 && !meth.is_some_and(|m| KNOWN_METHODOLOGIES.contains(&m)) {
        return false;
    }
    if meth.is_some_and(|m| !KNOWN_METHODOLOGIES.contains(&m)) {
        return false;
    }
    let is_website = h.slug == GOV_IN_PUBLIC_INFORMATION_PROJECT_SLUG && meth == Some("W1");
    if (h.slug == GOV_IN_PUBLIC_INFORMATION_PROJECT_SLUG || meth == Some("W1")) && !is_website {
        return false;
    }
    if h.title.trim().chars().count() < 10 || h.title.chars().count() > 120 {
        return false;
    }
    if !VALID_PILLARS.contains(&h.pillar.as_str()) {
        return false;
    }
    if !(1..=10).contains(&h.priority) {
        return false;
    }
    if h.formerly.len() > MAX_FORMER_SLUGS {
        return false;
    }
    let mut seen: HashSet<&str> = HashSet::with_capacity(h.formerly.len());
    for old in &h.formerly {
        if !(3..=64).contains(&old.chars().count())
            || !SLUG_RE.is_match(old)
            || old == &h.slug
            || RESERVED_MISSION_SLUGS.contains(&old.as_str())
            || !seen.insert(old.as_str())
        {
            return false;
        }
    }
    true
}

fn read_header_file(path: &Path) -> Option<ProjectHeader> {
    let raw_bytes = read_regular_project_bytes_bounded(path).ok()?;
    parse_header_from_bytes(path, &raw_bytes)
}

fn parse_header_from_bytes(path: &Path, raw_bytes: &[u8]) -> Option<ProjectHeader> {
    let raw: RawHeaderDoc = serde_json::from_slice(raw_bytes).ok()?;

    let slug = match raw.slug {
        FieldState::Value(Value::String(s))
            if (3..=64).contains(&s.chars().count())
                && SLUG_RE.is_match(&s)
                && !RESERVED_MISSION_SLUGS.contains(&s.as_str()) =>
        {
            s
        }
        _ => return None,
    };

    let file_stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    if file_stem != slug {
        return None;
    }

    let status = match raw.status {
        FieldState::Missing => "active".to_string(),
        FieldState::Value(Value::String(s))
            if VALID_STATUSES.contains(&s.as_str()) || s == "archived" =>
        {
            s
        }
        FieldState::Null | FieldState::Value(_) => return None,
    };

    let task_count = match raw.tasks {
        FieldState::Missing => 0,
        FieldState::Value(t) => t.0,
        FieldState::Null => return None,
    };
    let planned_count = match raw.planned_tasks {
        FieldState::Missing => 0,
        FieldState::Value(t) => t.0,
        FieldState::Null => return None,
    };
    if task_count == 0 && planned_count == 0 {
        return None;
    }
    if status == "active" && task_count == 0 {
        return None;
    }

    let project_code = match raw.project_code {
        FieldState::Missing | FieldState::Null => None,
        FieldState::Value(Value::String(s)) if s.is_empty() => None,
        FieldState::Value(Value::String(s)) if is_valid_project_code_for_slug(&s, &slug) => {
            Some(s.trim().to_string())
        }
        FieldState::Value(_) => return None,
    };

    let methodology_code = match raw.methodology_code {
        FieldState::Missing | FieldState::Null => None,
        FieldState::Value(Value::String(s)) if s.is_empty() => None,
        FieldState::Value(Value::String(s)) if KNOWN_METHODOLOGIES.contains(&s.as_str()) => Some(s),
        FieldState::Value(_) => return None,
    };
    if task_count > 0
        && !methodology_code
            .as_deref()
            .is_some_and(|m| KNOWN_METHODOLOGIES.contains(&m))
    {
        return None;
    }
    let is_website =
        slug == GOV_IN_PUBLIC_INFORMATION_PROJECT_SLUG && methodology_code.as_deref() == Some("W1");
    if (slug == GOV_IN_PUBLIC_INFORMATION_PROJECT_SLUG || methodology_code.as_deref() == Some("W1"))
        && !is_website
    {
        return None;
    }

    let title = match raw.title {
        FieldState::Value(Value::String(s))
            if s.trim().chars().count() >= 10 && s.chars().count() <= 120 =>
        {
            s.trim().to_string()
        }
        _ => return None,
    };

    let pillar = match raw.pillar {
        FieldState::Value(Value::String(s)) if VALID_PILLARS.contains(&s.as_str()) => s,
        _ => return None,
    };

    let priority = match raw.priority {
        FieldState::Missing => DEFAULT_PRIORITY,
        FieldState::Value(v) => {
            let p = v.as_i64().filter(|p| (1..=10).contains(p))?;
            u32::try_from(p).ok()?
        }
        FieldState::Null => return None,
    };

    let formerly = match raw.formerly {
        FieldState::Missing => Vec::new(),
        FieldState::Value(Value::Array(arr)) if arr.len() <= MAX_FORMER_SLUGS => {
            let mut out = Vec::with_capacity(arr.len());
            let mut seen = HashSet::with_capacity(arr.len());
            for item in arr {
                let s = item.as_str()?;
                if !(3..=64).contains(&s.chars().count())
                    || !SLUG_RE.is_match(s)
                    || s == slug
                    || RESERVED_MISSION_SLUGS.contains(&s)
                    || !seen.insert(s.to_string())
                {
                    return None;
                }
                out.push(s.to_string());
            }
            out
        }
        FieldState::Null | FieldState::Value(_) => return None,
    };

    Some(ProjectHeader {
        slug,
        project_code,
        methodology_code,
        title,
        pillar,
        status,
        priority,
        formerly,
        task_count,
    })
}

fn sort_project_headers(headers: &mut [ProjectHeader]) {
    headers.sort_by_cached_key(|h| {
        if let Some(ref code) = h.project_code {
            let upper = code.trim().to_ascii_uppercase();
            if PROJECT_CODE_RE.is_match(&upper) {
                if let Ok(num) = upper[1..].parse::<u32>() {
                    return (0u8, num, h.slug.clone());
                }
            }
        }
        (1u8, 999_999u32, h.slug.clone())
    });
}

fn finalize_project_headers(mut headers: Vec<ProjectHeader>) -> Vec<ProjectHeader> {
    headers.retain(|h| h.status != "archived");

    // Cross-file conflict hygiene: strip duplicate project_codes and conflicting/hijacking
    // `formerly` aliases so fast-path hydration cannot be poisoned by colliding manifests.
    let current_slugs: HashSet<String> = headers.iter().map(|h| h.slug.clone()).collect();
    let mut code_counts: HashMap<String, usize> = HashMap::new();
    let mut former_counts: HashMap<String, usize> = HashMap::new();
    for h in &headers {
        if let Some(ref code) = h.project_code {
            *code_counts.entry(code.clone()).or_insert(0) += 1;
        }
        for old in &h.formerly {
            *former_counts.entry(old.clone()).or_insert(0) += 1;
        }
    }
    for h in &mut headers {
        if let Some(ref code) = h.project_code {
            if code_counts.get(code).copied().unwrap_or(0) > 1 {
                h.project_code = None;
            }
        }
        let own_slug = h.slug.clone();
        h.formerly.retain(|old| {
            old != &own_slug
                && !current_slugs.contains(old)
                && !RESERVED_MISSION_SLUGS.contains(&old.as_str())
                && former_counts.get(old).copied().unwrap_or(0) == 1
        });
    }

    sort_project_headers(&mut headers);
    headers
}

fn collect_manifest_file_meta(paths: &[PathBuf]) -> Vec<CatalogIndexFileMeta> {
    paths
        .iter()
        .map(|path| {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let meta = fs::symlink_metadata(path).ok();
            let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let (mtime_secs, mtime_nanos) = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or((None, None), |d| {
                    (Some(d.as_secs() as i64), Some(d.subsec_nanos()))
                });
            CatalogIndexFileMeta {
                name,
                len,
                mtime_secs,
                mtime_nanos,
            }
        })
        .collect()
}

pub(crate) fn try_load_fresh_catalog_index(
    projects_dir: &Path,
    paths: &[PathBuf],
) -> Option<(String, Vec<ProjectHeader>)> {
    let idx_path = projects_dir.join(CATALOG_INDEX_FILENAME);
    if !is_regular_non_symlink_file(&idx_path) {
        return None;
    }
    let bytes = read_regular_project_bytes_bounded(&idx_path).ok()?;
    let idx: CatalogIndex = serde_json::from_slice(&bytes).ok()?;
    if idx.version != 1 || !SHA256_RE.is_match(&idx.fingerprint_hex) {
        return None;
    }
    let live_meta = collect_manifest_file_meta(paths);
    if idx.files.len() != live_meta.len() {
        return None;
    }
    for (recorded, live) in idx.files.iter().zip(live_meta.iter()) {
        if recorded.name != live.name || recorded.len != live.len {
            return None;
        }
        match (
            recorded.mtime_secs,
            live.mtime_secs,
            recorded.mtime_nanos,
            live.mtime_nanos,
        ) {
            (Some(rs), Some(ls), Some(rn), Some(ln)) if rs == ls && rn == ln => {}
            _ => return None,
        }
    }
    // A valid header in isolation does not prove it belongs to this catalog.
    // Every manifest file on disk must be accounted for once as either a non-archived
    // header or an explicitly indexed archived slug.
    let mut expected: HashSet<_> = paths
        .iter()
        .filter_map(|p| p.file_stem()?.to_str())
        .collect();
    if expected.len() != paths.len()
        || idx.headers.len().checked_add(idx.archived_slugs.len()) != Some(expected.len())
        || !idx.headers.iter().all(|h| {
            is_valid_project_header(h) && h.status != "archived" && expected.remove(h.slug.as_str())
        })
        || !idx.archived_slugs.iter().all(|slug| {
            (3..=64).contains(&slug.chars().count())
                && SLUG_RE.is_match(slug)
                && !RESERVED_MISSION_SLUGS.contains(&slug.as_str())
                && expected.remove(slug.as_str())
        })
        || !expected.is_empty()
    {
        return None;
    }
    Some((idx.fingerprint_hex, finalize_project_headers(idx.headers)))
}

/// Compute BOTH the exact manifest SHA-256 fingerprint (`try_files_fingerprint`) and lightweight
/// non-archived project headers (`list_project_headers`) in a single disk pass, or in ~0.2 ms with
/// zero manifest reads when a fresh `_catalog_index.json` is present.
pub fn try_fingerprint_and_headers(
    projects_dir: &Path,
) -> Result<(String, Vec<ProjectHeader>), String> {
    let paths = try_project_paths(projects_dir)?;
    if let Some(cached) = try_load_fresh_catalog_index(projects_dir, &paths) {
        return Ok(cached);
    }

    let (fp, _, headers) = fingerprint_manifest_paths(&paths, true);
    Ok((fp, finalize_project_headers(headers)))
}

/// Generate and write `_catalog_index.json` inside `projects_dir` so container cold starts can
/// validate the catalog fingerprint and hydrate project headers via `stat()` + a ~15 KB JSON read.
pub fn write_catalog_index(projects_dir: &Path) -> Result<CatalogIndex, String> {
    let paths = try_project_paths(projects_dir)?;
    let (fingerprint_hex, files, headers) = fingerprint_manifest_paths(&paths, true);
    let mut archived_slugs: Vec<String> = headers
        .iter()
        .filter(|h| h.status == "archived")
        .map(|h| h.slug.clone())
        .collect();
    archived_slugs.sort();
    archived_slugs.dedup();
    let index = CatalogIndex {
        version: 1,
        fingerprint_hex,
        files,
        headers: finalize_project_headers(headers),
        archived_slugs,
    };
    let serialized = serde_json::to_vec_pretty(&index)
        .map_err(|e| format!("Failed to serialize catalog index: {e}"))?;
    let idx_path = projects_dir.join(CATALOG_INDEX_FILENAME);
    if let Ok(meta) = fs::symlink_metadata(&idx_path) {
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return Err(format!(
                "Refused to overwrite non-regular or symlink catalog index '{}'.",
                idx_path.display()
            ));
        }
    }
    let tmp_seq = ATOMIC_TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_path = projects_dir.join(format!(
        ".{CATALOG_INDEX_FILENAME}.tmp.{}.{tmp_seq}",
        std::process::id()
    ));
    let mut open_opts = OpenOptions::new();
    open_opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open_opts.mode(0o644);
        let flag = unix_o_nofollow();
        if flag != 0 {
            open_opts.custom_flags(flag);
        }
    }
    let mut file = open_opts.open(&tmp_path).map_err(|e| {
        format!(
            "Failed to create temp catalog index {}: {e}",
            tmp_path.display()
        )
    })?;
    if let Err(e) = file.write_all(&serialized).and_then(|()| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Failed to write temp catalog index {}: {e}",
            tmp_path.display()
        ));
    }
    drop(file);
    if let Err(e) = fs::rename(&tmp_path, &idx_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Failed to atomically install {}: {e}",
            idx_path.display()
        ));
    }
    Ok(index)
}

/// Return lightweight headers for all non-archived projects (`status != "archived"`) in
/// `projects_dir`, preserving `paused` and `needs_data` project codes and `formerly` aliases
/// consistently with full catalog sync (`VE-08`).
pub fn list_project_headers(projects_dir: &Path) -> Vec<ProjectHeader> {
    let headers: Vec<ProjectHeader> = project_paths(projects_dir)
        .iter()
        .filter_map(|p| read_header_file(p))
        .collect();
    finalize_project_headers(headers)
}

/// Return lightweight headers for all active projects in `projects_dir`, sorted by sequential
/// project code (`P1`, `P2`, ...) and then slug.
///
/// Guards malformed JSON / non-object JSON / invalid slugs cleanly and excludes `paused`,
/// `archived`, and `needs_data` projects.
pub fn list_active_project_headers(projects_dir: &Path) -> Vec<ProjectHeader> {
    let mut active: Vec<ProjectHeader> = list_project_headers(projects_dir)
        .into_iter()
        .filter(|h| h.status == "active")
        .collect();
    sort_project_headers(&mut active);
    active
}

/// Map every earlier slug (`formerly`) from valid projects in `projects_dir` to its current slug.
pub fn slug_aliases(projects_dir: &Path) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let loaded = load_projects(projects_dir);
    for pf in loaded.valid {
        let slug = pf.slug();
        if slug.is_empty() {
            continue;
        }
        for old in pf.formerly() {
            out.entry(old).or_insert_with(|| slug.to_string());
        }
    }
    out
}

/// Map every project slug to its sequential public project code (`P1`, `P2`, ...), seeded with
/// `CANONICAL_PROJECT_CODES` and enriched from valid projects in `projects_dir`.
pub fn project_codes_by_slug(projects_dir: &Path) -> HashMap<String, String> {
    let mut out: HashMap<String, String> = CANONICAL_PROJECT_CODES
        .iter()
        .map(|&(k, v)| (k.to_string(), v.to_string()))
        .collect();
    let loaded = load_projects(projects_dir);
    for pf in loaded.valid {
        let slug = pf.slug();
        if slug.is_empty() {
            continue;
        }
        if let Some(code) = pf.project_code() {
            if PROJECT_CODE_RE.is_match(&code) {
                out.insert(slug.to_string(), code);
            }
        }
    }
    out
}
