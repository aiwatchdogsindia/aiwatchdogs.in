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

#[test]
fn territory_totals_use_the_four_figures_on_the_same_line() {
    for (id, page, printed, expected) in [
("police-andaman-nicobar-2055-2026-27",30,"47,46,878 50,39,700 50,64,800 ु Total - Police (Major Head) 53,78,400",[4746878.0, 5039700.0, 5064800.0, 5378400.0]),
("police-andaman-nicobar-4055-2026-27",200,"1,42,536 1,67,300 1,60,900 ु र Total - Capital Outlay on Police 2,06,800",[142536.0, 167300.0, 160900.0, 206800.0]),
("police-chandigarh-2055-2026-27",314,"80,86,829 87,29,300 92,29,300 ॊ पु Total - Police (Major Head) 89,29,800",[8086829.0, 8729300.0, 9229300.0, 8929800.0]),
("police-chandigarh-4055-2026-27",425,"2,80,415 8,32,600 4,79,600 ॊ पु प पू पर Total - Capital Outlay on Police 7,60,500",[280415.0, 832600.0, 479600.0, 760500.0]),
("police-dnh-dd-2055-2026-27",21,"11,85,666 11,56,500 11,66,900 ॊड़ पु ल Total - Police (Major Head) 11,97,700",[1185666.0, 1156500.0, 1166900.0, 1197700.0]),
("police-dnh-dd-4055-2026-27",97,"3,58,468 2,03,700 2,07,400 ॊड़ पु ल पर पू ी परर यय Total - Capital Outlay on Police 2,20,600",[358468.0, 203700.0, 207400.0, 220600.0]),
("police-ladakh-2055-2026-27",168,"24,34,265 25,32,800 25,65,300 ॊ पु Total - Police (Major Head) 25,91,300",[2434265.0, 2532800.0, 2565300.0, 2591300.0]),
("police-ladakh-4055-2026-27",278,"93,834 63,300 52,100 ॊ पु प पू ी पर Total - Capital Outlay on Police 29,000",[93834.0, 63300.0, 52100.0, 29000.0]),
("police-lakshadweep-2055-2026-27",339,"8,03,238 7,94,400 7,94,400 ॊ पु Total - Police (Major Head) 8,47,100",[803238.0, 794400.0, 794400.0, 847100.0]),
("police-lakshadweep-4055-2026-27",405,"40,491 57,200 45,400 ॊ पु प पू पर Total - Capital Outlay on Police 35,300",[40491.0, 57200.0, 45400.0, 35300.0]),
    ] {
        let text=format!("1 2 3 Total - State Police (Minor Head) 4\n{printed}\nGrant 9999999");
        let out=read_head(id,&[(page,&text)]);
        assert_eq!(out.unevaluable_count,0,"{id}");
        let values=&out.engine_meta["readings"][0]["values"];
        assert_eq!(["actual","be","re","be_next"].map(|k|values[k].as_f64().unwrap()),expected,"{id}");
        for lead in out.leads {
            assert_eq!(lead.citations[0].extra["printed_line"],printed);
        }
        let truncated=printed.rsplit_once(' ').unwrap().0;
        assert_eq!(read_head(id,&[(page,&format!("{truncated}\n9999999"))]).unevaluable_count,1,"{id}");
    }
}
