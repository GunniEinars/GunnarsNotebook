# Atlas Local Worker Benchmark — Delivery 4

> **HISTORICAL — and the rejection still stands.** Superseded by Atlas Agentic Foundation v1
> certification on 2026-09-21 (`3.58.5`). This benchmark is the evidence for the **"no workers"**
> invariant: local worker decomposition was measured, rejected, and never built. **Preserve the
> results** — do not rewrite this document, and do not re-propose a worker pool without new evidence
> that contradicts them. See [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md) §4 and the
> "Deliberately rejected" list in [`ATLAS_EVOLUTION_PLAN.md`](ATLAS_EVOLUTION_PLAN.md).

**Question.** Does decomposing a bounded professional analysis into even smaller,
application-prepared reasoning jobs materially improve `qwen3.5:4b` judgment, reliability
and latency?

**Answer: no.** Single-RFI decomposition did not improve judgment — it redistributed
failures (fewer wrong answers, more unparsed ones), made run-to-run classifications *less*
stable, and roughly doubled total analysis cost. The 4B has no usable middle band: it
classified **0 of 9 `watch` cases** correctly in either architecture.

This was an experiment. Nothing here is wired into chat, Routines, the autonomous loop or
the UI; no worker framework was built.

---

## Environment

| | |
|---|---|
| Hardware | 12 logical cores (2P+8E+2LP-E), 31.4 GB RAM, **no GPU** |
| Model | `Qwen3.5-4B-Q4_K_M.gguf` (2.55 GB) |
| Runtime | `llama-server` launched with the production args from `llama_server_manager::build_server_command`: `--ctx-size 16384 --parallel 1 --jinja --reasoning off --reasoning-budget 512 --threads 8 --batch-size 512 --ubatch-size 256 --load-mode mmap` |
| Sampling | `temperature 0.1`, `max_tokens 1800`, non-streaming, **identical for both arms** |
| Execution | sequential — one inference at a time, no local concurrency |
| Samples | 3 per case |
| Wall clock | 1,767 s (≈ 29.5 min) for 87 model calls |

Sampling settings match the Skill's own cloud request shape; the transport is a direct HTTP
POST to the same local server the app uses. No production TTF/watchdog applies — the bounded
worker has a different latency contract from interactive chat (brief §25), and no production
timeout policy was changed.

## Dataset

`src/renderer/experiments/rfiWorkerBenchmark.ts` — **9 fixed groups, 20 RFIs**, all
**Icelandic** (the mandatory real workload). Ground truth is authored from the fixtures, by
hand, never labelled by a model, and is documented with a per-RFI rationale.

| Class (by RFI ground truth) | RFIs | What it exercises |
|---|---|---|
| `none` | 11 | unrelated work; date distractor; completed-work distractor; link distractor; no linked tasks; no open near-term work at all |
| `watch` | 3 | plausible but indirect/uncertain relationship |
| `material` | 6 | unresolved decision that blocks/changes near-term work |

Required distractors present: **completed-work** (G2 `rfi-b1` links only to a `done` task),
**date** (G1 `rfi-a3` links to an open task due outside the window), **link** (G3 `rfi-c1`
linked but cosmetic), **multiple tasks** (G4 — one relevant of three), **no linked tasks**
(G3 `rfi-c2`, G7), **Icelandic content** (all of it).

## Architectures compared

- **CONTROL — the real production Skill, unchanged.** `rfiImpactReviewSkill` through the
  production executor and its validators: several RFIs in ONE bounded call, whole-project
  evidence set. 27 calls over 3 samples.
- **EXPERIMENT — single-RFI worker.** `analyzeSingleRfi()`: one RFI, one inference, evidence
  pre-resolved by the application (open near-term tasks + tasks linked to *that* RFI), zero
  tools, zero project discovery, structured verdict validated against the supplied ids.
  60 calls over 3 samples.
- **HYBRID — deterministic pre-filter first.** If a group has **no open near-term work at
  all**, classify `none` with no model call; otherwise use the worker's result. Aggregation is
  deterministic throughout (no aggregator model); a failed RFI is reported as failed, never
  fabricated.

## Structural results

| | CONTROL | WORKER | HYBRID |
|---|---|---|---|
| Runs (RFI × sample) | 60 | 60 | 60 |
| Structurally valid | **55 (92%)** | **47 (78%)** | 47 (78%) + 6 pre-filtered |
| Failures | 5 | 13 | 13 |
| Failure mode | parse failure (truncated JSON) | `malformed_json` | `malformed_json` |
| Reference validity (correct rows) | **39/39 (100%)** | 40/41 (98%) | 40/41 (98%) |
| Invalid / invented ids | **0** | **0** | **0** |
| Model calls | **27** | 60 | 54 |
| Prompt chars | 1,373–1,640 | 1,356–1,596 | — |

Both arms produced **zero invented ids** in every parsed result — when the model parsed, it
stayed inside its supplied id set. The difference is *how often it failed to parse*:
decomposing into 60 small calls produced **2.6× more malformed output** than 27 larger ones.
Smaller prompts did **not** mean more reliable structure.

## Judgment accuracy

| Class | CONTROL | WORKER |
|---|---|---|
| `none` (33 runs) | 25 (**76%**) | 28 (**85%**) |
| `watch` (9 runs) | **0 (0%)** | **0 (0%)** |
| `material` (18 runs) | 14 (**78%**) | 13 (**72%**) |
| **Overall** | **39/60 (65%)** | **41/60 (68%)** |

**The `watch` class is the headline.** Neither architecture produced a single correct
`watch`. Every `watch` case that parsed was escalated to `material` (see the per-RFI verdicts),
i.e. the 4B collapsed the three-band scale into a two-band one. Decomposition did not create
the missing middle band.

## False negatives — the dangerous direction

| | CONTROL | WORKER |
|---|---|---|
| `material → none` | 3 | **0** |
| `material → watch` | 0 | 0 |
| `material` **unparsed** | 1 | **5** |
| **material not correctly identified** | **4/18 (22%)** | **5/18 (28%)** |

The worker's apparent win on `material → none` (3 → 0) is **not a quality gain**: those
failures did not disappear, they moved into *unparsed*. Total material misses went from 4 to
5. In a professional register a parse failure and a confident `none` are both failures to
surface a real blocker.

## False positives

| | CONTROL | WORKER |
|---|---|---|
| clear `none → material` | 3 | 1 |
| clear `none → watch` | 2 | 0 |

The worker reduced over-escalation of clear-`none` cases (5 → 1), which is a genuine
improvement — the one axis where decomposition helped. It is not enough to offset the `watch`
collapse and the added structural failures.

## Consistency (same fixture, 3 independent runs)

| | CONTROL | WORKER |
|---|---|---|
| Unanimous across all 3 samples | **15/20** | **10/20** |
| Modal verdict matches ground truth | 14/20 | 15/20 |

Decomposition made classifications **less** stable, not more — 10 of 20 items agreed across
three identical runs versus 15 of 20 for the batched call. The hypothesis predicted the
opposite.

## Latency

| | CONTROL | WORKER |
|---|---|---|
| Per call (ms) | min 13,998 · median 19,551 · max 33,266 | min 11,054 · median 19,923 · max 33,303 |
| **Whole 20-RFI batch (s)** | **min 185 · median 193 · max 195** | min 335 · median 428 · max 433 |

Per-call latency is effectively identical (the model, not the prompt, dominates). The
difference is call **count**: the control batches ~2.2 RFIs per call, so decomposing multiplies
total analysis time by **~2.2×** — median **≈ 3.2 min → ≈ 7.1 min** for a 20-RFI project.
Both are plausible for background work; the worker buys ~2× cost and returns nothing for it.

## Deterministic pre-filter (hybrid)

Sound and free, but small at this scale. It triggers only when a group has **no open
near-term work at all** — 6 of 60 runs here (one group), all ground-truth `none`, all agreed.
Cost saving: **6 of 60 calls (10%)**, accuracy unchanged. Worth keeping as a zero-risk
optimisation wherever a project has no open near-term obligations; not a quality lever.

## Cloud comparison

**Not run.** No cloud credentials exist in this benchmark environment (`.env` absent, no keys
in the scratch settings). Cloud was not used and must not be treated as ground truth — ground
truth is the hand-authored fixture.

## Failure modes observed

- **Parse failure dominates the worker's losses** (13/60): the model overruns or emits partial
  JSON on a single-RFI prompt about as often as it does on a batched one — smallness is not
  a reliability guarantee.
- **`watch` → `material`**: the model treats "uncertain relationship" as "material", which is
  the over-escalation Delivery 3 also showed. It is systemic, not a batching artefact.
- **Date reasoning is actually good**: the control and worker both correctly ruled out the
  date distractor (`responseDue` outside the window) and the completed-work distractor —
  the deterministic evidence the application supplies is being read correctly.

## Architecture conclusion

**C — local model not reliable for professional analysis.**

Even when the application resolves identity, retrieves evidence, narrows the question to one
RFI, and validates the output, the 4B:
- cannot use the `watch` band at all (0/9),
- still misses ~25% of material cases (4–5 of 18),
- is *less* stable run-to-run than the batched Skill (10/20 vs 15/20 unanimous),
- fails to parse more often (22% vs 8%), and
- costs ~2.2× the total time for no accuracy gain.

There is no evidence for a reusable worker abstraction: the experiment is exactly "one Skill
loops and makes one small call per RFI", and that is *worse* on every axis that matters except
clear-`none` over-escalation. A generic `WorkerManager`/pool/scheduler would add architecture
on top of a model that cannot do the job.

**Local keeps what it is actually good at:** deterministic, zero-model work
(`deadline_review`) is fully local; the deterministic pre-filter is a free win; and local
`rfi_impact_review` stays **`CLOUD_PREFERRED`** exactly as Delivery 3 classified it. Sophisticated
professional analysis stays cloud-backed.

## Delivery 5 recommendation

**Semantic event triggers.**

The Skill architecture is now mature: one registry, one executor, deterministic invocation,
Routine→Skill, and an honest local/cloud capability split. What is missing is *when to run* —
reacting to a semantic change (an RFI answered, a deliverable issued, a date slipping) rather
than a clock. Event triggers do not depend on local model quality: they can trigger
deterministic Skills locally and route analysis Skills to cloud, which is exactly the contract
this benchmark validated.

Not worker integration — the evidence is against it. Not local-inference optimisation — the
one concrete defect found (`watch` is unusable) is a model-capability problem, not a tuning
problem, and analysis is cloud-preferred anyway. Not Missions — Routines + Skills are mature
but events do not exist yet, and Missions would build on triggers.

**Nothing was implemented. The purpose of Delivery 4 was to replace an architecture hypothesis
with measured evidence, and it did.**
