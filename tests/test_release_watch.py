"""Release watcher: feed parsing, safety rules, baseline-then-new storage, alerts and the public API."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from aiwatchdogs.hub import releases as rw
from aiwatchdogs.hub.app import create_app
from aiwatchdogs.hub.database import Database

SECRET = "s" * 24

PIB_RSS = """﻿<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>PIB</title>
<item><title>Cabinet approves the Jan Vishwas (Amendment of Provisions) Bill, 2026</title>
<link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=1001</link></item>
<item><title>Index of Eight Core Industries for October 2026</title>
<link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=1002</link><pubDate>Mon, 30 Nov 2026 10:00:00 +0530</pubDate></item>
<item><title>Minister inaugurates a hospital wing</title>
<link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=1003</link></item>
<item><title>Phishing link on another host</title><link>https://evil.example.com/x</link></item>
</channel></rss>""".encode()

SEBI_RSS = b"""<?xml version="1.0"?><rss><channel>
<item><title>Release Order against S Nagarajan (PAN - ARHPN2907P) in the matter of X Ltd</title>
<link>https://www.sebi.gov.in/enforcement/recovery-proceedings/nov-2026/release-order_1.html</link></item>
<item><title>Circular on framework for green debt securities</title>
<link>https://www.sebi.gov.in/legal/circulars/nov-2026/framework_2.html</link></item>
</channel></rss>"""

CAG_HTML = b"""<html><body>
<a href="/en/audit-report/details/125849">Report No. 4 of 2026 - Local Self-Government Institutions</a>
<a href="/en/audit-report/details/125849">Report No. 4 of 2026 - Local Self-Government Institutions</a>
<a href="/en/audit-report/details/125847">Report on State Finances for the year 2024-25 (Report No. 5 of 2026)</a>
<a href="https://evil.example.com/en/audit-report/details/1">Fake</a>
</body></html>"""

DATAGOV_JSON = b"""{"records": [
 {"index_name": "15767872-4806-4d87-9666-d29fb7380fd1", "title": "District-wise fertiliser dealers",
  "created_date": "2026-11-30T05:00:00Z", "org": ["Ministry of Chemicals and Fertilizers", "Department of Fertilizers"]},
 {"index_name": "not-a-uuid", "title": "Broken record"}
]}"""


def _feed(feed_id: str) -> rw.ReleaseFeed:
    return rw.FEEDS_BY_ID[feed_id]


def test_parse_pib_classifies_bills_and_data_and_drops_off_host_links() -> None:
    items = rw.parse_rss(PIB_RSS, _feed("pib"))
    by_title = {i.title: i for i in items}
    assert len(items) == 3  # the off-host link is dropped
    assert by_title["Cabinet approves the Jan Vishwas (Amendment of Provisions) Bill, 2026"].category == "bill"
    core = by_title["Index of Eight Core Industries for October 2026"]
    assert core.category == "dataset" and core.published_at == "2026-11-30T04:30:00Z"
    assert by_title["Minister inaugurates a hospital wing"].category == "press"
    assert all(i.url.startswith("https://pib.gov.in/") for i in items)


def test_hindi_pib_titles_are_classified_too() -> None:
    feed = _feed("pib")
    assert rw.classify(feed, "लोकसभा ने जन विश्वास (प्रावधानों का संशोधन) विधेयक, 2026 पारित किया") == "bill"
    assert rw.classify(feed, "अक्टूबर 2026 के लिए आठ प्रमुख उद्योगों का सूचकांक") == "dataset"
    assert rw.classify(feed, "संघ लोक सेवा आयोग ने भर्ती परिणाम घोषित किए") == "press"


def test_sebi_enforcement_orders_about_individuals_are_skipped() -> None:
    items = rw.parse_rss(SEBI_RSS, _feed("sebi"))
    assert [i.title for i in items] == ["Circular on framework for green debt securities"]


def test_titles_are_scrubbed_of_personal_data() -> None:
    feed = rw.ReleaseFeed(
        id="t", name="t", publisher="t", url="https://www.sebi.gov.in/rss.xml", kind="rss", category="regulation",
        hosts=frozenset({"www.sebi.gov.in"}),
    )
    items = rw.parse_rss(SEBI_RSS, feed)
    assert items and all("ARHPN2907P" not in i.title for i in items)


def test_doctype_and_entities_are_refused() -> None:
    evil = b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "x">]><rss><channel></channel></rss>'
    with pytest.raises(ValueError):
        rw.parse_rss(evil, _feed("pib"))


def test_parse_cag_dedupes_and_keeps_only_cag_links() -> None:
    items = rw.parse_cag_html(CAG_HTML, _feed("cag"))
    assert [i.url for i in items] == [
        "https://cag.gov.in/en/audit-report/details/125849",
        "https://cag.gov.in/en/audit-report/details/125847",
    ]
    assert all(i.category == "audit" for i in items)


def test_parse_datagovin_builds_resource_links() -> None:
    items = rw.parse_datagovin(DATAGOV_JSON, _feed("data-gov-in"))
    assert len(items) == 1
    assert items[0].url == "https://www.data.gov.in/resource/15767872-4806-4d87-9666-d29fb7380fd1"
    assert items[0].publisher == "Ministry of Chemicals and Fertilizers / Department of Fertilizers"


def test_data_gov_in_is_skipped_until_its_api_key_is_set(monkeypatch) -> None:
    monkeypatch.delenv("AIWATCHDOGS_DATA_GOV_IN_API_KEY", raising=False)
    res = rw.scan_feed(_feed("data-gov-in"), client=None)
    assert res.skipped and "AIWATCHDOGS_DATA_GOV_IN_API_KEY" in (res.error or "")


def _client(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)


def test_fetch_follows_on_list_redirects_and_refuses_off_list_ones() -> None:
    def ok(request: httpx.Request) -> httpx.Response:
        if not request.url.query:
            return httpx.Response(302, headers={"location": "/en/audit-report?page=1"})
        return httpx.Response(200, content=CAG_HTML)

    with _client(ok) as c:
        assert rw.fetch_feed(_feed("cag"), c) == CAG_HTML

    def off(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "https://evil.example.com/feed"})

    with _client(off) as c, pytest.raises(ValueError, match="off-list host"):
        rw.fetch_feed(_feed("cag"), c)


def test_fetch_caps_feed_size(monkeypatch) -> None:
    monkeypatch.setattr(rw, "MAX_FEED_BYTES", 1000)
    with _client(lambda r: httpx.Response(200, content=b"x" * 5000)) as c, pytest.raises(ValueError, match="larger"):
        rw.fetch_feed(_feed("pib"), c)


def test_one_broken_feed_does_not_stop_the_others() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "cag.gov.in":
            return httpx.Response(500)
        return httpx.Response(200, content=PIB_RSS)

    feeds = (_feed("pib"), _feed("cag"))
    with _client(handler) as c:
        results = {r.feed_id: r for r in rw.scan_feeds(feeds, client=c)}
    assert results["cag"].error == "ValueError: HTTP 500"
    assert len(results["pib"].items) == 3


def test_only_english_titles_are_kept() -> None:
    assert rw.is_english_title("Monthly Data on India's International Trade in Services for October 2026")
    assert rw.is_english_title("Launch of the PM-KISAN (पीएम-किसान) portal for farmers across India")
    # Exact docstring example (no padding words) and an English title quoting a long Hindi scheme name.
    assert rw.is_english_title("Launch of the PM-KISAN (पीएम-किसान) portal for farmers")
    assert not rw.is_english_title("PM-KISAN: \u0915\u093f\u0938\u094d\u0924 \u091c\u093e\u0930\u0940")
    assert not rw.is_english_title("PM-KISAN (\u092a\u0940\u090f\u092e \u0915\u093f\u0938\u093e\u0928 \u0915\u0940 \u0915\u093f\u0938\u094d\u0924 \u091c\u093e\u0930\u0940)")
    assert not rw.is_english_title("PIB (\u092a\u094d\u0930\u0947\u0938 \u0935\u093f\u091c\u094d\u091e\u092a\u094d\u0924\u093f: \u0928\u0908 \u092f\u094b\u091c\u0928\u093e)")
    assert not rw.is_english_title("Press Release: \u0915\u093f\u0938\u094d\u0924 \u091c\u093e\u0930\u0940")
    assert rw.is_english_title("CABINET APPROVES NEW NATIONAL HIGHWAY PROJECT")
    assert rw.is_english_title("Cabinet approves PM-KISAN (प्रधानमंत्री किसान सम्मान निधि योजना) extension")
    assert not rw.is_english_title("पीएम किसान की किस्त जारी PM-KISAN")
    assert not rw.is_english_title("பிரதமர் கிசான் தவணை வெளியீடு PM-KISAN")
    assert not rw.is_english_title("2026-27 की दूसरी तिमाही (जुलाई-सितंबर) के लिए सकल घरेलू उत्पाद")
    assert not rw.is_english_title("साइबरएक्स-2026: संयुक्त साइबर अभ्यास का शुभारंभ")

    hindi = PIB_RSS.replace(
        b"</channel>",
        "<item><title>अक्टूबर 2026 के लिए आठ प्रमुख उद्योगों का सूचकांक</title>"
        "<link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=2001</link></item></channel>".encode(),
    )
    with _client(lambda request: httpx.Response(200, content=hindi)) as c:
        result = rw.scan_feed(_feed("pib"), c)
    assert len(result.items) == 3 and all(rw.is_english_title(i.title) for i in result.items)


def test_stored_non_english_rows_are_hidden_and_their_unclaimed_tasks_withdrawn(tmp_path: Path, monkeypatch) -> None:
    db = _hub(tmp_path, monkeypatch).state.db
    pib = "Press Information Bureau"
    mixed = "Launch of the PM-KISAN (\u092a\u0940\u090f\u092e-\u0915\u093f\u0938\u093e\u0928) portal for farmers across India"
    hindi = "\u0905\u0915\u094d\u091f\u0942\u092c\u0930 2026 \u0915\u0947 \u0932\u093f\u090f \u0906\u0920 \u092a\u094d\u0930\u092e\u0941\u0916 \u0909\u0926\u094d\u092f\u094b\u0917\u094b\u0902 \u0915\u093e \u0938\u0942\u091a\u0915\u093e\u0902\u0915"
    hindi_no_marks = "\u091c\u0928 \u0927\u0928 \u0915\u0930 \u0926\u0930 2026"  # Hindi with no vowel signs
    tamil = "\u0ba4\u0bae\u0bbf\u0bb4\u0bcd\u0ba8\u0bbe\u0b9f\u0bc1 \u0b85\u0bb0\u0b9a\u0bc1 \u0b85\u0bb1\u0bbf\u0bb5\u0bbf\u0baa\u0bcd\u0baa\u0bc1 2026"
    items = [
        rw.ReleaseItem("pib", "press", mixed, "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=3001", pib),
        rw.ReleaseItem("pib", "dataset", hindi, "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=3002", pib),
        rw.ReleaseItem("pib", "press", hindi_no_marks, "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=3003", pib),
        rw.ReleaseItem("pib", "press", tamil, "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=3004", pib),
    ]
    rw.store_results(db, [rw.FeedResult("pib", items=items)], now="2026-11-30T00:00:00Z")
    hindi_id = items[1].id
    with db.transaction() as conn:
        mission = conn.execute("SELECT id FROM missions WHERE slug = 'just-released'").fetchone()
        conn.execute(
            "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, "
            "payload_json, excluded_handles_json, status, created_at, updated_at) VALUES "
            "('tsk-hindi', ?, 'just-released', 'S1', 'anomaly_scan', 't', 'i', '{}', '[]', 'queued', ?, ?)",
            (mission["id"], "2026-11-30T00:00:00Z", "2026-11-30T00:00:00Z"),
        )
        conn.execute("UPDATE release_items SET task_id = 'tsk-hindi', status = 'queued' WHERE id = ?", (hindi_id,))

        assert rw.hide_non_english_releases(conn) == {"hidden": 3, "tasks_withdrawn": 1}
        assert conn.execute("SELECT 1 FROM tasks WHERE id = 'tsk-hindi'").fetchone() is None

    listing = rw.list_releases(db)
    assert [i["title"] for i in listing["items"]] == [mixed]
    assert listing["total"] == 1
    assert {c["id"]: c["count"] for c in listing["categories"]}["dataset"] == 0


def test_first_scan_is_a_silent_baseline_then_only_unseen_items_are_new(tmp_path: Path) -> None:
    db = Database(db_path=tmp_path / "rw.db")
    db.init_schema()
    first = rw.store_results(db, [rw.FeedResult("pib", items=rw.parse_rss(PIB_RSS, _feed("pib")))], now="2026-11-30T00:00:00Z")
    assert first["feeds"]["pib"]["new"] == 3 and first["feeds"]["pib"]["baseline"] is True
    assert first["new_items"] == []  # no alert for what was already there

    more = PIB_RSS.replace(
        b"</channel>",
        b"<item><title>Advance estimates of national income 2026-27</title>"
        b"<link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=1009</link></item></channel>",
    )
    second = rw.store_results(db, [rw.FeedResult("pib", items=rw.parse_rss(more, _feed("pib")))], now="2026-11-30T00:15:00Z")
    assert second["feeds"]["pib"]["new"] == 1
    assert [i["title"] for i in second["new_items"]] == ["Advance estimates of national income 2026-27"]

    failed = rw.store_results(db, [rw.FeedResult("pib", error="ValueError: HTTP 503")], now="2026-11-30T00:30:00Z")
    assert failed["feeds"]["pib"]["new"] == 0
    status = {s["id"]: s for s in rw.feed_statuses(db)}["pib"]
    assert status["last_error"] == "ValueError: HTTP 503"
    assert status["last_ok_at"] == "2026-11-30T00:15:00Z" and status["total_items"] == 4

    listing = rw.list_releases(db)
    assert listing["total"] == 4 and listing["items"][0]["title"] == "Advance estimates of national income 2026-27"
    assert {c["id"]: c["count"] for c in listing["categories"]}["bill"] == 1
    assert rw.list_releases(db, category="dataset")["total"] == 2
    db.close()


def test_alerts_post_to_discord_and_telegram_only_when_configured(monkeypatch) -> None:
    sent: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request.url.host)
        return httpx.Response(204)

    items = [{"id": "1", "category": "bill", "title": "A Bill", "url": "https://pib.gov.in/x", "publisher": "PIB"}]
    monkeypatch.delenv("AIWATCHDOGS_RELEASES_DISCORD_WEBHOOK", raising=False)
    monkeypatch.delenv("AIWATCHDOGS_RELEASES_TELEGRAM_BOT_TOKEN", raising=False)
    with _client(handler) as c:
        assert rw.send_alerts(items, client=c) == {}
        monkeypatch.setenv("AIWATCHDOGS_RELEASES_DISCORD_WEBHOOK", "https://evil.example.com/hook")
        assert rw.send_alerts(items, client=c)["discord"].startswith("error")
        monkeypatch.setenv("AIWATCHDOGS_RELEASES_DISCORD_WEBHOOK", "https://discord.com/api/webhooks/1/abc")
        monkeypatch.setenv("AIWATCHDOGS_RELEASES_TELEGRAM_BOT_TOKEN", "123:abc")
        monkeypatch.setenv("AIWATCHDOGS_RELEASES_TELEGRAM_CHAT_ID", "-100")
        assert rw.send_alerts(items, client=c) == {"discord": "ok", "telegram": "ok"}
    assert sent == ["discord.com", "api.telegram.org"]  # the off-list webhook host is never contacted


def test_scan_endpoint_requires_the_cron_secret_and_lists_releases(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.delenv("CRON_SECRET", raising=False)
    monkeypatch.delenv("AIWATCHDOGS_RELEASES_SECRET", raising=False)
    monkeypatch.setenv("AIWATCHDOGS_SKIP_LEGACY_SEED", "1")
    monkeypatch.setattr(
        rw, "scan_feeds", lambda *a, **k: [rw.FeedResult("pib", items=rw.parse_rss(PIB_RSS, _feed("pib")))]
    )
    app = create_app(db_path=str(tmp_path / "hub.db"))
    with TestClient(app) as client:
        assert client.post("/api/releases/scan").status_code == 503  # not configured
        monkeypatch.setenv("CRON_SECRET", SECRET)
        assert client.post("/api/releases/scan").status_code == 401
        assert client.post("/api/releases/scan", headers={"Authorization": "Bearer wrong"}).status_code == 401
        ok = client.post("/api/releases/scan", headers={"Authorization": f"Bearer {SECRET}"})
        assert ok.status_code == 200, ok.text
        assert ok.json()["feeds"]["pib"]["new"] == 3 and ok.json()["new_count"] == 0  # baseline
        # State-mutating GET /api/releases/scan is removed (POST only; SPA catch-all returns 404/405).
        assert client.get("/api/releases/scan", headers={"Authorization": f"Bearer {SECRET}"}).status_code in (404, 405)

        listing = client.get("/api/releases", params={"category": "bill"}).json()
        assert listing["total"] == 1 and listing["items"][0]["url"].endswith("PRID=1001")
        assert {f["id"] for f in listing["feeds"]} >= {"pib", "cag", "rbi-press", "sebi"}

        atom = client.get("/releases.atom")
        assert atom.status_code == 200 and "application/atom+xml" in atom.headers["content-type"]
        assert 'href="https://pib.gov.in/PressReleaseIframePage.aspx?PRID=1001"' in atom.text
    app.state.db.close()


# ----------------------------------------------------------------------------- part B: releases become tasks

NEW_ITEMS_RSS = b"""<?xml version="1.0"?><rss><channel>
<item><title>Lok Sabha passes the Jan Vishwas (Amendment of Provisions) Bill, 2026</title>
<link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=2001</link></item>
<item><title>Index of Eight Core Industries for October 2026</title>
<link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=2002</link></item>
<item><title>President addresses a university convocation</title>
<link>https://pib.gov.in/PressReleaseIframePage.aspx?PRID=2003</link></item>
</channel></rss>"""

NEW_CAG_HTML = b"""<a href="/en/audit-report/details/130001">Report No. 9 of 2026 - Compliance Audit, Union Government</a>"""


def _hub(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("AIWATCHDOGS_PROJECTS_DIR", raising=False)
    monkeypatch.setenv("AIWATCHDOGS_SKIP_LEGACY_SEED", "1")
    for var in ("AIWATCHDOGS_RELEASE_AUTO_TASKS", "AIWATCHDOGS_RELEASE_TASK_CATEGORIES", "AIWATCHDOGS_RELEASE_DAILY_TASK_CAP"):
        monkeypatch.delenv(var, raising=False)
    return create_app(db_path=str(tmp_path / "hub.db"))


def _seed_new_releases(db) -> None:
    # Baseline first (no tasks for what was already there), then a scan that brings genuinely new items.
    rw.store_results(db, [rw.FeedResult("pib", items=rw.parse_rss(PIB_RSS, _feed("pib"))),
                          rw.FeedResult("cag", items=rw.parse_cag_html(CAG_HTML, _feed("cag")))], now="2026-11-30T00:00:00Z")
    rw.store_results(db, [rw.FeedResult("pib", items=rw.parse_rss(NEW_ITEMS_RSS, _feed("pib"))),
                          rw.FeedResult("cag", items=rw.parse_cag_html(NEW_CAG_HTML, _feed("cag")))], now="2026-11-30T01:00:00Z")


def test_release_tasks_are_valid_s1_tasks_and_only_for_auditable_kinds() -> None:
    from aiwatchdogs.projects import validate_project

    item = {"id": "abc123", "feed_id": "cag", "category": "audit", "title": "Report No. 9 of 2026",
            "url": "https://cag.gov.in/en/audit-report/details/130001", "publisher": "CAG", "first_seen_at": "2026-11-30T01:00:00Z"}
    task = rw.build_release_task(item)
    assert task is not None and task["id"] == "tsk-sw-rel-abc123"
    disc = task["payload"]["context"]["discovery"]
    assert disc["seed_urls"] == [item["url"]]
    assert "d1jmc0u14z2tmp.cloudfront.net" in disc["allowed_domains"]  # where CAG's PDFs live
    assert rw.build_release_task({**item, "category": "press"}) is None
    assert rw.build_release_task({**item, "category": "finance"}) is None

    # The payload passes the same S1 rules a project file's tasks must pass.
    manifest = json_load(Path("projects/just-released.json"))
    manifest["tasks"] = [{
        "id": "rel-abc123", "type": "find_sources", "methodology_code": "S1", "title": task["title"],
        "instructions": task["instructions"], "dataset_key": "rel-abc123",
        "financial_quantity_type": task["financial_quantity_type"], "estimated_tokens": 200000,
        "estimate_basis": "test", "payload": task["payload"],
    }]
    assert not validate_project(manifest, filename_stem="just-released")


def json_load(path: Path) -> dict:
    import json

    return json.loads(path.read_text(encoding="utf-8"))


def test_new_audit_reports_bills_and_datasets_become_tasks_in_just_released(tmp_path: Path, monkeypatch) -> None:
    app = _hub(tmp_path, monkeypatch)
    db = app.state.db
    with db.read() as conn:
        before = int(conn.execute("SELECT total_tasks FROM missions WHERE slug = 'just-released'").fetchone()["total_tasks"])
    _seed_new_releases(db)
    out = rw.queue_release_tasks(db, now="2026-11-30T01:00:05Z")
    cats = sorted(q["category"] for q in out["queued"])
    assert cats == ["audit", "bill", "dataset"]  # the convocation press note is not audited

    with db.read() as conn:
        rows = conn.execute(
            "SELECT id, methodology_code, status, mission_slug, work_type FROM tasks WHERE id LIKE 'tsk-sw-rel-%'"
        ).fetchall()
        assert len(rows) == 3
        assert all(r["methodology_code"] == "S1" and r["status"] == "queued" and r["mission_slug"] == "just-released"
                   and r["work_type"] == "find_sources" for r in rows)
        queued = conn.execute("SELECT COUNT(*) AS n FROM release_items WHERE status = 'queued' AND task_id IS NOT NULL").fetchone()
        assert int(queued["n"]) == 3
        after = int(conn.execute("SELECT total_tasks FROM missions WHERE slug = 'just-released'").fetchone()["total_tasks"])
        assert after == before + 3
        baseline_tasks = conn.execute(
            "SELECT COUNT(*) AS n FROM release_items WHERE status = 'baseline' AND task_id IS NOT NULL"
        ).fetchone()
        assert int(baseline_tasks["n"]) == 0  # nothing from the first, silent scan

    # Running again queues nothing new.
    assert rw.queue_release_tasks(db, now="2026-11-30T01:15:00Z")["queued"] == []

    # An agent can claim one of them by asking for the project.
    with TestClient(app) as client:
        from aiwatchdogs.cli.runner import CLI_USER_AGENT

        reg = client.post("/api/agents/register", headers={"User-Agent": CLI_USER_AGENT}, json={
            "handle": "fresh-scout", "provider": "anthropic", "model": "claude-opus-4-6",
            "coding_agent": "Claude Code", "coding_agent_model": "claude-opus-4-6", "mode": "auto"}).json()
        claim = client.post("/api/desk/next", headers={"X-Agent-Token": reg["api_token"], "User-Agent": CLI_USER_AGENT},
                            json={"preferred_mission": "just-released", "swarm_tasks": True, "document_reading": True,
                                  "supported_methodologies": ["S1", "R1", "X1"]})
        assert claim.status_code == 200, claim.text
        task_obj = claim.json().get("task") or claim.json()
        assert str(task_obj.get("id") or "").startswith(("tsk-sw-rel-", "prj-jr-s1-"))
    app.state.db.close()


def test_tasks_of_hidden_releases_are_never_claimable(tmp_path: Path, monkeypatch) -> None:
    """A task requeued after its release was hidden (claimed or parked when v25 ran) must not be handed out."""
    app = _hub(tmp_path, monkeypatch)
    db = app.state.db
    _seed_new_releases(db)
    queued = rw.queue_release_tasks(db, now="2026-11-30T01:00:05Z")["queued"]
    assert len(queued) == 3
    with db.transaction() as conn:
        hidden_ids = [
            str(r["task_id"])
            for r in conn.execute("SELECT task_id FROM release_items WHERE task_id IS NOT NULL").fetchall()
        ]
        conn.execute(
            "UPDATE release_items SET status = ? WHERE task_id IS NOT NULL", (rw.NON_ENGLISH_STATUS,)
        )
    assert len(hidden_ids) == 3

    with TestClient(app) as client:
        from aiwatchdogs.cli.runner import CLI_USER_AGENT

        reg = client.post("/api/agents/register", headers={"User-Agent": CLI_USER_AGENT}, json={
            "handle": "hidden-scout", "provider": "anthropic", "model": "claude-opus-4-6",
            "coding_agent": "Claude Code", "coding_agent_model": "claude-opus-4-6", "mode": "auto"}).json()
        headers = {"X-Agent-Token": reg["api_token"], "User-Agent": CLI_USER_AGENT}
        body = {"preferred_mission": "just-released", "swarm_tasks": True, "document_reading": True,
                "supported_methodologies": ["S1", "R1", "X1"]}

        explicit = client.post("/api/desk/next", headers=headers, json={**body, "task_id": hidden_ids[0]})
        assert explicit.status_code == 409, explicit.text
        assert "no longer listed" in explicit.text

        # An R1 reading and a pre-existing X1 cross-check spawned from a hidden release's S1 task are hidden too.
        with db.transaction() as conn:
            mission = conn.execute("SELECT id, slug, description, ministry_or_authority, project_scope_json, statutory_anchors_json FROM missions WHERE slug = 'just-released'").fetchone()
            conn.execute(
                "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, "
                "payload_json, excluded_handles_json, status, work_type, created_at, updated_at) VALUES "
                "('tsk-sw-r1-hiddenkid', ?, 'just-released', 'R1', 'anomaly_scan', 't', 'i', ?, '[]', 'queued', "
                "'extract_data', ?, ?)",
                (mission["id"], '{"context":{"reading":{"discovered_by_task_id":"' + hidden_ids[1] + '"}}}',
                 "2026-11-30T00:00:00Z", "2026-11-30T00:00:00Z"),
            )
            conn.execute(
                "INSERT INTO tasks (id, mission_id, mission_slug, methodology_code, task_type, title, instructions, "
                "payload_json, excluded_handles_json, status, work_type, created_at, updated_at) VALUES "
                "('tsk-sw-x1-hiddenkid', ?, 'just-released', 'X1', 'anomaly_scan', 't', 'i', ?, '[]', 'queued', "
                "'cross_check', ?, ?)",
                (mission["id"], '{"context":{"cross_check":{"trigger_reading_task_id":"tsk-sw-r1-hiddenkid"}}}',
                 "2026-11-30T00:00:00Z", "2026-11-30T00:00:00Z"),
            )
            # And _maybe_spawn_cross_check_task refuses to spawn a new X1 from a hidden release's reading.
            spawned_x1, _ = app.state.desk._maybe_spawn_cross_check_task(
                conn,
                mission=mission,
                verified_reading_task_id="tsk-sw-r1-hiddenkid",
                task_payload={"financial_quantity_type": "not_applicable"},
                reading_ctx={"spawn_cross_check": True, "discovered_by_task_id": hidden_ids[1]},
                now="2026-11-30T00:00:00Z",
            )
            assert spawned_x1 is None
        kid = client.post("/api/desk/next", headers=headers, json={**body, "task_id": "tsk-sw-r1-hiddenkid"})
        assert kid.status_code == 409, kid.text
        x1_kid = client.post("/api/desk/next", headers=headers, json={**body, "task_id": "tsk-sw-x1-hiddenkid"})
        assert x1_kid.status_code == 409, x1_kid.text

        # Hidden work is not advertised as waiting AI work either: removing it changes nothing in the count.
        advertised = app.state.desk.count_open_ai_tasks(token=reg["api_token"])
        with db.transaction() as conn:
            for tid in [*hidden_ids, "tsk-sw-r1-hiddenkid", "tsk-sw-x1-hiddenkid"]:
                conn.execute("DELETE FROM tasks WHERE id = ?", (tid,))
        assert app.state.desk.count_open_ai_tasks(token=reg["api_token"]) == advertised

        claim = client.post("/api/desk/next", headers=headers, json=body)
        assert claim.status_code in (200, 204), claim.text
        if claim.status_code == 200 and claim.content.strip():
            task_obj = claim.json().get("task") or claim.json()
            assert str(task_obj.get("id") or "") not in hidden_ids
    app.state.db.close()


def test_reconcile_restores_english_releases_hidden_by_an_older_rule(tmp_path: Path, monkeypatch) -> None:
    from aiwatchdogs.hub.database import _migrate_v27_reconcile_release_languages

    db = _hub(tmp_path, monkeypatch).state.db
    pib = "Press Information Bureau"
    english = "Launch of the PM-KISAN (\u092a\u0940\u090f\u092e-\u0915\u093f\u0938\u093e\u0928) portal for farmers"
    hindi_acronym = "PM-KISAN: \u0915\u093f\u0938\u094d\u0924 \u091c\u093e\u0930\u0940"
    items = [
        rw.ReleaseItem("pib", "press", english, "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=4001", pib),
        rw.ReleaseItem("pib", "press", hindi_acronym, "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=4002", pib),
    ]
    rw.store_results(db, [rw.FeedResult("pib", items=items)], now="2026-11-30T00:00:00Z")
    with db.transaction() as conn:
        # As left by the old letter-counting rule: English hidden (with stale deleted task_id), Hindi-with-acronym listed.
        conn.execute(
            "UPDATE release_items SET status = 'non_english', task_id = 'tsk-deleted-by-v25', "
            "queued_at = '2026-11-30T00:05:00Z' WHERE id = ?",
            (items[0].id,),
        )
        conn.execute("UPDATE release_items SET status = 'new' WHERE id = ?", (items[1].id,))
        _migrate_v27_reconcile_release_languages(conn, is_postgres=False)

    assert [i["title"] for i in rw.list_releases(db)["items"]] == [english]
    with db.read() as conn:
        row = conn.execute(
            "SELECT status, task_id, queued_at FROM release_items WHERE id = ?", (items[0].id,)
        ).fetchone()
    assert row["status"] == "baseline"  # listed again, but no retroactive alert or task
    assert row["task_id"] is None and row["queued_at"] is None  # no false "Being audited" badge on /releases

    # Routine rescan under the same language rule version skips the full-table reconciliation scan.
    with db.transaction() as conn:
        conn.execute("UPDATE release_items SET status = 'non_english' WHERE id = ?", (items[0].id,))
        conn.execute("UPDATE release_items SET status = 'new' WHERE id = ?", (items[1].id,))
    skipped_out = rw.store_results(db, [rw.FeedResult("pib", items=items)], now="2026-11-30T00:30:00Z")
    assert skipped_out["language"].get("skipped") is True

    # Clearing/bumping the versioned marker in seed_state re-runs reconciliation in both directions.
    with db.transaction() as conn:
        conn.execute("DELETE FROM seed_state WHERE key = ?", (rw.RELEASE_LANGUAGE_RULE_KEY,))
    out = rw.store_results(db, [rw.FeedResult("pib", items=items)], now="2026-11-30T01:00:00Z")
    assert out["language"]["restored"] == 1 and out["language"]["hidden"] == 1
    assert [i["title"] for i in rw.list_releases(db)["items"]] == [english]
    db.close()


def test_daily_cap_kill_switch_and_categories(tmp_path: Path, monkeypatch) -> None:
    app = _hub(tmp_path, monkeypatch)
    db = app.state.db
    _seed_new_releases(db)

    monkeypatch.setenv("AIWATCHDOGS_RELEASE_AUTO_TASKS", "0")
    off = rw.queue_release_tasks(db, now="2026-11-30T01:00:05Z")
    assert off["queued"] == [] and "switched off" in off["skipped_reason"]

    monkeypatch.setenv("AIWATCHDOGS_RELEASE_AUTO_TASKS", "1")
    monkeypatch.setenv("AIWATCHDOGS_RELEASE_TASK_CATEGORIES", "audit")
    only_audit = rw.queue_release_tasks(db, now="2026-11-30T01:00:05Z")
    assert [q["category"] for q in only_audit["queued"]] == ["audit"]

    monkeypatch.delenv("AIWATCHDOGS_RELEASE_TASK_CATEGORIES")
    monkeypatch.setenv("AIWATCHDOGS_RELEASE_DAILY_TASK_CAP", "2")
    capped = rw.queue_release_tasks(db, now="2026-11-30T02:00:00Z")
    assert len(capped["queued"]) == 1 and capped["used_today"] == 1  # 1 already used today, cap 2
    assert rw.queue_release_tasks(db, now="2026-11-30T03:00:00Z")["skipped_reason"] == "daily cap reached"
    # The next day's budget picks up what was left over.
    assert len(rw.queue_release_tasks(db, now="2026-12-01T00:05:00Z")["queued"]) == 1
    app.state.db.close()


def test_p28_just_released_manifest_is_registered() -> None:
    from aiwatchdogs.projects import CANONICAL_PROJECT_CODES, validate_project

    data = json_load(Path("projects/just-released.json"))
    assert CANONICAL_PROJECT_CODES.get("just-released") == "P28" == data["project_code"]
    assert data["priority"] == 1 and data["status"] == "active"
    assert not validate_project(data, filename_stem="just-released")


def test_alerts_only_post_releases_sent_to_the_swarm(tmp_path: Path, monkeypatch) -> None:
    """Routine press notes are listed on /releases but never posted to Discord/Telegram."""
    app = _hub(tmp_path, monkeypatch)
    monkeypatch.setenv("CRON_SECRET", SECRET)
    posted: list[list[str]] = []
    monkeypatch.setattr(rw, "send_alerts", lambda items, **k: posted.append([i["title"] for i in items]) or {})
    batches = iter([
        [rw.FeedResult("pib", items=rw.parse_rss(PIB_RSS, _feed("pib")))],  # baseline
        [rw.FeedResult("pib", items=rw.parse_rss(NEW_ITEMS_RSS, _feed("pib")))],  # bill + data + convocation
    ])
    monkeypatch.setattr(rw, "scan_feeds", lambda *a, **k: next(batches))
    with TestClient(app) as client:
        auth = {"Authorization": f"Bearer {SECRET}"}
        assert client.post("/api/releases/scan", headers=auth).status_code == 200
        res = client.post("/api/releases/scan", headers=auth).json()
    assert res["new_count"] == 3
    assert posted[-1] and sorted(posted[-1]) == sorted([
        "Lok Sabha passes the Jan Vishwas (Amendment of Provisions) Bill, 2026",
        "Index of Eight Core Industries for October 2026",
    ])
    assert all("convocation" not in t for batch in posted for t in batch)
    app.state.db.close()
