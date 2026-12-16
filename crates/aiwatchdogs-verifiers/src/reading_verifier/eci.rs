//! ECI statistical report 15 prints state and PC headings once per block.
//! Detail quotes should stay limited to a single printed row.

use super::{norm_quote_matches_text, norm_text, to_float, IndexedPageLines};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

// Left to right in the printed header. A figure may occur in several cells.
const COLUMNS: [&str; 13] = [
    "general_electors_men",
    "general_electors_women",
    "general_electors_third_gender",
    "general_electors_total",
    "nri_electors_men",
    "nri_electors_women",
    "nri_electors_third_gender",
    "nri_electors_total",
    "service_electors_men",
    "service_electors_women",
    "service_electors_total",
    "total_electors",
    "evm_votes_polled",
];

type Counts = [u32; COLUMNS.len()];

struct PrintedRow {
    state: String,
    pc: String,
    label: String,
    is_pc_total: bool,
    text: String,
    counts: Counts,
    quoted: bool,
}

#[derive(Default)]
pub(super) struct Report {
    pages: BTreeMap<usize, Vec<PrintedRow>>,
    scoped: bool,
}

// The label may contain numbers. Only the last 13 cells, ending in
// total electors and EVM votes, form the numeric part of a printed row.
fn printed_cells(line: &str) -> Option<(&str, Counts)> {
    let mut rest = line.trim();
    let mut cells = Counts::default();
    for cell in cells.iter_mut().rev() {
        let (before, number) = rest.rsplit_once(char::is_whitespace).unwrap_or(("", rest));
        if number.is_empty() || !number.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *cell = number.parse().ok()?;
        rest = before.trim_end();
    }
    Some((rest, cells))
}

fn continued_name(line: &str) -> bool {
    !["State:", "PC:-", "ST4920"]
        .iter()
        .any(|prefix| line.starts_with(prefix))
        && line.chars().any(char::is_alphabetic)
        && !line.chars().any(|c| c.is_ascii_digit())
}

fn name(value: &str) -> String {
    norm_text(value).replace("- ", "-")
}

impl Report {
    pub(super) fn index(
        pages: &BTreeMap<usize, IndexedPageLines>,
        assigned_state: Option<&str>,
    ) -> Self {
        let assigned_state = assigned_state.map(name);
        let mut report = Self {
            scoped: assigned_state.is_some(),
            ..Self::default()
        };
        let (mut state, mut pc) = (String::new(), String::new());
        let mut previous = None;
        for (&page, index) in pages {
            if previous != page.checked_sub(1) || index.lines.is_empty() {
                state.clear();
                pc.clear();
            }
            previous = Some(page);
            let mut lines = index.lines.iter().map(|(raw, _)| raw.trim()).peekable();
            while let Some(line) = lines.next() {
                // With a long name, Poppler emits a half-name above a bare
                // numeric line and its continuation below it.
                let (label, text, counts) = if let Some((label, counts)) = printed_cells(line) {
                    (label.to_owned(), norm_text(line), counts)
                } else if let Some(("", counts)) = lines.peek().and_then(|s| printed_cells(s)) {
                    let Some(numbers) = lines.next() else { break };
                    let Some(tail) = lines.next_if(|s| continued_name(s)) else {
                        continue;
                    };
                    (
                        format!("{line} {tail}"),
                        norm_text(&format!("{line} {numbers} {tail}")),
                        counts,
                    )
                } else {
                    let mut heading = |start: &str| {
                        // A continuation directly above 13 bare numbers belongs
                        // to the next split detail row, not to the heading.
                        if lines
                            .clone()
                            .nth(1)
                            .is_some_and(|s| matches!(printed_cells(s), Some(("", _))))
                        {
                            return name(start);
                        }
                        match lines.next_if(|s| continued_name(s)) {
                            Some(tail) => name(&format!("{start} {tail}")),
                            None => name(start),
                        }
                    };
                    if let Some(s) = line.strip_prefix("State:") {
                        pc.clear();
                        state = heading(s);
                    } else if let Some(s) = line.strip_prefix("PC:-") {
                        pc = heading(s);
                    }
                    continue;
                };
                if state.is_empty()
                    || pc.is_empty()
                    || assigned_state.as_ref().is_some_and(|s| s != &state)
                {
                    continue;
                }
                let row_pc = if let Some(total) = label.strip_prefix("PC:-") {
                    let active = std::mem::take(&mut pc);
                    if name(total) != active {
                        continue;
                    }
                    active
                } else {
                    pc.clone()
                };
                report.pages.entry(page).or_default().push(PrintedRow {
                    state: state.clone(),
                    pc: row_pc,
                    label: name(&label),
                    is_pc_total: label.starts_with("PC:-"),
                    text,
                    counts,
                    quoted: false,
                });
            }
        }
        report
    }

    pub(super) fn check_complete(&self) -> Result<(), String> {
        if self.scoped {
            if self.pages.is_empty() {
                return Err("No printed election rows were found for the assigned state.".into());
            }
            for (page, rows) in &self.pages {
                let missing = rows.iter().filter(|line| !line.quoted).count();
                if missing > 0 {
                    return Err(format!("Missing {missing} printed election row(s) for the assigned state on page {page}."));
                }
            }
        }
        Ok(())
    }

    pub(super) fn check_row(
        &mut self,
        page: usize,
        quote: &str,
        row: &Map<String, Value>,
    ) -> Result<(), &'static str> {
        let label = row
            .get("label")
            .and_then(Value::as_str)
            .map(name)
            .ok_or("label")?;
        let state = row.get("state").and_then(Value::as_str).map(name);
        let pc = row
            .get("parliamentary_constituency")
            .and_then(Value::as_str)
            .map(name);
        let mut found = false;
        for line in self.pages.get_mut(&page).into_iter().flatten() {
            // Some territories print identical numbers and names on the
            // segment and PC lines. Keep the PC marker in the total quote.
            if line.is_pc_total != quote.starts_with("pc -")
                || !(label == line.label || (line.is_pc_total && label == line.pc))
                || !norm_quote_matches_text(quote, &line.text)
            {
                continue;
            }
            if found || line.quoted {
                return Err("unique row reference");
            }
            if state.as_ref() != Some(&line.state) {
                return Err("state");
            }
            if pc.as_ref() != Some(&line.pc) {
                return Err("parliamentary_constituency");
            }
            if let Some(segment) = row.get("assembly_segment") {
                let matches = if line.is_pc_total {
                    segment.is_null() || segment.as_str().is_some_and(|s| s.trim().is_empty())
                } else {
                    segment.as_str().is_some_and(|s| name(s) == line.label)
                };
                if !matches {
                    return Err("assembly_segment");
                }
            } else if self.scoped && !line.is_pc_total {
                return Err("assembly_segment");
            }
            for (field, printed) in COLUMNS.iter().zip(line.counts) {
                if let Some(value) = row.get(*field) {
                    // The general reader also understands currency and nil
                    // markers. These columns contain printed integer counts.
                    let count_text = value
                        .as_str()
                        .is_none_or(|s| s.trim().bytes().all(|b| b.is_ascii_digit() || b == b','));
                    if !count_text || to_float(value) != Some(f64::from(printed)) {
                        return Err(field);
                    }
                }
            }
            line.quoted = true;
            found = true;
        }
        if found {
            Ok(())
        } else {
            Err("label or PC marker")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::verify_document_extraction;
    use serde_json::{json, Value};
    use std::collections::BTreeMap;

    const SEGMENT: &str = "East 100 110 0 210 1 0 0 1 2 0 2 213 150";
    const PC: &str = "PC:- New Delhi 100 110 0 210 1 0 0 1 2 0 2 213 150";

    fn check(document: &str, pages: &[(usize, &str)], row: &Value) -> bool {
        let ctx = json!({"document_type":document,
          "required_fields":["label","state","parliamentary_constituency","total_electors"],
          "numeric_fields":["total_electors"]});
        let sub = json!({"document_sha256":"a".repeat(64),"page":row["page"],"rows":[row]});
        let text = pages
            .iter()
            .map(|&(n, t)| (n, t.to_owned()))
            .collect::<BTreeMap<_, _>>();
        verify_document_extraction(&sub, &text, &ctx).accepted
    }

    const ECI: &str = "eci_assembly_segment_electors";

    #[test]
    fn pinned_report_covers_all_states_and_reconciles_every_pc_total() {
        use super::{IndexedPageLines, Report, COLUMNS};
        use aiwatchdogs_core::safety::compute_sha256;
        use std::collections::BTreeSet;
        use std::path::Path;

        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../projects");
        let project: Value = serde_json::from_slice(
            &std::fs::read(root.join("constituency-size-before-delimitation.json")).unwrap(),
        )
        .unwrap();
        let mut states = BTreeSet::new();
        let (mut segments, mut totals) = (0, 0);
        for task in project["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|t| t["methodology_code"] == "R1")
        {
            let payload = &task["payload"];
            let ctx = &payload["context"]["reading"];
            let state = ctx["eci_state"].as_str().unwrap();
            assert!(states.insert(state), "{state}");
            let path = format!(
                "constituency-size-before-delimitation/reading_pages/{}.json",
                task["id"].as_str().unwrap()
            );
            assert_eq!(ctx["page_texts_path"], path);
            let raw = std::fs::read(root.join(path)).unwrap();
            assert_eq!(
                compute_sha256(&raw),
                ctx["page_texts_sha256"].as_str().unwrap()
            );
            let bundle: Value = serde_json::from_slice(&raw).unwrap();
            assert_eq!(bundle["document_sha256"], payload["expected_sha256"]);
            assert_eq!(bundle["task_id"], task["id"]);
            assert_eq!(bundle["source_url"], payload["retrieval_url"]);
            let pages = bundle["pages"]
                .as_object()
                .unwrap()
                .iter()
                .map(|(n, t)| {
                    (
                        n.parse().unwrap(),
                        IndexedPageLines::from_raw(t.as_str().unwrap()),
                    )
                })
                .collect();
            let report = Report::index(&pages, None);
            let mut sum = [0u64; COLUMNS.len()];
            let mut active = None;
            let mut count = 0;
            for line in report.pages.values().flatten() {
                assert_eq!(line.state, super::name(state));
                assert_eq!(*active.get_or_insert(&line.pc), &line.pc);
                count += 1;
                if line.is_pc_total {
                    assert_ne!(sum[11], 0);
                    assert_eq!(line.counts.map(u64::from), sum, "{state} {}", line.pc);
                    sum.fill(0);
                    active = None;
                    totals += 1;
                } else {
                    for (cell, n) in sum.iter_mut().zip(line.counts) {
                        *cell += u64::from(n);
                    }
                    segments += 1;
                }
            }
            assert!(active.is_none(), "{state} missing a PC total");
            assert_eq!(ctx["min_rows"], count, "{state}");
        }
        assert_eq!((states.len(), segments, totals), (36, 4134, 542));
    }

    fn segment() -> Value {
        json!({"page":2,"label":"East","state":"NCT OF Delhi",
           "parliamentary_constituency":"New Delhi","total_electors":213,"verbatim_quote":SEGMENT})
    }

    #[test]
    fn ground_eci_headings_only_within_the_active_block() {
        let heading = "State: NCT OF Delhi\nPC:- New Delhi\nST4920 Page 1";
        let text = format!("{SEGMENT}\n{PC}\nState: Goa\nPC:- North Goa");
        let pages = [(1, heading), (2, text.as_str())];
        let row = segment();
        assert!(check(ECI, &pages, &row));
        assert!(!check("public_record", &pages, &row));
        let mut total = row.clone();
        total["label"] = json!("PC:- New Delhi");
        total["verbatim_quote"] = json!(PC);
        assert!(check(ECI, &pages, &total));
        total["label"] = json!("New Delhi");
        assert!(check(ECI, &pages, &total));
        for (field, name) in [
            ("state", "Goa"),
            ("state", "Delhi"),
            ("parliamentary_constituency", "Delhi"),
            ("parliamentary_constituency", "East"),
            ("label", "Goa"),
        ] {
            let mut wrong = row.clone();
            wrong[field] = json!(name);
            assert!(!check(ECI, &pages, &wrong), "{field} {name}");
        }
        // Do not carry headings across a missing page, a closing PC total or a state change.
        let mut later = row.clone();
        later["page"] = json!(3);
        assert!(!check(ECI, &[(1, heading), (3, SEGMENT)], &later));
        for lines in [
            format!("{PC}\n{SEGMENT}"),
            format!("State: Goa\n{SEGMENT}"),
            format!("{SEGMENT}\nPC:- North Goa\n{SEGMENT}"),
        ] {
            assert!(!check(ECI, &[(1, heading), (2, &lines)], &row));
        }
    }

    #[test]
    fn wrapped_eci_headings_and_total_retain_the_full_name() {
        let heading = "State: NCT OF\nDelhi\nPC:- New\nDelhi";
        let wrapped = "PC:- New\n100 110 0 210 1 0 0 1 2 0 2 213 150\nDelhi";
        let detail = format!("{SEGMENT}\n{wrapped}");
        let pages = [(1, heading), (2, detail.as_str())];
        let mut row = segment();
        assert!(check(ECI, &pages, &row));
        row["label"] = json!("PC:- New Delhi");
        row["verbatim_quote"] = json!(wrapped);
        assert!(check(ECI, &pages, &row));
        row["parliamentary_constituency"] = json!("New");
        assert!(!check(ECI, &pages, &row));
    }

    #[test]
    fn reject_eci_column_swaps_and_nulls_despite_figures_in_the_quote() {
        let heading = "State: NCT OF Delhi\nPC:- New Delhi";
        let pages = [(1, heading), (2, SEGMENT)];
        let mut good = segment();
        good["general_electors_men"] = json!(100);
        good["general_electors_women"] = json!(110);
        good["general_electors_third_gender"] = json!(0);
        good["general_electors_total"] = json!("210");
        good["nri_electors_total"] = json!(1);
        good["service_electors_total"] = json!(2);
        good["assembly_segment"] = json!("East");
        assert!(check(ECI, &pages, &good));
        for (field, bad) in [
            ("general_electors_men", json!(110)),
            ("general_electors_men", json!("₹100")),
            ("general_electors_third_gender", json!("nil")),
            ("general_electors_women", json!(100)),
            ("general_electors_third_gender", json!(1)),
            ("general_electors_total", json!(213)),
            ("nri_electors_total", json!(2)),
            ("service_electors_total", json!(1)),
            ("total_electors", json!(150)),
            ("total_electors", Value::Null),
            ("nri_electors_total", Value::Null),
            ("assembly_segment", json!("New Delhi")),
            ("assembly_segment", Value::Null),
        ] {
            let mut wrong = good.clone();
            wrong[field] = bad;
            assert!(!check(ECI, &pages, &wrong), "{field} {}", wrong[field]);
        }
        good["label"] = json!("PC:- New Delhi");
        good["verbatim_quote"] = json!(PC);
        let pages = [(1, heading), (2, PC)];
        assert!(!check(ECI, &pages, &good));
        good["assembly_segment"] = Value::Null;
        assert!(check(ECI, &pages, &good));
    }

    #[test]
    fn scoped_election_reads_need_every_segment_and_total_exactly_once() {
        let text=format!("State: NCT OF Delhi\nPC:- New Delhi\n{SEGMENT}\n{PC}\nState: Goa\nPC:- North Goa\nWest 80 90 0 170 1 0 0 1 2 0 2 173 77");
        let pages = BTreeMap::from([(2, text)]);
        let ctx = json!({"document_type":ECI,"eci_state":"NCT OF Delhi",
            "required_fields":["label","state","parliamentary_constituency","total_electors"],
            "numeric_fields":["total_electors"],"min_rows":2});
        let mut detail = segment();
        detail["assembly_segment"] = json!("East");
        let mut total = segment();
        total["label"] = json!("PC:- New Delhi");
        total["verbatim_quote"] = json!(PC);
        total["assembly_segment"] = Value::Null;
        let submit = |rows: Value| json!({"document_sha256":"a".repeat(64),"page":2,"rows":rows});
        let good = submit(json!([total, detail]));
        assert!(verify_document_extraction(&good, &pages, &ctx).accepted);
        let mut partial = submit(json!([detail]));
        partial["single_record_document"] = json!(true);
        partial["single_record_reason"] = json!("One printed detail row on this page.");
        assert!(!verify_document_extraction(&partial, &pages, &ctx).accepted);
        let mut again = detail.clone();
        again["verbatim_quote"] = json!(SEGMENT.trim_end_matches(" 150"));
        let extra = json!({"page":2,"assembly_segment":"West","state":"Goa","parliamentary_constituency":"North Goa","label":"West","total_electors":173,"verbatim_quote":"West 80 90 0 170 1 0 0 1 2 0 2 173 77"});
        for rows in [
            json!([detail, again]),
            json!([detail, total, again]),
            json!([detail, total, extra]),
            json!([detail, extra]),
        ] {
            assert!(!verify_document_extraction(&submit(rows), &pages, &ctx).accepted);
        }
        let no_rows = json!({"document_sha256":"a".repeat(64),"page":2,"pages_checked":1,
            "no_qualifying_records":true,"no_qualifying_reason":"This page contains only the regional summary.",
            "evidence_page":2,"evidence_quote":PC,"rows":[]});
        assert!(!verify_document_extraction(&no_rows, &pages, &ctx).accepted);
        assert!(!verify_document_extraction(&good, &BTreeMap::new(), &ctx).accepted);
    }

    #[test]
    fn canonical_hyphenated_eci_labels_match_wrapped_or_spaced_pdf_names() {
        let page_text = "\
State: Maharashtra
PC:- Yavatmal- Washim
Muhammadabad- Gohna
100 50 0 150 1 0 0 1 2 0 2 153 81
(SC)
PC:- Yavatmal- Washim 100 50 0 150 1 0 0 1 2 0 2 153 81";
        let pages = BTreeMap::from([(111, page_text.to_string())]);
        let ctx = json!({
            "document_type": ECI,
            "eci_state": "Maharashtra",
            "required_fields": ["label", "state", "parliamentary_constituency", "total_electors"],
            "numeric_fields": ["total_electors"],
            "min_rows": 2
        });
        let seg = json!({
            "page": 111,
            "state": "Maharashtra",
            "parliamentary_constituency": "Yavatmal-Washim",
            "assembly_segment": "Muhammadabad-Gohna (SC)",
            "label": "Muhammadabad-Gohna (SC)",
            "general_electors_male": 100,
            "general_electors_female": 50,
            "general_electors_third_gender": 0,
            "general_electors_total": 150,
            "nri_electors_male": 1,
            "nri_electors_female": 0,
            "nri_electors_third_gender": 0,
            "nri_electors_total": 1,
            "service_electors_male": 2,
            "service_electors_female": 0,
            "service_electors_total": 2,
            "total_electors": 153,
            "polling_stations": 81,
            "verbatim_quote": "Muhammadabad- Gohna\n100 50 0 150 1 0 0 1 2 0 2 153 81\n(SC)"
        });
        let pc_row = json!({
            "page": 111,
            "state": "Maharashtra",
            "parliamentary_constituency": "Yavatmal-Washim",
            "assembly_segment": null,
            "label": "PC:- Yavatmal-Washim",
            "general_electors_male": 100,
            "general_electors_female": 50,
            "general_electors_third_gender": 0,
            "general_electors_total": 150,
            "nri_electors_male": 1,
            "nri_electors_female": 0,
            "nri_electors_third_gender": 0,
            "nri_electors_total": 1,
            "service_electors_male": 2,
            "service_electors_female": 0,
            "service_electors_total": 2,
            "total_electors": 153,
            "polling_stations": 81,
            "verbatim_quote": "PC:- Yavatmal- Washim 100 50 0 150 1 0 0 1 2 0 2 153 81"
        });
        let sub = json!({
            "document_sha256": "a".repeat(64),
            "page": 111,
            "rows": [seg, pc_row]
        });
        let res = verify_document_extraction(&sub, &pages, &ctx);
        assert!(
            res.accepted,
            "expected acceptance, got errors: {:?}",
            res.errors
        );
    }
}
