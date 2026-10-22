# Atlas JARVIS — Phase B: unified multi-worker engine and durable supervised workflows

**Version:** 3.79.34 (**installed 2026-10-22; first launch PASS**). This document describes the
corrective build that closed the approval-state gap found by the first native acceptance run.
**Status:** committed locally (`796d44e`, with the preflight documentation baseline at
`192adce` and docs-only `940b1f7` / `ce8450d`); installed through the accepted controlled
current-user NSIS installation and launched once through the existing Start Menu shortcut.
**Not pushed**; release publication is the local `release-archive/v3.79.34/`. Live multi-worker
provider performance remains unverified, and Phase C is unimplemented.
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
  service with its normal fallback chain is used.
- An explicit **Local** install refuses JARVIS with a reason, rather than spending
  cloud credit behind the operator's back. Hybrid/cloud works.
- Concurrency is capped at three. Local inference is never used for the worker
  fleet.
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

---

## 11. Known limitations

1. **No automatic proactive trigger is wired.** The integration point exists
   (`proposeJarvisWorkflow` / `proposeWorkflow`), but no watcher calls it in this
   release. A future trigger can only propose a paused run.
2. **Workers are cloud-only.** Explicit Local refuses; there is no local worker
   fleet.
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
- **Phase C (not implemented)** — the remaining roadmap: a proactive trigger that
  calls `proposeJarvisWorkflow` (a paused proposal only), broader action
  composition, and optional run history archival. No Phase C code exists in this
  build.
