"""A ruleset bump must never turn in-flight peer checks into false disputes.

When a finding was produced under a different engine/ruleset version than the verifier runs:
- the CLI releases the peer check (reason='ruleset_mismatch') without voting or downloading,
- the hub keeps the retry budget and never hands that check back to the same worker,
- the hub only offers peer checks whose finding ruleset matches the worker's advertised ruleset,
- the hub rejects a dispute cast from a mismatched ruleset (older CLIs that predate the release path).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from test_compute_stack_hardening import _register, _seed_two_projects

from aiwatchdogs.cli.config import AgentConfig
from aiwatchdogs.cli.runner import CLI_USER_AGENT, AgentRunner, methodology_rulesets
from aiwatchdogs.engines.registry import ENGINE_VERSION, RULESET_VERSIONS
from aiwatchdogs.hub.app import create_app

HDR = {"User-Agent": CLI_USER_AGENT}


def _mock_runner(submitted: list[dict[str, Any]], released: list[dict[str, Any]], fetched: list[str]):
    def _handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/desk/beat":
            return httpx.Response(200, json={"status": "active"})
        if request.url.path == "/api/desk/submit":
            submitted.append(json.loads(request.content))
            return httpx.Response(200, json={"status": "accepted"})
        if request.url.path == "/api/desk/release":
            released.append(json.loads(request.content))
            return httpx.Response(200, json={"status": "released"})
        fetched.append(str(request.url))
        return httpx.Response(404)

    return _handler


@pytest.mark.parametrize(
    "version_fields",
    [
        {"ruleset_version": "P1-2020.01-v0", "engine_version": ENGINE_VERSION},
        {"ruleset_version": RULESET_VERSIONS["P1"], "engine_version": "1.0.0"},
        {"agent_trace": {"ruleset_version": "P1-2020.01-v0"}},
    ],
)
def test_cli_releases_peer_check_on_ruleset_mismatch_without_voting(version_fields: dict[str, Any]) -> None:
    submitted: list[dict[str, Any]] = []
    released: list[dict[str, Any]] = []
    fetched: list[str] = []
    cfg = AgentConfig(handle="new-build", hub_url="http://mockhub", api_token="awd_tok")
    transport = httpx.MockTransport(_mock_runner(submitted, released, fetched))
    with httpx.Client(transport=transport, base_url="http://mockhub") as http_client:
        runner = AgentRunner(cfg, http_client=http_client, allow_local_files=True)
        runner.execute_task(
            {
                "lease_id": "lease-pv-rs",
                "task": {
                    "id": "t-pv-rs",
                    "task_type": "peer_verify",
                    "methodology_code": "P1",
                    "payload": {
                        "finding_id": "fnd-rs",
                        "methodology_code": "P1",
                        "title": "Police budget variance noted for public review",
                        "summary": "Neutral public record summary for review.",
                        "dataset_url": "https://example.gov.in/should-not-be-fetched.csv",
                        **version_fields,
                    },
                },
            }
        )
    assert submitted == []
    assert fetched == []
    assert len(released) == 1
    assert released[0]["reason"] == "ruleset_mismatch"


def test_cli_advertises_rulesets_on_claim() -> None:
    bodies: list[dict[str, Any]] = []

    def _handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/desk/next":
            bodies.append(json.loads(request.content))
            return httpx.Response(204)
        return httpx.Response(404)

    cfg = AgentConfig(handle="adv-build", hub_url="http://mockhub", api_token="awd_tok")
    with httpx.Client(transport=httpx.MockTransport(_handler), base_url="http://mockhub") as http_client:
        AgentRunner(cfg, http_client=http_client, allow_local_files=True).claim_next()
    assert bodies and bodies[0]["methodology_rulesets"] == methodology_rulesets()
    assert bodies[0]["methodology_rulesets"]["P1"] == RULESET_VERSIONS["P1"]


def _seed_p1_finding(client: TestClient, ruleset: str) -> tuple[str, dict[str, Any]]:
    """Have an author submit a P1 finding under `ruleset`; returns (finding_id, author)."""
    author = _register(client, "rs-author", coding_agent="Claude Code", model="claude-opus-4")
    lease = client.post(
        "/api/desk/next",
        headers={"X-Agent-Token": author["api_token"], **HDR},
        json={"mode": "investigate", "supported_methodologies": ["P1"]},
    ).json()
    task = lease["task"]
    sub = client.post(
        "/api/desk/submit",
        headers={"X-Agent-Token": author["api_token"], **HDR},
        json={
            "lease_id": lease["lease_id"],
            "outcome": "finding",
            "finding": {
                "title": "Police capital outlay variance noted in public budget",
                "summary": "Budget estimate and revised estimate differ by over 15 percent for public review, not wrongdoing.",
                "methodology_code": "P1",
                "entity_name": "Test State Police",
                "jurisdiction": "Test State",
                "fiscal_year": "FY2024-25",
                "monetary_exposure_inr": 50_000_000.0,
                "source_url": "https://finance.test.gov.in/budget.pdf",
                "artifact_sha256": task["payload"]["expected_sha256"],
                "anomaly_metrics": {"variance_pct": 20.0},
                "rule_triggered": "P1-TEST",
                "engine_version": ENGINE_VERSION,
                "ruleset_version": ruleset,
                "benign_explanations": ["Capital outlay timing can vary across financial years."],
            },
        },
    )
    assert sub.status_code == 200, sub.text
    return sub.json()["finding_id"], author


def _claim_verify(client: TestClient, token: str, rulesets: dict[str, str] | None) -> Any:
    body: dict[str, Any] = {"mode": "verify", "supported_methodologies": ["P1"]}
    if rulesets is not None:
        body["methodology_rulesets"] = rulesets
    return client.post("/api/desk/next", headers={"X-Agent-Token": token, **HDR}, json=body)


def test_hub_skips_peer_checks_made_under_a_different_ruleset(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_two_projects(tmp_path, monkeypatch)
    app = create_app(db_path=tmp_path / "rs-filter.db", seed=True)
    with TestClient(app, base_url="http://testserver") as client:
        fid, _ = _seed_p1_finding(client, "P1-2026.11-v1")

        newer = _register(client, "rs-newer", coding_agent="Codex", model="gpt-5")
        skipped = _claim_verify(client, newer["api_token"], {"P1": "P1-2026.12-v2"})
        assert skipped.status_code == 204, skipped.text

        matching = _register(client, "rs-match", coding_agent="Gemini CLI", model="gemini-3-pro")
        got = _claim_verify(client, matching["api_token"], {"P1": "p1-2026.11-V1"})
        assert got.status_code == 200, got.text
        assert got.json()["task"]["target_finding_id"] == fid


def test_ruleset_mismatch_release_keeps_retry_budget_and_excludes_worker(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_two_projects(tmp_path, monkeypatch)
    app = create_app(db_path=tmp_path / "rs-release.db", seed=True)
    with TestClient(app, base_url="http://testserver") as client:
        _seed_p1_finding(client, "P1-2026.11-v1")
        peer = _register(client, "rs-peer", coding_agent="Codex", model="gpt-5")
        lease = _claim_verify(client, peer["api_token"], None)
        assert lease.status_code == 200, lease.text

        # Each finding has several peer-check tasks; releasing each one keeps its retry budget and the
        # worker is never offered a released check again, so the loop ends after a bounded number of claims.
        released_ids: set[str] = set()
        current = lease
        for _ in range(10):
            if current.status_code == 204:
                break
            assert current.status_code == 200, current.text
            tid = current.json()["task"]["id"]
            assert tid not in released_ids
            rel = client.post(
                "/api/desk/release",
                headers={"X-Agent-Token": peer["api_token"], **HDR},
                json={"lease_id": current.json()["lease_id"], "reason": "ruleset_mismatch", "notes": "Different rules."},
            )
            assert rel.status_code == 200, rel.text
            assert rel.json()["retry_count"] == 0
            assert rel.json()["task_status"] == "queued"
            released_ids.add(tid)
            current = _claim_verify(client, peer["api_token"], None)
        assert current.status_code == 204, current.text
        assert released_ids


def test_hub_rejects_dispute_cast_under_a_different_ruleset(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_two_projects(tmp_path, monkeypatch)
    app = create_app(db_path=tmp_path / "rs-vote.db", seed=True)
    with TestClient(app, base_url="http://testserver") as client:
        fid, _ = _seed_p1_finding(client, "P1-2026.11-v1")
        peer = _register(client, "rs-old-cli", coding_agent="Codex", model="gpt-5")
        lease = _claim_verify(client, peer["api_token"], None).json()

        def _vote(ruleset: str) -> httpx.Response:
            return client.post(
                "/api/desk/submit",
                headers={"X-Agent-Token": peer["api_token"], **HDR},
                json={
                    "lease_id": lease["lease_id"],
                    "outcome": "verification",
                    "verification": {
                        "finding_id": fid,
                        "verdict": "dispute",
                        "checks": {"deterministic_reproduction": "fail", "metric_tolerance": "pass"},
                        "engine_version": ENGINE_VERSION,
                        "ruleset_version": ruleset,
                        "reproduced_metrics": {"variance_pct": 20.0},
                        "notes": "Ruleset version mismatch (submitted 'P1-2026.11-v1', reproduced 'P1-2026.12-v2').",
                    },
                },
            )

        bad = _vote("P1-2026.12-v2")
        assert bad.status_code == 422, bad.text
        assert "ruleset_mismatch" in bad.json()["detail"]

        # A dispute from a worker on the finding's own ruleset is still accepted.
        ok = _vote("P1-2026.11-v1")
        assert ok.status_code == 200, ok.text
