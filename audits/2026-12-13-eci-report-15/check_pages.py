"""Rebuild the ECI table excerpts in memory and compare every checked-in byte."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess

PROJECTS = Path(__file__).resolve().parents[2] / "projects"
SLUG = "constituency-size-before-delimitation"
REPORT = "c37c42c91fed839507580f076c7635995c630dede3b615277d4c5eeb2cd7fc46"
HEADER = "M F TG Total M F TG Total"


def extract_tables(raw):
    if hashlib.sha256(raw).hexdigest() != REPORT:
        raise ValueError("The PDF does not match the reviewed report")
    result = subprocess.run(
        ["pdftotext", "-layout", "-enc", "UTF-8", "-", "-"],
        input=raw, stdout=subprocess.PIPE, check=True, timeout=60,
    )
    pages = result.stdout.decode("utf-8").split("\f")
    if len(pages) != 281 or pages[-1].strip():
        raise ValueError("Expected exactly 280 pages")
    tables = {}
    region = None
    # The last page is explanatory prose. Stop before the national total
    # and retain line boundaries, including split labels and PC headings.
    for number, page in enumerate(pages[:279], 1):
        lines = [" ".join(line.split()) for line in page.splitlines() if line.strip()]
        body = lines[lines.index(HEADER) + 1:]
        for index, line in enumerate(body):
            if line.startswith(("ST4920 Page ", "Grand Total:")):
                break
            if line.startswith("State: "):
                region = line.removeprefix("State: ")
                if not body[index + 1].startswith(("PC:-", "ST4920 Page ")):
                    region += " " + body[index + 1]
                if region in tables:
                    raise ValueError(f"Repeated state heading on page {number}")
                tables[region] = {}
            if region is None:
                raise ValueError(f"No state heading on page {number}")
            tables[region].setdefault(str(number), []).append(line)
    return tables


def build(task, tables):
    payload = task["payload"]
    ctx = payload["context"]["reading"]
    if payload["expected_sha256"] != REPORT or ctx["page_count"] != 280:
        raise ValueError(f"Unexpected source for {task['id']}")
    lines = tables.pop(ctx["eci_state"])
    low, high = ctx["table_pages"]
    if any(not low <= int(page) <= high for page in lines):
        raise ValueError(f"Page range excludes part of {task['id']}")
    bundle = {
        "task_id": task["id"],
        "document_sha256": REPORT,
        "source_url": payload["retrieval_url"],
        "pages": {page: "\n".join(rows) for page, rows in lines.items()},
    }
    return (json.dumps(bundle, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path, help="Local copy of ECI GE 2024 statistical report 15")
    args = parser.parse_args()
    tables = extract_tables(args.report.read_bytes())
    project = json.loads((PROJECTS / f"{SLUG}.json").read_text(encoding="utf-8"))
    checked = 0
    for task in project["tasks"]:
        if task["methodology_code"] != "R1":
            continue
        ctx = task["payload"]["context"]["reading"]
        expected = build(task, tables)
        path = PROJECTS / SLUG / "reading_pages" / f"{task['id']}.json"
        if path.relative_to(PROJECTS).as_posix() != ctx["page_texts_path"]:
            raise ValueError(f"Unexpected bundle path for {task['id']}")
        if expected != path.read_bytes() or hashlib.sha256(expected).hexdigest() != ctx["page_texts_sha256"]:
            raise ValueError(f"Bundle or digest mismatch for {task['id']}")
        checked += 1
    if tables or checked != 36:
        raise ValueError("Expected one assignment for each of the 36 state headings")
    print(f"Verified {checked} table extracts against the pinned PDF")


if __name__ == "__main__":
    main()
