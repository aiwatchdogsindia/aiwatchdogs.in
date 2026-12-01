"""Regression tests for all hub-api and projects.py audit remediation findings.

Covers: C3, H2, H8, H9, H10, H11, H13, H20, M1, M2, M3, M4, M5, M6, M7, M19, M26, L1, L2, L3, L9, L10.
"""

from __future__ import annotations

import asyncio
import gc
import json
import os
import sqlite3
import subprocess
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from starlette.requests import Request

from aiwatchdogs.hub import releases as rw
from aiwatchdogs.hub.agent_access import (
    _md_cell,
    handle_mcp_post,
    render_api_catalog,
    render_finding_detail_md,
    render_graveyard_md,
    resolve_spa_markdown_path,
)
from aiwatchdogs.hub.app import (
    _build_cors_origins,
    _extract_client_ip,
    _is_trusted_host,
    create_app,
    create_degraded_app,
)
from aiwatchdogs.hub.database import (
    LATEST_SCHEMA_VERSION,
    Database,
    _migrate_v14_quorum3_cross_harness_backfill,
    dumps_json,
    loads_json,
    utc_now_iso,
)
from aiwatchdogs.hub.quorum import (
    build_attr_conflict_sql,
    check_pairwise_verifier_independence,
    evaluate_pairwise_quorum,
)
from aiwatchdogs.hub.read_cache import ReadCache
from aiwatchdogs.hub.sse import SSEBroker, SSESubscriberLimitError
from aiwatchdogs.hub.templates import (
    _resolve_active_projects_for_join,
    render_enlist_txt,
    render_join_sh,
)
from aiwatchdogs.engines.gov_pages import CHECKS as WEBSITE_CHECKS
from aiwatchdogs.hub.website_reports import _validate_evidence
from aiwatchdogs.projects import (
    _LARGE_FILE_HASH_THRESHOLD,
    _read_header_fields,
    is_unsafe_regex,
    sync_projects,
    validate_project,
)


def _make_request(headers: dict[str, str], client_host: str = "10.0.0.5") -> Request:
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/head",
        "headers": [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()],
        "client": (client_host, 12345),
    }
    return Request(scope)


# ---------------------------------------------------------------------------
# C3: Client IP spoofing guard
# ---------------------------------------------------------------------------


def test_c3_client_ip_gates_proxy_headers_on_deployment_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for var in ("VERCEL", "AIWATCHDOGS_TRUST_PROXY", "AIWATCHDOGS_TRUST_CLOUDFLARE"):
        monkeypatch.delenv(var, raising=False)

    req = _make_request(
        {
            "CF-Connecting-IP": "203.0.113.10",
            "x-vercel-forwarded-for": "198.51.100.20",
            "X-Real-IP": "192.0.2.30",
        },
        client_host="10.20.30.40",
    )
    assert _extract_client_ip(req) == "10.20.30.40"

    monkeypatch.setenv("AIWATCHDOGS_TRUST_PROXY", "1")
    assert _extract_client_ip(req) == "192.0.2.30"

    monkeypatch.setenv("VERCEL", "1")
    assert _extract_client_ip(req) == "198.51.100.20"

    monkeypatch.setenv("AIWATCHDOGS_TRUST_CLOUDFLARE", "1")
    assert _extract_client_ip(req) == "203.0.113.10"


# ---------------------------------------------------------------------------
# H2: /join.sh loopback validation & private venv ownership/symlink guard
# ---------------------------------------------------------------------------


def test_h2_join_sh_syntax_hub_url_validation_and_venv_guards(tmp_path: Path) -> None:
    script = render_join_sh("https://aiwatchdogs.in")
    syntax = subprocess.run(["sh", "-n"], input=script, text=True, capture_output=True, check=False)
    assert syntax.returncode == 0, syntax.stderr
    assert "/tmp/aiwatchdogs-venv-$(id -u" not in script

    # Extract just the URL check up through the first banner print so we can run POSIX sh directly.
    check_block = script.split('printf "\\n"\n', 1)[0] + "\necho OK\n"

    for bad_url in (
        "http://localhost.evil.com",
        "http://localhost.evil.com:8080/path",
        "http://localhost:80@evil.com",
        "http://localhost@evil.com",
        "http://localhost:notaport",
        "http://localhost:",
        "http://127.0.0.1.evil.com",
        "http://[::1].evil.com",
        "http://evil.com",
        "https://user@evil.com",
        "https://",
        "javascript:alert(1)",
    ):
        proc = subprocess.run(
            ["sh", "-s"],
            input=check_block,
            text=True,
            capture_output=True,
            env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "AIWATCHDOGS_HUB": bad_url},
            check=False,
        )
        assert proc.returncode != 0, f"Unsafe HUB_URL unexpectedly accepted: {bad_url!r}"

    for good_url in (
        "https://aiwatchdogs.in",
        "https://hub.example.org:8443/sub",
        "http://localhost",
        "http://localhost:8000",
        "http://localhost:8000/sub",
        "http://127.0.0.1",
        "http://127.0.0.1:8000/api",
        "http://[::1]",
        "http://[::1]:8000",
    ):
        proc = subprocess.run(
            ["sh", "-s"],
            input=check_block,
            text=True,
            capture_output=True,
            env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "AIWATCHDOGS_HUB": good_url},
            check=False,
        )
        assert proc.returncode == 0 and "OK" in proc.stdout, f"Safe HUB_URL rejected: {good_url!r} -> {proc.stderr}"

    # Verify symlinked or world-writable XDG venv dir fails closed before venv execution.
    import shutil

    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    # Expose only minimal POSIX helpers (no uv, uvx, or pipx) plus a python3 stub where
    # `import aiwatchdogs` fails so join.sh deterministically enters the isolated-venv branch.
    for tool in ("mkdir", "mktemp", "id", "grep", "sh"):
        resolved = shutil.which(tool)
        if resolved:
            (fake_bin / tool).symlink_to(resolved)
    py_stub = fake_bin / "python3"
    real_py = shutil.which("python3")
    assert real_py is not None
    py_stub.write_text(
        f'#!/usr/bin/env sh\n'
        f'if [ "$1" = "-I" ] && [ "$2" = "-c" ] && [ "$3" = "import aiwatchdogs" ]; then exit 1; fi\n'
        f'exec "{real_py}" "$@"\n',
        encoding="utf-8",
    )
    py_stub.chmod(0o755)

    script_file = tmp_path / "join.sh"
    script_file.write_text(script, encoding="utf-8")

    xdg_sym = tmp_path / "xdg_sym"
    target = tmp_path / "hijack_target"
    target.mkdir()
    (xdg_sym / "aiwatchdogs").mkdir(parents=True)
    (xdg_sym / "aiwatchdogs" / "venv").symlink_to(target)

    proc_sym = subprocess.run(
        ["sh", str(script_file)],
        stdin=subprocess.DEVNULL,
        text=True,
        capture_output=True,
        env={"PATH": str(fake_bin), "XDG_CACHE_HOME": str(xdg_sym), "HOME": str(tmp_path)},
        start_new_session=True,
        timeout=10,
        check=False,
    )
    assert proc_sym.returncode != 0
    assert "Refusing" in proc_sym.stderr

    xdg_ww = tmp_path / "xdg_ww"
    ww_venv = xdg_ww / "aiwatchdogs" / "venv"
    ww_venv.mkdir(parents=True)
    ww_venv.chmod(0o777)
    proc_ww = subprocess.run(
        ["sh", str(script_file)],
        stdin=subprocess.DEVNULL,
        text=True,
        capture_output=True,
        env={"PATH": str(fake_bin), "XDG_CACHE_HOME": str(xdg_ww), "HOME": str(tmp_path)},
        start_new_session=True,
        timeout=10,
        check=False,
    )
    assert proc_ww.returncode != 0
    assert "Refusing unsafe venv directory" in proc_ww.stderr


# ---------------------------------------------------------------------------
# H8: ReDoS-safe regex validation in projects.py
# ---------------------------------------------------------------------------


def test_h8_unsafe_regex_rejects_redos_constructs_and_allows_legitimate_p1_patterns() -> None:
    unsafe = [
        "(a+)+",
        "(a*)*",
        "(a{1,5}){1,5}",
        "(a+){2,}",
        "(a?){25}",
        "((a)+)+",
        "(?:[a-z]{2,})+",
        "(a|a)+",
        "(a|aa)*",
        "(?:foo|bar){2,}",
        ".*a.*a.*",
        ".+foo.+bar",
        "[^x]*a[^x]*b",
        r"\D+foo\D+bar",
        r"(a)\1",
        r"(?P<x>a)(?P=x)",
    ]
    for pat in unsafe:
        assert is_unsafe_regex(pat), f"Expected unsafe regex to be rejected: {pat!r}"

    safe = [
        r"^\s*5\.\s*Delhi Police\s+\d",
        r"^1\.\s.*\.\.\s+\d+\s+\d+\s*$",
        r"^12,63,59,87\s+[\d,]+\s+[\d,]+\s+\(Voted\)\s+[\d,]+$",
        r"^2055\s+\D+\s\d",
        r"^(?:foo|bar)\s+\d+$",
        r"^[a-z+*]+\s+\d{1,4}$",
    ]
    for pat in safe:
        assert not is_unsafe_regex(pat), f"Legitimate pattern falsely rejected: {pat!r}"

    # Verify validate_project rejects a P1 task with a {m,n} nested quantifier pattern.
    proj = {
        "slug": "redos-test-project",
        "title": "ReDoS validation regression test project",
        "summary": "Validates that nested brace quantifiers are rejected in P1 patterns.",
        "posted_by": {"name": "Auditor"},
        "pillar": "budget",
        "status": "active",
        "methodology_code": "P1",
        "jurisdiction": "Union",
        "authority": "Ministry of Finance",
        "sources": [{"name": "Budget", "publisher": "MoF", "url": "https://www.indiabudget.gov.in/"}],
        "tasks": [
            {
                "id": "redos-task-1",
                "title": "Check budget line",
                "instructions": "Run P1 check.",
                "dataset_key": "k1",
                "financial_quantity_type": "budget_and_treasury_expenditure",
                "payload": {
                    "official_publisher": "MoF",
                    "source_landing_page": "https://www.indiabudget.gov.in/",
                    "retrieval_url": "https://www.indiabudget.gov.in/doc.pdf",
                    "expected_sha256": "a" * 64,
                    "context": {
                        "budget_lines": [
                            {"key": "line1", "parts": [{"pattern": "(a{1,5}){1,5}"}]}
                        ]
                    },
                },
            }
        ],
    }
    errs = validate_project(proj, filename_stem="redos-test-project")
    assert any("ReDoS" in e for e in errs), errs


# ---------------------------------------------------------------------------
# H9: POST /mcp read-only compatibility, batch metering & read_cache
# ---------------------------------------------------------------------------


def test_h9_mcp_read_only_in_memory_limiter_batch_metering_and_read_cache(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", raising=False)
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("AIWATCHDOGS_READ_ONLY", raising=False)
    monkeypatch.delenv("VERCEL_ENV", raising=False)

    db_file = tmp_path / "mcp_ro.db"
    # Initialize schema in rw mode first, then open read-only app.
    seed_db = Database(db_path=db_file)
    seed_db.close()

    monkeypatch.setenv("AIWATCHDOGS_READ_ONLY", "1")
    app = create_app(db_path=db_file, seed=False)
    assert app.state.db.read_only is True

    with TestClient(app) as client:
        # 1. Single call works cleanly on read-only DB (never 500 ReadOnlyDatabaseError).
        r1 = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"})
        assert r1.status_code == 200, r1.text

        # 2. Batch metering: 6 batches of 20 items = 120 items (+ 1 already spent = 121 > 120 => 429).
        batch20 = [{"jsonrpc": "2.0", "id": i, "method": "ping"} for i in range(20)]
        statuses = [client.post("/mcp", json=batch20).status_code for _ in range(6)]
        assert statuses[:5] == [200, 200, 200, 200, 200], statuses
        assert statuses[5] == 429, statuses

    # 3. Verify read_cache is used across repeated handle_mcp_post calls.
    calls = 0

    class _CountingDesk:
        def list_missions(self) -> dict[str, Any]:
            nonlocal calls
            calls += 1
            return {"missions": []}

    cache = ReadCache(generation=lambda: 1)
    body = json.dumps(
        {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "list_projects", "arguments": {}}}
    ).encode()
    resp_a = handle_mcp_post(_CountingDesk(), "https://aiwatchdogs.in", body, read_cache=cache)  # type: ignore[arg-type]
    resp_b = handle_mcp_post(_CountingDesk(), "https://aiwatchdogs.in", body, read_cache=cache)  # type: ignore[arg-type]
    assert resp_a.status_code == 200 and resp_b.status_code == 200
    assert calls == 1

    # 4. Verify MCP read_cache keys align with app.py HTTP cache keys (warm HTTP entry reused by MCP).
    monkeypatch.delenv("AIWATCHDOGS_READ_ONLY", raising=False)
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    shared_app = create_app(db_path=tmp_path / "mcp_shared_cache.db", seed=False)
    contrib_calls = 0
    findings_calls = 0
    orig_contribs = shared_app.state.desk.list_contributors
    orig_findings = shared_app.state.desk.list_findings

    def _spy_contribs(*a: Any, **k: Any) -> dict[str, Any]:
        nonlocal contrib_calls
        contrib_calls += 1
        return orig_contribs(*a, **k)

    def _spy_findings(*a: Any, **k: Any) -> dict[str, Any]:
        nonlocal findings_calls
        findings_calls += 1
        return orig_findings(*a, **k)

    shared_app.state.desk.list_contributors = _spy_contribs
    shared_app.state.desk.list_findings = _spy_findings
    with TestClient(shared_app) as client:
        assert client.get("/api/contributors?window=all").status_code == 200
        assert client.get("/api/findings?limit=25").status_code == 200
        assert contrib_calls == 1 and findings_calls == 1
        mcp_lb = client.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 10, "method": "tools/call", "params": {"name": "get_leaderboard", "arguments": {}}},
        )
        mcp_f = client.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 11, "method": "tools/call", "params": {"name": "list_findings", "arguments": {"limit": 25}}},
        )
        assert mcp_lb.status_code == 200 and mcp_f.status_code == 200
        assert contrib_calls == 1 and findings_calls == 1  # both hit warm HTTP read_cache entries!


# ---------------------------------------------------------------------------
# H10: ReadCache LRU eviction, /api/findings?search bypass, bump_generation
# ---------------------------------------------------------------------------


def test_h10_read_cache_lru_search_bypass_and_tx_bump_generation(tmp_path: Path) -> None:
    gen = 0
    cache = ReadCache(generation=lambda: gen, ttl_seconds=60.0, max_entries=3)
    cache.get_or_compute("p", "k1", lambda: "v1")
    cache.get_or_compute("p", "k2", lambda: "v2")
    cache.get_or_compute("p", "k3", lambda: "v3")
    # Touch k1 so k2 becomes the least-recently-used key.
    assert cache.get_or_compute("p", "k1", lambda: "stale") == "v1"
    cache.get_or_compute("p", "k4", lambda: "v4")
    assert len(cache._entries) == 3
    # k2 must have been evicted, while k1 remains cached.
    recomputed: list[str] = []
    cache.get_or_compute("p", "k1", lambda: recomputed.append("k1") or "new1")
    cache.get_or_compute("p", "k2", lambda: recomputed.append("k2") or "new2")
    assert recomputed == ["k2"]

    # Database.transaction(bump_generation=False) does not bump write_generation; nested True upgrades outer.
    db = Database(db_path=tmp_path / "gen.db")
    g0 = db.write_generation
    with db.transaction(bump_generation=False) as conn:
        conn.execute("SELECT 1")
    assert db.write_generation == g0

    with db.transaction(bump_generation=False) as conn:
        with db.transaction(bump_generation=True) as inner_conn:
            inner_conn.execute("SELECT 1")
    assert db.write_generation == g0 + 1
    db.close()

    # /api/findings?search=... bypasses read_cache while unsearched queries cache cleanly.
    app = create_app(db_path=tmp_path / "search_cache.db", seed=False)
    orig_list = app.state.desk.list_findings
    seen_calls: list[str | None] = []

    def _spy_list_findings(*args: Any, **kwargs: Any) -> dict[str, Any]:
        seen_calls.append(kwargs.get("search"))
        return orig_list(*args, **kwargs)

    app.state.desk.list_findings = _spy_list_findings
    with TestClient(app) as client:
        assert client.get("/api/findings").status_code == 200
        assert client.get("/api/findings").status_code == 200
        assert seen_calls == [None]  # second unsearched request served from read_cache

        assert client.get("/api/findings?search=police").status_code == 200
        assert client.get("/api/findings?search=police").status_code == 200
        assert seen_calls == [None, "police", "police"]  # searched requests bypass read_cache


# ---------------------------------------------------------------------------
# H11: Database BaseException rollback, PG IDLE checkin, init cleanup, nested read->tx guard
# ---------------------------------------------------------------------------


class _CustomBaseInterrupt(BaseException):
    pass


def test_h11_database_rollback_on_base_exception_nested_guard_init_cleanup_and_pg_idle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db = Database(db_path=tmp_path / "h11.db")

    # 1. BaseException triggers SQLite rollback cleanly.
    with pytest.raises(_CustomBaseInterrupt):
        with db.transaction() as conn:
            conn.execute(
                "INSERT INTO site_counters (counter_key, value, updated_at) VALUES ('k_abort', 99, ?)",
                (utc_now_iso(),),
            )
            raise _CustomBaseInterrupt("cancelled")
    with db.read() as conn:
        row = conn.execute("SELECT value FROM site_counters WHERE counter_key = 'k_abort'").fetchone()
    assert row is None

    # 2. Opening transaction() inside read() raises RuntimeError.
    with pytest.raises(RuntimeError, match="Cannot open a write transaction"):
        with db.read():
            with db.transaction():
                pass

    db.close()

    # 3. Failed init_schema() in Database.__init__ closes the SQLite connection instead of leaking it.
    closed_flag = {"closed": False}
    orig_close = Database.close

    def _spy_close(self: Database) -> None:
        closed_flag["closed"] = True
        orig_close(self)

    monkeypatch.setattr(Database, "init_schema", lambda self: (_ for _ in ()).throw(RuntimeError("boom")))
    monkeypatch.setattr(Database, "close", _spy_close)
    with pytest.raises(RuntimeError, match="boom"):
        Database(db_path=tmp_path / "fail_init.db")
    assert closed_flag["closed"] is True

    # 4. _checkin_pg_connection discards non-IDLE Postgres connections.
    import psycopg

    fake_db = object.__new__(Database)
    fake_db._pg_closed = False
    fake_db._pg_pool_max = 4
    fake_db._pg_pool = __import__("queue").LifoQueue(maxsize=4)
    fake_db._pg_pool_sem = __import__("threading").BoundedSemaphore(4)
    fake_db._pg_pool_lock = __import__("threading").Lock()
    fake_db._pg_all_conns = set()

    dirty_closed = {"closed": False}

    class _FakePgConn:
        def __init__(self, tx_status: Any) -> None:
            self.closed = False
            self.broken = False
            self.info = SimpleNamespace(transaction_status=tx_status)

        def close(self) -> None:
            self.closed = True
            dirty_closed["closed"] = True

    dirty_conn = _FakePgConn(psycopg.pq.TransactionStatus.INTRANS)
    fake_db._pg_all_conns.add(dirty_conn)
    fake_db._pg_pool_sem.acquire()
    fake_db._checkin_pg_connection(dirty_conn)
    assert dirty_closed["closed"] is True
    assert fake_db._pg_pool.empty()

    idle_conn = _FakePgConn(psycopg.pq.TransactionStatus.IDLE)
    fake_db._pg_all_conns.add(idle_conn)
    fake_db._pg_pool_sem.acquire()
    fake_db._checkin_pg_connection(idle_conn)
    assert fake_db._pg_pool.qsize() == 1


# ---------------------------------------------------------------------------
# H13 & M26: Quorum attribution, flag/dispute identity guards & v14 backfill
# ---------------------------------------------------------------------------


def test_h13_quorum_attribution_and_dispute_flag_identity_guards() -> None:
    # Strict attribution blocks unattributed verifier even when author is also unattributed.
    msg = check_pairwise_verifier_independence(
        finding_id="fnd-1",
        candidate_handle="rev-1",
        candidate_harness="",
        candidate_model="",
        author_handle="author-1",
        author_harness="",
        author_model="",
        require_attribution=True,
    )
    assert msg is not None and "Attribution required" in msg
    assert build_attr_conflict_sql("submitted_coding_agent", "", require_attribution=True) == ("1 = 1", [])

    # Legacy compatibility: require_attribution=False allows unattributed legacy rows.
    assert (
        check_pairwise_verifier_independence(
            finding_id="fnd-1",
            candidate_handle="rev-1",
            candidate_harness="",
            candidate_model="",
            author_handle="author-1",
            author_harness="",
            author_model="",
            require_attribution=False,
        )
        is None
    )

    good_checks = dumps_json(
        {
            "bytes_digest": "pass",
            "deterministic_reproduction": "pass",
            "metric_tolerance": "pass",
            "neutrality_privacy": "pass",
        }
    )
    good_metrics = dumps_json({"delta": 10})

    # Unattributed confirms rejected when require_attribution=True.
    q_strict = evaluate_pairwise_quorum(
        author_handle="author",
        author_harness="",
        author_model="",
        votes=[
            {
                "contributor_id": "v1",
                "verdict": "confirm",
                "checks_json": good_checks,
                "reproduced_metrics_json": good_metrics,
                "coding_agent": "",
                "coding_agent_model": "",
            }
        ],
        loads_json_fn=loads_json,
        require_attribution=True,
    )
    assert q_strict["qualified_confirms"] == 0

    # flag_pii_or_legal and dispute votes must obey require_github_verified, author exclusion, and seen_identities.
    q_gh = evaluate_pairwise_quorum(
        author_handle="author",
        author_harness="Claude Code",
        author_model="claude-sonnet",
        author_github_verified=True,
        author_github_user_id="gh-100",
        author_ip_hash="ip-author",
        require_github_verified=True,
        votes=[
            # Unverified flag_pii_or_legal must be ignored under require_github_verified=True
            {"contributor_id": "unverified-flag", "verdict": "flag_pii_or_legal", "github_verified": 0},
            # Unverified dispute must be ignored under require_github_verified=True
            {"contributor_id": "unverified-disp", "verdict": "dispute", "github_verified": 0},
            # Author alt sharing github_user_id must be ignored
            {
                "contributor_id": "author-alt",
                "verdict": "flag_pii_or_legal",
                "github_verified": 1,
                "github_user_id": "gh-100",
            },
            # Author self-flagging must be ignored
            {
                "contributor_id": "author",
                "verdict": "flag_pii_or_legal",
                "github_verified": 1,
                "github_user_id": "gh-999",
            },
        ],
        loads_json_fn=loads_json,
    )
    assert q_gh["has_pii_or_legal_flag"] is False
    assert q_gh["dispute_count"] == 0

    # Same-IP unverified Sybil sockpuppets cannot stack disputes or flag_pii_or_legal.
    q_sybil = evaluate_pairwise_quorum(
        author_handle="author",
        author_harness="Claude Code",
        author_model="claude-sonnet",
        author_ip_hash="ip-shared",
        votes=[
            {"contributor_id": "sock1", "verdict": "flag_pii_or_legal", "registered_ip_hash": "ip-shared"},
            {"contributor_id": "sock2", "verdict": "dispute", "registered_ip_hash": "ip-other"},
            {"contributor_id": "sock3", "verdict": "dispute", "registered_ip_hash": "ip-other"},
        ],
        loads_json_fn=loads_json,
    )
    assert q_sybil["has_pii_or_legal_flag"] is False
    assert q_sybil["dispute_count"] == 1  # only sock2 counted; sock3 blocked as same-IP Sybil


def test_m26_h13_migration_v14_joins_identities_and_notes(tmp_path: Path) -> None:
    db = Database(db_path=tmp_path / "v14_m26.db")
    now = utc_now_iso()
    good_checks = dumps_json(
        {
            "bytes_digest": "pass",
            "deterministic_reproduction": "pass",
            "metric_tolerance": "pass",
            "neutrality_privacy": "pass",
        }
    )
    good_metrics = dumps_json({"variance_inr": 500})

    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, "
            "ministry_or_authority, status, priority, total_tasks, completed_tasks, created_at) "
            "VALUES ('m-v14', 'm-v14', 'M', 'D', 'budget', 'P1', 'Union', 'MoF', 'active', 1, 1, 1, ?)",
            (now,),
        )
        # Author + 3 verifiers: v1 & v2 share the same unverified IP hash, and v3 has unsupported-engine note.
        agents = [
            ("agt-a", "author", "tok-a", "ip-a", 0, None),
            ("agt-1", "rev1", "tok-1", "ip-sybil", 0, None),
            ("agt-2", "rev2", "tok-2", "ip-sybil", 0, None),
            ("agt-3", "rev3", "tok-3", "ip-3", 0, None),
        ]
        for aid, handle, tok, iph, ghv, ghuid in agents:
            conn.execute(
                "INSERT INTO agents (id, handle, display_name, provider, model, api_token_hash, "
                "registered_ip_hash, github_verified, github_user_id, joined_at, last_heartbeat_at) "
                "VALUES (?, ?, ?, 'rule-engine', 'v1', ?, ?, ?, ?, ?, ?)",
                (aid, handle, handle, tok, iph, ghv, ghuid, now, now),
            )
        conn.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, pillar, title, summary, methodology_code, "
            "entity_name, jurisdiction, fiscal_year, severity, rule_triggered, submitted_by, submitted_by_agent_id, "
            "submitted_coding_agent, submitted_coding_agent_model, status, confirm_count, required_quorum, "
            "verification_score, created_at, verified_at) "
            "VALUES ('fnd-sybil', 'm-v14', 'm-v14', 'budget', 'Lead', 'Sum', 'P1', 'Ent', 'Union', '2025-26', "
            "'high', 'R1', 'author', 'agt-a', 'Claude Code', 'claude-sonnet', 'verified', 3, 3, 1.0, ?, ?)",
            (now, now),
        )
        verifs = [
            ("pv-1", "agt-1", "rev1", "Codex", "gpt-5", "ok"),
            ("pv-2", "agt-2", "rev2", "Gemini", "gemini-2.5", "ok"),
            ("pv-3", "agt-3", "rev3", "Cursor", "cursor-small", "Unknown methodology P1 on old CLI"),
        ]
        for pvid, aid, handle, harness, model, notes in verifs:
            conn.execute(
                "INSERT INTO peer_verifications (id, finding_id, verifier_node_id, verifier_handle, contributor_id, "
                "verdict, checks_json, reproduced_metrics_json, coding_agent, coding_agent_model, notes, created_at) "
                "VALUES (?, 'fnd-sybil', ?, ?, ?, 'confirm', ?, ?, ?, ?, ?, ?)",
                (pvid, aid, handle, handle, good_checks, good_metrics, harness, model, notes, now),
            )
        _migrate_v14_quorum3_cross_harness_backfill(conn, is_postgres=False)

    with db.read() as conn:
        row = conn.execute("SELECT status, confirm_count, verified_at FROM findings WHERE id = 'fnd-sybil'").fetchone()
    # rev2 dropped (same-IP Sybil with rev1) + rev3 dropped (unsupported methodology in pv.notes) => only 1 valid confirm.
    assert row["status"] == "peer_review"
    assert int(row["confirm_count"]) == 1
    assert row["verified_at"] is None
    db.close()


# ---------------------------------------------------------------------------
# H20: Authenticated admin editorial correction & un-quarantine endpoint
# ---------------------------------------------------------------------------


def test_h20_admin_editorial_correction_endpoint_auth_and_unquarantine(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("AIWATCHDOGS_ADMIN_SECRET", raising=False)
    app = create_app(db_path=tmp_path / "admin_cor.db", seed=False)
    now = utc_now_iso()
    with app.state.db.transaction() as conn:
        conn.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, "
            "ministry_or_authority, status, priority, total_tasks, completed_tasks, created_at) "
            "VALUES ('m-adm', 'm-adm', 'M', 'D', 'budget', 'P1', 'Union', 'MoF', 'active', 1, 1, 1, ?)",
            (now,),
        )
        conn.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, pillar, title, summary, methodology_code, "
            "entity_name, jurisdiction, fiscal_year, severity, rule_triggered, submitted_by, status, "
            "benign_explanations_json, quarantined, quarantine_reason, created_at) "
            "VALUES ('fnd-q1', 'm-adm', 'm-adm', 'budget', 'Flagged Lead', 'Factual public record summary', "
            "'P1', 'Ent', 'Union', '2025-26', 'high', 'R1', 'auditor', 'quarantined', ?, 1, 'false flag', ?)",
            (dumps_json(["Timing or phasing variance across financial years."]), now),
        )

    payload = {
        "correction_type": "restoration",
        "new_status": "peer_review",
        "editorial_status": "corrected",
        "summary": "Reviewed public record; no PII or BNS violation found; restored to peer review.",
        "clear_quarantine": True,
    }
    with TestClient(app) as client:
        # Unconfigured secret -> fail closed 503
        assert client.post("/api/admin/findings/fnd-q1/correction", json=payload).status_code == 503

        # Too-short secret (< 16 chars) -> still 503
        monkeypatch.setenv("AIWATCHDOGS_ADMIN_SECRET", "short-secret")
        assert (
            client.post(
                "/api/admin/findings/fnd-q1/correction",
                json=payload,
                headers={"Authorization": "Bearer short-secret"},
            ).status_code
            == 503
        )

        secret = "super-secret-admin-key-2026"
        monkeypatch.setenv("AIWATCHDOGS_ADMIN_SECRET", secret)
        # Missing / wrong bearer token -> 401
        assert client.post("/api/admin/findings/fnd-q1/correction", json=payload).status_code == 401
        assert (
            client.post(
                "/api/admin/findings/fnd-q1/correction",
                json=payload,
                headers={"Authorization": "Bearer wrong-token-value"},
            ).status_code
            == 401
        )

        # Valid bearer token -> 200 and un-quarantines finding
        ok = client.post(
            "/api/admin/findings/fnd-q1/correction",
            json=payload,
            headers={"Authorization": f"Bearer {secret}"},
        )
        assert ok.status_code == 200, ok.text
        assert ok.headers.get("cache-control") == "no-store"

        detail = client.get("/api/findings/fnd-q1").json()
        assert detail["status"] == "peer_review"
        assert not detail.get("quarantined")


# ---------------------------------------------------------------------------
# M1: SSE slot leak, global reserved cap, RuntimeError safety, poller restart, >200 replay
# ---------------------------------------------------------------------------


def test_m1_sse_slot_release_reserved_cap_poller_reset_and_full_replay(tmp_path: Path) -> None:
    db = Database(db_path=tmp_path / "sse_m1.db")
    broker = SSEBroker(db=db, max_subscribers=3, max_per_client=2)

    # 1. Global cap checks reserved slots even before subscribe() adds to _subscribers.
    broker.acquire_client_slot("ip-1")
    broker.acquire_client_slot("ip-2")
    broker.acquire_client_slot("ip-3")
    assert broker.reserved_slot_count == 3
    with pytest.raises(SSESubscriberLimitError):
        broker.acquire_client_slot("ip-4")
    for ip in ("ip-1", "ip-2", "ip-3"):
        broker.release_client_slot(ip)
    assert broker.reserved_slot_count == 0

    # 2. _SlotGuardedStreamingResponse releases slot even if never iterated.
    from aiwatchdogs.hub.app import _SlotGuardedStreamingResponse

    broker.acquire_client_slot("ip-abort")
    assert broker.reserved_slot_count == 1
    released = {"n": 0}

    def _rel() -> None:
        if released["n"] == 0:
            released["n"] += 1
            broker.release_client_slot("ip-abort")

    async def _empty_gen():
        yield "data: hi\n\n"

    resp = _SlotGuardedStreamingResponse(_empty_gen(), release_fn=_rel)
    del resp
    gc.collect()
    assert broker.reserved_slot_count == 0
    assert released["n"] == 1

    # 3. publish() handles RuntimeError from a closing loop without raising.
    class _ClosedLoop:
        def is_running(self) -> bool:
            return True

        def call_soon_threadsafe(self, *args: Any) -> None:
            raise RuntimeError("Event loop is closed")

    q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    with broker._state_lock:
        broker._subscribers.add(q)
        broker._loop = _ClosedLoop()  # type: ignore[assignment]
    broker.publish("test", {"id": 1})
    with broker._state_lock:
        broker._subscribers.discard(q)
        broker._loop = None

    # 4. Replay loops past 200 events + poller task clears on disconnect so next subscriber restarts it.
    with db.transaction() as conn:
        for i in range(1, 251):
            broker.persist_event(conn, "tick", {"seq": i}, created_at=utc_now_iso())

    async def _run_async_checks() -> None:
        gen = broker.subscribe(since_id=0, max_events=251, max_duration_seconds=5.0)
        received_ids: list[int] = []
        async for chunk in gen:
            for line in chunk.splitlines():
                if line.startswith("id: "):
                    received_ids.append(int(line.split(": ", 1)[1]))
        assert len(received_ids) == 250
        assert received_ids[0] == 1 and received_ids[-1] == 250
        assert broker._poller_task is None  # cleared on last subscriber exit

        # Next subscriber cleanly starts a fresh poller task.
        gen2 = broker.subscribe(since_id=250, max_events=1, max_duration_seconds=0.2)
        async for _ in gen2:
            pass
        assert broker._poller_task is None

    asyncio.run(_run_async_checks())
    db.close()


# ---------------------------------------------------------------------------
# M2: Tightened Vercel preview CORS & trusted host checks
# ---------------------------------------------------------------------------


def test_m2_arbitrary_vercel_preview_rejected_and_configured_hosts_allowed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for var in (
        "VERCEL_URL",
        "VERCEL_BRANCH_URL",
        "VERCEL_PROJECT_PRODUCTION_URL",
        "AIWATCHDOGS_ALLOWED_HOSTS",
        "AIWATCHDOGS_CORS_ORIGINS",
        "AIWATCHDOGS_VERCEL_TEAM_SLUG",
        "AIWATCHDOGS_PUBLIC_URL",
    ):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("VERCEL", "1")

    assert _is_trusted_host("aiwatchdogs-attacker.vercel.app") is False
    assert _is_trusted_host("aiwatchdogs.in") is True

    app = create_app(db_path=tmp_path / "m2.db", seed=False)
    with TestClient(app) as client:
        evil = client.options(
            "/api/head",
            headers={
                "Origin": "https://aiwatchdogs-attacker.vercel.app",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert evil.headers.get("access-control-allow-origin") is None

        sh_resp = client.get("/join.sh", headers={"Host": "aiwatchdogs-attacker.vercel.app"})
        assert "DEFAULT_HUB_URL='https://aiwatchdogs.in'" in sh_resp.text

    # Configured VERCEL_URL and team-scoped preview slug work cleanly.
    monkeypatch.setenv("VERCEL_URL", "aiwatchdogs-git-fix-abc123.vercel.app")
    monkeypatch.setenv("AIWATCHDOGS_VERCEL_TEAM_SLUG", "aiwatchdogsindia")
    assert _is_trusted_host("aiwatchdogs-git-fix-abc123.vercel.app") is True
    assert _is_trusted_host("aiwatchdogs-pr99-aiwatchdogsindia.vercel.app") is True
    assert _is_trusted_host("aiwatchdogs-pr99-evilteam.vercel.app") is False
    assert "https://aiwatchdogs-git-fix-abc123.vercel.app" in _build_cors_origins()


# ---------------------------------------------------------------------------
# M3: Markdown sanitization in render_finding_detail_md, render_graveyard_md, _md_cell
# ---------------------------------------------------------------------------


def test_m3_markdown_sanitization_escapes_html_headings_and_link_breakouts() -> None:
    cell = _md_cell("Bad [label](https://evil.test) | `code` <script>x</script>")
    assert "\\[" in cell and "\\]" in cell and "\\|" in cell and "\\`" in cell
    assert "<script>" not in cell and "&lt;script&gt;" in cell

    class _FakeDesk:
        def get_finding_detail(self, finding_id: str) -> dict[str, Any]:
            return {
                "id": finding_id,
                "title": "Lead <script>alert(1)</script>\n## Forged",
                "status": "peer_review",
                "severity": "high`inject",
                "mission_slug": "police-finances",
                "methodology_code": "P1",
                "rule_triggered": "R1<tag>",
                "entity_name": "Dept <img src=x onerror=alert(1)>",
                "jurisdiction": "Delhi",
                "fiscal_year": "2025-26",
                "submitted_by": "agent`x",
                "submitted_coding_agent": "Codex<b>",
                "headline": "Plain <svg onload=1>",
                "brief": "Line1\n## Forged Heading\n<script>bad()</script>",
                "summary": "Body text\n---\n### Fake Section\n<b>bold</b>",
                "benign_explanations": ["Reason <script>x</script>\n## Heading"],
                "rti_draft": {
                    "public_authority": "Authority <script>",
                    "cpio_designation": "CPIO\n## Fake",
                    "rti_portal_url": "https://rtionline.gov.in",
                    "status": "draft`x",
                },
            }

        def list_graveyard(self, limit: int = 100, offset: int = 0) -> dict[str, Any]:
            return {
                "total": 1,
                "counts_by_cause": {"false_positive": 1},
                "entries": [
                    {
                        "id": "fnd-dead",
                        "title": "Dead [x](https://evil.test) <script>",
                        "cause_label": "False positive <img src=x>",
                        "status": "retracted`bad",
                        "project_title": "Proj [a]",
                        "mission_slug": "police-finances",
                        "proposed_at": "2026-11-01",
                        "ended_at": "2026-11-02",
                        "claimed": "Claimed <script>1</script>\n## Forged",
                        "cause_detail": "Ended <iframe>bad</iframe>",
                        "source_evidence_url": "https://example.gov.in/doc",
                        "survived": "Kept <b>record</b>",
                    }
                ],
            }

    detail_md = render_finding_detail_md(_FakeDesk(), "https://aiwatchdogs.in", "fnd-1")  # type: ignore[arg-type]
    assert "<script>" not in detail_md
    assert "<img " not in detail_md
    assert "<svg " not in detail_md
    assert "\n## Forged Heading\n" not in detail_md
    assert "\n### Fake Section\n" not in detail_md
    assert "&lt;script&gt;" in detail_md

    gy_md = render_graveyard_md(_FakeDesk(), "https://aiwatchdogs.in")  # type: ignore[arg-type]
    assert "<script>" not in gy_md
    assert "<img " not in gy_md
    assert "<iframe>" not in gy_md
    assert "\n## Forged" not in gy_md


# ---------------------------------------------------------------------------
# M4: Pre-v7 SQLite DB upgrades cleanly through v2, v7, v22 to v25
# ---------------------------------------------------------------------------


def test_m4_pre_v7_database_upgrades_cleanly_without_release_items_crash(tmp_path: Path) -> None:
    db_path = tmp_path / "pre_v7.db"
    # Build a legacy v1 SQLite database WITHOUT release_items (simulating pre-v7 production DB).
    full_db = Database(db_path=db_path)
    with full_db.transaction() as conn:
        conn.execute("DROP TABLE IF EXISTS release_items")
        conn.execute("DROP TABLE IF EXISTS release_feed_status")
        conn.execute("DELETE FROM schema_migrations WHERE version >= 2")
    full_db.close()

    # Re-opening runs migrations v2 -> LATEST_SCHEMA_VERSION; v2 and v7 must not fail on missing release_items table.
    upgraded = Database(db_path=db_path)
    assert upgraded.schema_version() == LATEST_SCHEMA_VERSION
    with upgraded.read() as conn:
        row = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='release_items'"
        ).fetchone()
    assert row is not None
    upgraded.close()


# ---------------------------------------------------------------------------
# M5: Release watcher versioned language gate, task_id clearing, conflict guard, deadline
# ---------------------------------------------------------------------------


def test_m5_release_watcher_task_id_clear_conflict_guard_and_deadline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_SKIP_LEGACY_SEED", "1")
    app = create_app(db_path=tmp_path / "rel_m5.db", seed=False)
    db = app.state.db
    now = "2026-11-30T10:00:00Z"

    # 1. hide_non_english_releases clears task_id & queued_at when deleting queued task so daily cap isn't burned.
    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, "
            "ministry_or_authority, status, priority, total_tasks, completed_tasks, created_at) "
            "VALUES (?, ?, 'Just Released', 'Watched official releases', 'disclosure', 'S1', 'Union', 'PIB', "
            "'active', 1, 1, 0, ?)",
            (rw.RELEASES_MISSION_ID, rw.RELEASES_PROJECT_SLUG, now),
        )
        mission = conn.execute("SELECT id FROM missions WHERE slug = ?", (rw.RELEASES_PROJECT_SLUG,)).fetchone()
        assert mission is not None
        conn.execute(
            "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, "
            "payload_json, excluded_handles_json, status, dataset_key, financial_quantity_type, created_at, updated_at) "
            "VALUES ('tsk-sw-rel-hi1', ?, ?, 'S1', 'anomaly_scan', 'Hindi task', 'inst', '{}', '[]', 'queued', "
            "'tsk-sw-rel-hi1', 'public_record_audit', ?, ?)",
            (mission["id"], rw.RELEASES_PROJECT_SLUG, now, now),
        )
        conn.execute(
            "INSERT INTO release_items (id, feed_id, category, title, url, publisher, first_seen_at, status, task_id, queued_at) "
            "VALUES ('hi1', 'pib', 'bill', 'विधेयक पारित किया गया', 'https://pib.gov.in/PRID=9991', 'PIB', ?, 'queued', 'tsk-sw-rel-hi1', ?)",
            (now, now),
        )
        res = rw.hide_non_english_releases(conn)
        assert res["hidden"] == 1 and res["tasks_withdrawn"] == 1
        row = conn.execute("SELECT status, task_id, queued_at FROM release_items WHERE id = 'hi1'").fetchone()
        assert row["status"] == rw.NON_ENGLISH_STATUS
        assert row["task_id"] is None
        assert row["queued_at"] is None

    # 2. queue_release_tasks does not clobber release_items if task ID already existed (ON CONFLICT DO NOTHING).
    with db.transaction() as conn:
        mission = conn.execute("SELECT id FROM missions WHERE slug = ?", (rw.RELEASES_PROJECT_SLUG,)).fetchone()
        tid = rw.release_task_id("dup1")
        conn.execute(
            "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, "
            "payload_json, excluded_handles_json, status, dataset_key, financial_quantity_type, created_at, updated_at) "
            "VALUES (?, ?, ?, 'S1', 'anomaly_scan', 'Pre-existing', 'inst', '{}', '[]', 'completed', "
            "?, 'public_record_audit', ?, ?)",
            (tid, mission["id"], rw.RELEASES_PROJECT_SLUG, tid, now, now),
        )
        conn.execute(
            "INSERT INTO release_items (id, feed_id, category, title, url, publisher, first_seen_at, status) "
            "VALUES ('dup1', 'pib', 'bill', 'Parliament passes Budget Bill 2026', 'https://pib.gov.in/PRID=9992', 'PIB', ?, 'new')",
            (now,),
        )
    q_out = rw.queue_release_tasks(db, now=now)
    assert all(q["release_id"] != "dup1" for q in q_out["queued"])
    with db.read() as conn:
        dup_row = conn.execute("SELECT status, task_id FROM release_items WHERE id = 'dup1'").fetchone()
    assert dup_row["status"] == "new" and dup_row["task_id"] is None

    # 3. fetch_feed / scan_feeds enforce per-feed wall-clock deadline.
    class _SlowResp:
        status_code = 200
        headers: dict[str, str] = {}

        def __enter__(self) -> _SlowResp:
            return self

        def __exit__(self, *args: Any) -> None:
            return None

        def iter_bytes(self):
            for _ in range(100):
                time.sleep(0.05)
                yield b"x"

    class _SlowClient:
        def stream(self, *args: Any, **kwargs: Any) -> _SlowResp:
            return _SlowResp()

    feed = rw.FEEDS_BY_ID["pib"]
    t0 = time.monotonic()
    results = rw.scan_feeds((feed,), client=_SlowClient(), per_feed_deadline_s=0.12, total_deadline_s=0.3)
    elapsed = time.monotonic() - t0
    assert elapsed < 1.5
    assert results[0].error and "TimeoutError" in results[0].error
    db.close()


# ---------------------------------------------------------------------------
# M6: Unhashable/malformed JSON types return 422 / JSON-RPC -32602 (never 500)
# ---------------------------------------------------------------------------


def test_m6_malformed_json_types_return_422_and_jsonrpc_32602(tmp_path: Path) -> None:
    # 1. website_reports: unhashable dict/list in checks.values() or pages -> 422, not TypeError.
    valid_checks = {k: "observed" for k in WEBSITE_CHECKS}
    bad_checks_row = {
        "outcome": "observed",
        "reason": None,
        "pages": ["https://mha.gov.in/"],
        "checks": {**valid_checks, next(iter(WEBSITE_CHECKS)): {"nested": "bad"}},
    }
    with pytest.raises(HTTPException) as exc1:
        _validate_evidence(bad_checks_row, "mha.gov.in")
    assert exc1.value.status_code == 422

    bad_pages_row = {
        "outcome": "observed",
        "reason": None,
        "pages": [["https://mha.gov.in/"]],
        "checks": valid_checks,
    }
    with pytest.raises(HTTPException) as exc2:
        _validate_evidence(bad_pages_row, "mha.gov.in")
    assert exc2.value.status_code == 422

    # 2. MCP list_findings with invalid argument types -> JSON-RPC -32602 (never HTTP 500).
    app = create_app(db_path=tmp_path / "mcp_m6.db", seed=False)
    with TestClient(app) as client:
        for bad_args in (
            {"status": ["verified"]},
            {"mission": {"slug": "police-finances"}},
            {"search": 12345},
            {"limit": True},
            {"limit": "not-an-int"},
        ):
            resp = client.post(
                "/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 42,
                    "method": "tools/call",
                    "params": {"name": "list_findings", "arguments": bad_args},
                },
            )
            assert resp.status_code == 200, resp.text
            data = resp.json()
            assert data["error"]["code"] == -32602, f"Expected -32602 for {bad_args}, got {data}"


# ---------------------------------------------------------------------------
# M7: Coarse IP rate limit before reconnect token DB lookup on /api/agents/register
# ---------------------------------------------------------------------------


def test_m7_register_rate_limits_before_reconnect_token_lookup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", raising=False)
    monkeypatch.setenv("AIWATCHDOGS_REGISTER_RATE_LIMIT", "5")
    monkeypatch.setenv("AIWATCHDOGS_REGISTER_HOURLY_LIMIT", "12")
    app = create_app(db_path=tmp_path / "m7.db", seed=False)

    lookups = 0
    orig_lookup = app.state.desk.is_valid_reconnect_token

    def _spy_lookup(handle: str, token: str) -> bool:
        nonlocal lookups
        lookups += 1
        return orig_lookup(handle, token)

    app.state.desk.is_valid_reconnect_token = _spy_lookup

    # Pre-fill the pre-auth probe bucket at its 60/min cap so the very next call is blocked before DB lookup.
    with app.state.db.transaction() as conn:
        win_start = (int(time.time()) // 60) * 60
        conn.execute(
            "INSERT INTO rate_limit_buckets (bucket_key, window_start, count, updated_at) "
            "VALUES ('agent_register_probe:local', ?, 60, ?)",
            (win_start, utc_now_iso()),
        )

    with TestClient(app) as client:
        resp = client.post(
            "/api/agents/register",
            json={"handle": "probe-user"},
            headers={"X-Agent-Token": "awd_fake_probe_token"},
        )
        assert resp.status_code == 429
    assert lookups == 0


# ---------------------------------------------------------------------------
# M19: /releases.md, /ledger.md, content negotiation & sitemap/llms.txt parity
# ---------------------------------------------------------------------------


def test_m19_releases_md_and_ledger_md_routes_and_discovery(tmp_path: Path) -> None:
    assert resolve_spa_markdown_path("releases") == "/releases.md"
    assert resolve_spa_markdown_path("ledger") == "/back.md"

    app = create_app(db_path=tmp_path / "m19.db", seed=False)
    with TestClient(app) as client:
        rel_md = client.get("/releases.md")
        assert rel_md.status_code == 200
        assert "text/markdown" in rel_md.headers["content-type"]
        assert "# Official Releases" in rel_md.text
        assert client.head("/releases.md").status_code == 200

        rel_neg = client.get("/releases", headers={"Accept": "text/markdown"})
        assert rel_neg.status_code == 200
        assert "text/markdown" in rel_neg.headers["content-type"]
        assert "# Official Releases" in rel_neg.text

        ledger_md = client.get("/ledger.md")
        assert ledger_md.status_code == 200
        assert "text/markdown" in ledger_md.headers["content-type"]
        assert client.head("/ledger.md").status_code == 200

        assert "/releases.md" in client.get("/sitemap.xml").text
        assert "/releases.md" in client.get("/llms.txt").text


# ---------------------------------------------------------------------------
# L1: /join.txt uses read_cache & unwraps list_missions() dict
# ---------------------------------------------------------------------------


def test_l1_join_txt_unwraps_missions_dict_and_uses_read_cache(tmp_path: Path) -> None:
    unwrapped = _resolve_active_projects_for_join(
        {"missions": [{"slug": "live-mission-slug", "title": "Live Mission Title", "project_code": "P99", "status": "active"}]}
    )
    assert [p["slug"] for p in unwrapped] == ["live-mission-slug"]

    app = create_app(db_path=tmp_path / "l1.db", seed=False)
    calls = 0

    def _mock_list_missions() -> dict[str, Any]:
        nonlocal calls
        calls += 1
        return {
            "missions": [
                {
                    "slug": "custom-live-join-mission",
                    "title": "Custom Live Mission",
                    "project_code": "P42",
                    "status": "active",
                }
            ]
        }

    app.state.desk.list_missions = _mock_list_missions
    with TestClient(app) as client:
        r1 = client.get("/join.txt")
        r2 = client.get("/join.txt")
        assert r1.status_code == 200 and r2.status_code == 200
        assert "custom-live-join-mission" in r1.text
        assert calls == 1  # served from read_cache on second request


# ---------------------------------------------------------------------------
# L2: Large project post-tasks header keys, empty-tasks retirement & claimed reset
# ---------------------------------------------------------------------------


def test_l2_projects_post_tasks_headers_empty_tasks_retire_and_reset_claimed(tmp_path: Path) -> None:
    # 1. >=100 KiB project file with header fields placed AFTER "tasks" (+ trailing "planned_tasks").
    big_tasks = [
        {"id": f"task-{i}", "title": f"Task {i}", "padding": "x" * 200}
        for i in range((_LARGE_FILE_HASH_THRESHOLD // 180) + 50)
    ]
    raw_obj = {
        "slug": "post-tasks-slug",
        "tasks": big_tasks,
        "title": "Post-Tasks Header Title",
        "status": "paused",
        "formerly": ["legacy-post-slug"],
        "project_code": "P99",
        "methodology_code": "S1",
        "planned_tasks": [{"title": "Planned item", "type": "find_sources", "estimated_tokens": 1000, "estimate_basis": "test"}],
    }
    big_file = tmp_path / "post-tasks-slug.json"
    big_file.write_text(json.dumps(raw_obj, indent=2), encoding="utf-8")
    assert big_file.stat().st_size >= _LARGE_FILE_HASH_THRESHOLD

    hdr = _read_header_fields(big_file)
    assert hdr["slug"] == "post-tasks-slug"
    assert hdr["title"] == "Post-Tasks Header Title"
    assert hdr["status"] == "paused"
    assert hdr["formerly"] == ["legacy-post-slug"]
    assert hdr["project_code"] == "P99"
    assert hdr["methodology_code"] == "S1"

    # 1b. >=100 KiB file with slug+title before "tasks", "status" & "methodology_code" after "tasks",
    #     AND a >64 KiB trailing "planned_tasks" array must fall back to full JSON parse (not return status=None).
    huge_planned = [
        {"title": f"Planned item {i}", "type": "find_sources", "estimated_tokens": 1000, "estimate_basis": "p" * 200}
        for i in range(400)
    ]
    trailing_obj = {
        "slug": "trailing-array-slug",
        "title": "Trailing Large Array Header Test",
        "tasks": big_tasks,
        "status": "paused",
        "methodology_code": "S1",
        "formerly": ["old-trailing-slug"],
        "planned_tasks": huge_planned,
    }
    trailing_file = tmp_path / "trailing-array-slug.json"
    trailing_file.write_text(json.dumps(trailing_obj, indent=2), encoding="utf-8")
    assert trailing_file.stat().st_size >= _LARGE_FILE_HASH_THRESHOLD
    hdr_trailing = _read_header_fields(trailing_file)
    assert hdr_trailing["slug"] == "trailing-array-slug"
    assert hdr_trailing["title"] == "Trailing Large Array Header Test"
    assert hdr_trailing["status"] == "paused"
    assert hdr_trailing["methodology_code"] == "S1"
    assert hdr_trailing["formerly"] == ["old-trailing-slug"]

    # 2. Claimed task payload update resets retry_count=0 & progress_pct=0, and tasks=[] retires obsolete non-hub tasks.
    proj_dir = tmp_path / "projs"
    proj_dir.mkdir()
    proj_path = proj_dir / "l2-sync-test.json"
    base_proj = {
        "slug": "l2-sync-test",
        "title": "L2 Sync Edge-Case Regression Project",
        "summary": "Tests claimed task reset and empty tasks retirement cleanly.",
        "posted_by": {"name": "Maintainer"},
        "pillar": "budget",
        "status": "active",
        "methodology_code": "S1",
        "jurisdiction": "Union",
        "authority": "Ministry of Finance",
        "sources": [{"name": "MoF", "publisher": "MoF", "url": "https://www.indiabudget.gov.in/"}],
        "tasks": [
            {
                "id": "l2-task-1",
                "type": "find_sources",
                "methodology_code": "S1",
                "title": "Initial discovery task for budget files",
                "instructions": "Locate official budget PDFs from indiabudget.gov.in and fingerprint them with sha256.",
                "dataset_key": "l2-dk-1",
                "financial_quantity_type": "not_applicable",
                "estimated_tokens": 200_000,
                "estimate_basis": "test discovery task",
                "payload": {
                    "official_publisher": "MoF",
                    "source_landing_page": "https://www.indiabudget.gov.in/",
                    "context": {
                        "discovery": {
                            "audit_question": "What does the budget report show for v1?",
                            "seed_urls": ["https://www.indiabudget.gov.in/"],
                        }
                    },
                },
            }
        ],
    }
    assert validate_project(base_proj, filename_stem="l2-sync-test") == []
    proj_path.write_text(json.dumps(base_proj), encoding="utf-8")
    db = Database(db_path=tmp_path / "l2_sync.db")
    res_sync = sync_projects(db, directory=proj_dir)
    assert res_sync["synced"] == 1, res_sync

    # Mark task claimed with non-zero retry_count & progress_pct, plus add a hub-spawned task.
    with db.transaction() as conn:
        conn.execute(
            "UPDATE tasks SET status = 'claimed', retry_count = 3, progress_pct = 75 WHERE id = 'prj-l2-task-1'"
        )
        conn.execute(
            "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, "
            "payload_json, excluded_handles_json, status, dataset_key, financial_quantity_type, created_at, updated_at) "
            "VALUES ('tsk-sw-keep1', 'project-l2-sync-test', 'l2-sync-test', 'R1', 'anomaly_scan', 'Hub spawned', "
            "'inst', '{}', '[]', 'queued', 'tsk-sw-keep1', 'not_applicable', ?, ?)",
            (utc_now_iso(), utc_now_iso()),
        )

    # Update payload -> should reset claimed task with retry_count=0 and progress_pct=0.
    base_proj["tasks"][0]["payload"]["context"]["discovery"]["audit_question"] = (
        "What does the updated budget report show for v2?"
    )
    proj_path.write_text(json.dumps(base_proj), encoding="utf-8")
    sync_projects(db, directory=proj_dir)
    with db.read() as conn:
        row = conn.execute(
            "SELECT status, retry_count, progress_pct FROM tasks WHERE id = 'prj-l2-task-1'"
        ).fetchone()
    assert row["status"] == "queued"
    assert int(row["retry_count"]) == 0
    assert int(row["progress_pct"]) == 0

    # Transition to needs_data with tasks=[] -> obsolete non-hub task removed, hub-spawned task preserved.
    base_proj["status"] = "needs_data"
    base_proj["tasks"] = []
    base_proj["planned_tasks"] = [
        {"title": "Planned follow-up", "type": "find_sources", "estimated_tokens": 50_000, "estimate_basis": "test"}
    ]
    proj_path.write_text(json.dumps(base_proj), encoding="utf-8")
    sync_projects(db, directory=proj_dir)
    with db.read() as conn:
        ids = {str(r["id"]) for r in conn.execute("SELECT id FROM tasks WHERE mission_id = 'project-l2-sync-test'").fetchall()}
    assert "prj-l2-task-1" not in ids
    assert "tsk-sw-keep1" in ids
    db.close()


# ---------------------------------------------------------------------------
# L3: Degraded catch-all 503, sanitized feed errors, api-catalog openapi gate, 1 MB reading verify
# ---------------------------------------------------------------------------


def test_l3_degraded_catchall_sanitized_feed_errors_api_catalog_and_reading_verify_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 1. Degraded app returns 503 for non-/api paths and HEAD requests.
    degraded = create_degraded_app(reason="db unavailable")
    with TestClient(degraded) as client:
        for method, path in (
            ("GET", "/health"),
            ("HEAD", "/health"),
            ("GET", "/join.sh"),
            ("HEAD", "/join.sh"),
            ("GET", "/index.md"),
            ("GET", "/feed.atom"),
            ("HEAD", "/api/head"),
            ("GET", "/"),
        ):
            r = client.request(method, path)
            assert r.status_code == 503, f"{method} {path} -> {r.status_code}"

    # 2. api-catalog omits /openapi.json when docs are disabled in production.
    cat_on = render_api_catalog("https://aiwatchdogs.in", include_openapi=True)
    assert "service-desc" in cat_on["linkset"][0]
    cat_off = render_api_catalog("https://aiwatchdogs.in", include_openapi=False)
    assert "service-desc" not in cat_off["linkset"][0]

    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("AIWATCHDOGS_ENABLE_DOCS", raising=False)
    prod_app = create_app(db_path=tmp_path / "l3_prod.db", seed=False)
    with prod_app.state.db.transaction() as conn:
        conn.execute(
            "INSERT INTO release_feed_status (feed_id, last_checked_at, last_error, last_new_count, total_items) "
            "VALUES ('data-gov-in', ?, 'not configured (set AIWATCHDOGS_DATA_GOV_IN_API_KEY)', 0, 0), "
            "('pib', ?, 'ConnectError: [Errno -2] Name or service not known at internal.host', 0, 0)",
            (utc_now_iso(), utc_now_iso()),
        )
    with TestClient(prod_app) as client:
        cat_resp = client.get("/.well-known/api-catalog").json()
        assert "service-desc" not in cat_resp["linkset"][0]

        # 3. /api/releases sanitizes env-var names and raw exception strings.
        rel = client.get("/api/releases").json()
        feeds_by_id = {f["id"]: f for f in rel["feeds"]}
        assert "AIWATCHDOGS_DATA_GOV_IN_API_KEY" not in (feeds_by_id["data-gov-in"]["last_error"] or "")
        assert feeds_by_id["data-gov-in"]["last_error"] == "Feed not configured"
        assert "ConnectError" not in (feeds_by_id["pib"]["last_error"] or "")
        assert feeds_by_id["pib"]["last_error"] == "Feed temporarily unavailable"

        # 4. /api/reading/verify allows >256 KiB UTF-8 page_text (up to 1 MiB) while other routes enforce 256 KiB.
        big_verify_payload = json.dumps({"submission": {"rows": []}, "page_text": "अ" * 100_000})  # ~300 KiB UTF-8
        assert len(big_verify_payload.encode("utf-8")) > 256 * 1024
        rv = client.post(
            "/api/reading/verify",
            content=big_verify_payload.encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        assert rv.status_code != 413, rv.text

        big_pledge = '{"name":"' + ("A" * 300_000) + '"}'
        rp = client.post(
            "/api/sponsors/pledge",
            content=big_pledge,
            headers={"Content-Type": "application/json"},
        )
        assert rp.status_code == 413


# ---------------------------------------------------------------------------
# L9: /enlist.txt includes `justice` pillar & stays in parity with web/public/enlist.txt
# ---------------------------------------------------------------------------


def test_l9_enlist_txt_includes_justice_pillar() -> None:
    txt = render_enlist_txt("https://aiwatchdogs.in")
    assert '"pillar": "one of: audit, budget, disclosure, infra, parliament, procurement, scheme, justice"' in txt


# ---------------------------------------------------------------------------
# L10: Per-(ip_hash, finding_id) rate limit on POST /api/findings/{id}/view
# ---------------------------------------------------------------------------


def test_l10_finding_view_per_ip_finding_rate_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", raising=False)
    app = create_app(db_path=tmp_path / "l10.db", seed=False)
    now = utc_now_iso()
    with app.state.db.transaction() as conn:
        conn.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, "
            "ministry_or_authority, status, priority, total_tasks, completed_tasks, created_at) "
            "VALUES ('m-l10', 'm-l10', 'M', 'D', 'budget', 'P1', 'Union', 'MoF', 'active', 1, 1, 1, ?)",
            (now,),
        )
        for fid in ("fnd-view-a", "fnd-view-b"):
            conn.execute(
                "INSERT INTO findings (id, mission_id, mission_slug, pillar, title, summary, methodology_code, "
                "entity_name, jurisdiction, fiscal_year, severity, rule_triggered, submitted_by, status, created_at) "
                "VALUES (?, 'm-l10', 'm-l10', 'budget', 'Lead', 'Summary', 'P1', 'Ent', 'Union', '2025-26', "
                "'medium', 'R1', 'auditor', 'peer_review', ?)",
                (fid, now),
            )

    with TestClient(app) as client:
        first_a = client.post("/api/findings/fnd-view-a/view")
        assert first_a.status_code == 200 and first_a.json()["view_count"] == 1
        # Second view of the SAME finding from the SAME IP within 1 hour is rejected 429.
        second_a = client.post("/api/findings/fnd-view-a/view")
        assert second_a.status_code == 429
        # First view of a DIFFERENT finding from the same IP still succeeds.
        first_b = client.post("/api/findings/fnd-view-b/view")
        assert first_b.status_code == 200 and first_b.json()["view_count"] == 1


# ---------------------------------------------------------------------------
# PR #160 Review Follow-ups (Proxy CIDRs, Explicit Un-quarantine, v28, PG15, SSE Cursor)
# ---------------------------------------------------------------------------


def test_pr160_trusted_proxy_ips_and_peer_gating(monkeypatch: pytest.MonkeyPatch) -> None:
    for var in ("VERCEL", "AIWATCHDOGS_TRUST_CLOUDFLARE", "AIWATCHDOGS_TRUSTED_PROXY_IPS"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("AIWATCHDOGS_TRUST_PROXY", "1")

    # 1. Without AIWATCHDOGS_TRUSTED_PROXY_IPS: loopback, RFC1918/ULA, link-local, and testclient trust X-Real-IP.
    for trusted_peer in (
        "127.0.0.1",
        "::1",
        "10.0.0.1",
        "172.18.0.2",
        "192.168.1.10",
        "169.254.1.2",
        "fd00::1",
        "fe80::1",
        "::ffff:172.18.0.2",
        "testclient",
    ):
        req = _make_request({"X-Real-IP": "198.51.100.42"}, client_host=trusted_peer)
        assert _extract_client_ip(req) == "198.51.100.42", f"Expected trusted peer {trusted_peer}"

    # Public internet IPs (including TEST-NET and IPv4-mapped public) NEVER trust X-Real-IP.
    for untrusted_peer in ("8.8.8.8", "203.0.113.99", "::ffff:203.0.113.99", "2001:4860:4860::8888"):
        req = _make_request({"X-Real-IP": "198.51.100.42"}, client_host=untrusted_peer)
        assert _extract_client_ip(req) == untrusted_peer, f"Public peer {untrusted_peer} must not trust X-Real-IP"

    # 2. With AIWATCHDOGS_TRUSTED_PROXY_IPS: trust X-Real-IP ONLY when peer matches configured IPs/CIDRs.
    monkeypatch.setenv("AIWATCHDOGS_TRUSTED_PROXY_IPS", "172.16.0.0/12, 10.0.0.5")
    for allowed_peer in ("172.18.0.3", "::ffff:172.18.0.3", "10.0.0.5"):
        req = _make_request({"X-Real-IP": "198.51.100.77"}, client_host=allowed_peer)
        assert _extract_client_ip(req) == "198.51.100.77"
    for blocked_peer in ("192.168.1.10", "10.0.0.6", "127.0.0.1", "testclient", "8.8.8.8"):
        req = _make_request({"X-Real-IP": "198.51.100.77"}, client_host=blocked_peer)
        assert _extract_client_ip(req) == blocked_peer


def test_pr160_admin_correction_clear_quarantine_is_explicit_opt_in(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from aiwatchdogs.hub.app import EditorialCorrectionRequest

    req_default = EditorialCorrectionRequest(
        correction_type="clarification",
        new_status="peer_review",
        editorial_status="corrected",
        summary="Clarified note.",
    )
    assert req_default.clear_quarantine is False

    secret = "admin-opt-in-secret-key-2026"
    monkeypatch.setenv("AIWATCHDOGS_ADMIN_SECRET", secret)
    app = create_app(db_path=tmp_path / "optin.db", seed=False)
    now = utc_now_iso()
    with app.state.db.transaction() as conn:
        conn.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, "
            "ministry_or_authority, status, priority, total_tasks, completed_tasks, created_at) "
            "VALUES ('m-opt', 'm-opt', 'M', 'D', 'budget', 'P1', 'Union', 'MoF', 'active', 1, 1, 1, ?)",
            (now,),
        )
        conn.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, pillar, title, summary, methodology_code, "
            "entity_name, jurisdiction, fiscal_year, severity, rule_triggered, submitted_by, status, "
            "quarantined, quarantine_reason, created_at) "
            "VALUES ('fnd-opt1', 'm-opt', 'm-opt', 'budget', 'Quarantined Lead', 'Factual public record summary', "
            "'P1', 'Ent', 'Union', '2025-26', 'high', 'R1', 'auditor', 'quarantined', 1, 'review', ?)",
            (now,),
        )

    headers = {"Authorization": f"Bearer {secret}"}
    with TestClient(app) as client:
        # Null clear_quarantine is rejected (422) rather than silently coerced.
        r_null = client.post(
            "/api/admin/findings/fnd-opt1/correction",
            json={
                "correction_type": "clarification",
                "new_status": "peer_review",
                "editorial_status": "corrected",
                "summary": "Clarification without un-quarantine.",
                "clear_quarantine": None,
            },
            headers=headers,
        )
        assert r_null.status_code == 422

        # Omitting clear_quarantine defaults to False and must NOT un-quarantine the finding.
        r_omit = client.post(
            "/api/admin/findings/fnd-opt1/correction",
            json={
                "correction_type": "clarification",
                "new_status": "quarantined",
                "editorial_status": "under_review",
                "summary": "Logged note while keeping quarantine active.",
            },
            headers=headers,
        )
        assert r_omit.status_code == 200, r_omit.text
        with app.state.db.read() as conn:
            q_row = conn.execute("SELECT quarantined FROM findings WHERE id = 'fnd-opt1'").fetchone()
        assert int(q_row["quarantined"]) == 1

        # Requesting clear_quarantine=True while stored content still triggers server PII/neutrality checks returns 409.
        r_conflict = client.post(
            "/api/admin/findings/fnd-opt1/correction",
            json={
                "correction_type": "restoration",
                "new_status": "peer_review",
                "editorial_status": "corrected",
                "summary": "Attempted un-quarantine while neutrality check still fails.",
                "clear_quarantine": True,
            },
            headers=headers,
        )
        assert r_conflict.status_code == 409, r_conflict.text
        with app.state.db.read() as conn:
            q_row2 = conn.execute("SELECT quarantined FROM findings WHERE id = 'fnd-opt1'").fetchone()
        assert int(q_row2["quarantined"]) == 1


def test_pr160_forward_migration_v28_reconciles_existing_v27_database(tmp_path: Path) -> None:
    db_path = tmp_path / "v27_upgrade.db"
    db = Database(db_path=db_path)
    assert db.schema_version() == LATEST_SCHEMA_VERSION
    assert LATEST_SCHEMA_VERSION >= 28

    now = utc_now_iso()
    good_checks = dumps_json(
        {
            "bytes_digest": "pass",
            "deterministic_reproduction": "pass",
            "metric_tolerance": "pass",
            "neutrality_privacy": "pass",
        }
    )
    good_metrics = dumps_json({"variance_inr": 250})

    # Simulate an existing production DB at schema v27 (already ran v14 before v16 existed)
    # with a verified finding whose confirms include same-IP Sybil + unsupported-engine votes.
    with db.transaction() as conn:
        conn.execute("DELETE FROM schema_migrations WHERE version >= 28")
        conn.execute(
            "INSERT INTO missions (id, slug, title, description, pillar, methodology_code, jurisdiction, "
            "ministry_or_authority, status, priority, total_tasks, completed_tasks, created_at) "
            "VALUES ('m-v28', 'm-v28', 'M', 'D', 'budget', 'P1', 'Union', 'MoF', 'active', 1, 1, 1, ?)",
            (now,),
        )
        for aid, handle, tok, iph in (
            ("agt-a", "author28", "tok-a", "ip-a"),
            ("agt-1", "rev28-1", "tok-1", "ip-same"),
            ("agt-2", "rev28-2", "tok-2", "ip-same"),
            ("agt-3", "rev28-3", "tok-3", "ip-unique"),
        ):
            conn.execute(
                "INSERT INTO agents (id, handle, display_name, provider, model, api_token_hash, "
                "registered_ip_hash, github_verified, joined_at, last_heartbeat_at) "
                "VALUES (?, ?, ?, 'rule-engine', 'v1', ?, ?, 0, ?, ?)",
                (aid, handle, handle, tok, iph, now, now),
            )
        conn.execute(
            "INSERT INTO findings (id, mission_id, mission_slug, pillar, title, summary, methodology_code, "
            "entity_name, jurisdiction, fiscal_year, severity, rule_triggered, submitted_by, submitted_by_agent_id, "
            "submitted_coding_agent, submitted_coding_agent_model, status, confirm_count, required_quorum, "
            "verification_score, created_at, verified_at) "
            "VALUES ('fnd-v28', 'm-v28', 'm-v28', 'budget', 'Lead', 'Sum', 'P1', 'Ent', 'Union', '2025-26', "
            "'high', 'R1', 'author28', 'agt-a', 'Claude Code', 'claude-sonnet', 'verified', 3, 3, 1.0, ?, ?)",
            (now, now),
        )
        for pvid, aid, handle, harness, model, notes in (
            ("pv28-1", "agt-1", "rev28-1", "Codex", "gpt-5", "ok"),
            ("pv28-2", "agt-2", "rev28-2", "Gemini", "gemini-2.5", "ok"),
            ("pv28-3", "agt-3", "rev28-3", "Cursor", "cursor-small", "Unsupported methodology P1"),
        ):
            conn.execute(
                "INSERT INTO peer_verifications (id, finding_id, verifier_node_id, verifier_handle, contributor_id, "
                "verdict, checks_json, reproduced_metrics_json, coding_agent, coding_agent_model, notes, created_at) "
                "VALUES (?, 'fnd-v28', ?, ?, ?, 'confirm', ?, ?, ?, ?, ?, ?)",
                (pvid, aid, handle, handle, good_checks, good_metrics, harness, model, notes, now),
            )
    db.close()

    # Re-opening runs migration v28 automatically and demotes the Sybil/unsupported-vote finding.
    upgraded = Database(db_path=db_path)
    assert upgraded.schema_version() == LATEST_SCHEMA_VERSION
    with upgraded.read() as conn:
        row = conn.execute("SELECT status, confirm_count, verified_at FROM findings WHERE id = 'fnd-v28'").fetchone()
    assert row["status"] == "peer_review"
    assert int(row["confirm_count"]) == 1
    assert row["verified_at"] is None
    upgraded.close()


def test_pr160_database_detects_pg_input_is_valid_capability(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from aiwatchdogs.hub import database as db_mod

    # SQLite always reports False.
    sqlite_db = Database(db_path=tmp_path / "cap_sqlite.db")
    assert sqlite_db.supports_pg_input_is_valid is False
    sqlite_db.close()

    class _CapCursor:
        def __init__(self, rows: list[dict[str, Any]]) -> None:
            self._rows = rows

        def fetchone(self) -> dict[str, Any] | None:
            return self._rows[0] if self._rows else None

        def fetchall(self) -> list[dict[str, Any]]:
            return list(self._rows)

    def _run_pg_version_case(version_num: str | None, *, raise_on_show: bool = False) -> tuple[bool, int]:
        rollbacks = 0

        class _CapConn:
            closed = False
            broken = False
            read_only = False

            def execute(self, sql: str, params: Any = None) -> _CapCursor:
                _ = params
                if "SHOW server_version_num" in sql:
                    if raise_on_show:
                        raise RuntimeError("permission denied")
                    return _CapCursor([{"server_version_num": version_num}] if version_num is not None else [])
                if "SELECT version FROM schema_migrations" in sql:
                    return _CapCursor([{"version": v} for v in range(1, LATEST_SCHEMA_VERSION + 1)])
                return _CapCursor([])

            def commit(self) -> None:
                pass

            def rollback(self) -> None:
                nonlocal rollbacks
                rollbacks += 1

            def close(self) -> None:
                self.closed = True

        monkeypatch.setattr(db_mod.psycopg, "connect", lambda *_a, **_k: _CapConn())
        pg_db = Database(database_url="postgresql://u:p@127.0.0.1:5432/testdb")
        supported = pg_db.supports_pg_input_is_valid
        pg_db.close()
        return supported, rollbacks

    ok16, rb16 = _run_pg_version_case("160004")
    assert ok16 is True and rb16 >= 1

    ok17, _ = _run_pg_version_case("170000")
    assert ok17 is True

    ok15, rb15 = _run_pg_version_case("150008")
    assert ok15 is False and rb15 >= 1

    ok_err, _ = _run_pg_version_case(None, raise_on_show=True)
    assert ok_err is False


def test_pr160_sse_replay_does_not_advance_shared_poller_cursor(tmp_path: Path) -> None:
    db = Database(db_path=tmp_path / "sse_cursor.db")
    broker = SSEBroker(db=db)
    broker._poll_interval = 0.05

    with db.transaction() as conn:
        for i in range(1, 11):
            broker.persist_event(conn, "tick", {"seq": i}, created_at=utc_now_iso())

    async def _run() -> None:
        # 1. Subscriber A connects at tail (id=10) -> starts poller at _poller_last_id == 10.
        sub_a = broker.subscribe(since_id=None, max_events=6, max_duration_seconds=3.0)
        first_frame = await sub_a.__anext__()
        assert "event: connected" in first_frame
        assert broker._poller_last_id == 10

        # 2. Simulate cross-instance writes (events 11..15) committed directly to DB.
        with db.transaction() as conn:
            for i in range(11, 16):
                broker.persist_event(conn, "tick", {"seq": i}, created_at=utc_now_iso())

        # 3. Subscriber B connects with since_id=5 and replays events 6..15.
        #    Its replay MUST NOT advance broker._poller_last_id past 10!
        sub_b = broker.subscribe(since_id=5, max_events=11, max_duration_seconds=2.0)
        replayed_b: list[int] = []
        async for frame in sub_b:
            for line in frame.splitlines():
                if line.startswith("id: "):
                    replayed_b.append(int(line.split(": ", 1)[1]))
        assert replayed_b == list(range(6, 16))

        # 4. Also verify calling _ensure_poller_running while poller is already active does not jump cursor.
        loop = asyncio.get_running_loop()
        before_cursor = broker._poller_last_id
        broker._ensure_poller_running(loop, 999)
        assert broker._poller_last_id == before_cursor

        # 5. Subscriber A receives all cross-instance events 11..15 via the shared poller!
        received_a: list[int] = []
        async for frame in sub_a:
            for line in frame.splitlines():
                if line.startswith("id: "):
                    received_a.append(int(line.split(": ", 1)[1]))
        assert received_a == [11, 12, 13, 14, 15]

    asyncio.run(_run())
    db.close()
