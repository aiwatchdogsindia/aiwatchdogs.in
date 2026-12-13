//! Short transcriptions from the pinned P1 pages, using the task's actual
//! patterns and column positions. No download or PDF reader is required.

use aiwatchdogs_engines::{police::run_p1, EngineOutput};
use serde_json::{json, Value};
use std::sync::LazyLock;

static PROJECT: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../projects/police-finances.json")).unwrap()
});

fn read_head(id: &str, pages: &[(u32, &str)]) -> EngineOutput {
    let task = PROJECT["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == id)
        .unwrap();
    let payload = &task["payload"];
    let mut ctx = payload["context"].as_object().unwrap().clone();
    for key in ["retrieval_url", "expected_sha256", "jurisdiction"] {
        ctx.insert(key.into(), payload[key].clone());
    }
    let records: Vec<_> = pages
        .iter()
        .map(|(page, text)| {
            json!({"page":page,"raw_text":text})
                .as_object()
                .unwrap()
                .clone()
        })
        .collect();
    run_p1(&records, &ctx).unwrap()
}

#[test]
fn printed_years_must_run_from_actuals_to_the_next_budget() {
    let goa = "and Detailed Heads 2024 - 2025    2025 - 2026   2025 - 2026    2026 - 2027";
    let uk = "2023-24   2024-25       2024-25    2025-26";
    for (id, page, heading, row, expected) in [
        (
            "police-goa-2055-2026-27",
            2,
            goa,
            "2055 Police 78465.82 99985.96 99985.97 98423.45",
            [78465.82, 99985.96, 99985.97, 98423.45],
        ),
        (
            "police-goa-4055-2026-27",
            12,
            goa,
            "4055    Capital Outlay on Police   258.20 4250.04 5250.04 5595.05",
            [258.20, 4250.04, 5250.04, 5595.05],
        ),
        (
            "police-uttarakhand-2055-2025-26",
            67,
            uk,
            " खपग   2055    22649327     26003486    25303064 27814882",
            [22649327., 26003486., 25303064., 27814882.],
        ),
        (
            "police-uttarakhand-4055-2025-26",
            89,
            uk,
            " खपग   4055     581500 671100 851101 750001",
            [581500., 671100., 851101., 750001.],
        ),
    ] {
        let result = read_head(id, &[(page, &format!("{heading}\n{row}"))]);
        assert_eq!(result.unevaluable_count, 0, "{id}");
        let values = &result.engine_meta["readings"][0]["values"];
        assert_eq!(
            ["actual", "be", "re", "be_next"].map(|k| values[k].as_f64().unwrap()),
            expected,
            "{id}"
        );
        let reversed = heading
            .split_whitespace()
            .rev()
            .collect::<Vec<_>>()
            .join(" ");
        for text in [format!("{reversed}\n{row}"), format!("{row}\n{heading}")] {
            let invalid = read_head(id, &[(page, &text)]);
            assert_eq!(invalid.unevaluable_count, 1, "{id}");
            assert!(invalid.leads.is_empty());
        }
    }
}
