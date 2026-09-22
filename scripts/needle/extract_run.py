"""Bounded structured extraction with Needle 3 — the Phase 21 experiment.

NOT project association, and not integrated anywhere: the question is only
whether the local model can cheaply do preprocessing on Ambient Atlas
communication text (an explicit reference number, a verbatim date phrase, a
commitment flag, a verbatim status phrase, an action item).

Everything it is asked to produce is copied VERBATIM from the message, never
computed. Date arithmetic stays in Atlas (dates.ts), as it must.

Usage: python scripts/needle/extract_run.py
"""

import json
import os
import statistics
import time

os.environ["NEEDLE_TELEMETRY"] = "0"
os.environ["DO_NOT_TRACK"] = "1"

import needle  # noqa: E402

SCHEMA_NAME = "communication_facts"

SCHEMA = {
    "type": "object",
    "properties": {
        "rfiNo": {"type": "string", "description": "the RFI number exactly as written, e.g. RFI-031; empty if none"},
        "datePhrase": {"type": "string", "description": "the date or deadline exactly as written; empty if none"},
        "commitment": {
            "type": "string",
            "enum": ["none", "tentative", "firm"],
            "description": "does the message commit to something, and how firmly",
        },
        "statusPhrase": {"type": "string", "description": "the status wording exactly as written, e.g. svarad; empty if none"},
        "action": {"type": "string", "description": "the next action the message asks for, or empty"},
    },
}


def main() -> int:
    # extract() builds a tool from the schema, so a bare property map has no name
    # for the engine to call: it must be the flat {name, description, parameters}
    # shape, exactly like a tool.
    tool_schema = {
        "name": SCHEMA_NAME,
        "description": "Copy the asked-for facts out of the message verbatim.",
        "parameters": SCHEMA,
    }
    cases = json.load(open("scripts/needle/corpus/extraction.json", encoding="utf-8"))["cases"]
    rows = []
    latencies = []
    for case in cases:
        t0 = time.perf_counter()
        out = needle.extract(
            case["text"],
            tool_schema,
            system="date: 2026-09-22 Tue; locale: is-IS",
            strict=True,
        )
        ms = (time.perf_counter() - t0) * 1000
        latencies.append(ms)
        got = out or {}

        checks = []
        for key, expected in case["expect"].items():
            actual = str(got.get(key, "") or "").strip().lower()
            want = str(expected).strip().lower()
            ok = (want in actual) if want else (actual == "")
            checks.append(ok)
        rows.append(
            {
                "id": case["id"],
                "language": case["language"],
                "text": case["text"],
                "got": got,
                "expected": case["expect"],
                "fields": len(checks),
                "fieldsOk": sum(checks),
                "pass": all(checks) if checks else False,
                "latencyMs": round(ms, 1),
                "note": case.get("note", ""),
            }
        )

    total_fields = sum(r["fields"] for r in rows)
    ok_fields = sum(r["fieldsOk"] for r in rows)
    print(f"cases {len(rows)}  pass {sum(1 for r in rows if r['pass'])}  fields {ok_fields}/{total_fields}")
    for language in sorted({r["language"] for r in rows}):
        subset = [r for r in rows if r["language"] == language]
        fields = sum(r["fields"] for r in subset)
        ok = sum(r["fieldsOk"] for r in subset)
        print(f"  {language}: {sum(1 for r in subset if r['pass'])}/{len(subset)} cases, fields {ok}/{fields}")
    print(f"latency median {statistics.median(latencies):.0f} ms")

    os.makedirs("scripts/needle/results", exist_ok=True)
    json.dump({"summary": {"cases": len(rows), "cleanPass": sum(1 for r in rows if r['pass']), "fields": total_fields, "fieldsOk": ok_fields}, "rows": rows},
              open("scripts/needle/results/extraction.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    print()
    print("failures:")
    for row in rows:
        if not row["pass"]:
            print(f"  {row['id']} [{row['language']}] {row['text'][:60]!r} got={json.dumps(row['got'], ensure_ascii=False)[:180]} want={json.dumps(row['expected'], ensure_ascii=False)[:120]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
