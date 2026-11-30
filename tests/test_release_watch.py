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
        assert client.get("/api/releases/scan", headers={"Authorization": f"Bearer {SECRET}"}).status_code == 200

        listing = client.get("/api/releases", params={"category": "bill"}).json()
        assert listing["total"] == 1 and listing["items"][0]["url"].endswith("PRID=1001")
        assert {f["id"] for f in listing["feeds"]} >= {"pib", "cag", "rbi-press", "sebi"}

        atom = client.get("/releases.atom")
        assert atom.status_code == 200 and "application/atom+xml" in atom.headers["content-type"]
        assert 'href="https://pib.gov.in/PressReleaseIframePage.aspx?PRID=1001"' in atom.text
    app.state.db.close()
