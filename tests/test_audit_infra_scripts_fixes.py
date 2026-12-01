"""Regression tests for infra, CI/CD, scripts, and project metadata audit fixes.

Covers findings C3, H3, H16, H18, M19, M22, M23, M24, M25, and L9.
"""

from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import yaml

from aiwatchdogs.core.models import EngineRunResult
from aiwatchdogs.hub.database import Database
from aiwatchdogs.projects import validate_project

REPO_ROOT = Path(__file__).resolve().parents[1]


def _load_script(name: str) -> Any:
    script_path = REPO_ROOT / "scripts" / f"{name}.py"
    mod_name = f"_test_script_{name}"
    spec = importlib.util.spec_from_file_location(mod_name, script_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    spec.loader.exec_module(mod)
    return mod


# ---------------------------------------------------------------------------
# C3 + H18: Caddyfile, Dockerfile, docker-compose.yml, ci.yml
# ---------------------------------------------------------------------------


def test_c3_and_h18_caddyfile_proxy_headers_csp_corp_and_timeout() -> None:
    caddy = (REPO_ROOT / "Caddyfile").read_text(encoding="utf-8")

    # C3: both reverse_proxy hub:8000 blocks strip spoofable upstream IP headers
    proxy_blocks = re.findall(r"reverse_proxy\s+hub:8000\s*\{(.*?)\n\t\t\}", caddy, flags=re.DOTALL)
    assert len(proxy_blocks) == 2, f"Expected 2 reverse_proxy hub:8000 blocks, found {len(proxy_blocks)}"
    for idx, block in enumerate(proxy_blocks):
        assert "header_up -X-Vercel-Forwarded-For" in block, f"Missing X-Vercel-Forwarded-For strip in block {idx}"
        assert "header_up -CF-Connecting-IP" in block, f"Missing CF-Connecting-IP strip in block {idx}"

    # H18: CSP img-src allows GitHub avatars
    csp_match = re.search(r'Content-Security-Policy\s+"([^"]+)"', caddy)
    assert csp_match is not None
    csp = csp_match.group(1)
    img_src_match = re.search(r"img-src\s+([^;]+)", csp)
    assert img_src_match is not None
    assert "https://github.com" in img_src_match.group(1)
    assert "https://avatars.githubusercontent.com" in img_src_match.group(1)

    # H18: CORP uses default-if-absent same-origin + explicit cross-origin override for public assets
    assert '?Cross-Origin-Resource-Policy "same-origin"' in caddy
    asset_match = re.search(r"@public_cross_origin_assets\s+path_regexp\s+(\S+)", caddy)
    assert asset_match is not None
    asset_re = re.compile(asset_match.group(1))
    for path in (
        "/og-card.png",
        "/logo.svg",
        "/favicon.ico",
        "/favicon.svg",
        "/apple-touch-icon.png",
        "/agents/claude.svg",
    ):
        assert asset_re.search(path), f"Expected {path} to match @public_cross_origin_assets"
    assert not asset_re.search("/api/findings")
    asset_header_match = re.search(
        r"header\s+@public_cross_origin_assets\s*\{(.*?)\n\t\}",
        caddy,
        flags=re.DOTALL,
    )
    assert asset_header_match is not None
    asset_header_block = asset_header_match.group(1)
    assert re.search(r"(?m)^\s*defer\s*$", asset_header_block), (
        "header @public_cross_origin_assets must set `defer` so it runs post-proxy via Set without duplicating FastAPI's CORP header"
    )
    assert 'Cross-Origin-Resource-Policy "cross-origin"' in asset_header_block

    # H18: response_header_timeout >= 65s
    timeout_match = re.search(r"response_header_timeout\s+(\d+)s", caddy)
    assert timeout_match is not None and int(timeout_match.group(1)) >= 65


def test_h18_dockerfile_and_docker_compose_hardening() -> None:
    dockerfile = (REPO_ROOT / "Dockerfile").read_text(encoding="utf-8")
    assert "AIWATCHDOGS_ENV=production" in dockerfile
    assert "AIWATCHDOGS_CACHE_DIR=/tmp/aiwatchdogs-cache" in dockerfile
    assert "--start-period=60s" in dockerfile

    compose = yaml.safe_load((REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
    hub = compose["services"]["hub"]
    assert str(hub["mem_limit"]).lower() in {"1536m", "1g", "2g"}
    assert hub["healthcheck"]["start_period"] == "60s"

    env = hub["environment"]
    assert "AIWATCHDOGS_ENV" in env
    assert "production" in str(env["AIWATCHDOGS_ENV"])
    assert "AIWATCHDOGS_CACHE_DIR" in env
    assert "/tmp/aiwatchdogs-cache" in str(env["AIWATCHDOGS_CACHE_DIR"])
    for var in (
        "CRON_SECRET",
        "AIWATCHDOGS_RELEASES_SECRET",
        "AIWATCHDOGS_TOKEN_PEPPER",
        "AIWATCHDOGS_IP_HASH_SECRET",
        "AIWATCHDOGS_VOTE_SALT",
        "AIWATCHDOGS_TRUST_PROXY",
        "AIWATCHDOGS_TRUSTED_PROXY_IPS",
        "AIWATCHDOGS_ADMIN_SECRET",
    ):
        assert var in env, f"docker-compose.yml missing forwarded env var {var}"
    # Production TLS profile (make docker-prod) pins Caddy to static IP 172.28.0.250 on the backend
    # network and trusts ONLY that peer, while direct Compose traffic (from gateway 172.28.0.1) and
    # dynamic backend containers (172.28.0.0/25) remain fail-closed against spoofed X-Real-IP headers.
    assert str(env["AIWATCHDOGS_TRUST_PROXY"]) == "${AIWATCHDOGS_TRUST_PROXY:-1}"
    assert str(env["AIWATCHDOGS_TRUSTED_PROXY_IPS"]) == "${AIWATCHDOGS_TRUSTED_PROXY_IPS:-172.28.0.250}"
    caddy = compose["services"]["caddy"]
    assert caddy["networks"]["backend"]["ipv4_address"] == "172.28.0.250"
    backend_ipam = compose["networks"]["backend"]["ipam"]["config"][0]
    assert backend_ipam["gateway"] == "172.28.0.1"
    assert backend_ipam["ip_range"] == "172.28.0.0/25"


def test_h18_and_m23_ci_workflow_container_smoke_and_pinned_audit() -> None:
    ci = yaml.safe_load((REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"))

    # H18: container-smoke docker run tests --read-only, tmpfs /tmp, memory limit, and writable /app/data
    smoke_steps = ci["jobs"]["container-smoke"]["steps"]
    run_scripts = "\n".join(str(s.get("run") or "") for s in smoke_steps)
    assert "--read-only" in run_scripts
    assert "--tmpfs /tmp:noexec,nosuid,size=64m" in run_scripts
    assert "--memory 1536m" in run_scripts
    assert "-v /app/data" in run_scripts

    # M23: security-audit pins pip-audit version and passes --frozen to uv export
    sec_steps = ci["jobs"]["security-audit"]["steps"]
    sec_runs = "\n".join(str(s.get("run") or "") for s in sec_steps)
    assert re.search(r"uv\s+export\s+[^\n]*--frozen", sec_runs)
    assert re.search(r"pip-audit==\d+\.\d+\.\d+", sec_runs)


# ---------------------------------------------------------------------------
# H3: deterministic-verify.yml input injection prevention
# ---------------------------------------------------------------------------


def test_h3_deterministic_verify_workflow_uses_env_not_inline_expression() -> None:
    wf_text = (REPO_ROOT / ".github" / "workflows" / "deterministic-verify.yml").read_text(encoding="utf-8")
    wf = yaml.safe_load(wf_text)

    verify_steps = wf["jobs"]["deterministic-manifest"]["steps"]
    target_step = next(s for s in verify_steps if "Execute deterministic engine suite" in str(s.get("name") or ""))
    step_env = target_step.get("env") or {}
    run_body = str(target_step.get("run") or "")

    assert step_env.get("INPUT_PROJECT") == "${{ inputs.project }}"
    assert step_env.get("INPUT_EXECUTE_LIVE") == "${{ inputs.execute_live }}"
    assert step_env.get("INPUT_LIVE_LIMIT") == "${{ inputs.live_limit }}"

    # Ensure no raw ${{ inputs.* }} interpolation remains in any run: block
    for job in wf["jobs"].values():
        for step in job.get("steps", []):
            body = str(step.get("run") or "")
            assert "inputs." not in body, f"Raw inputs.* reference found in run script: {body}"

    assert '"$INPUT_PROJECT"' in run_body
    assert '"$INPUT_EXECUTE_LIVE"' in run_body
    assert '"${INPUT_LIVE_LIMIT:-2}"' in run_body


# ---------------------------------------------------------------------------
# H16: scripts/reconcile_unsupported_votes.py
# ---------------------------------------------------------------------------


def _seed_reconcile_fixture(db: Database) -> dict[str, str]:
    now = "2026-11-30T10:00:00Z"
    with db.transaction() as conn:
        conn.execute(
            """
            INSERT INTO missions (
                id, slug, title, description, pillar, methodology_code, jurisdiction,
                ministry_or_authority, status, verified_findings_count, created_at
            ) VALUES (
                'mis-1', 'test-mission', 'Test Mission', 'Desc', 'budget', 'P1',
                'Union of India', 'Ministry of Finance', 'active', 1, ?
            )
            """,
            (now,),
        )
        agents = [
            ("ag-author", "author_one", "claude", "claude-3-7", 1, "gh-1", "ip-1", 30, 0, 1, 1),
            ("ag-good1", "good_one", "codex", "gpt-5", 1, "gh-2", "ip-2", 15, 1, 1, 0),
            ("ag-good2", "good_two", "gemini", "gemini-2-5", 1, "gh-3", "ip-3", 15, 1, 1, 0),
            ("ag-good3", "good_three", "aider", "llama-4", 1, "gh-4", "ip-4", 15, 1, 1, 0),
            ("ag-unver", "unverified_v", "opencode", "qwen-3", 0, "", "ip-5", 15, 1, 1, 0),
            ("ag-stale", "stale_cli", "cursor", "sonnet-4", 1, "gh-6", "ip-6", 60, 4, 4, 0),
        ]
        for row in agents:
            conn.execute(
                """
                INSERT INTO agents (
                    id, handle, display_name, provider, model, coding_agent, coding_agent_model,
                    github_verified, github_user_id, registered_ip_hash,
                    compute_score, verifications_done, tasks_completed, findings_verified,
                    api_token_hash, joined_at, last_heartbeat_at
                ) VALUES (?, ?, ?, 'rule-engine', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    row[0],
                    row[1],
                    row[1],
                    row[3],
                    row[2],
                    row[3],
                    row[4],
                    row[5],
                    row[6],
                    row[7],
                    row[8],
                    row[9],
                    row[10],
                    f"tok-{row[0]}",
                    now,
                    now,
                ),
            )
    return {"mission_id": "mis-1", "now": now}


def test_h16_reconcile_skips_quarantined_handles_flag_pii_deletes_score_events_and_preserves_editorial(
    tmp_path: Path,
) -> None:
    mod = _load_script("reconcile_unsupported_votes")
    db = Database(db_path=tmp_path / "h16_a.db")
    try:
        meta = _seed_reconcile_fixture(db)
        now = meta["now"]
        with db.transaction() as conn:
            # 1) Quarantined finding with an unsupported vote -> MUST be skipped with 0 deductions
            conn.execute(
                """
                INSERT INTO findings (
                    id, mission_id, mission_slug, pillar, methodology_code, title, summary,
                    entity_name, jurisdiction, fiscal_year,
                    submitted_by, submitted_by_agent_id, status, editorial_status, quarantined,
                    required_quorum, created_at
                ) VALUES ('f-quar', 'mis-1', 'test-mission', 'budget', 'P1', 'Quarantined', 'S',
                          'Dept A', 'Union of India', '2024-25',
                          'author_one', 'ag-author', 'quarantined', 'quarantined', 1, 3, ?)
                """,
                (now,),
            )
            conn.execute(
                """
                INSERT INTO peer_verifications (
                    id, finding_id, verifier_node_id, contributor_id, verifier_handle,
                    provider, model_id, review_type, verdict, checks_json,
                    reproduced_metrics_json, manifest_json, confidence, notes, created_at
                ) VALUES ('pv-quar-bad', 'f-quar', 'ag-stale', 'stale_cli', 'stale_cli',
                          'rule-engine', 'sonnet-4', 'computational_reproduction', 'dispute',
                          '{}', '{}', '{}', 0.5, 'Unknown methodology_code ''P10''.', ?)
                """,
                (now,),
            )

            # 2) Non-quarantined finding with editorial_status='corrected', one bad normal vote + one bad flag_pii_or_legal vote
            conn.execute(
                """
                INSERT INTO findings (
                    id, mission_id, mission_slug, pillar, methodology_code, title, summary,
                    entity_name, jurisdiction, fiscal_year,
                    submitted_by, submitted_by_agent_id, status, editorial_status, quarantined,
                    required_quorum, created_at
                ) VALUES ('f-edit', 'mis-1', 'test-mission', 'budget', 'P1', 'Corrected Finding', 'S',
                          'Dept B', 'Union of India', '2024-25',
                          'author_one', 'ag-author', 'disputed', 'corrected', 0, 3, ?)
                """,
                (now,),
            )
            conn.execute(
                """
                INSERT INTO peer_verifications (
                    id, finding_id, verifier_node_id, contributor_id, verifier_handle,
                    provider, model_id, review_type, verdict, checks_json,
                    reproduced_metrics_json, manifest_json, confidence, notes, created_at
                ) VALUES
                    ('pv-bad-normal', 'f-edit', 'ag-stale', 'stale_cli', 'stale_cli',
                     'rule-engine', 'sonnet-4', 'computational_reproduction', 'dispute',
                     '{}', '{}', '{}', 0.5, 'Unknown methodology_code ''P10''.', ?),
                    ('pv-bad-pii', 'f-edit', 'ag-unver', 'unverified_v', 'unverified_v',
                     'rule-engine', 'qwen-3', 'computational_reproduction', 'flag_pii_or_legal',
                     '{}', '{}', '{}', 0.5, 'Unknown methodology_code ''P10''.', ?)
                """,
                (now, now),
            )
            conn.execute(
                """
                INSERT INTO score_events (id, agent_id, agent_handle, event_type, points, ref_id, created_at)
                VALUES ('se-pv-bad-normal', 'ag-stale', 'stale_cli', 'peer_verification', 15, 'pv-bad-normal', ?)
                """,
                (now,),
            )

        dry = mod.reconcile_unsupported_votes(db, apply=False)
        assert dry["skipped_quarantined_votes_count"] == 1
        assert dry["deleted_votes_count"] == 2
        # Only pv-bad-normal earns/deducts 15 pts; pv-quar-bad skipped, pv-bad-pii deducts 0 pts
        assert dry["points_adjustment_by_handle"] == {"stale_cli": 15}
        assert dry["votes_removed_by_handle"] == {"stale_cli": 1, "unverified_v": 1}

        applied = mod.reconcile_unsupported_votes(db, apply=True)
        assert applied["deleted_votes_count"] == 2
        assert applied["skipped_quarantined_votes_count"] == 1

        with db.transaction() as conn:
            # Quarantined vote untouched; normal & pii votes removed
            rem_ids = {r["id"] for r in conn.execute("SELECT id FROM peer_verifications").fetchall()}
            assert rem_ids == {"pv-quar-bad"}
            # Matching score_events row deleted
            se_cnt = conn.execute(
                "SELECT COUNT(*) AS c FROM score_events WHERE event_type = 'peer_verification' AND ref_id = 'pv-bad-normal'"
            ).fetchone()["c"]
            assert se_cnt == 0
            # editorial_status preserved as 'corrected'
            f_edit = conn.execute("SELECT status, editorial_status FROM findings WHERE id = 'f-edit'").fetchone()
            assert f_edit["status"] == "peer_review"
            assert f_edit["editorial_status"] == "corrected"
            # stale_cli lost 15 pts (60 -> 45) and 1 vote (4 -> 3); unverified_v lost 0 pts (15 -> 15) and 1 vote (1 -> 0)
            a_stale = conn.execute("SELECT compute_score, verifications_done, tasks_completed FROM agents WHERE id = 'ag-stale'").fetchone()
            assert (a_stale["compute_score"], a_stale["verifications_done"], a_stale["tasks_completed"]) == (45, 3, 3)
            a_unver = conn.execute("SELECT compute_score, verifications_done, tasks_completed FROM agents WHERE id = 'ag-unver'").fetchone()
            assert (a_unver["compute_score"], a_unver["verifications_done"], a_unver["tasks_completed"]) == (15, 0, 0)

        # Running --apply a second time must NOT deduct anything further for the skipped quarantined vote
        second = mod.reconcile_unsupported_votes(db, apply=True)
        assert second["deleted_votes_count"] == 0
        assert second["points_adjustment_by_handle"] == {}
        assert second["votes_removed_by_handle"] == {}
        with db.transaction() as conn:
            a_stale2 = conn.execute("SELECT compute_score, verifications_done FROM agents WHERE id = 'ag-stale'").fetchone()
            assert (a_stale2["compute_score"], a_stale2["verifications_done"]) == (45, 3)
    finally:
        db.close()


def test_h16_reconcile_github_quorum_env_and_verified_bonus_transitions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mod = _load_script("reconcile_unsupported_votes")
    db = Database(db_path=tmp_path / "h16_b.db")
    try:
        meta = _seed_reconcile_fixture(db)
        now = meta["now"]
        pass_checks = json.dumps(
            {
                "bytes_digest": "pass",
                "deterministic_reproduction": "pass",
                "metric_tolerance": "pass",
                "neutrality_privacy": "pass",
            }
        )
        with db.transaction() as conn:
            # Finding 1: currently 'verified' with 1 bad confirm + 1 unverified-github confirm + 1 verified confirm.
            # With AIWATCHDOGS_REQUIRE_GITHUB_VERIFIED_QUORUM=0, 2 confirms survive -> stays 'verified'.
            # With AIWATCHDOGS_REQUIRE_GITHUB_VERIFIED_QUORUM=1, only 1 qualified confirm survives (<2),
            # demoting it to peer_review and removing author bonus + decrementing mission/agent verified counts.
            conn.execute(
                """
                INSERT INTO findings (
                    id, mission_id, mission_slug, pillar, methodology_code, title, summary,
                    entity_name, jurisdiction, fiscal_year,
                    submitted_by, submitted_by_agent_id, submitted_coding_agent, submitted_coding_agent_model,
                    status, editorial_status, quarantined, required_quorum, verified_at, created_at
                ) VALUES ('f-demote', 'mis-1', 'test-mission', 'budget', 'P1', 'Demote Me', 'S',
                          'Dept C', 'Union of India', '2024-25',
                          'author_one', 'ag-author', 'claude', 'claude-3-7',
                          'verified', 'none', 0, 2, ?, ?)
                """,
                (now, now),
            )
            conn.execute(
                """
                INSERT INTO score_events (id, agent_id, agent_handle, event_type, points, ref_id, created_at)
                VALUES ('se-bonus-demote', 'ag-author', 'author_one', 'finding_verified_author_bonus', 20, 'f-demote', ?)
                """,
                (now,),
            )
            conn.execute(
                """
                INSERT INTO peer_verifications (
                    id, finding_id, verifier_node_id, contributor_id, verifier_handle,
                    provider, model_id, coding_agent, coding_agent_model, review_type, verdict,
                    checks_json, reproduced_metrics_json, manifest_json, confidence, notes, created_at
                ) VALUES
                    ('pv-d-good', 'f-demote', 'ag-good1', 'good_one', 'good_one',
                     'rule-engine', 'gpt-5', 'codex', 'gpt-5', 'computational_reproduction', 'confirm',
                     ?, '{"variance_pct": 14.0}', '{}', 0.9, 'Verified ok', ?),
                    ('pv-d-unver', 'f-demote', 'ag-unver', 'unverified_v', 'unverified_v',
                     'rule-engine', 'qwen-3', 'opencode', 'qwen-3', 'computational_reproduction', 'confirm',
                     ?, '{"variance_pct": 14.0}', '{}', 0.9, 'Verified ok (no gh)', ?),
                    ('pv-d-bad', 'f-demote', 'ag-stale', 'stale_cli', 'stale_cli',
                     'rule-engine', 'sonnet-4', 'cursor', 'sonnet-4', 'computational_reproduction', 'confirm',
                     '{}', '{}', '{}', 0.5, 'Unknown methodology_code ''P10''.', ?)
                """,
                (pass_checks, now, pass_checks, now, now),
            )

        # Confirm env toggle genuinely controls quorum eligibility
        monkeypatch.setenv("AIWATCHDOGS_REQUIRE_GITHUB_VERIFIED_QUORUM", "0")
        dry_no_gh = mod.reconcile_unsupported_votes(db, apply=False, finding_id_filter="f-demote")
        assert dry_no_gh["require_github_verified"] is False
        assert dry_no_gh["finding_transitions"][0]["surviving_confirms"] == 2
        assert dry_no_gh["finding_transitions"][0]["new_status"] == "verified"

        monkeypatch.setenv("AIWATCHDOGS_REQUIRE_GITHUB_VERIFIED_QUORUM", "1")
        res_demote = mod.reconcile_unsupported_votes(db, apply=True, finding_id_filter="f-demote")
        assert res_demote["require_github_verified"] is True
        assert res_demote["finding_transitions"][0]["surviving_confirms"] == 1
        assert res_demote["finding_transitions"][0]["new_status"] == "peer_review"

        with db.transaction() as conn:
            assert conn.execute("SELECT verified_findings_count FROM missions WHERE id = 'mis-1'").fetchone()["verified_findings_count"] == 0
            a = conn.execute("SELECT compute_score, findings_verified FROM agents WHERE id = 'ag-author'").fetchone()
            assert (a["compute_score"], a["findings_verified"]) == (10, 0)
            bonus_cnt = conn.execute(
                "SELECT COUNT(*) AS c FROM score_events WHERE event_type = 'finding_verified_author_bonus' AND ref_id = 'f-demote'"
            ).fetchone()["c"]
            assert bonus_cnt == 0

            # Finding 2: currently 'peer_review' because a bad dispute blocked 2 valid confirms -> removing bad dispute promotes to 'verified'
            conn.execute(
                """
                INSERT INTO findings (
                    id, mission_id, mission_slug, pillar, methodology_code, title, summary,
                    entity_name, jurisdiction, fiscal_year,
                    submitted_by, submitted_by_agent_id, submitted_coding_agent, submitted_coding_agent_model,
                    status, editorial_status, quarantined, required_quorum, created_at
                ) VALUES ('f-promote', 'mis-1', 'test-mission', 'budget', 'P1', 'Promote Me', 'S',
                          'Dept D', 'Union of India', '2024-25',
                          'author_one', 'ag-author', 'claude', 'claude-3-7',
                          'peer_review', 'none', 0, 2, ?)
                """,
                (now,),
            )
            conn.execute(
                """
                INSERT INTO peer_verifications (
                    id, finding_id, verifier_node_id, contributor_id, verifier_handle,
                    provider, model_id, coding_agent, coding_agent_model, review_type, verdict,
                    checks_json, reproduced_metrics_json, manifest_json, confidence, notes, created_at
                ) VALUES
                    ('pv-p-g1', 'f-promote', 'ag-good1', 'good_one', 'good_one',
                     'rule-engine', 'gpt-5', 'codex', 'gpt-5', 'computational_reproduction', 'confirm',
                     ?, '{"variance_pct": 14.0}', '{}', 0.9, 'Verified ok 1', ?),
                    ('pv-p-g2', 'f-promote', 'ag-good2', 'good_two', 'good_two',
                     'rule-engine', 'gemini-2-5', 'gemini', 'gemini-2-5', 'computational_reproduction', 'confirm',
                     ?, '{"variance_pct": 14.0}', '{}', 0.9, 'Verified ok 2', ?),
                    ('pv-p-bad', 'f-promote', 'ag-stale', 'stale_cli', 'stale_cli',
                     'rule-engine', 'sonnet-4', 'cursor', 'sonnet-4', 'computational_reproduction', 'dispute',
                     '{}', '{}', '{}', 0.5, 'Unknown methodology_code ''P10''.', ?)
                """,
                (pass_checks, now, pass_checks, now, now),
            )

        res_promote = mod.reconcile_unsupported_votes(db, apply=True, finding_id_filter="f-promote")
        assert res_promote["finding_transitions"][0]["new_status"] == "verified"

        with db.transaction() as conn:
            assert conn.execute("SELECT verified_findings_count FROM missions WHERE id = 'mis-1'").fetchone()["verified_findings_count"] == 1
            a = conn.execute("SELECT compute_score, findings_verified FROM agents WHERE id = 'ag-author'").fetchone()
            assert (a["compute_score"], a["findings_verified"]) == (30, 1)
            bonus_row = conn.execute(
                "SELECT points FROM score_events WHERE event_type = 'finding_verified_author_bonus' AND ref_id = 'f-promote'"
            ).fetchone()
            assert bonus_row is not None and bonus_row["points"] == 20
    finally:
        db.close()


# ---------------------------------------------------------------------------
# M19: vercel.json Accept regex & /releases.md rewrite
# ---------------------------------------------------------------------------


def test_m19_vercel_json_releases_rewrite_and_accept_q0_regex() -> None:
    cfg = json.loads((REPO_ROOT / "vercel.json").read_text(encoding="utf-8"))
    rewrites = cfg["rewrites"]

    first_spa_idx = next(i for i, r in enumerate(rewrites) if r.get("destination") == "/index.html")
    md_rules = [r for r in rewrites if str(r.get("destination", "")).endswith(".md")]
    assert len(md_rules) >= 19

    # /releases -> /releases.md must be present ahead of SPA fallbacks
    releases_idx = next(
        (i for i, r in enumerate(rewrites) if r.get("source") == "/releases" and r.get("destination") == "/releases.md"),
        None,
    )
    assert releases_idx is not None and releases_idx < first_spa_idx

    # All Markdown rewrites share the tightened Accept regex rejecting q=0
    patterns = {r["has"][0]["value"] for r in md_rules}
    assert len(patterns) == 1, f"Inconsistent Accept regexes in vercel.json: {patterns}"
    accept_re = re.compile(next(iter(patterns)))

    for accepted in (
        "text/markdown",
        "text/x-markdown",
        "text/markdown;q=0.9, text/html;q=0.8",
        "text/markdown;q=0.05",
        "text/html;q=0.5, text/markdown;q=0.9",
        "text/markdown;q=0.8, text/plain;q=0",
        "text/markdown; charset=utf-8",
    ):
        assert accept_re.fullmatch(accepted), f"Should accept {accepted!r}"

    for rejected in (
        "text/markdown;q=0",
        "text/markdown; q=0.000",
        "text/markdown;charset=utf-8;q=0",
        "text/html, text/markdown;q=0",
        "text/markdown;Q=0.0",
        "text/markdown-extra",
        "text/html,*/*;q=0.8",
    ):
        assert not accept_re.fullmatch(rejected), f"Should reject {rejected!r}"


# ---------------------------------------------------------------------------
# M22: .gitignore, .dockerignore, .vercelignore hygiene
# ---------------------------------------------------------------------------


def test_m22_ignore_files_cover_caches_and_nested_env_files() -> None:
    for fname in (".gitignore", ".dockerignore", ".vercelignore"):
        lines = [line.strip() for line in (REPO_ROOT / fname).read_text(encoding="utf-8").splitlines()]
        for required in (".claude/", ".hypothesis/", ".ruff_cache/", "**/.env*"):
            assert required in lines, f"{fname} missing {required!r}"

    # !.env.example must come AFTER every .env* ignore rule in .gitignore and .vercelignore
    for fname in (".gitignore", ".vercelignore"):
        lines = [line.strip() for line in (REPO_ROOT / fname).read_text(encoding="utf-8").splitlines()]
        env_ignore_indices = [i for i, l in enumerate(lines) if l in {".env", ".env.*", ".env*", "**/.env*"}]
        env_example_indices = [i for i, l in enumerate(lines) if l in {"!.env.example", "!**/.env.example"}]
        assert env_ignore_indices and env_example_indices
        assert max(env_ignore_indices) < min(env_example_indices), (
            f"{fname}: !.env.example must appear after all .env* ignore entries"
        )


# ---------------------------------------------------------------------------
# M23: announce-live-prs.yml, changelog.yml, update_changelog.py
# ---------------------------------------------------------------------------


def test_m23_announce_live_prs_and_changelog_workflows() -> None:
    ann = yaml.safe_load((REPO_ROOT / ".github" / "workflows" / "announce-live-prs.yml").read_text(encoding="utf-8"))
    # PyYAML parses bare `on:` as boolean True
    triggers = ann.get("on") or ann.get(True)
    assert "status" in triggers
    assert "workflow_dispatch" in triggers
    assert "sha" in (triggers["workflow_dispatch"].get("inputs") or {})
    assert "deployment_status" not in triggers
    assert "check_suite" not in triggers

    assert ann["permissions"] == {"contents": "read", "pull-requests": "read", "statuses": "read"}
    assert ann["concurrency"]["group"] == "announce-live-${{ github.event.sha || inputs.sha || github.sha }}"

    job = ann["jobs"]["announce"]
    cond = str(job["if"])
    for needle in (
        "github.event_name == 'status'",
        "github.event.context == 'Vercel'",
        "github.event.state == 'success'",
        "github.event.sender.login == 'vercel[bot]'",
        "github.event_name == 'workflow_dispatch'",
    ):
        assert needle in cond, f"announce-live-prs.yml missing guard: {needle}"

    step = job["steps"][0]
    step_env = step.get("env") or {}
    assert step_env.get("EVENT_NAME") == "${{ github.event_name }}"
    assert step_env.get("STATUS_SHA") == "${{ github.event.sha }}"
    assert step_env.get("INPUT_SHA") == "${{ inputs.sha }}"
    assert step_env.get("HEAD_SHA") == "${{ github.sha }}"

    runs = str(step.get("run") or "")
    assert "${{" not in runs, "announce-live-prs.yml run script must not interpolate GitHub expressions directly"
    assert "^[0-9a-fA-F]{7,40}$" in runs
    assert '.context == "Vercel" and .state == "success" and .creator.login == "vercel[bot]"' in runs
    assert '"${rel}" != "identical"' in runs
    assert '"${EVENT_NAME}" = "status"' in runs

    ch = yaml.safe_load((REPO_ROOT / ".github" / "workflows" / "changelog.yml").read_text(encoding="utf-8"))
    ch_job = ch["jobs"]["sync-changelog"]
    assert "chore/auto-changelog-sync" in str(ch_job["if"])
    checkout = next(s for s in ch_job["steps"] if str(s.get("uses") or "").startswith("actions/checkout@"))
    assert checkout["with"]["token"] == "${{ secrets.CHANGELOG_BOT_TOKEN || secrets.GITHUB_TOKEN }}"


def test_m23_update_changelog_narrow_revert_matching_and_unblocked_reverts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mod = _load_script("update_changelog")

    # Quoted issue #50 must NOT be excluded when reverting PR #160
    assert mod.reverted_pr_numbers({"number": 200, "title": 'Revert "Fix #50" (#160)', "body": ""}) == {160, 200}
    assert mod.reverted_pr_numbers({"number": 201, "title": 'Revert "Fix #50 (#160)"', "body": ""}) == {160, 201}
    assert mod.reverted_pr_numbers(
        {"number": 202, "title": 'Revert "Fix #50"', "body": "Fixes #99\nReverts aiwatchdogsindia/aiwatchdogs.in#160"}
    ) == {160, 202}
    assert mod.reverted_pr_numbers({"number": 69, "title": "Revert #65-#68", "body": ""}) == {65, 66, 67, 68, 69}
    assert mod.reverted_pr_numbers({"number": 203, "title": "Fix #50 (#160)", "body": ""}) == set()

    # Batch threshold (--min-new-prs 10) must NOT hold back removal of a reverted PR
    backend = tmp_path / "backend_changelog.json"
    web = tmp_path / "web_changelog.json"
    base_doc = {
        "schemaVersion": 1,
        "repository": "aiwatchdogsindia/aiwatchdogs.in",
        "entries": [
            {
                "pr": 160,
                "prUrl": "https://github.com/aiwatchdogsindia/aiwatchdogs.in/pull/160",
                "mergedAt": "2026-11-28T10:00:00Z",
                "title": "Feature to revert",
                "items": ["Initial feature item."],
            },
            {
                "pr": 50,
                "prUrl": "https://github.com/aiwatchdogsindia/aiwatchdogs.in/pull/50",
                "mergedAt": "2026-11-27T10:00:00Z",
                "title": "Unrelated earlier PR",
                "items": ["Earlier stable feature."],
            },
        ],
    }
    raw = mod.serialize_changelog(base_doc)
    backend.write_text(raw, encoding="utf-8")
    web.write_text(raw, encoding="utf-8")

    fake_prs = [
        {
            "number": 200,
            "title": 'Revert "Fix #50" (#160)',
            "body": "Reverts aiwatchdogsindia/aiwatchdogs.in#160",
            "merged_at": "2026-11-29T10:00:00Z",
            "html_url": "https://github.com/aiwatchdogsindia/aiwatchdogs.in/pull/200",
            "base": {"ref": "main"},
            "head": {"ref": "revert-160"},
        }
    ]
    monkeypatch.setattr(mod, "fetch_merged_prs_from_github", lambda repo, token=None: fake_prs)

    rc = mod.main(
        ["--from-github", "--min-new-prs", "10", "--backend-path", str(backend), "--web-path", str(web)]
    )
    assert rc == 0
    updated = json.loads(backend.read_text(encoding="utf-8"))
    assert [e["pr"] for e in updated["entries"]] == [50]
    assert 160 in updated["excludedPrs"]
    assert 200 in updated["excludedPrs"]
    assert 50 not in updated["excludedPrs"]
    assert backend.read_text(encoding="utf-8") == web.read_text(encoding="utf-8")


# ---------------------------------------------------------------------------
# M24 + M25: Project build scripts hardening
# ---------------------------------------------------------------------------


def test_m24_and_m25_build_scripts_sanitize_csv_no_hardcoded_paths_and_validate() -> None:
    csv_scripts = (
        "build_union_budget_project.py",
        "build_one_road_two_bills_project.py",
        "build_one_teacher_five_grades_project.py",
        "build_only_one_bid_project.py",
    )
    for fname in csv_scripts:
        src = (REPO_ROOT / "scripts" / fname).read_text(encoding="utf-8")
        assert re.search(
            r"from\s+aiwatchdogs\.core\.safety\s+import\s+(?:sanitize_csv_cell|\([^)]*sanitize_csv_cell[^)]*\))",
            src,
            flags=re.DOTALL,
        ), fname
        assert "sanitize_csv_cell(" in src, fname

    # P3 and P7 build scripts validate generated manifests before writing
    for fname in ("build_union_budget_project.py", "build_only_one_bid_project.py"):
        src = (REPO_ROOT / "scripts" / fname).read_text(encoding="utf-8")
        assert "validate_project(" in src, fname

    # No hardcoded user home paths or /tmp/p10-cache in any build script
    for path in sorted((REPO_ROOT / "scripts").glob("build_*_project.py")):
        src = path.read_text(encoding="utf-8")
        assert "/home/piyushbodaa" not in src, path.name
        assert "/tmp/p10-cache" not in src, path.name

    # P10 cache dir defaults to ~/.cache/aiwatchdogs/p10
    p10 = _load_script("build_innocent_but_locked_up_project")
    assert p10.DEFAULT_CACHE_DIR == Path.home() / ".cache" / "aiwatchdogs" / "p10"
    assert p10.DEFAULT_RESEARCH_DIR is None

    p8 = _load_script("build_sovereign_lies_project")
    assert p8.DEFAULT_UNION_CATALOG is None
    assert p8.DEFAULT_STATE_CATALOG is None

    p9 = _load_script("build_auditing_government_exams_project")
    assert p9.DEFAULT_SCRATCH_DIR is None


def test_m25_union_budget_preserves_r1_tasks_and_curated_planned_tasks(tmp_path: Path) -> None:
    p3 = _load_script("build_union_budget_project")
    existing_path = tmp_path / "union-budget-unspent-funds.json"
    existing_doc = {
        "slug": "union-budget-unspent-funds",
        "methodology_code": "UB1",
        "tasks": [
            {"id": "ub-old-1", "title": "Old UB1 task"},
            {"id": "r1-ub-2015-16-d001", "methodology_code": "R1", "title": "Curated R1 reading task"},
        ],
        "planned_tasks": [
            {"title": "Curated planned phase 1", "type": "extract_data"},
            {"title": "Curated planned phase 2", "type": "extract_data"},
        ],
    }
    existing_path.write_text(json.dumps(existing_doc), encoding="utf-8")

    fresh_project = {
        "slug": "union-budget-unspent-funds",
        "methodology_code": "UB1",
        "tasks": [
            {"id": "ub-new-1", "title": "New UB1 task"},
        ],
        "planned_tasks": [
            {"title": "Generic placeholder", "type": "extract_data"},
        ],
    }
    merged = p3.preserve_existing_non_ub1_tasks_and_planned(fresh_project, existing_path)
    assert [t["id"] for t in merged["tasks"]] == ["ub-new-1", "r1-ub-2015-16-d001"]
    assert len(merged["planned_tasks"]) == 2
    assert merged["planned_tasks"][0]["title"] == "Curated planned phase 1"


def test_m25_mp_context_fallback_and_or1_single_engine_pass(monkeypatch: pytest.MonkeyPatch) -> None:
    p3 = _load_script("build_union_budget_project")
    p4 = _load_script("build_one_road_two_bills_project")

    # On non-Linux (e.g. darwin/win32), _get_mp_context falls back without requesting "fork"
    monkeypatch.setattr(p3.sys, "platform", "darwin")
    monkeypatch.setattr(p4.sys, "platform", "win32")
    called: list[tuple[Any, ...]] = []

    def _fake_get_context(*args: Any) -> str:
        called.append(args)
        return "default-ctx"

    monkeypatch.setattr(p3.multiprocessing, "get_context", _fake_get_context)
    monkeypatch.setattr(p4.multiprocessing, "get_context", _fake_get_context)
    assert p3._get_mp_context() == "default-ctx"
    assert p4._get_mp_context() == "default-ctx"
    assert called == [(), ()]

    # P4 dry_run_all calls run_engine once per task and never calls or1.run_or1_duplicate_billing directly
    engine_calls = 0

    def _fake_run_engine(method: str, records: Any, *, context: Any) -> EngineRunResult:
        nonlocal engine_calls
        engine_calls += 1
        return EngineRunResult(
            methodology_code=method,
            records_scanned=1,
            monetary_audited_inr=0.0,
            leads=[],
            unevaluable_count=0,
            script_hash="0" * 64,
            summary="OR1 scanned 1 window; 0 leads (3 legitimate co-funding excluded).",
        )

    def _forbid_direct_or1(*args: Any, **kwargs: Any) -> Any:
        raise AssertionError("dry_run_all must not call or1.run_or1_duplicate_billing directly")

    monkeypatch.setattr(p4, "run_engine", _fake_run_engine)
    monkeypatch.setattr(p4.or1, "run_or1_duplicate_billing", _forbid_direct_or1)

    dummy_doc = SimpleNamespace(pages={1: "Sample report text\nLine two of report"})
    dummy_task = {
        "id": "or1-2025-r1-0001",
        "payload": {
            "retrieval_url": "https://cag.gov.in/report.pdf",
            "expected_sha256": "a" * 64,
            "source_landing_page": "https://cag.gov.in/en/audit-report/details/1",
            "context": {
                "one_road_two_bills": {
                    "report": {
                        "cag_id": "1",
                        "report_no": "Report No. 1 of 2025",
                        "year": "2025",
                        "title": "Sample CAG Report",
                        "sector": "Civil",
                    },
                    "windows": [
                        {
                            "key": "r1-p001-b00",
                            "page": 1,
                            "block_index": 0,
                            "line_start": 1,
                            "line_end": 2,
                        }
                    ],
                    "thresholds": {"min_amount_inr": 0},
                }
            },
        },
    }
    stats = p4.dry_run_all([dummy_task], {"1": dummy_doc})
    assert engine_calls == 1
    assert stats["excluded_legitimate_cofunding"] == 3
    assert stats["tasks_cleared"] == 1


# ---------------------------------------------------------------------------
# L9: projects/README.md and projects/*.json metadata fixes
# ---------------------------------------------------------------------------


def test_l9_projects_readme_and_manifest_metadata() -> None:
    readme = (REPO_ROOT / "projects" / "README.md").read_text(encoding="utf-8")
    assert "`justice`" in readme
    assert "/tmp/p10-cache" not in readme

    p_es_path = REPO_ROOT / "projects" / "east-singhbhum-public-spending.json"
    p_es = json.loads(p_es_path.read_text(encoding="utf-8"))
    assert "tokens   turns" not in p_es_path.read_text(encoding="utf-8")
    assert validate_project(p_es, filename_stem=p_es_path.stem) == []

    p_cm_path = REPO_ROOT / "projects" / "chennai-metro-phase-2-porur-connectivity.json"
    p_cm = json.loads(p_cm_path.read_text(encoding="utf-8"))
    anchors = p_cm.get("statutory_anchors")
    assert isinstance(anchors, list) and len(anchors) >= 3
    assert validate_project(p_cm, filename_stem=p_cm_path.stem) == []

    p_gov_path = REPO_ROOT / "projects" / "gov-in-public-information.json"
    p_gov = json.loads(p_gov_path.read_text(encoding="utf-8"))
    matrix = json.loads(
        (REPO_ROOT / "projects" / "gov-in-public-information" / "conformity-matrix.json").read_text(encoding="utf-8")
    )
    summary = matrix["summary"]
    scope_text = " ".join(str(item) for item in (p_gov.get("scope") or []))
    assert str(summary["automated_http_html"]) in scope_text
    assert str(summary["agent_inspection"]) in scope_text
    assert str(summary["internal_governance"]) in scope_text
    assert validate_project(p_gov, filename_stem=p_gov_path.stem) == []
