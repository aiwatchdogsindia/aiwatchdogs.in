//! Behaviour of the storage, cache and crypto layers that the hub relies on.

use std::path::Path;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use aiwatchdogs_runtime::cache::ReadCache;
use aiwatchdogs_runtime::crypto::CryptoPolicy;
#[cfg(not(feature = "postgres"))]
use aiwatchdogs_runtime::db::DbError;
use aiwatchdogs_runtime::db::{
    contains_nul_chars, decode_pg_numeric_binary, decode_pg_numeric_text,
    parse_sqlite_wal_autocheckpoint, strip_nul_chars, translate_sql_for_postgres, Database,
    DbConfig, DbPolicy, DbValue, DEFAULT_SQLITE_WAL_AUTOCHECKPOINT, MAX_SQLITE_WAL_AUTOCHECKPOINT,
};
use serde_json::{json, Value};
use tokio::sync::{Mutex, Notify};

const POLICY: DbPolicy = DbPolicy::custom(
    "AIWATCHDOGS",
    "aiwatchdogs",
    "aiwatchdogs.db",
    "aiwatchdogs-hub",
);

static ENV_MUTEX: Mutex<()> = Mutex::const_new(());

async fn open_in_memory() -> Result<Database, aiwatchdogs_runtime::db::DbError> {
    Database::open_with_policy(POLICY, Some(Path::new(":memory:")), None, false, false).await
}

struct EnvGuard {
    saved: Vec<(String, Option<String>)>,
}

impl EnvGuard {
    fn set(vars: &[(&str, Option<&str>)]) -> Self {
        let mut saved = Vec::with_capacity(vars.len());
        for (k, v) in vars {
            saved.push(((*k).to_string(), std::env::var(k).ok()));
            match v {
                Some(val) => std::env::set_var(k, val),
                None => std::env::remove_var(k),
            }
        }
        Self { saved }
    }
}

impl Drop for EnvGuard {
    fn drop(&mut self) {
        for (k, prev) in self.saved.drain(..).rev() {
            match prev {
                Some(val) => std::env::set_var(k, val),
                None => std::env::remove_var(k),
            }
        }
    }
}

async fn read_sqlite_wal_autocheckpoint(db: &Database) -> i64 {
    let mut tx = db.tx_no_bump().await.unwrap();
    let row = tx
        .query_opt("PRAGMA wal_autocheckpoint", &[])
        .await
        .unwrap()
        .expect("PRAGMA wal_autocheckpoint row");
    tx.commit().await.unwrap();
    row.get_i64("wal_autocheckpoint")
}

#[test]
fn audit_f24_unseal_registration_token_with_previous_peppers() {
    let _lock = ENV_MUTEX.blocking_lock();
    let crypto = CryptoPolicy::custom("TESTROT", "testrot", "testrot-salt");

    let sealed = {
        let _g = EnvGuard::set(&[
            (
                "TESTROT_TOKEN_PEPPER",
                Some("old-super-secret-pepper-v1-12345"),
            ),
            ("TESTROT_PREVIOUS_TOKEN_PEPPERS", None),
        ]);
        crypto
            .seal_registration_token_with_key("secret_token_abc", "reg-key-1", "agt-1")
            .unwrap()
    };

    // Rotate TOKEN_PEPPER and move old secret into PREVIOUS_TOKEN_PEPPERS
    {
        let _g = EnvGuard::set(&[
            (
                "TESTROT_TOKEN_PEPPER",
                Some("new-super-secret-pepper-v2-67890"),
            ),
            (
                "TESTROT_PREVIOUS_TOKEN_PEPPERS",
                Some("unrelated-pepper-0000, old-super-secret-pepper-v1-12345"),
            ),
        ]);
        let unsealed = crypto
            .unseal_registration_token_with_key(&sealed, "reg-key-1", "agt-1")
            .expect("must decrypt using PREVIOUS_TOKEN_PEPPERS");
        assert_eq!(unsealed, "secret_token_abc");
    }
}

#[test]
fn audit_f25_pg_sql_translation_and_numeric_decoding() {
    // 1. ?|| and ?& after non-expr tokens translate ? to $1, while JSONB ?| / ?& after expr remain intact
    assert_eq!(
        translate_sql_for_postgres("SELECT * FROM t WHERE name LIKE ?||'%'").unwrap(),
        "SELECT * FROM t WHERE name LIKE $1||'%'"
    );
    assert_eq!(
        translate_sql_for_postgres("SELECT * FROM t WHERE x = ?&1").unwrap(),
        "SELECT * FROM t WHERE x = $1&1"
    );
    assert_eq!(
        translate_sql_for_postgres("SELECT * FROM t WHERE data ?| array['a'] AND k = ?").unwrap(),
        "SELECT * FROM t WHERE data ?| array['a'] AND k = $1"
    );
    assert_eq!(
        translate_sql_for_postgres("SELECT * FROM t WHERE data ?& array['a'] AND k = ?").unwrap(),
        "SELECT * FROM t WHERE data ?& array['a'] AND k = $1"
    );

    // 2. DDL case-insensitive real, CREATE TEMP TABLE, preserving 'REAL' inside string literals/comments
    let ddl = translate_sql_for_postgres(
        "CREATE TEMP TABLE metrics (id integer primary key autoincrement, score real DEFAULT 0.0, tag TEXT DEFAULT 'REAL' /* REAL */)",
    )
    .unwrap();
    assert!(ddl.contains("BIGSERIAL PRIMARY KEY"), "got: {ddl}");
    assert!(ddl.contains("score DOUBLE PRECISION"), "got: {ddl}");
    assert!(
        ddl.contains("DEFAULT 'REAL'"),
        "string literal corrupted: {ddl}"
    );
    assert!(ddl.contains("/* REAL */"), "comment corrupted: {ddl}");

    // 3. INSERT OR IGNORE with trailing -- comment inserts newline before ON CONFLICT DO NOTHING
    let ins = translate_sql_for_postgres("INSERT OR IGNORE INTO t (a) VALUES (?) -- trailing note")
        .unwrap();
    assert!(
        ins.ends_with("-- trailing note\nON CONFLICT DO NOTHING"),
        "expected newline before ON CONFLICT DO NOTHING, got: {ins}"
    );

    // 4. PostgreSQL NUMERIC decoding (text and binary wire formats)
    assert_eq!(
        decode_pg_numeric_text("123456789012"),
        DbValue::Int(123456789012)
    );
    assert_eq!(decode_pg_numeric_text("42.50"), DbValue::Float(42.5));
    assert_eq!(decode_pg_numeric_text("NaN"), DbValue::Null);

    // Binary NUMERIC for 12345.67: ndigits=3, weight=1, sign=0x0000, dscale=2, digits=[1, 2345, 6700]
    let mut bin_pos = Vec::new();
    bin_pos.extend_from_slice(&3u16.to_be_bytes());
    bin_pos.extend_from_slice(&1i16.to_be_bytes());
    bin_pos.extend_from_slice(&0x0000u16.to_be_bytes());
    bin_pos.extend_from_slice(&2u16.to_be_bytes());
    bin_pos.extend_from_slice(&1u16.to_be_bytes());
    bin_pos.extend_from_slice(&2345u16.to_be_bytes());
    bin_pos.extend_from_slice(&6700u16.to_be_bytes());
    assert_eq!(decode_pg_numeric_binary(&bin_pos), DbValue::Float(12345.67));

    // Binary NUMERIC for SUM(BIGINT) = 50000: ndigits=2, weight=1, sign=0x0000, dscale=0, digits=[5, 0]
    let mut bin_int = Vec::new();
    bin_int.extend_from_slice(&2u16.to_be_bytes());
    bin_int.extend_from_slice(&1i16.to_be_bytes());
    bin_int.extend_from_slice(&0x0000u16.to_be_bytes());
    bin_int.extend_from_slice(&0u16.to_be_bytes());
    bin_int.extend_from_slice(&5u16.to_be_bytes());
    bin_int.extend_from_slice(&0u16.to_be_bytes());
    assert_eq!(decode_pg_numeric_binary(&bin_int), DbValue::Int(50000));
}

#[tokio::test]
async fn read_cache_invalidation_and_clear_fence_inflight_and_swr() {
    let gen = Arc::new(AtomicU64::new(1));
    let cache = ReadCache::new(Arc::clone(&gen), Some(Duration::from_secs(60)))
        .with_ttl_only_routes(&["/v1/projects", "/v1/head"], &[]);

    // 1. `invalidate(route, params)` while a single-flight leader is running:
    //    - Leader 1 computes pre-mutation `V_old` (blocked on gate).
    //    - Follower 1b subscribes to Leader 1 before invalidation.
    //    - `invalidate` detaches Leader 1 and aborts Follower 1b.
    //    - Caller 2 arriving post-invalidation starts fresh and returns `V_new` without waiting.
    //    - Leader 1 finishing afterward with `V_old` MUST NOT overwrite `V_new`.
    let gate_old = Arc::new(Notify::new());
    let started_old = Arc::new(Notify::new());
    let c1 = cache.clone();
    let gate1 = Arc::clone(&gate_old);
    let started1 = Arc::clone(&started_old);
    let leader1 = tokio::spawn(async move {
        c1.get_or_compute("/v1/projects", "k=1", move || async move {
            started1.notify_one();
            gate1.notified().await;
            Ok::<_, ()>(json!({ "ver": "old" }))
        })
        .await
    });
    started_old.notified().await;

    let follower_started = Arc::new(Notify::new());
    let c_fol = cache.clone();
    let fol_s = Arc::clone(&follower_started);
    let follower_calls = Arc::new(AtomicUsize::new(0));
    let fol_calls_cl = Arc::clone(&follower_calls);
    let follower = tokio::spawn(async move {
        fol_s.notify_one();
        c_fol
            .get_or_compute("/v1/projects", "k=1", move || async move {
                fol_calls_cl.fetch_add(1, Ordering::SeqCst);
                Ok::<_, ()>(json!({ "ver": "new" }))
            })
            .await
    });
    follower_started.notified().await;
    tokio::time::sleep(Duration::from_millis(15)).await;

    // Invalidate while leader1 is still in flight.
    cache.invalidate("/v1/projects", "k=1");

    // Post-invalidation caller must return `V_new` immediately (not blocked on gate_old!).
    let post_inv = tokio::time::timeout(
        Duration::from_millis(250),
        cache.get_or_compute("/v1/projects", "k=1", || async {
            Ok::<_, ()>(json!({ "ver": "new" }))
        }),
    )
    .await
    .expect("post-invalidation caller must not block on detached stale leader")
    .unwrap();
    assert_eq!(post_inv, json!({ "ver": "new" }));

    // Follower that joined pre-invalidation must also receive `V_new` (woken via Aborted).
    let fol_val = tokio::time::timeout(Duration::from_millis(250), follower)
        .await
        .expect("pre-invalidation follower must wake on invalidate")
        .unwrap()
        .unwrap();
    assert_eq!(fol_val, json!({ "ver": "new" }));

    // Release stale Leader 1: must NOT overwrite cached `V_new`!
    gate_old.notify_one();
    assert_eq!(leader1.await.unwrap().unwrap(), json!({ "ver": "old" }));

    let cached_after = cache
        .get_or_compute("/v1/projects", "k=1", || async {
            Ok::<_, ()>(json!({ "ver": "unexpected_recompute" }))
        })
        .await
        .unwrap();
    assert_eq!(
        cached_after,
        json!({ "ver": "new" }),
        "detached leader must never overwrite post-invalidation cached value"
    );

    // 2. `invalidate(route, params)` with NO concurrent caller before leader completes:
    //    Leader finishes with `V_old` after invalidation -> cache must NOT resurrect `V_old`.
    let gate_res = Arc::new(Notify::new());
    let started_res = Arc::new(Notify::new());
    let c_res = cache.clone();
    let g_res = Arc::clone(&gate_res);
    let s_res = Arc::clone(&started_res);
    let leader_res = tokio::spawn(async move {
        c_res
            .get_or_compute("/v1/projects", "k=resurrect", move || async move {
                s_res.notify_one();
                g_res.notified().await;
                Ok::<_, ()>(json!({ "ver": "stale_resurrected" }))
            })
            .await
    });
    started_res.notified().await;
    cache.invalidate("/v1/projects", "k=resurrect");
    gate_res.notify_one();
    assert_eq!(
        leader_res.await.unwrap().unwrap(),
        json!({ "ver": "stale_resurrected" })
    );
    let after_res = cache
        .get_or_compute("/v1/projects", "k=resurrect", || async {
            Ok::<_, ()>(json!({ "ver": "fresh_after_inv" }))
        })
        .await
        .unwrap();
    assert_eq!(
        after_res,
        json!({ "ver": "fresh_after_inv" }),
        "invalidated leader must never resurrect stale value into empty cache"
    );

    // 3. `invalidate_route(route)` fences matching route flights without disturbing other routes.
    let gate_r1 = Arc::new(Notify::new());
    let start_r1 = Arc::new(Notify::new());
    let gate_r2 = Arc::new(Notify::new());
    let start_r2 = Arc::new(Notify::new());
    let c_r1 = cache.clone();
    let c_r2 = cache.clone();
    let g_r1 = Arc::clone(&gate_r1);
    let s_r1 = Arc::clone(&start_r1);
    let g_r2 = Arc::clone(&gate_r2);
    let s_r2 = Arc::clone(&start_r2);

    let l_proj = tokio::spawn(async move {
        c_r1.get_or_compute("/v1/projects", "r=1", move || async move {
            s_r1.notify_one();
            g_r1.notified().await;
            Ok::<_, ()>(json!({ "route": "projects_stale" }))
        })
        .await
    });
    let l_head = tokio::spawn(async move {
        c_r2.get_or_compute("/v1/head", "r=2", move || async move {
            s_r2.notify_one();
            g_r2.notified().await;
            Ok::<_, ()>(json!({ "route": "head_kept" }))
        })
        .await
    });
    start_r1.notified().await;
    start_r2.notified().await;

    cache.invalidate_route("/v1/projects");
    gate_r1.notify_one();
    gate_r2.notify_one();
    let _ = l_proj.await.unwrap().unwrap();
    let _ = l_head.await.unwrap().unwrap();

    let proj_after = cache
        .get_or_compute("/v1/projects", "r=1", || async {
            Ok::<_, ()>(json!({ "route": "projects_fresh" }))
        })
        .await
        .unwrap();
    assert_eq!(proj_after, json!({ "route": "projects_fresh" }));

    let head_after = cache
        .get_or_compute("/v1/head", "r=2", || async {
            Ok::<_, ()>(json!({ "route": "should_not_recompute" }))
        })
        .await
        .unwrap();
    assert_eq!(head_after, json!({ "route": "head_kept" }));

    // 4. `clear()` detaches in-flight leaders so post-`clear()` callers NEVER subscribe to
    //    pre-clear leaders or receive `V_old`.
    let gate_clr = Arc::new(Notify::new());
    let start_clr = Arc::new(Notify::new());
    let c_clr = cache.clone();
    let g_clr = Arc::clone(&gate_clr);
    let s_clr = Arc::clone(&start_clr);
    let l_clr = tokio::spawn(async move {
        c_clr
            .get_or_compute("/v1/head", "clr=1", move || async move {
                s_clr.notify_one();
                g_clr.notified().await;
                Ok::<_, ()>(json!({ "v": "pre_clear" }))
            })
            .await
    });
    start_clr.notified().await;
    cache.clear();

    let post_clr = tokio::time::timeout(
        Duration::from_millis(250),
        cache.get_or_compute("/v1/head", "clr=1", || async {
            Ok::<_, ()>(json!({ "v": "post_clear" }))
        }),
    )
    .await
    .expect("post-clear caller must not join detached pre-clear flight")
    .unwrap();
    assert_eq!(post_clr, json!({ "v": "post_clear" }));

    gate_clr.notify_one();
    let _ = l_clr.await.unwrap().unwrap();
    let check_clr = cache
        .get_or_compute("/v1/head", "clr=1", || async {
            Ok::<_, ()>(json!({ "v": "unexpected" }))
        })
        .await
        .unwrap();
    assert_eq!(check_clr, json!({ "v": "post_clear" }));

    // 5. SWR background refresh fenced by `invalidate`, `invalidate_route`, and `clear`.
    for mode in ["invalidate", "invalidate_route", "clear"] {
        let param = format!("swr={mode}");
        let v0 = cache
            .get_or_compute_swr(
                "/v1/projects",
                &param,
                Duration::from_millis(25),
                Duration::from_secs(30),
                || async { Ok::<_, ()>(json!({ "v": "v0" })) },
            )
            .await
            .unwrap();
        assert_eq!(v0, json!({ "v": "v0" }));
        tokio::time::sleep(Duration::from_millis(45)).await;

        let bg_started = Arc::new(Notify::new());
        let bg_gate = Arc::new(Notify::new());
        let bg_done = Arc::new(Notify::new());
        let s_bg = Arc::clone(&bg_started);
        let g_bg = Arc::clone(&bg_gate);
        let d_bg = Arc::clone(&bg_done);

        let stale_ret = cache
            .get_or_compute_swr(
                "/v1/projects",
                &param,
                Duration::from_millis(25),
                Duration::from_secs(30),
                move || async move {
                    s_bg.notify_one();
                    g_bg.notified().await;
                    let res = Ok::<_, ()>(json!({ "v": "stale_bg" }));
                    d_bg.notify_one();
                    res
                },
            )
            .await
            .unwrap();
        assert_eq!(stale_ret, json!({ "v": "v0" }));
        bg_started.notified().await;

        match mode {
            "invalidate" => cache.invalidate("/v1/projects", &param),
            "invalidate_route" => cache.invalidate_route("/v1/projects"),
            "clear" => cache.clear(),
            _ => unreachable!(),
        }

        // Let the invalidated SWR background refresh finish and attempt to store `stale_bg`.
        bg_gate.notify_one();
        bg_done.notified().await;
        tokio::time::sleep(Duration::from_millis(20)).await;

        // Next caller must NOT see resurrected `stale_bg`; it must recompute fresh value!
        let fresh_after = cache
            .get_or_compute_swr(
                "/v1/projects",
                &param,
                Duration::from_secs(30),
                Duration::from_secs(30),
                || async { Ok::<_, ()>(json!({ "v": "post_invalidation_fresh" })) },
            )
            .await
            .unwrap();
        assert_eq!(
            fresh_after,
            json!({ "v": "post_invalidation_fresh" }),
            "SWR background refresh must not resurrect stale value after {mode}"
        );
    }
}

#[tokio::test]
async fn vb_h05_sqlite_wal_autocheckpoint_config_and_env_precedence() {
    let tmp = tempfile::tempdir().unwrap();

    // 1. Explicit DbConfig(0) disables SQLite autocheckpoint (Litestream v0.5 mode).
    let db0_path = tmp.path().join("litestream.db");
    let cfg0 = DbConfig::new()
        .with_db_path(&db0_path)
        .with_sqlite_wal_autocheckpoint(0)
        .unwrap();
    let db0 = Database::open_with_config(POLICY, cfg0).await.unwrap();
    assert_eq!(read_sqlite_wal_autocheckpoint(&db0).await, 0);

    // 2. Explicit DbConfig(2500) sets custom page threshold.
    let db2500_path = tmp.path().join("custom.db");
    let cfg2500 = DbConfig::new()
        .with_db_path(&db2500_path)
        .with_sqlite_wal_autocheckpoint(2500)
        .unwrap();
    let db2500 = Database::open_with_config(POLICY, cfg2500).await.unwrap();
    assert_eq!(read_sqlite_wal_autocheckpoint(&db2500).await, 2500);

    // 3. Out-of-bounds value (> 1_000_000) rejected cleanly by DbConfig setter AND open_with_config.
    assert!(DbConfig::new()
        .with_sqlite_wal_autocheckpoint(MAX_SQLITE_WAL_AUTOCHECKPOINT + 1)
        .is_err());
    let mut raw_bad = DbConfig::new().with_db_path(tmp.path().join("bad.db"));
    raw_bad.sqlite_wal_autocheckpoint = Some(MAX_SQLITE_WAL_AUTOCHECKPOINT + 1);
    assert!(Database::open_with_config(POLICY, raw_bad).await.is_err());

    // 4. Env var precedence and default 1000 compatibility (serialized under ENV_MUTEX).
    // Unset -> default 1000
    let db_default_path = tmp.path().join("default.db");
    let db_default = {
        let _lock = ENV_MUTEX.lock().await;
        let _env = EnvGuard::set(&[("AIWATCHDOGS_SQLITE_WAL_AUTOCHECKPOINT", None)]);
        assert_eq!(
            POLICY.sqlite_wal_autocheckpoint(),
            DEFAULT_SQLITE_WAL_AUTOCHECKPOINT
        );
        Database::open_with_policy(POLICY, Some(&db_default_path), None, false, false)
            .await
            .unwrap()
    };
    assert_eq!(
        read_sqlite_wal_autocheckpoint(&db_default).await,
        DEFAULT_SQLITE_WAL_AUTOCHECKPOINT as i64
    );

    // AIWATCHDOGS_SQLITE_WAL_AUTOCHECKPOINT=0 hands checkpoints to Litestream
    let db_zero_path = tmp.path().join("zero.db");
    let db_zero = {
        let _lock = ENV_MUTEX.lock().await;
        let _env = EnvGuard::set(&[("AIWATCHDOGS_SQLITE_WAL_AUTOCHECKPOINT", Some("0"))]);
        assert_eq!(POLICY.sqlite_wal_autocheckpoint(), 0);
        Database::open_with_policy(POLICY, Some(&db_zero_path), None, false, false)
            .await
            .unwrap()
    };
    assert_eq!(read_sqlite_wal_autocheckpoint(&db_zero).await, 0);

    assert_eq!(
        parse_sqlite_wal_autocheckpoint(Some("invalid")),
        DEFAULT_SQLITE_WAL_AUTOCHECKPOINT
    );
}

#[cfg(not(feature = "postgres"))]
#[tokio::test]
async fn vb_m07_sqlite_only_build_rejects_pg_url_cleanly_and_runs_sqlite_wal() {
    let err = Database::open_with_policy(
        POLICY,
        None,
        Some("postgres://user:pass@127.0.0.1:5432/db"),
        false,
        false,
    )
    .await
    .expect_err("PG URL must fail cleanly when compiled without postgres feature");
    match err {
        DbError::Postgres(msg) => {
            assert!(
                msg.contains("postgres"),
                "error should mention the `postgres` Cargo feature: {msg}"
            );
        }
        other => panic!("expected DbError::Postgres, got {other:?}"),
    }

    let tmp = tempfile::tempdir().unwrap();
    let db = Database::open_with_policy(
        POLICY,
        Some(&tmp.path().join("sqlite_only.db")),
        None,
        false,
        false,
    )
    .await
    .unwrap();
    assert!(db.health_check().await);
    assert!(!db.is_postgres());
}

#[tokio::test]
async fn vb_h22_sqlite_savepoints_recover_cleanly_and_reject_invalid_names() {
    let db = open_in_memory().await.unwrap();
    {
        let mut tx = db.tx().await.unwrap();
        tx.execute(
            "CREATE TABLE sp_test (id INTEGER PRIMARY KEY, val TEXT NOT NULL)",
            &[],
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();
    }

    let mut tx = db.tx().await.unwrap();
    assert!(!tx.is_aborted());
    tx.execute("INSERT INTO sp_test (id, val) VALUES (1, 'outer')", &[])
        .await
        .unwrap();

    // Reject SQL-injection / malformed savepoint identifiers.
    assert!(tx.savepoint("bad; DROP TABLE sp_test").await.is_err());
    assert!(tx.savepoint("1starts_with_digit").await.is_err());
    assert!(tx.savepoint("").await.is_err());

    tx.savepoint("inner_sp").await.unwrap();
    tx.execute(
        "INSERT INTO sp_test (id, val) VALUES (2, 'rolled_back')",
        &[],
    )
    .await
    .unwrap();
    tx.rollback_to_savepoint("inner_sp").await.unwrap();
    tx.release_savepoint("inner_sp").await.unwrap();
    tx.commit().await.unwrap();

    let reader = db.read().await;
    let rows = reader
        .query_all("SELECT id, val FROM sp_test ORDER BY id ASC", &[])
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].get_i64("id"), 1);
    assert_eq!(rows[0].get_str("val"), "outer");
}

#[test]
fn vb_c01_strip_nul_chars_prevents_key_shadowing_and_deep_nesting() {
    let mut payload = serde_json::Map::new();
    payload.insert("amount".into(), json!(100));
    payload.insert("amount\0".into(), json!(999_999));
    payload.insert("notes\0".into(), json!("clean\0text"));
    let v = Value::Object(payload);
    assert!(contains_nul_chars(&v));

    let cleaned = strip_nul_chars(&v);
    assert!(!contains_nul_chars(&cleaned));
    assert_eq!(cleaned["amount"], json!(100));
    assert_eq!(cleaned["notes"], json!("cleantext"));

    let mut deep = json!({ "k\0": "v\0" });
    for _ in 0..350 {
        deep = json!({ "wrap": [deep] });
    }
    let cleaned_deep = strip_nul_chars(&deep);
    assert!(!contains_nul_chars(&cleaned_deep));
}

#[tokio::test]
async fn sqlite_file_db_opens_multi_connection_read_pool_and_serves_concurrent_reads() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("pool_test.db");

    let db = Database::open_with_policy(POLICY, Some(&db_path), None, false, false)
        .await
        .expect("open file sqlite");
    assert_eq!(
        db.sqlite_read_pool_len(),
        4,
        "default file-backed SQLite should open 4 read-only WAL connections"
    );

    let mut tx = db.tx().await.expect("begin tx");
    tx.execute(
        "CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL)",
        &[],
    )
    .await
    .expect("create table");
    tx.execute(
        "INSERT INTO items (id, label) VALUES (?, ?)",
        &[DbValue::Int(1), DbValue::Text("alpha".to_string())],
    )
    .await
    .expect("insert");
    tx.commit().await.expect("commit");

    let mut handles = Vec::new();
    for _ in 0..16 {
        let db_clone = db.clone();
        handles.push(tokio::spawn(async move {
            let reader = db_clone.read().await;
            let row = reader
                .query_opt("SELECT label FROM items WHERE id = ?", &[DbValue::Int(1)])
                .await
                .expect("read query")
                .expect("row present");
            row.get_str("label")
        }));
    }
    for h in handles {
        assert_eq!(h.await.expect("join"), "alpha");
    }

    let ro_db = Database::open_with_policy(POLICY, Some(&db_path), None, true, false)
        .await
        .expect("open read-only sqlite");
    assert_eq!(ro_db.sqlite_read_pool_len(), 4);
    let row = ro_db
        .read()
        .await
        .query_opt("SELECT label FROM items WHERE id = ?", &[DbValue::Int(1)])
        .await
        .expect("ro read")
        .expect("ro row");
    assert_eq!(row.get_str("label"), "alpha");
}

#[tokio::test]
async fn sqlite_in_memory_keeps_single_shared_connection() {
    let db = open_in_memory().await.expect("in-memory sqlite");
    assert_eq!(db.sqlite_read_pool_len(), 1);
    assert!(db.health_check().await);
}

#[tokio::test]
async fn sqlite_policy_honors_custom_pool_size_and_synchronous_full() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("sync_full.db");
    let policy = DbPolicy {
        env_prefix: "TEST_SYNC_FULL_9482",
        app_dir_name: "test-sync",
        default_db_filename: "test.db",
        temp_dir_prefix: "test-sync",
    };

    std::env::set_var("TEST_SYNC_FULL_9482_SQLITE_READ_CONNECTIONS", "6");
    std::env::set_var("TEST_SYNC_FULL_9482_SQLITE_SYNCHRONOUS", "FULL");
    let db = Database::open_with_policy(policy, Some(&db_path), None, false, false)
        .await
        .expect("open with custom policy");
    std::env::remove_var("TEST_SYNC_FULL_9482_SQLITE_READ_CONNECTIONS");
    std::env::remove_var("TEST_SYNC_FULL_9482_SQLITE_SYNCHRONOUS");

    assert_eq!(db.sqlite_read_pool_len(), 6);
    // PRAGMA synchronous=FULL corresponds to integer 2 in SQLite.
    let mut tx = db.tx().await.expect("tx");
    let row = tx
        .query_opt("PRAGMA synchronous", &[])
        .await
        .expect("pragma")
        .expect("pragma row");
    assert_eq!(row.get_i64("synchronous"), 2);
    tx.commit().await.expect("commit");
}
