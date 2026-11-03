# Atlas JARVIS — Phase B: unified multi-worker engine and durable supervised workflows

> **v3.79.37 status note (2026-10-25).** The Offline JARVIS companion is now
> **native-acceptance PASS** (closeout supersedes the preserved CONDITIONAL report) and its
> post-acceptance pause/recovery delta is **PASS** (45/45). The latent full-message JARVIS
> tool-authority MEDIUM is fixed: `authorizeJarvisToolStart` now requires the immutable
> full-message grant and can only narrow, never widen, write authority. **Installed production
> remains v3.79.36**; v3.79.37 preparation builds only an isolated unbundled executable, and no
> installer, installation, production launch, schema migration or push is authorised. See
> [`V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](V3_79_37_RELEASE_CANDIDATE_PREPARATION.md).

**Version:** 3.79.35 (**installed 2026-10-23; first launch PASS**). This document describes the
Phase B multi-worker engine and the v3.79.35 worker structured-output correction over it.
**Status:** installed through the accepted controlled current-user NSIS installation and launched
once through the existing Start Menu shortcut; the installed build is from HEAD
`57514751336f02c7ecba172e51e1eb2ff2d5e40a` (Phase B baseline `796d44e`). **Not pushed**; release
publication is the local `release-archive/v3.79.35/`. The final candidate native/live acceptance
passed on the same code: native smoke + JARVIS A–N; live DeepSeek Direct three-worker with 3/3
workers on `deepseek-flash`, peak 3 concurrent, 0 retries, 0 truncated attempts, 15/15 ground truth,
estimated $0.008300, no production writes. It was not re-run at first launch. Phase C is
unimplemented. Evidence:
[GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md),
[ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md), and
[`release-archive/v3.79.35/ACCEPTANCE.md`](../release-archive/v3.79.35/ACCEPTANCE.md).
**Predecessor:** [ATLAS_JARVIS_FOUNDATION.md](ATLAS_JARVIS_FOUNDATION.md) (Phase A, v3.79.33).

> This document describes what the code DOES. Planned capabilities are marked as
> planned. The authoritative code paths are named beside each claim so the
> statement can be checked against the source.

---

## 1. One workflow interface, no second assistant

Phase B adds one internal workflow layer over the runtime that already exists:

| Concern | Owner (unchanged) | Phase B use |
|---|---|---|
| Chat turn, routing, prompt | `agentController.ts`, `atlasRuntime/` | Explicit marker or `start_jarvis_workflow` tool starts a run |
| Tool execution and read-back | `toolExecutor.ts` | The **parent** executes every action; workers never receive it |
| Write authority | `atlasRuntime/mutationAuthority.ts`, `chatAuthority.ts`, `writeEnvelope.ts` | Derived from the **original user request**, not from worker output |
| Human approval | `humanApproval.ts`, `ApprovalCard.tsx`, `InlineApproval.tsx`, `agent_approvals` | `publish_artifact` waits for the same card; the resolution is verified against the persisted publication and reconciled into the run |
| Project lifecycle | `projectAuthority.ts`, `projectLifecycle.ts` | Re-checked at action time; frozen/closed projects refuse |
| Persistence | `durableState.ts` → `app_state` | One bounded document for runs, checkpoints, recovery |
| Heartbeat | `eventBus` `timer:minute` | Supervision only; no second scheduler. JARVIS boot wiring starts the existing bus idempotently (no other module starts it, and it has no other timer listeners), so the subscription is live |
| Cancellation | `autonomousAgent/cancellation.ts` | One token per run, checked before every model call and write |
| Provider | DeepSeek Direct adapter / existing cloud factory | Workers use DeepSeek when configured, else the configured cloud |

**There is no second assistant, agent framework, tool executor, approval queue,
scheduler or memory store.**

Files:

```
src/renderer/lib/jarvis/
  types.ts        run / plan / step / finding / usage contracts and hard limits
  plan.ts         deterministic planner, cycle validation, readiness, progress
  worker.ts       read-only worker prompt, parse, reference validation, retry
  synthesis.ts    parent synthesis prompt, content-only action sanitisation
  store.ts        app_state persistence, startup recovery
  engine.ts       scheduler-free run driver, concurrency, pause/resume/cancel,
                  approval reconciliation against the persisted result
  approvalBridge.ts  ONE-way result notification from the existing approval path
  startBridge.ts  one-way bridge so toolExecutor can start a run without a cycle
  index.ts        boot wiring + chat/tool/proactive entry points
src/renderer/store/useJarvisStore.ts
src/renderer/components/ai/JarvisWorkflowPanel.tsx
```

---

## 2. Execution modes

`describeJarvisRequest()` classifies the request, and `buildJarvisPlan()` settles
the shape **before any model call**:

- **Direct** — an ordinary chat request. It never becomes a workflow. The simple
  path is unchanged and is asserted by the native harness (scenario A).
- **Sequential** — one analysis worker, or dependent work: synthesis depends on
  every analysis step; each action depends on synthesis (or on an earlier
  action, for a publication that follows a creation).
- **Parallel** — two or three independent analysis workers run in the same
  `Promise.all` batch. The parent bounds this at `JARVIS_LIMITS.maxWorkers = 3`.

A workflow is started only by:

1. an explicit operator marker (`JARVIS`, `keyrðu verkflæði`, `samhliða greining`,
   `vinna í bakgrunni`, `run a workflow`), or
2. the advertised `start_jarvis_workflow` tool.

Ordinary complexity alone does not hijack a chat turn.

### Plan contract

Every step carries:

- a stable app-owned `id`;
- `dependsOn` (validated for existence and acyclicity);
- `permittedTools` (analysis steps must carry **none**);
- `timeoutMs` and `maxTokens`;
- an evidence requirement;
- project scope on the plan, required for any action step.

Vocabulary of action tools is fixed by the app:

`create_artifact | edit_artifact | publish_artifact | create_task | update_task`.

The model never selects a tool at plan time. Validation is re-run on load, so a
tampered or stale stored plan cannot execute.

**Hard limits** (`types.ts`):

| Limit | Value |
|---|---|
| concurrent workers | 3 |
| analysis steps | 3 |
| steps per plan | 6 |
| model calls | 5 |
| estimated cost | $0.50 |
| worker timeout | 90 s |
| worker output | 1,600 tokens |
| synthesis output | 2,200 tokens |
| durable runs retained | 20 |

---

## 3. Worker contract

A worker (`worker.ts`) is **read-only by construction**:

- it receives only the sources the parent collected for its project;
- each document worker receives its OWN document plus project register rows; it
  does not receive the other workers' documents;
- it has no tools, no executor, no approval path and no write credential;
- it must return JSON with `summary`, `findings[]`, `uncertainties[]`,
  `contradictions[]`;
- every finding must cite a supplied source id and a verbatim quote.

`validateWorkerFindings()` enforces all of it:

- an invented source id drops the finding;
- a quote that is not present in the supplied text drops the finding;
- a worker that produces no verifiable finding FAILS (it is never allowed to
  become a prose answer);
- one bounded retry is permitted; a failure is reported, never converted into a
  finding.

Workers cannot:

- modify persistent records;
- publish or delete artifacts;
- change permissions;
- grant approvals;
- spawn workers;
- read another project's rows (the parent's source collection is project-scoped).

The native harness asserts that no worker prompt contained the other project's
task title (scenario E).

### Task-aware reasoning and the structured-output budget (v3.79.35)

A read-only worker's failure mode is not only a wrong answer — it is a JSON object
that never closes. On a route where reasoning and visible output share one
completion allowance, reasoning can consume the JSON's room. The worker now decides
its reasoning task from what the step IS, using the existing reasoning policy
(`atlasReasoning/`); it never names a model or a provider field.

- **`JarvisWorkerMode`** is `extraction` or `analysis`, app-decided by the planner
  (`plan.ts`) and persisted on the step.
  - **`extraction`** — one supplied document, pull the facts out. Signals:
    `{ taskProfile: 'tool_use', readOnly: true }` → task class `read` → the route's
    safe floor. On DeepSeek Direct that is `none`, and the transport sends
    `thinking: { type: 'disabled' }`.
  - **`analysis`** — several register rows, status/dates/relationships. Signals:
    `{ taskProfile: 'tool_use' }` → task class `tool_workflow` → the structured-work
    band (`low` on DeepSeek Direct), exactly what these workers carried before the
    split.
  - **Parent synthesis is unchanged.** It keeps its own `tool_use` profile and its
    separate, larger output budget; it is never reclassified as extraction.
- **Visible budget, not total.** `maxWorkerTokens` is the JSON's own allowance
  (2,400). The reasoning reserve is added ON TOP at the provider boundary
  (`atlasReasoning/budget.ts`), so a reasoning route's visible room is the same
  number. `WORKER_VISIBLE_TOKEN_FLOOR`/`CEILING` bound one attempt.
- **Truncation is classified, not guessed.** A reply is cut off when the provider
  says `finish_reason: "length"` OR the JSON scanner finds an opening brace that
  never closes. A closed-but-malformed object is a different failure and does not
  grow the budget.
- **One bounded retry only, and it is not "more tokens therefore fixed".** On a
  cut-off reply the single retry gets a larger visible allowance (up to 4,096) AND
  a compact-output instruction. At the ceiling the step fails with the named
  limit; it does not loop and does not accept a partial object.
- **The cause is recorded on the run.** Each analysis step stores
  `reasoningMode` (the effort the provider actually carried, or `null` when the
  route has no control), `reasoningTokens`, `parseFailures`, `truncatedAttempts` and `retries`; the run
  usage aggregates `reasoningTokens`. A future truncation is attributable without
  replaying the workflow.

Evidence validation is untouched: a retry can only produce findings the parent still
verifies against the exact supplied source set.

---

## 4. Parent synthesis and execution

`synthesis.ts` is the only place a model writes action CONTENT.

- The model receives the validated findings and the app-settled action steps.
- It may supply only the content keys each step already allows
  (`blocks`, `title`, `summary`, `ops`, `description`, `dueDate`).
- A project id, tool name, approval or permission in an action payload is
  discarded; an unknown step id is dropped and reported.
- A citation id the evidence never established is removed from the answer.
- The answer is told, and the code enforces, that it must not claim a change.

Execution order in `engine.ts`:

1. workers complete and findings are verified;
2. synthesis completes (even when some workers failed, so successful evidence is
   not hidden — the run still ends `failed`);
3. each action is executed **sequentially** by the parent through
   `toolExecutor.execute()`, under authority/envelope derived from the original
   goal;
4. `wasApplied()` is checked;
5. the persisted row/document is **read back** (task get, artifact get,
   publication list);
6. only then is the step `completed`.

A write that the executor reports as applied but that does not read back becomes
a truthful failure, not a success. A refused write ends the run `failed`.

### Human approval is a separate state machine, reconciled into the run

`publish_artifact` (and every other gated operation) still waits on the **existing**
`humanApproval` policy, the existing `agent_approvals` queue and the existing
`ApprovalCard`. There is no second approval mechanism. Before this corrective build the two
state machines were not connected: the card executed the publication and deleted its request,
while the run kept reporting `awaiting_approval` for ever. The native harness had asserted
that behaviour as correct; it was not.

The connection is a one-way result notification plus deterministic verification:

- when the action is raised, the run records `approvalRequestedAt` and the target document
  revision (`approvalTargetRevisionId`) on its durable action record;
- the ONE approval execution path (`executionLayer.executeApprovedAction`) notifies the
  engine through `src/renderer/lib/jarvis/approvalBridge.ts` only
  when the execution **applied**. The bridge never executes a tool;
- `JarvisEngine.reconcileApproval()` re-reads the persisted result. A step becomes
  `completed` only when the publication exists on the document record and was created for
  the revision the approval named, after the card was raised. The executor's word alone is
  not enough;
- an approval that ran but cannot be verified makes the step **failed**, never completed;
- rejection, cancellation and an approval that left the queue without a persisted result
  stop the run truthfully (`cancelled`, action `refused`); nothing further executes;
- if a publication is already on the record, a concurrent or repeated rejection cannot
  erase that fact — the applied result wins and is recorded;
- boot recovery and the existing minute heartbeat call `reconcileAwaitingApprovals()`.
  A run is left `awaiting_approval` only while its approval request genuinely still exists.
  A stale request whose action already applied is removed from the queue;
- every transition is idempotent. A duplicate callback, heartbeat or restart cannot repeat
  the write: the engine never executes the action, and a resolved record is a no-op. The
  one-shot `HumanApprovalGrant` and the executor's claimed-approval set remain the write
  boundary.

Cancelling a run while a card is waiting removes that approval from the durable queue and the
live card. If the publication had already landed before the cancel, the run records that it
was applied and verified instead of claiming "nothing was published".

### Authority

`buildExecutionContext()` derives:

- `resolveChatMutationAuthority()` from the original message and preflight;
- `resolveArtifactMutationGrants()` only for document operations the planner
  settled from the user's own words;
- `deriveWriteEnvelope()` with document scope and explicit canonical asks;
- `deriveTurnMutationPolicy()` (review turns remain review turns).

Workers cannot self-certify. Only the parent holds the executor.

---

## 5. Durable runs and recovery

Storage is `app_state` under `gunnars_notebook_jarvis_runs` (schema
`{ version, savedAt, runs[] }`). No SQLite migration is introduced; the run
document is bounded to 20 runs and is included in the existing backup/restore.

A checkpoint is a **whole-document replacement**, serialised through one write
chain. A crash therefore leaves the last complete checkpoint, never a half-written
one.

Recovery (`recoverJarvisRunsOnBoot`):

| Stored state | On boot |
|---|---|
| `running` / `planning` / `cancelling` | `paused`, `pauseReason: 'application-restart'` |
| analysis/synthesis step `running` | `pending`, one attempt returned, retried on resume |
| action step `running` | `failed` with an explicit warning that a write is **not** retried automatically |
| `awaiting_approval` | reconciled on load: a persisted publication completes the step; a request that still exists keeps waiting; a request that is gone without a result stops the run truthfully |
| `completed` / `failed` / `cancelled` | unchanged |

Completed steps keep their findings and usage. Resume starts from the first
unfinished step, so completed AI work is not paid for twice. The native harness
proves this across a real process restart (scenario H).

A tampered stored plan is re-validated; if invalid, the run becomes `failed` with
`Stored plan rejected — …` and never executes.

### Idempotence

- A completed action step is never re-run by `drive()`.
- Every checkpoint replaces the whole document, so replaying one is a no-op.
- `wasApplied()` plus read-back prevents a refused write being recorded as done.
- An in-flight write interrupted by a restart is not retried automatically.

---

## 6. Pause, resume, cancel

- **Pause** aborts in-flight **read-only** model calls (workers/synthesis) and
  returns those steps to `pending`; an action is never aborted mid-execution.
  The run becomes `paused`, reason `manual`.
- **Resume** clears the pause, re-arms the token and drives from the first
  unfinished step. Completed workers are reused.
- **Cancel** cancels the run token, aborts read-only calls, refuses every future
  model call and write, and marks unfinished steps `cancelled`. If an action is
  already in flight it is allowed to settle, then the run is cancelled. A
  cancellation never claims that an in-flight write did not happen: a waiting
  approval is removed from the durable queue and the live card, while an action
  that had already applied is recorded as applied and verified.
- A `proposed` run is paused from creation. This is the **only** proactive
  integration point: a watcher may propose, but nothing executes until a human
  presses Resume.

All three are independent of the proactive loop's pause. JARVIS has its own
token and state.

---

## 7. Provider routing and budgets

- DeepSeek Direct is the preferred provider when it is configured
  (`createCloudServiceFor('deepseek')`); otherwise the existing configured cloud
  service with its normal fallback chain is used. **Cloud is the default.**
- An explicit **Local** install refuses the CLOUD worker fleet with a reason,
  rather than spending cloud credit behind the operator's back. Hybrid/cloud
  works.
- **Development-only offline exception (2026-10-24):** when the USER explicitly
  asks for offline/local-only processing, a separate read-only local transport
  can run the same analysis on the production llama.cpp build 10453 and
  Qwen3.5-4B. It never plans an action, never falls back to cloud and never
  executes a tool. It is not autonomous and is not installed in v3.79.36. See
  `ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`.
- Cloud concurrency is capped at three. Local inference is sequential (one slot)
  and is never mixed into a cloud worker batch.
- Every model call updates `run.usage` (requests, input/output tokens, estimated
  cost from the existing `pricingConfig`).
- The cost cap is checked before each worker and synthesis call; reaching it
  fails the step with a reason and never starts another paid call.
- Workers and synthesis are non-tool model calls; no provider tool schema is
  advertised to them.

The requests also appear in the existing AI-requests panel through the normal
adapter telemetry.

---

## 8. Surface

`JarvisWorkflowPanel` is mounted once at the top of the global Atlas panel
(`ChatInterface`). It renders the selected run and nothing else:

- current workflow and goal, mode, project;
- status badge and **actual** completed-step percentage;
- every analysis worker with status and provider;
- synthesis status;
- every authorised action with applied/refused/awaiting/failed and its read-back;
- provider request count and estimated cost;
- last activity time;
- Pause / Resume / Cancel (Pause only while running, Resume only while paused);
- the existing `ApprovalCard` inline for an action awaiting approval;
- verified output with contradiction/uncertainty sections and reference count;
- a truthful failure reason and the restart-recovery note.

It is driven by `useJarvisStore`, which mirrors the engine; it never computes
progress itself.

The operator never manages individual workers.

---

## 9. Integration with the autonomous agent (Phase A preserved)

- `autonomousAgentEnabled`, `inboxWatchEnabled`, `calendarWatchEnabled` remain
  fail-closed OFF by default and are not read by JARVIS.
- On-demand and supervised JARVIS runs work with proactive monitoring OFF
  (native scenario L).
- Automatic proactive pause cancels the autonomous loop's token, not a JARVIS
  run's token (native scenario M).
- Manual proactive Pause does the same; it is unrelated to a JARVIS run's own
  Pause.
- Proactive monitoring cannot acquire higher privileges through JARVIS:
  `proposeWorkflow()` creates a paused run and executes nothing.
- Missions, reminders, watchers, communications and Playbook quarantine are
  untouched.

---

## 10. Acceptance

### Automated unit/integration

`src/renderer/tests/jarvisPhaseB.test.ts` (25 cases) covers:

- ordinary chat is not a workflow;
- a 3-worker plan has correct dependencies and validates;
- cycles and unknown dependencies are refused;
- an analysis step carrying a tool is refused;
- invented source ids and fabricated quotes are dropped;
- real concurrency (`maxActive >= 3`);
- dependent action ordering and parent-only execution;
- create task exactly once across re-drive;
- pause aborts read-only work and resume reuses the completed worker;
- cancel prevents further model work and writes;
- publication waits for approval;
- an approved publication is verified on the record before the step completes, and a
  duplicate reconciliation never re-runs the tool;
- an approval that ran but did not read back fails truthfully;
- rejection and cancellation stop the run truthfully and apply nothing;
- a rejection for an action that had already applied records the publication;
- restart recovery reconciles a waiting run against the persisted publication, while a
  genuine pending request keeps waiting;
- a frozen-project refusal ends the run `failed`;
- a failed worker withholds every action even when a partial synthesis is available;\n- every worker inventing references fails with no synthesis;
- restart recovery (completed reuse, read-only retry, write never retried);
- serialise/load + tampered plan rejection;
- synthesis cannot smuggle a project id or an unknown step.

### Native (WebView2, real binary, isolated DB, deterministic fake provider)

`.e2e-tauri/atlas-jarvis-phase-b.mjs` drives the real chat control, the real
`start_jarvis_workflow` tool, the real executor and real SQLite. It asserts
scenarios A–N from the Phase B brief, including measured concurrent model calls,
parallel elapsed time, worker prompt isolation, restart/resume, the approval lifecycle
(waiting → approve → verified completion; rejection; cancel while waiting; restart while
waiting; duplicate callback safety), frozen project and worker failure. Every approval
scenario uses a fresh, unpublished document so an approve/reject decision is unambiguous.

**Measured results are recorded in the release report for the built binary**
(`docs/ATLAS_JARVIS_PHASE_B_RELEASE.md`) after the acceptance run. No number in
this document is inferred.

### Live provider (installed v3.79.34, isolated DB, DeepSeek Direct)

`.e2e-tauri/atlas-jarvis-live-deepseek.mjs` ran ONE read-only workflow with three
independent meeting-minute documents, live workers and a live parent synthesis. The
synthetic ground truth and the full evidence are in
[ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md).

- **Provider route:** 3/3 intended workers used `https://api.deepseek.com/chat/completions`
  (HTTP 200, `deepseek-flash`); run steps and the AI ledger agree; the deterministic
  chat trigger's fake endpoint recorded 0 worker/synthesis requests; 0 OpenRouter,
  Gemini or unknown-host requests.
- **Concurrency:** peak **3** concurrent worker requests. The three primary calls
  total **36.596 s** of app-measured work in a **14.660 s** wall span
  (**2.496×**, fair end-to-end); header-only ratio 3.000. One a3 retry ran
  sequentially and is not counted as a fourth worker.
- **Budget:** **5** DeepSeek completion requests; **9,698** input / **11,423**
  completion tokens (4,138 reasoning); estimated **$0.01661** (actual invoice not
  available; the app's estimate is conservative by ~$0.00038 because the retry's
  1,280 cache-hit tokens were priced as a miss).
- **Quality:** 25 validated findings, 29 references verified / 0 rejected,
  **15/15** expected findings, **2/2** planted contradictions, **4/4** follow-up
  actions, **6/6** synthesis coverage.
- **Isolation:** production DB and WAL byte-identical; production WebView2 profile
  had zero writes at or after the run start; all isolated register counts unchanged;
  zero action steps; the decoy project never reached a worker.
- **One retry:** the first a3/M3 reply was truncated mid-JSON after 1,533 reasoning
  tokens consumed the shared completion budget. The bounded second attempt parsed and
  was used. See §11.12; the correction is implemented in v3.79.35, which was live-measured
  separately (see below and §12) and is now installed and first-launch accepted (2026-10-23).

**Verdict:** infrastructure PASS; model quality PASS; overall PASS. This is the
builder's live acceptance from stored evidence, not an independent certification.

---

## 11. Known limitations

1. **No automatic proactive trigger is wired.** The integration point exists
   (`proposeJarvisWorkflow` / `proposeWorkflow`), but no watcher calls it in this
   release. A future trigger can only propose a paused run.
2. **Cloud workers remain the installed/default fleet.** Explicit Local refuses
   the cloud fleet. A development-only read-only local transport exists in the
   working tree (2026-10-24); it is explicit, plans no actions, and is not part
   of installed v3.79.36. It has not been accepted against a live production
   llama-server in this pass.
3. **Concurrent publication is adjacent, not general.** The only action prepared
   to depend on another action is a publication following a creation in the same
   run. Create-then-edit in one run is not supported; revise as a second run.
4. **No workflow-level rollback.** A failed later action does not undo an earlier
   applied action. Each action is independently read back and reported.
5. **A resumed run re-runs an interrupted synthesis** (one bounded model call).
   That is deliberate: a partial synthesis was never stored as complete.
6. **A failed worker withholds every action.** The partial synthesis is still
   shown as information, but incomplete evidence never causes a write.
7. **The provider request is not streamed.** Correctness over latency; the panel
   shows running state from the step record.
8. **Approval resolution depends on the persisted publication record.** The engine verifies a
   publication by document revision and creation time, not by the executor's prose. If that
   record cannot be read (for example the artifact was deleted), the run fails truthfully
   instead of completing; a person must inspect it. A run created before this corrective build
   has no target-revision/timestamp hint, so its reconciliation falls back to any publication
   of the same revision — there are no such installed runs in this release line, but the
   fallback is recorded rather than hidden.
9. **The run list is bounded at 20** and stored as one document; very large
   historical run archives are not kept.
10. **No new SQLite table.** This is a deliberate constraint, not an omission:
    `app_state` is backed up and restored, and the live database is not migrated.
11. **Native timeout recovery is unit-tested, not exercised as a 90-second
    native wait.** The harness exercises provider failure and process restart.
12. **The worker completion budget is shared with reasoning tokens on a reasoning
    route.** In the live acceptance, one a3 attempt spent 1,533 of 2,624 completion
    tokens on reasoning and was cut off mid-JSON; the engine's bounded retry parsed
    and completed the step. This is a reliability limitation, not a workflow
   failure. **Corrected and verified in v3.79.35 (installed 2026-10-23; first
   launch PASS):** pure extraction asks for thinking disabled where the route supports
   it, the visible JSON allowance is 2,400 (reasoning reserve on top), and a
   truncation retry is bounded and explicitly classified. On the v3.79.35 final build
   the same three-document workflow produced **0 truncated attempts, 0 retries, 0
   parse failures** and every `finish_reason: stop`, with 15/15 ground truth
   preserved. v3.79.35 is the installed build; v3.79.34 remains historical.
13. **Live measurement limits.** The DeepSeek Direct API returned tokens and the
    model id, not an invoice amount, so the cost is an estimate. The harness proves
    client-side concurrent requests, not provider-side queueing, and it did not run
    a sequential control; the 2.496× (v3.79.34) and 2.70× (v3.79.35) figures are
    arithmetic comparisons of measured durations. Exactly one live workflow was run
    per build.
14. **The reasoning policy is a floor, not a guarantee.** A route that exposes no
    effort control (Gemini Direct, a custom endpoint) ignores the worker's signals;
    the worker records `reasoningMode: null` and runs exactly as before. A route
    that *claims* a control but rejects the documented field still fails with the
    provider's own error after the bounded retry — the app does not invent a second
    request shape to guess around it.

---

## 12. Version history and roadmap

- **3.79.30** — Phase 0 human approval, minutes edit, readiness tools.
- **3.79.31** — DeepSeek Direct native tools and adaptive reasoning.
- **3.79.32** — document reasoning band.
- **3.79.33** — autonomy safety foundation and verified auto-pause.
- **3.79.34** — Phase B: unified multi-worker engine, durable supervised
  workflows, worker reference verification, parent-only execution, progress
  surface, native acceptance. Rebuilt after the corrective approval-state fix:
  an approved action is verified on the project record before the step completes;
  rejection, cancellation, restart and duplicate callbacks are truthful and
  idempotent.
- **2026-10-23 — live DeepSeek Direct three-worker acceptance PASS** on the
  installed v3.79.34 build: 3/3 workers on `deepseek-flash`, peak 3 concurrent,
  2.496× fair end-to-end, $0.01661 estimated, 15/15 ground truth, 2/2
  contradictions, 6/6 synthesis coverage, no production writes. One bounded
  retry and the §11.12 reliability limitation are recorded. Phase C is now
  unblocked for its planned paused-proposal scope.
- **3.79.35 (installed 2026-10-23; first launch PASS)** — worker structured-output
  reliability: task-aware worker reasoning (extraction thinking-off where
  supported, analysis and synthesis unchanged), a 2,400-token visible JSON
  budget with the reasoning reserve on top, truncation classification by
  `finish_reason`/unclosed JSON, one bounded escalation retry with a compact
  instruction, and per-step recording of `reasoningMode` / `reasoningTokens` /
  `parseFailures` / `truncatedAttempts` / `retries`.
  - Native: release build 3.79.35 (`gunnars-notebook.exe` 27,443,905 bytes, SHA-256
    `06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA`; NSIS
    9,377,113 bytes, SHA-256
    `D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02`); smoke and
    phase-b A–N passed on the built binary.
  - Live (same synthetic ground truth, real DeepSeek Direct, isolated DB): 3/3 workers
    with `thinking: {type:'disabled'}` / no `reasoning_effort` / `max_tokens` 2,400;
    synthesis unchanged (`enabled`, `low`, 3,224); 4 requests, 0 retries, 0 truncated
    attempts, 0 parse failures, all `finish_reason: stop`; 7,922 input / 4,942 output
    (576 reasoning, all synthesis); estimated **$0.008300**; 19.8 s workflow wall;
    2.70× fair end-to-end; 15/15 findings, 2/2 contradictions, 4/4 actions, 6/6
    coverage; production DB/profile untouched.
  - First launch (installed binary, 2026-10-23): schema v42 unchanged; project/register/
    document/Work Product/settings counts unchanged; proactive OFF; Playbooks quarantined;
    no workflow started. Installed exe 27,443,905 bytes / SHA-256
    `1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`.
  - Separate runs, not simultaneous: v3.79.34 was 5 requests / $0.01661 / 53.4 s with
    one truncated extraction attempt. v3.79.35 is installed and first-launch accepted;
    it is not pushed. Full record:
    [`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md).
- **Phase C (not implemented)** — the remaining roadmap: a proactive trigger that
  calls `proposeJarvisWorkflow` (a paused proposal only), broader action
  composition, and optional run history archival. No Phase C code exists in this
  build. Phase C may proceed; the §11.12 correction is installed and confirmed by
  the final v3.79.35 live run before unattended document creation.
  **The read-only architecture audit and the milestone plan are now recorded in
  [ATLAS_JARVIS_PHASE_C.md](ATLAS_JARVIS_PHASE_C.md) — marked PLANNED, not
  implemented.** It also records the findings to close before a live trigger is wired:
  threshold-triggered Playbooks are not covered by the automatic-execution quarantine,
  `playbook` is outside the human-approval origin policy, and Playbook step approvals
  use a second, in-memory approval surface. The threshold/approval findings are now a
  **P0 M0 safety hotfix that must ship before M1**. The read-only offline/local-AI
  audit, model/runtime assessment and benchmark contract are in
  [ATLAS_OFFLINE_CAPABILITY_AUDIT.md](ATLAS_OFFLINE_CAPABILITY_AUDIT.md).
- **2026-10-24 (development working tree, not installed) — offline read-only
  transport foundation.** A bounded `cloud | local` worker transport, a dedicated
  loopback llama.cpp command pair, explicit user-selected offline mode, zero
  planned actions, persisted per-run call/token budgets, sequential local
  execution, transport/parse/evidence stage accounting, and a deterministic
  app-composed summary. The Phase B cloud path is the default and unchanged.
  Full contract and limitations:
  [ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md](ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md).

---

## Offline JARVIS P0/P1 security remediation (development working tree, 2026-10-24)

**Installed production remains v3.79.36. Not installed, not launched, not pushed.**
The offline JARVIS local transport at `9bd8b8c8319c8097faf003edcb8a2dd86b587755` received an
independent **FAIL — REMEDIATION REQUIRED** review (1 BLOCKER, 4 HIGH, 4 MEDIUM, plus LOW
corrections). The remediation is implemented in the working tree; it has **not** been
independently re-reviewed, native-accepted or installed.

What changed, and what must not be undone:

- **Structured loopback boundary.** `commands/jarvis_local.rs` parses the endpoint with
  `reqwest::Url`: HTTP only, exact `127.0.0.1` / `[::1]` / validated `localhost` (normalised to
  `127.0.0.1`), no userinfo, query, fragment or path beyond `/`, configured port only. The client
  uses `redirect(Policy::none())` and `no_proxy()`; request and response bodies are byte-bounded.
  A redirected POST is never forwarded.
- **Pinned identity.** The expected model is pinned to `qwen3.5:4b` /
  `Qwen3.5-4B-Q4_K_M.gguf`; matching is exact (no substring, no legacy fallback).
  `buildVerified: null` is a REFUSAL. The preflight identity and the chat-response model must
  agree. `/props` is self-reported: this is configuration agreement, not cryptographic
  authentication.
- **Offline intent is durable and non-downgradable.** A run persists its originating intent and
  a consistency digest. Any local marker (including the goal's own offline wording) keeps the run
  local; load, resume, each drive iteration and every worker revalidate it. Conflicting, missing
  or edited state fails closed. `app_state` is not authenticated: a full record rewrite cannot be
  detected, and this is documented rather than claimed tamper-proof.
- **Goal/project authority is the user's, not the model's.** `start_jarvis_workflow` requires an
  explicit JARVIS marker in the user's own turn; a model-supplied goal cannot add a write, and a
  model-supplied project cannot create or conflict with the app-resolved scope.
- **Evidence and truthfulness.** A verified finding requires a quote that is present in the
  supplied source and is meaningful (not a bare id or one word). Completion claims are scanned in
  the claim, summary, contradictions and uncertainties. The output says
  **“Reference-validated — model-authored”**; quote presence is not semantic entailment.
- **Project-scoped documents.** Document text is read only when the document belongs to a
  knowledge base linked to the resolved project; no project means no document text.
- **Coverage disclosure.** The run persists and renders potentially relevant / retrieved /
  supplied / omitted counts, the collector and per-worker caps, the clipping limit, and a PARTIAL
  flag; an unestablished total is reported as UNKNOWN.
- **Cancellation and accounting.** A request id cancels the Rust HTTP request; the shared
  llama-server is never killed or restarted. Attempts (including failures/timeouts) are counted
  and checkpointed, so repeated resumes cannot bypass the local ceiling. Request/response bytes,
  messages, findings, evidence and quotes are bounded; measured and estimated tokens are
  recorded separately.
- **No global offline mode.** Explicit Offline JARVIS is still selected only by the user's own
  words; ordinary chat routing is unchanged.

Evidence: `docs/ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md` (matrix, test counts, limitations and
the preserved FAIL verdict). Native acceptance and a live `/props` build check remain **NOT RUN**.

---

## Offline JARVIS third-gate remediation (development tree, 2026-10-24)

**Installed release remains v3.79.36.** The offline JARVIS read-only transport and
the Phase A/B control plane were remediated after a second independent
**FAIL - REMEDIATION REQUIRED** review (N1-N9). This is development-tree work:
**not installed, not launched, not native-accepted, not pushed and not
production-certified.**

- N1: the exact production model path
  `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` is now required and
  normalised; a basename, traversal, encoded separators, alternate filename or
  legacy name is refused.
- N2: a structural instruction/content boundary means pasted or quoted material
  never authorises a runtime, project, document operation, task or action.
- N3/N4: every loaded run is reconciled against its validated plan; restored
  write-capable runs fail closed with `reauthorization-required`, and restored
  read-only cloud runs require a fresh explicit re-authorisation.
- N5/N7: stored evidence is revalidated against its sources, local synthesis and
  coverage are recomputed, and unread documents are disclosed rather than counted
  as supplied evidence.
- N6: a worker deadline is `local_timeout`; operator cancellation remains
  `cancelled`.
- N8: `samhliða greiningu`, `analyze ... in parallel` and
  `analyze ... separately` are accepted, but not from pasted content.
- N9: stored actions/stages/text are bounded, usage is recomputed conservatively,
  the 16,000-token local ceiling is enforced, malformed and oversized responses
  have distinct codes, and the UI says "Matched runtime identity
  (server-reported)".

Evidence and the per-finding matrix:
[`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).
Both independent FAIL reports are preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md)
and
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).

Gates for this development pass: `npx tsc --noEmit` 0 errors; full TypeScript
unit suite **7,382 passed / 22 skipped / 0 failed** (424 files); full Rust suite
**569 passed / 0 failed / 10 ignored**; ESLint 0 errors; native and live
provider 'props' acceptance **NOT RUN**. No installer, application launch,
Settings mutation, credential/DPAPI operation, model download, cloud AI call or
Git push was performed.

---

## Fourth-gate targeted remediation (development tree, 2026-10-24)

**Installed production remains v3.79.36. This work is NOT installed, launched,
native-accepted, live-provider accepted or pushed. No independent review PASS is
claimed.**

The third review's Notebook prompt-authority BLOCKER and restored-state findings
are addressed in
[`ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md).
Verdict preserved verbatim:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md).

- The trusted surface supplies the operator message separately; document text
  is never authority. A legacy composed prompt is no-write and cannot start
  JARVIS.
- Restored synthesis applies the live completion-claim rule.
- Restored writes are credited only from durable `agent_action_log`
  attestations, never from editable `app_state`, an existing publication or an
  existing artifact.
- Usage is `max(stored, summed steps)`, clamped and never lowered; untrusted
  consumption stops automatic continuation.
- Run, plan and source project scope must agree before a provider request.
- Gates for this pass: tsc 0; renderer 7,400 passed / 22 skipped; Rust 570 passed
  / 10 ignored; ESLint 0 errors; lint:ps1 19 clean; fourth-gate suite 18/18.
  Native, live-provider and installer acceptance NOT RUN. No production
  DB/Settings/credential/DPAPI/model/cloud operation and no push.

---

## Fifth-gate targeted authority and restore fixes (development tree, 2026-10-24)

**Installed production remains v3.79.36. This work is NOT installed, launched,
native-accepted, live-provider accepted or pushed. No independent review PASS is
claimed.**

The fourth review's three authority-provenance BLOCKERS and one HIGH restored
action-attribution defect are addressed in
[`ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md).
Verdict preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md).

- A trusted typed turn is never reparsed; only a conservative instruction half
  classifies, starts JARVIS, resolves rows or authorises a write.
- Global Atlas keeps the vision description in the prompt; `userMessage` is the
  typed operator instruction.
- Notebook Extract Tasks is a typed `extract_tasks` operation bound to the
  trusted selected project; the analysis is untrusted prompt data and grants /
  envelope are narrowed to `create`/`task`.
- Every restored completed action step requires exactly one applied record with a
  matching durable attestation; `actions: []` fails the run and withholds
  synthesis.
- Plan/run project identity must agree in both directions; project-labelled
  sources with no run project fail before a provider call.
- `JarvisEngine.start` requires `userMessageTrusted === true`.
- `agent_action_log` is not authenticated; JARVIS attestations are exempt from
  the generic newest-1000 trim by id prefix. No migration or DPAPI operation was
  added.
- Gates for this pass: tsc 0; renderer 7,426 passed / 22 skipped / 0 failed (442
  files); Rust 571 passed / 0 failed / 10 ignored; ESLint 0 errors; lint:ps1 19
  clean; fifth-gate authority 22/22 and UI provenance 4/4. Native, live-provider
  and installer acceptance NOT RUN. No production DB/Settings/credential/DPAPI/
  model/cloud operation and no push.

---

## Sixth-gate H1/H2/M1 fixes (development tree, 2026-10-24)

The fifth independent review returned **FAIL — REMEDIATION REQUIRED** (two HIGH,
one MEDIUM). Full record:
[`ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md).
Verdict preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).

- Notebook Extract Tasks binds the SELECTED canonical project in the typed
  operation; another id or a display name is refused before the executor, and
  only `create_task` is possible.
- Icelandic email labels plus a fail-closed embedded-directive rule stop pasted
  `JARVIS:` content from starting a workflow or authorising a write.
- Restored runs are invisible until all attribution/integrity checks finish;
  `get`/`list`/subscribers never see a temporary `completed/applied` state.
- Gates: tsc 0; renderer 7,447 passed / 22 skipped / 0 failed (430 files passed);
  Rust 571 passed / 0 failed / 10 ignored; ESLint 0 errors; lint:ps1 19 clean;
  H1 9/9, H2 8/8, M1 4/4. Native, live-provider and installer acceptance NOT RUN.

### Update 2026-10-24 — final H2 write authority (development tree)

A focused H1/H2/M1 review kept H2 at HIGH after reproducing five bypasses
(`Sendandi:`, colon-less `Frá`, `**Frá:**`, greeting, `Gerðu samantekt`). The
working tree now requires an explicit JARVIS directive at the **lead** of the
operator's authoritative instruction, requesting a mutation, before a workflow
may plan or execute a write. `jarvisWriteAuthority()`
(`src/renderer/lib/jarvis/writeInstructionLead.ts`) is the ONE decision used by
the controller, `authorizeJarvisToolStart` and `JarvisEngine.start`; a later
clause or pasted content can never widen it. `instructionBoundary.ts` recognises
the ordinary Icelandic/English headers (colon and colon-less), Markdown emphasis,
Unicode/case/whitespace variants, and analysis/greeting prefaces. This is a
deterministic heuristic that fails closed for writes, **not proof of operator
intent**. A typed `extract_tasks` operation now takes precedence over unrelated
continuity, and an unexpected restore exception withholds all unverified runs.
Evidence and limitations:
[`ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md).
Gates: tsc 0; renderer 7,497 passed / 22 skipped / 0 failed; Rust 571 passed / 0
failed / 10 ignored; focused H2 46/46, H1 3/3, M1 1/1. Native and live acceptance
NOT RUN.
---

## Shared write-authority boundary for ordinary Atlas chat (development tree, 2026-10-25)

**Installed production remains v3.79.36. Not installed, launched, native-accepted,
live-provider accepted or pushed. No independent PASS is claimed.**

The last reachable HIGH from the `96aeb152` verification is fixed: ordinary Atlas chat could
authorize and execute a write while `instructionBoundary.writesAllowed === false`. Only the JARVIS
path had consumed that refusal; the chat controller re-derived grants, the write envelope, the turn
policy, direct CRUD, confirmations, autopilot and document grants from the same text.

`atlasRuntime/instructionWriteGate.ts` is now the ONE carrier of the boundary's decision,
computed once per turn and applied to every ordinary-chat mutation path (including the legacy
`processRequest` and `deriveTurnWriteAuthority`, which re-runs the boundary itself). A denied
turn produces zero grants, `writeEnvelope.noWrite = true`, project writes denied, no direct CRUD,
no confirmation, no autopilot mutation, no document grant and no JARVIS action plan. Legitimate
direct writes, Notebook Extract Tasks, read-only JARVIS analysis, explicit JARVIS writes at the
instruction lead, summarisation and the existing bound approval path are unchanged.

`buildJarvisPlan` now requires `writesAuthorized === true` (omission is not consent), and
`JarvisWorkflowPanel` states truthfully when saved workflow history could not be verified, without
a false completed status, raw error text or an "undone" implication.

The textual boundary is a **deterministic heuristic, not proof of operator intent**; its refusal is
now binding downstream.

Evidence: [`ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`](ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md).
Gates: tsc 0; full renderer 7,524 passed / 22 skipped / 0 failed (437 files passed, 15 skipped);
Rust 571 passed / 0 failed / 10 ignored; ESLint 0 errors; `lint:ps1` 19 clean. Native WebView2 and
live-provider acceptance **NOT RUN**.
---

## Grounded current-state claims (local commit, 2026-11-03)

**Installed production remains v3.79.38-rc.1. Not installed, launched, live-provider accepted or
pushed.**

A JARVIS/Atlas turn must not state that a Mission, Watch, task or pending approval does not exist
without the application's own current read. This is a **read-side** claim rule, separate from the
completed-change verifier (`wasApplied()` / `fabricated` / `announcedOnly` / `unattempted`), which is
unchanged.

- `atlasRuntime/stateQuestion.ts` recognises a current-state existence question, the commitment
  family the user named, and an absence claim (hedges and past-tense actions excluded).
- `assistant/stateEvidence.ts` reads the **existing** sources — `scheduled_intent_list` for
  Missions/Watches/reminders, `task:list` for tasks, `atlas_proposal_list` for PENDING approvals —
  under the conversation's own project binding. A different project's records are never evidence.
  “This project” with no binding returns `ok:false, scope:'unknown'`; an UNVERIFIED project scope
  fails closed the same way; a failed read is `ok:false`, never an empty list.
- The verified block enters the ONE ContextBundle as `canonical_state`, project-scoped on a project
  turn and explicitly `global` on a portfolio turn (the dashboard defect fixed in this pass); the
  ONE claim checker (`checkTurnClaim`) adds `stateAbsence` and appends a correction that names the
  real records, or says absence was not proven. A successful empty read stands.
- `list_reminders` is the read tool for Missions/Watches/reminders; it must be used before claiming
  none exist. Its description now says so.
- No JARVIS worker, parent action, approval path, write authority or Playbook behaviour changed. No
  new autonomous behaviour was enabled.

Evidence: fixture-native 51/51 (binary `7D193BAF…CB1BB`) including ambiguous “this project” (EN/IS),
explicit project scope, a real failed read + recovery and portfolio prompt-time evidence; the
existing cloud-consent harness 45/45 on the same binary. Full record:
`docs/acceptance-evidence/2026-11-03-grounded-state-answers/REPORT.md`.
