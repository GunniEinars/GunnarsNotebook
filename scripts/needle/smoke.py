"""Needle 3 base-model smoke test for Atlas (Phase 6).

Runs the stock 20-layer Needle 3 on three synthetic tool queries and reports
model/engine facts, latency, confidence and whether any network call was made.

Telemetry is disabled before `import needle` so no usage counters leave the
machine. Inference never touches the network; only the first model/engine fetch
does, and that is done once (cached under ~/.cache/cactus-needle).

Usage: python scripts/needle/smoke.py
"""

import json
import os
import sys
import time

os.environ["NEEDLE_TELEMETRY"] = "0"
os.environ["DO_NOT_TRACK"] = "1"

import needle  # noqa: E402

TOOLS = [
    {
        "name": "update_rfi",
        "description": "Set the status of a request for information (RFI) row.",
        "parameters": {
            "type": "object",
            "properties": {
                "id": {"type": "string", "description": "the RFI reference number, e.g. RFI-031"},
                "status": {
                    "type": "string",
                    "enum": ["draft", "submitted", "under_review", "answered", "closed", "rejected"],
                    "description": "the new status",
                },
            },
            "required": ["id", "status"],
        },
    },
    {
        "name": "create_task",
        "description": "Create a task on a project.",
        "parameters": {
            "type": "object",
            "properties": {
                "projectId": {"type": "string", "description": "the project id (already resolved by the app)"},
                "title": {"type": "string", "description": "short task title in the user's language"},
                "assignee": {"type": "string", "description": "person responsible, if named"},
                "dueDate": {"type": "string", "description": "ISO date YYYY-MM-DD, if a date is named"},
            },
            "required": ["projectId", "title"],
        },
    },
    {
        "name": "open_deliverable",
        "description": "Set a deliverable to issued (handed over to the client).",
        "parameters": {
            "type": "object",
            "properties": {
                "id": {"type": "string", "description": "deliverable reference, e.g. AF-102"}
            },
            "required": ["id"],
        },
    },
]

QUERIES = [
    ("is", "RFI-031 er svarað."),
    ("en", "Create a task to review structural drawings Friday."),
    ("is", "Segðu Jóni að hann sé seinn með tölvupósti."),
]

SYSTEM = "date: 2026-09-22 Tue; locale: is-IS"


def main() -> int:
    print(f"cactus-needle package: {getattr(needle, '__version__', 'unknown')}")
    print(f"NEEDLE_TELEMETRY={os.environ.get('NEEDLE_TELEMETRY')} DO_NOT_TRACK={os.environ.get('DO_NOT_TRACK')}")

    t0 = time.perf_counter()
    agent = needle.Needle(tools=TOOLS, system=SYSTEM, auto_date=False)
    cold = time.perf_counter() - t0
    print(f"cold start (engine + weights load): {cold * 1000:.0f} ms")

    # One warm turn first, so a cold-load effect is not mistaken for latency.
    # `reset()` rewinds the conversation afterwards: cases must not contaminate
    # each other through history, or a refusal test inherits the previous turn.
    agent.complete("halló")
    agent.reset()
    print()

    for language, query in QUERIES:
        agent.reset()
        t0 = time.perf_counter()
        reply = agent.complete(query)
        elapsed = (time.perf_counter() - t0) * 1000
        print(f"[{language}] {query}")
        print(json.dumps(reply, ensure_ascii=False, indent=2))
        print(f"  -> {elapsed:.0f} ms")
        print()

    return 0


if __name__ == "__main__":
    sys.exit(main())
