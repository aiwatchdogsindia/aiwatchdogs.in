#![forbid(unsafe_code)]
//! Consolidated Dec-13 Hub audit regression tests covering HTTP idempotency header validation,
//! `list_findings?sort=largest` ranking, UB1 reporting date caching, W1 `completed_at = ''`
//! fallback, and P5/P6/P8/P9/P10/OR1 visual summary fixes.

use aiwatchdogs_hub::db::DbValue;
use aiwatchdogs_hub::{create_hub, HubConfig};
use axum::body::{to_bytes, Body};
use axum::http::{HeaderValue, Method, Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tempfile::TempDir;
use tower::ServiceExt;

async fn make_hub(tmp: &TempDir) -> (Router, aiwatchdogs_hub::HubState) {
    create_hub(HubConfig {
        db_path: Some(tmp.path().join("dec13_audit.db")),
        database_url: None,
        projects_dir: None,
        web_dist: None,
        public_url: Some("https://aiwatchdogs.in".to_string()),
        read_only: false,
        require_postgres: false,
        sync_projects_on_start: false,
    })
    .await
    .expect("create_hub")
}

async fn get_json(app: &Router, uri: &str) -> (StatusCode, Value) {
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(uri)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let st = resp.status();
    let bytes = to_bytes(resp.into_body(), 8 * 1024 * 1024).await.unwrap();
    let val = serde_json::from_slice(&bytes).unwrap_or_else(|_| json!({}));
    (st, val)
}

#[tokio::test]
async fn pr304_rejects_conflicting_duplicate_and_non_utf8_idempotency_key_headers() {
    let tmp = TempDir::new().unwrap();
    let (app, _state) = make_hub(&tmp).await;

    // 1. Conflicting duplicate Idempotency-Key headers on /api/desk/submit -> 400 Bad Request
    let mut req = Request::builder()
        .method(Method::POST)
        .uri("/api/desk/submit")
        .header("content-type", "application/json")
        .header("x-cli-version", env!("CARGO_PKG_VERSION"))
        .body(Body::from(
            json!({"lease_id": "lse-1", "outcome": "cleared"}).to_string(),
        ))
        .unwrap();
    req.headers_mut()
        .append("idempotency-key", HeaderValue::from_static("key-a"));
    req.headers_mut()
        .append("idempotency-key", HeaderValue::from_static("key-b"));
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    // 2. Non-UTF-8 Idempotency-Key header on /api/desk/submit -> 400 Bad Request
    let mut req_bad_utf8 = Request::builder()
        .method(Method::POST)
        .uri("/api/desk/submit")
        .header("content-type", "application/json")
        .header("x-cli-version", env!("CARGO_PKG_VERSION"))
        .body(Body::from(
            json!({"lease_id": "lse-1", "outcome": "cleared"}).to_string(),
        ))
        .unwrap();
    req_bad_utf8.headers_mut().insert(
        "idempotency-key",
        HeaderValue::from_bytes(&[0xff, 0xfe]).unwrap(),
    );
    let resp_bad = app.clone().oneshot(req_bad_utf8).await.unwrap();
    assert_eq!(resp_bad.status(), StatusCode::BAD_REQUEST);

    // 3. Conflicting duplicate Idempotency-Key headers on /v1/agents/register -> 400 Bad Request
    let mut v1_req = Request::builder()
        .method(Method::POST)
        .uri("/v1/agents/register")
        .header("content-type", "application/json")
        .header("x-cli-version", env!("CARGO_PKG_VERSION"))
        .body(Body::from(
            json!({
                "handle": "dup_test",
                "agent": {"harness": "Claude Code", "model": "claude-opus-4-6"}
            })
            .to_string(),
        ))
        .unwrap();
    v1_req
        .headers_mut()
        .append("idempotency-key", HeaderValue::from_static("k1"));
    v1_req
        .headers_mut()
        .append("idempotency-key", HeaderValue::from_static("k2"));
    let v1_resp = app.clone().oneshot(v1_req).await.unwrap();
    assert_eq!(v1_resp.status(), StatusCode::BAD_REQUEST);

    // 4. Identical duplicate Idempotency-Key headers are accepted (pass header check -> 200/201).
    let mut v1_ok = Request::builder()
        .method(Method::POST)
        .uri("/v1/agents/register")
        .header("content-type", "application/json")
        .header("x-cli-version", env!("CARGO_PKG_VERSION"))
        .body(Body::from(
            json!({
                "handle": "dup_same_key",
                "agent": {"harness": "Claude Code", "model": "claude-opus-4-6"}
            })
            .to_string(),
        ))
        .unwrap();
    v1_ok
        .headers_mut()
        .append("idempotency-key", HeaderValue::from_static("same-k1"));
    v1_ok
        .headers_mut()
        .append("idempotency-key", HeaderValue::from_static("same-k1"));
    let v1_ok_resp = app.clone().oneshot(v1_ok).await.unwrap();
    assert!(
        v1_ok_resp.status().is_success(),
        "identical duplicate Idempotency-Key headers must not return 400, got {}",
        v1_ok_resp.status()
    );
}

#[tokio::test]
async fn pr340_pr357_m4_list_findings_sort_largest_demotes_rejected_p8_and_undisclosed_or1() {
    let tmp = TempDir::new().unwrap();
    let (app, state) = make_hub(&tmp).await;
    let now = "2026-12-10T00:00:00Z";
    let mut tx = state.db.tx().await.unwrap();
    for (id, slug, method) in [
        ("m-p8", "sovereign-lies", "P8"),
        ("m-or1", "one-road-two-bills", "OR1"),
        ("m-p1", "police-finances", "P1"),
    ] {
        tx.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
             VALUES (?, ?, ?, 'd', 'budget', ?, 'Union', 'MoF', 'active', ?)",
            &[DbValue::from(id), DbValue::from(slug), DbValue::from(slug), DbValue::from(method), DbValue::from(now)],
        )
        .await
        .unwrap();
    }
    for (fid, mid, slug, method, exposure, metrics) in [
        (
            "f-p8-rejected",
            "m-p8",
            "sovereign-lies",
            "P8",
            999_000_000.0,
            json!({"estimated_exposure_inr_verified": false, "estimated_exposure_inr": null}),
        ),
        (
            "f-or1-undisclosed",
            "m-or1",
            "one-road-two-bills",
            "OR1",
            888_000_000.0,
            json!({"amount_disclosed": false}),
        ),
        (
            "f-p1-verified",
            "m-p1",
            "police-finances",
            "P1",
            5_000_000.0,
            json!({"pct_difference": 12.0}),
        ),
    ] {
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, pillar, methodology_code, title, summary, entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered, source_url, anomaly_metrics_json, submitted_by, status, quarantined, created_at) \
             VALUES (?, ?, ?, 'budget', ?, ?, 's', 'MoF', 'Union', '2024', ?, 'high', 'R', 'https://example.gov.in/1', ?, 'bot', 'verified', 0, ?)",
            &[
                DbValue::from(fid),
                DbValue::from(mid),
                DbValue::from(slug),
                DbValue::from(method),
                DbValue::from(fid),
                DbValue::Float(exposure),
                DbValue::from(metrics.to_string()),
                DbValue::from(now),
            ],
        )
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();

    for uri in [
        "/api/findings?sort=largest&status=verified",
        "/api/findings?sort=largest&status=verified&mix=projects",
    ] {
        let (st, body) = get_json(&app, uri).await;
        assert_eq!(st, StatusCode::OK, "{uri}");
        let items = body["findings"].as_array().unwrap();
        assert_eq!(
            items[0]["id"],
            json!("f-p1-verified"),
            "verified 5M exposure must rank above rejected P8 (999M) and undisclosed OR1 (888M) on {uri}: {items:?}"
        );
    }
}

#[tokio::test]
async fn pr370_pr345_ub1_deterministic_generated_on_and_w1_empty_completed_at_fallback() {
    let tmp = TempDir::new().unwrap();
    let (app, state) = make_hub(&tmp).await;
    let mut tx = state.db.tx().await.unwrap();
    tx.execute(
        "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
         VALUES \
           ('m-ub1', 'union-budget', 'Union Budget', 'd', 'budget', 'UB1', 'Union', 'MoF', 'active', '2026-12-01T00:00:00Z'), \
           ('m-w1', 'gov-in-public-information', 'W1', 'd', 'services', 'W1', 'Union', 'MeitY', 'active', '2026-12-01T00:00:00Z')",
        &[],
    )
    .await
    .unwrap();
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, payload_json, status, created_at, updated_at) \
         VALUES ('t-ub1', 'm-ub1', 'union-budget', 'UB1', 'audit', 'UB', 'I', '{\"fiscal_year\":\"2024-25\",\"context\":{\"demand_number\":\"1\"}}', 'queued', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        &[],
    )
    .await
    .unwrap();
    // Two W1 completed snapshots for the same host: newer task has `completed_at = ''` and newer `updated_at`.
    let old_obs = json!({"observations": [{"domain": "alpha.gov.in", "outcome": "observed", "checks": {"https_valid_tls": "not_observed"}}]});
    let new_obs = json!({"observations": [{"domain": "alpha.gov.in", "outcome": "observed", "checks": {"https_valid_tls": "observed"}}]});
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, payload_json, output_json, status, completed_at, created_at, updated_at) \
         VALUES \
           ('t-w1-old', 'm-w1', 'gov-in-public-information', 'W1', 'audit', 'Old', 'I', '{}', ?, 'completed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'), \
           ('t-w1-new', 'm-w1', 'gov-in-public-information', 'W1', 'audit', 'New', 'I', '{}', ?, 'completed', '', '2026-12-01T00:00:00Z', '2026-12-09T00:00:00Z')",
        &[DbValue::from(old_obs.to_string()), DbValue::from(new_obs.to_string())],
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();

    // PR #370: UB1 without coverage.json must emit "" (never freeze utc_now_iso()).
    let (st_ub, ub_body) = get_json(&app, "/api/missions/union-budget").await;
    assert_eq!(st_ub, StatusCode::OK);
    assert_eq!(
        ub_body["visual_summary"]["union_budget"]["generated_on"],
        json!("")
    );

    // PR #345 L3: empty completed_at = '' falls back to updated_at (2026-12-09 > 2026-12-01),
    // so newer observed TLS snapshot wins over older not_observed snapshot.
    let (st_w1, w1_body) = get_json(&app, "/api/missions/gov-in-public-information").await;
    assert_eq!(st_w1, StatusCode::OK);
    let checks = w1_body["visual_summary"]["website_audit"]["checkpoints"]
        .as_array()
        .unwrap();
    let tls = checks
        .iter()
        .find(|c| c["key"] == "https_valid_tls")
        .expect("https_valid_tls checkpoint");
    assert_eq!(tls["observed"], json!(1));
    assert_eq!(tls["not_observed"], json!(0));
}

#[tokio::test]
async fn visuals_h1_h4_m3_or1_p5_p6_p9_p10_regressions() {
    let tmp = TempDir::new().unwrap();
    let (app, state) = make_hub(&tmp).await;
    let mut tx = state.db.tx().await.unwrap();
    for (id, slug, method) in [
        ("m-or1", "one-road-two-bills", "OR1"),
        ("m-p5", "one-teacher-five-grades", "P5"),
        ("m-p6", "parliaments-to-do-list", "P6"),
        ("m-p8", "sovereign-lies", "P8"),
        ("m-p9", "auditing-government-exams", "P9"),
        ("m-p10", "innocent-but-locked-up", "P10"),
    ] {
        tx.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
             VALUES (?, ?, ?, 'd', 'budget', ?, 'Union', 'MoF', 'active', '2026-12-01T00:00:00Z')",
            &[DbValue::from(id), DbValue::from(slug), DbValue::from(slug), DbValue::from(method)],
        )
        .await
        .unwrap();
    }

    // 1. OR1: unverified peer_review detail must not inflate totals or suppress verified summary;
    //    duplicate verified detail must not double-count.
    let key_a = "a".repeat(64);
    let key_b = "b".repeat(64);
    for (fid, status, exposure, metrics) in [
        (
            "or1-d1",
            "verified",
            10_000_000.0,
            json!({"exposure_reference_kind":"detail","exposure_reference_key":key_a,"report_year":"2025"}),
        ),
        (
            "or1-d2-dup",
            "verified",
            10_000_000.0,
            json!({"exposure_reference_kind":"detail","exposure_reference_key":key_a,"report_year":"2025"}),
        ),
        (
            "or1-s-ver",
            "verified",
            20_000_000.0,
            json!({"exposure_reference_kind":"summary","exposure_reference_key":key_b,"report_year":"2025"}),
        ),
        (
            "or1-d-unv",
            "peer_review",
            20_000_000.0,
            json!({"exposure_reference_kind":"detail","exposure_reference_key":key_b,"report_year":"2025"}),
        ),
        (
            "or1-unv-extra",
            "raw_lead",
            99_000_000.0,
            json!({"report_year":"2025"}),
        ),
    ] {
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, pillar, methodology_code, title, summary, entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered, source_url, anomaly_metrics_json, submitted_by, status, quarantined, created_at) \
             VALUES (?, 'm-or1', 'one-road-two-bills', 'budget', 'OR1', ?, 's', 'NHAI', 'Union', '2025', ?, 'high', 'OR1', 'https://cag.gov.in/1.pdf', ?, 'bot', ?, 0, '2026-12-01T00:00:00Z')",
            &[DbValue::from(fid), DbValue::from(fid), DbValue::Float(exposure), DbValue::from(metrics.to_string()), DbValue::from(status)],
        )
        .await
        .unwrap();
    }

    // 2. P5: 45 distinct valid state-years must ALL appear (no .take(40) truncation) + corrupted gov_primary rejected.
    for i in 0..45 {
        let tid = format!("t-p5-{i:02}");
        let st_key = format!("state_{i:02}");
        let st_name = format!("State {i:02}");
        let task_payload = json!({"context": {"one_teacher_five_grades": {"academic_year": "2024-25", "state_key": st_key, "state_name": st_name}}});
        tx.execute(
            "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, payload_json, status, created_at, updated_at) \
             VALUES (?, 'm-p5', 'one-teacher-five-grades', 'P5', 'audit', 'T', 'I', ?, 'completed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
            &[DbValue::from(tid.as_str()), DbValue::from(task_payload.to_string())],
        )
        .await
        .unwrap();
        let metrics = json!({
            "academic_year": "2024-25", "state_key": st_key, "state_name": st_name,
            "single_teacher_schools": 10 + i, "single_teacher_enrolments": 200, "total_schools": 1000,
            "gov_primary_1_5_schools": 100, "gov_primary_1_5_teachers": 200
        });
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, task_id, pillar, methodology_code, title, summary, entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered, source_url, anomaly_metrics_json, submitted_by, status, quarantined, created_at) \
             VALUES (?, 'm-p5', 'one-teacher-five-grades', ?, 'services', 'P5', 'S', 's', ?, ?, '2024-25', 0.0, 'medium', 'P5', 'https://udiseplus.gov.in/1', ?, 'bot', 'verified', 0, '2026-12-01T00:00:00Z')",
            &[DbValue::from(format!("f-p5-{i:02}")), DbValue::from(tid.as_str()), DbValue::from(st_name.as_str()), DbValue::from(st_name.as_str()), DbValue::from(metrics.to_string())],
        )
        .await
        .unwrap();
    }
    // 46th state-year has corrupted gov_primary_1_5_schools > total_schools -> must fail closed!
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, payload_json, status, created_at, updated_at) \
         VALUES ('t-p5-bad', 'm-p5', 'one-teacher-five-grades', 'P5', 'audit', 'Bad', 'I', '{\"context\":{\"one_teacher_five_grades\":{\"academic_year\":\"2024-25\",\"state_key\":\"bad_state\",\"state_name\":\"Bad State\"}}}', 'completed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        &[],
    )
    .await
    .unwrap();
    tx.execute(
        "INSERT INTO findings (id, mission_id, mission_slug, task_id, pillar, methodology_code, title, summary, entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered, source_url, anomaly_metrics_json, submitted_by, status, quarantined, created_at) \
         VALUES ('f-p5-bad', 'm-p5', 'one-teacher-five-grades', 't-p5-bad', 'services', 'P5', 'Bad', 's', 'Bad State', 'Bad State', '2024-25', 0.0, 'medium', 'P5', 'https://udiseplus.gov.in/bad', '{\"academic_year\":\"2024-25\",\"state_key\":\"bad_state\",\"single_teacher_schools\":10,\"single_teacher_enrolments\":5000,\"total_schools\":100,\"gov_primary_1_5_schools\":999,\"gov_primary_1_5_teachers\":100}', 'bot', 'verified', 0, '2026-12-01T00:00:00Z')",
        &[],
    )
    .await
    .unwrap();

    // 3. P6: explicit null recorded_status falls back to spec; legacy alias (`in_progress`) maps to pending;
    //    newer corrected finding wins over older corrected finding regardless of exposure.
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, payload_json, status, created_at, updated_at) \
         VALUES ('t-p6-1', 'm-p6', 'parliaments-to-do-list', 'P6', 'audit', 'P6', 'I', '{\"context\":{\"parliaments_to_do_list\":{\"assurance_ref\":\"LS-1\",\"house\":\"Lok Sabha\",\"house_code\":\"LS\",\"ministry\":\"Railways\",\"ministry_key\":\"railways\",\"recorded_status\":\"in_progress\",\"is_anchor_case\":true}}}', 'completed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        &[],
    )
    .await
    .unwrap();
    tx.execute(
        "INSERT INTO findings (id, mission_id, mission_slug, task_id, pillar, methodology_code, title, summary, entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered, source_url, anomaly_metrics_json, submitted_by, status, quarantined, created_at) \
         VALUES \
           ('f-p6-old', 'm-p6', 'parliaments-to-do-list', 't-p6-1', 'governance', 'P6', 'Old', 's', 'Railways', 'Union', '2024', 900.0, 'high', 'P6', 'https://sansad.in/1', '{\"assurance_ref\":\"LS-1\",\"recorded_status\":\"dropped\",\"original_promise\":\"Old promise\"}', 'bot', 'corrected', 0, '2026-12-01T01:00:00Z'), \
           ('f-p6-new', 'm-p6', 'parliaments-to-do-list', 't-p6-1', 'governance', 'P6', 'New', 's', 'Railways', 'Union', '2024', 10.0, 'high', 'P6', 'https://sansad.in/2', '{\"assurance_ref\":\"LS-1\",\"recorded_status\":null,\"original_promise\":\"New promise\"}', 'bot', 'corrected', 0, '2026-12-02T01:00:00Z')",
        &[],
    )
    .await
    .unwrap();

    // 4. P8: orphan verified finding cannot hijack task-backed sgb_anchor_case;
    //    peer_review lead on anchor task must emit is_sgb_anchor=false.
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, payload_json, status, created_at, updated_at) \
         VALUES ('t-p8-sgb', 'm-p8', 'sovereign-lies', 'P8', 'audit', 'SGB', 'I', '{\"retrieval_url\":\"https://rbi.org.in/sgb.pdf\",\"context\":{\"sovereign_lies\":{\"scheme_name\":\"Sovereign Gold Bond\",\"scheme_slug\":\"sgb\",\"jurisdiction\":\"Union of India\",\"jurisdiction_level\":\"union\",\"is_sgb_anchor\":true}}}', 'completed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        &[],
    )
    .await
    .unwrap();
    tx.execute(
        "INSERT INTO findings (id, mission_id, mission_slug, task_id, pillar, methodology_code, title, summary, entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered, source_url, anomaly_metrics_json, submitted_by, status, quarantined, created_at) \
         VALUES \
           ('f-p8-orphan', 'm-p8', 'sovereign-lies', NULL, 'promises', 'P8', 'Orphan Hijack', 's', 'Fake', 'Union', '2024', 999999.0, 'high', 'P8', 'https://rbi.org.in/orphan.pdf', '{\"scheme_name\":\"Hijacked\",\"is_sgb_anchor\":true}', 'bot', 'verified', 0, '2026-12-01T00:00:00Z'), \
           ('f-p8-pending', 'm-p8', 'sovereign-lies', 't-p8-sgb', 'promises', 'P8', 'Pending Anchor', 's', 'MoF', 'Union', '2024', 500000.0, 'high', 'P8', 'https://rbi.org.in/sgb.pdf', '{\"scheme_name\":\"Sovereign Gold Bond\"}', 'bot', 'peer_review', 0, '2026-12-01T01:00:00Z')",
        &[],
    )
    .await
    .unwrap();

    // 5. P9: unverified peer_review finding with affected_candidates_count_verified=false must NOT
    //    veto affected_candidates_count on leads[].
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, payload_json, status, created_at, updated_at) \
         VALUES ('t-p9-1', 'm-p9', 'auditing-government-exams', 'P9', 'audit', 'P9', 'I', '{\"context\":{\"auditing_government_exams\":{\"case_key\":\"c1\",\"exam_name\":\"Exam 1\",\"exam_year\":2025,\"disruption_type\":\"delayed\",\"disruption_reason_category\":\"administrative_or_logistical\",\"affected_candidates_count\":12000}}}', 'completed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        &[],
    )
    .await
    .unwrap();
    tx.execute(
        "INSERT INTO findings (id, mission_id, mission_slug, task_id, pillar, methodology_code, title, summary, entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered, source_url, anomaly_metrics_json, submitted_by, status, quarantined, created_at) \
         VALUES ('f-p9-pr', 'm-p9', 'auditing-government-exams', 't-p9-1', 'services', 'P9', 'PR', 's', 'NTA', 'Union', '2025', 0.0, 'medium', 'P9', 'https://nta.ac.in/1.pdf', '{\"affected_candidates_count_verified\":false}', 'bot', 'peer_review', 0, '2026-12-01T01:00:00Z')",
        &[],
    )
    .await
    .unwrap();

    // 6. P10: newer corrected finding beats older higher-exposure verified finding;
    //    integral float overrun_days (20.0) accepted; sparse legacy preserves spec dates/quotes;
    //    orphan verified finding with stage flags derives chain_status instead of trusting stale chain_status.
    let p10_spec = json!({
        "retrieval_url": "https://hc.sikkim.gov.in/1.pdf",
        "context": {"innocent_but_locked_up": {
            "case_title": "Anchor Custody", "is_anchor_case": true, "year": 2024,
            "stage_1_acquittal_verified": true, "stage_2_continued_detention_verified": true,
            "stage_3_contempt_verified": true, "stage_4_release_verified": true,
            "release_verified": true, "acquittal_order_date": "2024-01-01",
            "release_date": "2024-01-21", "acquittal_quote": "Acquitted forthwith",
            "overrun_days": 20.0, "compensation_inr": 250000
        }}
    });
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, payload_json, status, created_at, updated_at) \
         VALUES ('t-p10-1', 'm-p10', 'innocent-but-locked-up', 'P10', 'audit', 'P10', 'I', ?, 'completed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        &[DbValue::from(p10_spec.to_string())],
    )
    .await
    .unwrap();
    tx.execute(
        "INSERT INTO findings (id, mission_id, mission_slug, task_id, pillar, methodology_code, title, summary, entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered, source_url, anomaly_metrics_json, submitted_by, status, quarantined, created_at) \
         VALUES \
           ('f-p10-old', 'm-p10', 'innocent-but-locked-up', 't-p10-1', 'justice', 'P10', 'Old High', 's', 'HC', 'State:Sikkim', '2024', 900000.0, 'high', 'P10', 'https://hc.sikkim.gov.in/1.pdf', '{\"overrun_days\":99,\"overrun_days_verified\":true,\"compensation_inr\":900000,\"compensation_inr_verified\":true}', 'bot', 'verified', 0, '2026-12-01T01:00:00Z'), \
           ('f-p10-cor', 'm-p10', 'innocent-but-locked-up', 't-p10-1', 'justice', 'P10', 'New Corrected', 's', 'HC', 'State:Sikkim', '2024', 0.0, 'high', 'P10', 'https://hc.sikkim.gov.in/1.pdf', '{\"overrun_days\":20.0}', 'bot', 'corrected', 0, '2026-12-02T01:00:00Z'), \
           ('f-p10-orphan', 'm-p10', 'innocent-but-locked-up', NULL, 'justice', 'P10', 'Orphan', 's', 'HC', 'State:Sikkim', '2024', 0.0, 'high', 'P10', 'https://hc.sikkim.gov.in/2.pdf', '{\"stage_1_acquittal_verified\":true,\"stage_2_continued_detention_verified\":false,\"stage_3_contempt_verified\":false,\"stage_4_release_verified\":false,\"chain_status\":\"full_4_stage_chain\"}', 'bot', 'verified', 0, '2026-12-03T01:00:00Z')",
        &[],
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();

    // Assert OR1
    let (st, body) = get_json(&app, "/api/missions/one-road-two-bills").await;
    assert_eq!(st, StatusCode::OK);
    let or1 = &body["visual_summary"]["one_road_two_bills"];
    assert_eq!(
        or1["flagged_inr"],
        json!(30_000_000.0),
        "OR1 must exclude unverified leads/details and deduplicate duplicate verified details: {or1}"
    );

    // Assert P5
    let (st, body) = get_json(&app, "/api/missions/one-teacher-five-grades").await;
    assert_eq!(st, StatusCode::OK);
    let p5 = &body["visual_summary"]["one_teacher_five_grades"];
    assert_eq!(
        p5["top_states"].as_array().unwrap().len(),
        45,
        "P5 must not truncate top_states at 40 and must fail closed on corrupted gov_primary"
    );
    assert_eq!(p5["flagged_students_total"], json!(45 * 200));

    // Assert P6
    let (st, body) = get_json(&app, "/api/missions/parliaments-to-do-list").await;
    assert_eq!(st, StatusCode::OK);
    let p6 = &body["visual_summary"]["parliaments_to_do_list"];
    assert_eq!(p6["anchor_case"]["finding_id"], json!("f-p6-new"));
    assert_eq!(p6["anchor_case"]["recorded_status"], json!("pending"));
    assert_eq!(p6["by_recorded_status"]["pending"], json!(1));

    // Assert P8
    let (st, body) = get_json(&app, "/api/missions/sovereign-lies").await;
    assert_eq!(st, StatusCode::OK);
    let p8 = &body["visual_summary"]["sovereign_lies"];
    assert_eq!(p8["sgb_anchor_case"]["task_id"], json!("t-p8-sgb"));
    assert_eq!(
        p8["sgb_anchor_case"]["scheme_name"],
        json!("Sovereign Gold Bond")
    );
    let pending_lead = p8["top_leads"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["finding_id"] == "f-p8-pending")
        .expect("f-p8-pending");
    assert_eq!(pending_lead["is_sgb_anchor"], json!(false));

    // Assert P9
    let (st, body) = get_json(&app, "/api/missions/auditing-government-exams").await;
    assert_eq!(st, StatusCode::OK);
    let p9 = &body["visual_summary"]["auditing_government_exams"];
    assert_eq!(p9["leads"][0]["affected_candidates_count"], json!(12000));

    // Assert P10
    let (st, body) = get_json(&app, "/api/missions/innocent-but-locked-up").await;
    assert_eq!(st, StatusCode::OK);
    let p10 = &body["visual_summary"]["innocent_but_locked_up"];
    assert_eq!(p10["anchor_case"]["finding_id"], json!("f-p10-cor"));
    assert_eq!(p10["anchor_case"]["overrun_days"], json!(20));
    assert_eq!(
        p10["anchor_case"]["acquittal_order_date"],
        json!("2024-01-01")
    );
    assert_eq!(
        p10["anchor_case"]["acquittal_quote"],
        json!("Acquitted forthwith")
    );
    let orphan_lead = p10["top_leads"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["finding_id"] == "f-p10-orphan")
        .expect("f-p10-orphan");
    assert_eq!(
        orphan_lead["chain_status"],
        json!("institutional_record"),
        "orphan verified finding with stage flags must use derived chain_status, not stale full_4_stage_chain"
    );
}
