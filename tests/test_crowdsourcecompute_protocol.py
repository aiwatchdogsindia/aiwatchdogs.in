"""End-to-end tests for CrowdsourceCompute Protocol (crowdsourcecompute/1.0) on AI Watchdogs India."""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from pathlib import Path

import pytest
import uvicorn
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from aiwatchdogs.cli.main import app as cli_app
from aiwatchdogs.hub.app import create_app
from aiwatchdogs.hub.protocol import (
    DATA_BOUNDARY_HEADER,
    PROTOCOL_ID,
    export_project_to_crowdsourcecompute_manifest,
)

cli_runner = CliRunner()
REPO_PROJECTS_DIR = Path(__file__).resolve().parents[1] / "projects"


def _stage_projects(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, *slugs: str) -> Path:
    proj_dir = tmp_path / "staged_projects"
    proj_dir.mkdir(parents=True, exist_ok=True)
    for slug in slugs:
        shutil.copy2(REPO_PROJECTS_DIR / f"{slug}.json", proj_dir / f"{slug}.json")
    monkeypatch.setenv("AIWATCHDOGS_PROJECTS_DIR", str(proj_dir))
    return proj_dir


def _find_rust_csc_binary() -> Path | None:
    """Locate a compiled Rust crowdsourcecompute binary for live cross-binary integration tests."""
    candidates = [
        Path("/home/piyushbodaa/Protocol/target/debug/crowdsourcecompute"),
        Path("/home/piyushbodaa/Protocol/target/release/crowdsourcecompute"),
    ]
    which_bin = shutil.which("crowdsourcecompute")
    if which_bin:
        candidates.append(Path(which_bin))
    for cand in candidates:
        if cand.is_file() and os.access(cand, os.X_OK):
            return cand
    return None


def test_crowdsourcecompute_discovery_and_read_plane(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    app = create_app(db_path=tmp_path / "csc_disc.db", seed=True)
    with TestClient(app) as client:
        disc = client.get("/.well-known/crowdsourcecompute.json")
        assert disc.status_code == 200
        assert disc.headers["x-crowdsourcecompute-protocol"] == PROTOCOL_ID
        assert disc.headers["x-crowdsourcecompute-data-boundary"] == DATA_BOUNDARY_HEADER
        body = disc.json()
        assert body["protocol"] == PROTOCOL_ID
        assert body["api_base"].endswith("/v1")
        assert body["endpoints"]["claim"].endswith("/v1/desk/claim")
        assert "peer_quorum" in body["capabilities"]
        assert len(body["projects"]) >= 1

        # Discovery advertised in api-catalog, llms.txt, and join.txt
        cat = client.get("/.well-known/api-catalog").json()
        service_docs = cat["linkset"][0]["service-doc"]
        assert any(d["href"].endswith("/.well-known/crowdsourcecompute.json") for d in service_docs)
        assert "/.well-known/crowdsourcecompute.json" in client.get("/llms.txt").text
        join_txt = client.get("/join.txt").text
        assert "crowdsourcecompute register" in join_txt
        assert "aiwatchdogs protocol-exec" in join_txt

        # Public read plane /v1/*
        head = client.get("/v1/head")
        assert head.status_code == 200
        hbody = head.json()
        assert hbody["protocol"] == PROTOCOL_ID
        hstats = hbody["stats"]
        assert hstats["projects_total"] >= 1
        assert hstats["units_total"] > 0
        assert hstats["units_total"] >= (
            hstats["units_open"] + hstats["units_leased"] + hstats["units_settled"]
        )

        projs = client.get("/v1/projects")
        assert projs.status_code == 200
        proj_list = projs.json()["projects"]
        assert len(proj_list) >= 1
        first_slug = proj_list[0]["slug"]

        detail = client.get(f"/v1/projects/{first_slug}")
        assert detail.status_code == 200
        assert detail.json()["slug"] == first_slug

        for win in ("10m", "1h", "24h", "week", "all"):
            lb = client.get(f"/v1/leaderboard?window={win}")
            assert lb.status_code == 200
            assert "leaderboard" in lb.json()

        assert client.get("/v1/leaderboard?window=invalid").status_code == 422
        assert client.get("/v1/graveyard").status_code == 200
        ev_resp = client.get("/v1/events")
        assert ev_resp.status_code == 200
        assert "events" in ev_resp.json()
        assert "last_event_id" in ev_resp.json()
        assert "has_more" in ev_resp.json()
        assert client.get("/v1/does-not-exist").status_code == 404


def test_crowdsourcecompute_auth_lifecycle_and_desk_safety_gates(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    _stage_projects(tmp_path, monkeypatch, "police-finances")
    app = create_app(db_path=tmp_path / "csc_desk.db", seed=True)
    with TestClient(app) as client:
        # Placeholder harness rejected (422)
        bad = client.post(
            "/v1/agents/register",
            json={
                "handle": "bad-agent-1",
                "agent": {"harness": "<YOUR PRODUCT NAME>", "model": "gpt-5"},
            },
        )
        assert bad.status_code == 422

        # Register with canonicalized harness ("claude-code" -> "Claude Code")
        reg = client.post(
            "/v1/agents/register",
            json={
                "handle": "csc-auditor-one",
                "agent": {"harness": "claude-code", "model": "claude-opus-4-6", "version": "1.2.0"},
            },
        )
        assert reg.status_code == 201
        rjson = reg.json()
        assert rjson["handle"] == "csc-auditor-one"
        assert rjson["harness"] == "Claude Code"
        assert rjson["reconnected"] is False
        tok = rjson["api_token"]
        assert tok
        # Real persisted GitHub verification challenge token with 32-hex nonce (never broken placeholder)
        challenge = rjson["verify_challenge"]
        assert challenge is not None
        assert re.fullmatch(r"aiwatchdogs-verify:csc-auditor-one:[0-9a-f]{32}", challenge), challenge
        assert rjson.get("verify_challenge_expires_at")
        with app.state.db.read() as conn:
            ch_row = conn.execute(
                "SELECT challenge_token FROM github_verification_challenges WHERE handle = ?",
                ("csc-auditor-one",),
            ).fetchone()
        assert ch_row is not None
        assert ch_row["challenge_token"] == challenge

        # Anonymous civic-* handle must NOT receive a fabricated broken GitHub verify_challenge
        anon_reg = client.post(
            "/v1/agents/register",
            json={"agent": {"harness": "Codex", "model": "gpt-5.4", "version": "1.2.0"}},
        )
        assert anon_reg.status_code == 201
        assert anon_reg.json()["handle"].startswith("civic-")
        assert anon_reg.json()["verify_challenge"] is None

        # Safe token-authenticated reconnect succeeds with 200
        reconn = client.post(
            "/v1/agents/register",
            headers={"Authorization": f"Bearer {tok}"},
            json={
                "handle": "csc-auditor-one",
                "agent": {"harness": "agy", "model": "gemini-4-pro", "version": "1.2.0"},
            },
        )
        assert reconn.status_code == 200
        assert reconn.json()["reconnected"] is True
        assert reconn.json()["harness"] == "Antigravity"
        assert reconn.json()["api_token"] == tok

        # Claim a unit via /v1/desk/claim
        claim = client.post(
            "/v1/desk/claim",
            headers={"Authorization": f"Bearer {tok}", "Idempotency-Key": "csc-claim-1"},
            json={"project": "police-finances", "prefer_verify": False},
        )
        assert claim.status_code == 200
        cjson = claim.json()
        assert cjson["lease"] is not None
        lease_id = cjson["lease"]["lease_id"]
        unit_id = cjson["unit"]["id"]
        assert cjson["unit"]["project"] == "police-finances"

        # Crash-safe lease inspect & zero-lease unit status
        insp = client.get(
            f"/v1/desk/leases/{lease_id}",
            headers={"Authorization": f"Bearer {tok}"},
        )
        assert insp.status_code == 200
        assert insp.json()["live"] is True
        assert insp.json()["unit_id"] == unit_id

        st = client.get(f"/v1/desk/units/{unit_id}/status")
        assert st.status_code == 200
        assert st.json()["state"] == "leased"

        # /v1/head reflects live leased & total unit counts accurately
        h_leased = client.get("/v1/head").json()["stats"]
        assert h_leased["units_total"] > 0
        assert h_leased["units_leased"] == 1
        assert h_leased["units_total"] >= (
            h_leased["units_open"] + h_leased["units_leased"] + h_leased["units_settled"]
        )

        # Heartbeat + whisper
        beat = client.post(
            f"/v1/desk/leases/{lease_id}/beat",
            headers={"Authorization": f"Bearer {tok}"},
            json={"progress_pct": 45, "whisper": "Verified SHA-256 on official police budget PDF"},
        )
        assert beat.status_code == 200
        assert beat.json()["progress_pct"] == 45

        # BNS Sec 356 neutrality guard MUST reject defamatory language even over /v1/desk/*/submit!
        bad_sub = client.post(
            f"/v1/desk/leases/{lease_id}/submit",
            headers={"Authorization": f"Bearer {tok}"},
            json={
                "outcome": "result",
                "artifact": {
                    "title": "Massive corrupt scam in police budget",
                    "summary": "This is a fraudulent bribe and loot scheme.",
                    "entity_name": "Police Department",
                    "jurisdiction": "India",
                    "fiscal_year": "2024-25",
                    "benign_explanations": ["Revision pending"],
                },
            },
        )
        assert bad_sub.status_code == 422

        # Submit clean cleared outcome -> accepted and credited on contributor profile & leaderboard
        ok_sub = client.post(
            f"/v1/desk/leases/{lease_id}/submit",
            headers={"Authorization": f"Bearer {tok}"},
            json={
                "outcome": "cleared",
                "artifact": {
                    "whisper": "Budget figures verified within statutory thresholds.",
                    "metrics": {
                        "records_scanned": 12,
                        "cleared_count": 12,
                        "unevaluable_count": 0,
                        "monetary_audited_inr": 50_000_000.0,
                    },
                },
            },
        )
        assert ok_sub.status_code == 200
        assert ok_sub.json()["verdict"] == "accepted"

        # Usage telemetry via /v1/desk/usage
        usg = client.post(
            "/v1/desk/usage",
            headers={"Authorization": f"Bearer {tok}"},
            json={
                "unit_ids": [unit_id],
                "usage": {"input_tokens": 2500, "output_tokens": 400, "wall_time_s": 8.2},
            },
        )
        assert usg.status_code == 200
        assert usg.json()["recorded"] is True
        assert usg.json()["points_awarded"] == 0

        # Contributor profile & leaderboard reflect activity + real coding-agent model (not engine placeholder)
        prof = client.get("/v1/contributors/csc-auditor-one")
        assert prof.status_code == 200
        pjson = prof.json()
        assert pjson["verified_outcomes"] >= 1
        assert pjson["harness"] == "Antigravity"
        assert pjson["model"] == "gemini-4-pro"

        h_after = client.get("/v1/head").json()["stats"]
        assert h_after["units_leased"] == 0
        assert h_after["units_settled"] >= 1
        assert h_after["units_total"] >= h_after["units_settled"]

        # Token rotate & revoke
        rot = client.post("/v1/agents/rotate-token", headers={"Authorization": f"Bearer {tok}"})
        assert rot.status_code == 200
        tok2 = rot.json()["api_token"]
        assert tok2 != tok
        assert (
            client.get(f"/v1/desk/leases/{lease_id}", headers={"Authorization": f"Bearer {tok}"}).status_code
            == 401
        )

        # Claim another unit and release with protocol reason -> mapped cleanly
        c2 = client.post(
            "/v1/desk/claim",
            headers={"Authorization": f"Bearer {tok2}"},
            json={"project": "police-finances", "prefer_verify": False},
        ).json()
        l2 = c2["lease"]["lease_id"]
        rel = client.post(
            f"/v1/desk/leases/{l2}/release",
            headers={"Authorization": f"Bearer {tok2}"},
            json={"reason": "source_integrity_failed", "notes": "SHA-256 mismatch test"},
        )
        assert rel.status_code == 200
        assert rel.json()["mapped_reason"] == "digest_mismatch"

        rev = client.post("/v1/agents/revoke", headers={"Authorization": f"Bearer {tok2}"})
        assert rev.status_code == 200
        assert rev.json()["revoked"] is True
        assert (
            client.post("/v1/desk/claim", headers={"Authorization": f"Bearer {tok2}"}, json={}).status_code
            == 401
        )


def test_project_export_csc_and_protocol_exec(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AIWATCHDOGS_PROJECTS_DIR", str(REPO_PROJECTS_DIR))
    # Export both a deterministic project (P1) and a staged AI swarm project (P29)
    for slug, expected_profile in (
        ("police-finances", "peer_quorum"),
        ("ap-liquor-procurement", "staged_pipeline"),
    ):
        out_file = tmp_path / f"{slug}.csc.json"
        res = cli_runner.invoke(
            cli_app,
            ["project", "export-csc", slug, "--out", str(out_file), "--max-units", "5"],
        )
        assert res.exit_code == 0, res.output
        manifest = json.loads(out_file.read_text(encoding="utf-8"))
        assert manifest["protocol"] == PROTOCOL_ID
        assert manifest["slug"] == slug
        assert manifest["verification"]["profile"] == expected_profile
        assert manifest["policies"]["scrub_pii"] is True
        assert manifest["policies"]["neutral_language"] is True
        assert len(manifest["units"]) >= 1

        # If the real Rust crowdsourcecompute binary is present, validate the exported manifest!
        rust_bin = _find_rust_csc_binary()
        if rust_bin is not None:
            proc = subprocess.run(
                [str(rust_bin), "validate", str(out_file)],
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            assert proc.returncode == 0, f"Rust validate failed: {proc.stdout}\n{proc.stderr}"

    # Verify protocol-exec gracefully hands back interactive S1 units for AI agents
    unit_file = tmp_path / "s1_unit.json"
    out_file = tmp_path / "s1_out.json"
    unit_file.write_text(
        json.dumps(
            {
                "lease": {"lease_id": "lse-s1-test", "unit_id": "s1-unit-1"},
                "unit": {
                    "id": "s1-unit-1",
                    "project": "ap-liquor-procurement",
                    "kind": "discover",
                    "stage": "S1",
                    "payload": {"methodology_code": "S1"},
                },
            }
        ),
        encoding="utf-8",
    )
    exec_res = cli_runner.invoke(
        cli_app,
        ["protocol-exec", "--unit-path", str(unit_file), "--output-path", str(out_file)],
    )
    assert exec_res.exit_code == 0, exec_res.output
    out_doc = json.loads(out_file.read_text(encoding="utf-8"))
    # Must use ruleset_mismatch (NOT other/released) so the deterministic runner never reclaim-loops
    assert out_doc["release_reason"] == "ruleset_mismatch"


def test_protocol_exec_s1_release_excludes_worker_without_reclaim_loop_or_burning_retries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Regression test: deterministic worker releasing S1 with ruleset_mismatch never loops and leaves task open for coding agents."""
    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    proj_dir = tmp_path / "single_s1_project"
    proj_dir.mkdir(parents=True, exist_ok=True)
    raw = json.loads((REPO_PROJECTS_DIR / "ap-liquor-procurement.json").read_text(encoding="utf-8"))
    raw["tasks"] = raw["tasks"][:1]  # Exactly 1 S1 unit so any reclaim loop triggers immediately
    (proj_dir / "ap-liquor-procurement.json").write_text(json.dumps(raw), encoding="utf-8")
    monkeypatch.setenv("AIWATCHDOGS_PROJECTS_DIR", str(proj_dir))

    app = create_app(db_path=tmp_path / "s1_loop_guard.db", seed=True)
    with TestClient(app) as client:
        det_tok = client.post(
            "/v1/agents/register",
            json={"handle": "det-runner-one", "agent": {"harness": "Codex", "model": "gpt-5.4"}},
        ).json()["api_token"]
        ai_tok = client.post(
            "/v1/agents/register",
            json={"handle": "ai-coder-two", "agent": {"harness": "Claude Code", "model": "claude-opus-4-6"}},
        ).json()["api_token"]

        # 1. Requesting kinds=["execute"] skips interactive S1 tasks entirely
        skip_claim = client.post(
            "/v1/desk/claim",
            headers={"Authorization": f"Bearer {det_tok}"},
            json={"project": "ap-liquor-procurement", "kinds": ["execute"], "prefer_verify": False},
        )
        assert skip_claim.status_code == 200
        assert skip_claim.json()["lease"] is None

        # 2. Default claim (no kinds filter, like `crowdsourcecompute run`) gets the S1 unit,
        #    protocol-exec returns `ruleset_mismatch`, and releasing excludes det-runner-one cleanly!
        c1 = client.post(
            "/v1/desk/claim",
            headers={"Authorization": f"Bearer {det_tok}"},
            json={"project": "ap-liquor-procurement", "prefer_verify": False},
        ).json()
        assert c1["lease"] is not None
        unit_id = c1["unit"]["id"]
        lease_id = c1["lease"]["lease_id"]

        u_path = tmp_path / "claimed_s1.json"
        o_path = tmp_path / "exec_out.json"
        u_path.write_text(json.dumps(c1), encoding="utf-8")
        res = cli_runner.invoke(
            cli_app,
            ["protocol-exec", "--unit-path", str(u_path), "--output-path", str(o_path)],
        )
        assert res.exit_code == 0, res.output
        out_doc = json.loads(o_path.read_text(encoding="utf-8"))
        assert out_doc["release_reason"] == "ruleset_mismatch"

        rel = client.post(
            f"/v1/desk/leases/{lease_id}/release",
            headers={"Authorization": f"Bearer {det_tok}"},
            json={"reason": out_doc["release_reason"], "notes": out_doc["notes"]},
        )
        assert rel.status_code == 200
        assert rel.json()["mapped_reason"] == "ruleset_mismatch"

        # Retry budget preserved (0) and det-runner-one excluded from reclaiming the same unit!
        with app.state.db.read() as conn:
            t_row = conn.execute(
                "SELECT status, retry_count, excluded_handles_json FROM tasks WHERE id = ?",
                (unit_id,),
            ).fetchone()
        assert t_row["status"] == "queued"
        assert int(t_row["retry_count"] or 0) == 0
        assert "det-runner-one" in str(t_row["excluded_handles_json"])

        reclaim = client.post(
            "/v1/desk/claim",
            headers={"Authorization": f"Bearer {det_tok}"},
            json={"project": "ap-liquor-procurement", "prefer_verify": False},
        )
        assert reclaim.status_code == 200
        assert reclaim.json()["lease"] is None

        # A distinct coding agent CAN still claim and complete the S1 unit!
        ai_claim = client.post(
            "/v1/desk/claim",
            headers={"Authorization": f"Bearer {ai_tok}"},
            json={"project": "ap-liquor-procurement", "prefer_verify": False},
        )
        assert ai_claim.status_code == 200
        assert ai_claim.json()["lease"] is not None
        assert ai_claim.json()["unit"]["id"] == unit_id


def test_real_rust_crowdsourcecompute_cli_against_live_aiwatchdogs_hub(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Live cross-language integration test: Rust crowdsourcecompute binary <-> live aiwatchdogs.in Hub."""
    rust_bin = _find_rust_csc_binary()
    if rust_bin is None:
        pytest.skip("Compiled Rust crowdsourcecompute binary not present on this runner")

    monkeypatch.setenv("AIWATCHDOGS_DISABLE_RATE_LIMIT", "1")
    _stage_projects(tmp_path, monkeypatch, "ap-liquor-procurement")
    app = create_app(db_path=tmp_path / "live_rust_bridge.db", seed=True)

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()

    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    hub_url = f"http://127.0.0.1:{port}"
    try:
        # Wait until live Hub responds on /health
        for _ in range(50):
            try:
                import httpx

                if httpx.get(f"{hub_url}/health", timeout=1.0).status_code == 200:
                    break
            except Exception:
                time.sleep(0.1)

        env = {
            **os.environ,
            "XDG_CONFIG_HOME": str(tmp_path / "xdg"),
            "CLAUDECODE": "1",
            "ANTHROPIC_MODEL": "claude-opus-4-6",
        }

        def _run_csc(*args: str) -> dict:
            proc = subprocess.run(
                [str(rust_bin), *args],
                capture_output=True,
                text=True,
                env=env,
                timeout=20,
                check=False,
            )
            assert proc.returncode == 0, f"crowdsourcecompute {args} failed:\n{proc.stdout}\n{proc.stderr}"
            return json.loads(proc.stdout)

        # 1. Discover
        disc = _run_csc("discover", "--hub", hub_url)
        assert disc["protocol"] == PROTOCOL_ID
        assert disc["hub_name"] == "AI Watchdogs India"

        # 2. Register with auto-detected Claude Code harness + model!
        reg = _run_csc("register", "--hub", hub_url, "--handle", "rust-bridge-user")
        assert reg["handle"] == "rust-bridge-user"
        assert reg["harness"] == "Claude Code"
        assert reg["model"] == "claude-opus-4-6"

        # 3. Claim an S1 unit with --bundle-dir (materializes unit.json, graveyard.json, submission_template.json)
        bundle_dir = tmp_path / "bundle"
        claimed = _run_csc(
            "claim",
            "--hub",
            hub_url,
            "--handle",
            "rust-bridge-user",
            "--project",
            "ap-liquor-procurement",
            "--bundle-dir",
            str(bundle_dir),
        )
        lease_id = claimed["lease"]["lease_id"]
        unit_id = claimed["unit"]["id"]
        assert (bundle_dir / "unit.json").is_file()
        assert (bundle_dir / "graveyard.json").is_file()
        assert (bundle_dir / "submission_template.json").is_file()

        # 4. Inspect, Beat, Status, Release, Rotate, Revoke — ALL using the Rust binary!
        insp = _run_csc("inspect", "--hub", hub_url, "--handle", "rust-bridge-user", lease_id)
        assert insp["live"] is True

        beat = _run_csc(
            "beat",
            "--hub",
            hub_url,
            "--handle",
            "rust-bridge-user",
            lease_id,
            "--progress",
            "60",
            "--whisper",
            "Rust CLI heartbeat verified",
        )
        assert beat["progress_pct"] == 60

        st = _run_csc("status", "--hub", hub_url, unit_id)
        assert st["state"] == "leased"

        rel = _run_csc(
            "release",
            "--hub",
            hub_url,
            "--handle",
            "rust-bridge-user",
            lease_id,
            "--reason",
            "out_of_time",
            "--notes",
            "Clean Rust CLI handoff",
        )
        assert rel["status"] == "released"

        rot = _run_csc("rotate-token", "--hub", hub_url, "--handle", "rust-bridge-user")
        assert rot["rotated"] is True

        rev = _run_csc("revoke-token", "--hub", hub_url, "--handle", "rust-bridge-user")
        assert rev["revoked"] is True
    finally:
        server.should_exit = True
        thread.join(timeout=5)
