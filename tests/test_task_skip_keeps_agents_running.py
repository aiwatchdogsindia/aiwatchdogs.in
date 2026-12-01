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


@pytest.mark.parametrize(
    "reason",
    ["content_not_found", "source_http_forbidden", "digest_mismatch", "policy_blocked", "reading_verification_failed"],
)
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


def _offline_runner(release_handler: Any, config_path: Path | None = None) -> Any:
    import httpx

    from aiwatchdogs.cli.config import AgentConfig
    from aiwatchdogs.cli.runner import AgentRunner

    def _handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/desk/release":
            return release_handler(request)
        return httpx.Response(200, json={"status": "active"})

    client = httpx.Client(transport=httpx.MockTransport(_handler), base_url="http://mockhub")
    runner = AgentRunner(
        AgentConfig(handle="release-node", hub_url="http://mockhub", api_token="awd_tok"),
        http_client=client,
        config_path=config_path,
    )
    runner._sleep = lambda _s: None  # no real back-off waits in tests
    return runner


def test_failed_release_is_never_reported_as_clean() -> None:
    """A release the hub never confirmed (connection failure) must be reported as such, not as 'released'."""
    import httpx

    def _down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    runner = _offline_runner(_down)
    events: list[tuple[str, dict[str, Any]]] = []
    runner._emit = lambda event, data: events.append((event, data))  # type: ignore[method-assign]
    result = runner.execute_task({"lease_id": "lease-x", "task": {"id": "tsk-x", "task_type": "mystery"}})
    assert result["released"] is False
    assert result["outcome"] == "release_failed"
    assert result["status"] == "error"
    assert not any(e == "task_released" for e, _ in events)
    assert any(e == "task_error" and d.get("released") is False for e, d in events)


def test_non_json_200_release_response_counts_as_unconfirmed() -> None:
    import httpx

    runner = _offline_runner(lambda request: httpx.Response(200, text="<html>proxy error</html>"))
    assert runner.release("lease-html", reason="execution_error") is None
    assert runner.unreleased_leases == ["lease-html"]


def test_mid_run_failed_release_stops_loop_and_preserves_lease_note(tmp_path: Path) -> None:
    import httpx

    from aiwatchdogs.cli.config import AgentConfig
    from aiwatchdogs.cli.runner import AgentRunner

    cfg_path = tmp_path / "agent.json"
    claims = 0

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal claims
        if request.url.path == "/api/desk/next":
            claims += 1
            return httpx.Response(
                200,
                json={"lease_id": f"lease-{claims}", "task": {"id": f"tsk-{claims}", "task_type": "mystery"}},
            )
        if request.url.path == "/api/desk/release":
            raise httpx.ConnectError("connection refused", request=request)
        return httpx.Response(200, json={"status": "active"})

    client = httpx.Client(transport=httpx.MockTransport(_handler), base_url="http://mockhub")
    runner = AgentRunner(
        AgentConfig(handle="release-node", hub_url="http://mockhub", api_token="awd_tok"),
        http_client=client,
        config_path=cfg_path,
    )
    runner._sleep = lambda _s: None
    summary = runner.run_loop(auto_register=False, max_tasks=3)
    assert summary.stopped_reason == "release_failed"
    assert summary.tasks_claimed == 1
    assert summary.unreleased_leases == ["lease-1"]
    note = Path(f"{cfg_path}.lease")
    assert json.loads(note.read_text(encoding="utf-8"))["lease_id"] == "lease-1"


def test_release_of_an_already_settled_lease_counts_as_released() -> None:
    import httpx

    runner = _offline_runner(lambda request: httpx.Response(410, json={"detail": "gone"}))
    result = runner.execute_task({"lease_id": "lease-y", "task": {"id": "tsk-y", "task_type": "mystery"}})
    assert result["released"] is True
    assert result["outcome"] == "released"


def test_release_reasons_accept_documented_out_of_time() -> None:
    from aiwatchdogs.cli.main import RELEASE_REASONS

    # join.txt's raw-HTTP example uses out_of_time; the CLI must accept what the protocol documents.
    assert "out_of_time" in RELEASE_REASONS
    assert '"reason":"out_of_time"' in render_join_txt("https://aiwatchdogs.in")



def _hub_down(request: Any) -> Any:
    import httpx

    raise httpx.ConnectError("connection refused", request=request)


def test_interrupted_run_records_an_unconfirmed_release() -> None:
    """Ctrl-C/SIGTERM while the hub is unreachable: the lease is recorded as still held, never as handed back."""
    runner = _offline_runner(_hub_down)

    def _interrupt(*_a: Any, **_k: Any) -> Any:
        raise KeyboardInterrupt

    runner._handle_anomaly_scan = _interrupt  # type: ignore[method-assign]
    with pytest.raises(KeyboardInterrupt):
        runner.execute_task({"lease_id": "lease-int", "task": {"id": "tsk-int", "task_type": "anomaly_scan"}})
    assert runner.unreleased_leases == ["lease-int"]


def test_failed_startup_recovery_keeps_the_lease_note_and_stops_the_run(tmp_path: Path) -> None:
    cfg_path = tmp_path / "agent.json"
    runner = _offline_runner(_hub_down, config_path=cfg_path)
    note = Path(f"{cfg_path}.lease")
    note.write_text(
        json.dumps({"hub": runner.config.normalized_hub_origin, "handle": "release-node",
                    "lease_id": "lease-old", "pid": 999_999_999}),
        encoding="utf-8",
    )
    summary = runner.run_loop(auto_register=False, max_tasks=1)
    assert summary.stopped_reason == "lease_recovery_failed"
    assert summary.unreleased_leases == ["lease-old"]
    assert summary.tasks_claimed == 0
    assert json.loads(note.read_text(encoding="utf-8"))["lease_id"] == "lease-old"  # not erased


def test_every_runner_release_reason_is_accepted_by_the_release_command() -> None:
    """The runner prints `aiwatchdogs release <lease> --reason <r>` as a retry hint; that command must accept r."""
    import re

    import aiwatchdogs.cli.runner as runner_mod
    from aiwatchdogs.cli.main import RELEASE_REASONS

    src = Path(runner_mod.__file__).read_text(encoding="utf-8")
    emitted = set(re.findall(r'release_reason = "([a-z_]+)"', src))
    emitted |= set(re.findall(r'reason="([a-z_]+)"', src))
    emitted |= set(re.findall(r'return "([a-z_]+)"', src.split("def release_reason_for_permission_error", 1)[1].split("\ndef ", 1)[0]))
    assert {"policy_blocked", "reading_verification_failed", "hub_rejected", "interrupted"} <= emitted
    assert emitted <= set(RELEASE_REASONS), sorted(emitted - set(RELEASE_REASONS))


def test_local_file_permission_errors_are_not_policy_blocks() -> None:
    import errno

    from aiwatchdogs.cli.runner import release_reason_for_permission_error as classify

    assert classify(PermissionError(errno.EACCES, "Permission denied", "/out/bundle.json")) == "execution_error"
    assert classify(PermissionError("Refused non-public/internal hostname 'x' in 'https://x'.")) == "policy_blocked"
    assert classify(PermissionError("Remote source https://a.gov.in/x returned HTTP 403. ...")) == "source_http_forbidden"
    assert classify(PermissionError("Could not resolve hostname 'a.gov.in' for 'https://a.gov.in': x")) == "network_error"


def test_interrupted_run_with_unconfirmed_release_exits_non_zero() -> None:
    import typer

    from aiwatchdogs.cli.main import _report_interrupted_run

    class _Runner:
        unreleased_leases = ["lease-held"]
        last_summary = None

    with pytest.raises(typer.Exit) as exc_info:
        _report_interrupted_run(_Runner(), hub_url="http://mockhub")
    assert exc_info.value.exit_code == 1

    class _Clean:
        unreleased_leases: list[str] = []
        last_summary = None

    _report_interrupted_run(_Clean(), hub_url="http://mockhub")  # clean hand-back: no exit
