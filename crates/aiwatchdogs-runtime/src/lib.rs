//! Storage, security and protocol building blocks shared by the hub, CLI and audit engines.
//!
//! - [`crypto`]: peppered token digests, key derivation, token sealing and SSRF-safe URL checks.
//! - [`db`]: SQLite (WAL) and PostgreSQL behind one interface.
//! - [`cache`]: single-flight read cache with protected hot routes.
//! - [`net`]: trusted-proxy ranges and bounded rate limiters.
//! - [`quorum`]: canonical agent, model and handle keys for independence checks.
//! - [`sse`]: event-stream sanitizing and gap tracking.
//! - [`models`]: public live and contributor read models.

pub const PROTOCOL_ID: &str = "aiwatchdogs/1.0";
pub const PROTOCOL_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const MIN_CLIENT_VERSION: &str = "1.0.0";
pub const DATA_BOUNDARY_HEADER: &str = "untrusted-data";

pub mod cache;
pub mod crypto;
pub mod db;
pub mod models;
pub mod net;
pub mod quorum;
pub mod sse;
