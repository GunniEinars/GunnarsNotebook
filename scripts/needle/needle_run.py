"""Run the Atlas benchmark corpus through Needle 3 and record raw results.

Authority rule (Phase 3): this harness uses `complete()`, never `run()`. Needle
returns a PROPOSED call; nothing here executes it and no production code is
touched.

Telemetry is disabled before the package is imported. All inference is local.

Usage:
    python scripts/needle/needle_run.py \
        --cases scripts/needle/corpus/cases.json \
        --toolsets scripts/needle/corpus/toolsets.json \
        --out scripts/needle/results/needle-20L.jsonl \
        [--weights path/to/tuned.cact] [--layers 8] [--limit N] [--ids c001,c002]
"""

import argparse
import json
import os
import statistics
import sys
import time

os.environ["NEEDLE_TELEMETRY"] = "0"
os.environ["DO_NOT_TRACK"] = "1"

import needle  # noqa: E402


def system_facts(case: dict, corpus: dict) -> str:
    """Environment facts Atlas would supply: the date, the locale, and the scope.

    The trusted project and the bounded candidate rows are CONTEXT, not
    questions — Needle never resolves project authority (Phase 10).
    """
    parts = [
        f"date: {corpus['today']} {corpus['weekday']}",
        "locale: is-IS",
    ]
    note = (case.get("context") or {}).get("note")
    if note:
        parts.append(note)
    candidates = (case.get("context") or {}).get("candidates") or []
    if candidates:
        rendered = "; ".join(f"{c['id']}={c['label']}" for c in candidates)
        parts.append(f"candidate_rows: {rendered}")
    return "; ".join(parts)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cases", required=True)
    ap.add_argument("--toolsets", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--weights", default=None)
    ap.add_argument("--layers", type=int, default=None, help="label only; pass --weights for a rung")
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--ids", default=None, help="comma-separated case ids")
    ap.add_argument("--max-new-tokens", type=int, default=512)
    ap.add_argument(
        "--single-tool",
        action="store_true",
        help="narrow each case to ONLY its expected tool (measures argument extraction "
             "given perfect deterministic tool routing; multi-call and refusal cases are skipped)",
    )
    args = ap.parse_args()

    corpus = json.load(open(args.cases, encoding="utf-8"))
    toolsets = {t["name"]: t for t in json.load(open(args.toolsets, encoding="utf-8"))}
    cases = corpus["cases"]
    if args.ids:
        wanted = set(args.ids.split(","))
        cases = [c for c in cases if c["id"] in wanted]
    if args.limit:
        cases = cases[: args.limit]

    # Single-tool mode: the toolset is exactly the expected tool. Only cases that
    # expect exactly one call can be narrowed this way.
    if args.single_tool:
        narrowed = []
        for case in cases:
            expect = case["expect"]
            calls = expect.get("calls") if expect.get("kind") == "call" else None
            if not calls or len(calls) != 1:
                continue
            tool_name = calls[0]["name"]
            source = toolsets[case["toolset"]]["tools"]
            match = [t for t in source if (t.get("function") or t)["name"] == tool_name]
            if not match:
                continue
            case = dict(case)
            case["_single_tool"] = match
            narrowed.append(case)
        cases = narrowed
        print(f"single-tool mode: {len(cases)} cases", flush=True)

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    out = open(args.out, "w", encoding="utf-8")

    agents = {}
    cold_ms = {}
    latencies = []
    failures = 0

    for index, case in enumerate(cases, 1):
        toolset = toolsets[case["toolset"]]
        tools = case.get("_single_tool") or toolset["tools"]
        system = system_facts(case, corpus)
        key = f"{case['toolset']}::{system}::{'_'.join((t.get('function') or t)['name'] for t in tools)}"
        created_ms = 0.0
        if key not in agents:
            t0 = time.perf_counter()
            agents[key] = needle.Needle(
                tools=tools,
                system=system,
                weights=args.weights,
                auto_date=False,
            )
            created_ms = (time.perf_counter() - t0) * 1000
            cold_ms[case["toolset"]] = created_ms

        agent = agents[key]
        t0 = time.perf_counter()
        try:
            agent.reset()
            reply = agent.complete(case["query"], max_new_tokens=args.max_new_tokens)
            error = None
        except Exception as exc:  # engine failure must be recorded, not hidden
            reply = {}
            error = f"{type(exc).__name__}: {exc}"
            failures += 1
            # A dead worker (seen with rung weights on Windows) must not abort the
            # run: drop the agent so the next case reconstructs one.
            agents.pop(key, None)
        elapsed_ms = (time.perf_counter() - t0) * 1000
        latencies.append(elapsed_ms)

        row = {
            "caseId": case["id"],
            "category": case["category"],
            "language": case["language"],
            "toolset": case["toolset"],
            "query": case["query"],
            "expected": case["expect"],
            "note": case["note"],
            "reply": reply,
            "latencyMs": round(elapsed_ms, 1),
            "constructionMs": round(created_ms, 1),
            "error": error,
            "model": {
                "generation": 3,
                "layers": args.layers or 20,
                "weights": os.path.basename(args.weights) if args.weights else "needle3.cact (base)",
            },
        }
        out.write(json.dumps(row, ensure_ascii=False) + "\n")
        out.flush()

        calls = reply.get("function_calls") or []
        names = ",".join(c.get("name", "?") for c in calls) or "-"
        print(f"[{index}/{len(cases)}] {case['id']} {names} conf={reply.get('confidence')} {elapsed_ms:.0f}ms", flush=True)

    out.close()

    print()
    print(f"cases: {len(cases)}  engine failures: {failures}")
    if latencies:
        ordered = sorted(latencies)
        median = statistics.median(ordered)
        p95 = ordered[min(len(ordered) - 1, int(0.95 * (len(ordered) - 1)))]
        print(f"latency median {median:.0f} ms   p95 {p95:.0f} ms   max {ordered[-1]:.0f} ms")
    for name, ms in cold_ms.items():
        print(f"cold start ({name}): {ms:.0f} ms")
    print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
