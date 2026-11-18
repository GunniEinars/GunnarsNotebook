# 04 — JARVIS, Agents, Skills and Automation Inventory

> Evidence labels: **PROVEN** (read in source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).

> All orchestration layers execute canonical writes through the ONE `toolExecutor.ts`.
> Status is classified on four separate axes: implemented, integrated, tested, operational now.

---

## 1. JARVIS (multi-worker supervised workflows)

### 1.1 Modules

| File | Responsibility |
|---|---|
| `src/renderer/lib/jarvis/plan.ts` | deterministic planner; direct vs sequential/parallel workflow; validates plan on load (untrusted `app_state`) |
| `jarvis/worker.ts` | up to 3 **read-only** cloud/local workers; structured findings with source ids + verbatim quotes; no tools, executor or credential |
| `jarvis/synthesis.ts` | one parent synthesis; may write content only for app-settled action steps; discards unknown ids/tools |
| `jarvis/engine.ts` | concurrency, dependencies, checkpoints, pause/resume/cancel, **parent-only** action execution, approval reconciliation, restore |
| `jarvis/approvalBridge.ts` | one-way notification from the existing approval path; verifies publication, executes nothing |
| `jarvis/store.ts` | one durable `app_state` document (`gunnars_notebook_jarvis_runs`); no schema migration |
| `jarvis/startBridge.ts` | executor → engine one-way start bridge |
| `jarvis/transport.ts` | cloud (default) vs explicit local transport; local never falls back |
| `jarvis/attemptLedger.ts` | dispatch/attempt accounting, pause recovery budget, monotonic counters |
| `jarvis/runIntegrity.ts` | integrity checks for editable `app_state` runs |
| `commands/jarvis_local.rs` | Rust transport for the offline lane; loopback + pinned model/build identity |

### 1.2 Limits (source constants)

`JARVIS_LIMITS` (`jarvis/types.ts`): maxWorkers 3, maxAnalysisSteps 3, maxSteps 6, maxModelCalls 5, maxCostUsd 0.5, maxWorkerTokens 2,400 visible, maxSynthesisTokens 2,200, workerTimeout 90 s, synthesisTimeout 120 s, maxRunsKept 20. Local lane adds one attempt per worker, max 3 calls and 16,000 total tokens per run, 300 s per-request ceiling, sequential only.

### 1.3 Execution path

1. Entry: explicit chat marker (`JARVIS`, `keyrðu verkflæði`, `samhliða greining`, “run a workflow”) or the `start_jarvis_workflow` tool.
2. `JarvisEngine.start` requires a trusted user message and a `JarvisTurnAuthority` grant (`jarvis/turnAuthority.ts`); the authority is derived from the **full** operator message, not a narrowed instruction.
3. Planner builds app-settled analysis/synthesis/action steps.
4. Workers run concurrently (cloud) or sequentially (local); each returns findings/uncertainties/quotes.
5. Evidence validation drops invented ids and quotes absent from the supplied source.
6. Synthesis combines verified findings; project ids/tool names/unknown step ids in the model payload are discarded.
7. Action steps are executed by the **parent** through `toolExecutor`; gated actions raise the one durable `ApprovalCard`; the run waits as `awaiting_approval`.
8. On approval, the engine re-reads the persisted publication/attestation and only then marks the step complete.
9. Run state is checkpointed to `app_state`; restart restores and revalidates; unverified runs are withheld.

### 1.4 Operational status

| Aspect | Status | Evidence |
|---|---|---|
| Cloud three-worker workflow | **Implemented, integrated, live-tested per reports** | `docs/ATLAS_JARVIS_PHASE_B.md`; `atlas-jarvis-live-deepseek.mjs`; native acceptance NOT re-run here |
| Parent actions via executor + approval | **Implemented and integrated** | `engine.ts`, `approvalBridge.ts`, `humanApproval.ts` |
| Durable run state/restore | **Implemented and tested** | `jarvisPhaseB.test.ts`, `jarvisAttemptAccounting.test.ts` |
| Explicit offline local worker | **Implemented in source; release-candidate only, not installed** | `transport.ts`, `commands/jarvis_local.rs`; v3.79.37 RC not installed |
| Proactive proposal trigger | **Implemented but disconnected** | `proposeJarvisWorkflow()` has no production caller (grep) |
| Independent local synthesis | **Not implemented** (app-composed summary) | design + code |
| Local writes/actions | **Refused by design** | planner + runtime |

**Important authority facts (PROVEN):** workers have no tools and no write path; only the parent writes; a failed worker withholds every action; a plan is validated before execution and on load; explicit Local refuses cloud workers.

### 1.5 Known limitations (from source/docs)

- No watcher calls `proposeJarvisWorkflow()`.
- Create-then-edit in one run is unsupported; use two runs.
- A failed later action does not roll back an earlier applied action.
- Restored runs re-run an interrupted synthesis (one bounded call).
- `app_state` is user-editable and not cryptographically authenticated; attestations in `agent_action_log` are durable but not tamper-proof.
- Offline lane requires the pinned machine-specific GGUF path and llama.cpp build; no RAM guarantee.

---

## 2. Autonomous loop

### 2.1 Modules and flow

- `autonomousAgent/AutonomousAgent.ts` — loop, cadence, auto-pause, cancellation, subscriptions.
- `observationLayer.ts` — observes projects/registers/tasks, computes urgency, health trend, email/meeting/deliverable/calendar summaries.
- `planningLayer.ts` — cloud/local prompts, tool list, cloud escalation; **discards the whole plan** on the first step not in `AUTONOMOUS_TOOL_WHITELIST`.
- `executionLayer.ts` — rate limits, approval gate, `isWithinCycle`, approved-action execution.
- `reportingLayer.ts` — action log (SQLite `agent_action_log`, capped 1,000 rows + localStorage mirror), digest/morning brief, significance/narration.
- `repeatGuard.ts` — hard repeat suppression + stuck-action escalation.
- `intentRunner.ts` — durable conditional reminders (`scheduled_intents`).
- `alertQuality.ts` / `atlasMessenger.ts` / `presence.ts` — outbound message quality + presence-aware delivery.
- `cancellation.ts` — token contract (`active`, `cancelling-in-flight`, `cancelled`).

### 2.2 Control facts

- **Default OFF** (`autonomousAgentEnabled`, `inboxWatchEnabled`, `calendarWatchEnabled` false; persist merge fail-closed).
- Interval 35 min–3 h by urgency; zero-urgency skip; 14-day dedup; note-spam guard; 90 s self-trigger cooldown.
- `AUTONOMOUS_TOOL_WHITELIST` gates plan steps; `APPROVAL_REQUIRED_TOOLS` (10 high-impact creates/scaffolds) raise approval.
- Rate limit = minimum interval between writes (`3_600_000 / actionsPerHour`).
- Auto-pause on interactive chat activity (`atlas:interactive_activity`) with reason `automatic`; manual pause never auto-resumes.
- Cancellation is rechecked at the tool boundary and immediately before a write handler.
- Observe → plan → execute; max 2 actions when urgency > 9.

### 2.3 Operational status

**Implemented and integrated, disabled by default.** Unit guards (`autonomySafety`, `atlasAutoPause`, `loopInvariants`, `repeatGuard`, `intentRunner`, `planningPromptIds`) exist. Native `atlas-autonomy-safety.mjs` and `atlas-auto-pause.mjs` are reported PASS; not re-run.

### 2.4 Known limitations

- Local 4B planning quality is weak; safe failure mode is no action.
- `get_project_overview` is **not** in the loop whitelist.
- Rules/Playbooks/loop are three proactive writers; only the loop is on a cadence.
- Proactive→JARVIS is not connected.

---

## 3. Playbooks

### 3.1 Facts

- `PlaybookEngine.ts` holds definitions, execution, steps, approvals, history.
- `automaticExecutionGate.ts` is ONE fail-closed gate: trigger provenance, cancellation, quarantine, shared `decideAutonomyStart()`, runtime status.
- `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true` (`PlaybookEngine.ts:73`).
- Automatic ingress (`startScheduler`, `runScheduledChecks`, `onEvent`, `onTimerEvent`, `evaluateThresholds`) and execution/resume consult the gate.
- Manual Run Now is supported.
- Every Playbook **write** requires the bound one-shot approval card (`origin='playbook'`); a stale card is refused; a restart discards pre-boot Playbook cards.
- 7 built-ins are statically imported (`playbooks/index.ts`).

### 3.2 Operational status

**Partially integrated: manual execution works; automatic execution is quarantined.** The page is reachable and says so. The `meetingMinutes` built-in is a Phase-1 validation playbook and is **incomplete** (doc #10 D-05).

---

## 4. Workflow Rules

`ruleEngine` builds a tool call and runs it through `toolExecutor.execute()` with a bounded system authority (`aiSource: 'workflow_rule'`). Mutation authority, lifecycle, approval, validation and read-back apply. No direct Tauri write remains. **Implemented and integrated**; no dedicated UI test matrix beyond `sandboxEnforcement`/rule tests.

---

## 5. Skills

Three built-in skills (`lib/skills/`):

- `deadlineReview`
- `rfiImpactReview`
- `projectPulse`

One executor (`runSkill`), one registry, one renderer (`renderSkillResult`). Callers: the `run_skill` tool, `intentRunner` (Routine action), `AtlasReviews`, `ProjectPulseCard` scheduling. Skills are **read-only computation** and produce text/structured findings; they do not write. **Implemented and integrated.**

---

## 6. Watchers and inbound senses

| Watcher | Source | Behaviour |
|---|---|---|
| Inbox | `inboxWatcher.ts` + `scripts/outlook_inbox.ps1` | opt-in OFF; polls Classic Outlook COM; matches mail to a live project; queues a reactive trigger; seen by EntryID; never files mail by itself |
| Calendar | `calendarWatcher.ts` + `scripts/outlook_calendar.ps1` | opt-in OFF; forward window; matches meetings; dedupes by `events.outlook_entry_id`; Private/Confidential filtered in script |
| Communications | `communications/sync.ts` + pipeline | exactly-once ledger (`provider, external_id`); cursor is a coverage boundary; bounded catch-up; cloud-only analysis |
| Reading cap | `outlookReader.test.ts` | paged reader with total order `(ReceivedTime DESC, EntryID DESC)`; cursor advances only on `complete` |

**Operational:** source-complete; live Outlook is Classic COM only; Graph/New Outlook unsupported. Live mailbox acceptance is **NOT VERIFIED** here.

---

## 7. Catch-Up

`pages/CatchUp.tsx` + `lib/catchup/*`:

- classifies pasted/uploaded content;
- routes to `CloudCatchUpHandler` or `LocalCatchUpHandler` (or Rust job processor for >50 K);
- extracts tasks/events/notes under explicit policies;
- previews before applying;
- creates through `toolExecutor` with `createSystemAuthority` restricted to `create_task`, `create_event`, `create_note`;
- "Accept All" keeps failed items (uses `wasApplied`).

**Implemented and integrated**; extraction is an allowed narrow persona (identity coverage allowlist).

---

## 8. Duplication and overlap (no changes made)

| Overlap | Layers | Consequence |
|---|---|---|
| Model planning | chat controller, autonomous planning, JARVIS planner/synthesis, Playbooks, Catch-Up, communications analysis | six prompt/model pipelines; only the executor is shared |
| Approval | loop, Playbooks, JARVIS, chat, proposals | one card/store, but four orchestration entry points |
| Proactive activity | `aiMonitor`, autonomous digest, `autopilotService` (disabled), watchers | `aiMonitor` owns read-only checks; autopilot is dormant; loop owns writes |
| Correspondence | `email_intel`, `communications` | two stores, partial cross-reads |
| Meeting → task | `MeetingIntelligence`, `MeetingMinutesDialog`, meeting-minutes Playbook, `create_artifact_tasks`, `create_task` | four write paths, two of them bypass dedupe |
| Activity | `agent_action_log`, `atlas_activity` | two durable logs with different readers |
| Memory | assertions, working memory, watermark, legacy `atlas_memory` | deliberate separation, but easy to confuse |

---

## 9. Operational matrix

| Capability | Implemented | Integrated | Tested (source) | Live/current |
|---|---|---|---|---|
| Autonomous loop | yes | yes | yes | OFF by default; native acceptance reported |
| Auto-pause | yes | yes | yes | native 18/18 reported |
| Playbooks manual | yes | yes | yes | available |
| Playbooks automatic | yes | **quarantined** | yes | refused |
| Workflow Rules | yes | yes | partial | available |
| Skills (3) | yes | yes | yes | available |
| Inbox watcher | yes | opt-in OFF | yes | live COM only |
| Calendar watcher | yes | opt-in OFF | yes | live COM only |
| Communications pipeline | yes | opt-in/triggered | yes | cloud-only analysis; live NOT VERIFIED |
| JARVIS cloud | yes | yes | yes | available; live per reports |
| JARVIS offline local | yes | RC only | yes | not installed |
| Proactive→JARVIS | yes (function) | **no caller** | yes | disconnected |