"""Diagnostic probe: why does an Icelandic status statement miss update_rfi?

Run before the main benchmark, because it decides how the benchmark is
configured. Tests one utterance against several toolset shapes:

  A. update_rfi alone (isolates tool COMPREHENSION from tool SELECTION)
  B. the real 4-tool RFI family with the REAL production descriptions
  C. the same family with short action-style descriptions (the vendor's own
     "designing tools" advice)
  D. the family with the production descriptions PLUS deterministic triggers

Nothing is executed; `complete()` only.

Usage: python scripts/needle/probe-tools.py
"""

import json
import os
import time

os.environ["NEEDLE_TELEMETRY"] = "0"
os.environ["DO_NOT_TRACK"] = "1"

import needle  # noqa: E402

TOOLS = json.load(open("scripts/needle/corpus/toolsets.json", encoding="utf-8"))
RFI = next(t for t in TOOLS if t["name"] == "rfi")
BY_NAME = {t["function"]["name"]: t for t in RFI["tools"]}

SHORT = {
    "update_rfi": {
        "type": "function",
        "function": {
            "name": "update_rfi",
            "description": "Set an RFI's status or record its answer.",
            "parameters": {
                "type": "object",
                "properties": {
                    "id": {"type": "string", "description": "the RFI number, e.g. RFI-031"},
                    "status": {
                        "type": "string",
                        "enum": ["draft", "submitted", "under_review", "answered", "closed", "rejected"],
                        "description": "the new status",
                    },
                    "response": {"type": "string", "description": "the written answer, if one was given"},
                },
                "required": ["id"],
            },
        },
    },
    "create_rfi": {
        "type": "function",
        "function": {
            "name": "create_rfi",
            "description": "Raise a NEW RFI that does not exist yet.",
            "parameters": {
                "type": "object",
                "properties": {"subject": {"type": "string", "description": "the question in brief"}},
                "required": ["subject"],
            },
        },
    },
}

TRIGGERED = json.loads(json.dumps(RFI["tools"]))
for tool in TRIGGERED:
    name = tool["function"]["name"]
    if name == "update_rfi":
        tool["function"]["triggers"] = [r"\bRFI[- ]?\d", r"\bsvara", r"\bloka", r"\byfirfer", r"\bhafna"]


def build(tools, label):
    return label, needle.Needle(tools=tools, system="date: 2026-09-22 Tue; locale: is-IS", auto_date=False)


SHAPES = [
    ("update_rfi only", [BY_NAME["update_rfi"]]),
    ("rfi family (real descs)", RFI["tools"]),
    ("rfi family (short descs)", [SHORT["update_rfi"], SHORT["create_rfi"]]),
    ("rfi family (real + triggers)", TRIGGERED),
]

QUERIES = [
    "RFI-031 er svarað.",
    "RFI-031 is answered.",
    "Mark RFI-031 as answered.",
    "Lokaðu RFI-031.",
    "RFI-004 → lokað",
    "Settu RFI-031 í yfirferð.",
]

for label, tools in SHAPES:
    t0 = time.perf_counter()
    agent = needle.Needle(tools=tools, system="date: 2026-09-22 Tue; locale: is-IS", auto_date=False)
    print(f"\n=== {label} (construct {1000 * (time.perf_counter() - t0):.0f} ms) ===")
    for query in QUERIES:
        agent.reset()
        t0 = time.perf_counter()
        reply = agent.complete(query)
        calls = reply.get("function_calls") or []
        rendered = "; ".join(
            f"{c['name']}({json.dumps(c.get('arguments', {}), ensure_ascii=False)})" for c in calls
        ) or "-"
        print(f"  {query!r:42} -> {rendered}  conf={reply.get('confidence')}  {1000 * (time.perf_counter() - t0):.0f} ms")
