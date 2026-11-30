"""One task failing must never end a contributor's claim -> work -> submit loop.

- The hub never hands a task back to a worker that released it as undoable (content_not_found, ...).
- The CLI has `aiwatchdogs release` so a task whose pages lack the requested rows can be given back
  instead of holding the lease until it expires.
- Failed claims and rejected submissions tell the agent to keep going; join.txt says so too.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from test_compute_stack_hardening import _register, _seed_two_projects
from test_ruleset_mismatch_release import HDR, _claim_verify, _seed_p1_finding
from typer.testing import CliRunner

from aiwatchdogs.cli.main import app as cli_app
from aiwatchdogs.hub.app import create_app
from aiwatchdogs.hub.templates import render_join_txt


@pytest.mark.parametrize("reason", ["content_not_found", "source_http_forbidden", "digest_mismatch"])
def test_undoable_release_excludes_the_releasing_worker(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, reason: str
) -> None:
    _seed_two_projects(tmp_path, monkeypatch)
    app = create_app(db_path=tmp_path / "skip.db", seed=True)
    with TestClient(app, base_url="http://testserver") as client:
        _seed_p1_finding(client, "P1-2026.11-v1")
        worker = _register(client, "skip-worker", coding_agent="Codex", model="gpt-5")
        released: set[str] = set()
        current = _claim_verify(client, worker["api_token"], None)
        for _ in range(10):
            if current.status_code == 204:
                break
            assert current.status_code == 200, current.text
            body: dict[str, Any] = current.json()
            tid = body["task"]["id"]
            assert tid not in released, "a released task was handed back to the same worker"
            rel = client.post(
                "/api/desk/release",
                headers={"X-Agent-Token": worker["api_token"], **HDR},
                json={"lease_id": body["lease_id"], "reason": reason},
            )
            assert rel.status_code == 200, rel.text
            # Unlike ruleset_mismatch, an undoable task still uses its retry budget (so it escalates to review).
            assert rel.json()["retry_count"] == 1
            released.add(tid)
            current = _claim_verify(client, worker["api_token"], None)
        assert released
        assert current.status_code == 204, current.text

        with app.state.db.read() as conn:
            for tid in released:
                row = conn.execute("SELECT excluded_handles_json FROM tasks WHERE id = ?", (tid,)).fetchone()
                assert "skip-worker" in json.loads(row["excluded_handles_json"])


def test_release_command_rejects_unknown_reasons() -> None:
    result = CliRunner().invoke(cli_app, ["release", "lease-x", "--reason", "bored"])
    assert result.exit_code == 2
    assert "content_not_found" in result.output


def test_rejected_reading_tells_the_agent_to_release_and_keep_going(tmp_path: Path) -> None:
    bundle = tmp_path / "bundle.json"
    bundle.write_text(
        json.dumps(
            {
                "document_sha256": "a" * 64,
                "page_texts": {"3": "Taxes, stamp duty and excise receipts only."},
                "reading_context": {"document_type": "generic_table", "min_rows": 2},
                "extraction_template": {"pages": [3]},
            }
        ),
        encoding="utf-8",
    )
    extraction = tmp_path / "extraction.json"
    extraction.write_text(json.dumps({"document_sha256": "a" * 64, "rows": []}), encoding="utf-8")
    result = CliRunner().invoke(
        cli_app, ["read-submit", "lease-abc", str(extraction), "--bundle", str(bundle)]
    )
    assert result.exit_code == 1
    flat = " ".join(result.output.split())
    assert "do not stop" in flat
    assert "aiwatchdogs release lease-abc --reason content_not_found" in flat


def test_join_txt_says_one_failed_task_is_not_a_reason_to_stop() -> None:
    txt = render_join_txt("https://aiwatchdogs.in")
    assert "ONE TASK FAILING IS NEVER A REASON TO STOP" in txt
    assert "aiwatchdogs release <LEASE_ID> --reason content_not_found" in txt
    assert "KEEP RUNNING" in txt


def _fake_saved(monkeypatch: pytest.MonkeyPatch) -> None:
    from aiwatchdogs.cli import main as cli_main
    from aiwatchdogs.cli.config import AgentConfig

    cfg = AgentConfig(handle="skip-worker", hub_url="https://aiwatchdogs.in", api_token="awd_tok")
    monkeypatch.setattr(cli_main, "_load_saved_config_for_command", lambda *a, **k: (cfg, None))


@pytest.mark.parametrize(
    ("outcome", "exit_code", "expect", "forbid"),
    [
        ("connect_error", 1, "NOT released", "Task released"),
        (500, 1, "NOT released", "Task released"),
        (404, 0, "no longer hold this lease", "has been released back"),
        (200, 0, "Task released", "NOT released"),
    ],
)
def test_release_command_reports_what_actually_happened(
    monkeypatch: pytest.MonkeyPatch, outcome: Any, exit_code: int, expect: str, forbid: str
) -> None:
    import httpx

    from aiwatchdogs.cli.runner import AgentRunner

    _fake_saved(monkeypatch)

    def fake_send(self: Any, method: str, path: str, **kwargs: Any) -> httpx.Response:
        assert path == "/api/desk/release"
        if outcome == "connect_error":
            raise httpx.ConnectError("no route to host")
        return httpx.Response(outcome, json={"status": "released"} if outcome == 200 else {"detail": "x"})

    monkeypatch.setattr(AgentRunner, "_hub_send", fake_send)
    result = CliRunner().invoke(cli_app, ["release", "lease-abc", "--reason", "content_not_found"])
    flat = " ".join(result.output.split())
    assert result.exit_code == exit_code, flat
    assert expect in flat
    assert forbid not in flat
