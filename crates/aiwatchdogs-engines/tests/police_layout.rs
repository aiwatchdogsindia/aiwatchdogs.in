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

#[test]
fn bilingual_totals_do_not_borrow_from_surrounding_lines() {
    for (id, page, line, amounts) in [
        ("police-assam-2055-2026-27", 6, "2055 Police 542333.86 657884.51 664273.52 678510.95", [542333.86,657884.51,664273.52,678510.95]),
        ("police-assam-4055-2026-27",4,"4055 Capital Outlay on Police 52736.75 59117.59 59317.59 35461.17",[52736.75,59117.59,59317.59,35461.17]),
        ("police-telangana-4055-2026-27",21," బ 4055 Capital Outlay on Police 310,98.58 450,44.94 436,74.18 452,77.32",[31098.58,45044.94,43674.18,45277.32]),
        ("police-puducherry-2055-2026-27",14,"351,12,33 335,83,54 374,68,94 மொத்தம் - Total - Major Head 392,24,58\nபெருந்தலைப்பு '2055' '2055'",[3511233.,3358354.,3746894.,3922458.]),
        ("police-puducherry-4055-2026-27",29,"9,27,82 25,29,65 26,41,48 மொத்தம் - பெருந்தலைப்பு Total - Major Head '4055' 31,02,00",[92782.,252965.,264148.,310200.]),
    ] {
        let out=read_head(id,&[(page,&format!("\n 10 11 12 Total - Minor Head 13\n{line}\n99999"))]);
        assert_eq!(out.unevaluable_count,0,"{id}");
        let values=&out.engine_meta["readings"][0]["values"];
        assert_eq!(["actual","be","re","be_next"].map(|k|values[k].as_f64().unwrap()),amounts,"{id}");
    }
}

#[test]
fn tamil_nadu_uses_the_revised_budget_column_and_does_not_compare_an_absent_budget() {
    for (id, row, actual, re, be_next) in [
        (
            "police-tamil-nadu-2055-2026-27",
            "2055 ககவல POLICE 10,763,07,20 11,490,23,20 12,435,99,57 12,814,33,04",
            107630720.,
            114902320.,
            128143304.,
        ),
        (
            "police-tamil-nadu-4055-2026-27",
            "4055 ககவல தகற கறதத CAPITAL OUTLAY ON POLICE 137,72,02 408,18,63 353,54,08 508,89,39",
            1377202.,
            4081863.,
            5088939.,
        ),
    ] {
        let out = read_head(id, &[(2, &format!("Grant 22\n{row}"))]);
        assert_eq!(out.unevaluable_count, 0, "{id}");
        let values = &out.engine_meta["readings"][0]["values"];
        assert_eq!(values, &json!({"actual":actual,"re":re,"be_next":be_next}));
        assert_eq!(out.cleared_count + out.leads.len(), 1);
    }
}

#[test]
fn kerala_demand_xii_keeps_police_separate_from_vigilance() {
    let police = "50846020 1659 50847679 58576501 1734 58578235 XII";
    let vigilance = "1213110 79068 1292178 1606586 94838 1701424 XII";
    let id = "police-kerala-2055-2026-27";
    let left = "2055 യ ൊലീസ് 45096501171 983315 45097484486 50445051 1651 50446702";
    for right in [
        format!("{police}\n{vigilance}"),
        format!("{vigilance}\n{police}"),
    ] {
        let out = read_head(id, &[(28, left), (29, &right)]);
        assert_eq!(out.unevaluable_count, 0);
        assert_eq!(
            out.engine_meta["readings"][0]["values"],
            json!({"be":50446702., "re":50847679., "be_next":58578235.})
        );
        assert_eq!(out.leads[0].citations[1].extra["printed_line"], police);
        assert_eq!(out.leads[0].citations[1].page, Some(29));
    }
    let invalid = read_head(id, &[(28, left), (29, vigilance)]);
    assert_eq!(invalid.unevaluable_count, 1);
    assert!(invalid.leads.is_empty());
}

#[test]
fn kerala_capital_head_reads_estimate_totals_from_both_pages() {
    let out = read_head(
        "police-kerala-4055-2026-27",
        &[
            (
                42,
                "4055 പെലവ് 377345436 860979 378206415 534899 534899\nCapital Outlay on Police",
            ),
            (43, "1025107 1025107 546000 546000 XII"),
        ],
    );
    assert_eq!(out.unevaluable_count, 0);
    assert_eq!(
        out.engine_meta["readings"][0]["values"],
        json!({"be":534899., "re":1025107., "be_next":546000.})
    );
    assert_eq!(out.leads.len(), 2);
    assert_eq!(out.monetary_audited_inr, 1_025_107_000.);
}
