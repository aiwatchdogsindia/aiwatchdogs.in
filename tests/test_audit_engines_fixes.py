"""Comprehensive regression tests for all audit findings fixed in engines/ and connectors/."""

from __future__ import annotations

import gzip
import json
import os
import socket
import time
from datetime import date
from pathlib import Path
from typing import Any

import httpx
import pytest

from aiwatchdogs.connectors import loader
from aiwatchdogs.engines import (
    fiscal,
    gov_pages,
    innocent_but_locked_up as p10,
    one_road_two_bills as or1,
    one_teacher_five_grades as p5,
    police,
    procurement,
    proximity,
    reading_verifier as rv,
    registry,
    reproduce_suite,
    schemes,
    sovereign_lies as p8,
    swarm_verifier as sv,
)
from aiwatchdogs.engines.registry import run_engine

SHA_A = "a" * 64
SHA_B = "b" * 64


# =============================================================================
# C1: NUL-byte split PII scrubbing & Unicode digit detection in loader
# =============================================================================


def test_c1_nul_split_pii_scrubbed_in_swarm_verifier_and_reading_verifier() -> None:
    # 1. S1 seed_outcomes NUL-split PAN / phone
    s1 = sv.verify_source_discovery(
        discovered_sources=[
            {
                "url": "https://cag.gov.in/reports/audit-2024.pdf",
                "sha256": SHA_A,
                "byte_length": 4096,
                "content_type": "application/pdf",
                "title": "CAG Compliance Audit Report 2024",
                "official_publisher": "CAG of India",
                "source_landing_page": "https://cag.gov.in/reports",
                "relevance_quote": "CAG Compliance Audit Report 2024",
                "document_type": "public_record",
                "page_count": 10,
            }
        ],
        seed_urls=["https://cag.gov.in/reports"],
        seed_outcomes=[
            {
                "seed_url": "https://cag.gov.in/reports",
                "status": "sources_found",
                "notes": "Officer PAN ABCDE\x001234F phone 98765\x0043210",
            }
        ],
    )
    # Stripping NUL chars before scrub_pii_in_obj exposes the NUL-split PAN & phone -> DPDP rejection!
    assert not s1.accepted
    assert any("pan" in e.lower() and "phone" in e.lower() for e in s1.errors), s1.errors
    assert "\x00" not in json.dumps(s1.seed_coverage)
    assert "ABCDE1234F" not in json.dumps(s1.seed_coverage)
    assert "9876543210" not in json.dumps(s1.seed_coverage)

    # 2. X1 cleared metrics NUL-split PII
    verified_readings = {
        "tsk-sw-r1-001": {
            "task_id": "tsk-sw-r1-001",
            "document_sha256": SHA_A,
            "document_url": "https://cag.gov.in/report.pdf",
            "extraction": {
                "document_sha256": SHA_A,
                "rows": [
                    {
                        "page": 1,
                        "entity": "Alpha Works",
                        "label": "Alpha Works Road Contract",
                        "amount_inr": 50_000_000.0,
                        "verbatim_quote": "Alpha Works Road Contract Rs 5.00 crore",
                    }
                ],
            },
        }
    }
    x1_clr = sv.verify_cross_check_submission(
        outcome="cleared",
        findings_list=None,
        metrics={
            "verified_reading_ids": ["tsk-sw-r1-001"],
            "summary": "Reviewed record; officer PAN ABCDE\x001234F confirmed clean.",
        },
        verified_readings=verified_readings,
        required_reading_id="tsk-sw-r1-001",
    )
    assert not x1_clr.accepted
    assert any("pan" in e.lower() for e in x1_clr.errors), x1_clr.errors

    # 3. X1 finding outer metrics + finding payload NUL-split PII
    x1_find = sv.verify_cross_check_submission(
        outcome="finding",
        findings_list=[
            {
                "title": "Unspent capital allocation recorded for Alpha Works Road Contract",
                "summary": "Official record shows Rs 5.00 crore allocated for Alpha Works Road Contract (contact 98765\x0043210).",
                "severity": "medium",
                "entity_name": "Alpha Works",
                "jurisdiction": "Union of India",
                "fiscal_year": "FY2024-25",
                "monetary_exposure_inr": 50_000_000.0,
                "rule_triggered": "X1-CROSS-CHECK-GAP",
                "source_locator": "p.1",
                "suggested_authority": "Ministry of Finance",
                "editorial_interpretation": "Record note references PAN ABCDE\x001234F in appendix.",
                "anomaly_metrics": {"sanctioned_inr": 50_000_000.0},
                "benign_explanations": [
                    "Timing difference in treasury accounting across fiscal quarters.",
                    "Pending utilization certificate submission from implementing agency.",
                ],
                "evidence_quotes": [
                    {
                        "reading_task_id": "tsk-sw-r1-001",
                        "document_sha256": SHA_A,
                        "page": 1,
                        "verbatim_quote": "Alpha Works Road Contract Rs 5.00 crore",
                    }
                ],
                "citations": [
                    {
                        "url": "https://cag.gov.in/report.pdf",
                        "sha256": SHA_A,
                        "page": 1,
                        "excerpt": "Alpha Works Road Contract Rs 5.00 crore",
                    }
                ],
            }
        ],
        metrics={
            "verified_reading_ids": ["tsk-sw-r1-001"],
            "notes": "Aadhaar 2345\x006789\x001234",
        },
        verified_readings=verified_readings,
        required_reading_id="tsk-sw-r1-001",
    )
    assert not x1_find.accepted
    assert any("personal data" in e.lower() or "dpdp" in e.lower() for e in x1_find.errors), x1_find.errors

    # 4. reading_verifier: verify_budget_extraction & verify_document_extraction reject NUL-split PII
    page_text = (
        "Statement of Budget Estimates (In Rs. Crore)\n"
        "Head BE RE Actual BE Next\n"
        "1.01 Primary Health Care 100.00 80.00 75.00 110.00\n"
    )
    res_b = rv.verify_budget_extraction(
        {
            "document_sha256": SHA_A,
            "document_title": "Demand 42 PAN ABCDE\x001234F",
            "page": 1,
            "column_headers": ["Head", "BE", "RE", "Actual", "BE Next"],
            "printed_grand_total": {"be": 100.0, "re": 80.0, "actual": 75.0, "be_next": 110.0},
            "rows": [
                {
                    "page": 1,
                    "label": "1.01 Primary Health Care",
                    "be": 100.0,
                    "re": 80.0,
                    "actual": 75.0,
                    "be_next": 110.0,
                    "verbatim_quote": "1.01 Primary Health Care 100.00 80.00 75.00 110.00",
                }
            ],
            "notes": "Contact 98765\x0043210",
        },
        expected_sha256=SHA_A,
        page_texts={1: page_text},
    )
    assert not res_b.accepted
    assert res_b.checks.get("neutrality_privacy") == "fail"

    res_d = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "document_title": "Audit Register PAN ABCDE\x001234F",
            "page": 1,
            "rows": [
                {
                    "page": 1,
                    "label": "Primary Health Care",
                    "amount": 100.0,
                    "unit": "crore",
                    "verbatim_quote": "Primary Health Care 100.00",
                }
            ],
            "notes": "Phone 98765\x0043210",
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts={1: page_text},
        required_fields=["label", "amount"],
        numeric_fields=["amount"],
    )
    assert not res_d.accepted
    assert res_d.checks.get("neutrality_privacy") == "fail"


def test_c1_loader_fast_scrub_detects_unicode_digits() -> None:
    records = [
        {
            "note": "Contact +91 ९८७६५४३२१० and fullwidth ９８７６５４３２１０",
            "९८७६५४३२१०": "value",
        }
    ]
    scrubbed = loader._fast_scrub_records(records)
    dumped = json.dumps(scrubbed, ensure_ascii=False)
    assert "९८७६५४३२१०" not in dumped
    assert "９８７６５４３２１０" not in dumped
    assert "[REDACTED_PHONE]" in dumped


# =============================================================================
# H5: loader.py redirect hop url_validator, IP pinning, and local regular file
# =============================================================================


def test_h5_fetch_remote_bytes_redirect_url_validator_and_return_final_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []

    class _FakeResp:
        def __init__(self, status: int, headers: dict[str, str], body: bytes) -> None:
            self.status_code = status
            self.headers = httpx.Headers(headers)
            self._body = body

        def raise_for_status(self) -> None:
            if self.status_code >= 400:
                raise httpx.HTTPStatusError(
                    "err",
                    request=httpx.Request("GET", "https://cag.gov.in"),
                    response=httpx.Response(self.status_code),
                )

        def iter_bytes(self, chunk_size: int = 65536):
            yield self._body

        def __enter__(self):
            return self

        def __exit__(self, *args: object) -> None:
            return None

    def _fake_stream(self: Any, method: str, url: str, **kwargs: Any):
        calls.append(str(url))
        if str(url) == "https://cag.gov.in/start.pdf":
            return _FakeResp(302, {"Location": "https://evil.example.org/payload.pdf"}, b"")
        if str(url) == "https://cag.gov.in/good-start.pdf":
            return _FakeResp(302, {"Location": "https://pib.gov.in/final.pdf"}, b"")
        if str(url) == "https://pib.gov.in/final.pdf":
            return _FakeResp(200, {"Content-Type": "application/pdf"}, b"%PDF-1.4 ok")
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr(httpx.Client, "stream", _fake_stream)
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda host, port, type=0: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))],
    )

    def _gov_only(u: str) -> None:
        if not httpx.URL(u).host.endswith(".gov.in"):
            raise ValueError(f"Host not allowed: {u}")

    # Redirect to non-official host MUST raise ValueError immediately without retrying or fetching evil host
    with pytest.raises(ValueError, match="Host not allowed"):
        loader._fetch_remote_bytes(
            "https://cag.gov.in/start.pdf",
            timeout=5.0,
            max_download_bytes=1024,
            url_validator=_gov_only,
            return_final_url=True,
        )
    assert calls == ["https://cag.gov.in/start.pdf"]

    # Allowed redirect returns 5-tuple with final_url when return_final_url=True
    calls.clear()
    raw, ct, fetched_at, cached, final_url = loader._fetch_remote_bytes(
        "https://cag.gov.in/good-start.pdf",
        timeout=5.0,
        max_download_bytes=1024,
        url_validator=_gov_only,
        return_final_url=True,
    )
    assert raw == b"%PDF-1.4 ok"
    assert ct == "application/pdf"
    assert fetched_at.endswith("Z")
    assert cached is False
    assert final_url == "https://pib.gov.in/final.pdf"

    # Backward-compatible 4-tuple when return_final_url=False (default)
    res4 = loader._fetch_remote_bytes(
        "https://cag.gov.in/good-start.pdf",
        timeout=5.0,
        max_download_bytes=1024,
        url_validator=_gov_only,
    )
    assert len(res4) == 4


def test_h5_ip_pinned_transport_and_dns_rebinding_protection(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda host, port, type=0: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))],
    )
    pinned = loader._resolve_and_validate_public_https_url("https://cag.gov.in/doc.pdf", resolve_dns=True)
    assert pinned == "93.184.216.34"

    req_url, req_kwargs, is_pinned = loader._build_pinned_stream_kwargs(
        "https://cag.gov.in/doc.pdf", pinned, live_transport=True
    )
    assert is_pinned is True
    assert str(req_url) == "https://93.184.216.34/doc.pdf"
    assert req_kwargs["headers"]["Host"] == "cag.gov.in"
    assert req_kwargs["extensions"] == {"sni_hostname": "cag.gov.in"}

    # Mixed public + private DNS answers MUST fail closed
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda host, port, type=0: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443)),
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443)),
        ],
    )
    with pytest.raises((PermissionError, ValueError), match="non-public|private|loopback|blocked"):
        loader._resolve_and_validate_public_https_url("https://cag.gov.in/doc.pdf", resolve_dns=True)


def test_h5_allow_local_files_rejects_fifo_and_directory_without_hanging(tmp_path: Path) -> None:
    fifo_path = tmp_path / "pipe.csv"
    os.mkfifo(fifo_path)
    t0 = time.monotonic()
    with pytest.raises(ValueError, match="regular file"):
        loader.load_dataset(str(fifo_path), allow_local_files=True)
    assert (time.monotonic() - t0) < 1.0

    with pytest.raises(ValueError, match="regular file"):
        loader.load_dataset(str(tmp_path), allow_local_files=True)

    good_csv = tmp_path / "good.csv"
    good_csv.write_text("col1,col2\n1,2\n", encoding="utf-8")
    ds = loader.load_dataset(str(good_csv), allow_local_files=True)
    assert len(ds.records) == 1


# =============================================================================
# H7: swarm_verifier.py recursive BNS Sec 356 linting & editorial cap
# =============================================================================


@pytest.mark.parametrize(
    ("field", "bad_value"),
    [
        ("editorial_interpretation", "This proves a massive scam by officials."),
        ("entity_name", "Alpha Works Corrupt Agency"),
        ("suggested_authority", "Anti-Bribery Scam Desk"),
        ("source_locator", "p.1 (embezzled funds table)"),
        ("rule_triggered", "X1-FRAUDULENT-PAYOUT"),
        ("jurisdiction", "State:Corrupt Province"),
        ("anomaly_metrics", {"sanctioned_inr": 50_000_000.0, "flag_note": "suspected kickback"}),
        ("anomaly_metrics", {"sanctioned_inr": 50_000_000.0, "corrupt_indicator": 1}),
    ],
)
def test_h7_x1_recursive_forbidden_terms_and_editorial_cap(field: str, bad_value: Any) -> None:
    verified_readings = {
        "tsk-sw-r1-001": {
            "task_id": "tsk-sw-r1-001",
            "document_sha256": SHA_A,
            "document_url": "https://cag.gov.in/report.pdf",
            "extraction": {
                "document_sha256": SHA_A,
                "rows": [
                    {
                        "page": 1,
                        "entity": "Alpha Works",
                        "label": "Alpha Works Road Contract",
                        "amount_inr": 50_000_000.0,
                        "verbatim_quote": "Alpha Works Road Contract Rs 5.00 crore",
                    }
                ],
            },
        }
    }
    base_finding: dict[str, Any] = {
        "title": "Unspent capital allocation recorded for Alpha Works Road Contract",
        "summary": "Official record shows Rs 5.00 crore allocated for Alpha Works Road Contract.",
        "severity": "medium",
        "entity_name": "Alpha Works",
        "jurisdiction": "Union of India",
        "fiscal_year": "FY2024-25",
        "monetary_exposure_inr": 50_000_000.0,
        "rule_triggered": "X1-CROSS-CHECK-GAP",
        "source_locator": "p.1",
        "suggested_authority": "Ministry of Finance",
        "editorial_interpretation": "Official figures indicate an unspent allocation.",
        "anomaly_metrics": {"sanctioned_inr": 50_000_000.0},
        "benign_explanations": [
            "Timing difference in treasury accounting across fiscal quarters.",
            "Pending utilization certificate submission from implementing agency.",
        ],
        "evidence_quotes": [
            {
                "reading_task_id": "tsk-sw-r1-001",
                "document_sha256": SHA_A,
                "page": 1,
                "verbatim_quote": "Alpha Works Road Contract Rs 5.00 crore",
            }
        ],
        "citations": [
            {
                "url": "https://cag.gov.in/report.pdf",
                "sha256": SHA_A,
                "page": 1,
                "excerpt": "Alpha Works Road Contract Rs 5.00 crore",
            }
        ],
    }
    bad_finding = dict(base_finding)
    bad_finding[field] = bad_value
    res = sv.verify_cross_check_submission(
        outcome="finding",
        findings_list=[bad_finding],
        metrics={"verified_reading_ids": ["tsk-sw-r1-001"]},
        verified_readings=verified_readings,
        required_reading_id="tsk-sw-r1-001",
    )
    assert not res.accepted
    assert any("neutral wording" in e.lower() or "bns sec 356" in e.lower() for e in res.errors), res.errors

    # Overlong editorial_interpretation must be rejected
    long_finding = dict(base_finding)
    long_finding["editorial_interpretation"] = "Valid neutral observation. " * 200
    res_long = sv.verify_cross_check_submission(
        outcome="finding",
        findings_list=[long_finding],
        metrics={"verified_reading_ids": ["tsk-sw-r1-001"]},
        verified_readings=verified_readings,
        required_reading_id="tsk-sw-r1-001",
    )
    assert not res_long.accepted
    assert any("editorial_interpretation" in e for e in res_long.errors), res_long.errors


# =============================================================================
# H8: police.py hardened ReDoS filter & M15 negative numbers
# =============================================================================


@pytest.mark.parametrize(
    "evil_pattern",
    [
        r"(a|a)+$",
        r"(ab|a){2,10}",
        r"(a{1,50})+$",
        r"(a?){25}a{25}",
        r".*a.*a.*a.*a.*X",
        r"(a+)+$",
        r"\w+\w+",
        r"(\w+)\1",
        r"(?P<x>a)(?P=x)",
        r"a?a?a?a?a?a?a?a?a?a?aaaaaaaaaa",
    ],
)
def test_h8_police_rejects_redos_patterns_quickly(evil_pattern: str) -> None:
    assert police._is_unsafe_regex(evil_pattern)
    t0 = time.monotonic()
    assert police._find_line({1: "a" * 50 + "!"}, 1, evil_pattern) is None
    assert (time.monotonic() - t0) < 0.05


def test_h8_and_m15_police_allows_real_patterns_and_parses_negative_numbers() -> None:
    for pat in (
        r"^\s*5\.\s*Delhi Police\s+\d",
        r"^1\.\s.*\.\.\s+\d+\s+\d+\s*$",
        r"^2055\s+\D+\s\d",
    ):
        assert not police._is_unsafe_regex(pat), pat

    # M15: negative numbers do not get dropped or shift subsequent columns
    nums = police._numbers_on_line("5. Delhi Police -12.50 - 1,234.50 \u221245.00 500.00")
    assert nums == [-12.5, 0.0, 1234.5, -45.0, 500.0]


# =============================================================================
# H14: reading_verifier.py & swarm_verifier.py (1-5)
# =============================================================================


def test_h14_1_unit_to_inr_multiplier_handles_lacs_crs_plurals() -> None:
    assert rv.unit_to_inr_multiplier("Rs. in Lacs") == 1e5
    assert rv.unit_to_inr_multiplier("Rs. in Crs") == 1e7
    assert rv.unit_to_inr_multiplier("crores") == 1e7
    assert rv.unit_to_inr_multiplier("lakhs") == 1e5
    assert rv.unit_to_inr_multiplier("thousands") == 1e3
    assert rv.unit_to_inr_multiplier("Rs.") == 1.0


def test_h14_2_document_extraction_grounds_unit_scale_against_page() -> None:
    page_text = (
        "Statement of District Works (Rs. in Lakhs)\n"
        "Rural Road Package A | Sanctioned: 12.50 | Spent: 3.10\n"
    )
    # Claiming unit="crore" (100x inflation!) on a "Rs. in Lakhs" page MUST fail even without "unit" in required_fields
    inflated = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "rows": [
                {
                    "page": 1,
                    "label": "Rural Road Package A",
                    "amount_printed": 12.5,
                    "unit": "crore",
                    "amount_inr": 125_000_000.0,
                    "verbatim_quote": "Rural Road Package A | Sanctioned: 12.50 | Spent: 3.10",
                }
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts={1: page_text},
        required_fields=["label", "amount_printed"],
        numeric_fields=["amount_printed", "amount_inr"],
    )
    assert not inflated.accepted
    assert any("unit" in e.lower() or "scale" in e.lower() for e in inflated.errors), inflated.errors

    # Matching unit="lakh" succeeds cleanly and exempts computed amount_inr from raw page match
    valid = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "rows": [
                {
                    "page": 1,
                    "label": "Rural Road Package A",
                    "amount_printed": 12.5,
                    "unit": "lakh",
                    "amount_inr": 1_250_000.0,
                    "verbatim_quote": "Rural Road Package A | Sanctioned: 12.50 | Spent: 3.10",
                }
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts={1: page_text},
        required_fields=["label", "amount_printed"],
        numeric_fields=["amount_printed", "amount_inr"],
    )
    assert valid.accepted, valid.errors


def test_h14_2_cross_page_unit_scale_inheritance_blocks_casual_prose_allows_table_headers() -> None:
    # 1. Casual prose mentioning "crore" on page 1 + unitless "5" on page 2 MUST NOT inherit crore!
    prose_pages = {
        1: "Executive Overview: The state spent Rs. 50 crore on rural roads and 12 lakh on repairs in FY 2024-25.",
        2: "Table 2: Minor District Works Register\nBlock A Culvert Repair | Amount: 5 | Status: Pending\n",
    }
    res_prose = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 2,
            "rows": [
                {
                    "page": 2,
                    "label": "Block A Culvert Repair",
                    "amount_printed": 5.0,
                    "unit": "crore",
                    "amount_inr": 50_000_000.0,
                    "verbatim_quote": "Block A Culvert Repair | Amount: 5 | Status: Pending",
                }
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts=prose_pages,
        required_fields=["label", "amount_printed"],
        numeric_fields=["amount_printed", "amount_inr"],
    )
    assert not res_prose.accepted
    assert any("unit" in e.lower() or "scale" in e.lower() for e in res_prose.errors), res_prose.errors

    # 2. Legitimate multi-page table continuation from "(₹ in crore)" header on page 1 -> unitless page 2 ACCEPTED
    cont_pages = {
        1: "Table 1: State Capital Works (₹ in crore)\nWork Alpha | Sanctioned: 12.50 | Spent: 3.10\n",
        2: "Work Beta Highway Link | Sanctioned: 5.00 | Spent: 1.25\n",
    }
    res_cont = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 2,
            "rows": [
                {
                    "page": 2,
                    "label": "Work Beta Highway Link",
                    "amount_printed": 5.0,
                    "unit": "crore",
                    "amount_inr": 50_000_000.0,
                    "verbatim_quote": "Work Beta Highway Link | Sanctioned: 5.00 | Spent: 1.25",
                }
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts=cont_pages,
        required_fields=["label", "amount_printed"],
        numeric_fields=["amount_printed", "amount_inr"],
    )
    assert res_cont.accepted, res_cont.errors

    # 3. Single unambiguous document-wide explicit table header on page 1 carries over to unitless page 3
    three_pages = {
        1: "Annexure A: District Grants (Rs. in lakhs)\nDistrict 1 | Grant: 10.00 | Utilized: 8.00\n",
        2: "District 2 | Grant: 15.00 | Utilized: 12.00\n",
        3: "District 3 | Grant: 20.00 | Utilized: 5.00\n",
    }
    res_p3 = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 3,
            "rows": [
                {
                    "page": 3,
                    "label": "District 3",
                    "amount_printed": 20.0,
                    "unit": "lakh",
                    "amount_inr": 2_000_000.0,
                    "verbatim_quote": "District 3 | Grant: 20.00 | Utilized: 5.00",
                }
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts=three_pages,
        required_fields=["label", "amount_printed"],
        numeric_fields=["amount_printed", "amount_inr"],
    )
    assert res_p3.accepted, res_p3.errors

    # 4. Multi-scale document: page 1 "(₹ in crore)", page 3 "(Rs. in lakhs)", unitless page 4
    #    inherits ONLY lakh from immediately preceding page 3 (never crore from page 1!)
    multi_scale_pages = {
        1: "Table 1: State Summary (₹ in crore)\nState Total | 100.00 | 80.00\n",
        2: "Narrative commentary on implementation progress across districts without table headers.\n",
        3: "Table 2: Block Grants (Rs. in lakhs)\nBlock One | 25.00 | 10.00\n",
        4: "Block Two Rural Clinic | 12.00 | 4.00\n",
    }
    res_ms_ok = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 4,
            "rows": [
                {
                    "page": 4,
                    "label": "Block Two Rural Clinic",
                    "amount_printed": 12.0,
                    "unit": "lakh",
                    "amount_inr": 1_200_000.0,
                    "verbatim_quote": "Block Two Rural Clinic | 12.00 | 4.00",
                }
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts=multi_scale_pages,
        required_fields=["label", "amount_printed"],
        numeric_fields=["amount_printed", "amount_inr"],
    )
    assert res_ms_ok.accepted, res_ms_ok.errors

    res_ms_bad = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 4,
            "rows": [
                {
                    "page": 4,
                    "label": "Block Two Rural Clinic",
                    "amount_printed": 12.0,
                    "unit": "crore",
                    "amount_inr": 120_000_000.0,
                    "verbatim_quote": "Block Two Rural Clinic | 12.00 | 4.00",
                }
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts=multi_scale_pages,
        required_fields=["label", "amount_printed"],
        numeric_fields=["amount_printed", "amount_inr"],
    )
    assert not res_ms_bad.accepted
    assert any("unit" in e.lower() or "scale" in e.lower() for e in res_ms_bad.errors), res_ms_bad.errors


def test_h14_3_budget_extraction_page_boundary_short_quote_all_nums_and_label() -> None:
    p1 = (
        "Statement of Budget Estimates (In Rs. Crore)\n"
        "Head BE RE Actual BE Next\n"
        "1.01 Primary Health Care 100.00 80.00 75.00 110.00\n"
    )
    # 1. Non-text-backed page=2 MUST route to two_model_required (unverified scan row), NOT deterministic_verified!
    res_scan = rv.verify_budget_extraction(
        {
            "document_sha256": SHA_A,
            "page": 2,
            "column_headers": ["Head", "BE", "RE", "Actual", "BE Next"],
            "printed_grand_total": {"be": 100.0, "re": 80.0, "actual": 75.0, "be_next": 110.0},
            "rows": [
                {
                    "page": 2,
                    "label": "1.01 Primary Health Care",
                    "be": 100.0,
                    "re": 80.0,
                    "actual": 75.0,
                    "be_next": 110.0,
                    "verbatim_quote": "1.01 Primary Health Care 100.00 80.00 75.00 110.00",
                }
            ],
        },
        expected_sha256=SHA_A,
        page_texts={1: p1, 2: ""},
    )
    assert res_scan.accepted, res_scan.errors
    assert res_scan.verification_mode == "requires_second_model"

    # 2. Short quote (<6 chars) MUST be rejected
    res_short = rv.verify_budget_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "rows": [
                {
                    "page": 1,
                    "label": "1.01 Primary Health Care",
                    "be": 100.0,
                    "re": 0.0,
                    "actual": 0.0,
                    "be_next": 0.0,
                    "verbatim_quote": "100",
                }
            ],
        },
        expected_sha256=SHA_A,
        page_texts={1: p1},
    )
    assert not res_short.accepted

    # 3. Partial number grounding (re=999.0 fabricated while be=100.0 is on page) MUST be rejected
    res_partial = rv.verify_budget_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "rows": [
                {
                    "page": 1,
                    "label": "1.01 Primary Health Care",
                    "be": 100.0,
                    "re": 999.0,
                    "actual": 75.0,
                    "be_next": 110.0,
                    "verbatim_quote": "1.01 Primary Health Care 100.00 80.00 75.00 110.00",
                }
            ],
        },
        expected_sha256=SHA_A,
        page_texts={1: p1},
    )
    assert not res_partial.accepted

    # 4. Ungrounded label MUST be rejected
    res_label = rv.verify_budget_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "rows": [
                {
                    "page": 1,
                    "label": "Completely Fabricated Defense Program",
                    "be": 100.0,
                    "re": 80.0,
                    "actual": 75.0,
                    "be_next": 110.0,
                    "verbatim_quote": "1.01 Primary Health Care 100.00 80.00 75.00 110.00",
                }
            ],
        },
        expected_sha256=SHA_A,
        page_texts={1: p1},
    )
    assert not res_label.accepted

    # 5. Wide line-prefix quote accepted as deterministic_verified, while cross-line mixing on same page is rejected
    p1_two_rows = (
        "Statement of Budget Estimates (In Rs. Crore)\n"
        "Head BE RE Actual BE Next\n"
        "1.01 Primary Health Care 100.00 80.00 75.00 110.00\n"
        "1.02 Secondary Health Care 999.00 888.00 777.00 666.00\n"
    )
    res_prefix_ok = rv.verify_budget_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "column_headers": ["Head", "BE", "RE", "Actual", "BE Next"],
            "printed_grand_total": {"be": 100.0, "re": 80.0, "actual": 75.0, "be_next": 110.0},
            "rows": [
                {
                    "page": 1,
                    "label": "1.01 Primary Health Care",
                    "be": 100.0,
                    "re": 80.0,
                    "actual": 75.0,
                    "be_next": 110.0,
                    "verbatim_quote": "1.01 Primary Health Care 100.00",
                }
            ],
        },
        expected_sha256=SHA_A,
        page_texts={1: p1_two_rows},
    )
    assert res_prefix_ok.accepted, res_prefix_ok.errors
    assert res_prefix_ok.verification_mode == "deterministic_verified"

    res_cross_line = rv.verify_budget_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "column_headers": ["Head", "BE", "RE", "Actual", "BE Next"],
            "printed_grand_total": {"be": 100.0, "re": 999.0, "actual": 75.0, "be_next": 110.0},
            "rows": [
                {
                    "page": 1,
                    "label": "1.01 Primary Health Care",
                    "be": 100.0,
                    "re": 999.0,
                    "actual": 75.0,
                    "be_next": 110.0,
                    "verbatim_quote": "1.01 Primary Health Care 100.00",
                }
            ],
        },
        expected_sha256=SHA_A,
        page_texts={1: p1_two_rows},
    )
    assert not res_cross_line.accepted
    assert any("cited line" in e for e in res_cross_line.errors), res_cross_line.errors

    # 6. Repeated Plan==Total columns (8 non-zero cols, fewer distinct values) still enforce per-line grounding!
    sbe_page_2 = (
        "Actual 2013-2014 Budget 2014-2015 Revised 2014-2015 Budget 2015-2016 Plan Non-Plan Total\n"
        "2.01 Puducherry Plan Assistance 3602 643.12 ... 643.12 814.00 ... 814.00 788.00 ... 788.00 744.01 ... 744.01\n"
        "2.02 NCT Delhi Plan Assistance 3602 582.51 ... 582.51 325.00 ... 325.00 325.00 ... 325.00 394.99 ... 394.99\n"
    )
    res_sbe_borrow = rv.verify_budget_extraction(
        {
            "document_sha256": SHA_A,
            "page": 2,
            "column_headers": ["Actual 2013-2014", "Budget 2014-2015", "Revised 2014-2015", "Budget 2015-2016", "Plan", "Non-Plan", "Total"],
            "printed_grand_total": {
                "actual_prev_plan": 582.51,
                "actual_prev_total": 582.51,
                "be_prev_plan": 814.00,
                "be_prev_total": 814.00,
                "re_prev_plan": 788.00,
                "re_prev_total": 788.00,
                "be_next_plan": 394.99,
                "be_next_total": 394.99,
            },
            "rows": [
                {
                    "page": 2,
                    "label": "2.02 NCT Delhi Plan Assistance",
                    "actual_prev_plan": 582.51,
                    "actual_prev_total": 582.51,
                    "be_prev_plan": 814.00,  # Borrowed from line 2.01!
                    "be_prev_total": 814.00,
                    "re_prev_plan": 788.00,  # Borrowed from line 2.01!
                    "re_prev_total": 788.00,
                    "be_next_plan": 394.99,
                    "be_next_total": 394.99,
                    "verbatim_quote": "2.02 NCT Delhi Plan Assistance 3602 582.51",
                }
            ],
        },
        expected_sha256=SHA_A,
        page_texts={2: sbe_page_2},
    )
    assert not res_sbe_borrow.accepted
    assert any("cited line" in e for e in res_sbe_borrow.errors), res_sbe_borrow.errors


def test_h14_4_golden_expected_enforced_in_generalized_document_extraction() -> None:
    page_text = (
        "State Ledger (Rs. in Crore)\n"
        "Scheme Alpha 100.00 40.00\n"
        "Scheme Beta 200.00 150.00\n"
    )
    golden = {
        "rows": [
            {"label": "Scheme Alpha", "sanctioned": 100.0, "spent": 40.0},
            {"label": "Scheme Beta", "sanctioned": 200.0, "spent": 150.0},
        ]
    }
    bad = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "rows": [
                {
                    "page": 1,
                    "label": "Scheme Alpha",
                    "sanctioned": 100.0,
                    "spent": 40.0,
                    "verbatim_quote": "Scheme Alpha 100.00 40.00",
                }
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts={1: page_text},
        required_fields=["label", "sanctioned", "spent"],
        numeric_fields=["sanctioned", "spent"],
        golden_expected=golden,
        min_golden_accuracy=0.95,
    )
    assert not bad.accepted
    assert bad.golden_accuracy is not None and bad.golden_accuracy < 0.95

    good = rv.verify_document_extraction(
        {
            "document_sha256": SHA_A,
            "page": 1,
            "rows": [
                {
                    "page": 1,
                    "label": "Scheme Alpha",
                    "sanctioned": 100.0,
                    "spent": 40.0,
                    "verbatim_quote": "Scheme Alpha 100.00 40.00",
                },
                {
                    "page": 1,
                    "label": "Scheme Beta",
                    "sanctioned": 200.0,
                    "spent": 150.0,
                    "verbatim_quote": "Scheme Beta 200.00 150.00",
                },
            ],
        },
        document_type="public_record",
        expected_sha256=SHA_A,
        page_texts={1: page_text},
        required_fields=["label", "sanctioned", "spent"],
        numeric_fields=["sanctioned", "spent"],
        golden_expected=golden,
        min_golden_accuracy=0.95,
    )
    assert good.accepted, good.errors
    assert good.golden_accuracy == pytest.approx(1.0)


def test_h14_5_x1_blocks_cross_row_entity_exposure_misattribution_and_generic_quotes() -> None:
    verified_readings = {
        "tsk-sw-r1-002": {
            "task_id": "tsk-sw-r1-002",
            "document_sha256": SHA_A,
            "document_url": "https://cag.gov.in/multi-entity.pdf",
            "extraction": {
                "document_sha256": SHA_A,
                "rows": [
                    {
                        "page": 1,
                        "entity": "Alpha Municipal Board",
                        "label": "Alpha Municipal Board FY 2024-25",
                        "amount_inr": 10_000_000.0,
                        "verbatim_quote": "Alpha Municipal Board FY 2024-25 Rs 1.00 crore",
                    },
                    {
                        "page": 1,
                        "entity": "Beta Highway Authority",
                        "label": "Beta Highway Authority FY 2024-25",
                        "amount_inr": 5_000_000_000.0,
                        "verbatim_quote": "Beta Highway Authority FY 2024-25 Rs 500.00 crore",
                    },
                ],
            },
        }
    }

    # Cross-row attack: cite both Entity A and Entity B quotes, claim entity_name="Alpha Municipal Board",
    # and attach Entity B's Rs 500 crore exposure! MUST BE REJECTED!
    cross_row = sv.verify_cross_check_submission(
        outcome="finding",
        findings_list=[
            {
                "title": "Large expenditure variance at Alpha Municipal Board",
                "summary": "Official record cites Alpha Municipal Board allocation alongside Rs 500 crore exposure.",
                "severity": "high",
                "entity_name": "Alpha Municipal Board",
                "jurisdiction": "Union of India",
                "fiscal_year": "FY2024-25",
                "monetary_exposure_inr": 5_000_000_000.0,
                "rule_triggered": "X1-VARIANCE",
                "source_locator": "p.1",
                "suggested_authority": "CAG of India",
                "anomaly_metrics": {"exposure_inr": 5_000_000_000.0},
                "benign_explanations": [
                    "Phased release across fiscal years under multi-year scheme.",
                    "Pending utilization certificate reconciliation at treasury.",
                ],
                "evidence_quotes": [
                    {
                        "reading_task_id": "tsk-sw-r1-002",
                        "document_sha256": SHA_A,
                        "page": 1,
                        "verbatim_quote": "Alpha Municipal Board FY 2024-25 Rs 1.00 crore",
                    },
                    {
                        "reading_task_id": "tsk-sw-r1-002",
                        "document_sha256": SHA_A,
                        "page": 1,
                        "verbatim_quote": "Beta Highway Authority FY 2024-25 Rs 500.00 crore",
                    },
                ],
                "citations": [
                    {
                        "url": "https://cag.gov.in/multi-entity.pdf",
                        "sha256": SHA_A,
                        "page": 1,
                        "excerpt": "Alpha Municipal Board FY 2024-25 Rs 1.00 crore",
                    }
                ],
            }
        ],
        metrics={"verified_reading_ids": ["tsk-sw-r1-002"]},
        verified_readings=verified_readings,
        required_reading_id="tsk-sw-r1-002",
    )
    assert not cross_row.accepted
    assert any("monetary_exposure_inr" in e or "grounded" in e.lower() for e in cross_row.errors), cross_row.errors

    # Generic multi-entity quote ("FY 2024-25") matching both entities MUST be rejected
    generic_quote = sv.verify_cross_check_submission(
        outcome="finding",
        findings_list=[
            {
                "title": "Large expenditure variance at Alpha Municipal Board",
                "summary": "Official record cites Alpha Municipal Board allocation of Rs 500 crore.",
                "severity": "high",
                "entity_name": "Alpha Municipal Board",
                "jurisdiction": "Union of India",
                "fiscal_year": "FY2024-25",
                "monetary_exposure_inr": 5_000_000_000.0,
                "rule_triggered": "X1-VARIANCE",
                "source_locator": "p.1",
                "suggested_authority": "CAG of India",
                "anomaly_metrics": {"exposure_inr": 5_000_000_000.0},
                "benign_explanations": [
                    "Phased release across fiscal years under multi-year scheme.",
                    "Pending utilization certificate reconciliation at treasury.",
                ],
                "evidence_quotes": [
                    {
                        "reading_task_id": "tsk-sw-r1-002",
                        "document_sha256": SHA_A,
                        "page": 1,
                        "verbatim_quote": "FY 2024-25",
                    }
                ],
                "citations": [
                    {
                        "url": "https://cag.gov.in/multi-entity.pdf",
                        "sha256": SHA_A,
                        "page": 1,
                        "excerpt": "FY 2024-25",
                    }
                ],
            }
        ],
        metrics={"verified_reading_ids": ["tsk-sw-r1-002"]},
        verified_readings=verified_readings,
        required_reading_id="tsk-sw-r1-002",
    )
    assert not generic_quote.accepted


# =============================================================================
# H15: Core domain-logic fixes (M5, M6, M2, P5, reproduce_suite)
# =============================================================================


def test_h15_1_fiscal_m5_flags_zero_actual_and_zero_re() -> None:
    res_actual_zero = run_engine(
        "M5",
        [
            {
                "scheme": "Rural Cold Chain Scheme",
                "ministry": "Ministry of Agriculture",
                "fiscal_year": "FY2024-25",
                "be_inr": 500_000_000.0,
                "re_inr": 500_000_000.0,
                "actual_inr": 0.0,
            }
        ],
    )
    assert len(res_actual_zero.leads) == 1
    assert res_actual_zero.leads[0].anomaly_metrics["be_variance_pct"] == pytest.approx(-100.0)
    assert res_actual_zero.cleared_count == 0

    res_re_zero = run_engine(
        "M5",
        [
            {
                "scheme": "District Telecom Scheme",
                "ministry": "Ministry of Communications",
                "fiscal_year": "FY2024-25",
                "be_inr": 400_000_000.0,
                "re_inr": 0.0,
            }
        ],
    )
    assert len(res_re_zero.leads) == 1
    assert res_re_zero.leads[0].anomaly_metrics["re_vs_be_shift_pct"] == pytest.approx(-100.0)


def test_h15_2_fiscal_m6_contextual_atn_disposition() -> None:
    # "disclosed", "remained closed", "collection dropped" MUST NOT falsely classify as "settled"!
    st1, _, _, _ = fiscal._extract_dated_disposition(
        "Audit scrutiny disclosed that Rs. 14.50 crore in royalty remained uncollected "
        "after the depot remained closed and revenue collection dropped sharply."
    )
    assert st1 != "settled"

    # Negated settlement ("para has not been settled") MUST NOT classify as "settled"
    st_neg, _, _, _ = fiscal._extract_dated_disposition(
        "The audit para has not been settled despite departmental correspondence."
    )
    assert st_neg != "settled"

    # Explicit ATN settlement/dropping DOES classify as "settled"
    st2, _, _, _ = fiscal._extract_dated_disposition(
        "Following departmental recovery of Rs. 2.10 crore, the audit para was dropped by the committee."
    )
    assert st2 == "settled"

    # End-to-end M6 on raw PDF pages keeps active para flagged and clears dropped para
    pages = [
        {
            "page": 1,
            "source_url": "https://cag.gov.in/report.pdf",
            "raw_text": (
                "Report No. 5 of 2024 — Department of Mines\n"
                "2.1 Unrecovered mining royalty in District A\n"
                "Audit scrutiny disclosed that Rs. 14.50 crore in irregular unrecovered royalty remained "
                "outstanding after the depot remained closed and collection dropped sharply.\n"
                "2.2 Resolved inventory observation\n"
                "Audit noted avoidable expenditure of Rs. 2.10 crore; following recovery, the audit para was dropped.\n"
            ),
        }
    ]
    res = run_engine("M6", pages)
    flagged_ids = {l.anomaly_metrics.get("para_id") for l in res.leads}
    assert "Para 2.1" in flagged_ids
    assert "Para 2.2" not in flagged_ids


def test_h15_3_procurement_m2_central_regime_partition_and_track_b_exclusion() -> None:
    mixed_rows = [
        {
            "buyer_name": "Central Research Lab",
            "jurisdiction": "Union of India",
            "tender_id": "PRE-1",
            "award_value_inr": 230_000.0,
            "award_date": "2024-05-01",
            "vendor_name": "Vendor X",
        },
        {
            "buyer_name": "Central Research Lab",
            "jurisdiction": "Union of India",
            "tender_id": "POST-1",
            "award_value_inr": 900_000.0,
            "award_date": "2025-01-05",
            "vendor_name": "Vendor A",
        },
        {
            "buyer_name": "Central Research Lab",
            "jurisdiction": "Union of India",
            "tender_id": "POST-2",
            "award_value_inr": 920_000.0,
            "award_date": "2025-01-10",
            "vendor_name": "Vendor B",
        },
        {
            "buyer_name": "Central Research Lab",
            "jurisdiction": "Union of India",
            "tender_id": "POST-3",
            "award_value_inr": 950_000.0,
            "award_date": "2025-01-15",
            "vendor_name": "Vendor C",
        },
    ]
    res = run_engine("M2", mixed_rows)
    assert len(res.leads) == 1
    assert res.leads[0].anomaly_metrics["threshold_inr"] == 1_000_000.0
    assert res.leads[0].anomaly_metrics["statutory_applicability_verified"] is True

    # Dated awards spaced >60 days apart (cleared by Track A) MUST NOT fall into Track B!
    spaced_dated = [
        {
            "buyer_name": "Central Spaced Agency",
            "jurisdiction": "Union of India",
            "tender_id": f"SP-{i}",
            "award_value_inr": 920_000.0,
            "award_date": d,
            "vendor_name": f"Vendor {i}",
        }
        for i, d in enumerate(["2025-01-01", "2025-04-15", "2025-08-01", "2025-11-15"], start=1)
    ]
    res_spaced = run_engine("M2", spaced_dated)
    assert res_spaced.leads == []
    assert res_spaced.cleared_count >= 1


def test_h15_4_and_l5_p5_gov_ptr_universe_and_100_school_floor() -> None:
    composite_metrics = p5.UdiseStateMetrics(
        academic_year="2025-26",
        state_name="Jharkhand",
        state_key="jharkhand",
        table_2_2_page=32,
        table_3_3_page=42,
        table_4_3_page=54,
        table_5_2_page=86,
        total_schools=44378,
        total_enrolments=7505425,
        total_teachers=209586,
        overall_ptr=36,
        avg_teachers_per_school=5,
        avg_enrolments_per_school=169,
        zero_enrolment_schools=125,
        teachers_in_zero_enrolment_schools=43,
        single_teacher_schools=9827,
        single_teacher_enrolments=440346,
        gov_total_schools=35788,
        gov_primary_1_5_schools=21261,
        gov_upper_primary_1_8_schools=11426,
        gov_total_teachers=116372,
        gov_primary_1_5_teachers=35945,
        gov_upper_primary_1_8_teachers=45088,
        gov_total_enrolments=4811600,
        gov_primary_enrolments=2220821,
    )
    assert composite_metrics.gov_primary_ptr is None
    assert composite_metrics.gov_overall_ptr == pytest.approx(41.35)

    # Pure standalone-primary universe with 60 single-teacher schools out of 300 (20% >= 15% BUT < 100-school floor!)
    # Gov primary understaffed (200 schools, 390 teachers -> 1.95 avg < 2.0, >= 1.85) triggers medium, NOT critical!
    standalone_only = p5.UdiseStateMetrics(
        academic_year="2025-26",
        state_name="Small Territory",
        state_key="small-territory",
        table_2_2_page=1,
        table_3_3_page=2,
        table_4_3_page=3,
        table_5_2_page=4,
        total_schools=300,
        total_enrolments=9000,
        total_teachers=600,
        overall_ptr=15,
        avg_teachers_per_school=2,
        avg_enrolments_per_school=30,
        zero_enrolment_schools=0,
        teachers_in_zero_enrolment_schools=0,
        single_teacher_schools=60,  # 20% share, < 100 share floor!
        single_teacher_enrolments=1200,
        gov_total_schools=200,
        gov_primary_1_5_schools=200,
        gov_upper_primary_1_8_schools=0,
        gov_total_teachers=390,
        gov_primary_1_5_teachers=390,  # 1.95/school -> triggers gov_primary_understaffed (medium, NOT critical!)
        gov_upper_primary_1_8_teachers=0,
        gov_total_enrolments=7800,
        gov_primary_enrolments=7800,
    )
    assert standalone_only.gov_primary_ptr == pytest.approx(20.0)
    flagged, triggered, _, _, severity = p5.evaluate_state_metrics(standalone_only)
    assert flagged is True
    assert "single_teacher_share_ge_10pct" not in triggered
    assert "gov_primary_avg_teachers_lt_2" in triggered
    assert severity == "medium"  # L5: 100-school floor prevents critical escalation on share alone!


def test_h15_5_reproduce_suite_does_not_double_load_secondary_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    load_calls: list[tuple[str, dict[str, Any]]] = []

    class _FakeDS:
        def __init__(self) -> None:
            self.sha256 = SHA_A
            self.records = [{"page": 1, "raw_text": "Synthetic content"}]

    def _fake_load(url: str, **kwargs: Any) -> _FakeDS:
        load_calls.append((url, kwargs))
        return _FakeDS()

    monkeypatch.setattr("aiwatchdogs.connectors.loader.load_dataset", _fake_load)
    monkeypatch.setattr(
        reproduce_suite,
        "run_engine",
        lambda code, recs, context=None, as_of_date=None: reproduce_suite.EngineRunResult(
            methodology_code=code,
            records_scanned=len(recs),
            monetary_audited_inr=0.0,
            leads=[],
            cleared_count=1,
            unevaluable_count=0,
            script_hash=SHA_A,
            summary="ok",
            engine_version="2.0.0",
            ruleset_version="v1",
        ),
    )

    projects = [
        {
            "slug": "test-dual-doc",
            "methodology_code": "P6",
            "tasks": [
                {
                    "id": "tsk-1",
                    "methodology_code": "P6",
                    "payload": {
                        "retrieval_url": "https://sansad.in/primary.json",
                        "expected_sha256": SHA_A,
                        "secondary_url": "https://sansad.in/secondary.pdf",
                        "secondary_expected_sha256": SHA_B,
                        "context": {},
                    },
                }
            ],
        }
    ]
    out = reproduce_suite.execute_live_pinned_tasks(projects, limit_per_project=1)
    assert out["tasks_executed"] == 1
    assert out["errors"] == []
    assert len(load_calls) == 1
    called_url, called_kw = load_calls[0]
    assert called_url == "https://sansad.in/primary.json"
    assert called_kw["expected_sha256"] == SHA_A
    assert called_kw["secondary_expected_sha256"] == SHA_B
    assert called_kw["context"]["secondary_url"] == "https://sansad.in/secondary.pdf"


# =============================================================================
# M15: Additional engine & verifier correctness fixes
# =============================================================================


def test_m15_plural_rupee_amounts_in_fiscal_and_or1() -> None:
    sample = "Audit found Rs. 12.50 crores, INR 45 lacs, and ₹ 80 thousands."
    f_amts = fiscal._extract_amounts_inr(sample)
    o_amts = or1._extract_amounts_inr(sample)
    expected = [125_000_000.0, 4_500_000.0, 80_000.0]
    assert f_amts == expected
    assert o_amts == expected


def test_m15_proximity_jan_mar_fy_no_outbound_fetch_and_registry_strip() -> None:
    assert proximity._indian_fy_label(date(2024, 1, 15)) == "FY 2023-24"
    assert proximity._indian_fy_label(date(2024, 3, 31)) == "FY 2023-24"
    assert proximity._indian_fy_label(date(2024, 4, 1)) == "FY 2024-25"
    assert not hasattr(proximity, "load_dataset")
    assert "secondary_url" in registry._STRIPPED_ENGINE_CTX_KEYS
    assert "secondary_dataset_url" in registry._STRIPPED_ENGINE_CTX_KEYS

    records = [
        {"record_type": "bond_purchase", "purchaser": "Acme Infra Ltd", "amount_inr": 50_000_000.0, "purchase_date": "2024-02-15"},
        {"record_type": "csr", "company": "Acme Infra Ltd", "amount_inr": 10_000_000.0, "fiscal_year": "FY 2023-24"},
    ]
    res = run_engine("M8", records, context={"secondary_url": "https://127.0.0.1/should-never-fetch"})
    assert res.records_scanned == 2


def test_m15_swarm_verifier_github_raw_pin_antonyms_and_numeric_normalization() -> None:
    # GitHub /blob/main/...?raw=1 MUST be rejected even when github.com is allowlisted; 40-hex commit SHA accepted
    ok_main, _ = sv.is_official_public_record_url(
        "https://github.com/org/repo/blob/main/data.pdf?raw=1",
        extra_allowed_domains={"github.com"},
    )
    assert not ok_main
    ok_sha, _ = sv.is_official_public_record_url(
        f"https://github.com/org/repo/blob/{'a' * 40}/data.pdf?raw=1",
        extra_allowed_domains={"github.com"},
    )
    assert ok_sha

    # 2-model comparison MUST reject polarity/antonym inversions ("recovered" vs "not recovered", "spent" vs "unspent")
    ok_ant1, _ = sv.verify_generalized_reading_agreement(
        {"rows": [{"page": 1, "label": "Case A", "status": "recovered", "amount": 10.0}]},
        {"rows": [{"page": 1, "label": "Case A", "status": "not recovered", "amount": 10.0}]},
    )
    assert not ok_ant1

    ok_ant2, _ = sv.verify_generalized_reading_agreement(
        {"rows": [{"page": 1, "label": "Case B", "status": "spent", "amount": 10.0}]},
        {"rows": [{"page": 1, "label": "Case B", "status": "unspent", "amount": 10.0}]},
    )
    assert not ok_ant2

    # String vs float numeric representation reconciles cleanly without false mismatch
    ok_num, _ = sv.verify_generalized_reading_agreement(
        {"rows": [{"page": 1, "label": "Case C", "amount": "12.50"}]},
        {"rows": [{"page": 1, "label": "Case C", "amount": 12.5}]},
    )
    assert ok_num


def test_m15_reading_verifier_non_dict_and_strict_page_type() -> None:
    res_nondict = rv.verify_document_extraction("not-a-dict", document_type="public_record")  # type: ignore[arg-type]
    assert not res_nondict.accepted
    assert res_nondict.column_sums == {}
    assert res_nondict.printed_grand_total == {}

    for bad_page in ("1", True, 0, None):
        res_pg = rv.verify_document_extraction(
            {
                "document_sha256": SHA_A,
                "page": 1,
                "rows": [{"page": bad_page, "label": "Item A", "amount": 10.0, "verbatim_quote": "Item A 10.0"}],
            },
            document_type="public_record",
            expected_sha256=SHA_A,
            page_texts={1: "Item A 10.0"},
            required_fields=["label", "amount"],
            numeric_fields=["amount"],
        )
        assert not res_pg.accepted, f"Expected bad page {bad_page!r} to fail"


def test_m15_procurement_m4_shared_sku_key_fractional_qty_and_none_safe_first_num() -> None:
    assert procurement._first_num({"a": None, "b": 42.5}, "a", "b") == 42.5
    assert schemes._first_num({"a": None, "b": 15.0}, "a", "b") == 15.0
    assert proximity._first_num({"a": None, "b": 99.0}, "a", "b") == 99.0

    # Shared SKU key works when item_description is blank and category is set + fractional quantity=0.5 preserved!
    rows = [
        {"buyer_name": "Dept A", "tender_id": f"T{i}", "category": "Medical Oxygen Cylinder", "unit": "unit", "unit_price_inr": 10_000.0, "quantity": 1.0}
        for i in range(1, 6)
    ] + [
        {"buyer_name": "Dept B", "tender_id": "T-OUTLIER", "category": "Medical Oxygen Cylinder", "unit": "unit", "unit_price_inr": 100_000.0, "quantity": 0.5}
    ]
    res = run_engine("M4", rows)
    assert len(res.leads) == 1
    assert res.leads[0].anomaly_metrics["quantity"] == pytest.approx(0.5)
    # Excess exposure = (100_000 - 10_000) * 0.5 = 45_000 (NOT clamped to qty=1.0 -> 90_000!)
    assert res.leads[0].monetary_exposure_inr == pytest.approx(45_000.0)


def test_m15_p6_p8_p9_p10_deterministic_without_as_of_date() -> None:
    p6_res = run_engine(
        "P6",
        [{"assuNo": "SQ-18/07/544", "status": "PENDING", "date": "2026-04-02", "ministry": "Health", "subject": "Test"}],
        context={
            "parliaments_to_do_list": {
                "assurance_key": "ls-18-07-sq-544",
                "assurance_ref": "SQ-18/07/544",
                "house": "Lok Sabha",
                "house_code": "LS",
                "ministry": "Health",
                "recorded_status": "pending",
            }
        },
    )
    assert p6_res.unevaluable_count == 1
    assert p6_res.as_of_date is None

    assert run_engine("P8", [], context={"sovereign_lies": {}}).as_of_date is None
    assert run_engine("P9", [], context={"auditing_government_exams": {}}).as_of_date is None
    assert run_engine("P10", [], context={"innocent_but_locked_up": {}}).as_of_date is None


def test_m15_only_one_bid_audit_mode_and_zero_qualified_bids() -> None:
    def _ctx(mode: str, mv: str) -> dict[str, Any]:
        return {
            "only_one_bid": {
                "case_key": "p7-bo-2024-00001",
                "audit_mode": mode,
                "source_format": "ocp_jsonl_gz",
                "authority": "Assam PWRD",
                "authority_key": "assam-pwrd",
                "jurisdiction": "State:Assam",
                "jurisdiction_level": "state",
                "fiscal_year": "FY2024-25",
                "record_selector": {"match_field": "tender_id", "match_value": mv},
            }
        }

    sb_rows = [{"tender_id": "T-1", "buyer_name": "Assam PWRD", "winner_name": "Solo Vendor", "bid_count": 1, "award_value_inr": 20_000_000.0}]
    assert run_engine("P7", sb_rows, context=_ctx("repeat_winner", "T-1")).leads == []

    rw_rows = [
        {"tender_id": f"T-RW-{i}", "buyer_name": "Assam PWRD", "winner_name": "Repeat Co", "bid_count": 4, "award_value_inr": 15_000_000.0, "award_date": f"202{i}-05-01"}
        for i in range(1, 5)
    ]
    assert run_engine("P7", rw_rows, context=_ctx("single_bidder", "T-RW-4")).leads == []

    zero_q_rows = [
        {"tender_id": "T-ZEROQ", "buyer_name": "Assam PWRD", "winner_name": "Zero Qualified Winner", "bid_count": 1, "qualified_bid_count": 0, "award_value_inr": 15_000_000.0}
    ]
    assert run_engine("P7", zero_q_rows, context=_ctx("single_bidder", "T-ZEROQ")).leads == []


def test_m15_p8_and_p10_word_boundary_token_matching() -> None:
    assert p8._match_token_in_norm("tax", "syntax error in paragraph") is None
    assert p8._match_token_in_norm("tax", "capital gains tax exemption") is not None
    assert p10._match_token_in_norm("bail", "records were available on portal") is None
    assert p10._match_token_in_norm("bail", "granted regular bail by high court") is not None


def test_m15_or1_overlap_validation_safe_ints_and_cofunding_flag() -> None:
    ctx_overlap = {
        "one_road_two_bills": {
            "report": {"cag_id": "1", "report_no": "Report 1 of 2025", "year": "2025", "title": "Test"},
            "windows": [
                {"key": "w1", "page": 1, "block_index": 0, "line_start": 0, "line_end": 10},
                {"key": "w2", "page": 1, "block_index": 1, "line_start": 5, "line_end": 15},
            ],
        }
    }
    errs = or1.validate_context(ctx_overlap, "tasks[0]")
    assert any("overlap" in e.lower() for e in errs), errs

    bad_eval = or1._evaluate_window(
        {1: "line 0\nline 1\n"},
        {"key": "bad", "page": "abc", "line_start": 0, "line_end": 1},
        min_amount_inr=0,
    )
    assert bad_eval["status"] == "unevaluable"

    text = (
        "4.1 Duplicate billing despite cost sharing\n"
        "Although the road project used a 60:40 cost sharing pattern, Rs. 5.00 crores was claimed twice "
        "resulting in double payment for the same work."
    )
    ev = or1._evaluate_window(
        {1: text},
        {"key": "w1", "page": 1, "block_index": 0, "line_start": 0, "line_end": 3},
        min_amount_inr=0,
    )
    assert ev["status"] == "lead"
    assert ev["legitimate_cofunding_excluded"] is False
    assert ev["cofunding_language_present"] is True


# =============================================================================
# M16: connectors/loader.py parsing, timezone, gzip, WB dedup, cache accounting
# =============================================================================


def test_m16_loader_iso_days_csv_wb_dedup_gzip_and_cache_accounting(tmp_path: Path) -> None:
    assert loader._parse_iso_days("2024-05-01T00:00:00Z", "2024-05-01T05:30:00+05:30") == 0
    assert loader._parse_iso_days("2024-05-10", "2024-05-01") is None

    csv_bytes = b'# comment header\ncol1,col2\n"line1\n#notacomment\nline3",123\n'
    recs, _preview = loader._parse_csv_bytes(csv_bytes, "test.csv")
    assert len(recs) == 1
    assert "#notacomment" in recs[0]["col1"]

    wb_notices = [
        {
            "id": "OP001",
            "bid_reference_no": "REF-1",
            "procurement_method_code": "RFB",
            "agency_name": "Assam Water Dept",
            "noticedate": "2024-01-10",
            "notice_text": (
                "<p>Ref: REF-1</p>"
                "<p><strong>Awarded Bidder(s):</strong></p>"
                "<p>Name: ACME INFRA PVT LTD (111111)<br/>Signed Contract price: INR 10,000,000.00</p>"
                "<p><strong>Evaluated Bidder(s):</strong></p>"
                "<p>Name: ACME INFRA PVT LTD (111111)<br/>Evaluated bid price: INR 10,000,000.00</p>"
            ),
        }
    ]
    wb_recs = loader._parse_worldbank_procnotices(wb_notices, "wb.json")
    assert len(wb_recs) == 1
    assert wb_recs[0]["bid_count"] == 1
    assert wb_recs[0]["qualified_bid_count"] == 1

    html_gz = tmp_path / "table.html.gz"
    html_gz.write_bytes(
        gzip.compress(
            b"<html><body><table>"
            b"<tr><th>Department</th><th>Scheme</th><th>Amount</th></tr>"
            b"<tr><td>Health</td><td>Primary Care</td><td>100.50</td></tr>"
            b"</table></body></html>"
        )
    )
    ds_html_gz = loader.load_dataset(str(html_gz), allow_local_files=True)
    assert ds_html_gz.format == "html_table"
    assert len(ds_html_gz.records) == 1

    nested_gz = tmp_path / "bad.csv.gz.gz"
    nested_gz.write_bytes(gzip.compress(gzip.compress(b"a,b\n1,2\n")))
    with pytest.raises(ValueError, match="Nested gzip"):
        loader.load_dataset(str(nested_gz), allow_local_files=True)

    cache_url = "https://example.gov.in/test.csv"
    cache_key = (cache_url, SHA_A)
    payload_bytes = b"x" * 4096
    with loader._PINNED_MEM_CACHE_LOCK:
        before_bytes = loader._PINNED_MEM_CACHE_BYTES
        loader._PINNED_MEM_CACHE[cache_key] = (payload_bytes, "text/csv", "2026-12-01T00:00:00Z")
        loader._PINNED_MEM_CACHE_BYTES += len(payload_bytes)
    assert loader._read_pinned_mem_cache(cache_url, SHA_A, max_download_bytes=1024) is None
    with loader._PINNED_MEM_CACHE_LOCK:
        assert cache_key not in loader._PINNED_MEM_CACHE
        assert loader._PINNED_MEM_CACHE_BYTES == before_bytes


# =============================================================================
# L5: gov_pages, schemes, fiscal minor bugs
# =============================================================================


def test_l5_gov_pages_wim_disclosure_and_shared_contact_rti_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    host = "dept.gov.in"
    home = f"https://{host}/"
    html_hdr = {"content-type": "text/html; charset=utf-8"}

    # 1. Separate RTI failure marks BOTH pio_faa_disclosure AND wim_disclosure unassessable
    async def req_rti_fail(self: Any, url: str, limit: int):
        self.last_request[httpx.URL(url).host] = 0
        if url.endswith("robots.txt"):
            return (200, {}, "User-agent: *\nDisallow: /rti")
        if url == home:
            return (200, html_hdr, "<main>Public portal for citizens and services.</main><a href='/rti'>RTI</a>")
        raise AssertionError(url)

    monkeypatch.setattr(gov_pages.Reader, "request", req_rti_fail)
    r1 = gov_pages.observe_site({"domain": host})
    assert r1["reason"] == "rti_unavailable"
    assert r1["checks"]["pio_faa_disclosure"] == "unassessable"
    assert r1["checks"]["wim_disclosure"] == "unassessable"

    # 2. Shared Contact + RTI URL failure marks rti_failed too -> pio_faa_disclosure unassessable
    async def req_shared_fail(self: Any, url: str, limit: int):
        self.last_request[httpx.URL(url).host] = 0
        if url.endswith("robots.txt"):
            return (200, {}, "User-agent: *\nDisallow: /contact-rti")
        if url == home:
            return (
                200,
                html_hdr,
                "<main>Public portal for citizens and services.</main>"
                "<a href='/contact-rti'>Contact Us</a><a href='/contact-rti'>Right to Information</a>",
            )
        raise AssertionError(url)

    monkeypatch.setattr(gov_pages.Reader, "request", req_shared_fail)
    r2 = gov_pages.observe_site({"domain": host})
    assert r2["reason"] == "contact_unavailable"
    assert r2["checks"]["wim_disclosure"] == "unassessable"
    assert r2["checks"]["pio_faa_disclosure"] == "unassessable"


def test_l5_schemes_mgnrega_r92_title_and_safe_int() -> None:
    res = run_engine(
        "M7",
        [
            {
                "scheme_type": "MGNREGA",
                "state": "Bihar",
                "district": "Gaya",
                "fiscal_year": "FY2024-25",
                "wage_spend_inr": 70_000_000.0,
                "material_spend_inr": 30_000_000.0,
                "social_audit_flagged_inr": 5_000_000.0,
                "social_audit_recovered_inr": 500_000.0,
                "source_row_index": "not-an-int",
            }
        ],
    )
    assert len(res.leads) == 1
    assert "60:40" not in res.leads[0].title
    assert "Social Audit" in res.leads[0].title


def test_l5_fiscal_obds_unit_scale_and_iso_date_cover_fy() -> None:
    assert fiscal._obds_unit_scale("Statement (Rs. in Lacs)") == (1e5, "lakh")
    assert fiscal._obds_unit_scale("Budget Summary (Rs. in Cr)") == (1e7, "crore")
    assert fiscal._obds_unit_scale("Exact Amount (in Rs.)") == (1.0, "inr")

    _, _, fy_iso = fiscal._detect_report_metadata("Report published on 2024-03-31 by Ministry of Power", "report.pdf")
    assert fy_iso != "FY 2024-03"
    _, _, fy_valid = fiscal._detect_report_metadata("Annual Budget Report for 2024-25 Ministry of Power", "report.pdf")
    assert fy_valid == "FY 2024-25"
