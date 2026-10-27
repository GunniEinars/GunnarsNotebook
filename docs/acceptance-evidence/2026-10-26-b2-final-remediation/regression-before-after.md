# B2 final remediation — before/after regression evidence

Each new guard was run twice: once with the independent review's behaviour temporarily restored
(the "before"), then with the corrected source (the "after"). The temporary reversions were
restored immediately; the full suite below runs against the corrected source. No fixture or
expectation was weakened.

## F1 — model-driven grounding replacement

- Test: `src/renderer/tests/projectOverviewController.test.ts` →
  `F1 — model-driven grounding replacement through the REAL controller` →
  `executes the overview and replaces contradictory model prose with the deterministic answer`.
- Before (temporary `appliedTools.length === 0` restored): **FAIL** — the final visible answer
  still contained the model's `"The project has two days left and the meeting action is
  unassigned."`; the replacement never fired.
- After: **PASS** — the final answer is the canonical deterministic overview
  (`FACTS — from project records`), contains the evidence id `(ID: task-steypa)` and the UNKNOWN
  disclosures, and does **not** contain the contradictory prose.
- Negative cases in the same file (after): multiple tools, failed overview read, partial overview
  read and an authorized `create_task` mutation all **do not** replace the composed answer; the
  mutation's receipt is preserved.

## F2 — over-broad deterministic routing

- Test: `src/renderer/tests/projectOverviewRouteMatrix.test.ts`.
- Before (explicit-tool and object-specific guards disabled): **10 failed** cases, including the
  three exact independent reproductions:
  1. `What is overdue on the B2 — Steypuvinna probe task?`
  2. `Hvað er staðan á bílnum?`
  3. `Use list_tasks to tell me what is overdue.`
- After: **all matrix cases PASS** — six project-wide categories in both languages route; the
  three reproductions, named task/document/RFI/risk, explicit tools, pasted notes, long-message
  content, mixed writes and unrelated Icelandic questions do not.
- Integration: `projectOverviewController.test.ts` → `F2 integration` sends each of the three
  reproductions through the REAL controller and asserts a model call occurred and the
  deterministic overview did **not**.

## F3 — pre-dispatch cancellation race

- Test: `src/renderer/tests/streamCancellationRace.test.ts`.
- Before (pre-dispatch guards disabled, one-shot cancel sent from `onAbort`): **FAIL** — the turn
  resolved `done` with a dispatched `ai_stream_chat` after the abort.
- After: **PASS** — delaying the four `listen()` registrations and aborting before they complete
  produces:
  - zero `ai_stream_chat` dispatches;
  - zero `ai_stream_cancel` calls (no request was sent);
  - each of the four unlisten handles called exactly once;
  - a new request dispatches with a new stream id;
  - repeated Stop sends one cancel; post-dispatch Stop cancels that stream once.
- Rust: `commands::ai::stream_cancel_tests` — an armed pre-cancel is consumed exactly once, an
  expired pre-cancel is pruned, and an unarmed absent cancel cannot reach a later stream.

## Gate 4 — bookmark durability

- Test: `src/renderer/tests/reviewWatermarkDurability.test.ts`.
- Before (in-memory cache advanced before `appState:set`): **FAIL** — `loadProjectReviewMark()`
  returned the advanced mark after a failed persistent write.
- After: **PASS** — a failed write returns `{ committed:false, reason:'persist-failed' }` and the
  in-memory mark stays old; a restart re-reads the durable mark; duplicate/older deliveries and
  cross-project commits cannot move it backwards; an unreadable baseline refuses the commit
  (`baseline-unreadable`) and writes nothing.

## Gate 5 — known-owner presentation

- Test: `src/renderer/tests/projectOverviewGrounding.test.ts` → `shows the owner/assignee ...`.
- Before (owner render removed): **FAIL** — the rendered overview had no `assignee:`/`owner:`
  fields.
- After: **PASS** — known task assignee, risk owner, RFI assignee and meeting action owner are
  rendered from the row; an empty owner renders `UNKNOWN`; a deliverable's `ownerUserId` is never
  presented as a name; no Beta/decoy owner leaks.

## R1 — a timeout must be the final, persisted answer

- Tests: `src/renderer/tests/projectOverviewController.test.ts` → `R1 — local timeout becomes the
  final persisted answer` (6 cases) and `assistantPresentationReliability.test.ts` (final-content
  rule).
- Before (temporary `fullContent = ''` restored in the no-cloud TTF branch): **FAIL** — no final
  `AgentResponse` carried the timeout notice, so the streamed notice was replaced by an empty body.
- After: **PASS** — the final response and the persisted `ai_conversations` message contain the
  actionable notice; the consent case carries `metadata.cloudConsentRequired` and no raw
  `__CLOUD_CONSENT_REQUIRED__` marker in history; a successful hybrid fallback keeps the notice AND
  the cloud answer; a failed fallback keeps the notice AND the failure reason; a normal local
  answer is unchanged; an empty local stream still says so.
- UI rule: `resolveFinalAssistantContent()` keeps a non-empty final body but never lets an empty
  final body erase text the user already read. Before (old `content: finalResponse.content`):
  **FAIL**; after: **PASS**.

## R2 — a timeout cancels the provider stream

- Test: `src/renderer/tests/localRequestOutcome.test.ts` → `R2`.
- Before (temporary `timeoutCancel = null` on the TTF branch): **FAIL** —
  `cancelCalls().length === 0`, no `ai_stream_cancel` was sent.
- After: **PASS** — exactly one cancel for the timed-out stream id, `armIfAbsent: true`, and the
  timeout sentinel is yielded only after the `ai_stream_chat` command returned (measured 200 ms
  later in the test; a UI-only settlement yields early).
- A load timeout yields a truthful, non-empty message and cancels; an unconfirmed cancel says
  "could not confirm" instead of claiming release; two concurrent streams cancel only their own
  ids.
- Native: llama.cpp task 2 logged `stop: cancel task` at `4.47.318.117` and
  `release: id 0 | task 2` at `5.17.329.795` — **30,012 ms** actual backend release after cancel.
  The UI had settled **29,468 ms before** that release; the timeout answer says the server may still
  be finishing, so it does not claim release. The harness records the log-aligned delay, not its
  own (stderr-buffered) observation.

## R3 — request outcome accounting

- Tests: `src/renderer/tests/localRequestOutcome.test.ts` → `R3` (timeout, load timeout, empty,
  normal, cancelled cloud) and `emptyAnswerVisibility.test.ts`.
- Before (temporary `success: true` in the stream `finally`): **FAIL** — a timed-out row was
  recorded as a successful completion.
- After: **PASS** — timeout, load timeout, cancellation and empty responses are
  `success: false` with a cause; a normal stream is `success: true` with no error; a
  cloud-cancelled stream records `Request cancelled by the user.` and does not mark provider
  health failed.
- Native: the timed-out local turn produced
  `llamacpp / qwen3.5:4b / chat / success=false / "Local model produced no first token within 276s."`
  in `ai_model_performance`; the AI-requests panel renders the failed badge with that reason as its
  tooltip.

## R4 — truthful local-model preparation status

- Tests: `src/renderer/tests/assistantPresentationReliability.test.ts` → `local model wait label`.
- Before (temporary helper returning `null`): **3 FAIL**.
- After: **PASS** — while a local first token is pending the UI says
  "Local model is processing this message — waiting for its first token. On CPU this can take
  several minutes."; the real warmup state says "Loading model..."; Stop says "Cancelling...";
  cloud/hybrid turns do not claim a local state; no percentage and no rotated invented activity.
- Native: `atlas-b2-local-wait-status.mjs` → **7/7 PASS**, including Stop available and working.

## B2-RESIDUAL-01 — standalone-page conversation identity

This pass was reproduced against the pre-correction behaviour by temporarily restoring the old
`ChatInterface` lines (raw `params.id` for history/clear/vision, no abort/sequence guard) and the
old `agentController.clearContext` body, then restoring both source files byte-for-byte.

- Test: `src/renderer/tests/b2StandaloneConversation.test.tsx` (real `ChatInterface` + real
  `agentController` history/clear/scope methods).
- Before: **11 of 12 FAIL** — `/tasks`, `/rfis`, `/risks` loaded the portfolio transcript; A → B → A
  crossed history; reload lost the project turn; an unreadable project fell back to the portfolio;
  clearing A deleted the shared base row instead of writing an A-only tombstone; the out-of-order
  history response overwrote B; navigating during inference left the old partial answer; and the
  vision pre-pass requested a portfolio-scope image grant. The single PASS was the deliberate
  "no project identity → portfolio" case, which must be preserved.
- After: **12/12 PASS**.
- Test: `src/renderer/tests/b2ProjectHistory.test.ts` (real controller clear semantics).
- Before (old `clearContext`): **2 FAIL** — clearing A deleted the portfolio/base row and let the
  legacy fallback resurrect the cleared transcript. `portfolio clear removes the base row only`
  passed, as it should.
- After: **6/6 PASS**.
- Vision/consent evidence: the native standalone harness observed
  `data-cloud-consent-scope="project"`, `data-cloud-consent-project="<A>"` and
  `data-cloud-consent-project-name="B2 Standalone Alpha"` before the localhost provider received
  one request. The outgoing payload contained `ALPHA-HISTORY-MARKER` and neither
  `BRAVO-HISTORY-MARKER` nor `PORTFOLIO-HISTORY-MARKER`.
- RAG: `projectOverviewController.test.ts` → `standalone surface — RAG uses the validated project
  identity` drives the REAL controller with no route project and asserts `ragService.query` receives
  the surface project id.

## Final gates run against the corrected source

- `npx tsc --noEmit` → 0 errors.
- `npm run test` → **7,878 passed / 23 skipped / 0 failed** (462 files passed, 16 skipped).
- Rust (`--skip export_bindings --test-threads=1`) → **581 passed / 0 failed / 10 ignored**.
- `npm run lint` → 0 errors; `npm run lint:ps1` → 19 clean; `sourceEncoding.test.ts` → PASS.
- Native scripted B2 (`atlas-b2-final-remediation-scripted.mjs`) → **26/26 PASS**.
- Native consent closure (`atlas-b2-consent-closure.mjs`) → **16/16 PASS**.
- Native local-wait status (`atlas-b2-local-wait-status.mjs`) → **13/13 PASS**.
- Native deterministic timeout/cancel (`atlas-b2-timeout-deterministic.mjs`) → **18/18 PASS**.
- Native standalone history (`atlas-b2-standalone-history.mjs`) → **29/29 PASS**, including
  `/tasks`, `/rfis`, `/risks`, reload/restore, A → B → A, clear isolation and a localhost-only
  project-scoped consent/payload check.
- Production data roots byte-identical before/after every native run.


