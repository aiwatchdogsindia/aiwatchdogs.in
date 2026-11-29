"""Aadhaar numbers that used to slip past scrub_pii (invariants P2/P3) and the rows that must stay intact."""

from __future__ import annotations

import pytest

from aiwatchdogs.core.safety import contains_pii, scrub_pii, verhoeff_generate_check_digit

AADHAAR = "23456789012" + verhoeff_generate_check_digit("23456789012")
SPACED = f"{AADHAAR[:4]} {AADHAAR[4:8]} {AADHAAR[8:]}"
DEVANAGARI = "".join("०१२३४५६७८९"[int(c)] for c in AADHAAR)


@pytest.mark.parametrize(
    "text",
    [
        f"Ram Kumar {SPACED} 45 5000 12",  # name, identifier, then a few numbers on the same line
        f"{AADHAAR[:4]}  {AADHAAR[4:8]}  {AADHAAR[8:]}",  # double spaces
        f"{AADHAAR[:4]}\t{AADHAAR[4:8]}\t{AADHAAR[8:]}",  # tabs
        f"{AADHAAR[:4]} {AADHAAR[4:8]} {AADHAAR[8:]}",  # no-break spaces
        f"{AADHAAR[:4]} - {AADHAAR[4:8]} - {AADHAAR[8:]}",  # dash with spaces around it
        DEVANAGARI,  # Devanagari digits
        f"{DEVANAGARI[:4]} {DEVANAGARI[4:8]} {DEVANAGARI[8:]}",
        f"{AADHAAR[:4]}­{AADHAAR[4:8]}­{AADHAAR[8:]}",  # soft hyphens
        f"{AADHAAR[:6]}​{AADHAAR[6:]}",  # zero-width space inside the number
        f"Name Aadhaar Age Amount\nRam {SPACED} 41 5000 12 7",  # cue in a header line, not the row
    ],
)
def test_aadhaar_formats_that_used_to_leak_are_redacted(text: str) -> None:
    cleaned, tags = scrub_pii(text)
    assert "[REDACTED_AADHAAR]" in cleaned
    assert "aadhaar" in tags
    assert contains_pii(text)[0]


def test_only_the_number_is_replaced_and_surrounding_text_is_kept() -> None:
    text = f"लाभार्थी: राम — {DEVANAGARI[:4]}­{DEVANAGARI[4:8]} {DEVANAGARI[8:]} (वार्ड 7)"
    cleaned, _ = scrub_pii(text)
    assert cleaned == "लाभार्थी: राम — [REDACTED_AADHAAR] (वार्ड 7)"


def test_scrubbing_twice_equals_scrubbing_once() -> None:
    once = scrub_pii(f"9876543210 {SPACED} 1")[0]
    assert once == "[REDACTED_PHONE] [REDACTED_AADHAAR] 1"
    assert scrub_pii(once)[0] == once


@pytest.mark.parametrize(
    "row",
    [
        "Lakshadweep 12325 1309 5254 2805 8059 1804 1153",  # UDISE+ statistics row (P5)
        "Chandigarh 142341 12976 41860 39390 81250 24445 23670",
    ],
)
def test_statistics_rows_are_still_left_alone(row: str) -> None:
    assert scrub_pii(row) == (row, [])
