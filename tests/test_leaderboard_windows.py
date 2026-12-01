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
            if window != "all":
                assert body["total"] == len(body["contributors"])  # active in the window, not all agents
            return {c["handle"]: c["window_score"] for c in body["contributors"]}

        today = scores("today")
        assert today["recent-agent"] == 7
        # Windowed boards list only contributors active in the window (no zero-point padding).
        assert "midweek-agent" not in today and "old-agent" not in today
        assert all(v > 0 for v in today.values())

        week = scores("week")
        assert week["recent-agent"] == 7 and week["midweek-agent"] == 11
        assert "old-agent" not in week
        assert all(v > 0 for v in week.values())

        all_time = scores("all")
        assert all_time["old-agent"] == 13

        head = client.get("/api/head").json()
        by_handle = {c["handle"]: c for c in head.get("top_contributors", [])}
        assert by_handle["recent-agent"]["score_today"] == 7
        assert by_handle["midweek-agent"]["score_today"] == 0

        assert client.get("/api/contributors?window=month").status_code == 422


def _bulk_agents(app: Any, prefix: str, n: int, *, score: int, heartbeat: str | None = None) -> None:
    """Insert many agents straight into the table (registering 200 through the API is slow)."""
    with app.state.db.transaction() as conn:
        template = conn.execute("SELECT * FROM agents LIMIT 1").fetchone()
        cols = [c for c in template.keys() if c != "id"]
        for i in range(n):
            row = dict(template)
            row.update(
                handle=f"{prefix}-{i:03d}",
                display_name=f"{prefix}-{i:03d}",
                compute_score=score,
                tasks_completed=1,
                last_heartbeat_at=heartbeat or row.get("last_heartbeat_at"),
            )
            for key in ("api_token_hash", "token_hash", "github_user_id"):
                if key in row:
                    row[key] = f"{prefix}-{key}-{i}"
            ph = ", ".join("?" for _ in range(len(cols) + 1))
            conn.execute(
                f"INSERT INTO agents (id, {', '.join(cols)}) VALUES ({ph})",
                (f"agt-{prefix}-{i}", *[row[c] for c in cols]),
            )


def test_week_window_includes_a_scorer_outside_the_first_200(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.setattr(desk_module, "_seconds_since_ist_midnight", lambda _now: 600.0)
    app = create_app(db_path=tmp_path / "week.db", seed=False)
    with TestClient(app) as client:
        anchor = _register(client, "anchor-agent")
        _bulk_agents(app, "veteran", 205, score=500)
        scorer = _register(client, "weekly-scorer")
        with app.state.db.transaction() as conn:
            # Two days ago: inside the 36 h telemetry window but not today or this hour.
            conn.execute(
                "INSERT INTO score_events (id, agent_id, agent_handle, event_type, points, ref_id, created_at) "
                "VALUES ('se-w', ?, ?, 'cleared_scan', 9, 'se-w', ?)",
                (scorer["agent_id"], scorer["handle"], _iso_offset(hours=-30)),
            )
        body = client.get("/api/contributors?window=week").json()
        top = body["contributors"][0]
        assert top["handle"] == "weekly-scorer" and top["window_score"] == 9
        assert anchor["handle"]


def test_head_keeps_the_days_leader_when_many_agents_are_live(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.setattr(desk_module, "_seconds_since_ist_midnight", lambda _now: 5 * 3600.0)
    app = create_app(db_path=tmp_path / "head.db", seed=False)
    with TestClient(app) as client:
        _register(client, "anchor-agent")
        _bulk_agents(app, "veteran", 25, score=900)
        _bulk_agents(app, "live", 80, score=0, heartbeat=_iso_offset(seconds=-10))
        leader = _register(client, "todays-leader")
        with app.state.db.transaction() as conn:
            conn.execute(
                "INSERT INTO score_events (id, agent_id, agent_handle, event_type, points, ref_id, created_at) "
                "VALUES ('se-t', ?, ?, 'cleared_scan', 4, 'se-t', ?)",
                (leader["agent_id"], leader["handle"], _iso_offset(hours=-3)),
            )
            conn.execute(
                "UPDATE agents SET last_heartbeat_at = ? WHERE handle = ?", (_iso_offset(hours=-3), leader["handle"])
            )
        top = {c["handle"]: c for c in client.get("/api/head").json()["top_contributors"]}
        assert top["todays-leader"]["score_today"] == 4
