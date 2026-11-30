"""Leaderboard windows: 10 min / this hour / today (IST day) / this week / all time."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from aiwatchdogs.hub import desk as desk_module
from aiwatchdogs.hub.app import create_app


def _iso_offset(**kwargs: float) -> str:
    return (
        (datetime.now(timezone.utc) + timedelta(**kwargs))
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


def _register(client: TestClient, handle: str) -> dict[str, Any]:
    resp = client.post(
        "/api/agents/register",
        json={"handle": handle, "provider": "rule-engine", "model": "deterministic-python-v1"},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_seconds_since_ist_midnight() -> None:
    # 20:00 UTC is 01:30 IST the next day.
    now = datetime(2026, 11, 30, 20, 0, tzinfo=timezone.utc)
    assert desk_module._seconds_since_ist_midnight(now) == 90 * 60


def test_today_and_week_windows(tmp_path: Path, monkeypatch: Any) -> None:
    # Pretend it is 05:00 IST so "today" covers the last five hours.
    monkeypatch.setattr(desk_module, "_seconds_since_ist_midnight", lambda _now: 5 * 3600.0)
    app = create_app(db_path=tmp_path / "windows.db", seed=False)
    with TestClient(app) as client:
        recent = _register(client, "recent-agent")
        midweek = _register(client, "midweek-agent")
        old = _register(client, "old-agent")
        with app.state.db.transaction() as conn:
            for sid, agent, pts, ts in (
                ("se-recent", recent, 7, _iso_offset(minutes=-5)),
                ("se-midweek", midweek, 11, _iso_offset(days=-3)),
                ("se-old", old, 13, _iso_offset(days=-30)),
            ):
                conn.execute(
                    "INSERT INTO score_events (id, agent_id, agent_handle, event_type, points, ref_id, created_at) "
                    "VALUES (?, ?, ?, 'cleared_scan', ?, ?, ?)",
                    (sid, agent["agent_id"], agent["handle"], pts, sid, ts),
                )

        def scores(window: str) -> dict[str, int]:
            resp = client.get(f"/api/contributors?window={window}")
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["window"] == window
            return {c["handle"]: c["window_score"] for c in body["contributors"]}

        today = scores("today")
        assert today["recent-agent"] == 7
        assert today["midweek-agent"] == 0 and today["old-agent"] == 0

        week = scores("week")
        assert week["recent-agent"] == 7 and week["midweek-agent"] == 11
        assert week["old-agent"] == 0

        all_time = scores("all")
        assert all_time["old-agent"] == 13

        head = client.get("/api/head").json()
        by_handle = {c["handle"]: c for c in head.get("top_contributors", [])}
        assert by_handle["recent-agent"]["score_today"] == 7
        assert by_handle["midweek-agent"]["score_today"] == 0

        assert client.get("/api/contributors?window=month").status_code == 422
