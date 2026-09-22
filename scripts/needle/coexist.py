"""Needle + Qwen coexistence on this laptop (Phase 19).

Production may keep llama-server/Qwen resident while Needle handles bounded
automatics, so the question is not whether they fit in 32 GB (they do) but
whether Needle stays fast while Qwen exists — and while Qwen is actually
generating on the same 12-thread CPU.

Sequence, each stage timed separately:
  1. Needle alone (llama-server running but idle)
  2. Qwen actively generating (a long generation in a background thread) + the
     same Needle work, measured concurrently

Nothing destructive: one local HTTP request and local inference.

Usage: python scripts/needle/coexist.py [--cases 24] [--url http://127.0.0.1:8080]
"""

import argparse
import json
import os
import statistics
import threading
import time
import urllib.request

os.environ["NEEDLE_TELEMETRY"] = "0"
os.environ["DO_NOT_TRACK"] = "1"

import needle  # noqa: E402


def needle_batch(cases, toolsets, system, label):
    agent = needle.Needle(tools=toolsets["rfi"]["tools"], system=system, auto_date=False)
    latencies = []
    for case in cases:
        agent.reset()
        t0 = time.perf_counter()
        agent.complete(case["query"])
        latencies.append((time.perf_counter() - t0) * 1000)
    ordered = sorted(latencies)
    median = statistics.median(ordered)
    p95 = ordered[min(len(ordered) - 1, int(0.95 * (len(ordered) - 1)))]
    print(f"{label}: n={len(latencies)} median {median:.0f} ms  p95 {p95:.0f} ms  max {ordered[-1]:.0f} ms")
    return median, p95, ordered[-1]


def qwen_generation(url: str, results: dict, key: str) -> None:
    body = json.dumps(
        {
            "model": "qwen3.5:4b",
            "messages": [
                {"role": "system", "content": "You are a construction PM assistant. /no_think"},
                {"role": "user", "content": "Write a detailed weekly status report in Icelandic about concreting, ventilation and coordination, 300 words."},
            ],
            "temperature": 0.7,
            "max_tokens": 400,
            "stream": False,
        }
    ).encode("utf-8")
    request = urllib.request.Request(url + "/v1/chat/completions", data=body, headers={"Content-Type": "application/json"})
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=900) as response:
            payload = json.loads(response.read().decode("utf-8"))
        results[key] = {
            "seconds": round(time.perf_counter() - started, 1),
            "completionTokens": payload.get("usage", {}).get("completion_tokens"),
            "ok": True,
        }
    except Exception as exc:  # a failed background request must not hide the needle numbers
        results[key] = {"seconds": round(time.perf_counter() - started, 1), "ok": False, "error": str(exc)}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cases", type=int, default=24)
    ap.add_argument("--url", default="http://127.0.0.1:8080")
    args = ap.parse_args()

    corpus = json.load(open("scripts/needle/corpus/cases.json", encoding="utf-8"))
    toolsets = {t["name"]: t for t in json.load(open("scripts/needle/corpus/toolsets.json", encoding="utf-8"))}
    cases = [c for c in corpus["cases"] if c["toolset"] == "rfi" and c["expect"]["kind"] == "call"][: args.cases]
    system = f"date: {corpus['today']} {corpus['weekday']}; locale: is-IS"

    print("1. Needle alone (llama-server resident but idle)")
    alone = needle_batch(cases, toolsets, system, "   needle alone")

    print("2. Qwen generating concurrently")
    results: dict = {}
    thread = threading.Thread(target=qwen_generation, args=(args.url, results, "qwen"))
    thread.start()
    time.sleep(1.5)  # let the generation actually start
    during = needle_batch(cases, toolsets, system, "   needle during qwen")
    thread.join(timeout=900)
    print(f"   qwen generation: {results.get('qwen')}")

    def ratio(a, b):
        return f"{a / b:.2f}x" if b else "n/a"

    print()
    print(f"degradation (median): {ratio(during[0], alone[0])}   (p95): {ratio(during[1], alone[1])}   (max): {ratio(during[2], alone[2])}")

    os.makedirs("scripts/needle/results", exist_ok=True)
    json.dump(
        {
            "cases": len(cases),
            "needleAlone": {"median": alone[0], "p95": alone[1], "max": alone[2]},
            "needleDuringQwen": {"median": during[0], "p95": during[1], "max": during[2]},
            "qwenConcurrent": results.get("qwen"),
        },
        open("scripts/needle/results/coexistence.json", "w", encoding="utf-8"),
        indent=1,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
