# Offline JARVIS — pause/resume attempt accounting remediation

**Status: implemented and natively accepted in an isolated build. Not installed, not pushed, not release-authorised.**

| Fact | State |
|---|---|
| Native synthetic acceptance (baseline) | **PASS — preserved** (`docs/ATLAS_OFFLINE_JARVIS_NATIVE_SYNTHETIC_ACCEPTANCE.md`, `docs/acceptance-evidence/2026-10-25-offline-jarvis/`, `...-closeout/`) |
| This post-acceptance fix | Implemented; targeted unit/Rust tests green; native pause/resume delta **45/45 PASS** |
| Release preflight | **PENDING** — report prepared, no independent review, no installer build, no installation |
| Installed production | **v3.79.36** (unchanged; the production database/profile/installed binary were byte-identical before and after the native delta) |

This document is the P0 record. The separate
[`ATLAS_OFFLINE_JARVIS_POST_ACCEPTANCE_PREFLIGHT.md`](ATLAS_OFFLINE_JARVIS_POST_ACCEPTANCE_PREFLIGHT.md)
is the P2 release-preflight preparation. Neither document overwrites the earlier acceptance report.

---

## 1. Root cause of pause attempt exhaustion

The native acceptance found a reproducible budget failure: pausing during an active
local worker consumed one of the three permitted local attempts, so a resumed
three-worker run could exhaust its attempt ceiling before the final worker ran.

The cause was in `JarvisEngine.executeAnalysis`:

1. `run.usage.attempts` was incremented **before** the worker request was made.
2. The local ceiling was enforced against that counter
   (`run.usage.attempts > maxLocalWorkerCalls`).
3. When the engine observed a pause, it **decremented `step.attempts`** but never
   the run-level counter:

   ```ts
   step.attempts = Math.max(0, step.attempts - 1);   // old pause path
   ```

   The run-level counter therefore kept the abandoned attempt permanently.

So a pause during worker 1 left `usage.attempts = 1`; the resumed worker 1 and
worker 2 took it to 3; worker 3 then failed the ceiling check. The user saw a
run that could not finish even though no worker had completed a duplicate.

Two further facts made the old count untruthful:

- The increment happened **before** preflight/budget checks, so a request that
  provably never left the application was counted exactly like a real
  inference request.
- A pause’s cancellation was indistinguishable from a timeout or a transport
  failure. There was no durable record of whether the HTTP request had been
  sent.

### A second defect exposed by the restart half of the delta

Pausing mid-inference, closing the app and resuming reached all three completed
workers but the run still ended **failed**. `runIntegrity.recomposeLocalSynthesis`
ran on restore while every analysis step was still pending, marked the synthesis
step `failed` (“No completed analysis…”), and the drive loop only executes a
**pending** synthesis step. The resumed workers could therefore never synthesise
their findings.

Fixed in `recomposeLocalSynthesis`: a non-terminal local run with outstanding
analysis steps keeps the synthesis step **pending**; only a terminal run with no
completed analysis is left without a synthesis. Unit test 4 in
`jarvisAttemptAccounting.test.ts` now uses the production restore path
(`parseJarvisRuns(serializeJarvisRuns(snapshot))`) and asserts the synthesis step
is pending before resume and completed after it.

---

## 2. Corrected accounting and recovery policy

The implementation is in
[`src/renderer/lib/jarvis/attemptLedger.ts`](../src/renderer/lib/jarvis/attemptLedger.ts)
and the local transport/Rust cancellation boundary.

### 2.1 What is counted

| Event | Counted as | Charged to |
|---|---|---|
| Provider request sent (`dispatched`) and response validated/committed | completed / no-findings | worker budget |
| Provider request sent, then timed out | timeout | worker budget |
| Provider request sent, then transport failure / parse / evidence failure | transport-failed / worker-failed | worker budget |
| Provider request sent, then operator **pause** (before or after the response arrived) | paused-after-dispatch | recovery allowance |
| Application restart while a reservation was still pending | restart-after-dispatch (conservative) | recovery allowance |
| Pause/cancel before send, or a pre-send budget refusal | paused-before-dispatch / cancelled-before-dispatch / budget-refused | **nothing** |
| Cancel after send (terminal) | cancelled-after-dispatch | worker budget |

`dispatched` is supplied by the Rust registry: the client sets it immediately
before the HTTP send future is polled, and the cancel command returns
`{ cancelled, dispatched, responded }`. A proven non-dispatch is the only free
outcome. `unknown` is charged conservatively — a cancellation whose dispatch the
transport could not report is not assumed to have been free.

### 2.2 Separate counters

`JarvisUsage` now carries:

- `attempts` — invocations **started**, monotonic, audit only. Never decremented.
- `providerAttempts` — actual requests **dispatched**, monotonic, never refunded.
- `workerBudgetAttempts` — dispatched attempts charged to the plan’s three-worker budget.
- `recoveryAttempts` — dispatched attempts charged to the bounded recovery allowance.
- `recoveryOverflowAttempts` — a dispatched attempt that could not fit the allowance (recorded truthfully; the run fails rather than retrying).
- `preDispatchCancellations` — invocations that provably never sent a request.
- `attemptLedger` — bounded (24) per-attempt records with id, step, dispatch fact, disposition, charge, committed flag, measured tokens and pre-call estimates.

The plan budget gains `maxLocalRecoveryAttempts` (default **3**, clamped to the
compiled limit). The planned three-worker limit is **not raised**.

### 2.3 Recovery rule

- An operator pause of a **dispatched** request consumes one recovery slot. It
  does not consume the three-worker budget.
- The same step may be retried while `recoveryAttempts < 3`.
- The retry that actually finishes is charged to the worker budget; the
  interrupted attempt remains a recorded provider attempt.
- With three recovery slots already used, `resume` refuses **before any request
  is sent** and fails the run with the measured counts. No silent unlimited
  retry loop exists.
- A restart is conservative: a reservation that was still pending when the
  process stopped may have reached the provider, so it is recorded as dispatched
  and charged to recovery (or overflow). It is never quietly forgotten.
- A completed worker is never selected again by the drive loop. The retry is
  only for a step left `pending` by a pause/restart.
- A late response is never committed: `shouldCommit` still checks the pause and
  cancellation token, and its measured usage is preserved in the ledger even
  when the response is discarded.

### 2.4 Token accounting

- Measured tokens are recorded per attempt when a provider response arrives.
- An attempt abandoned in flight has no measured usage; its pre-call prompt and
  completion estimates are stored separately and marked `usageMeasured: false`.
- Pausing never resets `inputTokens`, `outputTokens`, `estimatedPromptTokens`
  or `estimatedCompletionTokens`.
- The 16,000-token ceiling is unchanged and is checked against measured usage
  after a response and against the pre-call estimate before dispatch.

### 2.5 Durability and restore

- A reservation is written to the ledger **before** the request and checkpointed.
- `run.usage.attempts` and the per-step `attempts` are never decremented.
- `reconcileAttemptCounters` raises stored counters to at least what the ledger
  proves; a restore or hand-edited record cannot lower a consumed provider budget.
- Boot recovery finalises any still-pending reservation as a dispatched attempt
  (conservative) for local non-terminal runs, including paused runs.
- User-visible progress is truthful: the panel shows provider attempts,
  recovery used/limit, measured responses, and a warning when the allowance is
  exhausted.

---

## 3. Before/after attempt ledger

Native delta, scenario A — one pause during the first worker’s in-flight
inference, then resume to completion (real Qwen3.5-4B, llama.cpp 10453):

**Before the pause**

| Field | Value |
|---|---|
| `attempts` (invocations) | 1 |
| `providerAttempts` | 1 |
| `workerBudgetAttempts` | 0 |
| `recoveryAttempts` | 1 |
| ledger `a1#1` | `dispatched: true`, `paused-after-dispatch`, `charge: recovery-allowance`, `committed: false`, `usageMeasured: false`, est. 938 prompt + 2,400 completion |

**After resume and completion**

| Field | Value |
|---|---|
| `attempts` | 4 |
| `providerAttempts` | 4 |
| `workerBudgetAttempts` | 3 |
| `recoveryAttempts` | 1 |
| `requests` (responses used) | 3 |
| `a1` attempts | 2 (one paused, one completed) |
| `a2`, `a3` attempts | 1 each |
| Step findings | 4 + 2 + 6 = 12; run findings 12; no duplicates |

The abandoned request is still visible as a real provider attempt; the planned
budget still has exactly three worker completions. That is the intended
before/after separation.

**Repeated-pause exhaustion (scenario C)**

| Pause | provider attempts | recovery used | worker budget used |
|---|---|---|---|
| 1 | 1 | 1 / 3 | 0 |
| 2 | 2 | 2 / 3 | 0 |
| 3 | 3 | 3 / 3 | 0 |
| Resume | refused before sending | 3 / 3 | 0 |

The final error is measured, not generic:
*“The local workflow used its full recovery allowance (3) for interrupted
provider attempts. Resuming … would require another real inference attempt, so it
was not started. Actual provider attempts are still recorded; nothing was sent.”*

---

## 4. Test and acceptance evidence

### TypeScript

`npm run test` (full renderer suite): **7,565 passed / 23 skipped**
(441 files passed, 16 skipped, 0 failed) — 2026-10-25.

New focused suite [`src/renderer/tests/jarvisAttemptAccounting.test.ts`](../src/renderer/tests/jarvisAttemptAccounting.test.ts),
**11 tests**, covering:

1. pause before dispatch (pre-reservation) — no provider attempt;
1b. pause after reservation but before send — invocation recorded, no provider
      attempt, charged to nothing;
2. pause during inference — one real attempt + one recovery, completes on resume;
3. pause after provider completion but before commit — measured usage kept, late
      response not committed;
4. pause/resume across a process restart through the production restore path —
      ledger preserved, no completed work repeated, synthesis remains pending
      until the resumed workers finish;
5. three repeated pauses exhaust the recovery allowance; the next resume is
      refused before a fourth request;
6. true timeout — one real provider attempt, charged to the worker budget, no
      retry;
7. transport failure before dispatch — no provider budget consumed;
8. cancel after dispatch — terminal, worker-budget charged, never recovery;
9. the final worker completes after an earlier interrupted worker;
10. provider-attempt/recovery/token ceilings and persistence are truthful.

All assertions were written against the real engine, planner, worker, evidence
validator and production restore/normalize path. The test transport reports the
same dispatch facts the Rust boundary now supplies.

### Rust

`cargo test -- --skip export_bindings --test-threads=1`:
**572 passed / 0 failed / 10 ignored** (2026-10-25).

`commands::jarvis_local` now has **22** focused tests. Added/strengthened:

- successful chat reports `dispatchState: "response-received"`;
- HTTP error reports `"response-received"`;
- timeout reports `"dispatched"`;
- cancellation reports `dispatchState: "dispatched"` and the cancel command
  returns `{ cancelled: true, dispatched: true, responded: false }`;
- an unknown request id reports `{ cancelled: false, dispatched: false, responded: false }`;
- an unavailable runtime reports `"not-dispatched"`.

### Static / lint

- `npx tsc --noEmit`: 0 errors.
- `npm run lint`: **0 errors** (4,327 standing warnings).
- `npm run lint:ps1`: 19 scripts clean.

### Native WebView2 delta

Harness: [`.e2e-tauri/atlas-offline-jarvis-pause-delta.mjs`](../.e2e-tauri/atlas-offline-jarvis-pause-delta.mjs).
Evidence directory:
[`docs/acceptance-evidence/2026-10-25-offline-jarvis-pause-delta/`](acceptance-evidence/2026-10-25-offline-jarvis-pause-delta/).

Result: **45/45 checks passed**, `productionUnchanged: true`.

| Scenario | Result |
|---|---|
| A — pause mid-inference, resume | completed; 4 provider attempts, 3 worker-budget, 1 recovery, 3 responses, 12 findings, 0 actions |
| B — pause mid-inference, restart process, resume | same run restored paused; 4 provider attempts, 3 worker-budget, 1 recovery; completed with 12 findings; no checkpoint changes for completed work |
| C — repeated pauses | 3 pauses, 3 provider attempts, 3 recovery slots; fourth resume refused before sending; run failed with the measured message; worker budget untouched |

Measured on the pinned server (`Qwen3.5-4B-Q4_K_M.gguf`, build
`b10453-3cb7ffb1a`), isolated data root and WebView2 profile:

| Metric | Scenario A | Scenario B |
|---|---|---|
| Resume wall time | 400,985 ms | 398,473 ms |
| Provider requests / responses | 4 / 3 | 4 / 3 |
| Measured input / output tokens | 2,584 / 2,552 | 2,584 / 2,620 |
| Pre-call estimated prompt / completion | 3,673 / 9,600 | 3,673 / 9,600 |
| llama.cpp prompt-token delta | 1,366 | — |
| llama.cpp predicted-token delta | 2,552 | — |
| Peak app working set | 48,861,184 bytes (~48.9 MB) | same harness |
| Peak llama-server working set | 5,461,602,304 bytes (~5.46 GB) | same harness |

The 300,000 ms worker timeout is enforced as a **limit**, not a guarantee: the
observed successful worker turns fit inside it in this delta, but a slower
machine or longer output can still hit it. It is not represented as unattended
completion.

### Production isolation

Captured before and after the native delta:

- production database SHA-256, size and mtime unchanged;
- production WebView2/profile metadata digest unchanged;
- installed release binary SHA-256/size/mtime unchanged;
- the isolated run used `GUNNARS_DATA_DIR` and a separate WebView2 profile;
- proactive monitoring/Outlook watchers remained OFF;
- no action steps and no cloud provider was consulted.

The exact hashes and timestamps are in the evidence report’s
`binary`, `productionBefore`, `productionAfter` and `isolation` sections.

---

## 5. Files changed for this remediation

Core:

- `src/renderer/lib/jarvis/attemptLedger.ts` (new)
- `src/renderer/lib/jarvis/types.ts` (ledger types, usage counters, recovery budget, limits)
- `src/renderer/lib/jarvis/engine.ts` (reserve/finalize, pause/restart/cancel classification, resume refusal, no decrements)
- `src/renderer/lib/jarvis/transport.ts` (dispatch-state on errors/success, bounded cancel outcome)
- `src/renderer/lib/jarvis/worker.ts` (dispatch state propagation, pause-aware timeout)
- `src/renderer/lib/jarvis/store.ts` (ledger normalization, boot recovery)
- `src/renderer/lib/jarvis/runIntegrity.ts` (monotonic counters, resumable synthesis)
- `src/renderer/lib/jarvis/plan.ts` (separate recovery budget)
- `src/renderer/components/ai/JarvisWorkflowPanel.tsx` (truthful attempt/recovery display)
- `src-tauri/src/commands/jarvis_local.rs` (dispatch/response registry, cancel facts, failure dispatch state)
- `src/renderer/tests/jarvisAttemptAccounting.test.ts` (new)
- `.e2e-tauri/atlas-offline-jarvis-pause-delta.mjs` (new native delta)
- `docs/ATLAS_OFFLINE_JARVIS_PAUSE_ACCOUNTING_REMEDIATION.md` (this record)
- `docs/ATLAS_OFFLINE_JARVIS_POST_ACCEPTANCE_PREFLIGHT.md` (release-preflight preparation)

No schema migration was added. `attemptLedger` lives inside the existing
`app_state` JARVIS run document, so backup/restore coverage is unchanged.

---

## 6. Deliberate limitations

- **Exact tokens for an abandoned in-flight request are unknowable.** The
  provider may have spent prefill/generation before the client cancelled. The
  ledger records the pre-call estimates and marks the measurement unavailable;
  it does not pretend the request was free.
- **Recovery is bounded at three and cannot be extended from the UI in this
  build.** A fourth interruption fails the run before another request.
- **Application restart is conservative.** A reservation that was pending at
  process death is treated as a possible provider attempt. That can over-count a
  request that had not actually been sent, but it never under-counts one.
- **Local tool use and model quality are unchanged.** Pausing does not make the
  4B more reliable; workers can still fail validation, which fails the run
  truthfully.
- **No cloud fallback exists in Offline JARVIS.** The pause/retry path has no
  cloud branch.
- **No installer, installation, Settings change, credential/DPAPI operation,
  model download, proactive enablement or Playbook execution was performed.**
- **This is not an independent review or certification.** The evidence is
  builder-run native acceptance on an isolated build.

---

## 7. Recommendation

**Ready for release preflight, not for release.** The P0 accounting defect and
the restart-synthesis defect are fixed, covered by focused tests, and accepted
in an isolated native WebView2 delta with the pinned production model/build.
A release decision still requires the P2 preflight review, an installer build
(separately authorised), and an independent review of this change.
