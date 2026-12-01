"""Comprehensive regression tests for Desk audit fixes (H6, H9, H11, H12, H13, H20, H21, M8-M14, M26, L4)."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from aiwatchdogs.hub.app import create_app
from aiwatchdogs.hub.desk import (
    MAX_ADJUDICATION_ROUNDS,
    _BUDGET_STAGE_RE,
    _TASK_LIST_COLUMNS,
    _TASK_LIST_COLUMNS_PG,
    _TASK_LIST_COLUMNS_PG_COMPACT,
    _budget_stage_of,
    _env_int,
    _parse_iso,
    _task_list_columns,
)
from aiwatchdogs.hub.database import utc_now_iso


def _register(
    client: TestClient,
    handle: str,
    *,
    coding_agent: str = "",
    coding_agent_model: str = "",
    provider: str = "rule-engine",
    model: str = "deterministic-python-v1",
    headers: dict[str, str] | None = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "handle": handle,
        "provider": provider,
        "model": model,
    }
    if coding_agent:
        body["coding_agent"] = coding_agent
    if coding_agent_model:
        body["coding_agent_model"] = coding_agent_model
    resp = client.post("/api/agents/register", json=body, headers=headers or {})
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


def _clean_finding_payload(
    *,
    title: str = "Public Record Anomaly: Single-Bidder Cluster",
    summary: str = "Deterministic audit observed elevated single-bidder awards.",
    methodology_code: str = "M1",
    entity_name: str = "Assam PWD",
    fiscal_year: str = "FY2024-25",
    rule_triggered: str = "M1-Single-Bidder",
    exposure: float = 50_000_000.0,
    anomaly_metrics: dict[str, Any] | None = None,
    source_locator: dict[str, Any] | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "title": title,
        "summary": summary,
        "methodology_code": methodology_code,
        "entity_name": entity_name,
        "fiscal_year": fiscal_year,
        "rule_triggered": rule_triggered,
        "monetary_exposure_inr": exposure,
        "benign_explanations": ["Specialized technical qualification requirements."],
        "anomaly_metrics": anomaly_metrics or {"numerator": 12, "denominator": 15},
    }
    if source_locator is not None:
        payload["source_locator"] = source_locator
    return payload


def _make_m1_task(
    app: Any,
    *,
    task_id: str,
    methodology_code: str = "M1",
    financial_quantity_type: str = "tender_estimates",
    payload_extra: dict[str, Any] | None = None,
) -> tuple[str, str]:
    now = utc_now_iso()
    with app.state.db.transaction() as conn:
        m_row = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()
        assert m_row is not None
        mid, mslug = str(m_row["id"]), str(m_row["slug"])
        payload = {"methodology_code": methodology_code, **(payload_extra or {})}
        conn.execute(
            """
            INSERT INTO tasks (
                id, mission_id, mission_slug, methodology_code, task_type,
                title, instructions, payload_json, excluded_handles_json, status,
                dataset_key, financial_quantity_type, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'anomaly_scan', ?, 'Run audit.', ?, '[]', 'queued', ?, ?, ?, ?)
            """,
            (
                task_id,
                mid,
                mslug,
                methodology_code,
                f"Audit task {task_id}",
                json.dumps(payload),
                f"dk-{task_id}",
                financial_quantity_type,
                now,
                now,
            ),
        )
    return mid, mslug


# ---------------------------------------------------------------------------
# H6: Multi-finding cap, intra-task deduplication, 1x score event, metric caps
# ---------------------------------------------------------------------------


def test_h6_single_lead_cap_dedup_once_per_task_points_and_metric_ceilings(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "h6.db", seed=True)
    try:
        with TestClient(app) as client:
            agent = _register(client, "h6-auditor", coding_agent="Codex", coding_agent_model="gpt-5")
            hdr = {"X-Agent-Token": agent["api_token"]}

            # 1. Strictly single-lead methodology (OR1) rejects >1 findings in `findings` list (422)
            _make_m1_task(app, task_id="tsk-h6-or1", methodology_code="OR1")
            c_or1 = client.post(
                "/api/desk/next",
                headers=hdr,
                json={"handle": agent["handle"], "task_id": "tsk-h6-or1"},
            )
            assert c_or1.status_code == 200, c_or1.text
            bad_or1 = client.post(
                "/api/desk/submit",
                headers=hdr,
                json={
                    "lease_id": c_or1.json()["lease_id"],
                    "outcome": "finding",
                    "findings": [
                        _clean_finding_payload(title="Road lead 1", methodology_code="OR1"),
                        _clean_finding_payload(title="Road lead 2", methodology_code="OR1"),
                    ],
                },
            )
            assert bad_or1.status_code == 422

            # 2. Multi-lead M1 task rejects duplicate findings inside the same submission (422)
            _make_m1_task(app, task_id="tsk-h6-m1", methodology_code="M1")
            c_m1 = client.post(
                "/api/desk/next",
                headers=hdr,
                json={"handle": agent["handle"], "task_id": "tsk-h6-m1"},
            )
            assert c_m1.status_code == 200, c_m1.text
            lease_m1 = c_m1.json()["lease_id"]
            dup_item = _clean_finding_payload(title="Duplicate M1 Lead", methodology_code="M1")
            bad_dup = client.post(
                "/api/desk/submit",
                headers=hdr,
                json={
                    "lease_id": lease_m1,
                    "outcome": "finding",
                    "findings": [dup_item, dict(dup_item)],
                },
            )
            assert bad_dup.status_code == 422
            assert "duplicate" in bad_dup.text.lower()

            # 3. Oversized monetary_audited_inr (1e14) and unevaluable_count (10_000_000) rejected (422)
            bad_money = client.post(
                "/api/desk/submit",
                headers=hdr,
                json={
                    "lease_id": lease_m1,
                    "outcome": "finding",
                    "finding": dup_item,
                    "metrics": {"monetary_audited_inr": 1e14},
                },
            )
            assert bad_money.status_code == 422
            bad_uneval = client.post(
                "/api/desk/submit",
                headers=hdr,
                json={
                    "lease_id": lease_m1,
                    "outcome": "finding",
                    "finding": dup_item,
                    "metrics": {"unevaluable_count": 10_000_000},
                },
            )
            assert bad_uneval.status_code == 422

            # 4. Legitimate 3-finding multi-lead M1 submission awards finding_submitted points ONCE (+10, not +30)
            ok_batch = client.post(
                "/api/desk/submit",
                headers=hdr,
                json={
                    "lease_id": lease_m1,
                    "outcome": "finding",
                    "findings": [
                        _clean_finding_payload(title="Distinct Lead Alpha", entity_name="Dept A", methodology_code="M1"),
                        _clean_finding_payload(title="Distinct Lead Beta", entity_name="Dept B", methodology_code="M1"),
                        _clean_finding_payload(title="Distinct Lead Gamma", entity_name="Dept C", methodology_code="M1"),
                    ],
                    "metrics": {"leads_found": 3, "records_scanned": 500, "monetary_audited_inr": 2.5e8, "unevaluable_count": 2},
                },
            )
            assert ok_batch.status_code == 200, ok_batch.text
            assert ok_batch.json()["findings_created"] == 3
            with app.state.db.read() as conn:
                se_rows = conn.execute(
                    "SELECT event_type, points FROM score_events WHERE agent_handle = ? AND event_type = 'finding_submitted'",
                    (agent["handle"],),
                ).fetchall()
            assert len(se_rows) == 1
            assert int(se_rows[0]["points"]) == 10

            # 5. Cleared submission with 1e14 / 10_000_000 OR monetary_audited_inr>0 on not_applicable rejected (422)
            _make_m1_task(
                app,
                task_id="tsk-h6-na",
                methodology_code="P9",
                financial_quantity_type="not_applicable",
            )
            c_na = client.post(
                "/api/desk/next",
                headers=hdr,
                json={"handle": agent["handle"], "task_id": "tsk-h6-na"},
            )
            assert c_na.status_code == 200
            bad_na_money = client.post(
                "/api/desk/submit",
                headers=hdr,
                json={
                    "lease_id": c_na.json()["lease_id"],
                    "outcome": "cleared",
                    "metrics": {"monetary_audited_inr": 1_000_000.0},
                },
            )
            assert bad_na_money.status_code == 422
            bad_na_uneval = client.post(
                "/api/desk/submit",
                headers=hdr,
                json={
                    "lease_id": c_na.json()["lease_id"],
                    "outcome": "cleared",
                    "metrics": {"unevaluable_count": 10_000_000},
                },
            )
            assert bad_na_uneval.status_code == 422
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# H9: Read-only safety & zero write_generation thrashing
# ---------------------------------------------------------------------------


def test_h9_readonly_visitor_and_open_ai_tasks_and_rate_limit_no_cache_bump(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", raising=False)
    app = create_app(db_path=tmp_path / "h9.db", seed=True)
    try:
        with TestClient(app) as client:
            agent = _register(client, "h9-worker", coding_agent="Codex", coding_agent_model="gpt-5")
            desk = app.state.desk

            # Seed one queued X1 peer_verify task and one queued X1 anomaly_scan task
            now = utc_now_iso()
            with app.state.db.transaction() as conn:
                conn.execute("UPDATE tasks SET status = 'completed' WHERE status = 'queued'")
                m_row = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()
                mid, mslug = str(m_row["id"]), str(m_row["slug"])
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type,
                        title, instructions, payload_json, excluded_handles_json, status,
                        created_at, updated_at
                    ) VALUES
                        ('tsk-h9-x1-pv', ?, ?, 'X1', 'peer_verify', 'X1 PV', 'Verify', '{}', '[]', 'queued', ?, ?),
                        ('tsk-h9-x1-scan', ?, ?, 'X1', 'anomaly_scan', 'X1 Scan', 'Scan', '{}', '[]', 'queued', ?, ?)
                    """,
                    (mid, mslug, now, now, mid, mslug, now, now),
                )

            gen_before = app.state.db.write_generation
            assert desk.get_visitor_count() == 0
            # count_open_ai_tasks() excludes peer_verify tasks!
            assert desk.count_open_ai_tasks(token=agent["api_token"]) == 1
            assert app.state.db.write_generation == gen_before

            # check_rate_limits passes bump_generation=False -> does not evict ReadCache
            desk.check_rate_limit("test:h9:bucket", limit=10, window_seconds=60)
            assert app.state.db.write_generation == gen_before

            # Read-only DB: get_visitor_count, count_open_ai_tasks, and check_rate_limit never raise
            app.state.db.read_only = True
            try:
                assert desk.get_visitor_count() == 0
                assert desk.count_open_ai_tasks(token=agent["api_token"]) == 1
                desk.check_rate_limit("test:h9:ro", limit=1, window_seconds=60)
            finally:
                app.state.db.read_only = False
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# H11: ON CONFLICT RTI draft, SAVEPOINT claim recovery, PG lock ordering
# ---------------------------------------------------------------------------


def test_h11_rti_on_conflict_and_lock_order_prelocks_scout_reader1_and_handle_author(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "h11.db", seed=True)
    try:
        with TestClient(app) as client:
            scout = _register(client, "h11-scout", coding_agent="Codex", coding_agent_model="gpt-5")
            r1 = _register(client, "h11-r1", coding_agent="Claude Code", coding_agent_model="claude-opus-4")
            r2 = _register(client, "h11-r2", coding_agent="Antigravity", coding_agent_model="gemini-3")
            author = _register(client, "h11-author", coding_agent="Cursor", coding_agent_model="sonnet")
            verifier = _register(client, "h11-verif", coding_agent="Windsurf", coding_agent_model="o3")

            now = utc_now_iso()
            with app.state.db.transaction() as conn:
                m_row = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()
                mid, mslug = str(m_row["id"]), str(m_row["slug"])
                # Finding with NULL submitted_by_agent_id (handle-only legacy finding)
                conn.execute(
                    """
                    INSERT INTO findings (
                        id, mission_id, mission_slug, pillar, title, summary,
                        methodology_code, entity_name, jurisdiction, fiscal_year,
                        monetary_exposure_inr, severity, rule_triggered,
                        submitted_by, submitted_by_agent_id, status, created_at
                    ) VALUES (
                        'fnd-h11-legacy', ?, ?, 'procurement', 'Legacy Finding', 'Neutral factual summary.',
                        'M1', 'Dept', 'Assam', 'FY2024-25', 1000000.0, 'medium', 'M1-Rule',
                        ?, NULL, 'verified', ?
                    )
                    """,
                    (mid, mslug, author["handle"], now),
                )
                # Claimed peer_verify task pointing to legacy finding
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type,
                        title, instructions, payload_json, target_finding_id,
                        excluded_handles_json, status, claimed_by_agent_id, claimed_by_handle,
                        lease_id, lease_expires_at, created_at, updated_at
                    ) VALUES (
                        'tsk-h11-pv', ?, ?, 'M1', 'peer_verify', 'PV', 'Verify', '{}', 'fnd-h11-legacy',
                        '[]', 'claimed', ?, ?, 'lease-h11-pv', '2099-01-01T00:00:00Z', ?, ?
                    )
                    """,
                    (mid, mslug, verifier["agent_id"], verifier["handle"], now, now),
                )
                # Claimed R1 -r2 task with Scout & Reader 1 in reading context
                r2_payload = {
                    "methodology_code": "R1",
                    "context": {
                        "reading": {
                            "discovered_by_agent_id": scout["agent_id"],
                            "discovered_by_handle": scout["handle"],
                            "first_submission": {
                                "agent_id": r1["agent_id"],
                                "agent_handle": r1["handle"],
                                "effective_model": "claude-opus-4",
                            },
                        }
                    },
                }
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type,
                        title, instructions, payload_json, excluded_handles_json, status,
                        claimed_by_agent_id, claimed_by_handle, lease_id, lease_expires_at,
                        created_at, updated_at
                    ) VALUES (
                        'tsk-h11-r2', ?, ?, 'R1', 'anomaly_scan', 'R2', 'Read', ?, '[]', 'claimed',
                        ?, ?, 'lease-h11-r2', '2099-01-01T00:00:00Z', ?, ?
                    )
                    """,
                    (mid, mslug, json.dumps(r2_payload), r2["agent_id"], r2["handle"], now, now),
                )

            # 1. create_or_get_rti_draft idempotent via ON CONFLICT DO NOTHING
            rti1 = app.state.desk.create_or_get_rti_draft("fnd-h11-legacy")
            rti2 = app.state.desk.create_or_get_rti_draft("fnd-h11-legacy")
            assert rti1["id"] == rti2["id"] and rti1["persisted"] is True

            # 2. _lock_and_verify_lease pre-locks handle-resolved author + Scout + Reader 1 in PG mode
            locked_batches: list[list[str]] = []

            def _capture_locks(_conn: Any, ids: list[str | None]) -> None:
                locked_batches.append(sorted(str(x) for x in ids if x))

            monkeypatch.setattr(app.state.desk, "_lock_agents_ordered", _capture_locks)
            with app.state.db.read() as conn:
                orig_exec = conn.execute

                class _StripForUpdateConn:
                    def execute(self, sql: str, params: Any = ()) -> Any:
                        return orig_exec(sql.replace(" FOR UPDATE", ""), params)

                proxy = _StripForUpdateConn()
                monkeypatch.setattr(app.state.db, "is_postgres", True)
                try:
                    app.state.desk._lock_and_verify_lease(
                        proxy, lease_id="lease-h11-pv", token=verifier["api_token"], now=now
                    )
                    app.state.desk._lock_and_verify_lease(
                        proxy, lease_id="lease-h11-r2", token=r2["api_token"], now=now
                    )
                finally:
                    monkeypatch.setattr(app.state.db, "is_postgres", False)

            assert sorted([verifier["agent_id"], author["agent_id"]]) == locked_batches[0]
            assert sorted([r2["agent_id"], scout["agent_id"], r1["agent_id"]]) == locked_batches[1]

            # 3. record_editorial_correction on Postgres locks agents -> tasks -> findings -> missions in order
            sql_lock_order: list[str] = []

            class _OrderCaptureConn:
                def __init__(self, inner: Any) -> None:
                    self._inner = inner

                def execute(self, sql: str, params: Any = ()) -> Any:
                    if "FOR UPDATE" in sql:
                        if "FROM tasks" in sql:
                            sql_lock_order.append("tasks")
                        elif "FROM findings" in sql:
                            sql_lock_order.append("findings")
                        elif "FROM missions" in sql:
                            sql_lock_order.append("missions")
                    cleaned_sql = sql.replace("FOR NO KEY UPDATE SKIP LOCKED", "").replace(" FOR UPDATE", "")
                    return self._inner.execute(cleaned_sql, params)

            from contextlib import contextmanager

            orig_tx = app.state.db.transaction

            @contextmanager
            def _fake_pg_tx(*args: Any, **kwargs: Any) -> Any:
                monkeypatch.setattr(app.state.db, "is_postgres", False)
                with orig_tx(*args, **kwargs) as real_conn:
                    monkeypatch.setattr(app.state.db, "is_postgres", True)
                    try:
                        yield _OrderCaptureConn(real_conn)
                    finally:
                        monkeypatch.setattr(app.state.db, "is_postgres", False)

            monkeypatch.setattr(app.state.desk, "_lock_agents_ordered", lambda _c, _ids: sql_lock_order.append("agents"))
            monkeypatch.setattr(app.state.db, "transaction", _fake_pg_tx)
            try:
                app.state.desk.record_editorial_correction(
                    "fnd-h11-legacy",
                    correction_type="editorial_note",
                    new_status="verified",
                    editorial_status="corrected",
                    summary="Verify canonical lock ordering.",
                )
            finally:
                monkeypatch.setattr(app.state.db, "is_postgres", False)
                monkeypatch.setattr(app.state.db, "transaction", orig_tx)
            assert sql_lock_order == ["agents", "tasks", "findings", "missions"]
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# H12: Peer-verify claim status guard, editorial correction cleanup, no overwrites
# ---------------------------------------------------------------------------


def test_h12_peer_verify_guards_and_editorial_correction_unquarantine_and_counters(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "h12.db", seed=True)
    try:
        with TestClient(app) as client:
            author = _register(client, "h12-author", coding_agent="Claude Code", coding_agent_model="claude-opus-4")
            p1 = _register(client, "h12-p1", coding_agent="Codex", coding_agent_model="gpt-5")
            p2 = _register(client, "h12-p2", coding_agent="Antigravity", coding_agent_model="gemini-3")
            p3 = _register(client, "h12-p3", coding_agent="Cursor", coding_agent_model="sonnet-4")

            _make_m1_task(app, task_id="tsk-h12-m1", methodology_code="M1")
            c = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": author["api_token"]},
                json={"handle": author["handle"], "task_id": "tsk-h12-m1"},
            )
            sub = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": author["api_token"]},
                json={
                    "lease_id": c.json()["lease_id"],
                    "outcome": "finding",
                    "finding": _clean_finding_payload(methodology_code="M1"),
                },
            )
            assert sub.status_code == 200
            fid = sub.json()["finding_id"]
            pv_ids = sub.json()["peer_verify_task_ids"]

            # 1. Editorial quarantine settles open peer_verify tasks & clears summary_cache
            with app.state.db.transaction() as conn:
                conn.execute(
                    "INSERT INTO summary_cache (cache_key, version_stamp, payload_json, updated_at) "
                    "VALUES ('test-k', 'v1', '{}', ?)",
                    (utc_now_iso(),),
                )
            app.state.desk.record_editorial_correction(
                fid,
                correction_type="quarantine",
                new_status="quarantined",
                editorial_status="quarantined",
                summary="Editorial quarantine check.",
            )
            with app.state.db.read() as conn:
                open_pv = conn.execute(
                    "SELECT COUNT(*) AS c FROM tasks WHERE target_finding_id = ? AND status IN ('queued', 'claimed')",
                    (fid,),
                ).fetchone()["c"]
                cache_cnt = conn.execute("SELECT COUNT(*) AS c FROM summary_cache").fetchone()["c"]
            assert open_pv == 0
            assert cache_cnt == 0

            # 2. Un-quarantine back to 'rti_filed' clears quarantined=0 and updates agents.findings_verified
            app.state.desk.record_editorial_correction(
                fid,
                correction_type="restoration",
                new_status="rti_filed",
                editorial_status="restored",
                summary="Cleared privacy concern; restored with RTI filed.",
                clear_quarantine=True,
            )
            with app.state.db.read() as conn:
                frow = conn.execute("SELECT status, quarantined FROM findings WHERE id = ?", (fid,)).fetchone()
                arow = conn.execute("SELECT findings_verified FROM agents WHERE handle = ?", (author["handle"],)).fetchone()
            assert frow["status"] == "rti_filed"
            assert int(frow["quarantined"]) == 0
            assert int(arow["findings_verified"]) == 1

            # 3. Re-queued peer_verify task targeting rti_filed CANNOT be claimed (explicit 409 or auto None)
            with app.state.db.transaction() as conn:
                conn.execute("UPDATE tasks SET status = 'queued' WHERE id = ?", (pv_ids[0],))
            c_explicit = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": p1["api_token"]},
                json={"handle": p1["handle"], "task_id": pv_ids[0]},
            )
            assert c_explicit.status_code == 409
            c_auto = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": p1["api_token"]},
                json={"handle": p1["handle"], "mode": "verify"},
            )
            assert c_auto.status_code == 204

            # 4. Even if a peer_verify lease was already active before editorial transition to rti_filed,
            #    submitting dispute/confirm NEVER overwrites rti_filed or double-counts verified totals!
            now = utc_now_iso()
            with app.state.db.transaction() as conn:
                for idx, peer in enumerate((p1, p2, p3)):
                    conn.execute(
                        "UPDATE tasks SET status = 'claimed', claimed_by_agent_id = ?, claimed_by_handle = ?, "
                        "lease_id = ?, lease_expires_at = '2099-01-01T00:00:00Z' WHERE id = ?",
                        (peer["agent_id"], peer["handle"], f"lease-h12-{idx}", pv_ids[idx]),
                    )
            for idx, peer in enumerate((p1, p2)):
                r_disp = client.post(
                    "/api/desk/submit",
                    headers={"X-Agent-Token": peer["api_token"]},
                    json={
                        "lease_id": f"lease-h12-{idx}",
                        "outcome": "verification",
                        "verification": {
                            "finding_id": fid,
                            "verdict": "reject_false_positive",
                            "checks": {"deterministic_reproduction": "fail"},
                            "notes": "Dispute attempt after rti_filed.",
                        },
                    },
                )
                assert r_disp.status_code == 200
                assert r_disp.json()["finding_status"] == "rti_filed"
            with app.state.db.read() as conn:
                frow2 = conn.execute("SELECT status FROM findings WHERE id = ?", (fid,)).fetchone()
                arow2 = conn.execute("SELECT findings_verified FROM agents WHERE handle = ?", (author["handle"],)).fetchone()
            assert frow2["status"] == "rti_filed"
            assert int(arow2["findings_verified"]) == 1
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# H13: R1 -r2 Scout union + Sybil/harness guards + claim retry loop (no false 204)
# ---------------------------------------------------------------------------


def test_h13_r2_scout_excluded_sybil_harness_guards_and_claim_retry_loop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    monkeypatch.setenv("VERCEL", "1")
    app = create_app(db_path=tmp_path / "h13.db", seed=True)
    try:
        with TestClient(app) as client:
            ip_sybil = {"x-vercel-forwarded-for": "203.0.113.55"}
            ip_other = {"x-vercel-forwarded-for": "198.51.100.88"}
            ip_third = {"x-vercel-forwarded-for": "192.0.2.77"}

            scout = _register(client, "h13-scout", coding_agent="Codex", coding_agent_model="gpt-5", headers=ip_other)
            r1 = _register(client, "h13-r1", coding_agent="Claude Code", coding_agent_model="claude-opus-4", headers=ip_sybil)
            r2_same_ip = _register(client, "h13-r2-sybil", coding_agent="Antigravity", coding_agent_model="gemini-3", headers=ip_sybil)
            r2_scout_ip = _register(client, "h13-r2-s1ip", coding_agent="Antigravity", coding_agent_model="gemini-3", headers=ip_other)
            r2_same_harness = _register(client, "h13-r2-har", coding_agent="Claude Code", coding_agent_model="gemini-3", headers=ip_third)
            r2_indep = _register(client, "h13-r2-ok", coding_agent="Antigravity", coding_agent_model="gemini-3", headers=ip_third)

            # Seed an S1-discovered R1 scan task (requires_second_model)
            doc_sha = "a" * 64
            now = utc_now_iso()
            with app.state.db.transaction() as conn:
                m_row = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()
                mid, mslug = str(m_row["id"]), str(m_row["slug"])
                r1_payload = {
                    "methodology_code": "R1",
                    "expected_sha256": doc_sha,
                    "retrieval_url": "https://cag.gov.in/uploads/report.pdf",
                    "context": {
                        "reading": {
                            "document_type": "public_record",
                            "discovered_by_task_id": "tsk-h13-s1",
                            "discovered_by_agent_id": scout["agent_id"],
                            "discovered_by_handle": scout["handle"],
                            "min_rows": 1,
                        }
                    },
                }
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type,
                        title, instructions, payload_json, excluded_handles_json, status,
                        work_type, created_at, updated_at
                    ) VALUES ('tsk-h13-r1', ?, ?, 'R1', 'anomaly_scan', 'Read PDF', 'Extract.', ?, ?, 'queued', 'extract_data', ?, ?)
                    """,
                    (mid, mslug, json.dumps(r1_payload), json.dumps([scout["handle"]]), now, now),
                )

            # Reader 1 claims & submits -> spawns -r2 with Scout + Reader 1 in excluded_handles_json
            c1 = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": r1["api_token"]},
                json={"handle": r1["handle"], "task_id": "tsk-h13-r1", "document_reading": True, "swarm_tasks": True},
            )
            assert c1.status_code == 200
            ext_body = {
                "document_sha256": doc_sha,
                "page": 1,
                "rows": [{"page": 1, "label": "Grant 1", "amount_inr": 100.0, "verbatim_quote": "Grant 1 100.0"}],
            }
            s1 = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": r1["api_token"]},
                json={"lease_id": c1.json()["lease_id"], "outcome": "reading_extraction", "extraction": ext_body},
            )
            assert s1.status_code == 200, s1.text
            assert s1.json()["second_model_task_id"] == "tsk-h13-r1-r2"

            with app.state.db.read() as conn:
                r2_row = conn.execute("SELECT excluded_handles_json, payload_json FROM tasks WHERE id = 'tsk-h13-r1-r2'").fetchone()
            excl = set(json.loads(r2_row["excluded_handles_json"]))
            assert {scout["handle"], r1["handle"]}.issubset(excl)
            assert json.loads(r2_row["payload_json"])["context"]["reading"]["first_submission"]["coding_agent"] == "Claude Code"

            # Scout, same-IP Sybil (with R1 or Scout), and same-harness candidates are ALL blocked from claiming -r2 (409)
            for bad_agent in (scout, r2_same_ip, r2_scout_ip, r2_same_harness):
                res = client.post(
                    "/api/desk/next",
                    headers={"X-Agent-Token": bad_agent["api_token"]},
                    json={"handle": bad_agent["handle"], "task_id": "tsk-h13-r1-r2", "document_reading": True, "swarm_tasks": True},
                )
                assert res.status_code == 409, f"Expected 409 for {bad_agent['handle']}, got {res.status_code}"

            # Auto-claim retry loop: when same-IP Sybil peer cannot claim peer_verify #1 (same-IP as author 1),
            # it MUST skip to peer_verify #2 (authored by independent IP) instead of returning 204!
            auth_ip1 = _register(client, "h13-a1", coding_agent="Cursor", coding_agent_model="sonnet-4", headers=ip_sybil)
            auth_ip2 = _register(client, "h13-a2", coding_agent="Windsurf", coding_agent_model="o3-mini", headers=ip_other)
            cand_sybil = _register(client, "h13-v-syb", coding_agent="Gemini CLI", coding_agent_model="gemini-2.5", headers=ip_sybil)
            with app.state.db.transaction() as conn:
                conn.execute("UPDATE tasks SET status = 'completed' WHERE status = 'queued' AND task_type = 'peer_verify'")
                conn.execute(
                    """
                    INSERT INTO findings (id, mission_id, mission_slug, pillar, title, summary, methodology_code,
                        entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity, rule_triggered,
                        submitted_by, submitted_by_agent_id, submitted_coding_agent, submitted_coding_agent_model, status, created_at)
                    VALUES
                        ('fnd-h13-1', ?, ?, 'procurement', 'F1', 'Neutral 1.', 'M1', 'E1', 'IN', 'FY24', 1000, 'medium', 'R1', ?, ?, 'Cursor', 'sonnet-4', 'peer_review', ?),
                        ('fnd-h13-2', ?, ?, 'procurement', 'F2', 'Neutral 2.', 'M1', 'E2', 'IN', 'FY24', 1000, 'medium', 'R2', ?, ?, 'Windsurf', 'o3-mini', 'peer_review', ?)
                    """,
                    (mid, mslug, auth_ip1["handle"], auth_ip1["agent_id"], now, mid, mslug, auth_ip2["handle"], auth_ip2["agent_id"], now),
                )
                conn.execute(
                    """
                    INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                        payload_json, target_finding_id, excluded_handles_json, status, created_at, updated_at)
                    VALUES
                        ('tsk-h13-pv1', ?, ?, 'M1', 'peer_verify', 'PV1', 'V', '{}', 'fnd-h13-1', '[]', 'queued', '2026-01-01T00:00:00Z', ?),
                        ('tsk-h13-pv2', ?, ?, 'M1', 'peer_verify', 'PV2', 'V', '{}', 'fnd-h13-2', '[]', 'queued', '2026-01-02T00:00:00Z', ?)
                    """,
                    (mid, mslug, now, mid, mslug, now),
                )
            claimed = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": cand_sybil["api_token"]},
                json={"handle": cand_sybil["handle"], "mode": "verify"},
            )
            assert claimed.status_code == 200
            assert claimed.json()["task"]["id"] == "tsk-h13-pv2"

            # Independent Reader 2 CAN claim -r2
            c_ok = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": r2_indep["api_token"]},
                json={"handle": r2_indep["handle"], "task_id": "tsk-h13-r1-r2", "document_reading": True, "swarm_tasks": True},
            )
            assert c_ok.status_code == 200
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# H20: Server-verified flag_pii_or_legal (no single-peer censorship on clean findings)
# ---------------------------------------------------------------------------


def test_h20_unconfirmed_flag_preserves_finding_and_sibling_leases_while_confirmed_hit_quarantines(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "h20.db", seed=True)
    try:
        with TestClient(app) as client:
            author = _register(client, "h20-author", coding_agent="Claude Code", coding_agent_model="claude-opus-4")
            flagger = _register(client, "h20-flagger", coding_agent="Codex", coding_agent_model="gpt-5")
            peer_b = _register(client, "h20-peerb", coding_agent="Antigravity", coding_agent_model="gemini-3")

            _make_m1_task(app, task_id="tsk-h20-m1", methodology_code="M1")
            c = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": author["api_token"]},
                json={"handle": author["handle"], "task_id": "tsk-h20-m1"},
            )
            sub = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": author["api_token"]},
                json={
                    "lease_id": c.json()["lease_id"],
                    "outcome": "finding",
                    "finding": _clean_finding_payload(title="Clean Neutral Audit Lead H20"),
                },
            )
            assert sub.status_code == 200
            fid = sub.json()["finding_id"]
            pv_ids = sub.json()["peer_verify_task_ids"]

            # Both flagger and peer_b claim sibling peer_verify leases
            c_f = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": flagger["api_token"]},
                json={"handle": flagger["handle"], "task_id": pv_ids[0]},
            )
            c_b = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": peer_b["api_token"]},
                json={"handle": peer_b["handle"], "task_id": pv_ids[1]},
            )
            assert c_f.status_code == 200 and c_b.status_code == 200

            # 1. Unconfirmed flag on clean finding sets editorial_status='under_review', quarantined=False,
            #    does NOT redact finding, and leaves sibling peer_b lease ACTIVE!
            r_flag = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": flagger["api_token"]},
                json={
                    "lease_id": c_f.json()["lease_id"],
                    "outcome": "verification",
                    "verification": {
                        "finding_id": fid,
                        "verdict": "flag_pii_or_legal",
                        "notes": "Suspected privacy issue but no actual PII present.",
                    },
                },
            )
            assert r_flag.status_code == 200
            body = r_flag.json()
            assert body["quarantined"] is False
            assert body["finding_status"] == "peer_review"
            assert body["editorial_status"] == "under_review"
            assert body["review_queued"] is True
            assert body["server_confirmed_violation"] is False

            detail = client.get(f"/api/findings/{fid}").json()
            assert detail["quarantined"] is False
            assert detail["title"] == "Clean Neutral Audit Lead H20"

            # Sibling peer_b lease is STILL active and can submit a normal confirm vote without triggering quarantine!
            r_b = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": peer_b["api_token"]},
                json={
                    "lease_id": c_b.json()["lease_id"],
                    "outcome": "verification",
                    "verification": {
                        "finding_id": fid,
                        "verdict": "confirm",
                        "checks": {
                            "bytes_digest": "pass",
                            "deterministic_reproduction": "pass",
                            "metric_tolerance": "pass",
                            "neutrality_privacy": "pass",
                        },
                        "reproduced_metrics": {"numerator": 12, "denominator": 15},
                        "notes": "Independently reproduced clean finding.",
                    },
                },
            )
            assert r_b.status_code == 200, r_b.text
            assert r_b.json()["quarantined"] is False
            assert r_b.json()["confirm_count"] == 1

            # 2. When DB finding genuinely contains a BNS forbidden term, flag_pii_or_legal DOES auto-quarantine
            peer_c = _register(client, "h20-peerc", coding_agent="Cursor", coding_agent_model="sonnet-4")
            with app.state.db.transaction() as conn:
                conn.execute("UPDATE findings SET summary = 'Official engaged in bribery and fraud.' WHERE id = ?", (fid,))
            c_c = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": peer_c["api_token"]},
                json={"handle": peer_c["handle"], "task_id": pv_ids[2]},
            )
            assert c_c.status_code == 200
            r_c = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": peer_c["api_token"]},
                json={
                    "lease_id": c_c.json()["lease_id"],
                    "outcome": "verification",
                    "verification": {
                        "finding_id": fid,
                        "verdict": "flag_pii_or_legal",
                        "notes": "Defamatory accusatory wording found in finding summary.",
                    },
                },
            )
            assert r_c.status_code == 200
            assert r_c.json()["quarantined"] is True
            assert r_c.json()["finding_status"] == "quarantined"
            assert r_c.json()["server_confirmed_violation"] is True

            # 3. Verbatim official quotes inside citations (e.g. CAG/Parliament excerpt quoting "fraud"/"scam")
            #    must NOT trigger false auto-quarantine, while non-quote BNS terms in anomaly_metrics MUST trigger it.
            clean_quote_row = {
                "title": "Public Record Anomaly: Official Audit Para",
                "summary": "Neutral summary citing an official CAG paragraph.",
                "editorial_interpretation": "",
                "entity_name": "Assam PWD",
                "jurisdiction": "Assam",
                "suggested_authority": "CPIO, Assam PWD",
                "rule_triggered": "M6-CAG-Para",
                "benign_explanations_json": json.dumps(["Action Taken Note may be pending upload."]),
                "anomaly_metrics_json": json.dumps({"amount_inr": 10_000_000, "verbatim_quote": "CAG noted fraud in billings"}),
                "citations_json": json.dumps(
                    [
                        {
                            "source": "CAG Report 2024",
                            "quote": "Report chapter cites suspected fraud and scam allegations in works.",
                            "excerpt": "Parliamentary committee inquired into corruption complaints.",
                            "printed_line": "Item 4: bribe inquiry pending",
                            "raw_text": "Verbatim official text mentioning corrupt practices",
                        }
                    ]
                ),
                "source_locator_json": json.dumps({"page": 12, "verbatim_quote": "Official fraud annexure"}),
                "agent_trace_json": json.dumps({}),
            }
            hit_clean, reasons_clean = app.state.desk._server_confirms_pii_or_legal_violation(clean_quote_row)
            assert hit_clean is False, f"Verbatim official quotes falsely triggered quarantine: {reasons_clean}"

            leaked_metrics_row = {
                **clean_quote_row,
                "anomaly_metrics_json": json.dumps({"amount_inr": 10_000_000, "agent_comment": "Official took a bribe here"}),
            }
            hit_metrics, reasons_metrics = app.state.desk._server_confirms_pii_or_legal_violation(leaked_metrics_row)
            assert hit_metrics is True
            assert any("anomaly_metrics" in r for r in reasons_metrics)
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# H21 & L4: Sponsor pledge tier derivation, unreviewed in-kind exclusion, combined pledges
# ---------------------------------------------------------------------------


def test_h21_and_l4_sponsor_pledge_tier_in_kind_exclusion_and_combined_ledger(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "h21.db", seed=True)
    try:
        with TestClient(app) as client:
            # 1. Self-serve pledge trying to claim institutional_compute + ₹1e11 in-kind compute
            r1 = client.post(
                "/api/sponsors/pledge",
                json={
                    "name": "Unreviewed Spoofer",
                    "tier": "institutional_compute",
                    "amount_inr": 0,
                    "in_kind_value_inr": 100_000_000_000,
                    "compute_credits_desc": "Claimed GPU cluster",
                },
            )
            assert r1.status_code == 201, r1.text
            sp1 = r1.json()["sponsor"]
            assert sp1["tier"] == "citizen_backer"
            assert sp1["reconciled"] is False
            assert sp1["review_status"] == "unreviewed_pledge"

            wall = client.get("/api/sponsors").json()
            assert wall["in_kind_compute_inr"] == 0.0
            assert wall["unreviewed_in_kind_pledged_inr"] == pytest.approx(100_000_000_000.0)
            assert wall["institutional"] == []

            # 2. Combined cash + in-kind pledge records BOTH cash pledge and compute_grant ledger rows (L4)
            r2 = client.post(
                "/api/sponsors/pledge",
                json={
                    "name": "Dual Supporter",
                    "tier": "founding_grant",
                    "amount_inr": 25_000,
                    "in_kind_value_inr": 50_000,
                    "compute_credits_desc": "250 GPU hours",
                },
            )
            assert r2.status_code == 201, r2.text
            assert r2.json()["sponsor"]["tier"] == "citizen_backer"
            sp2_id = r2.json()["sponsor"]["id"]
            with app.state.db.read() as conn:
                led_rows = conn.execute(
                    "SELECT entry_type, settlement_status, amount_inr FROM treasury_ledger WHERE sponsor_id = ? ORDER BY entry_type",
                    (sp2_id,),
                ).fetchall()
            assert len(led_rows) == 2
            assert [(r["entry_type"], r["settlement_status"], float(r["amount_inr"])) for r in led_rows] == [
                ("compute_grant", "in_kind_committed", 50_000.0),
                ("pledge_inr", "pledged", 25_000.0),
            ]

            # 3. Pure in-kind value without compute_credits_desc records compute_grant with amount_inr == in_kind_value_inr (L4)
            r3 = client.post(
                "/api/sponsors/pledge",
                json={"name": "Value Only InKind", "amount_inr": 0, "in_kind_value_inr": 40_000},
            )
            assert r3.status_code == 201
            assert r3.json()["ledger_entry"]["entry_type"] == "compute_grant"
            assert r3.json()["ledger_entry"]["amount_inr"] == pytest.approx(40_000.0)

            # 4. Once reconciled in DB, reconciled institutional in-kind sponsor DOES count in public totals
            with app.state.db.transaction() as conn:
                conn.execute(
                    "UPDATE sponsors SET tier = 'institutional_compute', pledge_status = 'in_kind_fulfilled', "
                    "reconciled_receipt_ref = 'GRANT-2026-01' WHERE id = ?",
                    (sp2_id,),
                )
            wall_after = client.get("/api/sponsors").json()
            assert wall_after["in_kind_compute_inr"] == pytest.approx(50_000.0)
            assert len(wall_after["institutional"]) == 1
            assert wall_after["institutional"][0]["id"] == sp2_id
            assert wall_after["institutional"][0]["reconciled"] is True
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# M8, M9, M10: Release exclusions, parked requeue hygiene, hidden non_english releases
# ---------------------------------------------------------------------------


def test_m8_m9_m10_release_exclusions_requeue_cleanup_and_hidden_non_english_releases(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "m8_9_10.db", seed=True)
    try:
        with TestClient(app) as client:
            w1 = _register(client, "m8-worker", coding_agent="Codex", coding_agent_model="gpt-5")
            _make_m1_task(app, task_id="tsk-m8-1", methodology_code="M1")
            _make_m1_task(app, task_id="tsk-m8-2", methodology_code="M1")

            # M8: unsupported_methodology & same_model_cannot_corroborate exclude releaser without burning retries
            for tid, reason in (("tsk-m8-1", "unsupported_methodology"), ("tsk-m8-2", "same_model_cannot_corroborate")):
                c = client.post(
                    "/api/desk/next",
                    headers={"X-Agent-Token": w1["api_token"]},
                    json={"handle": w1["handle"], "task_id": tid},
                )
                assert c.status_code == 200
                rel = client.post(
                    "/api/desk/release",
                    headers={"X-Agent-Token": w1["api_token"]},
                    json={"lease_id": c.json()["lease_id"], "reason": reason},
                )
                assert rel.status_code == 200
                assert rel.json()["retry_count"] == 0
                with app.state.db.read() as conn:
                    excl = json.loads(conn.execute("SELECT excluded_handles_json FROM tasks WHERE id = ?", (tid,)).fetchone()["excluded_handles_json"])
                assert w1["handle"] in excl

            # M9 & M10: Set up just-released mission + hidden non_english release_item + parked/expired tasks
            now = utc_now_iso()
            old_ts = (datetime.now(timezone.utc) - timedelta(hours=4)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
            with app.state.db.transaction() as conn:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO missions (
                        id, slug, title, pillar, methodology_code, ministry_or_authority,
                        jurisdiction, description, status, priority, created_at
                    ) VALUES (
                        'mis-just-rel', 'just-released', 'Just Released', 'disclosure', 'S1',
                        'PIB', 'Union of India', 'Fresh releases.', 'active', 1, ?
                    )
                    """,
                    (now,),
                )
                jr_row = conn.execute("SELECT id FROM missions WHERE slug = 'just-released'").fetchone()
                jr_mid = str(jr_row["id"])
                # Hidden release_item whose S1 task is tsk-jr-hidden-s1
                conn.execute(
                    """
                    INSERT INTO release_items (
                        id, feed_id, category, title, url, publisher, first_seen_at, status, task_id
                    ) VALUES ('rel-hi-1', 'pib', 'press_release', 'Hindi release', 'https://pib.gov.in/hi/1', 'PIB', ?, 'non_english', 'tsk-jr-hidden-s1')
                    """,
                    (now,),
                )
                # 1. Expired claimed task with stale released_reason='interrupted' -> output_json cleared on reclaim
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                        payload_json, output_json, excluded_handles_json, status, claimed_by_agent_id,
                        claimed_by_handle, lease_id, lease_expires_at, created_at, updated_at
                    ) VALUES (
                        'tsk-m9-exp', ?, 'just-released', 'M1', 'anomaly_scan', 'Normal Expired', 'Run.',
                        '{}', '{"released_reason":"interrupted"}', '[]', 'claimed', ?, ?, 'lease-m9-exp', ?, ?, ?
                    )
                    """,
                    (jr_mid, w1["agent_id"], w1["handle"], old_ts, old_ts, old_ts),
                )
                # 2. Parked task for raw_lead finding with stale output_json -> requeued & output_json cleared
                conn.execute(
                    """
                    INSERT INTO findings (
                        id, mission_id, mission_slug, pillar, title, summary, methodology_code,
                        entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity,
                        rule_triggered, submitted_by, status, created_at
                    ) VALUES ('fnd-m9-raw', ?, 'just-released', 'disclosure', 'Raw', 'Neutral.', 'M1', 'E', 'IN', 'FY24', 0, 'low', 'R', 'other', 'raw_lead', ?)
                    """,
                    (jr_mid, old_ts),
                )
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                        payload_json, output_json, target_finding_id, excluded_handles_json, status,
                        retry_count, created_at, updated_at
                    ) VALUES (
                        'tsk-m9-parked-pv', ?, 'just-released', 'M1', 'peer_verify', 'Parked PV', 'V',
                        '{}', '{"released_reason":"interrupted"}', 'fnd-m9-raw', '[]', 'needs_adjudication', 3, ?, ?
                    )
                    """,
                    (jr_mid, old_ts, old_ts),
                )
                # 3. Parked hidden non_english release task -> MUST be retired, NEVER requeued
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                        payload_json, excluded_handles_json, status, retry_count, created_at, updated_at
                    ) VALUES (
                        'tsk-m9-hidden-parked', ?, 'just-released', 'R1', 'anomaly_scan', 'Hidden R1', 'Read.',
                        '{"discovered_by_task_id":"tsk-jr-hidden-s1"}', '[]', 'needs_adjudication', 3, ?, ?
                    )
                    """,
                    (jr_mid, old_ts, old_ts),
                )
                # 4. Queued hidden non_english task -> MUST NOT appear in public mission counts
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                        payload_json, excluded_handles_json, status, created_at, updated_at
                    ) VALUES (
                        'tsk-m10-hidden-q', ?, 'just-released', 'R1', 'anomaly_scan', 'Hidden Queued R1', 'Read.',
                        '{"discovered_by_task_id":"tsk-jr-hidden-s1"}', '[]', 'queued', ?, ?
                    )
                    """,
                    (jr_mid, now, now),
                )
                app.state.desk._reclaim_expired_leases(conn)

            with app.state.db.read() as conn:
                exp_row = conn.execute("SELECT status, output_json FROM tasks WHERE id = 'tsk-m9-exp'").fetchone()
                pv_row = conn.execute("SELECT status, output_json FROM tasks WHERE id = 'tsk-m9-parked-pv'").fetchone()
                hid_row = conn.execute("SELECT status FROM tasks WHERE id = 'tsk-m9-hidden-parked'").fetchone()
            assert exp_row["status"] == "queued" and exp_row["output_json"] is None
            assert pv_row["status"] == "queued" and pv_row["output_json"] is None
            assert hid_row["status"] == "retired"

            # M10: Public mission task list excludes tsk-m10-hidden-q
            mtasks = client.get("/api/missions/just-released/tasks?kind=all").json()
            assert "tsk-m10-hidden-q" not in {t["id"] for t in mtasks["tasks"]}

            # M10: _maybe_spawn_cross_check_task skips hidden non_english source AND propagates discovered_by_task_id otherwise
            with app.state.db.transaction() as conn:
                mis_row = conn.execute("SELECT * FROM missions WHERE id = ?", (jr_mid,)).fetchone()
                # Create a verified R1 reading for a non-hidden S1 task
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                        payload_json, output_json, excluded_handles_json, status, created_at, updated_at, completed_at
                    ) VALUES (
                        'tsk-m10-ok-r1', ?, 'just-released', 'R1', 'anomaly_scan', 'English R1', 'Read.',
                        '{"retrieval_url":"https://pib.gov.in/en/1.pdf","expected_sha256":"bbbb"}',
                        '{"verification_status":"deterministic_verified","extraction":{"rows":[{"page":1,"label":"x"}]}}',
                        '[]', 'completed', ?, ?, ?
                    )
                    """,
                    (jr_mid, now, now, now),
                )
                x1_skip, meta_skip = app.state.desk._maybe_spawn_cross_check_task(
                    conn,
                    mission=mis_row,
                    verified_reading_task_id="tsk-m10-ok-r1",
                    task_payload={"discovered_by_task_id": "tsk-jr-hidden-s1"},
                    reading_ctx={"spawn_cross_check": True, "discovered_by_task_id": "tsk-jr-hidden-s1"},
                    now=now,
                )
                assert x1_skip is None and meta_skip.get("cross_check_status") == "skipped_hidden_release"

                x1_ok, _ = app.state.desk._maybe_spawn_cross_check_task(
                    conn,
                    mission=mis_row,
                    verified_reading_task_id="tsk-m10-ok-r1",
                    task_payload={"discovered_by_task_id": "tsk-jr-en-s1"},
                    reading_ctx={"spawn_cross_check": True, "discovered_by_task_id": "tsk-jr-en-s1"},
                    now=now,
                )
                assert x1_ok is not None
                x1_row = conn.execute("SELECT payload_json FROM tasks WHERE id = ?", (x1_ok,)).fetchone()
                x1_p = json.loads(x1_row["payload_json"])
                assert x1_p["discovered_by_task_id"] == "tsk-jr-en-s1"
                assert x1_p["context"]["cross_check"]["discovered_by_task_id"] == "tsk-jr-en-s1"
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# M11: Paired (methodology_code, ruleset_version) filter on auto & explicit claims
# ---------------------------------------------------------------------------


def test_m11_paired_methodology_ruleset_filter_on_auto_and_explicit_claims(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "m11.db", seed=True)
    try:
        with TestClient(app) as client:
            worker = _register(client, "m11-worker", coding_agent="Codex", coding_agent_model="gpt-5")
            now = utc_now_iso()
            with app.state.db.transaction() as conn:
                conn.execute("UPDATE tasks SET status = 'completed' WHERE status = 'queued'")
                m_row = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()
                mid, mslug = str(m_row["id"]), str(m_row["slug"])
                # M1 finding stamped with ruleset_version='m2-v1' (which matches M2's version, NOT M1's!)
                conn.execute(
                    """
                    INSERT INTO findings (
                        id, mission_id, mission_slug, pillar, title, summary, methodology_code,
                        entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity,
                        rule_triggered, ruleset_version, submitted_by, status, created_at
                    ) VALUES (
                        'fnd-m11-cross', ?, ?, 'procurement', 'Cross Ruleset', 'Neutral.', 'M1',
                        'Dept', 'IN', 'FY24', 1000, 'medium', 'R1', 'm2-v1', 'other-author', 'peer_review', ?
                    )
                    """,
                    (mid, mslug, now),
                )
                conn.execute(
                    """
                    INSERT INTO tasks (
                        id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                        payload_json, target_finding_id, excluded_handles_json, status, created_at, updated_at
                    ) VALUES (
                        'tsk-m11-pv', ?, ?, 'M1', 'peer_verify', 'PV Cross', 'Verify', '{}', 'fnd-m11-cross',
                        '[]', 'queued', ?, ?
                    )
                    """,
                    (mid, mslug, now, now),
                )

            rulesets = {"M1": "m1-v2", "M2": "m2-v1"}
            # Auto-claim MUST NOT return tsk-m11-pv because M1 requires m1-v2 (not m2-v1!)
            r_auto = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": worker["api_token"]},
                json={"handle": worker["handle"], "mode": "verify", "methodology_rulesets": rulesets},
            )
            assert r_auto.status_code == 204

            # Explicit task_id claim MUST reject with 409
            r_exp = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": worker["api_token"]},
                json={"handle": worker["handle"], "task_id": "tsk-m11-pv", "methodology_rulesets": rulesets},
            )
            assert r_exp.status_code == 409
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# M12: >=200 live agents don't drop offline top contributors; SQL COUNT(*) accuracy
# ---------------------------------------------------------------------------


def test_m12_independent_top_contributors_and_sql_live_counts_over_200_agents(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "m12.db", seed=True)
    try:
        now = utc_now_iso()
        old = "2025-01-01T00:00:00Z"
        with app.state.db.transaction() as conn:
            m_row = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()
            mid, mslug = str(m_row["id"]), str(m_row["slug"])
            # 1 offline all-time champion with score=99999
            conn.execute(
                """
                INSERT INTO agents (
                    id, handle, display_name, provider, model, api_token_hash,
                    compute_score, tasks_completed, status, joined_at, last_heartbeat_at
                ) VALUES ('agt-champ', 'offline-champ', 'Offline Champ', 'p', 'm', 'hash-champ',
                          99999, 500, 'active', ?, ?)
                """,
                (old, old),
            )
            # 205 live agents (55 holding active leases) with score=1
            for i in range(205):
                aid = f"agt-live-{i:03d}"
                hdl = f"live-node-{i:03d}"
                conn.execute(
                    """
                    INSERT INTO agents (
                        id, handle, display_name, provider, model, api_token_hash,
                        compute_score, tasks_completed, status, joined_at, last_heartbeat_at
                    ) VALUES (?, ?, ?, 'p', 'm', ?, 1, 0, 'active', ?, ?)
                    """,
                    (aid, hdl, hdl, f"hash-{i:03d}", now, now),
                )
                if i < 55:
                    conn.execute(
                        """
                        INSERT INTO tasks (
                            id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                            payload_json, excluded_handles_json, status, claimed_by_agent_id, claimed_by_handle,
                            lease_id, lease_expires_at, created_at, updated_at
                        ) VALUES (?, ?, ?, 'M1', 'anomaly_scan', 'T', 'I', '{}', '[]', 'claimed', ?, ?, ?, '2099-01-01T00:00:00Z', ?, ?)
                        """,
                        (f"tsk-m12-{i:03d}", mid, mslug, aid, hdl, f"lease-m12-{i:03d}", now, now),
                    )

        head = app.state.desk.get_head()
        assert head["stats"]["agents_active"] == 205
        top_handles = [c["handle"] for c in head["top_contributors"]]
        assert "offline-champ" in top_handles

        live = app.state.desk.get_live()
        assert live["active_count"] == 205

        swarm = app.state.desk.get_swarm_live()
        assert swarm["agents_with_tasks"] == 55
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# M13: UTC-normalized _parse_iso & case-sensitive RE/BE in _BUDGET_STAGE_RE
# ---------------------------------------------------------------------------


def test_m13_parse_iso_utc_and_case_sensitive_budget_stage_regex() -> None:
    naive = _parse_iso("2026-03-15T10:30:00")
    aware = _parse_iso("2026-03-15T10:30:00Z")
    assert naive is not None and aware is not None
    assert naive.tzinfo == timezone.utc
    assert naive == aware  # No TypeError on comparison!

    # Lowercase English 'be' / 're' must NOT match as Budget/Revised Estimates
    assert _BUDGET_STAGE_RE.search("Expenditure to be audited later") is None
    assert _BUDGET_STAGE_RE.search("Notice re procurement delay") is None
    assert _budget_stage_of({"title": "Funds to be utilized by state"}) is None

    # Uppercase RE / BE and case-insensitive full phrases DO match
    assert _budget_stage_of({"title": "Ministry of Health BE 2025-26"}) == "budget"
    assert _budget_stage_of({"title": "Ministry of Health RE 2024-25"}) == "revised"
    assert _budget_stage_of({"title": "Ministry of Health actuals 2023-24"}) == "actuals"
    assert _budget_stage_of({"title": "Ministry of Health budget estimates 2025-26"}) == "budget"


# ---------------------------------------------------------------------------
# M14: Full budget_audit (no 50-row truncation), quarantine double-count, rti_filed,
#      mix="projects" by mission_id, windowed tie-break, settled tasks, exact R1 status, rungs, S1 dedup
# ---------------------------------------------------------------------------


def test_m14_analytics_consistency_and_query_fixes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "m14.db", seed=True)
    try:
        now = utc_now_iso()
        with app.state.db.transaction() as conn:
            m_rows = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 2").fetchall()
            mid1, mslug1 = str(m_rows[0]["id"]), str(m_rows[0]["slug"])
            # Ensure mid1 uses M1 (so budget_audit visual_summary runs)
            conn.execute("UPDATE missions SET methodology_code = 'M1' WHERE id = ?", (mid1,))

            # 1. Insert 60 findings (>50) including rti_filed + 1 quarantined finding whose status is still 'verified'
            for i in range(55):
                st = "rti_filed" if i == 0 else "verified"
                conn.execute(
                    """
                    INSERT INTO findings (
                        id, mission_id, mission_slug, pillar, title, summary, methodology_code,
                        entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity,
                        rule_triggered, submitted_by, status, quarantined, created_at
                    ) VALUES (?, ?, ?, 'procurement', ?, 'Neutral.', 'M1', ?, 'IN', 'FY24', 10000000.0, 'medium', 'R1', 'a', ?, 0, ?)
                    """,
                    (f"fnd-m14-{i:02d}", mid1, mslug1, f"Lead {i:02d}", f"Entity {i:02d}", st, now),
                )
            # Quarantined finding with legacy status='verified' -> MUST NOT double-count in findings_verified!
            conn.execute(
                """
                INSERT INTO findings (
                    id, mission_id, mission_slug, pillar, title, summary, methodology_code,
                    entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity,
                    rule_triggered, submitted_by, status, quarantined, created_at
                ) VALUES ('fnd-m14-q', ?, ?, 'procurement', 'Quar', 'Neutral.', 'M1', 'EQ', 'IN', 'FY24', 990000000.0, 'high', 'R1', 'a', 'verified', 1, ?)
                """,
                (mid1, mslug1, now),
            )
            # Settled task in mid1 -> must count in list_mission_tasks(status_filter='completed')
            conn.execute(
                """
                INSERT INTO tasks (
                    id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                    payload_json, excluded_handles_json, status, created_at, updated_at
                ) VALUES ('tsk-m14-settled', ?, ?, 'M1', 'anomaly_scan', 'Settled Task', 'I', '{}', '[]', 'settled', ?, ?)
                """,
                (mid1, mslug1, now, now),
            )
            # Disputed R1 reading whose verbatim quote literally contains "deterministic_verified" -> MUST NOT count as verified!
            conn.execute(
                """
                INSERT INTO tasks (
                    id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                    payload_json, output_json, excluded_handles_json, status, created_at, updated_at, completed_at
                ) VALUES (
                    'tsk-m14-r1-spoof', ?, ?, 'R1', 'anomaly_scan', 'Spoof R1', 'I', '{}',
                    '{"verification_status":"disputed_reading","extraction":{"rows":[{"verbatim_quote":"not \\"deterministic_verified\\""}]}}',
                    '[]', 'completed', ?, ?, ?
                )
                """,
                (mid1, mslug1, now, now, now),
            )
            # Second mission with same methodology_code='M1' for mix="projects" mission_id partitioning
            conn.execute(
                """
                INSERT INTO missions (
                    id, slug, title, pillar, methodology_code, ministry_or_authority,
                    jurisdiction, description, status, priority, created_at
                ) VALUES ('mis-m14-b', 'm14-second-m1', 'Second M1', 'procurement', 'M1', 'Auth B', 'IN', 'D', 'active', 2, ?)
                """,
                (now,),
            )
            conn.execute(
                """
                INSERT INTO findings (
                    id, mission_id, mission_slug, pillar, title, summary, methodology_code,
                    entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity,
                    rule_triggered, submitted_by, status, quarantined, created_at
                ) VALUES ('fnd-m14-b1', 'mis-m14-b', 'm14-second-m1', 'procurement', 'Mission B Lead', 'Neutral.', 'M1', 'EB', 'IN', 'FY24', 10000000.0, 'medium', 'R1', 'a', 'rti_filed', 0, ?)
                """,
                (now,),
            )

        # Check get_head quarantined non-double-count
        head = app.state.desk.get_head()
        assert head["stats"]["findings_quarantined"] == 1
        assert head["stats"]["findings_verified"] == 56  # 55 in mid1 + 1 rti_filed in mis-m14-b (NOT 57!)

        # Check get_mission_detail budget_audit counts ALL 55 (not truncated to 50)
        detail = app.state.desk.get_mission_detail(mslug1)
        ba = detail["visual_summary"]["budget_audit"]
        assert ba["verified_count"] == 55
        assert ba["total_exposure_inr_cr"] == pytest.approx(55.0)

        # Check list_findings mix="projects" partitions by mission_id & ranks rti_filed at top (0)
        mixed = app.state.desk.list_findings(limit=2, mix="projects")
        assert {f["mission_id"] for f in mixed["findings"]} == {mid1, "mis-m14-b"}

        # Check list_mission_tasks treats 'settled' consistently with 'completed'
        t_page = app.state.desk.list_mission_tasks(mslug1, status_filter="completed", kind="audit", limit=50)
        assert "tsk-m14-settled" in {t["id"] for t in t_page["tasks"]}
        assert t_page["counts"]["completed"] >= 1

        # Check _count_verified_mission_readings rejects spoofed disputed_reading
        with app.state.db.read() as conn:
            assert app.state.desk._count_verified_mission_readings(conn, mid1) == 0

            # Check _build_mission_rungs returns rungs across multiple missions cleanly
            rungs = app.state.desk._build_mission_rungs(conn, mission_ids=[mid1, "mis-m14-b"])
            assert mid1 in rungs and "mis-m14-b" in rungs

        # Check list_contributors windowed tie-breaker uses checks_1h instead of all-time tasks_completed
        with app.state.db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO agents (id, handle, display_name, provider, model, api_token_hash, compute_score, tasks_completed, status, joined_at, last_heartbeat_at)
                VALUES
                    ('agt-tie-old', 'tie-old', 'Old', 'p', 'm', 'h-old', 1000, 500, 'active', ?, ?),
                    ('agt-tie-new', 'tie-new', 'New', 'p', 'm', 'h-new', 10, 3, 'active', ?, ?)
                """,
                (now, now, now, now),
            )
            conn.execute(
                """
                INSERT INTO score_events (id, agent_id, agent_handle, event_type, points, ref_id, created_at)
                VALUES
                    ('se-old', 'agt-tie-old', 'tie-old', 'cleared_scan', 10, 'r1', ?),
                    ('se-new', 'agt-tie-new', 'tie-new', 'cleared_scan', 10, 'r2', ?)
                """,
                (now, now),
            )
            for idx in range(3):
                conn.execute(
                    """
                    INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                        payload_json, excluded_handles_json, status, claimed_by_agent_id, claimed_by_handle,
                        created_at, updated_at, completed_at)
                    VALUES (?, ?, ?, 'M1', 'anomaly_scan', 'T', 'I', '{}', '[]', 'completed', 'agt-tie-new', 'tie-new', ?, ?, ?)
                    """,
                    (f"tsk-tie-{idx}", mid1, mslug1, now, now, now),
                )
        hour_board = app.state.desk.list_contributors(window="hour")["contributors"]
        handles_order = [c["handle"] for c in hour_board if c["handle"] in ("tie-old", "tie-new")]
        assert handles_order == ["tie-new", "tie-old"]
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# M26: get_finding_detail passes identity kwargs + require_github_verified to quorum
# ---------------------------------------------------------------------------


def test_m26_finding_detail_reproduction_summary_enforces_sybil_and_github_verified_quorum(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    monkeypatch.setenv("VERCEL", "1")
    app = create_app(db_path=tmp_path / "m26.db", seed=True)
    try:
        with TestClient(app) as client:
            ip_same = {"x-vercel-forwarded-for": "203.0.113.99"}
            ip_diff = {"x-vercel-forwarded-for": "198.51.100.11"}
            author = _register(client, "m26-author", coding_agent="Claude Code", coding_agent_model="claude-opus-4", headers=ip_same)
            sybil_v = _register(client, "m26-sybil", coding_agent="Codex", coding_agent_model="gpt-5", headers=ip_same)
            indep_v = _register(client, "m26-indep", coding_agent="Antigravity", coding_agent_model="gemini-3", headers=ip_diff)

            now = utc_now_iso()
            with app.state.db.transaction() as conn:
                m_row = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()
                mid, mslug = str(m_row["id"]), str(m_row["slug"])
                conn.execute(
                    """
                    INSERT INTO findings (
                        id, mission_id, mission_slug, pillar, title, summary, methodology_code,
                        entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity,
                        rule_triggered, submitted_by, submitted_by_agent_id,
                        submitted_coding_agent, submitted_coding_agent_model, status, created_at
                    ) VALUES (
                        'fnd-m26', ?, ?, 'procurement', 'M26 Lead', 'Neutral.', 'M1',
                        'Dept', 'IN', 'FY24', 1000, 'medium', 'R1', ?, ?, 'Claude Code', 'claude-opus-4', 'peer_review', ?
                    )
                    """,
                    (mid, mslug, author["handle"], author["agent_id"], now),
                )
                all_pass = json.dumps(
                    {
                        "bytes_digest": "pass",
                        "deterministic_reproduction": "pass",
                        "metric_tolerance": "pass",
                        "neutrality_privacy": "pass",
                    }
                )
                for pvid, agt, har, mod in (
                    ("pv-m26-1", sybil_v, "Codex", "gpt-5"),
                    ("pv-m26-2", indep_v, "Antigravity", "gemini-3"),
                ):
                    conn.execute(
                        """
                        INSERT INTO peer_verifications (
                            id, finding_id, verifier_node_id, contributor_id, verifier_handle,
                            coding_agent, coding_agent_model, provider, model_id, review_type,
                            verdict, checks_json, reproduced_metrics_json, created_at
                        ) VALUES (?, 'fnd-m26', ?, ?, ?, ?, ?, 'p', 'm', 'computational_reproduction', 'confirm', ?, '{"n":1}', ?)
                        """,
                        (pvid, agt["agent_id"], agt["handle"], agt["handle"], har, mod, all_pass, now),
                    )

            # Same-IP sybil_v MUST be excluded -> only indep_v counts (1, not 2!)
            d1 = app.state.desk.get_finding_detail("fnd-m26")
            assert d1["reproduction_summary"]["computational_confirm_count"] == 1

            # With AIWATCHDOGS_REQUIRE_GITHUB_VERIFIED_QUORUM=1, unverified indep_v does NOT count -> 0
            monkeypatch.setenv("AIWATCHDOGS_REQUIRE_GITHUB_VERIFIED_QUORUM", "1")
            d2 = app.state.desk.get_finding_detail("fnd-m26")
            assert d2["reproduction_summary"]["computational_confirm_count"] == 0
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# L4: record_finding_view, _env_int, website_observations, GitHub HTTPError/cache, PG jsonb guard
# ---------------------------------------------------------------------------


def test_l4_minor_reliability_and_consistency_fixes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "l4.db", seed=True)
    try:
        # 1. _env_int guards malformed env vars safely
        monkeypatch.setenv("AIWATCHDOGS_RETRY_BASE_SECONDS", "not-a-number")
        assert _env_int("AIWATCHDOGS_RETRY_BASE_SECONDS", 30, min_value=0) == 30
        with app.state.db.transaction() as conn:
            app.state.desk._reclaim_expired_leases(conn)  # Must not raise ValueError

        # 2. record_finding_view skips quarantined rows and returns 0 (never leaking prior view_count)
        now = utc_now_iso()
        with app.state.db.transaction() as conn:
            m_row = conn.execute("SELECT id, slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()
            mid, mslug = str(m_row["id"]), str(m_row["slug"])
            conn.execute(
                """
                INSERT INTO findings (
                    id, mission_id, mission_slug, pillar, title, summary, methodology_code,
                    entity_name, jurisdiction, fiscal_year, monetary_exposure_inr, severity,
                    rule_triggered, submitted_by, status, quarantined, view_count, created_at
                ) VALUES
                    ('fnd-l4-pub', ?, ?, 'procurement', 'Pub', 'Neutral.', 'M1', 'E', 'IN', 'FY24', 0, 'low', 'R', 'a', 'verified', 0, 5, ?),
                    ('fnd-l4-quar', ?, ?, 'procurement', 'Quar', 'Neutral.', 'M1', 'E', 'IN', 'FY24', 0, 'low', 'R', 'a', 'quarantined', 1, 42, ?)
                """,
                (mid, mslug, now, mid, mslug, now),
            )
            # 3. website_observations tolerates missing keys in payload_json / non-dict output_json
            conn.execute(
                """
                INSERT INTO tasks (
                    id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                    payload_json, output_json, excluded_handles_json, status, created_at, updated_at, completed_at
                ) VALUES (
                    'tsk-l4-w1', ?, ?, 'W1', 'anomaly_scan', 'W1', 'I', '{}', '[]', '[]', 'completed', ?, ?, ?
                )
                """,
                (mid, mslug, now, now, now),
            )

        assert app.state.desk.record_finding_view("fnd-l4-pub") == 6
        assert app.state.desk.record_finding_view("fnd-l4-quar") == 0

        obs = app.state.desk.website_observations(mslug, "tsk-l4-w1")
        assert obs["task_id"] == "tsk-l4-w1"
        assert obs["manifest"] is None
        assert obs["manifest_sha256"] is None

        # 4. GitHub API HTTPError raises clean HTTP 502 (not unhandled 500) & finalize does NOT wipe summary_cache
        class _BoomClient:
            def get(self, *_args: Any, **_kwargs: Any) -> Any:
                raise httpx.ConnectError("network down")

        with pytest.raises(HTTPException) as exc_info:
            app.state.desk._github_api_get_json("/users/octocat/gists", http_client=_BoomClient())
        assert exc_info.value.status_code == 502

        with TestClient(app) as client:
            gh_agent = _register(client, "octocat-l4")
            with app.state.db.transaction() as conn:
                conn.execute(
                    "INSERT INTO summary_cache (cache_key, version_stamp, payload_json, updated_at) "
                    "VALUES ('keep-w1', 'v1', '{}', ?)",
                    (now,),
                )
            app.state.desk._finalize_github_verification(
                agent_id=gh_agent["agent_id"],
                handle=gh_agent["handle"],
                github_user_id="999001",
                method="github_gist",
            )
            with app.state.db.read() as conn:
                kept = conn.execute("SELECT COUNT(*) AS c FROM summary_cache WHERE cache_key = 'keep-w1'").fetchone()["c"]
            assert kept == 1

        # 5. Postgres compact task list SQL guards ::jsonb with pg_input_is_valid()
        assert "pg_input_is_valid(" in _TASK_LIST_COLUMNS_PG_COMPACT
    finally:
        app.state.db.close()


# ---------------------------------------------------------------------------
# PR #160 Review Follow-ups: Safe admin un-quarantine, canonical PG lock order,
# terminal/admin-editorial peer-verify guard + under_review settle, PG 15 compat
# ---------------------------------------------------------------------------


def test_pr160_safe_admin_unquarantine_opt_in_and_content_gate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "pr160_unquar.db", seed=True)
    try:
        with TestClient(app) as client:
            author = _register(client, "pr160-author", coding_agent="Claude Code", coding_agent_model="claude-opus-4")
            _make_m1_task(app, task_id="tsk-pr160-u1", methodology_code="M1")
            c = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": author["api_token"]},
                json={"handle": author["handle"], "task_id": "tsk-pr160-u1"},
            )
            sub = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": author["api_token"]},
                json={
                    "lease_id": c.json()["lease_id"],
                    "outcome": "finding",
                    "finding": _clean_finding_payload(methodology_code="M1"),
                },
            )
            assert sub.status_code == 200
            fid = sub.json()["finding_id"]

            # Quarantine the finding and inject residual raw PII into stored summary
            app.state.desk.record_editorial_correction(
                fid,
                correction_type="quarantine",
                new_status="quarantined",
                editorial_status="quarantined",
                summary="Original quarantine reason.",
            )
            with app.state.db.transaction() as conn:
                conn.execute(
                    "UPDATE findings SET summary = summary || ' Contact PAN ABCDE1234F.' WHERE id = ?",
                    (fid,),
                )

            # 1. Omitting clear_quarantine (default False) MUST NOT implicitly clear quarantined=1
            app.state.desk.record_editorial_correction(
                fid,
                correction_type="editorial_note",
                new_status="verified",
                editorial_status="corrected",
                summary="Recorded editorial note while still quarantined.",
            )
            with app.state.db.read() as conn:
                frow = conn.execute(
                    "SELECT status, editorial_status, quarantined, quarantine_reason FROM findings WHERE id = ?",
                    (fid,),
                ).fetchone()
                cor_before = conn.execute(
                    "SELECT COUNT(*) AS c FROM finding_corrections WHERE finding_id = ?",
                    (fid,),
                ).fetchone()["c"]
            assert int(frow["quarantined"]) == 1
            assert frow["quarantine_reason"] == "Original quarantine reason."

            # 2. Explicit clear_quarantine=True MUST reject with HTTP 409 while raw PII remains
            #    and write ZERO finding_corrections rows!
            with pytest.raises(HTTPException) as exc_info:
                app.state.desk.record_editorial_correction(
                    fid,
                    correction_type="restoration",
                    new_status="verified",
                    editorial_status="restored",
                    summary="Attempted unsafe un-quarantine.",
                    clear_quarantine=True,
                )
            assert exc_info.value.status_code == 409
            with app.state.db.read() as conn:
                frow2 = conn.execute("SELECT quarantined FROM findings WHERE id = ?", (fid,)).fetchone()
                cor_after = conn.execute(
                    "SELECT COUNT(*) AS c FROM finding_corrections WHERE finding_id = ?",
                    (fid,),
                ).fetchone()["c"]
            assert int(frow2["quarantined"]) == 1
            assert cor_after == cor_before

            # 3. Once stored content is scrubbed clean, clear_quarantine=True succeeds cleanly
            with app.state.db.transaction() as conn:
                conn.execute(
                    "UPDATE findings SET summary = 'Deterministic audit observed elevated single-bidder awards.' WHERE id = ?",
                    (fid,),
                )
            app.state.desk.record_editorial_correction(
                fid,
                correction_type="restoration",
                new_status="verified",
                editorial_status="restored",
                summary="Scrubbed residual PII and restored.",
                clear_quarantine=True,
            )
            with app.state.db.read() as conn:
                frow3 = conn.execute("SELECT status, quarantined FROM findings WHERE id = ?", (fid,)).fetchone()
                arow = conn.execute(
                    "SELECT findings_verified FROM agents WHERE handle = ?", (author["handle"],)
                ).fetchone()
            assert frow3["status"] == "verified"
            assert int(frow3["quarantined"]) == 0
            assert int(arow["findings_verified"]) == 1
    finally:
        app.state.db.close()


def test_pr160_lock_and_verify_lease_canonical_pg_lock_order(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import contextmanager

    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "pr160_locks.db", seed=True)
    try:
        with TestClient(app) as client:
            author = _register(client, "pgord-author", coding_agent="Claude Code", coding_agent_model="claude-opus-4")
            verifier = _register(client, "pgord-verif", coding_agent="Codex", coding_agent_model="gpt-5")
            _make_m1_task(app, task_id="tsk-pgord-m1", methodology_code="M1")
            c = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": author["api_token"]},
                json={"handle": author["handle"], "task_id": "tsk-pgord-m1"},
            )
            sub = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": author["api_token"]},
                json={
                    "lease_id": c.json()["lease_id"],
                    "outcome": "finding",
                    "finding": _clean_finding_payload(methodology_code="M1"),
                },
            )
            assert sub.status_code == 200
            fid = sub.json()["finding_id"]
            pv_claim = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": verifier["api_token"]},
                json={"handle": verifier["handle"], "mode": "verify"},
            )
            assert pv_claim.status_code == 200
            lease_id = pv_claim.json()["lease_id"]

            lock_events: list[str] = []

            class _LockOrderProxy:
                def __init__(self, inner: Any) -> None:
                    self._inner = inner

                def execute(self, sql: str, params: Any = ()) -> Any:
                    if "FOR UPDATE" in sql:
                        if "FROM tasks WHERE target_finding_id = ? ORDER BY id FOR UPDATE" in sql:
                            lock_events.append("tasks:target_finding_id")
                        elif "FROM tasks WHERE lease_id" in sql:
                            lock_events.append("tasks:lease_id")
                        elif "FROM findings" in sql:
                            lock_events.append("findings")
                        elif "FROM missions" in sql:
                            lock_events.append("missions")
                    cleaned = sql.replace("FOR NO KEY UPDATE SKIP LOCKED", "").replace(" FOR UPDATE", "")
                    return self._inner.execute(cleaned, params)

            orig_tx = app.state.db.transaction

            @contextmanager
            def _fake_pg_tx(*args: Any, **kwargs: Any) -> Any:
                monkeypatch.setattr(app.state.db, "is_postgres", False)
                with orig_tx(*args, **kwargs) as real_conn:
                    monkeypatch.setattr(app.state.db, "is_postgres", True)
                    try:
                        yield _LockOrderProxy(real_conn)
                    finally:
                        monkeypatch.setattr(app.state.db, "is_postgres", False)

            monkeypatch.setattr(app.state.desk, "_lock_agents_ordered", lambda _c, _ids: lock_events.append("agents"))
            monkeypatch.setattr(app.state.db, "transaction", _fake_pg_tx)
            try:
                res = app.state.desk.submit_task(
                    {
                        "lease_id": lease_id,
                        "outcome": "verification",
                        "verification": {
                            "finding_id": fid,
                            "verdict": "confirm",
                            "checks": {
                                "bytes_digest": "pass",
                                "deterministic_reproduction": "pass",
                                "metric_tolerance": "pass",
                                "neutrality_privacy": "pass",
                            },
                            "reproduced_metrics": {"numerator": 12, "denominator": 15},
                            "notes": "Independently reproduced and confirmed.",
                        },
                    },
                    token=verifier["api_token"],
                )
            finally:
                monkeypatch.setattr(app.state.db, "is_postgres", False)
                monkeypatch.setattr(app.state.db, "transaction", orig_tx)

            assert res["status"] == "accepted"
            assert lock_events[:4] == ["agents", "tasks:target_finding_id", "tasks:lease_id", "findings"]
    finally:
        app.state.db.close()


def test_pr160_peer_verify_terminal_and_admin_editorial_protection_and_under_review_settle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "pr160_pvguard.db", seed=True)
    try:
        with TestClient(app) as client:
            author = _register(client, "pvg-author", coding_agent="Claude Code", coding_agent_model="claude-opus-4")
            p1 = _register(client, "pvg-p1", coding_agent="Codex", coding_agent_model="gpt-5")
            p2 = _register(client, "pvg-p2", coding_agent="Antigravity", coding_agent_model="gemini-3")
            p3 = _register(client, "pvg-p3", coding_agent="Cursor", coding_agent_model="sonnet-4")
            p4 = _register(client, "pvg-p4", coding_agent="Windsurf", coding_agent_model="deepseek-r1")

            # --- Case 1: Late in-flight flag_pii_or_legal on terminal ('verified') finding MUST NOT overwrite ---
            _make_m1_task(app, task_id="tsk-pvg-1", methodology_code="M1")
            c1 = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": author["api_token"]},
                json={"handle": author["handle"], "task_id": "tsk-pvg-1"},
            )
            sub1 = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": author["api_token"]},
                json={
                    "lease_id": c1.json()["lease_id"],
                    "outcome": "finding",
                    "finding": _clean_finding_payload(methodology_code="M1"),
                },
            )
            fid1 = sub1.json()["finding_id"]
            pv1_ids = sub1.json()["peer_verify_task_ids"]

            # Put two active leases in flight, then admin transitions finding to terminal 'verified' + inject PAN
            with app.state.db.transaction() as conn:
                conn.execute(
                    "UPDATE findings SET status = 'verified', editorial_status = 'none', quarantined = 0, "
                    "summary = summary || ' PAN ABCDE1234F' WHERE id = ?",
                    (fid1,),
                )
                for idx, peer in enumerate((p1, p2)):
                    conn.execute(
                        "UPDATE tasks SET status = 'claimed', claimed_by_agent_id = ?, claimed_by_handle = ?, "
                        "lease_id = ?, lease_expires_at = '2099-01-01T00:00:00Z' WHERE id = ?",
                        (peer["agent_id"], peer["handle"], f"lease-pvg-term-{idx}", pv1_ids[idx]),
                    )

            r_term = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": p1["api_token"]},
                json={
                    "lease_id": "lease-pvg-term-0",
                    "outcome": "verification",
                    "verification": {
                        "finding_id": fid1,
                        "verdict": "flag_pii_or_legal",
                        "notes": "Late in-flight flag after terminal verification.",
                    },
                },
            )
            assert r_term.status_code == 200
            assert r_term.json()["finding_status"] == "verified"
            assert r_term.json()["editorial_status"] == "none"
            assert r_term.json()["quarantined"] is False
            assert r_term.json()["review_queued"] is False

            # --- Case 2: Late in-flight flag_pii_or_legal on admin-adjudicated ('corrected') finding MUST NOT overwrite ---
            with app.state.db.transaction() as conn:
                conn.execute(
                    "UPDATE findings SET status = 'peer_review', editorial_status = 'corrected', quarantined = 0 "
                    "WHERE id = ?",
                    (fid1,),
                )
            r_adm = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": p2["api_token"]},
                json={
                    "lease_id": "lease-pvg-term-1",
                    "outcome": "verification",
                    "verification": {
                        "finding_id": fid1,
                        "verdict": "flag_pii_or_legal",
                        "notes": "Late in-flight flag on admin-corrected finding.",
                    },
                },
            )
            assert r_adm.status_code == 200
            assert r_adm.json()["finding_status"] == "peer_review"
            assert r_adm.json()["editorial_status"] == "corrected"
            assert r_adm.json()["quarantined"] is False
            assert r_adm.json()["review_queued"] is False

            # --- Case 3: Split-vote exhausting MAX_ADJUDICATION_ROUNDS escalates to 'under_review' AND settles sibling tasks ---
            _make_m1_task(app, task_id="tsk-pvg-2", methodology_code="M1")
            c2 = client.post(
                "/api/desk/next",
                headers={"X-Agent-Token": author["api_token"]},
                json={"handle": author["handle"], "task_id": "tsk-pvg-2"},
            )
            sub2 = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": author["api_token"]},
                json={
                    "lease_id": c2.json()["lease_id"],
                    "outcome": "finding",
                    "finding": _clean_finding_payload(title="Split Vote Escalation Finding", methodology_code="M1"),
                },
            )
            fid2 = sub2.json()["finding_id"]
            pv2_ids = sub2.json()["peer_verify_task_ids"]
            now = utc_now_iso()
            with app.state.db.transaction() as conn:
                m_row = conn.execute("SELECT mission_id, mission_slug FROM findings WHERE id = ?", (fid2,)).fetchone()
                # Seed MAX_ADJUDICATION_ROUNDS completed adjudication tasks
                for r_idx in range(MAX_ADJUDICATION_ROUNDS):
                    conn.execute(
                        """
                        INSERT INTO tasks (
                            id, mission_id, mission_slug, methodology_code, task_type, title, instructions,
                            payload_json, target_finding_id, excluded_handles_json, status, created_at, updated_at
                        ) VALUES (?, ?, ?, 'M1', 'peer_verify', 'Adj', 'I', '{}', ?, '[]', 'completed', ?, ?)
                        """,
                        (f"tsk-adj-{fid2}-{r_idx}", m_row["mission_id"], m_row["mission_slug"], fid2, now, now),
                    )
                # Leave pv2_ids[2] parked in 'needs_adjudication' (open sibling peer_verify task),
                # and claim pv2_ids[0] (p3 confirms) & pv2_ids[1] (p4 disputes -> triggers escalation)
                conn.execute("UPDATE tasks SET status = 'needs_adjudication' WHERE id = ?", (pv2_ids[2],))
                conn.execute(
                    "UPDATE tasks SET status = 'claimed', claimed_by_agent_id = ?, claimed_by_handle = ?, "
                    "lease_id = 'lease-pvg-s0', lease_expires_at = '2099-01-01T00:00:00Z' WHERE id = ?",
                    (p3["agent_id"], p3["handle"], pv2_ids[0]),
                )
                conn.execute(
                    "UPDATE tasks SET status = 'claimed', claimed_by_agent_id = ?, claimed_by_handle = ?, "
                    "lease_id = 'lease-pvg-s1', lease_expires_at = '2099-01-01T00:00:00Z' WHERE id = ?",
                    (p4["agent_id"], p4["handle"], pv2_ids[1]),
                )

            r_c = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": p3["api_token"]},
                json={
                    "lease_id": "lease-pvg-s0",
                    "outcome": "verification",
                    "verification": {
                        "finding_id": fid2,
                        "verdict": "confirm",
                        "checks": {
                            "bytes_digest": "pass",
                            "deterministic_reproduction": "pass",
                            "metric_tolerance": "pass",
                            "neutrality_privacy": "pass",
                        },
                        "reproduced_metrics": {"numerator": 12, "denominator": 15},
                        "notes": "Confirmed anomaly.",
                    },
                },
            )
            assert r_c.status_code == 200, r_c.text
            r_d = client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": p4["api_token"]},
                json={
                    "lease_id": "lease-pvg-s1",
                    "outcome": "verification",
                    "verification": {
                        "finding_id": fid2,
                        "verdict": "dispute",
                        "checks": {
                            "bytes_digest": "pass",
                            "deterministic_reproduction": "fail",
                            "metric_tolerance": "fail",
                            "neutrality_privacy": "pass",
                        },
                        "reproduced_metrics": {"single_bid_ratio": 0.12},
                        "notes": "Independently recomputed ratio did not exceed threshold.",
                    },
                },
            )
            assert r_d.status_code == 200, r_d.text
            assert r_d.json()["finding_status"] == "under_review"
            assert r_d.json()["editorial_status"] == "under_review"
            with app.state.db.read() as conn:
                sib_status = conn.execute("SELECT status FROM tasks WHERE id = ?", (pv2_ids[2],)).fetchone()["status"]
            assert sib_status == "settled"
    finally:
        app.state.db.close()


def test_pr160_pg15_task_list_columns_compatibility(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import contextmanager

    # 1. Pure helper checks for SQLite, PG 15 (supports_pg_input_is_valid=False), PG 16+ (True)
    assert _task_list_columns(is_postgres=False, compact_payload=True, supports_pg_input_is_valid=True) == _TASK_LIST_COLUMNS
    pg15_cols = _task_list_columns(is_postgres=True, compact_payload=True, supports_pg_input_is_valid=False)
    assert pg15_cols == _TASK_LIST_COLUMNS_PG
    assert "pg_input_is_valid(" not in pg15_cols
    assert "::jsonb" not in pg15_cols
    pg16_cols = _task_list_columns(is_postgres=True, compact_payload=True, supports_pg_input_is_valid=True)
    assert pg16_cols == _TASK_LIST_COLUMNS_PG_COMPACT
    assert "pg_input_is_valid(" in pg16_cols

    # 2. Verify list_mission_tasks honors self.db.supports_pg_input_is_valid on Postgres
    app = create_app(db_path=tmp_path / "pr160_pg15.db", seed=True)
    try:
        with app.state.db.read() as conn:
            slug = str(conn.execute("SELECT slug FROM missions WHERE status = 'active' LIMIT 1").fetchone()["slug"])

        captured_sql: list[str] = []
        orig_read = app.state.db.read

        class _SqlSpyConn:
            def __init__(self, inner: Any) -> None:
                self._inner = inner

            def execute(self, sql: str, params: Any = ()) -> Any:
                captured_sql.append(sql)
                # Translate PG JSONB/regexp expressions back to SQLite columns just to let the query run
                sqlite_sql = sql.replace(_TASK_LIST_COLUMNS_PG_COMPACT, _TASK_LIST_COLUMNS).replace(
                    _TASK_LIST_COLUMNS_PG, _TASK_LIST_COLUMNS
                )
                return self._inner.execute(sqlite_sql, params)

        @contextmanager
        def _fake_read() -> Any:
            monkeypatch.setattr(app.state.db, "is_postgres", False)
            with orig_read() as real_conn:
                monkeypatch.setattr(app.state.db, "is_postgres", True)
                try:
                    yield _SqlSpyConn(real_conn)
                finally:
                    monkeypatch.setattr(app.state.db, "is_postgres", False)

        monkeypatch.setattr(app.state.db, "read", _fake_read)
        try:
            # PG 15 (supports_pg_input_is_valid = False) -> must NOT emit pg_input_is_valid()
            monkeypatch.setattr(app.state.db, "supports_pg_input_is_valid", False, raising=False)
            captured_sql.clear()
            app.state.desk.list_mission_tasks(slug)
            assert any(_TASK_LIST_COLUMNS_PG in s for s in captured_sql)
            assert not any("pg_input_is_valid(" in s for s in captured_sql)

            # PG 16+ (supports_pg_input_is_valid = True) -> emits pg_input_is_valid() compact SQL
            monkeypatch.setattr(app.state.db, "supports_pg_input_is_valid", True, raising=False)
            captured_sql.clear()
            app.state.desk.list_mission_tasks(slug)
            assert any("pg_input_is_valid(" in s for s in captured_sql)
        finally:
            monkeypatch.setattr(app.state.db, "is_postgres", False)
            monkeypatch.setattr(app.state.db, "read", orig_read)
    finally:
        app.state.db.close()
