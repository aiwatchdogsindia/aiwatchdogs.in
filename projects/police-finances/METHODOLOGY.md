# Methodology `P1` — Audit the Finances of India's Police Departments

## Objective
Audit **100 SHA-256-pinned police budget checks** across **26 unique official Union, State, and UT budget PDFs** covering **43 force/jurisdiction scopes** (17 State police forces and Puducherry, 5 Union Territory forces funded via the Ministry of Home Affairs, Delhi Police, Jammu and Kashmir Police, and Central Armed Police Forces / central agencies including CRPF, BSF, CISF, ITBP, SSB, Assam Rifles, NSG, SPG, IB, Central Police Organisations, and Union police infrastructure/modernisation/training heads), alongside **13 planned tasks** (11 States whose official budget portals are not yet machine-readable, Maharashtra's State-wide capital outlay on police under Major Head 4055, and treasury-level figures for Bengaluru City Police).

## Deterministic Engine (`P1`)
- **Implementation:** `crates/aiwatchdogs-engines/src/police.rs` (ruleset `P1-2026.12-v4`)
- **Statutory Anchors:** Constitution Articles 202–203 (Annual Financial Statement and Demands for Grants); General Financial Rules (GFR) 2017 Rule 62; List of Major and Minor Heads — Major Head **2055 (Police)** and **4055 (Capital Outlay on Police)**.
- **Source documents.** The 100 tasks use 26 distinct primary budget PDFs with a retrieval URL and SHA-256 digest. Three of those editions also supply prior-year budget references. A task that uses such a reference takes the value from its saved metadata and cites the earlier page. The result marks the value as a static reference and excludes it from the amount read directly from the primary PDF.
- **Line & Column Verification:** `payload.context.budget_lines` specifies the exact PDF page, printed head pattern, column value positions (verified against visual page layout using `pdftotext -layout` with pure-Rust `lopdf` fallback), unit (`crore`, `lakh`, or `thousand`), and fiscal year.
- **Page layout.** The pattern must identify a single row on the specified page. The engine also tries a copy of each line with column padding reduced to single spaces. It reads and cites the original row. For tables that different PDF readers can return in reverse order, `year_header` requires the specified sequence of years at the end of an earlier line on that page. A missing or reversed header leaves the head unevaluable.
- **Deterministic Comparisons:**
  1. Revised Estimate (RE) vs. Budget Estimate (BE) of the same year (`> 10%` divergence).
  2. Next-year BE vs. current RE (`> 15%` divergence).
  3. BE vs. previous-year Actuals (`> 15%` divergence).
  4. Actuals vs. BE of the accounts year (`> 10%` divergence, where cited from the prior edition).
  5. Next-year BE vs. current BE when a task uses two budgets (`> 15%` divergence).
  6. Exact RE == BE carry-forward check when enabled, reported separately at low severity.
- **Rule boundaries.** For a percentage comparison, divide the absolute difference by the second figure and multiply by 100. A difference exactly at the threshold clears. A comparison needs two distinct figure names and a positive denominator. An omitted or empty comparison list uses same-year RE vs. BE at 10%. Invalid thresholds or repeated pairs leave the task unevaluable.
- **Outcomes & Safeguards:** Divergences above the threshold emit neutral leads citing the exact PDF page and printed line; figures within bounds record `cleared`; unreadable or missing lines record `unevaluable` (never guessed). Every lead passes BNS Section 356 neutrality (`lint_neutrality`) and DPDP Act 2023 PII scrubbing (`scrub_pii`) and lists concrete lawful benign explanations (pay revisions, dearness allowance, mid-year post sanctions, capital re-phasing, supplementary grants, and vacant-post savings).

## Files
- `../police-finances.json`: `100` active `P1` tasks + `13` planned tasks.
- `documents.csv`: all `26` unique SHA-256-pinned official budget PDFs (served at `/api/missions/police-finances/documents.csv`).
- `coverage.json`: structured task, document, jurisdiction, and fiscal-year counts (served at `/api/missions/police-finances/coverage.json`).
