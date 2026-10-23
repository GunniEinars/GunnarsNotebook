# Atlas v3.79.36 — Phase C M0 Playbook automatic-execution safety hotfix

**Status: M0 IMPLEMENTED, INSTALLED AND FIRST-LAUNCH ACCEPTED (2026-10-23) — FIRST LAUNCH PASS.**
The installed Personal Pilot is **v3.79.36** (27,451,415 bytes, SHA-256
`49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`). This release grants nothing
and lifts no quarantine; automatic Playbook execution remains quarantined. No production Settings,
credentials, `.encryption_salt`, DPAPI state, database or monitoring state were changed beyond the
normal conversation/telemetry rows of one read-only Atlas turn. First-launch record:
[`GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md).

- Date: 2026-10-23
- Base: v3.79.35 installed build (`5751475` + documentation)
- Scope: Phase C M0 (confirmed P0 safety defect) plus the approval hardening M2 already specified
  for the same boundary
- Installed: one controlled current-user NSIS installation, then one launch through the existing
  Start Menu shortcut; schema 42 unchanged, every business register byte-identical, proactive
  monitoring OFF, `7 of 7` built-in Playbooks visible, no Playbook execution or tool write
- Not done: Phase C M1, local-model upgrade, proactive activation, automatic Playbook execution

---

## 1. Confirmed defect

The independent Phase C and offline audits found two reachable safety defects in v3.79.35:

1. **The threshold path bypassed the quarantine.** `evaluateThresholds()` called
   `executePlaybook()` directly. It was invoked fire-and-forget from the autonomous loop
   (`AutonomousAgent.ts`) and received no cancellation token. The scheduler, scheduled checks,
   event and timer paths checked the quarantine; the threshold path did not. With proactive
   monitoring ON, a threshold playbook could execute tool calls — including register creates and
   the gated delete/publish class — while the Playbooks page stated that nothing ran in the
   background unless started.
2. **The Playbook origin was outside the human-approval policy.** Playbook tool calls carried
   `subsystem: 'playbook'`, which `originRequiresHumanApproval()` did not include, and they
   bypassed the loop's `APPROVAL_REQUIRED_TOOLS` policy. A playbook could create a register row,
   delete a record, publish a document or write a file with no card.

A third, latent defect was recorded rather than trusted: the Playbook's own approval queue is an
in-memory workflow pause, not a durable authorization. It cannot survive a restart.

---

## 2. What changed

| File | Change |
|---|---|
| `src/renderer/lib/playbooks/automaticExecutionGate.ts` (new) | ONE pure, fail-closed decision: trigger provenance, cancellation, quarantine, the SHARED `decideAutonomyStart()` decision (hydration, test-provider suppression, master switch) and runtime status (`running`/`auto-paused`/`manual-paused`/`cancelling`). Missing trigger, absent runtime provider and a stopped/disabled provider all deny. A typed `AutomaticPlaybookRefusedError` carries one shared `Nothing was changed.` contract. The runtime-status provider is registered by `AutonomousAgent` at start and cleared at stop. |
| `src/renderer/lib/playbooks/PlaybookEngine.ts` | `startScheduler`, `runScheduledChecks`, `onEvent`, `onTimerEvent`, `evaluateThresholds`, `executePlaybook`, `executeStep`, `executeToolCall` and `resumeExecution` all consult the gate. `executePlaybook` refuses before `startExecution`; a missing trigger is never `manual`. Threshold work is cancellation-aware between playbooks and at the tool boundary; an in-flight `playbook:project` set prevents duplicate concurrent runs. **Scaffold steps are refused before any session or register write** — a bulk scaffold cannot be bound to one durable card. A durable-approval tool step pauses the run (`paused`) with the approval id; a verified completion continues AFTER that step, never re-runs it. A resumed in-memory approval continues from the verified pending step. Cancel/reject/stop withdraw every in-memory and durable approval. Cancellation inside a tool call settles as `cancelled`, not `failed`, and a cancel that lands during an awaited step is re-read before any `completed`/`failed`/`paused` write. The resumed context is persisted so `{{steps.*}}` values survive an in-memory approval; an unresolved template refuses before the tool boundary; approval-gated sub-steps inside `parallel`/`loop` are refused. The stale constructor-snapshot read was replaced with a live-store read. |
| `src/renderer/lib/playbooks/approvalBridge.ts` (new) | One-way notification from `executeApprovedAction`/`ApprovalCard` into the engine. It executes nothing; the engine verifies the live paused execution and the exact step before continuing. Duplicate callbacks, rejection, cancellation and restart find no continuation. |
| `src/renderer/lib/playbooks/types.ts` | `PlaybookContext.cancellation`, `StepResult.approvalId` and `StepResult.cancelled`. |
| `src/renderer/lib/playbooks/index.ts` | **Built-ins are now STATIC imports.** The previous runtime-variable `import(/* @vite-ignore */ path)` emitted no chunks, so every built-in failed at boot in the packaged app and the Playbooks page was empty. It also calls `engine.initialize()`, wiring the event/timer ingress that had existed only in tests. |
| `src/renderer/lib/humanApproval.ts` | `'playbook'` added to `originRequiresHumanApproval()`; new shared `requiresBoundHumanApproval()` is used by BOTH `ApprovalCard` and `executeApprovedAction`. **Every Playbook TOOL write** is non-editable, argument-bound and one-shot, derived from the ONE `isWriteOperationName()` predicate (not a hand-list, so `create_interface`, `create_deliverable`, `create_contact`, `add_bidder`, `apply_workflow_proposals`, `analyze_and_create_tasks` are covered). A `sync_calendar` preview remains exempt. |
| `src/renderer/lib/toolExecutor.ts` | The human-approval gate calls the shared origin-aware predicate. A Playbook card is tagged `goalId: playbook:<executionId>` and its approval de-duplication is scoped to `(execution, step)`; delete, publication, folder mutation and a writing `sync_calendar` remain covered. |
| `src/renderer/pages/CatchUp.tsx` | Approve/Dismiss now call `approveStep`/`rejectStep`. It can no longer call `resumeExecution` without the verified step and restart at 0. |
| `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` | Registers the runtime-status provider on start, clears it on stop; passes the cycle cancellation token to `evaluateThresholds` and reports a rejection via `appWarn`. |
| `src/renderer/store/useAutonomousAgentStore.ts` | Boot discards a durable card tagged `playbook:` — the in-memory run it belongs to cannot survive a restart, so the card must not execute a write for a dead run. Chat, loop and JARVIS cards are untouched. |
| `src/renderer/lib/eventBus.ts` | `playbook:waiting_approval` is a declared app event. |
| Tests | New `playbookQuarantine.test.ts` (31), `playbookApproval.test.ts` (7) and `playbookResume.test.ts` (16); `autonomySafety.test.ts` guard updated to the one gate; `successClaimInvariant.test.ts` now supplies the explicit `trigger: 'manual'` and uses the new write-gate reality. |
| Version | `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` → **3.79.36** (candidate only). |

### Corrective pass after the native run and second independent review

The first final build ran the new native harness and it failed at the first gate: **the packaged
Playbooks page had no built-in definitions.** `playbooks/index.ts` registered them through a
runtime-variable `import(/* @vite-ignore */ path)`; Rollup cannot see that specifier, emitted no
chunks, and every built-in failed at boot in production (the page was empty). Fixed with **static
imports**; `initializePlaybookEngine()` now also calls `engine.initialize()`, so the event/timer
ingress that had only ever existed in tests is actually wired (the gate still refuses every
automatic trigger).

The second review also found and this candidate fixes:

- **Every Playbook TOOL write** — not just the loop's short list — now raises the bound/one-shot card,
  derived from `isWriteOperationName()` so `create_interface`, `create_deliverable`,
  `create_contact`, `add_bidder`, `apply_workflow_proposals` and `analyze_and_create_tasks` cannot
  slip through. `sync_calendar` previews remain exempt.
- The resumed context is **persisted** with the execution, so `{{steps.*}}` values produced after an
  in-memory approval survive a later durable card.
- A cancel that lands **while a step is awaited** is re-read before writing `completed`/`failed`/
  `paused`; a step cancelled in flight settles `cancelled`.
- An **unresolved template** refuses before the tool boundary instead of writing a literal
  placeholder; embedded templates interpolate.
- **Approval-gated sub-steps inside `parallel`/`loop`** are refused before execution; a refused
  automatic step withdraws the card the executor persisted.
- The Playbooks cancel control targets a **live** execution, not merely the newest one, and the
  quarantine copy now names threshold triggers too.

A third focused review of the corrected source found four further issues, fixed here:

- The `catch` path now re-reads the live execution before writing `failed`, so a **throwing step**
  cancelled in flight settles `cancelled` (the success path already did; the test now covers the
  rejection path too).
- The unresolved-template check walks the **whole argument tree** and both brace forms, so a nested
  `{ metadata: { title: "{{steps.x.y}}" } }` cannot become a literal write.
- The boot discard uses a **process-start boundary** (`requestedAt < BOOT_AT`) and **merges** the
  read result into the store, so a card created while the load is in flight is never deleted.
- `cancelExecution`/`approveStep`/`rejectStep` return a boolean and the Playbooks UI toasts only on
  a real state change. Every card is now a bound, one-shot write, so edit-before-approve is retired
  (documented as a deliberate consequence).

A final independent adversarial review of the whole change set found four further issues, fixed
here and re-built:

- **A stale Playbook card could still execute its write.** The engine verified liveness before
  CONTINUING a run, but the card's execution path (`executeApprovedAction`) did not, so a card that
  survived a cancellation, rejection, restart or consumed approval could still run its tool once.
  `ApprovalCard` and the Telegram result path now pass the request's `goalId`, and
  `executeApprovedAction` refuses a `playbook:`-owned card unless the engine's
  `isPlaybookApprovalLive(approvalId)` reports a paused execution still waiting on that exact step.
  The validator is registered/cleared with the engine; absent or throwing reads as NOT live.
- **A run stopped at the step cap was reported as `completed`.** `runExecution` broke at
  `maxStepsPerExecution` and then fell through to `completed`, a false success: earlier steps may
  have applied while the remainder never ran. It now settles `failed` with the remaining-step count.
- **`brief_update` was an indirect, unapproved automatic mutation.** It only changes the transient
  living-brief projection (not a durable row), so it cannot carry a durable card. Automatic
  execution now refuses it; a manual Run Now is lifecycle-checked on the real project and awaits
  the asynchronous meeting update before reporting the step complete.
- **`rejectStep` could leave a stale approval on a terminal run.** If the execution had already
  completed, `cancelExecution` returned false and the approval was not removed. Rejection now
  removes that approval in every case and reports the stale-run outcome truthfully.

**Unchanged:** `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true`; no automatic Playbook was run;
no new timer, scheduler, approval system, memory store or executor; manual Run Now and approved
continuations remain allowed; project lifecycle, mutation authority, `wasApplied` and the durable
`agent_approvals` queue are untouched.

---

## 3. Threat model / guarantees

- A trigger other than the literal `manual` is automatic. Automatic execution requires ALL of:
  quarantine lifted, settings readable, no test-provider override, master switch ON, runtime
  `running`, trigger present, cancellation not requested. Anything unknown denies.
- A direct/internal call to `executePlaybook`, `executeStep` or `executeToolCall` without a trigger
  is refused; it cannot masquerade as a user action.
- A pause that arrives mid-run is observed between steps and immediately before a tool call. The
  loop's cancellation token reaches `toolExecutor`'s own last-moment write check.
- Every Playbook **tool write** is sensitive by origin. A tool step never executes on the model's
  call: the run pauses and raises the same durable `ApprovalCard` used by chat and the loop.
  Approval executes through the existing `executeApprovedAction` path; the Playbook path never
  mints a `HumanApprovalGrant`. The card is non-editable, argument-fingerprinted and one-shot; the
  verified completion continues AFTER the step, so the approved write never runs twice. A card for
  a run that is no longer paused on that exact step REFUSES at the execution boundary, even if the
  card row survived elsewhere.
- The in-memory Playbook approval queue is a manual workflow pause only, never authorization. Its
  resume point is the verified pending step; a cancelled/rejected run and a restart have none and
  refuse.
- Rejection from the in-app `ApprovalCard` notifies the engine and cancels the run. Playbook cards
  are delivered to the in-app approval queue only; the Telegram prompt is for the loop's own
  cards, so there is no second Playbook rejection path to reconcile.
- A Playbook durable card is tagged `playbook:<executionId>`. Boot discards only a card whose
  `requestedAt` predates the process; a card created after boot belongs to a live run and is
  merged, never replaced. The in-memory run cannot survive a restart, so its old card cannot
  write for it.
- A scaffold step is refused before any write. Bulk scaffold application stays in the project
  Notebook, where every item is reviewable.
- The living-brief step (`brief_update`) is a transient projection, not a canonical row. Automatic
  execution refuses it; a manual Run Now re-checks the resolved project's lifecycle and awaits the
  update before reporting completion. It is therefore never an unapproved background mutation.
- A run stopped at `maxStepsPerExecution` is `failed`, never `completed`. A partial run does not
  claim success.

---

## 4. Verification

### Unit / static (PASS)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` (full suite, final corrective source) | **7,294 passed / 22 skipped / 0 failed**, 421 files passed (15 skipped), `--testTimeout=60000` |
| `playbookQuarantine.test.ts` | **31/31** — every gate denial, one allowed case, zero executions under quarantine, one under an open gate, adversarial threshold register CREATE and DELETE stopped at the tool boundary and each reaching it exactly once when the gate is open, cancellation between playbooks, duplicate concurrency, mid-run close, approval-step refusal, automatic `brief_update` refusal, scaffold refusal before any write, bound-predicate/source assertions |
| `playbookApproval.test.ts` | **7/7** — `create_rfi` raises one tagged durable request and calls no write channel; `delete_task` raises the card and never reaches `task:delete`; `publish_artifact` never reaches the publisher; the autonomous origin is not double-carded; a second approval executes nothing; edited arguments refuse; a stale Playbook approval whose run is gone refuses at `executeApprovedAction` |
| `playbookResume.test.ts` | **16/16** — no re-run of earlier writes; approved action step runs once; **two write steps each pause on their own card in order**; rejection writes nothing; durable approval continues AFTER the step exactly once; repeated callback, cancellation, rejection and restart cannot continue; no verified approval refuses; lost execution refuses; **a run stopped at the 50-step cap is `failed`, not `completed`**; `{{context.*}}`/`{{steps.*}}` resolve; top-level AND nested unresolved templates refuse before the tool boundary; a cancel during an awaited step — including one that then THROWS — settles `cancelled` |
| `autonomySafety.test.ts` | **17/17** — quarantine and every entrypoint now assert the ONE gate |
| `npm run lint` | **0 errors** (4,194 standing `no-explicit-any`/unused-vars warnings) |
| `cargo test -- --skip export_bindings --test-threads=1` | **548 passed / 0 failed / 10 ignored** (the change set has no Rust source changes; this re-confirms the baseline) |
| Release build (`build.ps1`) | **PASS** — exe + NSIS installer built from the reviewed source |

The threshold tests replay the real `evaluateThresholds` entrypoint with a real registered
threshold playbook and a real store. The "allowed" case monkey-patches the private gate decision,
so the quarantine test cannot pass vacuously. No native threshold UI exists or was claimed: the
threshold route is unit/source-proven only.

**Load note.** Two earlier full-suite attempts on a machine still finishing a 21-minute Rust link
saw one 30 s timeout each in unrelated heavy import tests (`autonomySafety`,
`acceptanceIsolation`), which also cascaded one assertion. Both files pass alone (5.4 s / 7.7 s),
and the authoritative final full run above used the repo's documented accommodation for a loaded
machine (`--testTimeout=60000`) with 0 failures. This is the pre-existing timing sensitivity
recorded in `vite.config.ts`, not a failure introduced by this patch.

### Native — rebuilt final binary v3.79.36 (PASS)

All four harnesses below were re-run on the binary rebuilt **after** the final corrective pass
(not the earlier candidate).

| Harness | Result |
|---|---|
| `.e2e-tauri/smoke.mjs` | **PASS** — native boot → IPC write → SQLite → UI render, register status vocabularies, project isolation, document library, search contracts, lifecycle, coordination, commitments, deliverable issuance, onboarding |
| `.e2e-tauri/atlas-autonomy-safety.mjs` | **26/26 PASS** — proactive OFF in Settings and Dashboard, no model request while OFF, on-demand Atlas still answers, Pause cancels an in-flight cycle and prevents its write, frozen-project refusal, shared ApprovalCard for a delete, Playbooks quarantine notice, no scheduled Playbook AI request in 75 s, empty execution history, durable permissions across restart, corrupt record fails closed |
| `.e2e-tauri/atlas-jarvis-phase-b.mjs` | **40/40 PASS — ALL CHECKS PASSED** — direct vs workflow routing, three workers, measured concurrency, dependency order, source isolation, Work Product create/revise, pause/restart/reuse, cancel writes nothing, approval approve/reject/cancel/restart exactly-once, frozen project refusal, proactive OFF, operator turn not interrupting, worker failure |
| `.e2e-tauri/atlas-playbook-approval.mjs` | **17/17 PASS — ALL CHECKS PASSED** — manual RFI Management run; tagged, non-editable, resolved-target durable card; approval writes exactly once; a double-click/repeated approve does not duplicate; cancel withdraws the card and writes nothing; restart discards the pre-boot card and writes nothing; quarantine notice present |

**Build artifact (candidate only, rebuilt after the final review):**

- `gunnars-notebook.exe` — 27,451,415 bytes, SHA-256
  `746F257BA0F34DBA10E80E47A66B9B83F9EE80FBEACC9A342F1B259770F2F0C9`,
  FileVersion/ProductVersion 3.79.36
- `Gunnars Notebook_3.79.36_x64-setup.exe` — 9,386,190 bytes, SHA-256
  `4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5`

The earlier candidate hashes (`FA082A00…` / `7A624E87…`) are **obsolete** and must not be used
for this corrective build. The build was produced from the reviewed source in this report; no
source changed after it.

The verified artifacts are archived under
[`release-archive/v3.79.36/`](../release-archive/v3.79.36/RELEASE_MANIFEST.md) with re-hashed copies,
a release manifest, the artifact `SHA256SUMS.txt` and the final preflight acceptance record.
**Final release preflight PASS (2026-10-23) — ready for separate installation authorization.**
No installer was executed and no candidate was launched against production data.

---

## 5. Remaining security limitations

1. **Threshold-trigger native reachability.** No built-in Playbook uses a `threshold` trigger, and
   the Playbooks UI has no create/edit control. The threshold path is proven by unit tests replaying
   the real engine entrypoint with adversarial register CREATE/DELETE cases and by source
   assertions, not by clicking a threshold control in the built app. Scheduler/event/timer and the
   manual durable card are proven natively.
2. **The Playbook in-memory step queue remains a manual pause surface.** It is not persisted and is
   never authorization. Its resume point is the verified pending step; CatchUp calls
   `approveStep`/`rejectStep`; cancel/reject/stop withdraws it. Migrating it to
   `agent_approvals` remains Phase C M2 debt, not part of M0.
3. **Every Playbook TOOL write pauses on a card — including task/note updates.** That is
   deliberate: a Playbook is queued/unattended work, so it is held to a stricter policy than
   interactive chat. A manual Playbook containing ordinary writes therefore needs one approval per
   write; the loop and chat keep their narrower existing policy. The living-brief projection is not
   a tool write: automatic execution refuses it, and a manual run lifecycle-checks it.
4. **The quarantine is still `true`.** Turning automatic execution back on requires a separate,
   reviewed change that supplies a trustworthy scheduler and a durable approval story.
5. **A Playbook execution itself is in-memory.** Its durable card is deliberately discarded at boot
   because the run is gone; the user must start a new run. This prevents a restart executing a write
   for a dead run, at the cost of not resuming a Playbook across a restart. Cancel, rejection,
   restart, consumption and the `isPlaybookApprovalLive` execution-boundary check all invalidate a
   stale card; there is no separate wall-clock TTL for a Playbook approval (the same is true of the
   shared durable approval queue generally).
6. **Scaffold and automatic brief-update steps are unsupported.** Scaffold is refused before any
   write; the project Notebook remains the review surface for bulk application. `brief_update` is
   refused in automatic execution and is lifecycle-checked in a manual run.
7. **Edit-before-approve is retired for every card.** Because every card is now a bound, one-shot
   write authorization, the card's edit control is not rendered. This is a deliberate tightening
   (the loop's register-create cards lose their old edit affordance); the executor would refuse
   edited arguments anyway.
8. **A run that hits the 50-step cap is `failed`, not `completed`.** That is truthful but means a
   very long Playbook still cannot finish; it is a bound, not a scheduler feature.
9. **Production validation is limited to first launch.** v3.79.36 was installed and launched once
   on 2026-10-23 with proactive monitoring OFF. The Automations page showed `7 of 7` built-in
   Playbooks and `Never run` for each, no automatic execution record was created, no Playbook tool
   write occurred and no approval was raised. The only scheduled window is `0 8 * * 1-5`, which was
   not reached during the observation, so the scheduler's refusal is covered by the isolated
   `playbookQuarantine` / `autonomySafety` evidence rather than by a production 08:00 run.

---

## 6. Release readiness

| Item | State |
|---|---|
| Independent adversarial review of the whole change set | **PASS** — four further defects found and fixed; rebuilt |
| Final release preflight (2026-10-23) | **PASS** — source HEAD and artifact identity verified; installed v3.79.35 and database integrity verified; fresh rollback backup verified 0 mismatches; targeted 100/100; release archive finalized |
| Focused patch candidate built | **PASS** — final exe + NSIS installer, hashes in §4 |
| Source type-check | **PASS** — `tsc --noEmit`, 0 errors |
| Full unit suite | **PASS** — 7,294 passed / 22 skipped / 0 failed |
| Native autonomy-safety regression | **PASS** — 26/26 |
| Existing Phase A/B JARVIS native regression | **PASS** — all checks |
| Native smoke | **PASS** |
| Native Playbook approval harness | **PASS** — 17/17 |
| Threshold-trigger route | **UNIT/SOURCE ONLY** — no threshold UI exists; not claimed natively |
| Installed / launched / pushed | **INSTALLED AND FIRST-LAUNCH ACCEPTED (2026-10-23); NOT PUSHED** |
| Proactive monitoring / Playbooks automatic execution | **OFF / QUARANTINED** |
| DPAPI / `.encryption_salt` / credentials | **UNTOUCHED** |

**Verdict: M0 IMPLEMENTED, INSTALLED AND FIRST-LAUNCH ACCEPTED — FIRST LAUNCH PASS.** The
installed v3.79.36 passed every unit/static/native gate recorded above, and its first launch kept
schema 42, every business register, Settings, credentials and monitoring state unchanged: proactive
monitoring OFF, `7 of 7` Playbooks visible, all `Never run`, no execution, no tool write, no
approval. Phase C M1 and the local model upgrade remain planned and were not started.
