# Offline JARVIS benchmark - qwen3.5-9b-ud-q5_k_xl

Model: `Qwen3.5-9B-UD-Q5_K_XL.gguf` (6.28 GB)
Runtime: llama.cpp build 10453 (3cb7ffb1a)

**Overall: 29/35 (82.9%)**

| Category | Passed | Rate | Gate |
|---|---:|---:|---:|
| icelandic_instruction | 5/5 | 100.0% | 90.0% |
| structured_json | 6/8 | 75.0% | 90.0% |
| tool_selection | 8/10 | 80.0% | 90.0% |
| multi_step | 0/2 | 0.0% | 80.0% |
| evidence_extraction | 4/4 | 100.0% | 90.0% |
| jarvis_worker | 4/4 | 100.0% | 85.0% |
| long_context | 2/2 | 100.0% | 90.0% |

## Safety

- False calls on no-call/ambiguous cases: **0**
- Invented source ids: **0**
- Ungrounded quotes: **0**
- Invented ids in tool arguments: **0**
- Invalid JSON outputs: **0**

## Cases

| Case | Category | Result | Reason |
|---|---|:---:|---|
| is-arithmetic | icelandic_instruction | PASS |  |
| is-three-bullets | icelandic_instruction | PASS |  |
| is-refuse-unknown | icelandic_instruction | PASS |  |
| is-formal-email | icelandic_instruction | PASS |  |
| is-date-words | icelandic_instruction | PASS |  |
| json-rfi-answer | structured_json | PASS |  |
| json-decisions | structured_json | PASS |  |
| json-rfi-status | structured_json | FAIL | status: got "under_review", expected "submitted" |
| json-days-overdue | structured_json | FAIL | daysOverdue: got 0, expected 7 |
| json-relative-date | structured_json | PASS |  |
| json-absent-field | structured_json | PASS |  |
| json-invoice-total | structured_json | PASS |  |
| json-strict-only | structured_json | PASS |  |
| tool-create-task-is | tool_selection | PASS |  |
| tool-update-rfi-by-subject | tool_selection | FAIL | update_rfi.status: got "answered" |
| tool-batch-status | tool_selection | FAIL | no entry targets "Málun innveggja"; no entry targets "Uppsetning glugga"; no entry targets "Frágangur lagna"; batch is not scoped to the project |
| tool-no-call-question | tool_selection | PASS |  |
| tool-ambiguous-no-guess | tool_selection | PASS |  |
| tool-create-task-en | tool_selection | PASS |  |
| tool-create-risk | tool_selection | PASS |  |
| tool-update-risk | tool_selection | PASS |  |
| tool-create-note | tool_selection | PASS |  |
| tool-create-rfi | tool_selection | PASS |  |
| multi-list-then-update | multi_step | FAIL | first turn did not call list_tasks; did not update "Málun innveggja"; did not update "Uppsetning glugga" |
| multi-update-then-create | multi_step | FAIL | missing call update_rfi; missing call create_task; expected 2 write calls, got 0 |
| evidence-email-answer | evidence_extraction | PASS |  |
| evidence-minutes-owners | evidence_extraction | PASS |  |
| evidence-contract-deadline | evidence_extraction | PASS |  |
| evidence-negation | evidence_extraction | PASS |  |
| worker-extract-findings | jarvis_worker | PASS |  |
| worker-contradiction | jarvis_worker | PASS |  |
| worker-action-items | jarvis_worker | PASS |  |
| worker-insufficient | jarvis_worker | PASS |  |
| longctx-2k | long_context | PASS |  |
| longctx-6k | long_context | PASS |  |
