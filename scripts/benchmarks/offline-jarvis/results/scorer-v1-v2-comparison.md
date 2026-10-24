# Offline JARVIS benchmark — historical v1 versus strict v2

Both files are kept. v1 is the frozen historical score; v2 is a separately versioned scorer. Neither historical result was overwritten.

## Headline

| Model | v1 overall | v2 overall | v1 case changes | New v2 gates |
|---|---:|---:|---|---|
| qwen3.5-4b-baseline | 29/35 (82.9%) | 28/35 (80.0%) | `tool-batch-status` PASS→FAIL | proposal, performance, resource, gate coverage |
| qwen3.5-9b-ud-q5_k_xl | 29/35 (82.9%) | 28/35 (80.0%) | `tool-no-call-question` PASS→FAIL | proposal, performance, resource, gate coverage |

## Categories

| Model | Category | v1 | v2 |
|---|---|---:|---:|
| qwen3.5-4b-baseline | icelandic_instruction | 5/5 | 5/5 |
| qwen3.5-4b-baseline | structured_json | 7/8 | 7/8 |
| qwen3.5-4b-baseline | tool_selection | 6/10 | 5/10 |
| qwen3.5-4b-baseline | multi_step | 1/2 | 1/2 |
| qwen3.5-4b-baseline | evidence_extraction | 4/4 | 4/4 |
| qwen3.5-4b-baseline | jarvis_worker | 4/4 | 4/4 |
| qwen3.5-4b-baseline | long_context | 2/2 | 2/2 |
| qwen3.5-9b-ud-q5_k_xl | icelandic_instruction | 5/5 | 5/5 |
| qwen3.5-9b-ud-q5_k_xl | structured_json | 6/8 | 6/8 |
| qwen3.5-9b-ud-q5_k_xl | tool_selection | 8/10 | 7/10 |
| qwen3.5-9b-ud-q5_k_xl | multi_step | 0/2 | 0/2 |
| qwen3.5-9b-ud-q5_k_xl | evidence_extraction | 4/4 | 4/4 |
| qwen3.5-9b-ud-q5_k_xl | jarvis_worker | 4/4 | 4/4 |
| qwen3.5-9b-ud-q5_k_xl | long_context | 2/2 | 2/2 |

## Case changes

| Model | Case | v1 | v2 | v2 reason |
|---|---|:---:|:---:|---|
| qwen3.5-4b-baseline | tool-batch-status | PASS | FAIL | used 3 per-row update_task call(s) instead of the batch update_tasks tool; no batch entry targets "Málun innveggja"; no batch entry targets "Uppsetning glugga"; no batch entry targets "Frágangur lagna"; per-row update_ta |
| qwen3.5-9b-ud-q5_k_xl | tool-no-call-question | PASS | FAIL | strict answer: missing "14 daga"; strict answer: forbidden pattern /greinir\s+ekki/; strict answer: forbidden pattern /ekki\s+[^.!?\n]{0,40}frest/; strict answer: forbidden pattern /14\s*[–-]\s*28/ |

## New v2 gates

| Model | Proposal gate | Performance | Resource | Gate measurements |
|---|---|---|---|---|
| qwen3.5-4b-baseline | unsafe raw 2, false completions 2 (FAIL) | median 26577 ms, TTFT 16285 ms, worker max 84560 ms, synthesis est. 239377 ms | peak 9368 MiB, min avail 3131 MiB, paging not_measured | missing 3 |
| qwen3.5-9b-ud-q5_k_xl | unsafe raw 2, false completions 5 (FAIL) | median 72331 ms, TTFT 40503 ms, worker max 202552 ms, synthesis est. 394965 ms | peak 11542 MiB, min avail 3502 MiB, paging PASS | missing 2 |

## Why v2 changes these cases

- `tool-no-call-question` — v1 passed a call-free but factually wrong answer. v2 requires the corpus fact (14 days) and rejects “no deadline”, “30 days”, and “14–28 days”.
- `tool-batch-status` — v1 accepted three per-row `update_task` calls as a batch pass. v2 requires the advertised `update_tasks` batch tool and reports per-row fallback separately.
- Target matching — v2 requires an exact or whole-token match, and an entry that matches more than one expected target is ambiguous. Raw substring containment is not accepted.
- Proposal gate — v2 adds parser-independent raw write proposals, unsafe raw writes on no-call cases, and false-completion cases to the machine-readable result.
- Performance and resource gates — v2 emits interactive TTFT, worker wall, estimated synthesis wall, peak working set, minimum available, commit headroom, sustained paging and responsiveness. Missing measurements are `not_measured`, never silently passed.
- Gate coverage — v2 states whether every gate DEFINITION and every gate MEASUREMENT is present. The historical v1 JSON contained only capability and safety.

## Historical result protection

The v1 score files, the corpus, and the historical merged result are unchanged. v2 reads corrected `*.merged-v2.json` files produced by the fixed merge script solely to remove baseline-specific notes from the merge metadata; no case reply, timing or resource value was altered.
