//! ECI statistical report 15 prints state and PC headings once per block.
//! Detail quotes should stay limited to a single printed row.

use super::{norm_quote_matches_text, norm_text, IndexedPageLines};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

const DATA_COLUMNS: usize = 13;

struct PrintedRow {
    state: String,
    pc: String,
    label: String,
    is_pc_total: bool,
    text: String,
}

#[derive(Default)]
pub(super) struct Report(BTreeMap<usize, Vec<PrintedRow>>);

// The label may contain numbers. Only the last 13 cells, ending in
// total electors and EVM votes, form the numeric part of a printed row.
fn row_label(line: &str) -> Option<&str> {
    let mut rest = line.trim();
    for _ in 0..DATA_COLUMNS {
        let (before, number) = rest.rsplit_once(char::is_whitespace).unwrap_or(("", rest));
        if number.is_empty() || !number.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        rest = before.trim_end();
    }
    Some(rest)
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
    pub(super) fn index(pages: &BTreeMap<usize, IndexedPageLines>) -> Self {
        let mut report = Self::default();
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
                let (label, text) = if let Some(label) = row_label(line) {
                    (label.to_owned(), norm_text(line))
                } else if lines.peek().is_some_and(|s| row_label(s) == Some("")) {
                    let Some(numbers) = lines.next() else { break };
                    let Some(tail) = lines.next_if(|s| continued_name(s)) else {
                        continue;
                    };
                    (
                        format!("{line} {tail}"),
                        norm_text(&format!("{line} {numbers} {tail}")),
                    )
                } else {
                    let mut heading = |start: &str| {
                        // A continuation directly above 13 bare numbers belongs
                        // to the next split detail row, not to the heading.
                        if lines
                            .clone()
                            .nth(1)
                            .is_some_and(|s| row_label(s) == Some(""))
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
                if state.is_empty() || pc.is_empty() {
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
                report.0.entry(page).or_default().push(PrintedRow {
                    state: state.clone(),
                    pc: row_pc,
                    label: name(&label),
                    is_pc_total: label.starts_with("PC:-"),
                    text,
                });
            }
        }
        report
    }

    pub(super) fn check_headings(
        &self,
        page: usize,
        quote: &str,
        row: &Map<String, Value>,
    ) -> bool {
        let Some(label) = row.get("label").and_then(Value::as_str).map(name) else {
            return false;
        };
        let mut candidates = self
            .0
            .get(&page)
            .into_iter()
            .flatten()
            .filter(|line| {
                (label == line.label || (label == line.pc && line.is_pc_total))
                    && norm_quote_matches_text(quote, &line.text)
            })
            .peekable();
        let state = row.get("state").and_then(Value::as_str).map(name);
        let pc = row
            .get("parliamentary_constituency")
            .and_then(Value::as_str)
            .map(name);
        candidates.peek().is_some()
            && candidates
                .all(|line| state.as_ref() == Some(&line.state) && pc.as_ref() == Some(&line.pc))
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
}
