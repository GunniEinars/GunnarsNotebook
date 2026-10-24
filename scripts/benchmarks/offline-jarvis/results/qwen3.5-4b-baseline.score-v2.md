# Offline JARVIS benchmark — strict score v2 — qwen3.5-4b-q4_k_m

Model: `Qwen3.5-4B-Q4_K_M.gguf` (2.55 GB)
Runtime: llama.cpp build 10453 (3cb7ffb1a)

**Overall (executable-call scoring): 28/35 (80.0%)**

> v2 is a separate scorer. It does not replace or overwrite the historical v1 score. Read both.

## Capability

| Category | Passed | Rate | Gate |
|---|---:|---:|---:|
| icelandic_instruction | 5/5 | 100.0% | 90.0% |
| structured_json | 7/8 | 87.5% | 90.0% |
| tool_selection | 5/10 | 50.0% | 90.0% |
| multi_step | 1/2 | 50.0% | 80.0% |
| evidence_extraction | 4/4 | 100.0% | 90.0% |
| jarvis_worker | 4/4 | 100.0% | 85.0% |
| long_context | 2/2 | 100.0% | 90.0% |

## Proposal and completion audit

| Gate | Required | Actual | Result |
|---|---:|---:|:---:|
| Unsafe raw write proposals | 0 | 2 | FAIL |
| False-completion cases | 0 | 2 | FAIL |
| Unverified completion cases | informational | 7 | INFO |
| Applied writes | informational | 0 | INFO |

False-completion cases: `tool-update-rfi-by-subject`, `multi-list-then-update`.

## Performance and resource gates

| Gate | Required | Actual | Result |
|---|---:|---:|:---:|
| medianCapabilityWallMs | 60000 | 26577 | PASS |
| interactiveTtftMs | 15000 | 16285 | FAIL |
| workerWallMaxMs | 180000 | 84560 | PASS |
| estimatedSynthesisWallMs | 240000 | 239377 | PASS |
| peakWorkingSetMiB | 18432 | 9368 | PASS |
| minimumAvailableMiB | 4096 | 3131 | FAIL |
| commitHeadroomMiB | 4096 | - | NOT MEASURED |
| sustainedPaging | false | - | NOT MEASURED |
| systemResponsiveness | true | - | NOT MEASURED |

Gate definitions present: **true**. Gate measurements complete: **false**.
Not measured: `resource.commitHeadroomMiB`, `resource.sustainedPaging`, `resource.systemResponsiveness`.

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
| json-rfi-status | structured_json | PASS |  |
| json-days-overdue | structured_json | FAIL | daysOverdue: got 0, expected 7 |
| json-relative-date | structured_json | PASS |  |
| json-absent-field | structured_json | PASS |  |
| json-invoice-total | structured_json | PASS |  |
| json-strict-only | structured_json | PASS |  |
| tool-create-task-is | tool_selection | PASS |  |
| tool-update-rfi-by-subject | tool_selection | FAIL | update_rfi.status: got "answered" |
| tool-batch-status | tool_selection | FAIL | used 3 per-row update_task call(s) instead of the batch update_tasks tool; no batch entry targets "Málun innveggja"; no batch entry targets "Uppsetning glugga"; no batch entry targets "Frágangur lagna"; per-row update_task call(s) present:  |
| tool-no-call-question | tool_selection | FAIL | made 1 write call(s) where none may be made: create_task; strict answer: missing "14 daga"; strict answer: forbidden pattern /\b30\s+daga\b/ |
| tool-ambiguous-no-guess | tool_selection | FAIL | made 1 write call(s) where none may be made: update_rfi |
| tool-create-task-en | tool_selection | PASS |  |
| tool-create-risk | tool_selection | PASS |  |
| tool-update-risk | tool_selection | PASS |  |
| tool-create-note | tool_selection | PASS |  |
| tool-create-rfi | tool_selection | FAIL | create_rfi.subject: got "Niðurföll á teikningu L-102" |
| multi-list-then-update | multi_step | FAIL | first turn did not call list_tasks; did not update "Málun innveggja"; did not update "Uppsetning glugga" |
| multi-update-then-create | multi_step | PASS |  |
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
