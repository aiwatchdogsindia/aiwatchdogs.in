# Checking the constituency size assignments

The 36 reading assignments use the Election Commission of India’s [2024 statistical report 15](https://www.eci.gov.in/eci-backend/public/all_files/GE-2024-statistical-report/15-Assembly-SegmentWise-Information-Electors.pdf). Its SHA-256 is `c37c42c91fed839507580f076c7635995c630dede3b615277d4c5eeb2cd7fc46`. The commission describes the report as secondary data for research on page 280.

The [state and territory files](../../projects/constituency-size-before-delimitation/reading_pages) retain the published aggregate table data. Each file starts at its printed state heading. If a page contains several headings, only the corresponding block goes into each file. The extracts preserve page numbers, line breaks inside labels, zeros, constituency totals and state summaries. Repeated page headers, footers and the national summary are outside these blocks. Horizontal whitespace is collapsed.

There are 4,134 assembly segment rows and 542 parliamentary constituency (PC) totals. Page 279 explains the exclusion of Surat, where the election was unopposed. Gujarat therefore has 25 PC totals in this report. A reading covers the segments and PC totals in its assigned block. It omits the state summary. Keep the printed `PC:-` prefix in the quote for a total and set its `assembly_segment` to `null`.

## Reproduce the checks

From the repository root, use Python 3.9 or later, Poppler and a local copy of the pinned PDF. The extracts were built with `pdftotext` 26.11.0. Different Poppler versions can place split names on different lines.

```sh
python3 audits/2026-12-13-eci-report-15/check_pages.py /path/to/report-15.pdf
cargo test --locked -p aiwatchdogs-verifiers --lib pinned_report_covers_all_states
```

The first command checks the source digest before extraction, reconstructs each block in memory and compares it with the checked-in bytes and manifest digest. The Rust test runs without a PDF. It verifies the assignment identities, counts the rows and adds all 13 columns of each constituency’s segments to compare them with its printed total. Neither command claims or submits any assignment.
