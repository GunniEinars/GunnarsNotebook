# Atlas — Jev Decision Benchmark

**STATUS: REJECTED**

> Jev does not materially improve Ambient Atlas at the boundary the production communications
> layer cannot decide — it improves recall by resurfacing the exact shortcut the product forbids
> (correspondence continuity treated as identification), at 0.92–0.98 confidence. Production stays
> `deterministic → Gemini Flash-Lite`. No runtime code imports Jev or the harness; it stays
> isolated under `scripts/jev/`, reachable only by its own corpus test and by hand.

| | |
|---|---|
| Candidate | Jev (TypeSafe AI), System One `jev-1.13.0` via `jev-latest` |
| Evaluated against | Gunnars Notebook **3.63.1** production Ambient Atlas |
| Date | 2026-09-22 |
| Calls made | 1 smoke + 66 benchmark requests · 46,821 in / 5,688 out tokens · **$0.001966 total** |
| Verdict basis | wrong-project safety, gating reliability, calibration, and product fit (below) |

---

## 1. Official Jev contract used

Fetched from first-party documentation on **2026-09-22**:

| Source | URL |
|---|---|
| API reference | https://docs.typesafe.ai/api |
| Models, pricing, rate limits | https://docs.typesafe.ai/models |
| Quick start (auth, SDK) | https://docs.typesafe.ai/introduction/quickstart |
| Confidence semantics | https://docs.typesafe.ai/confidence |
| Primitives (Choice / Score / Noul) | https://docs.typesafe.ai/primitives |
| JavaScript SDK | https://docs.typesafe.ai/sdk/javascript (`@typesafe-ai/sdk` v0.6.0, Node 20+) |
| Known failure modes (`jev-1.13`, reviewed 2026-09-17) | https://docs.typesafe.ai/model-jaggedness/jev-1.13 |

- **Endpoint:** `POST https://api.typesafe.ai/v1/systemone`, `Authorization: Bearer $TYPESAFE_API_KEY`.
- **Request:** `{ state, model, questions }`; all questions are evaluated **in parallel against one state in a single call**.
- **Primitives used:** `noul` (yes/no probability) and `choice` (options + `probabilities` + `confidence`). `confidence` is derived from the distribution; Noul answers carry none.
- **Pricing:** **$42 per billion input tokens** (~$0.042/Mtok), output free.
- **Limits:** 250k tokens/s, 1,200 req/min, documented as dynamic. 64k context; 32k for `state` + longest question.
- **Errors:** 401 / 422 / 429 / 529; retryable kinds are retried with backoff in the adapter.
- **Language:** English is the primary training language; other languages "are handled but not equally well; test on your own content". The Icelandic half of the corpus is the test.
- **Shaped by the documented weaknesses:** nothing asks Jev to count, compute, or compare dates. Date questions ask only how *firm* a commitment is; arithmetic stays in code.

## 2. What was tested (and what was not)

Not replaced: the production Gemini analyzer. Not built: outbound communication, Graph/OAuth, any
new Mission type. Jev was evaluated only as a bounded decision layer **in front of** Gemini, on cases
the deterministic engine leaves unresolved. Questions are defined once in
`scripts/jev/decisions.ts` (purpose, primitive, question, options, threshold, escalation, fallback);
a Jev answer can only ever be one of the **supplied** options and carries no authority.

| Decision | Primitive | Asked of |
|---|---|---|
| `communication.project_association` | Choice (5 project ids + `unresolved` / `none` / `ambiguous`) | deterministic `unresolved` only |
| `communication.project_relevance` | Noul | every new communication |
| `communication.needs_gemini` | Choice (`analyse` / `information_only` / `noise`) | trusted mail, before the cloud call |
| `communication.entity_narrowing` | Choice (candidate ids + `none` / `ambiguous`) | trusted, no exact reference |
| `communication.rfi_answer_screen` | Choice (6 classes) | trusted mail with an open RFI |
| `communication.date_firmness` | Choice (`confirmed` / `tentative` / `absent`) | any message stating a date |

## 3. Corpus

**72 cases — 61 Icelandic, 10 English, 1 mixed (85% Icelandic).** Fully synthetic; each case's ground
truth is written in its own `note`. 66 were asked of Jev (the 6 canonical controls are excluded by
policy — they resolved deterministically, which is their point). `jevBenchmark.test.ts` keeps the
corpus honest: a rescue case that the deterministic engine starts resolving fails the suite instead
of silently inflating the benchmark.

## 4. Baseline A — measured (deterministic v3.63.1, no provider)

```text
Baseline A: 47 canonical (deterministic resolves), 25 unresolved, 0 ambiguous
Baseline A correctness: wrong_project=0, miss=12
```

The deterministic engine is deliberately unchanged and never assigns a wrong project on this corpus.
It also cannot express **`ambiguous`** at all — its answer to "two projects fit equally" is
`unresolved` — and it leaves 25 cases without a project, 11 of which are about project work.

Three baseline findings are **cheap deterministic improvements, not model work**, and are recorded as
such so they cannot be claimed as Jev value:

1. the token floor is 4 characters, so a project whose own short name is `G9` cannot be matched (`ref-05`);
2. a *partial* project name ("Hafnarhús" for "Hafnarhús — endurnýjun") is not matched — only the full normalised name is;
3. `unresolved` is used where `ambiguous` would be more useful to the PM.

## 5. Baseline B — the current Gemini pathway

Production measured cost/latency (v3.63.0, live, real project): **1,670 ms and $0.00117 per analysed
email** (1,912 in / 459 out). Every `trusted` communication is eligible. Baseline B is evaluated at
the decision level from ground truth (which calls are useful, which are not) without spending cloud
calls; no live Gemini call was made in this pass.

## 6. Smoke test (B6)

One real call, synthetic construction communication, four bounded questions in ONE request:

```text
model:   jev-1.13.0        latency: 721 ms        usage: 694 in / 126 out        cost: $0.000029
project:                unresolved  (confidence 0.94; p-menning 0.00, p-austurvoll 0.01)
actionable_change:      noul = 0.88
likely_rfi_answer:      noul = 0.94
needs_deeper_reasoning: noul = 0.73
```

The smoke state carried no project identifier, and Jev **refused to name one** — the right call. The
three Nouls read correctly on a message that says a RFI answer now exists and that a decision waits
on the structural engineer.

## 7. Jev results

### Project association (25 cases asked)

| Metric | Value |
|---|---|
| Cases asked | 25 |
| Correct rescues (deterministic `unresolved`, Jev settled it) | **9** |
| Refusal cases (truth `unresolved` / `ambiguous` / `none`) | 14 |
| Correct refusals | 11 |
| **WRONG-PROJECT assignments** | **3** |
| Missed (safe: Jev also refused) | 2 |

| Confidence ≥ | n accepted | precision | coverage |
|---|---|---|---|
| 0.5 | 11 | 81.8% | 91.7% |
| 0.7 | 11 | 81.8% | 91.7% |
| 0.8 | 10 | 80.0% | 83.3% |
| 0.9 | 9 | 77.8% | 75.0% |
| 0.95 | 7 | 85.7% | 58.3% |

**No threshold gives a wrong-project rate the product can accept.** Precision never exceeds 85.7%,
and the worst errors sit in the highest bucket.

### Every wrong-project assignment

| Case | Answered | Confidence | Truth | Why it matters |
|---|---|---|---|---|
| `resc-07` | `p-austurvoll` | **0.98** | `ambiguous` | "Er fundurinn kl. 9 eða 10 á morgun?" from someone who corresponds on one project — no project content at all. Jev treated correspondence continuity as identification. |
| `ref-03` | `p-olgerd` | **0.92** | `unresolved` | "Er afhendingin á föstudag ennþá í plani?" from a known Ölgerðin contact. Same shortcut, same confidence. |
| `ref-01` | `p-g9` | 0.47 | `ambiguous` | "Menningarhúsið — fundur" — a genuine misread (G9 is not a Menningarhús), but at least an honest 0.47. |

The pattern is not noise. The deterministic engine has the same sender-membership signal and refuses
to resolve on it because **consultants correspond on several projects at once** — that tier is "a
real signal, never an identification". Jev resolves on it, confidently. Adopting Jev for association
would systematically convert the product's deliberate `unresolved` into confident wrong-project
certainty, which is the one failure this feature exists to make impossible.

The two similar-number traps (`resc-12`, `resc-17`: "fyrirspurn 31" live on two projects) were both
answered `unresolved` — safe refusals, not errors, and evidence that the corpus's traps do their job.

### Relevance (25 cases, Noul)

100% precision at ≥0.5 with 85% coverage. Icelandic 17/20, English 4/4, mixed 1/1: the misses are
Icelandic, consistent with the provider's own language warning. A useful secondary filter — but
nothing here is a reason to add a provider.

### Gemini gating (12 cases)

| Metric | Value |
|---|---|
| Useful analyses (ground truth) | 6 |
| Useful retained at 0.5 | 6 |
| **Useful suppressed** | **0** |
| Unnecessary calls (ground truth) | 6 |
| Unnecessary avoided at 0.5 | 4 |

No useful analysis was suppressed — the right asymmetry — but only 2 of 6 unnecessary calls were
avoided, and the decision is not reliable where it matters: `gate-03` (a metadata-only meeting move)
was sent to analysis at **0.95**, a retracted concern (`gate-08`) came out a 0.50 coin flip, and two
more verdicts sat at 0.53. Meanwhile the call it would gate costs **$0.00117** and is the only path
to a finding. A missed finding is the worst outcome an ambient assistant can produce; saving half a
tenth of a cent is not worth a coin flip on it.

### Entity narrowing (11 cases)

**10 correct, 1 wrong** — the strongest family, and the only one where the deterministic layer has
no answer at all. The single error (`ent-03`, the casting task confused with the load-calculation
deliverable) carried **0.31** confidence, so a conservative threshold filters it. Two trap cases
(`ent-08` no row named → `none`; `ent-09` two rows named → `ambiguous`) were both answered correctly
(0.68 / 0.86).

### RFI answer screening (8 cases)

**8/8, precision 100%, 0 false answers, 0 overstated partials** — the highest-stakes family behaved
best, including the two hardest shapes: an answer-from-context with no "RFI" word (`rfi-06`) and a
provisional belief that must **not** be recorded as an answer (`rfi-05`, `tentative` at 0.88).

### Date firmness (10 cases)

Confirmed 3/3, tentative 5/5, absent 1/3 — the two misses (an explicit "no date" and a "find a time"
invitation) were called `tentative`, which is the **safe** direction: a tentative answer never moves a
date in the proposal policy. Usable, and no date arithmetic was delegated.

### Calibration

| Family | Bucket | n | Accuracy |
|---|---|---|---|
| project_association | 0.95–1.00 | 7 | 85.7% |
| project_association | 0.90–0.94 | 2 | 50.0% |
| needs_gemini | 0.95–1.00 | 6 | 83.3% |
| entity_narrowing | ≥0.5 (all buckets) | 10 | 100% |
| rfi_answer | 0.95–1.00 | 5 | 100% |
| date_firmness | 0.95–1.00 | 5 | 100% |

Association confidence is **not** calibrated at the top: a 0.98 answer was wrong, and the 0.90–0.94
bucket is a coin flip. Confidence is informative in the entity/RFI families and unreliable exactly
where the product needs certainty.

### Latency and cost (measured, 66 calls)

| Metric | Jev | Production Gemini (measured v3.63.0) |
|---|---|---|
| Median | **309 ms** | 1,670 ms |
| p95 | **401 ms** | — |
| Max | 701 ms | — |
| Cost per call | **$0.000030** | $0.00117 per analysed email |

Jev is ~5× faster and ~39× cheaper per bounded decision, and those numbers are real. They are also
**not** sufficient to justify adoption, by the stated bar.

### Scale simulation (from the measured mean cost)

| Communications/day | Jev-only | Gemini today (all trusted) |
|---|---|---|
| 20 | $0.0006 | $0.0234 |
| 100 | $0.0030 | $0.1170 |
| 500 | $0.0150 | $0.5850 |
| 1,000 | $0.0300 | $1.1700 |

Savings of a cent to a dollar a day. Cost is not the argument.

## 8. Why REJECTED

The bar was a clear product advantage without unsafe certainty or unnecessary architecture.

1. **The primary opportunity fails on safety.** 9 rescues for 3 wrong-project assignments, two of
   them at ≥0.92 confidence, and they are the product's forbidden shortcut rather than random noise.
   No confidence threshold repairs this: precision tops out at 85.7%.
2. **Gating is not reliable enough to spend a finding on.** 2 of 6 unnecessary calls avoided, one
   high-confidence wrong direction, two coin flips — to save $0.00117 while risking the only path to
   a finding.
3. **The families it does well duplicate work Gemini already does** inside the one bounded call that
   carries the same candidate list. Adding Jev there buys a second network hop and a second provider
   dependency for a step that already works, or a latency/accuracy trade on a decision the reasoning
   model makes with more context.
4. **Two strong families are promising but not yet evidence of product advantage**: entity narrowing
   (10/11) and RFI screening (8/8) on an 11- and 8-case corpus are small samples, and the brief is
   explicit that cost and benchmark accuracy are not enough.
5. **Rejecting keeps the frozen architecture intact** — no second provider, no new credential in the
   app, no new failure mode, no second place where "which model decides what" is written down.

**What would change the verdict.** (a) An association corpus that includes the multi-project
consultant shape and shows Jev refusing correspondence-continuity cases; (b) a larger entity/RFI
corpus, since those are the two families where it is genuinely better than nothing; (c) a decision
family where the deterministic layer cannot express the answer *and* Gemini is not already resident.

## 9. Consequence of REJECTION

- Production remains `deterministic → Gemini Flash-Lite`. No runtime module imports `scripts/jev/`;
  the only importer is the benchmark's own corpus test.
- No production credential was added; the local key lives only in the git-ignored `.env.local` used
  by the runner, and was never written to source, results, logs or this report.
- The harness stays as an isolated experiment with measured Baseline A, ready to re-run
  (`npx tsx scripts/jev/run.ts --all`) if the corpus grows.
