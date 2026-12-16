#![forbid(unsafe_code)]
//! Wave 3 Visual Summary regression tests (`fix/w3-hub-http`).
//! Covers ALL 6 visual findings in `crates/aiwatchdogs-hub/src/desk/visuals.rs`:
//! `W3-AWD-H01`, `W3-AWD-H20`, `W3-AWD-H21`, `W3-AWD-H22`, `W3-AWD-M13`, `W3-AWD-M15`.

use aiwatchdogs_hub::db::DbValue;
use aiwatchdogs_hub::{create_hub, HubConfig};
use axum::body::{to_bytes, Body};
use axum::http::{Method, Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use std::path::PathBuf;
use tempfile::TempDir;
use tower::ServiceExt;

async fn get_json(app: &Router, uri: &str) -> (StatusCode, Value) {
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(uri)
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("oneshot");
    let st = resp.status();
    let bytes = to_bytes(resp.into_body(), 8 * 1024 * 1024)
        .await
        .expect("body");
    let val = serde_json::from_slice(&bytes).unwrap_or_else(|_| json!({}));
    (st, val)
}

async fn make_hub(
    tmp: &TempDir,
    projects_dir: Option<PathBuf>,
) -> (Router, aiwatchdogs_hub::HubState) {
    let sync = projects_dir.is_some();
    create_hub(HubConfig {
        db_path: Some(tmp.path().join("w3_visuals.db")),
        database_url: None,
        projects_dir,
        web_dist: None,
        public_url: Some("https://aiwatchdogs.in".to_string()),
        read_only: false,
        require_postgres: false,
        sync_projects_on_start: sync,
    })
    .await
    .expect("create_hub")
}

#[tokio::test]
async fn w3_awd_h01_h20_h22_m15_p9_disruption_authorities_anchors_and_secondary_docs() {
    let tmp = TempDir::new().expect("tmp");
    let (app, state) = make_hub(&tmp, None).await;
    let now = "2026-12-08T00:00:00Z";

    {
        let mut tx = state.db.tx().await.expect("tx");
        tx.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
             VALUES ('mis-p9', 'auditing-government-exams', 'Auditing Government Exams', 'd', 'services', 'P9', 'Union of India', 'NTA', 'active', ?)",
            &[DbValue::from(now)],
        )
        .await
        .unwrap();

        let mut tasks: Vec<(String, Value)> = Vec::new();

        // 1) W3-AWD-H01 exact repro: task 0294 (manifest `delayed`, stale verified finding `partial_reexam_or_glitch`, 179 cands)
        //    and task 0720 (manifest `cancelled_before_conduct`, stale verified finding `delayed`) + secondary SHA-256 (W3-AWD-M15).
        tasks.push((
            "prj-p9-ut-delhi-delhi-motor-vehicle-inspector-0294".to_string(),
            json!({
                "expected_sha256": "1111111111111111111111111111111111111111111111111111111111111111",
                "secondary_expected_sha256": "2222222222222222222222222222222222222222222222222222222222222222",
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "Delhi Motor Vehicle Inspector",
                        "exam_slug": "delhi-mvi-0294",
                        "exam_year": 2026,
                        "jurisdiction": "UT:Delhi",
                        "jurisdiction_level": "ut",
                        "state_or_ut": "Delhi",
                        "authority": "Delhi Subordinate Services Selection Board (DSSSB)",
                        "authority_key": "dsssb-delhi",
                        "authority_type": "ut_recruitment_or_board",
                        "disruption_type": "delayed",
                        "disruption_reason_category": "administrative_or_logistical",
                        "affected_candidates_count": 179
                    }
                }
            }),
        ));
        tasks.push((
            "prj-p9-state-haryana-hpsc-technical-screening-test-0720".to_string(),
            json!({
                "expected_sha256": "3333333333333333333333333333333333333333333333333333333333333333",
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "HPSC Technical Screening Test",
                        "exam_slug": "hpsc-0720",
                        "exam_year": 2025,
                        "jurisdiction": "State:Haryana",
                        "jurisdiction_level": "state",
                        "state_or_ut": "Haryana",
                        "authority": "Haryana Public Service Commission (HPSC)",
                        "authority_key": "hpsc-haryana",
                        "authority_type": "state_psc",
                        "disruption_type": "cancelled_before_conduct",
                        "disruption_reason_category": "judicial_or_policy_review",
                        "affected_candidates_count": 0
                    }
                }
            }),
        ));

        // 2) W3-AWD-H20: state tasks sort BEFORE union tasks alphabetically!
        //    SSC (state + union), IMU (state + ut only, central authority_type), MARB-NMC (3 states + 1 union).
        tasks.push((
            "prj-p9-state-maharashtra-ssc-regional-0010".to_string(),
            json!({
                "expected_sha256": "4444444444444444444444444444444444444444444444444444444444444444",
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "SSC Western Region",
                        "exam_slug": "ssc-wr",
                        "exam_year": 2025,
                        "jurisdiction": "State:Maharashtra",
                        "jurisdiction_level": "state",
                        "state_or_ut": "Maharashtra",
                        "authority": "Staff Selection Commission (SSC)",
                        "authority_key": "staff-selection-commission",
                        "authority_type": "union_psc_or_recruitment",
                        "disruption_type": "delayed"
                    }
                }
            }),
        ));
        tasks.push((
            "prj-p9-union-ssc-cgle-0015".to_string(),
            json!({
                "expected_sha256": "5555555555555555555555555555555555555555555555555555555555555555",
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "Combined Graduate Level Examination (CGLE)",
                        "exam_slug": "ssc-cgle",
                        "exam_year": 2025,
                        "jurisdiction": "Union of India",
                        "jurisdiction_level": "union",
                        "authority": "Staff Selection Commission (SSC)",
                        "authority_key": "staff-selection-commission",
                        "authority_type": "union_psc_or_recruitment",
                        "disruption_type": "cancelled_after_conduct",
                        "is_anchor_case": true
                    }
                }
            }),
        ));
        tasks.push((
            "prj-p9-state-arunachal-imu-0001".to_string(),
            json!({
                "expected_sha256": "6666666666666666666666666666666666666666666666666666666666666666",
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "IMU CET Notice 1",
                        "exam_slug": "imu-1",
                        "exam_year": 2025,
                        "jurisdiction": "State:Arunachal Pradesh",
                        "jurisdiction_level": "state",
                        "state_or_ut": "Arunachal Pradesh",
                        "authority": "Indian Maritime University (IMU)",
                        "authority_key": "imu-mopsw",
                        "authority_type": "defence_medical_technical",
                        "disruption_type": "delayed"
                    }
                }
            }),
        ));
        tasks.push((
            "prj-p9-ut-delhi-imu-0002".to_string(),
            json!({
                "expected_sha256": "7777777777777777777777777777777777777777777777777777777777777777",
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "IMU CET Notice 2",
                        "exam_slug": "imu-2",
                        "exam_year": 2025,
                        "jurisdiction": "UT:Delhi",
                        "jurisdiction_level": "ut",
                        "state_or_ut": "Delhi",
                        "authority": "Indian Maritime University (IMU)",
                        "authority_key": "imu-mopsw",
                        "authority_type": "ut_recruitment_or_board",
                        "disruption_type": "delayed"
                    }
                }
            }),
        ));
        for (idx, st_name) in ["Andhra Pradesh", "Bihar", "Kerala"].iter().enumerate() {
            tasks.push((
                format!("prj-p9-state-marb-{idx:02}"),
                json!({
                    "expected_sha256": format!("{:064x}", 100 + idx),
                    "context": {
                        "auditing_government_exams": {
                            "exam_name": format!("NEET PG Matrix {st_name}"),
                            "exam_slug": format!("neet-pg-{idx}"),
                            "exam_year": 2025,
                            "jurisdiction": format!("State:{st_name}"),
                            "jurisdiction_level": "state",
                            "state_or_ut": st_name,
                            "authority": format!("National Medical Commission (MARB) & {st_name} Counselling Authority"),
                            "authority_key": "marb-nmc",
                            "authority_type": "defence_medical_technical",
                            "disruption_type": "delayed"
                        }
                    }
                }),
            ));
        }
        tasks.push((
            "prj-p9-union-neet-pg-seat-matrix-0805".to_string(),
            json!({
                "expected_sha256": format!("{:064x}", 199),
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "NEET PG All-India Seat Matrix",
                        "exam_slug": "neet-pg-union",
                        "exam_year": 2025,
                        "jurisdiction": "Union of India",
                        "jurisdiction_level": "union",
                        "authority": "Medical Assessment and Rating Board (MARB), NMC",
                        "authority_key": "marb-nmc",
                        "authority_type": "defence_medical_technical",
                        "disruption_type": "delayed"
                    }
                }
            }),
        ));

        // 3) W3-AWD-H22: 12 alphabetically earlier Haryana low-severity `is_anchor_case` tasks
        //    + flagship Union UGC-NET June 2024 (908,580) + UT Delhi CUET-UG anchor
        for i in 0..12 {
            tasks.push((
                format!("prj-p9-state-haryana-hssc-{i:04}"),
                json!({
                    "expected_sha256": format!("{:064x}", 300 + i),
                    "context": {
                        "auditing_government_exams": {
                            "exam_name": format!("Haryana HSSC Notice {i}"),
                            "exam_slug": format!("hssc-{i}"),
                            "exam_year": 2024,
                            "jurisdiction": "State:Haryana",
                            "jurisdiction_level": "state",
                            "state_or_ut": "Haryana",
                            "authority": "Haryana Staff Selection Commission (HSSC)",
                            "authority_key": "hssc-haryana",
                            "authority_type": "state_recruitment_board",
                            "disruption_type": "partial_reexam_or_glitch",
                            "is_anchor_case": true
                        }
                    }
                }),
            ));
        }
        tasks.push((
            "prj-p9-union-ugc-net-june-2024-0001".to_string(),
            json!({
                "expected_sha256": format!("{:064x}", 401),
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "UGC-NET June 2024",
                        "exam_slug": "ugc-net-june-2024",
                        "exam_year": 2024,
                        "jurisdiction": "Union of India",
                        "jurisdiction_level": "union",
                        "authority": "National Testing Agency (NTA)",
                        "authority_key": "national-testing-agency",
                        "authority_type": "central_testing_agency",
                        "disruption_type": "cancelled_after_conduct",
                        "affected_candidates_count": 908580,
                        "is_anchor_case": true
                    }
                }
            }),
        ));
        tasks.push((
            "prj-p9-ut-delhi-cuet-ug-0008".to_string(),
            json!({
                "expected_sha256": format!("{:064x}", 402),
                "context": {
                    "auditing_government_exams": {
                        "exam_name": "CUET (UG) Delhi",
                        "exam_slug": "cuet-ug-delhi",
                        "exam_year": 2024,
                        "jurisdiction": "UT:Delhi",
                        "jurisdiction_level": "ut",
                        "state_or_ut": "Delhi",
                        "authority": "National Testing Agency (NTA)",
                        "authority_key": "national-testing-agency",
                        "authority_type": "central_testing_agency",
                        "disruption_type": "rescheduled",
                        "is_anchor_case": true
                    }
                }
            }),
        ));

        for (tid, payload) in &tasks {
            tx.execute(
                "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, status, payload_json, created_at, updated_at) \
                 VALUES (?, 'mis-p9', 'auditing-government-exams', 'P9', 'audit', ?, 'inst', 'completed', ?, ?, ?)",
                &[
                    DbValue::from(tid.as_str()),
                    DbValue::from(tid.as_str()),
                    DbValue::from(payload.to_string()),
                    DbValue::from(now),
                    DbValue::from(now),
                ],
            )
            .await
            .unwrap();
        }

        // Insert stale pre-correction verified findings for 0294 & 0720 (`W3-AWD-H01`)
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, task_id, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, submitted_by, created_at) \
             VALUES \
               ('fnd-0294', 'mis-p9', 'auditing-government-exams', 'prj-p9-ut-delhi-delhi-motor-vehicle-inspector-0294', 'P9', 'services', 'UT:Delhi', '2026', 'medium', 'P9-PARTIAL-REEXAM-OR-GLITCH', 'https://dsssb.delhi.gov.in/392.pdf', 'DSSSB 0294', 's', 'DSSSB', 'verified', 0, '{\"disruption_type\":\"partial_reexam_or_glitch\",\"disruption_reason_category\":\"technical_or_cbt_glitch\",\"affected_candidates_count\":179}', 'bot1', ?), \
               ('fnd-0720', 'mis-p9', 'auditing-government-exams', 'prj-p9-state-haryana-hpsc-technical-screening-test-0720', 'P9', 'services', 'State:Haryana', '2025', 'medium', 'P9-DELAYED', 'https://hpsc.gov.in/720.pdf', 'HPSC 0720', 's', 'HPSC', 'verified', 0, '{\"disruption_type\":\"delayed\",\"disruption_reason_category\":\"administrative_or_logistical\",\"affected_candidates_count\":0}', 'bot1', ?)",
            &[DbValue::from(now), DbValue::from(now)],
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();
    }

    let (st, body) = get_json(&app, "/api/projects/auditing-government-exams/summary").await;
    assert_eq!(st, StatusCode::OK);
    let p9 = &body["auditing_government_exams"];

    // W3-AWD-H01: Curated manifest disruption_type & reason_category take precedence over stale findings
    assert_eq!(
        p9["by_disruption_type"]["delayed"]["documented_affected_candidates"],
        json!(179),
        "0294's 179 candidates must stay in `delayed`, not `partial_reexam_or_glitch`: {p9}"
    );
    assert_eq!(
        p9["by_disruption_type"]["partial_reexam_or_glitch"]["documented_affected_candidates"],
        json!(0)
    );
    assert_eq!(
        p9["headline_counts"]["cancelled_before_conduct"],
        json!(1),
        "0720 must remain `cancelled_before_conduct`, not stale `delayed`"
    );
    let lead_0294 = p9["leads"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["finding_id"] == "fnd-0294")
        .expect("fnd-0294 lead");
    assert_eq!(lead_0294["disruption_type"], json!("delayed"));
    assert_eq!(
        lead_0294["disruption_reason_category"],
        json!("administrative_or_logistical")
    );

    // W3-AWD-M15: secondary_expected_sha256 counted (24 primary + 1 secondary = 25)
    assert_eq!(p9["unique_documents_count"], json!(25));

    // W3-AWD-H20: SSC, NTA, IMU promoted to Union of India / union; marb-nmc labeled multi_state
    let auths = p9["top_authorities"].as_array().unwrap();
    for key in [
        "staff-selection-commission",
        "national-testing-agency",
        "imu-mopsw",
    ] {
        let a = auths
            .iter()
            .find(|x| x["authority_key"] == key)
            .unwrap_or_else(|| panic!("missing authority {key}"));
        assert_eq!(
            a["jurisdiction"],
            json!("Union of India"),
            "W3-AWD-H20: {key} must be Union of India: {a}"
        );
        assert_eq!(a["jurisdiction_level"], json!("union"));
    }
    let marb = auths
        .iter()
        .find(|x| x["authority_key"] == "marb-nmc")
        .expect("marb-nmc");
    assert_eq!(marb["jurisdiction_level"], json!("multi_state"));
    assert_eq!(marb["jurisdiction"], json!("Multi-State (3 States & UTs)"));
    assert!(
        !marb["authority"]
            .as_str()
            .unwrap_or("")
            .contains("Andhra Pradesh"),
        "marb-nmc authority name must not latch single state: {marb}"
    );

    // W3-AWD-H22: UGC-NET June 2024 is #1 anchor; Union + UT anchors guaranteed; Haryana does not crowd out
    let anchors = p9["anchor_cases"].as_array().unwrap();
    assert_eq!(anchors.len(), 12);
    assert_eq!(
        anchors[0]["task_id"],
        json!("prj-p9-union-ugc-net-june-2024-0001")
    );
    assert!(anchors
        .iter()
        .any(|a| a["task_id"] == "prj-p9-union-ssc-cgle-0015"));
    assert!(anchors
        .iter()
        .any(|a| a["task_id"] == "prj-p9-ut-delhi-cuet-ug-0008"));
}

#[tokio::test]
async fn w3_awd_h21_p8_sgb_count_and_multistate_schemes() {
    let tmp = TempDir::new().expect("tmp");
    let (app, state) = make_hub(&tmp, None).await;
    let now = "2026-12-08T00:00:00Z";

    {
        let mut tx = state.db.tx().await.expect("tx");
        tx.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
             VALUES ('mis-p8', 'sovereign-lies', 'Sovereign Lies', 'd', 'welfare', 'P8', 'Union of India', 'MoF', 'active', ?)",
            &[DbValue::from(now)],
        )
        .await
        .unwrap();

        let p8_tasks = vec![
            (
                "p8-sgb-1",
                json!({"context":{"sovereign_lies":{"scheme_name":"Sovereign Gold Bond (SGB)","scheme_slug":"sovereign-gold-bond","jurisdiction":"Union of India","jurisdiction_level":"union","is_sgb_anchor":true}}}),
            ),
            (
                "p8-sgb-2",
                json!({"context":{"sovereign_lies":{"scheme_name":"Sovereign Gold Bond (SGB)","scheme_slug":"sovereign-gold-bond","jurisdiction":"Union of India","jurisdiction_level":"union","is_sgb_anchor":false}}}),
            ),
            (
                "p8-sgb-3",
                json!({"context":{"sovereign_lies":{"scheme_name":"Sovereign Gold Bond (SGB)","scheme_slug":"sovereign-gold-bond","jurisdiction":"Union of India","jurisdiction_level":"union"}}}),
            ),
            (
                "p8-nsap-ap",
                json!({"context":{"sovereign_lies":{"scheme_name":"Andhra Pradesh — National Social Assistance Programme (NSAP)","scheme_slug":"nsap-pension","jurisdiction":"State:Andhra Pradesh","jurisdiction_level":"state","state_or_ut":"Andhra Pradesh"}}}),
            ),
            (
                "p8-nsap-dl",
                json!({"context":{"sovereign_lies":{"scheme_name":"Delhi — National Social Assistance Programme (NSAP)","scheme_slug":"nsap-pension","jurisdiction":"UT:Delhi","jurisdiction_level":"ut","state_or_ut":"Delhi"}}}),
            ),
            (
                "p8-ops-rj",
                json!({"context":{"sovereign_lies":{"scheme_name":"Rajasthan Old Pension Scheme (OPS) Reversion","scheme_slug":"ops-reversion","jurisdiction":"State:Rajasthan","jurisdiction_level":"state","state_or_ut":"Rajasthan"}}}),
            ),
            (
                "p8-ops-pb",
                json!({"context":{"sovereign_lies":{"scheme_name":"Punjab Old Pension Scheme (OPS) Reversion","scheme_slug":"ops-reversion","jurisdiction":"State:Punjab","jurisdiction_level":"state","state_or_ut":"Punjab"}}}),
            ),
            (
                "p8-kusum-mh",
                json!({"context":{"sovereign_lies":{"scheme_name":"Maharashtra — PM-KUSUM Component-B Target Honored (97.3%)","scheme_slug":"pm-kusum-honored","jurisdiction":"State:Maharashtra","jurisdiction_level":"state","state_or_ut":"Maharashtra"}}}),
            ),
            (
                "p8-kusum-tn",
                json!({"context":{"sovereign_lies":{"scheme_name":"Tamil Nadu — PM-KUSUM Component-B Target Honored (100.0%)","scheme_slug":"pm-kusum-honored","jurisdiction":"State:Tamil Nadu","jurisdiction_level":"state","state_or_ut":"Tamil Nadu"}}}),
            ),
        ];
        for (tid, payload) in p8_tasks {
            tx.execute(
                "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, status, payload_json, created_at, updated_at) \
                 VALUES (?, 'mis-p8', 'sovereign-lies', 'P8', 'audit', ?, 'inst', 'completed', ?, ?, ?)",
                &[
                    DbValue::from(tid),
                    DbValue::from(tid),
                    DbValue::from(payload.to_string()),
                    DbValue::from(now),
                    DbValue::from(now),
                ],
            )
            .await
            .unwrap();
        }
        tx.commit().await.unwrap();
    }

    let (st, body) = get_json(&app, "/api/projects/sovereign-lies/summary").await;
    assert_eq!(st, StatusCode::OK);
    let p8 = &body["sovereign_lies"];

    assert_eq!(
        p8["sgb_tasks_count"],
        json!(3),
        "W3-AWD-H21: sgb_tasks_count must count all sovereign-gold-bond tasks: {p8}"
    );
    let schemes = p8["top_schemes"].as_array().unwrap();
    let nsap = schemes
        .iter()
        .find(|s| s["scheme_slug"] == "nsap-pension")
        .expect("nsap");
    assert_eq!(nsap["jurisdiction_level"], json!("multi_state"));
    assert_eq!(nsap["jurisdiction"], json!("Multi-State (2 States & UTs)"));
    assert!(nsap["state_or_ut"].is_null());
    assert_eq!(
        nsap["scheme_name"],
        json!("National Social Assistance Programme (NSAP)")
    );

    let ops = schemes
        .iter()
        .find(|s| s["scheme_slug"] == "ops-reversion")
        .expect("ops");
    assert_eq!(ops["jurisdiction_level"], json!("multi_state"));
    assert_eq!(
        ops["scheme_name"],
        json!("Old Pension Scheme (OPS) Reversion")
    );

    let kusum = schemes
        .iter()
        .find(|s| s["scheme_slug"] == "pm-kusum-honored")
        .expect("kusum");
    assert_eq!(kusum["jurisdiction_level"], json!("multi_state"));
    assert_eq!(
        kusum["scheme_name"],
        json!("PM-KUSUM Component-B Target Honored")
    );
}

async fn exam_reports(fields: Value, reports: &[(&str, &str, i64, Value)]) -> Value {
    exam_reports_with_coverage(fields, reports, None).await
}

async fn exam_reports_with_coverage(
    fields: Value,
    reports: &[(&str, &str, i64, Value)],
    samples: Option<Value>,
) -> Value {
    let tmp = TempDir::new().unwrap();
    let projects = samples.map(|rows| {
        let pdir = tmp.path().join("projects");
        let dir = pdir.join("auditing-government-exams");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("coverage.json"),
            json!({"sample_leads": rows}).to_string(),
        )
        .unwrap();
        pdir
    });
    let (app, state) = make_hub(&tmp, projects).await;
    let now = "2026-12-08T00:00:00Z";
    let mut tx = state.db.tx().await.unwrap();
    tx.execute(
        "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
         VALUES ('mis-p9', 'auditing-government-exams', 'Exams', 'd', 'services', 'P9', 'Union of India', 'Board', 'active', ?)",
        &[DbValue::from(now)],
    )
    .await
    .unwrap();
    let mut spec = json!({
        "exam_slug": "test-2024", "exam_name": "Test", "exam_year": 2024,
        "is_anchor_case": true, "authority_key": "board", "authority": "Board",
        "jurisdiction_level": "union", "disruption_type": "delayed",
    });
    spec.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    let task = json!({"context": {"auditing_government_exams": spec}});
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, status, payload_json, created_at, updated_at) \
         VALUES ('prj-t1', 'mis-p9', 'auditing-government-exams', 'P9', 'audit', 'Task', 'inst', 'completed', ?, ?, ?)",
        &[DbValue::from(task.to_string()), DbValue::from(now), DbValue::from(now)],
    )
    .await
    .unwrap();
    for (id, status, exposure, metrics) in reports {
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, task_id, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, monetary_exposure_inr, submitted_by, created_at) \
             VALUES (?, 'mis-p9', 'auditing-government-exams', 'prj-t1', 'P9', 'services', 'Union of India', '2024', 'high', 'P9', 'https://nta.ac.in/test.pdf', 'Lead', 's', 'HC', ?, 0, ?, ?, 'bot1', ?)",
            &[DbValue::from(*id), DbValue::from(*status), DbValue::from(metrics.to_string()), DbValue::from(*exposure), DbValue::from(now)],
        )
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();
    let (st, body) = get_json(&app, "/api/projects/auditing-government-exams/summary").await;
    assert_eq!(st, StatusCode::OK);
    body["auditing_government_exams"].clone()
}

#[tokio::test]
async fn exam_rejected_count_and_withdrawn_delay_stay_out_of_totals_and_examples() {
    let p9 = exam_reports(json!({
        "affected_candidates_count": 500_000, "affected_candidates_basis": "500000 students",
        "delay_days": null, "notice_date": "2025-08-01",
    }), &[("checked", "verified", 10, json!({
        "affected_candidates_count_verified": false,
        "affected_candidates_count": null, "unverified_affected_candidates_claimed": 500_000,
        "affected_candidates_basis": "500000 students", "delay_days": 366,
    }))]).await;
    assert_eq!(
        p9["headline_counts"]["documented_affected_candidates_total"],
        0
    );
    assert_eq!(
        p9["by_disruption_type"]["delayed"]["documented_affected_candidates"],
        0
    );
    for row in [&p9["anchor_cases"][0], &p9["leads"][0]] {
        assert_eq!(row["finding_id"], "checked");
        assert!(row["affected_candidates_count"].is_null());
        assert!(row["affected_candidates_basis"].is_null());
        assert!(row["delay_days"].is_null());
        assert_eq!(row["notice_date"], "2025-08-01");
    }
}

#[tokio::test]
async fn exam_reviewed_metrics_beat_a_higher_ranked_pending_report() {
    let p9 = exam_reports(json!({}), &[
        ("pending", "peer_review", 99, json!({"affected_candidates_count": 5555,"delay_days": 365})),
        ("checked", "verified", 1, json!({"affected_candidates_count": 22, "affected_candidates_count_verified": true, "delay_days": 8})),
    ]).await;
    assert_eq!(
        p9["headline_counts"]["documented_affected_candidates_total"],
        22
    );
    assert_eq!(p9["anchor_cases"][0]["finding_id"], "checked");
    assert_eq!(p9["anchor_cases"][0]["affected_candidates_count"], 22);
    assert_eq!(p9["anchor_cases"][0]["delay_days"], 8);
    let pending = p9["leads"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["finding_id"] == "pending")
        .unwrap();
    assert!(pending["delay_days"].is_null());
    assert!(pending["affected_candidates_count"].is_null());
}

#[tokio::test]
async fn exam_corrected_and_legacy_measures_follow_the_same_precedence() {
    let p9 = exam_reports(
        json!({"affected_candidates_count": 47, "delay_days": 7}),
        &[(
            "old",
            "verified",
            1,
            json!({"affected_candidates_count": 9,"delay_days": 90}),
        )],
    )
    .await;
    for row in [&p9["anchor_cases"][0], &p9["leads"][0]] {
        assert_eq!(row["affected_candidates_count"], 47);
        assert_eq!(row["delay_days"], 7);
    }
    for bad in [json!(-1), json!(12.7), json!(500_000_001_i64)] {
        let p9 = exam_reports(
            json!({}),
            &[(
                "bad",
                "verified",
                1,
                json!({"affected_candidates_count":bad, "delay_days":bad}),
            )],
        )
        .await;
        assert_eq!(
            p9["headline_counts"]["documented_affected_candidates_total"],
            0
        );
        assert!(p9["leads"][0]["affected_candidates_count"].is_null());
        assert!(p9["leads"][0]["delay_days"].is_null());
    }
}

#[tokio::test]
async fn exam_cleared_record_no_longer_reports_an_affected_cohort() {
    let p9 = exam_reports(
        json!({"affected_candidates_count": 27, "delay_days": 32}),
        &[(
            "cleared",
            "cleared",
            0,
            json!({"disruption_type":"flawless_conduct"}),
        )],
    )
    .await;
    assert_eq!(
        p9["headline_counts"]["documented_affected_candidates_total"],
        0
    );
    assert_eq!(p9["anchor_cases"][0]["disruption_type"], "flawless_conduct");
    assert!(p9["anchor_cases"][0]["affected_candidates_count"].is_null());
    assert!(p9["anchor_cases"][0]["delay_days"].is_null());
}

#[tokio::test]
async fn exam_previews_must_still_correspond_to_a_visible_disruption() {
    let samples = json!([
        {"task_id":"removed", "case_key":"obsolete", "disruption_type":"delayed"},
        {"task_id":"t1", "case_key":"active", "delay_days":90, "affected_candidates_count": 999, "severity":"high", "disruption_type":"delayed"},
        {"task_id":"t1", "case_key":"old-version", "disruption_type":"postponed"},
    ]);
    let fields = json!({"case_key":"active", "delay_days":null,"affected_candidates_count":11});
    let p9 = exam_reports_with_coverage(fields.clone(), &[], Some(samples.clone())).await;
    assert_eq!(p9["leads_source"], "corpus_fallback");
    assert_eq!(p9["sample_leads_total"], 1);
    let leads = p9["leads"].as_array().unwrap();
    assert_eq!(leads.len(), 1);
    assert_eq!(leads[0]["case_key"], "active");
    assert_eq!(leads[0]["affected_candidates_count"], 11);
    assert!(leads[0]["delay_days"].is_null());
    assert!(leads[0]["severity"].is_null());

    let cleared = exam_reports_with_coverage(
        fields.clone(),
        &[("f", "cleared", 0, json!({}))],
        Some(samples.clone()),
    )
    .await;
    assert_eq!(cleared["leads"], json!([]));
    assert_eq!(cleared["sample_leads_total"], 0);
    let held =
        exam_reports_with_coverage(fields, &[("f", "quarantined", 0, json!({}))], Some(samples))
            .await;
    assert_eq!(held["leads"], json!([]));
}

async fn scheme_reports(reports: &[(&str, &str, i64, Value)]) -> (Value, Vec<Value>) {
    scheme_reports_with_link(reports, true).await
}

async fn scheme_reports_with_link(
    reports: &[(&str, &str, i64, Value)],
    linked: bool,
) -> (Value, Vec<Value>) {
    let tmp = TempDir::new().unwrap();
    let (app, state) = make_hub(&tmp, None).await;
    let now = "2026-12-08T00:00:00Z";
    let mut tx = state.db.tx().await.unwrap();
    tx.execute(
        "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
         VALUES ('mis-p8', 'sovereign-lies', 'Scheme', 'd', 'welfare', 'P8', 'Union of India', 'MoF', 'active', ?)",
        &[DbValue::from(now)],
    )
    .await
    .unwrap();
    let task = json!({"retrieval_url":"https://rbi.org.in/notice.pdf","expected_sha256":"e".repeat(64),
        "context":{"sovereign_lies":{"scheme_name":"Bond scheme","is_sgb_anchor":true,
            "jurisdiction":"Union of India","jurisdiction_level":"union","promise_summary":"Public circular",
            "walkback_mechanism":"midstream_benefit_cut"}}});
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, status, payload_json, created_at, updated_at) \
         VALUES ('t1', 'mis-p8', 'sovereign-lies', 'P8', 'audit', 'Task', 'inst', 'completed', ?, ?, ?)",
        &[DbValue::from(task.to_string()), DbValue::from(now), DbValue::from(now)],
    )
    .await
    .unwrap();
    for (id, status, exposure, metrics) in reports {
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, task_id, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, monetary_exposure_inr, submitted_by, created_at) \
             VALUES (?, 'mis-p8', 'sovereign-lies', 't1', 'P8', 'welfare', 'Union of India', '2024', 'high', 'P8', 'https://rbi.org.in/other.pdf', 'Lead', 's', 'HC', ?, 0, ?, ?, 'bot1', ?)",
            &[DbValue::from(*id), DbValue::from(*status), DbValue::from(metrics.to_string()), DbValue::from(*exposure), DbValue::from(now)],
        )
        .await
        .unwrap();
    }
    if !linked {
        tx.execute(
            "UPDATE findings SET task_id = NULL WHERE mission_id = 'mis-p8'",
            &[],
        )
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();
    let (st, body) = get_json(&app, "/api/projects/sovereign-lies/summary").await;
    assert_eq!(st, StatusCode::OK);
    let mut details = Vec::new();
    for (id, ..) in reports {
        let (status, detail) = get_json(&app, &format!("/api/findings/{id}")).await;
        assert_eq!(status, StatusCode::OK);
        details.push(detail);
    }
    (body["sovereign_lies"].clone(), details)
}

#[tokio::test]
async fn p8_failed_exposure_checks_are_excluded_from_every_public_total() {
    let (p8, details) = scheme_reports(&[
        (
            "rejected",
            "peer_review",
            90_000_000,
            json!({"estimated_exposure_inr_verified":false,"estimated_exposure_inr":90_000_000}),
        ),
        (
            "withdrawn",
            "verified",
            80_000_000,
            json!({"estimated_exposure_inr":null}),
        ),
        (
            "claimed",
            "verified",
            70_000_000,
            json!({"unverified_estimated_exposure_claimed":70_000_000}),
        ),
        (
            "malformed",
            "verified",
            60_000_000,
            json!({"estimated_exposure_inr_verified":"true"}),
        ),
        (
            "zero",
            "verified",
            50_000_000,
            json!({"estimated_exposure_inr":0}),
        ),
        ("legacy", "verified", 10_000_000, json!({})),
        (
            "valid",
            "verified",
            20_000_000,
            json!({"estimated_exposure_inr_verified":true,"estimated_exposure_inr":20_000_000}),
        ),
    ])
    .await;
    assert_eq!(p8["leads"], 7);
    assert_eq!(p8["flagged_total_inr_cr"], 3.0);
    assert_eq!(p8["by_jurisdiction_level"]["union"]["flagged_inr_cr"], 3.0);
    assert_eq!(
        p8["by_mechanism"]["midstream_benefit_cut"]["flagged_inr_cr"],
        3.0
    );
    assert_eq!(p8["by_category"][0]["flagged_inr_cr"], 3.0);
    assert_eq!(p8["jurisdictions"][0]["flagged_inr_cr"], 3.0);
    let leads = p8["top_leads"].as_array().unwrap();
    assert_eq!(leads[0]["finding_id"], "valid");
    assert_eq!(leads[1]["finding_id"], "legacy");
    assert!(leads
        .iter()
        .skip(2)
        .all(|x| x["monetary_exposure_inr"] == 0.0));
    for detail in &details[..5] {
        assert_eq!(detail["monetary_exposure_inr"], 0.0);
        assert_eq!(detail["monetary_exposure_inr_cr"], 0.0);
    }
    assert_eq!(details[5]["monetary_exposure_inr"], 10_000_000.0);
    assert_eq!(details[6]["monetary_exposure_inr"], 20_000_000.0);
}

#[tokio::test]
async fn p8_pending_report_cannot_rewrite_a_curated_bond_case() {
    let pending = (
        "pending",
        "peer_review",
        50_000_000,
        json!({"scheme_name":"Pending case","days_from_promise_to_walkback":50,"promise_summary":"Unconfirmed"}),
    );
    let (p8, _) = scheme_reports(std::slice::from_ref(&pending)).await;
    let anchor = &p8["sgb_anchor_case"];
    assert_eq!(anchor["scheme_name"], "Bond scheme");
    assert_eq!(anchor["promise_summary"], "Public circular");
    assert!(anchor["finding_id"].is_null());
    assert!(anchor["days_from_promise_to_walkback"].is_null());
    assert_eq!(p8["top_leads"][0]["finding_id"], "pending");
    let (mixed, _) = scheme_reports(&[
        (
            "reviewed",
            "verified",
            80_000_000,
            json!({"scheme_name":"Checked scheme","days_from_promise_to_walkback":27}),
        ),
        pending,
    ])
    .await;
    let anchor = &mixed["sgb_anchor_case"];
    assert_eq!(anchor["finding_id"], "reviewed");
    assert_eq!(anchor["scheme_name"], "Checked scheme");
    assert_eq!(anchor["days_from_promise_to_walkback"], 27);
    assert_eq!(anchor["source_url"], "https://rbi.org.in/notice.pdf");
    assert_eq!(anchor["source_sha256"], "e".repeat(64));
}

async fn custody_summary(metrics: Value, status: &str) -> Value {
    custody_reports(&[("f1", status, 500000, metrics)]).await
}

async fn custody_reports(reports: &[(&str, &str, i64, Value)]) -> Value {
    let tmp = TempDir::new().unwrap();
    let (app, state) = make_hub(&tmp, None).await;
    let now = "2026-12-08T00:00:00Z";
    let mut tx = state.db.tx().await.unwrap();
    tx.execute(
        "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
         VALUES ('mis-p10', 'innocent-but-locked-up', 'Custody', 'd', 'justice', 'P10', 'Union of India', 'Courts', 'active', ?)",
        &[DbValue::from(now)],
    )
    .await
    .unwrap();
    let task = json!({
        "retrieval_url": "https://hc.sikkim.gov.in/official.pdf",
        "expected_sha256": "e".repeat(64),
        "context": {"innocent_but_locked_up": {
            "case_title": "Case A", "is_anchor_case": true, "year": 2024,
            "stage_1_acquittal_verified": true, "stage_2_continued_detention_verified": true,
            "stage_3_contempt_verified": true, "stage_4_release_verified": true,
            "release_verified": true, "release_date": "2024-01-21",
            "acquittal_order_date": "2024-01-01", "acquittal_quote": "Unconfirmed order",
            "overrun_days": 20, "overrun_window": "20 days", "compensation_inr": 500_000,
            "contempt_quote": "Unconfirmed action", "non_release_reason": "Unconfirmed reason",
            "judicial_direction_summary": "Unconfirmed direction"
        }}
    });
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, status, payload_json, created_at, updated_at) \
         VALUES ('t1', 'mis-p10', 'innocent-but-locked-up', 'P10', 'audit', 'Task', 'inst', 'completed', ?, ?, ?)",
        &[DbValue::from(task.to_string()), DbValue::from(now), DbValue::from(now)],
    )
    .await
    .unwrap();
    for (id, status, exposure, metrics) in reports {
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, task_id, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, monetary_exposure_inr, submitted_by, created_at) \
             VALUES (?, 'mis-p10', 'innocent-but-locked-up', 't1', 'P10', 'justice', 'State:Sikkim', '2024', 'high', 'P10', 'https://hc.sikkim.gov.in/other.pdf', 'Lead', 's', 'HC', ?, 0, ?, ?, 'bot1', ?)",
            &[DbValue::from(*id), DbValue::from(*status), DbValue::from(metrics.to_string()), DbValue::from(*exposure), DbValue::from(now)],
        )
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();
    let (st, body) = get_json(&app, "/api/projects/innocent-but-locked-up/summary").await;
    assert_eq!(st, StatusCode::OK);
    body["innocent_but_locked_up"].clone()
}

#[tokio::test]
async fn p10_peer_review_cannot_replace_curated_evidence() {
    let p10 = custody_reports(&[
        (
            "pending",
            "peer_review",
            900000,
            json!({"overrun_days": 70, "case_title": "Pending"}),
        ),
        (
            "checked",
            "verified",
            10000,
            json!({"overrun_days": 2, "case_title": "Checked"}),
        ),
    ])
    .await;
    assert_eq!(p10["top_leads"][0]["finding_id"], "pending");
    assert_eq!(p10["anchor_case"]["finding_id"], "checked");
    assert_eq!(p10["anchor_case"]["case_title"], "Checked");
    assert_eq!(p10["total_overrun_days_documented"], 2);
    let pending = custody_summary(
        json!({"overrun_days": 70, "case_title": "Pending"}),
        "peer_review",
    )
    .await;
    assert!(pending["anchor_case"]["finding_id"].is_null());
    assert_eq!(pending["anchor_case"]["case_title"], "Case A");
    assert_eq!(pending["total_overrun_days_documented"], 20);
}

#[tokio::test]
async fn p10_partial_or_malformed_metrics_never_turn_into_positive_evidence() {
    let p10 = custody_summary(
        json!({
            "compensation_inr_verified": true, "overrun_days": 3.7,
            "stage_4_release_verified": false,
        }),
        "verified",
    )
    .await;
    assert_eq!(p10["verified_release_tasks"], 0);
    assert_eq!(p10["total_compensation_ordered_inr"], 0.0);
    assert_eq!(p10["total_overrun_days_documented"], 0);
    assert!(p10["top_leads"][0]["compensation_inr"].is_null());
}

#[tokio::test]
async fn p10_null_evidence_does_not_reappear_in_lead_anchor_or_totals() {
    let p10 = custody_summary(
        json!({
            "stage_1_acquittal_verified": true, "stage_2_continued_detention_verified": false,
            "stage_3_contempt_verified": false, "stage_4_release_verified": true,
            "release_verified": false, "release_date": null, "acquittal_order_date": null,
            "compensation_inr": null, "overrun_days": null, "overrun_window": null,
            "judicial_direction_summary": null, "chain_status": "full_4_stage_chain",
        }),
        "verified",
    )
    .await;
    for row in [&p10["top_leads"][0], &p10["anchor_case"]] {
        assert_eq!(row["finding_id"], "f1");
        assert_eq!(row["chain_status"], "institutional_record");
        assert_eq!(row["stages_verified_count"], 2);
        assert_eq!(row["release_verified"], false);
        assert_eq!(row["source_url"], "https://hc.sikkim.gov.in/official.pdf");
        for key in [
            "overrun_days",
            "overrun_window",
            "acquittal_order_date",
            "release_date",
            "compensation_inr",
            "judicial_direction_summary",
            "contempt_quote",
            "acquittal_quote",
            "non_release_reason",
        ] {
            assert!(row[key].is_null(), "{key} leaked from the task");
        }
    }
    assert_eq!(p10["anchor_case"]["source_sha256"], "e".repeat(64));
    for key in [
        "total_overrun_days_documented",
        "full_4_stage_tasks",
        "contempt_tasks",
        "verified_release_tasks",
        "total_compensation_ordered_inr",
        "flagged_compensation_inr_cr",
    ] {
        assert_eq!(p10[key].as_f64(), Some(0.0), "{key}");
    }
    assert_eq!(p10["by_chain_status"]["institutional_record"], 1);
    assert_eq!(p10["by_year"][0]["overrun_days"], 0);
    assert_eq!(p10["states"][0]["compensation_inr"], 0.0);
    assert!(p10["median_overrun_days"].is_null());
}

#[tokio::test]
async fn p10_negative_verification_flags_override_stale_values() {
    let p10 = custody_summary(
        json!({
            "compensation_inr": 500000, "compensation_inr_verified": false,
            "overrun_days": 20, "overrun_days_verified": false,
            "release_date": "2024-01-21", "release_date_verified": false,
            "acquittal_order_date": "2024-01-01", "acquittal_order_date_verified": false
        }),
        "verified",
    )
    .await;
    for row in [&p10["top_leads"][0], &p10["anchor_case"]] {
        for key in [
            "compensation_inr",
            "overrun_days",
            "release_date",
            "acquittal_order_date",
        ] {
            assert!(row[key].is_null(), "{key} leaked despite rejection");
        }
    }
    assert_eq!(p10["flagged_compensation_inr_cr"], 0.0);
    assert!(p10["max_overrun_days"].is_null());
}

#[tokio::test]
async fn p10_corrected_evidence_changes_the_same_task_in_every_view() {
    let p10 = custody_summary(
        json!({
            "compensation_inr": 250000, "compensation_inr_verified": true,
            "overrun_days": 3, "overrun_days_verified": true,
            "release_date": "2024-01-04", "release_date_verified": true,
            "stage_3_contempt_verified": false
        }),
        "corrected",
    )
    .await;
    assert_eq!(p10["total_overrun_days_documented"], 3);
    assert_eq!(p10["total_compensation_ordered_inr"], 250000.0);
    assert_eq!(p10["by_chain_status"]["partial_3_stage"], 1);
    for row in [&p10["top_leads"][0], &p10["anchor_case"]] {
        assert_eq!(row["overrun_days"], 3);
        assert_eq!(row["release_date"], "2024-01-04");
        assert_eq!(row["compensation_inr"], 250000.0);
        assert_eq!(row["chain_status"], "partial_3_stage");
    }
}

#[tokio::test]
async fn w3_awd_m13_m15_p10_chain_consistency_prison_cleaning_and_secondary_docs() {
    let tmp = TempDir::new().expect("tmp");
    let (app, state) = make_hub(&tmp, None).await;
    let now = "2026-12-08T00:00:00Z";

    {
        let mut tx = state.db.tx().await.expect("tx");
        tx.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
             VALUES ('mis-p10', 'innocent-but-locked-up', 'Innocent But Locked Up', 'd', 'justice', 'P10', 'Union of India', 'Courts', 'active', ?)",
            &[DbValue::from(now)],
        )
        .await
        .unwrap();

        let p10_tasks = vec![
            (
                "p10-full4",
                json!({
                    "expected_sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    "secondary_expected_sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                    "context": {
                        "innocent_but_locked_up": {
                            "document_ref": "doc-1",
                            "state_ut": "Nagaland",
                            "prison_name": "CENTRAL JAIL DIMAPUR DIMAPUR NAGALAND Advocate fo",
                            "stage_1_acquittal_verified": true,
                            "stage_2_continued_detention_verified": true,
                            "stage_3_contempt_verified": true,
                            "stage_4_release_verified": true
                        }
                    }
                }),
            ),
            (
                "p10-part3",
                json!({
                    "expected_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
                    "context": {
                        "innocent_but_locked_up": {
                            "document_ref": "doc-2",
                            "state_ut": "Sikkim",
                            "prison_name": "Central Prison, Rongyek and to the Jail Authority fo",
                            "stage_1_acquittal_verified": true,
                            "stage_2_continued_detention_verified": true,
                            "stage_3_contempt_verified": true,
                            "stage_4_release_verified": false
                        }
                    }
                }),
            ),
            (
                "p10-garbage-prison",
                json!({
                    "expected_sha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
                    "context": {
                        "innocent_but_locked_up": {
                            "document_ref": "doc-3",
                            "state_ut": "Delhi",
                            "prison_name": "Central Jail on dated",
                            "stage_1_acquittal_verified": true,
                            "stage_2_continued_detention_verified": false,
                            "stage_3_contempt_verified": false,
                            "stage_4_release_verified": false
                        }
                    }
                }),
            ),
            (
                "p10-generic-prison",
                json!({
                    "expected_sha256": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
                    "context": {
                        "innocent_but_locked_up": {
                            "document_ref": "doc-4",
                            "state_ut": "Delhi",
                            "prison_name": "Prison / Custody Facility (Delhi)",
                            "stage_1_acquittal_verified": false,
                            "stage_2_continued_detention_verified": false,
                            "stage_3_contempt_verified": false,
                            "stage_4_release_verified": false
                        }
                    }
                }),
            ),
            (
                "p10-clean-edge",
                json!({
                    "expected_sha256": "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
                    "context": {
                        "innocent_but_locked_up": {
                            "document_ref": "doc-5",
                            "state_ut": "Tamil Nadu",
                            "prison_name": "Special Prison for Women, Puzhal",
                            "overrun_mechanism": "timely_release_or_compliant"
                        }
                    }
                }),
            ),
        ];
        for (tid, payload) in p10_tasks {
            tx.execute(
                "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, status, payload_json, created_at, updated_at) \
                 VALUES (?, 'mis-p10', 'innocent-but-locked-up', 'P10', 'audit', ?, 'inst', 'completed', ?, ?, ?)",
                &[
                    DbValue::from(tid),
                    DbValue::from(tid),
                    DbValue::from(payload.to_string()),
                    DbValue::from(now),
                    DbValue::from(now),
                ],
            )
            .await
            .unwrap();
        }
        // Stale verified finding claiming `full_4_stage_chain` on the 3-stage task (`W3-AWD-M13`)
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, task_id, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, submitted_by, created_at) \
             VALUES ('f-p10-drift', 'mis-p10', 'innocent-but-locked-up', 'p10-part3', 'P10', 'justice', 'State:Sikkim', '2025', 'high', 'P10', 'https://hc.sikkim.gov.in/1.pdf', 'Drift Test', 's', 'HC', 'verified', 0, '{\"chain_status\":\"full_4_stage_chain\"}', 'bot1', ?)",
            &[DbValue::from(now)],
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();
    }

    let (st, body) = get_json(&app, "/api/projects/innocent-but-locked-up/summary").await;
    assert_eq!(st, StatusCode::OK);
    let p10 = &body["innocent_but_locked_up"];

    // W3-AWD-M13: Zero self-contradiction between `full_4_stage_tasks` and `by_chain_status`
    assert_eq!(p10["full_4_stage_tasks"], json!(1));
    assert_eq!(p10["by_chain_status"]["full_4_stage_chain"], json!(1));
    assert_eq!(p10["by_chain_status"]["partial_3_stage"], json!(1));
    assert_eq!(p10["by_chain_status"]["institutional_record"], json!(2));
    assert_eq!(p10["by_chain_status"]["compliant_control"], json!(1));

    // W3-AWD-M13: Cleaned prisons exclude OCR bleed & generic labels while preserving clean names
    assert_eq!(p10["prisons_named"], json!(3));
    let prison_names: Vec<&str> = p10["top_prisons"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|p| p["prison_name"].as_str())
        .collect();
    assert!(prison_names.contains(&"CENTRAL JAIL DIMAPUR NAGALAND"));
    assert!(prison_names.contains(&"Central Prison, Rongyek"));
    assert!(prison_names.contains(&"Special Prison for Women, Puzhal"));
    let serialized_prisons = p10["top_prisons"].to_string();
    assert!(!serialized_prisons.contains("Advocate fo"));
    assert!(!serialized_prisons.contains("and to the Jail"));
    assert!(!serialized_prisons.contains("on dated"));
    assert!(!serialized_prisons.contains("Custody Facility"));

    // W3-AWD-M15: 5 primary SHA-256 + 1 secondary SHA-256 = 6 unique documents
    assert_eq!(p10["unique_documents_covered"], json!(6));
}

#[tokio::test]
async fn w3_visuals_real_p8_p9_p10_manifests_match_expected_invariants() {
    let repo_projects = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("projects");
    let tmp = TempDir::new().expect("tmp");
    let pdir = tmp.path().join("projects");
    std::fs::create_dir_all(&pdir).expect("mkdir");
    for slug in [
        "sovereign-lies",
        "auditing-government-exams",
        "innocent-but-locked-up",
    ] {
        std::fs::copy(
            repo_projects.join(format!("{slug}.json")),
            pdir.join(format!("{slug}.json")),
        )
        .expect("copy manifest");
    }

    let exam_dir = "auditing-government-exams";
    std::fs::create_dir_all(pdir.join(exam_dir)).unwrap();
    std::fs::copy(
        repo_projects.join(exam_dir).join("coverage.json"),
        pdir.join(exam_dir).join("coverage.json"),
    )
    .unwrap();

    let (app, _state) = make_hub(&tmp, Some(pdir)).await;

    // P8 real manifest
    let (st8, b8) = get_json(&app, "/api/projects/sovereign-lies/summary").await;
    assert_eq!(st8, StatusCode::OK);
    let p8 = &b8["sovereign_lies"];
    assert_eq!(p8["as_of_date"], "2026-11-27");
    assert_eq!(p8["generated_on"], "");
    assert_eq!(p8["sgb_tasks_count"], json!(73));
    let p8_multi: Vec<&Value> = p8["top_schemes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| s["jurisdiction_level"] == "multi_state")
        .collect();
    assert_eq!(p8_multi.len(), 17, "expected 17 multi-state P8 schemes");
    for s in p8_multi {
        assert!(s["state_or_ut"].is_null());
        assert!(s["jurisdiction"]
            .as_str()
            .unwrap_or("")
            .starts_with("Multi-State ("));
    }

    // P9 real manifest
    let (st9, b9) = get_json(&app, "/api/projects/auditing-government-exams/summary").await;
    assert_eq!(st9, StatusCode::OK);
    let p9 = &b9["auditing_government_exams"];
    assert_eq!(p9["as_of_date"], "2026-11-28");
    assert_eq!(p9["generated_on"], "2026-11-28");
    assert_eq!(p9["unique_documents_count"], json!(852));
    assert_eq!(p9["sample_leads_total"], 120);
    assert_eq!(p9["leads"].as_array().unwrap().len(), 50);
    let p9_anchors = p9["anchor_cases"].as_array().unwrap();
    assert_eq!(p9_anchors.len(), 12);
    assert!(
        p9_anchors[0]["task_id"]
            .as_str()
            .unwrap_or("")
            .contains("ugc-net-june-2024-0001"),
        "UGC-NET June 2024 must lead P9 anchor_cases: {:?}",
        p9_anchors[0]
    );
    let p9_auths = p9["top_authorities"].as_array().unwrap();
    for key in [
        "staff-selection-commission",
        "national-testing-agency",
        "central-board-of-secondary-education",
        "union-public-service-commission",
        "rrb-railways",
        "imu-mopsw",
    ] {
        let a = p9_auths
            .iter()
            .find(|x| x["authority_key"] == key)
            .unwrap_or_else(|| panic!("missing {key}"));
        assert_eq!(a["jurisdiction_level"], json!("union"), "{key}: {a}");
        assert_eq!(a["jurisdiction"], json!("Union of India"), "{key}: {a}");
    }
    let marb = p9_auths
        .iter()
        .find(|x| x["authority_key"] == "marb-nmc")
        .expect("marb-nmc");
    assert_eq!(marb["jurisdiction_level"], json!("multi_state"));

    // P10 real manifest
    let (st10, b10) = get_json(&app, "/api/projects/innocent-but-locked-up/summary").await;
    assert_eq!(st10, StatusCode::OK);
    let p10 = &b10["innocent_but_locked_up"];
    assert_eq!(p10["as_of_date"], "2026-11-28");
    assert_eq!(p10["generated_on"], "");
    assert_eq!(p10["unique_documents_covered"], json!(1002));
    assert_eq!(p10["full_4_stage_tasks"], json!(13));
    assert_eq!(p10["by_chain_status"]["full_4_stage_chain"], json!(13));
    assert_eq!(p10["by_chain_status"]["partial_3_stage"], json!(109));
    assert_eq!(p10["by_chain_status"]["institutional_record"], json!(744));
    assert_eq!(p10["by_chain_status"]["compliant_control"], json!(134));
    let p10_prisons_txt = p10["top_prisons"].to_string();
    for bad in [
        "Advocate fo",
        "Counsel for",
        "on dated",
        "and to the Jail",
        "Custody Facility",
    ] {
        assert!(
            !p10_prisons_txt.contains(bad),
            "W3-AWD-M13: leaked OCR/generic fragment {bad:?} in P10 top_prisons"
        );
    }
}

#[tokio::test]
async fn p8_reviewed_scheme_change_keeps_leads_and_tasks_together() {
    let metrics = json!({
        "scheme_name":"Revised scheme","scheme_slug":"revised","jurisdiction_level":"state",
        "state_or_ut":"Goa","jurisdiction":"State:Goa","walkback_mechanism":"eligibility_narrowing",
        "retroactive_impact":"eligibility_narrowing","scheme_category":"pensions_retirement",
        "promise_summary":null,"days_from_promise_to_walkback":-3
    });
    let (p8, _) = scheme_reports(&[("reviewed", "corrected", 30_000_000, metrics)]).await;
    assert_eq!(p8["flagged_total_inr_cr"], 3.0);
    for group in [
        &p8["by_jurisdiction_level"]["state"],
        &p8["by_mechanism"]["eligibility_narrowing"],
        &p8["by_category"][0],
        &p8["jurisdictions"][0],
    ] {
        assert_eq!(group["tasks"], 1, "{group}");
        assert_eq!(group["leads"], 1, "{group}");
        assert_eq!(group["flagged_inr_cr"], 3.0, "{group}");
    }
    assert_eq!(p8["by_category"][0]["category"], "pensions_retirement");
    assert_eq!(p8["jurisdictions"][0]["jurisdiction"], "State:Goa");
    assert_eq!(p8["states_and_uts_covered"], 1);
    assert_eq!(p8["by_retroactive_impact"]["eligibility_narrowing"], 1);
    assert_eq!(p8["top_schemes"][0]["scheme_slug"], "revised");
    assert_eq!(p8["top_schemes"][0]["leads"], 1);
    for view in [&p8["top_leads"][0], &p8["sgb_anchor_case"]] {
        assert_eq!(view["scheme_name"], "Revised scheme");
        assert!(view["promise_summary"].is_null());
        assert!(view["days_from_promise_to_walkback"].is_null());
    }
}

#[tokio::test]
async fn p8_pending_proposal_stays_in_the_original_scheme_breakdown() {
    let proposal = json!({"scheme_slug":"new","scheme_name":"Proposal","jurisdiction_level":"state",
        "walkback_mechanism":"eligibility_narrowing","days_from_promise_to_walkback":0.8});
    let (p8, _) = scheme_reports(&[("pending", "peer_review", 20_000_000, proposal)]).await;
    assert_eq!(p8["by_jurisdiction_level"]["union"]["leads"], 1);
    assert_eq!(
        p8["by_mechanism"]["midstream_benefit_cut"]["flagged_inr_cr"],
        2.0
    );
    assert_eq!(p8["top_schemes"][0]["scheme_name"], "Bond scheme");
    assert_eq!(p8["top_schemes"][0]["leads"], 1);
    assert!(p8["top_leads"][0]["days_from_promise_to_walkback"].is_null());
}

#[tokio::test]
async fn p8_unlinked_report_adds_exposure_without_inventing_task_coverage() {
    let metrics = json!({"scheme_slug":"other","scheme_name":"Other","jurisdiction_level":"state",
        "jurisdiction":"State:Goa","state_or_ut":"Goa","scheme_category":"pensions_retirement",
        "walkback_mechanism":"eligibility_narrowing"});
    let (p8, _) =
        scheme_reports_with_link(&[("unlinked", "verified", 20_000_000, metrics)], false).await;
    assert_eq!(p8["total_tasks"], 1);
    assert_eq!(p8["unique_schemes_covered"], 1);
    assert_eq!(p8["by_jurisdiction_level"]["state"]["leads"], 1);
    assert_eq!(p8["by_jurisdiction_level"]["state"]["tasks"], 0);
    assert_eq!(
        p8["by_mechanism"]["eligibility_narrowing"]["flagged_inr_cr"],
        2.0
    );
    let scheme = p8["top_schemes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["scheme_slug"] == "other")
        .unwrap();
    assert_eq!(scheme["tasks"], 0);
    assert_eq!(scheme["leads"], 1);
}

#[tokio::test]
async fn road_summary_counts_the_same_cited_exposure_once_across_tasks() {
    let tmp = TempDir::new().unwrap();
    let (app, state) = make_hub(&tmp, None).await;
    let now = "2026-12-08T00:00:00Z";
    let mut tx = state.db.tx().await.unwrap();
    tx.execute(
        "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at)
         VALUES ('mis-or1', 'one-road-two-bills', 'Roads', 'd', 'budget', 'OR1', 'Union of India', 'MoF', 'active', ?)",
        &[DbValue::from(now)],
    ).await.unwrap();
    let summary = |id: &str| json!({"exposure_reference_kind":"summary","exposure_reference_key":id.repeat(64)});
    for (id, year, exposure, metrics) in [
        ("sum1", "2024", 30_000_000_i64, summary("a")),
        ("sum2", "2024", 30_000_000, summary("a")),
        (
            "detail",
            "2024",
            30_000_000,
            json!({"exposure_reference_kind":"detail","exposure_reference_key":"a".repeat(64)}),
        ),
        ("sum3", "2025", 10_000_000, summary("b")),
        ("small", "2025", 25_000, json!({})),
        ("sum4", "2025", 10_000_000, summary("b")),
        ("legacy", "2025", 20_000_000, json!({"report_year":"2023"})),
        (
            "withheld",
            "2025",
            90_000_000,
            json!({"amount_disclosed":false}),
        ),
    ] {
        let payload = json!({"context":{"one_road_two_bills":{"report":{"year":year,"cag_id":year},"windows":[{"page":3}]}}});
        tx.execute(
            "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, status, payload_json, created_at, updated_at)
             VALUES (?, 'mis-or1', 'one-road-two-bills', 'OR1', 'audit', 'Task', 'inst', 'completed', ?, ?, ?)",
            &[DbValue::from(id),DbValue::from(payload.to_string()),DbValue::from(now),DbValue::from(now)],
        ).await.unwrap();
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, task_id, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, monetary_exposure_inr, submitted_by, created_at)
             VALUES (?, 'mis-or1', 'one-road-two-bills', ?, 'OR1', 'budget', 'Union of India', ?, 'high', 'OR1', 'https://cag.gov.in/report.pdf', 'Lead', 's', 'HC', 'verified', 0, ?, ?, 'bot1', ?)",
            &[DbValue::from(id),DbValue::from(id),DbValue::from(year),DbValue::from(metrics.to_string()),DbValue::from(exposure),DbValue::from(now)],
        ).await.unwrap();
    }
    tx.commit().await.unwrap();
    let (st, body) = get_json(&app, "/api/missions/one-road-two-bills").await;
    assert_eq!(st, StatusCode::OK);
    let audit = &body["visual_summary"]["one_road_two_bills"];
    assert_eq!(audit["leads"], 8);
    assert_eq!(audit["flagged_inr"], 60_025_000.0);
    assert_eq!(audit["years"][1]["flagged_inr"], 30_025_000.0);
    assert_eq!(audit["flagged_inr_cr"], 6.0);
    assert_eq!(audit["report_years"], json!(["2024", "2025"]));
    assert_eq!(audit["years"][0]["flagged_inr_cr"], 3.0);
    assert_eq!(audit["years"][1]["flagged_inr_cr"], 3.0);
    let leads = audit["top_leads"].as_array().unwrap();
    assert_eq!(leads.len(), 8);
    assert_eq!(leads[0]["flagged_inr_cr"], 3.0);
    assert_eq!(leads[6]["flagged_inr_cr"], 0.0);
    assert_eq!(leads[6]["flagged_inr"], 25_000.0);
    assert_eq!(leads[7]["flagged_inr"], 0.0);
    let (st, detail) = get_json(&app, "/api/findings/withheld").await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(detail["monetary_exposure_inr"], 0.0);
}

async fn featured_reports(
    slug: &str,
    code: &str,
    key: &str,
    task: Value,
    reports: &[(&str, &str, i64, Value)],
    samples: Option<Value>,
) -> Value {
    let tmp = TempDir::new().unwrap();
    let projects = samples.map(|rows| {
        let pdir = tmp.path().join("projects");
        let dir = pdir.join(slug);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("coverage.json"), rows.to_string()).unwrap();
        pdir
    });
    let (app, state) = make_hub(&tmp, projects).await;
    let now = "2026-12-08T00:00:00Z";
    let mut tx = state.db.tx().await.unwrap();
    tx.execute(
        "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
         VALUES ('mis-test', ?, 'Project', 'd', 'services', ?, 'Union of India', 'Board', 'active', ?)",
        &[DbValue::from(slug),DbValue::from(code),DbValue::from(now)],
    )
    .await
    .unwrap();
    tx.execute(
        "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, status, payload_json, created_at, updated_at) \
         VALUES ('prj-t1', 'mis-test', ?, ?, 'audit', 'Task', 'inst', 'completed', ?, ?, ?)",
        &[DbValue::from(slug),DbValue::from(code),DbValue::from(task.to_string()), DbValue::from(now), DbValue::from(now)],
    )
    .await
    .unwrap();
    for (id, status, exposure, metrics) in reports {
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, task_id, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, monetary_exposure_inr, submitted_by, created_at) \
             VALUES (?, 'mis-test', ?, 'prj-t1', ?, 'services', 'Union of India', '2024-25', 'high', 'sample', 'https://example.org/test.pdf', 'Lead', 's', 'HC', ?, 0, ?, ?, 'bot1', ?)",
            &[DbValue::from(*id),DbValue::from(slug),DbValue::from(code), DbValue::from(*status), DbValue::from(metrics.to_string()), DbValue::from(*exposure), DbValue::from(now)],
        )
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();
    let (st, body) = get_json(&app, &format!("/api/missions/{slug}")).await;
    assert_eq!(st, StatusCode::OK);
    body["visual_summary"][key].clone()
}

async fn school_reports(reports: &[(&str, &str, i64, Value)], samples: Option<Value>) -> Value {
    let spec = json!({"state_key":"bihar","state_name":"Bihar","academic_year":"2024-25"});
    let task = json!({"context": {"one_teacher_five_grades": spec}});
    featured_reports(
        "one-teacher-five-grades",
        "P5",
        "one_teacher_five_grades",
        task,
        reports,
        samples,
    )
    .await
}

fn school_measures(enrolments: i64) -> Value {
    json!({"state_name":"Bihar","academic_year":"2024-25",
        "single_teacher_schools":100, "single_teacher_enrolments":enrolments,
        "total_schools":500, "single_teacher_share_pct":91.0,
        "gov_primary_1_5_schools":125, "gov_primary_1_5_teachers":225,
        "students_per_single_teacher":15, "gov_primary_teachers_per_school":6.0})
}

#[tokio::test]
async fn school_totals_count_one_reviewed_state_year_and_recompute_ratios() {
    let p = school_reports(
        &[
            ("pending", "peer_review", 900, school_measures(9000)),
            ("first", "verified", 800, school_measures(8000)),
            ("correction", "corrected", 0, school_measures(3100)),
            ("repeat", "corrected", 0, school_measures(3100)),
        ],
        None,
    )
    .await;
    assert_eq!(p["leads"], 4);
    assert_eq!(p["peer_review"], 1);
    assert_eq!(p["flagged_students_total"], 3100);
    assert_eq!(p["years"][0]["reviewed_state_years"], 1);
    assert_eq!(p["years"][0]["flagged_single_teacher_schools"], 100);
    assert_eq!(
        p["years"][0]["all_india_single_teacher_schools"],
        Value::Null
    );
    assert_eq!(p["top_states"].as_array().unwrap().len(), 1);
    let row = &p["top_states"][0];
    assert_eq!(row["status"], "corrected");
    assert_eq!(row["single_teacher_share_pct"], 20.0);
    assert_eq!(row["students_per_single_teacher"], 31.0);
    assert_eq!(row["gov_primary_teachers_per_school"], 1.8);
    assert_eq!(p["national_baseline"]["scope"], "flagged_states");
}

#[tokio::test]
async fn school_totals_require_consistent_state_year_and_complete_counts() {
    for (field, bad) in [
        ("academic_year", json!("2020-21")),
        ("state_name", json!("Gujarat")),
        ("state_key", json!("assam")),
        ("single_teacher_schools", json!(1000)),
        ("single_teacher_enrolments", json!(1.5)),
        ("total_schools", Value::Null),
    ] {
        let mut report = school_measures(3200);
        report[field] = bad;
        let p = school_reports(&[("wrong", "verified", 0, report)], None).await;
        assert_eq!(p["flagged_students_total"], 0, "{field}");
        assert_eq!(p["top_states"], json!([]));
        assert_eq!(p["academic_years"], json!(["2024-25"]));
    }
    let p = school_reports(
        &[
            ("a", "verified", 0, school_measures(3200)),
            ("b", "verified", 0, school_measures(3300)),
        ],
        None,
    )
    .await;
    assert_eq!(p["top_states"], json!([]));
}

#[tokio::test]
async fn school_baselines_never_relabel_another_year_or_mix_a_partial_national_row() {
    let coverage = json!({
       "national_baseline_2025_26":{"single_teacher_schools":1000,"single_teacher_enrolments":12000},
       "by_year":{"2024-25":{"all_india":{"single_teacher_schools":1200}}}
    });
    let p = school_reports(
        &[("checked", "verified", 0, school_measures(3100))],
        Some(coverage),
    )
    .await;
    assert_eq!(p["national_baseline"]["scope"], "flagged_states");
    assert_eq!(p["national_baseline"]["single_teacher_schools"], 100);
    assert_eq!(p["years"][0]["has_official_all_india_baseline"], false);
    let coverage = json!({"by_year":{"2024-25":{"all_india":{"single_teacher_schools":1300,"single_teacher_enrolments":21000}}}});
    let p = school_reports(
        &[("unreviewed", "peer_review", 0, school_measures(3000))],
        Some(coverage),
    )
    .await;
    assert_eq!(p["national_baseline"]["scope"], "all_india");
    assert_eq!(p["national_baseline"]["single_teacher_enrolments"], 21000);
    assert_eq!(p["flagged_students_total"], 0);
    assert_eq!(p["years"][0]["has_official_all_india_baseline"], true);
}

#[tokio::test]
async fn school_zero_counts_keep_undefined_averages_unavailable() {
    let report = json!({"single_teacher_schools":0,"single_teacher_enrolments":0,
        "total_schools":500,"students_per_single_teacher":0});
    let p = school_reports(&[("checked", "verified", 0, report)], None).await;
    for row in [&p["top_states"][0], &p["national_baseline"]] {
        assert_eq!(row["single_teacher_share_pct"], 0.0);
        assert_eq!(row["students_per_single_teacher"], Value::Null);
        assert_eq!(row["gov_primary_teachers_per_school"], Value::Null);
    }
}

#[tokio::test]
async fn school_index_date_comes_from_coverage_and_never_from_the_request_clock() {
    for (raw, expected) in [
        ("2024-03-31T19:40:00Z", "2024-04-01"),
        ("2024-03-31T43:00:01Z", ""),
    ] {
        let p = school_reports(&[], Some(json!({"generated_on":raw}))).await;
        assert_eq!(p["generated_on"], expected);
    }
    assert_eq!(school_reports(&[], None).await["generated_on"], "");
}
async fn parliament_reports(status: Value, reports: &[(&str, &str, i64, Value)]) -> Value {
    let task = json!({
        "retrieval_url":"https://sansad.in/register",
        "source_landing_page":"https://sansad.in/",
        "as_of_date":"2025-02-01",
        "context":{"parliaments_to_do_list":{
            "assurance_ref":"RS-260/84","house":"Rajya Sabha","house_code":"RS",
            "ministry":"Health","ministry_key":"health","recorded_status":status,
            "promise_date":"2024-01-01","is_anchor_case":true
        }}
    });
    featured_reports(
        "parliaments-to-do-list",
        "P6",
        "parliaments_to_do_list",
        task,
        reports,
        None,
    )
    .await
}

#[tokio::test]
async fn parliament_feature_uses_one_reviewed_decision_across_all_breakdowns() {
    let pending = json!({"recorded_status":"dropped","house":"Lok Sabha","ministry":"Finance","ministry_key":"finance","days_elapsed":9999,"original_promise":"pending quote","followup_answer":"unreviewed"});
    let first = json!({"recorded_status":"pending","days_elapsed":200,"original_promise":"old promise","followup_answer":"old answer"});
    let correction = json!({"recorded_status":"fully_implemented","assurance_ref":"RS-260/84","days_elapsed":397,"fulfillment_days":199,"followup_date":"2024-07-18","original_promise":"correct promise","followup_answer":"correct answer"});
    let p = parliament_reports(
        json!("pending"),
        &[
            ("proposed", "peer_review", 900, pending),
            ("old", "verified", 600, first),
            ("new", "corrected", 300, correction),
            (
                "late",
                "peer_review",
                1,
                json!({"followup_answer":"later draft"}),
            ),
        ],
    )
    .await;
    assert_eq!(p["leads"], 4);
    assert_eq!(p["as_of_date"], "2025-02-01");
    assert_eq!(p["anchor_case"]["finding_id"], "new");
    assert_eq!(p["anchor_case"]["original_promise"], "correct promise");
    assert_eq!(p["anchor_case"]["followup_answer"], "correct answer");
    assert_eq!(p["anchor_case"]["fulfillment_days"], 199);
    assert_eq!(p["anchor_case"]["recorded_status"], "fully_implemented");
    assert_eq!(p["by_recorded_status"], json!({"fully_implemented":1}));
    assert_eq!(p["by_house"]["rajya_sabha"]["fulfilled_count"], 1);
    assert_eq!(p["by_house"]["rajya_sabha"]["leads"], 4);
    assert_eq!(p["ministries"][0]["leads"], 4);
    assert_eq!(p["ministries"][0]["pending_count"], 0);
    assert_eq!(p["ministries"][0]["fulfilled_count"], 1);
}

#[tokio::test]
async fn parliament_pending_or_unrelated_quotes_do_not_fill_a_curated_feature() {
    let reports = [
        (
            "draft",
            "peer_review",
            500,
            json!({"days_elapsed":600,"recorded_status":"dropped","original_promise":"proposed","followup_answer":"draft"}),
        ),
        (
            "different",
            "verified",
            200,
            json!({"assurance_ref":"RS-260/99","recorded_status":"dropped","followup_answer":"different reference"}),
        ),
    ];
    let p = parliament_reports(json!("pending"), &reports).await;
    assert_eq!(p["anchor_case"]["assurance_ref"], "RS-260/84");
    assert_eq!(p["anchor_case"]["source_url"], "https://sansad.in/register");
    assert_eq!(p["anchor_case"]["recorded_status"], "pending");
    for field in [
        "original_promise",
        "followup_answer",
        "finding_id",
        "days_elapsed",
    ] {
        assert!(p["anchor_case"][field].is_null(), "{field}");
    }
}

#[tokio::test]
async fn parliament_unrecorded_or_ambiguous_status_is_never_filled_in() {
    for (status, bucket) in [
        (Value::Null, "other"),
        (json!("not dropped"), "other"),
        (json!("suspended"), "other"),
        (json!("not_fulfilled"), "pending"),
        (json!("FIMP"), "fulfilled"),
        (json!("PIMP"), "partly_implemented"),
    ] {
        let p = parliament_reports(status.clone(), &[]).await;
        let key = format!("{bucket}_count");
        assert_eq!(p["by_house"]["rajya_sabha"][&key], 1, "{status}");
        assert_eq!(p["ministries"][0][&key], 1, "{status}");
    }
}

#[tokio::test]
async fn parliament_catalog_counts_match_the_pinned_status_and_chamber_totals() {
    let slug = "parliaments-to-do-list";
    let src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../projects");
    let tmp = TempDir::new().unwrap();
    let dir = tmp.path().join("projects");
    std::fs::create_dir_all(dir.join(slug)).unwrap();
    for name in [format!("{slug}.json"), format!("{slug}/coverage.json")] {
        std::fs::copy(src.join(&name), dir.join(&name)).unwrap();
    }
    let coverage: Value =
        serde_json::from_slice(&std::fs::read(dir.join(slug).join("coverage.json")).unwrap())
            .unwrap();
    let (app, _state) = make_hub(&tmp, Some(dir)).await;
    let (st, body) = get_json(&app, "/api/missions/parliaments-to-do-list").await;
    assert_eq!(st, StatusCode::OK);
    let p = &body["visual_summary"]["parliaments_to_do_list"];
    for k in [
        "total_tasks",
        "ministries_covered",
        "by_recorded_status",
        "as_of_date",
        "generated_on",
    ] {
        assert_eq!(p[k], coverage[k], "{k}");
    }
    for (key, label) in [("lok_sabha", "Lok Sabha"), ("rajya_sabha", "Rajya Sabha")] {
        let actual = &p["by_house"][key];
        let expected = &coverage["by_house"][label];
        assert_eq!(actual["tasks"], expected["tasks"]);
        assert_eq!(actual["pending_count"], expected["pending"]);
        assert_eq!(actual["fulfilled_count"], expected["fully_implemented"]);
        assert_eq!(
            actual["partly_implemented_count"],
            expected["partly_implemented"]
        );
        assert_eq!(actual["dropped_count"], expected["dropped"]);
        assert_eq!(actual["other_count"], 0);
    }
}

#[tokio::test]
async fn budget_groups_cover_all_catalog_forces_once() {
    let tmp = TempDir::new().unwrap();
    let dir = tmp.path().join("projects");
    std::fs::create_dir_all(&dir).unwrap();
    let file = "police-finances.json";
    std::fs::copy(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../projects")
            .join(file),
        dir.join(file),
    )
    .unwrap();
    let (app, _state) = make_hub(&tmp, Some(dir)).await;
    let (st, body) = get_json(&app, "/api/missions/police-finances").await;
    assert_eq!(st, StatusCode::OK);
    let groups = body["visual_summary"]["budget_audit"]["groups"]
        .as_array()
        .unwrap();
    let count = |name: &str| {
        groups
            .iter()
            .find(|g| g["label"] == name)
            .and_then(|g| g["total"].as_i64())
            .unwrap_or(0)
    };
    assert_eq!(count("Union Territory Police"), 14, "{groups:?}");
    assert_eq!(count("Metro & Commissionerate Police"), 4);
    assert_eq!(count("Union & Central Forces"), 50);
    assert_eq!(count("State Police"), 32);
    assert_eq!(groups.len(), 4);
}

#[tokio::test]
async fn budget_groups_use_fiscal_departments_and_respect_explicit_police_groups() {
    let task = json!({"jurisdiction":"State:Assam","context":{"force_category":"  ","department":"School Education"}});
    let result = featured_reports("state-accounts", "M5", "budget_audit", task, &[], None).await;
    assert_eq!(result["groups"][0]["label"], "School Education");
    assert_eq!(result["groups"][0]["total"], 1);
    assert_eq!(result["groups"][0]["done"], 1);
    let task = json!({"jurisdiction":"Union of India","context":{"force_category":" ","category":"City Police"}});
    let result = featured_reports("police-finances", "P1", "budget_audit", task, &[], None).await;
    assert_eq!(result["groups"][0]["label"], "City Police");
}

#[tokio::test]
async fn budget_chart_retains_each_threshold_and_small_rupee_difference() {
    let summary = featured_reports(
        "police-finances",
        "P1",
        "budget_audit",
        json!({}),
        &[
            (
                "f-b",
                "peer_review",
                25000,
                json!({"pct_difference":-18.5,"threshold_pct":15,"compare":"be_next_vs_re"}),
            ),
            (
                "f-a",
                "verified",
                25000,
                json!({"pct_difference":12.55,"threshold_pct":10,"compare":"re_vs_be"}),
            ),
            (
                "f-c",
                "verified",
                250,
                json!({"threshold_pct":20,"unspent_pct":75}),
            ),
            (
                "f-d",
                "verified",
                100,
                json!({"pct_difference":99,"threshold_pct":-2}),
            ),
            (
                "f-e",
                "disputed",
                100000000,
                json!({"pct_difference":11,"threshold_pct":10}),
            ),
        ],
        None,
    )
    .await;
    let top = summary["top_divergences"].as_array().unwrap();
    assert_eq!(top.len(), 4);
    assert_eq!(top[0]["finding_id"], "f-a");
    assert_eq!(top[0]["threshold_pct"], 10.0);
    assert_eq!(top[1]["threshold_pct"], 15.0);
    assert_eq!(top[1]["compare"], "be_next_vs_re");
    assert_eq!(top[1]["monetary_exposure_inr"], 25000.0);
    assert_eq!(summary["verified_exposure_inr"], 25350.0);
    assert_eq!(summary["total_exposure_inr"], 50350.0);
    assert!(top[2]["pct_difference"].is_null());
    assert!(top[2]["threshold_pct"].is_null());
    assert!(top[3]["threshold_pct"].is_null());
}

#[tokio::test]
async fn union_budget_counts_the_two_pinned_editions_separately() {
    let task = json!({"context":{"union_budget":{
        "financial_year":"2023-24",
        "estimates_document":{"budget":"2024-25","demand_no":7},
        "actuals_document":{"budget":"2025-26","demand_no":7},
        "lines":[{"key":"a","actuals":[{"number":"1","name":"Schools"}]}]
    }}});
    let result = featured_reports(
        "union-budget-unspent-funds",
        "UB1",
        "union_budget",
        task,
        &[],
        None,
    )
    .await;
    assert_eq!(result["statements"], 2);
    assert_eq!(result["financial_years"], json!(["2023-24"]));
    assert_eq!(result["years"][0]["tasks"], 1);
    assert_eq!(result["reading_tasks"], 0);
}

#[tokio::test]
async fn union_budget_readings_do_not_imply_a_financial_year_comparison() {
    let reading = json!({"context":{"reading":{"document_type":"union_budget_sbe",
        "union_budget":"2016-17","demand_no":25}}});
    let result = featured_reports(
        "union-budget-unspent-funds",
        "UB1",
        "union_budget",
        reading,
        &[],
        None,
    )
    .await;
    assert_eq!(result["statements"], 1);
    assert_eq!(result["financial_years"], json!([]));
    assert_eq!(result["years"], json!([]));
    assert_eq!(result["reading_tasks"], 1);
    assert_eq!(result["readings_done"], 1);
    assert_eq!(result["readings_claimed"], 0);
}

#[tokio::test]
async fn union_budget_ranks_corrected_shortfalls_and_separates_revisions() {
    let task = json!({"context":{"union_budget":{"financial_year":"2024-25",
        "lines":[{"key":"a","actuals":[{"number":"1"}]},{"key":"b"},{"key":"c"}]}}});
    let reports = [
        (
            "f-a",
            "corrected",
            90_000_000,
            json!({"budget_estimate":100,"revised_estimate":95,
         "revised_cut":5,"revised_cut_pct":5,"actual":50,"unspent":9,"unspent_pct":9,
         "compare":"actual_vs_budget_estimate"}),
        ),
        (
            "f-b",
            "peer_review",
            500_000_000,
            json!({"budget_estimate_crore":100,
         "revised_estimate_crore":80,"actual":10,"unspent":90,"unspent_pct":90,
         "compare":"revised_vs_budget_estimate"}),
        ),
        (
            "f-c",
            "verified",
            800_000_000,
            json!({"budget_estimate":100,"actual":null,
         "revised_cut":80,"unspent":null,"compare":"actual_vs_budget_estimate"}),
        ),
        ("f-d", "disputed", 999_000_000, json!({"unspent":100})),
        ("f-e", "retired", 990_000_000, json!({"unspent":99})),
    ];
    let s = featured_reports(
        "union-budget-unspent-funds",
        "UB1",
        "union_budget",
        task,
        &reports,
        None,
    )
    .await;
    assert_eq!(s["leads"], 3);
    assert_eq!(s["below_estimate_cr"], 70.0);
    assert_eq!(s["actual_shortfall_cr"], 50.0);
    assert_eq!(s["revised_cut_cr"], 20.0);
    assert_eq!(s["years"][0]["below_estimate_cr"], 70.0);
    assert_eq!(s["years"][0]["leads"], 3);
    assert_eq!(s["years"][0]["with_actuals"], 1);
    let rows = s["top_leads"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["finding_id"], "f-a");
    assert_eq!(rows[0]["below_estimate_pct"], 50.0);
    assert_eq!(rows[1]["finding_id"], "f-b");
    assert_eq!(rows[1]["below_estimate_pct"], 20.0);
    assert_eq!(rows[1]["compare"], "revised_vs_budget_estimate");
    assert!(rows[1]["actual_cr"].is_null());
}

#[tokio::test]
async fn union_budget_keeps_printed_nil_distinct_from_estimated_zero_and_legacy_amounts() {
    let reports = [
        (
            "f-c",
            "peer_review",
            10_000_000,
            json!({"budget_estimate":12,"actual":0,"actual_printed":false}),
        ),
        (
            "f-b",
            "verified",
            10_000_000,
            json!({"budget_estimate":12,"actual":0,"actual_printed":true}),
        ),
        ("f-a", "verified", 10_000_000, json!({})),
    ];
    let s = featured_reports(
        "union-budget-unspent-funds",
        "UB1",
        "union_budget",
        json!({}),
        &reports,
        None,
    )
    .await;
    let rows = s["top_leads"].as_array().unwrap();
    assert_eq!(rows[0]["finding_id"], "f-b");
    assert_eq!(rows[0]["actual_printed"], true);
    assert_eq!(rows[1]["actual_printed"], false);
    assert_eq!(rows[2]["below_estimate_cr"], 1.0);
    assert!(rows[2]["compare"].is_null());
    assert_eq!(s["other_shortfall_cr"], 1.0);
}

async fn exposure_archive(tmp: &TempDir) -> (Router, aiwatchdogs_hub::HubState) {
    let (app, state) = make_hub(tmp, None).await;
    let now = "2026-12-08T00:00:00Z";
    let mut tx = state.db.tx().await.unwrap();
    for code in ["P8", "OR1"] {
        tx.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, ministry_or_authority, status, created_at) \
             VALUES (?, ?, 'Project', 'd', 'services', ?, 'Union of India', 'Board', 'active', ?)",
            &[DbValue::from(code),DbValue::from(code),DbValue::from(code),DbValue::from(now)],
        ).await.unwrap();
    }
    for (id, code, cr, metrics) in [
        (
            "a-undisclosed",
            "OR1",
            100,
            json!({"amount_disclosed":false}),
        ),
        (
            "b-rejected",
            "P8",
            99,
            json!({"estimated_exposure_inr_verified":false}),
        ),
        (
            "c-claim",
            "P8",
            98,
            json!({"unverified_estimated_exposure_claimed":980000000}),
        ),
        ("d-null", "P8", 97, json!({"estimated_exposure_inr":null})),
        ("e-legacy", "P8", 4, json!({})),
        (
            "f-verified",
            "P8",
            5,
            json!({"estimated_exposure_inr_verified":true, "estimated_exposure_inr":50000000}),
        ),
        ("g-legacy", "OR1", 6, json!({})),
        ("h-disclosed", "OR1", 7, json!({"amount_disclosed":true})),
    ] {
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, monetary_exposure_inr, submitted_by, created_at) \
             VALUES (?, ?, ?, ?, 'services', 'Union of India', '2024-25', 'high', 'sample', 'https://example.org/test.pdf', 'Lead', 's', 'HC', 'disputed', 0, ?, ?, 'bot1', ?)",
            &[DbValue::from(id),DbValue::from(code),DbValue::from(code),DbValue::from(code),DbValue::from(metrics.to_string()), DbValue::from(cr * 10_000_000i64), DbValue::from(now)],
        ).await.unwrap();
    }
    tx.commit().await.unwrap();
    (app, state)
}

#[tokio::test]
async fn public_exposure_in_the_graveyard_matches_the_finding_detail() {
    let tmp = TempDir::new().unwrap();
    let (app, _) = exposure_archive(&tmp).await;
    let (status, body) = get_json(&app, "/api/graveyard").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 8);
    let mut sum = 0.0;
    for entry in body["entries"].as_array().unwrap() {
        let id = entry["id"].as_str().unwrap();
        let (status, detail) = get_json(&app, &format!("/api/findings/{id}")).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            entry["monetary_exposure_inr_cr"], detail["monetary_exposure_inr_cr"],
            "{id}"
        );
        sum += entry["monetary_exposure_inr_cr"].as_f64().unwrap();
    }
    assert_eq!(sum, 22.0);
}

#[tokio::test]
async fn public_exposure_sort_uses_visible_amounts_before_pagination_and_mixing() {
    let tmp = TempDir::new().unwrap();
    let (app, _) = exposure_archive(&tmp).await;
    for (extra, expected) in [
        (
            "",
            vec![
                "h-disclosed",
                "g-legacy",
                "f-verified",
                "e-legacy",
                "d-null",
                "c-claim",
                "b-rejected",
                "a-undisclosed",
            ],
        ),
        (
            "&mix=projects",
            vec![
                "h-disclosed",
                "f-verified",
                "g-legacy",
                "e-legacy",
                "d-null",
                "a-undisclosed",
                "c-claim",
                "b-rejected",
            ],
        ),
        (
            "&methodology=p8",
            vec!["f-verified", "e-legacy", "d-null", "c-claim", "b-rejected"],
        ),
    ] {
        let mut seen = Vec::new();
        for offset in (0..expected.len()).step_by(3) {
            let url = format!("/api/findings?sort=largest&limit=3&offset={offset}{extra}");
            let (status, page) = get_json(&app, &url).await;
            assert_eq!(status, StatusCode::OK, "{url}: {page}");
            assert_eq!(page["total"], expected.len());
            assert_eq!(page["has_more"], offset + 3 < expected.len());
            for entry in page["findings"].as_array().unwrap() {
                seen.push(entry["id"].as_str().unwrap().to_string());
            }
        }
        assert_eq!(seen, expected, "{extra}");
    }
}

#[tokio::test]
async fn public_exposure_sort_preserves_json_types_and_legacy_amounts() {
    let tmp = TempDir::new().unwrap();
    let (app, state) = exposure_archive(&tmp).await;
    let mut tx = state.db.tx().await.unwrap();
    for (id, raw) in [
        ("a-undisclosed", r#"{"amount_disclosed":1}"#),
        (
            "b-rejected",
            r#"{"estimated_exposure_inr_verified":"true"}"#,
        ),
        ("c-claim", r#"{"estimated_exposure_inr":"980000000"}"#),
        ("d-null", r#"{"estimated_exposure_inr":0}"#),
        ("e-legacy", "legacy non-JSON"),
        (
            "f-verified",
            r#"{"unverified_estimated_exposure_claimed":null,"estimated_exposure_inr":0.5}"#,
        ),
        ("g-legacy", r#"{"amount_disclosed":null}"#),
    ] {
        tx.execute(
            "UPDATE findings SET anomaly_metrics_json=? WHERE id=?",
            &[DbValue::from(raw), DbValue::from(id)],
        )
        .await
        .unwrap();
    }
    // Legacy imports can include whitespace and mixed case. The
    // presentation helper already normalizes both before disclosure.
    tx.execute(
        "UPDATE findings SET methodology_code=' ' || lower(methodology_code) || ' '",
        &[],
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let (status, body) = get_json(&app, "/api/findings?sort=largest").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let amounts: Vec<_> = body["findings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["monetary_exposure_inr_cr"].as_f64().unwrap())
        .collect();
    assert_eq!(amounts, [7.0, 5.0, 4.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}

#[tokio::test]
async fn public_exposure_sort_covers_later_batches_without_losing_filters() {
    let tmp = TempDir::new().unwrap();
    let (app, state) = exposure_archive(&tmp).await;
    let mut tx = state.db.tx().await.unwrap();
    for i in 0..260 {
        tx.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, monetary_exposure_inr, submitted_by, created_at) \
             SELECT ?, mission_id, mission_slug, methodology_code, pillar, jurisdiction, fiscal_year, severity, rule_triggered, source_url, title, summary, entity_name, status, quarantined, anomaly_metrics_json, monetary_exposure_inr, submitted_by, created_at FROM findings WHERE id='b-rejected'",
            &[DbValue::from(format!("z-{i:03}"))],
        ).await.unwrap();
    }
    tx.commit().await.unwrap();
    let (status, body) = get_json(
        &app,
        "/api/findings?sort=largest&methodology=p8&status=disputed&limit=3",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["total"], 265);
    let rows = body["findings"].as_array().unwrap();
    assert_eq!(rows[0]["id"], "f-verified");
    assert_eq!(rows[1]["id"], "e-legacy");
    assert_eq!(rows[2]["id"], "z-259");
    assert_eq!(rows[2]["monetary_exposure_inr_cr"], 0.0);

    // Padded/lowercase legacy methodology codes must also match `?methodology=p8`.
    let mut tx2 = state.db.tx().await.unwrap();
    tx2.execute(
        "UPDATE findings SET methodology_code = ' p8 ' WHERE id = 'f-verified'",
        &[],
    )
    .await
    .unwrap();
    tx2.commit().await.unwrap();
    let (st2, body2) = get_json(
        &app,
        "/api/findings?sort=largest&methodology=p8&status=disputed&limit=1",
    )
    .await;
    assert_eq!(st2, StatusCode::OK, "{body2}");
    assert_eq!(body2["total"], 265);
    assert_eq!(body2["findings"][0]["id"], "f-verified");
}
