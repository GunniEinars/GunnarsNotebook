# Atlas JARVIS Foundation — one trustworthy autonomy control plane (v3.79.33)

This is the architecture and operator record for the Phase A autonomy-safety
foundation. It is **not** the JARVIS Multi-Worker engine. It makes the existing
Autonomous Agent, Workflow Rules, Playbooks and Atlas chat safe enough for
concurrent workers to be added later.

## 1. What was wrong

The completed autonomy audit identified four independent control-plane defects:

1. **Scheduled Playbooks ran every 60 seconds.** `PlaybookEngine.startScheduler()`
   started a 60s interval, `onTimerEvent()` ran `runScheduledChecks()`, and that
   function selected every enabled `scheduled` playbook **without reading its
   cron/`schedule` configuration**. The built-in `projectHealthCheck`,
   `submittalChase` and `weeklyDigest` (weekdays 08:00 / Monday 08:00) therefore
   executed every minute. That is background AI work nobody requested.
2. **Proactive state was duplicated.** The Settings store
   (`autonomousAgentEnabled`) and the Dashboard store (`isEnabled`) each held a
   copy. The Dashboard only synced its own toggle outward, so a change made in
   Settings could leave the Dashboard showing ON while the runtime was stopped.
3. **Cancellation was only timer clearing.** `stop()` cleared the interval and
   `pause()` set a flag, but an in-flight observe → plan → execute cycle could
   still call the model and then a tool after the user had stopped it.
4. **Workflow Rules bypassed the executor.** `ruleEngine` called
   `tauriAdapter.invoke('task:create' | 'note:create' | 'risk:create')` directly,
   with no mutation authority, lifecycle check, approval policy, audit or
   read-back.
5. **The model could manage its own permissions.** `autonomous_enable`,
   `autonomous_add_goal` and `autonomous_complete_goal` were advertised, gated
   and implemented as ordinary chat tools. `autonomous_add_goal` used the dead
   project id `global`, while the loop's portfolio wildcard is `*`.
6. **Permission settings were browser-only.** `gunnars-ai-settings` lives in
   localStorage. It is not in a backup, does not survive a reinstall, and a
   restore silently returned every permission to its default.

## 2. The control plane

```
             ┌────────────────────────────────────────────┐
Settings ───▶│ useAiSettingsStore.autonomousAgentEnabled   │◀─── Dashboard
             │  (ONE authoritative permission)             │
             └───────────────┬────────────────────────────┘
                             │ subscription
                             ▼
             ┌────────────────────────────────────────────┐
             │ decideAutonomyStart(enabled, hydration,      │
             │                    testProviderActive)       │
             └───────────────┬────────────────────────────┘
                             │ start / refuse
                             ▼
             ┌────────────────────────────────────────────┐
             │ AutonomousAgent                              │
             │  one CancellationToken per run generation     │
             │  active → cancelling-in-flight → cancelled    │
             └───────┬───────────────┬─────────────────────┘
                     │               │
          observation/planning      │ executePlan(..., token)
                     │               ▼
                     │      ┌────────────────────────────┐
                     │      │ toolExecutor (THE executor) │
                     │      │ sandbox / authority /       │
                     │      │ lifecycle / approval /      │
                     │      │ cancellation / read-back    │
                     │      └────────────────────────────┘
                     │
        Workflow Rules ────────────────┘  (bounded project+tool authority)
```

- **Chat, Notebook Atlas, user-requested actions and document workflows do not
  depend on `autonomousAgentEnabled`.** Only the background loop and the
  Outlook watchers (which are polled by that loop) do.
- **Three tiers, deliberately not collapsed.** *On-demand Atlas* (Global chat,
  Notebook Atlas, document authoring, explicitly requested actions) is always
  available. *Supervised workflows* — the JARVIS multi-worker tier — were
  **planned in v3.79.33, implemented in v3.79.34, and installed there on 2026-10-22**
  (§15); the v3.79.33 build does not contain them. *Proactive monitoring* is
  the opt-in background observe → plan → act loop and its Outlook watchers; it is
  `false` by default and is the only tier automatic pause suspends.
- **There is no second executor.** Workflow Rules build a tool call and pass it
  to the same `toolExecutor.execute()` that chat and the Telegram bridge use.

## 3. Permission defaults and migration (fail closed)

`AI_SETTINGS_DEFAULTS` now has:

| Setting | Default | Meaning |
|---|---|---|
| `autonomousAgentEnabled` | `false` | No proactive loop unless the user turns it on |
| `inboxWatchEnabled` | `false` | Watcher definitions only; no Outlook poll without the loop |
| `calendarWatchEnabled` | `false` | Same |
| `aiTrustLevel` | `supervised` | Never `autonomous` by default |

`persist.merge` runs on **every** rehydrate and calls
`sanitizeAutonomySettings()`:

- only an explicit boolean `true` enables a monitoring surface;
- an unrecognised trust level becomes `supervised`, never `autonomous`;
- a non-boolean, missing or corrupt value becomes `false`;
- numeric limits are clamped to conservative ranges.

`migrate` v34 is deliberately a **no-op rewrite**: an explicit stored `true`
is the user's permission and is preserved; a missing value falls to the new
fail-closed defaults. The store's hydration-error flag still makes
`decideAutonomyStart()` refuse. A corrupt store can turn monitoring **off**; it
can never turn it on.

## 4. Durable permission settings

`renderer/lib/autonomyPermissions.ts` mirrors the permission subset to
`app_state` under `gunnars_notebook_autonomy_permissions` through
`durableState.ts`.

- `app_state` is included in the backup and is **replaced** on restore, so a
  restore carries the user's explicit permission choices rather than keeping
  the target machine's defaults.
- The database wins on read. On first run after the upgrade, the current
  localStorage values are adopted into the durable record (backward-compatible
  migration), so an existing explicit choice is not lost.
- A corrupt/unparseable record applies the fail-closed defaults to the
  permission fields only. Other AI settings are untouched.
- The autonomous start site awaits reconciliation and refuses to start if it
  cannot complete.

Credentials, encryption salts and DPAPI are untouched by this work.

## 5. Cancellation contract

`renderer/lib/autonomousAgent/cancellation.ts`:

```
active
  │  cancel(reason) with an operation in flight
  ▼
cancelling-in-flight
  │  last lease completes
  ▼
cancelled
```

- `begin(label)` refuses once cancellation is requested.
- Every operation releases its lease in `finally`.
- `whenComplete()` resolves only after every tracked operation has settled.
- `stop()` / `pause()` / Settings OFF / app shutdown cancel the token **before**
  clearing timers.
- The token is passed into `executePlan` → `toolExecutor` context. The executor
  checks it at the tool boundary and **again immediately before a write
  handler**. A committed SQLite transaction is never interrupted; the token
  reports `cancelling-in-flight` until it settles.
- Interactive chat has **no** cancellation token, so the existing bounded chat
  behaviour is unchanged.

## 6. Background execution quarantine

- `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true` remains, but the four direct
  constant checks were replaced in v3.79.36 by ONE fail-closed gate
  (`playbooks/automaticExecutionGate.ts`).
- The gate governs `startScheduler()`, `runScheduledChecks()`, `onTimerEvent()`,
  `onEvent()`, **`evaluateThresholds()`** (the confirmed v3.79.35 bypass),
  `executePlaybook()`, `executeStep()`, `executeToolCall()` and
  `resumeExecution()`. A trigger other than an explicit `manual` is automatic and
  requires quarantine lifted, the SHARED `decideAutonomyStart()` decision (not a
  second copy of its checks), runtime `running`, a present trigger and no
  cancellation.
- The threshold path carries the loop's cancellation token and is checked between
  playbooks and immediately before a tool call. A missing trigger is refused; it
  is no longer defaulted to `manual`.
- A sensitive Playbook step pauses on the ONE durable `ApprovalCard`; the card is
  bound/one-shot, and a verified completion continues AFTER the step. Scaffold
  steps are refused before any write. Cancel/reject/stop withdraws the approvals;
  restart discards `playbook:`-tagged cards because the in-memory run is gone.
- Playbook definitions, the Playbooks page, `executePlaybook()` and the approval
  flow remain. The page carries a visible banner saying automatic runs are
  paused in this build.
- `autopilotService.start()` is dormant
  (`AUTOPILOT_DUPLICATE_MONITORING_DISABLED = true`). Consumer audit before
  disabling: `getAlerts()` and `subscribe()` had no callers, the
  `autopilot:overdue_tasks` event had no listener, and `aiMonitor` already does
  the same read-only overdue/deadline/stalled checks. Useful monitoring
  (`aiMonitor`, the morning brief, reminders, Missions, watcher state) is
  preserved.
- Full M0 record: `docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`.

## 7. Workflow Rules authority

`ruleEngine.executeRuleAction()` now:

1. maps the configured rule action to one tool call;
2. passes it to `toolExecutor.execute()` with
   `aiSource: 'workflow_rule'` and a **bounded** system authority
   (`projectId` + exactly one tool);
3. lets the central gates run: sandbox, mutation authority, project
   lifecycle, approval policy, validation and read-back;
4. logs the truthful outcome (`applied` / `did not apply`) and records the
   trigger only after the attempt.

There is no direct `tauriAdapter.invoke` for a rule write. A frozen/closed
project refuses the write. A high-impact action (if a future rule action
type reaches one) requires the same human approval card because
`originRequiresHumanApproval()` includes `workflow-rule`.

Every rule action is rechecked against the cancellation token before it starts.
A rule that lacks authority is reported, not executed; this phase does not
invent a second proposal subsystem for rules.

## 8. Model permissions

- `autonomous_enable`, `autonomous_add_goal` and `autonomous_complete_goal` are
  **not advertised** in `toolSchemas.ts` and are **not in** the model gate.
- The executor still refuses a direct call to any of them with a human-only
  message, so a stale prompt or Telegram action block cannot regain the
  authority.
- `autonomous_list_goals` remains a read-only tool.
- Dashboard and Settings retain human-controlled goal and monitoring
  management.
- `AutonomousAgent.addGoal()` canonicalises `global` and empty to `*`, the
  existing portfolio wildcard, without widening access to any project.

## 9. Settings / Dashboard copy

Corrected to match the code:

- Autonomous trust does **not** bypass high-impact approval.
- Project autopilot does **not** authorise destructive operations.
- Watchers run only while proactive monitoring is on.
- On-demand Global / Notebook Atlas remains available when proactive is off.
- Auto-pause is verified, not advertised: a Global or Notebook Atlas turn emits
  `atlas:interactive_activity` at turn START, and `AutonomousAgent` pauses with a
  recorded `automatic` reason. Automatic resume needs the configured inactivity
  delay AND an explicitly enabled monitoring permission; a manual Pause, Stop or
  OFF is never overridden. See §14.

## 10. Telegram and legacy automation

No second execution stack was built. Telegram's existing tool execution already
routes through the renderer bridge and the ONE executor; its UI copy now says
that changes go through the app's executor, high-impact actions still ask for
approval, and a plain-text reply is not itself proof that a record changed.

Reminders, Missions, watcher state and playbook definitions are preserved. No
legacy table or code was deleted merely because it looked unused.

**Future migration (not this phase):** route the Telegram chat *turn* through
`chat_via_renderer` → `routedChat` so it inherits shape-based routing and
`checkTurnClaim`, then remove the documented local-only chat gap. That is a
Stage 4 change, not a removal-release change.

## 11. Files changed

| File | Change |
|---|---|
| `renderer/lib/autonomousAgent/cancellation.ts` | New cooperative cancellation contract |
| `renderer/lib/autonomousAgent/AutonomousAgent.ts` | Start gate, one authoritative subscription, token per run, checkpoints, goal canonicalisation |
| `renderer/lib/autonomousAgent/executionLayer.ts` | Token checks, high-impact bypass guard, context cancellation |
| `renderer/lib/autonomousAgent/ruleEngine.ts` | Rules through `toolExecutor` + bounded authority + lifecycle |
| `renderer/lib/toolExecutor.ts` | Cancellation context and write-boundary checks; human-only refusal for autonomy management |
| `renderer/lib/autonomyPermissions.ts` | Durable permission mirror + fail-closed reconciliation |
| `renderer/lib/durableState.ts` | New durable key |
| `renderer/store/useAiSettingsStore.ts` | Fail-closed defaults, sanitizer, v34 merge |
| `renderer/store/useAutonomousAgentStore.ts` | Dashboard follows Settings; cancellation state |
| `renderer/components/dashboard/AutonomousAgentPanel.tsx` | Truthful cancellation state |
| `renderer/pages/Settings.tsx` (copy) | Accurate trust/autonomy/watcher text |
| `renderer/pages/Playbooks.tsx` | Quarantine banner |
| `renderer/lib/playbooks/PlaybookEngine.ts` | Scheduler/event quarantine |
| `renderer/lib/autopilotService.ts` | Dormant duplicate monitor |
| `renderer/lib/toolSchemas.ts` | Removed three management tools from the model catalog |
| `renderer/lib/agentController.ts` | Removed management tools from the gate/route |
| `renderer/lib/smartRouter.ts` | Removed model-routable enable/add-goal actions |
| `renderer/lib/atlasRuntime/intent.ts` | Read-only autonomy register mapping |
| `renderer/lib/atlasRuntime/mutationAuthority.ts`, `humanApproval.ts` | `workflow-rule` origin |

## 12. Verification

- TypeScript: `npx tsc --noEmit` → 0 errors.
- Unit suite: full Vitest run; see the final report for the exact count.
- Focused tests: `autonomySafety.test.ts` (cancellation states, fail-closed
  sanitizer, durable parser, model-permission removal, scheduler quarantine,
  rule-engine routing and cancellation, Settings↔Dashboard sync).
- Native: `.e2e-tauri/atlas-autonomy-safety.mjs` against the built v3.79.33
  binary, isolated synthetic DB, fake model — **25/25 passed**. The focused
  `.e2e-tauri/atlas-auto-pause.mjs` — **18/18 passed** — proves a Global and a
  Notebook turn pause at turn start, automatic resume after the configured
  delay, manual Pause surviving that delay, Disabled staying off, and no register
  row written. The full smoke suite also passed on the corrected binary.
- Unit: **7,195 passed / 22 skipped**. Rust: **548 passed / 0 failed / 10
  ignored** (`--skip export_bindings --test-threads=1`).

## 13. Known limitations / deferred to JARVIS Multi-Worker

- No concurrent workers, queue, scheduler or worker pool. Scheduled Playbooks
  remain quarantined until the unified scheduler exists.
- No rule → proposal subsystem. Rules are bounded writes through the executor;
  a rule that cannot establish authority is refused.
- The Telegram chat **turn** still uses the local backend and does not run
  `checkTurnClaim`; its tool execution is fully guarded. Documented in §10.
- Workflow-rule activity is logged through the app log and the normal executor
  audit/read-back; there is no separate rule-proposal card.
- Backup/restore of permission settings is proven by the `app_state` backup
  contract and restart acceptance; the full restore drill was not rerun in this
  phase.
- At build time the installed base was v3.79.32. v3.79.33 was installed on
  2026-10-22 under separate authorization and passed its first launch (schema v42
  unchanged, record counts unchanged, monitoring OFF per the persisted choice).
  It was superseded the same day by v3.79.34, which was installed and first-launched
  at 21:45 local (schema v42 unchanged, record counts unchanged, proactive OFF, no
  JARVIS workflow started). Live project/register data was not modified; the only
  writes were the documented durable-state adoption and expected status-dot health
  checks.

## 14. v3.79.33 corrective — verified auto-pause and resume

The first v3.79.33 preflight failed because the automatic pause was only copy.
`AutonomousAgent.subscribeToUserActivity()` listened for `ai:action_taken`, which
no production code emitted, and `pause()` always scheduled an auto-resume — so a
manual Dashboard Pause would have been silently undone.

The correction:

- `renderer/lib/atlasInteractionSignal.ts` is the one operator signal. It has a
  runtime allowlist (`global_chat`, `notebook_chat`), carries `origin:
  'operator'`, and emits `atlas:interactive_activity`.
- `ChatInterface.handleSend` and `EnhancedChatPanel.sendMessage` emit it at turn
  START, before any document load or model call. Background messages, Telegram,
  the autonomous loop and the Rust tool bridge do not.
- `AutonomousAgent` stores `pauseReason: 'manual' | 'automatic' | null`.
  Automatic pause cancels the run token with `auto-pause`; repeated operator
  turns re-arm the inactivity timer; a manual pause clears it.
- `resume('automatic')` refuses unless the pause is automatic AND
  `decideAutonomyStart()` still permits a start. If monitoring is disabled it
  stops; it never restarts. Stop and app shutdown clear the reason and timer.
- `getRuntimeStatus()` reports `disabled | stopped | running | auto-paused |
  manual-paused | cancelling`; the Dashboard renders `data-proactive-status` and
  `data-pause-reason` with distinct labels.
- No second scheduler or timer framework: the existing event bus,
  `CancellationToken`, `executePlan` and `toolExecutor` checks are reused. The
  interactive turn has no cancellation token and is never paused.

Verification: `atlasAutoPause.test.ts` (A–I) plus the native
`.e2e-tauri/atlas-auto-pause.mjs` on the built binary. The earlier
`atlas-autonomy-safety.mjs` remains the Phase A control-plane acceptance.

---

## 15. Phase B — JARVIS multi-worker engine (v3.79.34)

Phase A built the control plane. Phase B adds the **execution plane** on top of
it, without a second assistant, executor, approval system, scheduler or memory
store:

- one internal workflow interface (`renderer/lib/jarvis/`) for on-demand,
  supervised long-running and (future) proactively proposed work;
- a deterministic planner that chooses direct / sequential / parallel, with
  validated dependencies, permitted tools, project scope, evidence requirements
  and hard budgets;
- up to three concurrent **read-only** cloud workers (DeepSeek Direct preferred)
  with structured findings and verified source references;
- parent-only synthesis and execution through the **existing** `toolExecutor`,
  authority envelope, lifecycle gate, human approval and read-back;
- durable runs and checkpoints in `app_state` (no SQLite migration), restart
  recovery that reuses completed work and never retries an in-flight write;
- explicit run-level Pause / Resume / Cancel, independent of the proactive loop;
- one progress surface in the Atlas panel;
- a native acceptance harness against the real built binary.

The full contract, measured evidence and limitations are in
[`ATLAS_JARVIS_PHASE_B.md`](ATLAS_JARVIS_PHASE_B.md). This section records the
release-critical rules; the Phase B document is authoritative for detail.

### Non-negotiable Phase B rules

1. **The parent is the only writer.** Workers receive no tools and cannot reach
   the executor, approval, lifecycle or permissions.
2. **Evidence is verified, not asserted.** A finding with an invented source id
   or a quote not present in the supplied text is dropped. A worker with no
   verifiable finding fails.
3. **The plan is app-owned.** The model never selects an action tool, project or
   target; it may only write content for an app-settled step.
4. **Authority comes from the original user request**, never from findings or
   synthesis.
5. **A plan is validated before execution and again on load** (`app_state` is
   user-editable and travels in a backup).
6. **No completion while work is pending, failed or awaiting approval.**
7. **An approval is verified into the run, never assumed.** The existing card and
   `agent_approvals` queue remain the only approval mechanism; on resolution the
   engine re-reads the persisted publication before completing the step.
   Rejection/cancellation stop the run truthfully; boot and the minute heartbeat
   reconcile; duplicate callbacks cannot repeat the write.
8. **An interrupted write is not retried automatically.**
9. **JARVIS is independent of proactive monitoring.** Proactive OFF does not
   disable it; automatic proactive pause does not cancel it; a proactive trigger
   may only *propose* a paused run.
10. **There is no second scheduler.** Supervision subscribes to the existing
    `timer:minute`.
11. **No live database migration.** Run state lives in the existing durable
    `app_state` document.

### Key files

| File | Purpose |
|---|---|
| `renderer/lib/jarvis/plan.ts` | Deterministic planner, cycle validation, progress |
| `renderer/lib/jarvis/worker.ts` | Read-only worker contract + reference validation |
| `renderer/lib/jarvis/synthesis.ts` | Content-only synthesis + action sanitisation |
| `renderer/lib/jarvis/engine.ts` | Concurrency, checkpoints, pause/resume/cancel, parent execution, approval reconciliation |
| `renderer/lib/jarvis/approvalBridge.ts` | One-way result notification from the existing approval path |
| `renderer/lib/jarvis/store.ts` | `app_state` persistence + restart recovery |
| `renderer/lib/jarvis/startBridge.ts` | The one-way bridge from `toolExecutor` |
| `renderer/store/useJarvisStore.ts` | UI mirror of engine state |
| `renderer/components/ai/JarvisWorkflowPanel.tsx` | The one progress surface |
| `.e2e-tauri/atlas-jarvis-phase-b.mjs` | Native acceptance A–N |

Guards: `jarvisPhaseB.test.ts`, `atlasRuntime.test.ts` (cross-cutting claim),
`sandboxEnforcement.test.ts` (the starter is a planning read; its actions are
writes), `atlasCapability.test.ts`, `toolInvariant.test.ts`.

**Limitations** are listed in `ATLAS_JARVIS_PHASE_B.md` §11. The most important:
no proactive trigger is wired, workers are cloud-only, and a failed later action
does not roll back an earlier applied action.
---

**Fourth-gate note (2026-10-24, development tree).** The third independent
review's Notebook prompt-authority BLOCKER and restored-state findings are
addressed in
[`ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md).
Installed production remains v3.79.36; this work is not installed, launched,
native/live accepted or pushed. No independent PASS is claimed.

---

**Fifth-gate note (2026-10-24, development tree).** The fourth independent review
returned FAIL with three authority-provenance BLOCKERS (trusted typed turn
reparsing, Global Atlas vision provenance, Notebook Extract Tasks provenance) and
a HIGH restored completed-action attribution defect. The fixes and evidence are
in
[`ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md);
the review verdict is preserved in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md).
Installed production remains v3.79.36; this work is not installed, launched,
native/live accepted or pushed. No independent PASS is claimed.
