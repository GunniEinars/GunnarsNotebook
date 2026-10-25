# Atlas JARVIS — Phase C: unified proactive runtime

> **v3.79.37 status note (2026-10-25).** Phase C **M1 and later remain NOT IMPLEMENTED**. The
> Offline JARVIS read-only lane is **native-acceptance PASS** with a **PASS** post-acceptance
> pause/recovery delta (45/45); the independent release preflight is **PASS for preparation only**.
> The latent full-message JARVIS tool-authority MEDIUM is fixed in
> `turnAuthority.ts` / `toolAuthority.ts` and pinned by
> `jarvisFullMessageToolAuthority.test.ts`. **Installed production remains v3.79.36**; v3.79.37
> preparation authorises no installer, installation, production launch, schema change or push.
> See [`V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](V3_79_37_RELEASE_CANDIDATE_PREPARATION.md).

**Status: PLANNED — Phase C M0 is IMPLEMENTED, INSTALLED AND FIRST-LAUNCH ACCEPTED in v3.79.36;
M1 and later are NOT IMPLEMENTED.** This document began as a read-only architecture audit and
remains the implementation plan; M0 is recorded separately in
[`ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md) and
[`GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md). No provider
was called and no live workflow was run for this plan. A later offline-model benchmark (2026-10-24)
measured Qwen3.5-9B and **rejected** it; Gemma 4 12B was not downloaded or authorized. That work is
documentation/benchmark-only and does not change Phase C M1 (§11).

> **Fifth-gate note (2026-10-24, development tree — not installed).** The fourth
> independent review's three authority-provenance BLOCKERS and one HIGH restored
> action-attribution defect are addressed in the working tree. They strengthen
> the same boundaries Phase C M1 will rely on: a trusted typed turn is never
> reparsed, vision descriptions and model analysis are prompt data only, Notebook
> Extract Tasks is a typed operation bound to the selected project, and a
> restored completed action step requires a durable attestation. Installed
> production remains v3.79.36; Phase C M1 is still NOT IMPLEMENTED. Record:
> [`ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md).

| | |
|---|---|
| Base build | **v3.79.35** (first launch PASS 2026-10-23; superseded by the installed **v3.79.36**) |
| Base commit | `6f40bfe` — `docs(atlas): record Phase C architecture audit and milestone plan` |
| M0 implementation | **v3.79.36, installed and first-launch accepted 2026-10-23** — commit `183ea97` (`fix(playbooks): quarantine automatic execution and require bound approval for every tool write`); the Automations page lists `7 of 7` built-ins and the first launch created no execution or write |
| Offline companion | [`ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](ATLAS_OFFLINE_CAPABILITY_AUDIT.md) — read-only offline/local-AI audit; M0 safety hotfix and offline JARVIS lane |
| Branch | `feat/v3.79.23-atlas-adaptive-reasoning` |
| Phase A | [`ATLAS_JARVIS_FOUNDATION.md`](ATLAS_JARVIS_FOUNDATION.md) (v3.79.33 + corrective) |
| Phase B | [`ATLAS_JARVIS_PHASE_B.md`](ATLAS_JARVIS_PHASE_B.md) (v3.79.34/35) |
| Audit method | Source inspection only. Every claim below names the file and function it was read from. |

Classification used throughout:

- **EXISTING — VERIFIED**: present in source and reached by a live call path.
- **EXISTING — DISCONNECTED**: implemented, but no production caller / no surface reaches it.
- **DUPLICATED / CONFLICTING**: a second implementation of a rule that already has an owner.
- **MISSING**: no implementation of behaviour the Phase C brief requires.
- **PLANNED**: a Phase C change proposed by this document.

**Source is authoritative.** Where existing documentation disagrees with the code, the code wins and
the conflict is recorded in §3.5. This document does not amend the code's behaviour.

---

## 1. What Phase C has to achieve, in one sentence

Add **one** way for proactive work to become a human-approved JARVIS run — without adding a second
planner, scheduler, executor, approval queue, memory store or permission system — and close the
existing places where automation can currently act outside that single stack.

Phase A built the control plane (permissions, cancellation, pause reasons, Playbook quarantine,
durable permission mirroring). Phase B built the execution plane (bounded read-only workers,
parent-only writes, verified approvals, durable runs). Phase C is the **planning/ingress plane**:
what may raise a proposal, how it is authorised, and how it survives a restart.

---

## 2. Audit of the actual execution paths

### 2.1 Global Atlas chat

| Concern | Finding |
|---|---|
| Entrypoint | `ChatInterface.tsx` → `agentController.processMessageStream` (`ChatInterface.tsx:533`) |
| Ownership | `agentController.ts` owns the turn; `atlasRuntime/` owns classification, routing, entity preflight, tool selection and write authority |
| Persistent state | Conversation rows + `workingSet` per conversation; no run state |
| Scheduling | None — user-initiated only |
| Authorization | `mutationAuthority` (chat origin, grants from the user's own clause) → `writeEnvelope` → lifecycle → `humanApproval` → `toolExecutor` → `wasApplied` → read-back |
| Execution | One `toolExecutor.execute()`; writes refuse unless a grant matches; high-impact tools raise one approval card |
| Known limits | Interactive turns are the only surface that derives a chat authority; the local 4B's multi-step reliability is documented and bounded by refusal rather than guessing |

Verified details: the executor's gate order is sandbox → project scope/policy → **mutation authority**
(`toolExecutor.ts:4025`) → write envelope → lifecycle → **human approval** (`toolExecutor.ts:4175`) →
handler, with a final cancellation check immediately before the handler (`toolExecutor.ts:4191`).

The Global chat also mounts the **one** JARVIS progress surface (`ChatInterface.tsx:775`).

### 2.2 Notebook Atlas chat

| Concern | Finding |
|---|---|
| Entrypoint | `EnhancedChatPanel.tsx` → `agentController.processMessageStream` (`EnhancedChatPanel.tsx:1486`) |
| Ownership | Same controller, same runtime, same executor |
| Persistent state | Same conversation/working-set mechanism |
| Scheduling | None |
| Authorization | Identical to Global chat |
| Execution | Identical |
| Known limits | **It signals operator activity** (`notifyOperatorAtlasInteraction('notebook_chat')`, line 734) but **does not mount `JarvisWorkflowPanel`** — a JARVIS run started from this surface is visible only in Global Atlas. See §3.2. |

Both operator surfaces emit the Phase A auto-pause signal
(`src/renderer/lib/atlasInteractionSignal.ts:26-45`), which is what an automatic proactive pause
listens for.

### 2.3 JARVIS workflow planning, workers, synthesis, storage

| Concern | Finding |
|---|---|
| Entrypoints | Explicit chat marker (`agentController.ts:1416-1446`), the `start_jarvis_workflow` tool (`jarvis/index.ts:27-62` via `startBridge.ts`), and `proposeJarvisWorkflow` (`jarvis/index.ts:113-116`) — the last has **no caller** |
| Ownership | `lib/jarvis/` is the whole feature: `plan.ts` (deterministic planner), `worker.ts` (read-only), `synthesis.ts` (content only), `engine.ts` (driver), `store.ts` (persistence) |
| Persistent state | One `app_state` document `gunnars_notebook_jarvis_runs` (`store.ts:25`), bounded to 20 runs, whole-document checkpoints, serialised through one write chain (`engine.ts:284-295`) |
| Scheduling | No scheduler of its own. `eventBus`'s existing `timer:minute` calls `supervise()` (`engine.ts:1722-1752`), which drives only runs in `running` and never resumes a paused one |
| Authorization | Workers carry **no** tools and **no** executor. The parent builds a chat authority from the **original goal text** (`engine.ts:1491-1583`), then every action goes through the one executor, `wasApplied()`, and a read-back before a step may become `completed` (`engine.ts:1381-1402`) |
| Execution | `publish_artifact` and other gated tools wait on the existing `humanApproval` card; a one-way bridge (`approvalBridge.ts`) tells the engine when the card applied, and the engine **re-verifies the persisted publication** before completing the step |
| Known limits | Workers are cloud-only; explicit Local refuses (`engine.ts:102-116`); create-then-edit in one run unsupported; no rollback; a resumed run re-runs an interrupted synthesis; approval reconciliation needs the persisted publication record |

**Proposal semantics already exist in the engine.** `start(input, { startPaused: true })` creates a
run in `paused` with `pauseReason: 'proposed'` (`engine.ts:394-399`), persists it, and does not call
`drive()` (`engine.ts:422`). The panel renders it — "proposed — nothing has run yet" — with a Resume
button (`JarvisWorkflowPanel.tsx:177-203`). `proposeWorkflow()` is therefore already the correct,
paused-only integration point; what is missing is (a) a caller, (b) the eligibility contract around
it, and (c) a legitimate way for a proactive trigger to supply evidence.

**Planner is goal-text driven.** `buildJarvisPlan` derives document operations from the goal's own
words (`plan.ts:80-110`) and turns them into action steps (`plan.ts:327-395`). It never lets a model
choose a tool. This is precise, and it is also why a machine-authored proactive goal must not be
allowed to manufacture an action step (§4.3).

### 2.4 Autonomous agent — permissions, goals, monitoring, auto-pause

| Concern | Finding |
|---|---|
| Entrypoint | `initializeAutonomousAgent()` (`autonomousAgent/index.ts:58-116`) called from `App.tsx:363-377` after a 10 s delay |
| Ownership | `autonomousAgent/AutonomousAgent.ts` is the only proactive loop |
| Persistent state | Goals in `app_state`; permission subset mirrored to `app_state` (`autonomyPermissions.ts`); daily counter in localStorage; approvals in SQLite `agent_approvals` |
| Scheduling | Its own self-scheduling `setTimeout` (`AutonomousAgent.ts:669-680`), floored to the shortest enabled watcher interval; `startEventTriggers()` under the same lifecycle (`AutonomousAgent.ts:280`, `318`) |
| Authorization | `decideAutonomyStart()` — fail closed on unreadable settings, test-provider mode, or `autonomousAgentEnabled !== true` (`startDecision.ts:18-30`); per-cycle lifecycle re-read per project (`AutonomousAgent.ts:973-984`); per-step `mutationAuthority` + rate limits + `repeatGuard` + `humanApproval` |
| Execution | `generatePlan()` → `executePlan()` → `toolExecutor` with `subsystem: 'autonomous'` or `'approved-proposal'` (`executionLayer.ts:368-386`) |
| Pause | Two reasons, `manual` and `automatic`; a manual pause never schedules a resume and an automatic resume refuses unless the permission is still on (`AutonomousAgent.ts:333-420`); status is one of disabled, stopped, running, auto-paused, manual-paused, cancelling |
| Known limits | Zero-urgency skip; 1–2 actions per cycle; the loop may only propose a JARVIS run through a path that does not yet exist |

Important ordering, already load-bearing and unaffected by Phase C: due intents, due Missions, the
inbox/calendar polls and the communications pipeline all run **before** the planning rate-limit gate
(`AutonomousAgent.ts:568-646`), because they cost no planning model call. Any proposal lane that
costs no model call belongs in the same position.

### 2.5 Missions and scheduled background activities

| Concern | Finding |
|---|---|
| Entrypoint | `runDueMissions()` / `runDueIntents()` from the loop (`AutonomousAgent.ts:574`, `598`), and semantic events via `eventTriggers.ts` |
| Ownership | `intentRunner.ts` is the only evaluator; `missions.ts` is the registry (two kinds today: `rfi_resolution`, `deliverable_issuance`) |
| Persistent state | `scheduled_intents` rows; proposals in `atlas_action_proposals` |
| Scheduling | Evaluated by the loop's tick and by domain events; there is no Mission scheduler |
| Authorization | Missions **never write**. They evaluate canonical state and, when escalation is warranted, raise ONE bounded action proposal (`intentRunner.ts:906`) that a person approves (`actionProposals.ts:265-385`) |
| Execution | Proposal approval → the one executor under `approved-proposal` authority, single-use, content-bound → `wasApplied` → `markApplied` |
| Known limits | Routines act only through `notify` or `run_skill`; Skills are read-only by construction (no `toolExecutor` import in `lib/skills/`) |

This is the pattern Phase C should copy, not replace: **deterministic evaluation → durable proposal →
human decision → one executor**.

### 2.6 Playbooks and workflow rules (and the quarantine)

| Concern | Finding |
|---|---|
| Entrypoint | `getPlaybookEngine().evaluateThresholds()` (`AutonomousAgent.ts:896-904`), `executePlaybook()` from the Playbooks page "Run Now" (`Playbooks.tsx:145`), and the engine's own scheduler/event subscriptions |
| Ownership | `lib/playbooks/PlaybookEngine.ts`, with its own `usePlaybookStore` |
| Persistent state | Playbook definitions in SQLite; **executions and playbook approvals are in-memory only** (`usePlaybookStore.ts` has no persistence) |
| Scheduling | Its own 60 s `setInterval` (`PlaybookEngine.ts:1116-1136`), plus event subscriptions and a timer listener — all three quarantined |
| Authorization | Tool calls go through the one executor under `subsystem: 'playbook'`. A step marked `requiresApproval` pauses on the engine's in-memory `pendingApprovals` (manual workflow pause only). A sensitive tool call also raises the ONE durable `ApprovalCard`, which is bound/one-shot through the shared predicate; the run continues AFTER a verified completion. |
| Execution | Same executor, but a second, non-authorizing approval PAUSE surface for manual Playbooks |
| Known limits | See §3.3 — the threshold path was outside the quarantine before v3.79.36; the in-memory step queue remains M2 debt, but it is never authorization and is refused for automatic execution. |

### 2.7 Telegram ingestion, model resolution, tools, approvals

| Concern | Finding |
|---|---|
| Entrypoint | `telegram_bot.rs` `polling_loop` → `process_message` → `handle_text` (`telegram_bot.rs:1361-1574`) |
| Ownership | Rust owns ingestion, allowlist and delivery; the **chat turn** is generated by the local Notebook API (`api_server.rs:366-470`); **tool calls** are executed in the renderer through the bridge |
| Persistent state | `communications` ledger (inbox), `agent_questions`, `agent_approvals`; Telegram config/keys in SQLite |
| Scheduling | Bot polling loop; approval results drained by the Dashboard (`AutonomousAgentPanel.tsx:182-232`) |
| Authorization | Sender allowlist (`telegram_bot.rs:2190`); model output is parsed into action blocks; every action goes through `execute_via_renderer(..., "telegram")` (`api_server.rs:536`, `644`) |
| Execution | `rendererToolBridge.handleRequest` calls the one executor with **no `mutationAuthority`** (`rendererToolBridge.ts:120-150`), so every write is refused `NO_AUTHORITY`; reads work. Claim verification is wired for the reply (`api_server.rs:842-881`) |
| Known limits | The chat GENERATION is local-only (no cloud routing); writes from this surface fail closed by design at the 2b-1 boundary; approval of a high-impact Telegram action still goes through the renderer card / `agent_approvals` |

### 2.8 Approval, authority and executor stack

One stack, verified end to end:

1. `atlasRuntime/mutationAuthority.ts` — non-forgeable authority; a missing or invalid authority
   refuses every write (`:742-753`). Chat origin may only use app-resolved grants; non-chat origins
   are bounded to their declared tools/families and project (`:789-815`). `telegram` is deliberately
   absent from `MutationOrigin` (`:74-90`).
2. `atlasRuntime/writeEnvelope.ts` — "the request asked for this much and no more"; absent for
   non-chat surfaces that have no user message.
3. `projectLifecycle.ts` / `projectAuthority.ts` — re-read from the row on every check; frozen,
   closed and **unknown** fail closed for writes, reads always allowed.
4. `humanApproval.ts` — one gated set (`delete_*`, folder writes, `publish_artifact`, non-preview
   `sync_calendar`), one argument fingerprint, one non-forgeable single-use grant (`:63-138`,
   `:300-341`). The card resolves through the one `agent_approvals` queue and `executeApprovedAction`.
5. `toolExecutor.ts` — the only handler switch; `wasApplied()` + read-back are the success contract.
6. `actionProposals.ts` — Mission/communication proposals: revalidate → claim → execute → verify →
   mark applied. Never "the latest row".

Phase C must add **no new layer** in this list.

### 2.9 Restart, cancellation, concurrency, scheduling ownership

| Mechanism | Where it lives | Behaviour |
|---|---|---|
| JARVIS restart recovery | `jarvis/store.ts:211-254` | `running/planning/cancelling` → `paused` with reason `application-restart`; in-flight read-only steps return to `pending`; an in-flight **write** becomes a truthful failure and is never retried |
| JARVIS approvals after restart | `engine.ts:216-222`, `663-760` | Reconciled against the persisted publication; a vanished request without a result stops the run truthfully |
| JARVIS cancellation | `autonomousAgent/cancellation.ts` + `engine.ts:481-544` | One token per run; cancels read-only calls, never aborts a write, removes a pending approval row and card |
| Autonomous cancellation | `AutonomousAgent.ts:301`, `560-566`, `1196-1207` | Lease-based; a committed transaction settles, no new work starts |
| Concurrency | `engine.ts:888-899` | One drive promise per run; at most `JARVIS_LIMITS.maxWorkers` (3) analysis workers in one `Promise.all` batch |
| Scheduler ownership | `AutonomousAgent.ts:669`, `eventBus.ts:195-282`, `PlaybookEngine.ts:1116` | The loop self-schedules; the bus owns one minute/5-minute/hour/day tick; PlaybookEngine owns a 60 s interval (quarantined); `aiMonitor` owns a 30 min read-only timer (`aiMonitor.ts:69-82`); `autopilotService` is disabled by flag |

**Scheduler conclusion:** there are four timer *owners* in the renderer (loop, event bus,
PlaybookEngine, aiMonitor) — three active, because PlaybookEngine's interval never starts in this
build. Phase C must not add a fifth. `aiMonitor` is read-only and emits UI alerts only;
PlaybookEngine's interval must remain quarantined; the proposal lane belongs inside the existing loop
tick.

---

## 3. Findings

### 3.1 EXISTING and verified — the foundation Phase C reuses

| Capability | Evidence |
|---|---|
| Paused-proposal run semantics | `engine.ts:394-422`, `JarvisWorkflowPanel.tsx:177-203` |
| Durable run document + recovery | `store.ts:171-254`, `engine.ts:198-231` |
| Parent-only writes with read-back | `engine.ts:1285-1418`, `1436-1487` |
| One approval queue, one card, one-shot grant | `humanApproval.ts`, `executionLayer.ts:243-317`, `ApprovalCard.tsx` |
| Proposal → revalidate → claim → execute → verify | `actionProposals.ts:265-385` |
| Fail-closed autonomy start | `startDecision.ts:18-30`, `autonomyPermissions.ts` |
| Manual vs automatic pause with reasons | `AutonomousAgent.ts:225-239`, `333-420` |
| Operator activity signal from both chat surfaces | `atlasInteractionSignal.ts`, `ChatInterface.tsx:465`, `EnhancedChatPanel.tsx:734` |
| Mission/communication work raises proposals, never writes | `intentRunner.ts:906`, `communications/pipeline.ts` |
| Playbook timed/event execution quarantined | `PlaybookEngine.ts:50`, `1116-1148`, `1224-1260` |
| Telegram writes fail closed; claims verified | `rendererToolBridge.ts:120-150`, `api_server.rs:842-881`, `catchupBridgeRefusal.test.ts` |

### 3.2 EXISTING — disconnected

| Item | Evidence | Consequence |
|---|---|---|
| `proposeJarvisWorkflow()` has **no caller** | only declaration (`jarvis/index.ts:113`) and engine method; repository grep finds no production call | The Phase B integration point is unreachable; nothing can propose |
| `StartJarvisWorkflowInput.requestedSources` is declared but never read | `types.ts:292`; `collectSources` ignores it (`engine.ts:1643-1713`) | A trigger cannot hand JARVIS non-Notebook evidence (an email, a register row set) except through the `sources` path that only reads Notebook documents |
| No email/communication source kind | `JarvisSourceKind` allows only `document`, `task`, `rfi`, `risk`, `artifact` (`types.ts:44`) | The most valuable proactive evidence (validated correspondence) has no way in |
| JARVIS progress surface only on Global chat | `JarvisWorkflowPanel` mounted once (`ChatInterface.tsx:775`); not in `EnhancedChatPanel` | A run started from Notebook Atlas cannot be paused/cancelled where it was started |
| `JarvisRun` cannot record its origin or trigger | `types.ts:239-279`, `store.ts:120-160` | The UI cannot say "proposed by the inbox watcher" vs "started by you", and duplicate suppression has no key |
| `requestedSources` / `JarvisSourceKind` cannot represent a source *label resolved at read time* | same | Provenance for a triggered proposal cannot be persisted |

### 3.3 DUPLICATED or conflicting pathways

| Item | Evidence | Risk |
|---|---|---|
| **Automatic Playbook execution is not fully quarantined — CLOSED in v3.79.36 (patch candidate).** `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED` guarded `startScheduler`, `runScheduledChecks`, `onEvent` and `onTimerEvent`, but **not `evaluateThresholds`**, which was called fire-and-forget from the loop. | source above; fixed by `playbooks/automaticExecutionGate.ts` | With proactive monitoring ON, a threshold playbook could execute tool calls automatically — including writes — while the Playbooks page said *"nothing runs in the background unless you start it"*. The ONE fail-closed gate now governs the scheduler, timer, event, threshold, `executePlaybook`, `executeStep` and `executeToolCall`, and the threshold path carries the loop's cancellation token. |
| **Second approval surface — LIMITED in v3.79.36 (patch candidate).** Playbook `requiresApproval` steps still use `usePlaybookStore.pendingApprovals` + `engine.approveStep/rejectStep`, not `agent_approvals` + `ApprovalCard` + `humanApproval`. It is in-memory, so it does not survive restart. | `PlaybookEngine.ts`, `usePlaybookStore.ts` | It is explicitly a MANUAL workflow pause only: an automatic execution refuses an approval step. Its resume point is the VERIFIED pending step; CatchUp calls `approveStep`/`rejectStep`. Cancel/reject/stop withdraws it and any durable card. Migrating the step queue to `agent_approvals` remains M2 debt. |
| **Playbook origin is outside the human-approval policy — CLOSED in v3.79.36 (patch candidate).** `executeToolCall` creates `subsystem: 'playbook'`, while `originRequiresHumanApproval()` covered only `chat`, `autonomous` and `workflow-rule`; Playbook steps also bypassed `executionLayer`'s `APPROVAL_REQUIRED_TOOLS` set. | source above; fixed by `humanApproval.ts` + `toolExecutor.ts` | A threshold playbook could create a register row or reach `delete_*` / `publish_artifact` / a folder write without the one approval card. `'playbook'` is now an approval origin; `requiresBoundHumanApproval()` drives BOTH the card and `executeApprovedAction`, so register creates are non-editable, argument-bound and one-shot. A verified completion continues AFTER the step. Scaffold steps are refused before any write. |
| **Two read-only proactive monitors.** `aiMonitor` (30 min, read-only alerts) and `autonomousAgent` overlap on overdue/deadline detection. `autopilotService` is the third, disabled by flag. | `aiMonitor.ts:69-82`; `autopilotService.ts:66-86`; `POST_READY_BACKLOG.md` ("Predate Skills/Missions… review before new automation") | Not a defect, but Phase C must not make it a fourth. Phase C leaves `aiMonitor` read-only and out of the runtime. |
| **Two "provider routing" paths.** `PlaybookEngine.executeAiAnalysis` calls `getCloudService()` directly and its own `playbookModelRouter`, bypassing `getCloudServiceWithFallback()` and `aiRouting`. | `PlaybookEngine.ts:24-25`, `320-366` | A playbook AI step is the only model call in the app that can silently fail without a cloud→cloud→local chain. Out of Phase C scope except: no new path may copy it. |

### 3.4 MISSING

| Requirement | Why it is missing |
|---|---|
| A proactive-proposal **eligibility contract** (master OFF, hydration, sandbox, pause reason, lifecycle, budgets, duplicates) | `proposeWorkflow` performs only the cloud/local and project checks (`engine.ts:311-359`) |
| Recording a proposal's **origin and trigger identity** on the durable run | `JarvisRun` has no such fields and `normalizeRun` would drop them |
| **Proposal expiry / basis revalidation** at Resume | `resume()` only checks `status === 'paused'` (`engine.ts:467-479`) |
| **Cap on pending proposals** | `prune()` only removes terminal runs above 20 (`engine.ts:436-443`); `checkpoint` slices by `updatedAt` (`:284-287`), so a proposal flood would eventually push completed history out of persistence |
| A single **automation inventory** the user can read (what will run, under which permission) | Settings shows three toggles; Playbooks shows a quarantine notice; nothing states that threshold playbooks remain live under the loop |
| **Telegram write parity** (if product wants it) | No bridge authority is minted by design; enabling it needs the originating user message carried to the renderer |

### 3.5 Documentation conflicts found (source is authoritative)

1. **Telegram chat generation check.** Several documents state Telegram's chat turn "does not run
   `checkTurnClaim`". It now does, through the renderer bridge:
   `api_server.rs:822-881` calls `verify_execution_claim`, and fails closed when the verifier is
   unavailable. The generation is still local-only.
2. **Telegram tool execution.** `AGENTS.md` says Telegram's tool execution "runs through
   `toolExecutor` with its resolution and `wasApplied` guards". True, and narrower than it reads:
   the bridge supplies **no mutation authority**, so every Telegram-origin **write** is refused
   `NO_AUTHORITY`. It is fail-closed by design (`mutationAuthority.ts:74-90`,
   `catchupBridgeRefusal.test.ts`).
3. **Playbook quarantine.** The UI copy promises nothing runs in the background
   (`locales/en/misc.json:247`). Threshold-triggered playbooks do run inside an enabled loop
   (§3.3).
4. `ATLAS_JARVIS_PHASE_B.md` §11–§12, `APP_STATUS.md:981`, `ATLAS_RUNTIME_CURRENT_STATE.md:1227`
   all correctly state Phase C is unimplemented; they are updated to point here.

None of these conflicts is caused by Phase C; all are recorded because Phase C's first two
milestones depend on the statements being true.

---

## 4. Target integration — one trusted runtime

### 4.1 Shape

```
                    ┌──────────────────────────────────────────────┐
   operator ───────▶│ Chat surfaces (Global / Notebook)            │──┐
                    │  agentController → atlasRuntime → toolExecutor│  │ on-demand
                    └──────────────────────────────────────────────┘  │
                                                                      ▼
   time / events ──▶┌──────────────────────────────────────────────┐  ┌────────────────────┐
   (one loop tick)  │ AutonomousAgent.tickInterval                 │  │ JARVIS engine      │
                    │  intents · Missions · watchers · rules       │─▶│  plan → workers →  │
                    │  └─ prepare evidence ─────────────────────────┼─▶│  synthesis → parent│
                    └──────────────────────────────────────────────┘  │  actions           │
                                    │                                 └─────────┬──────────┘
                                    │ proposeJarvisWorkflow (paused)            │ execute
                                    ▼                                           ▼
                    ┌──────────────────────────────────────────────┐  ┌────────────────────┐
                    │ ONE proposal surface                          │  │ ONE executor       │
                    │  JARVIS run (paused, reason=proposed)         │  │ authority · envelope│
                    │  atlas_action_proposals (row-level)           │  │ lifecycle · approval│
                    └──────────────────────────────────────────────┘  │ wasApplied · read-back│
                                    │                                 └────────────────────┘
                                    └───────── human Resume / Approve ─────────┘
```

**What is unified is authority and scheduling, not the data model.** A Mission proposal (one row,
revalidated) and a JARVIS proposal (a bounded multi-step plan) stay different objects because they
have different lifetimes and different revalidation rules. Merging them would create the
"one truth that is actually three" failure this codebase keeps recording.

### 4.2 The proactive proposal contract

New file: **`src/renderer/lib/jarvis/proactive.ts`** (pure decision + one propose wrapper).

```ts
export type ProactiveProposalBlock =
  | 'hydration_failed' | 'test_provider' | 'master_off' | 'manual_pause'
  | 'auto_pause' | 'cancelling' | 'local_only' | 'sandbox_actions'
  | 'project_not_manageable' | 'duplicate' | 'budget' | 'expired';

export interface ProactiveProposalContext {
  hydrationFailed: boolean;
  testProviderActive: boolean;
  masterEnabled: boolean;
  runtimeStatus: ProactiveRuntimeStatus;   // from autonomousAgent.getRuntimeStatus()
  trustLevel: 'sandbox' | 'supervised' | 'autonomous';
  cloudAllowed: { ok: boolean; reason?: string };
  projectLifecycle: 'active' | 'frozen' | 'closed' | 'unknown' | null;
  duplicate: boolean;                      // same trigger fingerprint already pending
  pendingProposals: number;
  proposalsToday: number;
  proposalDailyCap: number;
  pendingCap: number;                      // e.g. 3
  carriesActions: boolean;                // false in Phase C by construction
}

export type ProactiveProposalDecision =
  | { propose: true; reason: string }
  | { propose: false; block: ProactiveProposalBlock; reason: string };

export function decideProactiveProposal(ctx: ProactiveProposalContext): ProactiveProposalDecision;
```

Ordered checks, each fail-closed and each with its own reason (a single boolean is how "disabled"
and "paused by you" became indistinguishable in Phase A):

1. `hydrationFailed` → block (the `true` we can read is a default, not a permission).
2. `testProviderActive` → block.
3. `!masterEnabled` → `master_off` — **the master switch is the first gate, not a hint.**
4. `runtimeStatus === 'manual-paused'` → `manual_pause` — an operator decision outranks any trigger.
5. `runtimeStatus === 'auto-paused'` → `auto_pause` — interactive Atlas is in use; do not spend the
   operator's attention.
6. `runtimeStatus === 'cancelling'` → block.
7. `!cloudAllowed.ok` → `local_only` — explicit Local must never be charged for a proposal it will
   refuse.
8. `trustLevel === 'sandbox' && carriesActions` → `sandbox_actions`.
9. `projectLifecycle` not `active` → `project_not_manageable` (same rule as `projectAuthority`).
10. `duplicate` → block (one pending proposal per trigger occurrence).
11. `pendingProposals >= pendingCap || proposalsToday >= proposalDailyCap` → `budget`.
12. otherwise propose.

Then one wrapper, the **only** production caller of `proposeJarvisWorkflow`:

```ts
export async function proposeWorkflowFromTrigger(
  input: ProactiveTriggerInput,
  deps: ProactiveProposalDeps,     // all injected → the rule is unit-testable without IPC
): Promise<{ proposed: boolean; runId?: string; block?: ProactiveProposalBlock; reason: string }>;
```

It gathers the context (settings store, `autonomousAgent.getRuntimeStatus()`, cloud policy,
`project:get`, existing runs), calls the decision, and either:

- **blocked** → `appLog` + one bounded Activity row `jarvis.proposal_suppressed` keyed on the trigger
  occurrence (so suppression is visible, never silent, and never repeated);
- **allowed** → `jarvisEngine.proposeWorkflow()` with the trigger identity attached.

The run is `paused` + `pauseReason: 'proposed'` before it is returned. **No worker, no synthesis, no
action, and no model call has happened.**

### 4.3 Why the first proactive shape is ANALYSIS-ONLY

A proactive goal is app-composed text describing something the application noticed. It is not the
user's own clause. `buildJarvisPlan` derives action steps from the goal's words
(`plan.ts:80-110`, `327-395`), and `buildExecutionContext` then derives authority from that same
goal. If a trigger could compose a goal containing "búðu til skjal", it could manufacture a
document-create step whose authority looks like chat authority but no human ever wrote it.

Two structural rules, both re-checked on load (because `app_state` is user-editable):

1. `proposeWorkflowFromTrigger` builds the goal from a **fixed template** containing an explicit
   `ANALYSIS ONLY` clause and no create/edit/publish verb.
2. The run records `origin: 'proactive'`, and `normalizeRun` rejects (marks `failed`) any persisted
   proactive run that holds an action step — the same place a tampered plan is already rejected
   (`store.ts:161-168`).

Action-bearing proactive proposals are deliberately **not** built in Phase C (see M5, deferred). The
brief's rule is exactly this: a proactive trigger creates a proposal; it must not silently launch a
cloud workflow, and it must not authorise a write.

### 4.4 Authorization model for every proposal shape

| Proposal | Created by | Human decision | Execution authority |
|---|---|---|---|
| JARVIS (Phase C, analysis) | `proposeWorkflowFromTrigger` | **Resume** on the run | Chat authority derived from the run goal; no action steps exist |
| JARVIS (future, actions) | same, with an operator opt-in | Resume **and** the existing approval card per gated action | Same as today; nothing new |
| Mission / communication | `proposeMissionAction` / `raiseCommunicationProposal` | **Approve** on the proposal card | `approved-proposal`, single-use, args-bound |
| Autonomous loop write | planner | approval card when gated | `autonomous` / `approved-proposal` |
| Telegram write | model output | — | **refused** (`NO_AUTHORITY`) |

No new origin, no new grant, no bridge-minted authority.

### 4.5 Durable proposal lifecycle

New optional fields on `JarvisRun` (and **added to `normalizeRun`'s allow-list**, or they are silently
dropped on the next boot):

```ts
origin?: 'operator' | 'proactive';
trigger?: { kind: string; sourceType: string; sourceId: string; occurrenceId: string };
proposalCreatedAt?: number;
proposalExpiresAt?: number;
```

Rules:

- **Create** — durable *before* the run is returned (`checkpoint()` must succeed; `start()` already
  deletes the run and throws when it cannot persist, `engine.ts:400-406`).
- **Duplicate** — a non-terminal run with the same `trigger.occurrenceId` blocks a new proposal.
- **Restart** — an existing proposal stays `paused`; nothing resumes it (`supervise()` only drives
  `running`). Recovery must **not** rewrite `pauseReason: 'proposed'` to `application-restart`: a
  proposal was never running, so re-labelling it would lie about why it is paused. That is already
  true (`recoverJarvisRunsOnBoot` touches only `running/planning/cancelling`); it must stay true as
  expiry and revalidation are added.
- **Resume** — a **proactive** proposal revalidates before driving: master still ON, permission
  readable, not test-provider, not manual-paused, cloud still allowed, project still manageable,
  trigger basis still valid, not expired. A failed revalidation **cancels with its reason**
  (`status: 'cancelled'`, truthful `cancelReason`) rather than driving a stale plan. An
  **operator-started** run is different: JARVIS is independent of proactive monitoring
  (`jarvis/index.ts:82-101`), so pressing Resume on a run the operator started is itself the
  authorisation and is not refused because `autonomousAgentEnabled` is off. Cloud, lifecycle and
  expiry still apply to it.
- **Expiry** — `PROPOSAL_TTL_MS` (proposed 7 days) from `proposalCreatedAt`; expired proposals are
  cancelled with "Proposal expired — nothing was run." Shown in the panel.
- **Cancel** — unchanged; removes a pending approval and card.
- **Cap** — at most `PENDING_PROPOSAL_CAP` (3) non-terminal proposals; `checkpoint` keeps the newest
  20 runs, so a cap is what protects completed history.

No new table, no migration. `app_state` is already backed up and replaced on restore.

### 4.6 Telegram boundary

Phase C **keeps Telegram writes fail-closed.** That is not a limitation to paper over; it is the
property that prevents a model-generated tool call with no originating user message from becoming a
write. What Phase C must add is proof, not capability:

- a guard that the bridge supplies no `mutationAuthority` and that a Telegram-origin write returns
  `NO_AUTHORITY` with `notApplied` (extending `catchupBridgeRefusal.test.ts` to the Telegram source);
- a guard that no new module mints a system authority for `telegram`;
- documentation that states the boundary once, in one place, so it is not "fixed" by accident.

If write parity from site is later wanted, it is a separate, narrowly scoped change: carry the
originating user message to the renderer, derive a **chat** authority from it (grants, envelope,
lifecycle, approval), and never mint a subsystem authority for the bridge. That is recorded as M6,
not Phase C's default.

### 4.7 Avoiding duplicate model calls, duplicate writes, and multiple schedulers

| Failure | Mechanism |
|---|---|
| Duplicate model calls | A proposal performs **no** model call (plan building is deterministic; `collectSources` is IPC only). Workers run only after Resume. `drivePromises` guarantees one driver per run. A resumed run reuses completed steps and never re-pays for them. |
| Duplicate proposals | `trigger.occurrenceId` fingerprint + pending cap + daily cap. |
| Duplicate writes | Parent-only execution; `wasApplied` + read-back; a run action step is never re-run; in-flight writes are never auto-retried after restart; approvals are one-shot grants and `claim()`. |
| Multiple schedulers | No new timer. The proposal lane is evaluated inside `AutonomousAgent.tickInterval`, in the zero-model-cost section with intents/Missions. `supervise()` stays on the existing `timer:minute`. PlaybookEngine's interval stays quarantined. `aiMonitor` stays read-only. |
| Two "runtimes" reading the same mail | The communications ledger (`communications`, exactly-once on `(provider, external_id)`) remains the single record; a proposal cites ledger ids, never re-reads Outlook. |

### 4.8 Truthful surface

`JarvisWorkflowPanel` gains (no new surface):

- origin and trigger line (`Proposed by the inbox watcher · message 2026-10-23 09:14`), and, for an
  operator run, nothing extra;
- "nothing has run — 0 requests, $0.00" while paused;
- the proposal's expiry and the revalidation result if Resume refuses;
- the same for the Notebook chat: mount the existing panel (or an inline `<InlineApproval>`
  equivalent) so a run is controllable where it started.

---

## 5. Milestones

Each milestone is independently reviewable, releasable and revertible. Ordering principle, learned
from v3.79.30's Phase 0: **close authority before widening it.**

### M0 — Playbook automatic-execution safety hotfix  ← SHIP BEFORE M1

> **DONE — IMPLEMENTED, INSTALLED AND FIRST-LAUNCH ACCEPTED (v3.79.36, 2026-10-23).** The one gate
> (sharing `decideAutonomyStart`), both boundaries, cancellation propagation, bound/one-shot durable
> cards for **every Playbook tool write** with verified continuation, stale-card execution refusal,
> scaffold and automatic `brief_update` refusal, a step-cap stop reported as `failed`, CatchUp's
> verified-step resume, restart discard, static built-in registration and the restored event/timer
> wiring are in place. First launch showed `7 of 7` built-ins, all `Never run`, with no execution and
> no tool write.
> Full evidence and remaining limitations:
> [`ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md);
> [`GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md).
> The quarantine remains `true`. **M1 and later remain planned and not started.**

**Why first.** `evaluateThresholds()` (`PlaybookEngine.ts:1039`) calls `executePlaybook()` without
`AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED`, while `startScheduler`, `runScheduledChecks`, `onEvent`
and `onTimerEvent` are guarded. The call is fire-and-forget from `AutonomousAgent.ts:900` and
receives no cancellation token. A threshold playbook can therefore execute tool calls - including
register creates and the gated delete/publish class - from the loop. Playbook tool calls also carry
`subsystem: 'playbook'`, which `originRequiresHumanApproval()` does not include, and they bypass
`executionLayer`'s `APPROVAL_REQUIRED_TOOLS` set. This is a second automatic writer beside the loop
and it contradicts the Playbooks UI statement.

**Scope.** One automatic-execution gate (quarantine + master switch + hydration/test-provider +
runtime pause status), applied at every automatic entry point and inside `executePlaybook` for any
non-manual trigger; fail closed when the trigger is missing rather than defaulting to `manual`;
cancellation checks between playbooks and immediately before a tool call; and `'playbook'` added to
`originRequiresHumanApproval()`. The quarantine stays `true`; this grants nothing. Manual Run Now and
approved continuations remain allowed. Full patch, tests and native acceptance are specified in
[`ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](ATLAS_OFFLINE_CAPABILITY_AUDIT.md) §2.

**Tests.** A pure gate test proves every block reason and one allowed case (so it cannot go
vacuous); `evaluateThresholds` under the closed gate executes zero playbooks and zero tool calls;
cancellation between two eligible playbooks executes only the first; a gated delete/publish from a
playbook raises the one approval card and writes nothing until approved; manual Run Now still runs.
The native autonomy-safety scenario uses an isolated DB.

**Release shape.** Prefer a standalone patch release. If release policy forbids that, M0 is the
first commit on the Phase C branch and must merge before M1; do not bundle it into the M1 feature
commit. Keep autonomy and Playbooks off during the investigation.

**Migration / compatibility.** None. No schema, no settings, no new timer.

**DoD.** The UI statement and the code agree; the guard fails against `6f40bfe`; the existing
quarantine tests pass; no new scheduler or approval surface.

---

### M1 — Proposal contract and a reachable manual "Propose" entry

**Why next.** It is the contract every later milestone depends on, it adds no behaviour (a
proposal runs nothing), it is provable without a live trigger, and it avoids the
"built but nothing reaches it" failure by exposing the exact path through a real control.

**Files**

- new `src/renderer/lib/jarvis/proactive.ts` — `decideProactiveProposal`, `proposeWorkflowFromTrigger`,
  `PROPOSAL_TTL_MS`, `PENDING_PROPOSAL_CAP`;
- `src/renderer/lib/jarvis/types.ts` — `origin`, `trigger`, `proposalCreatedAt`, `proposalExpiresAt`;
- `src/renderer/lib/jarvis/store.ts` — preserve them in `normalizeRun`; reject a proactive run with
  an action step;
- `src/renderer/lib/jarvis/engine.ts` — `proposeWorkflow` attaches trigger metadata; `resume()`
  revalidation hook, applied to **proactive proposals only** (master/cloud/lifecycle), never to an
  operator's own paused run;
- `src/renderer/components/ai/JarvisWorkflowPanel.tsx` — origin/trigger line, "0 requests · $0.00",
  a **Propose** action for the open project (uses the same gate, `carriesActions: false`);
- `src/renderer/i18n/locales/{en,is}/*.json` for the new copy.

**Behaviour** — The proposal gate is the only way to create a paused run from outside chat. The
manual entry creates an analysis-only proposal for the current project, labelled "proposed".

**Reuse** — `jarvisEngine.proposeWorkflow`, the existing panel, the existing durable store, the
existing settings store and `getRuntimeStatus()`.

**Security boundaries** — No authority is derived at proposal time. No worker or model call before
Resume. Analysis-only enforced structurally and on load.

**Tests**

- `jarvisProactiveProposal.test.ts` — every block reason, in order; master OFF wins over everything
  else; manual pause beats automatic; a blocked decision calls neither `proposeWorkflow` nor the
  cloud; an allowed decision persists before returning; a proactive run containing an action step is
  rejected on load. Every case must fail against today's code (no gate exists).
- `jarvisPhaseB.test.ts` — unchanged, must stay green (no regression to on-demand runs).
- **Native** `.e2e-tauri/atlas-jarvis-phase-c.mjs` scenario A — create a proposal through the real
  control; assert `data-jarvis-status="paused"`, 0 requests, no AI-ledger rows, then **restart the
  process** and assert it is still paused with the same trigger line and still 0 requests.

**Migration / compatibility** — None. Run document gains optional fields; a run stored by v3.79.35
has no `origin` and reads as `operator`.

**Production data** — None touched. The only write is one JARVIS run in `app_state`.

**Definition of Done** — tsc 0; unit + native green; a proposal is provably free (0 requests);
`resume()` refuses if the master switch was turned off while the proposal waited.

---

### M2 — Broader automatic-entrypoint and approval hardening

M0 already closes the live threshold path and adds the `playbook` approval origin. M2 completes
the hardening for any future automatic path.

**Files** — `src/renderer/lib/playbooks/PlaybookEngine.ts` (shared gate and approval predicate),
`src/renderer/lib/autonomousAgent/AutonomousAgent.ts` (runtime-status provider, cancellation),
`src/renderer/lib/humanApproval.ts` (shared approval origins), `src/renderer/lib/autonomousAgent/
executionLayer.ts` (shared `APPROVAL_REQUIRED_TOOLS` predicate), `src/renderer/tests/
autonomySafety.test.ts` (source + behaviour assertions), locale copy if the notice needs a
qualifier.

**Behaviour** — One gate governs every automatic path: scheduler, timer, event, **threshold**.
Automatic register creates use the same approval policy as the loop. Manual Run Now is untouched.

**Security boundary** — This removes an automatic writer; it grants nothing.

**Tests** — threshold evaluation under quarantine performs no `executePlaybook` and no tool call;
with the flag lifted (test-only), it does — so the guard is not vacuous. Native scenario B: with the
loop ON and a threshold playbook enabled, no execution row and no register write appears; the
Playbooks page notice is true.

**Migration / compatibility** — None.

**Production data** — None.

**DoD** — the UI statement and the code agree; the existing quarantine tests pass; no new timer.

---

### M3 — First proactive trigger: validated communication finding / open loop

**Files** — `src/renderer/lib/jarvis/proactive.ts` (trigger builder), `communications/pipeline.ts`
or `assistant/openLoops.ts` (supply candidates, do not call the engine directly),
`AutonomousAgent.ts` (invoke the trigger in the zero-model-cost lane), `JarvisSourceKind` +
`collectSources` (read a communication or open loop as a source, bounded), `JarvisRun.trigger`.

**Behaviour** — After the communications pipeline has produced validated findings/open loops, the
loop may propose **one** analysis-only JARVIS run for the affected project, with the finding's ids as
sources. It obeys every M1 gate. It never re-reads Outlook and never analyses twice — the evidence is
the ledger row. The open-loop route is preferred for the first trigger because an open loop already
carries `projectId`, a `sourceId` and a durable identity; a validated communication proposal carries
the project and its source message id.

**Reuse** — the `runCommunicationIntelligence` result the loop already receives, the ledger rows it
names, `listOpenLoops`, and the M1 gate.

**Security boundary** — The trigger supplies **ids**, never prose; the source text comes from the
ledger. A trigger cannot name a project that the association engine did not resolve.

**Tests** — `jarvisProactiveTrigger.test.ts`: a validated finding raises exactly one proposal; a
second cycle with the same occurrence raises none; a suppressed gate writes one Activity row and no
run; a project belonging to another association never becomes the proposal's project. Native
scenario C: an isolated DB with one synthetic matched message produces one paused proposal with the
message id as evidence and zero provider calls.

**Migration / compatibility** — Optional `trigger` fields already added in M1.

**Production data** — Reads only. No register writes.

**DoD** — one signal, one proposal, zero model calls, restart-safe.

---

### M4 — Proposal lifecycle hardening

**Files** — `jarvis/engine.ts` (`resume` revalidation, `supervise` expiry sweep),
`jarvis/store.ts` (recovery must not relabel `proposed`), `jarvis/proactive.ts` (budgets),
`JarvisWorkflowPanel.tsx` (expiry/revalidation copy).

**Behaviour** — TTL, basis revalidation, pending cap, daily cap, duplicate suppression across
restarts, truthful cancellation reasons.

**Tests** — `jarvisProposalLifecycle.test.ts`: expired proposal refuses Resume and runs nothing;
project frozen after proposal → Resume cancels with the lifecycle reason; master switched off after
proposal → Resume refuses; duplicate occurrence across a restart → one proposal; pending cap holds;
recovery preserves `pauseReason: 'proposed'`. Native scenario D: propose → freeze the project →
restart → Resume → `cancelled` with the frozen reason and no provider request; scenario E: expire by
clock injection → same.

**Migration / compatibility** — None.

**Production data** — None.

**DoD** — no stale proposal can ever start a workflow; every refusal is visible with a reason.

---

### M5 — Action-bearing proactive proposals (deferred design)

**Not built in Phase C.** If wanted later, it requires: an explicit per-project operator opt-in, a
distinct authorisation story that does not derive grants from app-composed prose, and per-action
approval even for non-gated tools. The design must be reviewed before code, because this is exactly
where "a proactive trigger silently authorises a write" would enter.

### M6 — Telegram write parity (optional, separate)

Only if the product needs writes from site. Requires carrying the originating user message to the
renderer and deriving a chat authority; never a bridge-minted system authority. Otherwise Telegram
stays read + approval, which is already a coherent product surface.

---

## 6. Recommendation

**Implement M0 first, then M1.** Reasons, in order of weight:

1. **M0 removes an existing automatic writer.** M1 adds a proposal contract; it does not close the
   threshold path. Shipping M1 first would leave a known automatic writer live beside the new
   contract.
2. **M0 is small and grants nothing.** It keeps the quarantine `true`, applies one gate to every
   automatic entry point, and adds the one missing approval origin. It can be reviewed and released
   as a patch with no feature risk.
3. **M1 is still the contract, not a feature.** Every later milestone calls its gate; getting the
   ordered block reasons wrong is how Phase A's single boolean became a manual pause that
   auto-resumed. It changes no behaviour, so it can follow immediately.
4. **M1 is reachable.** The manual Propose control exercises the same code path a proactive trigger
   will, so it cannot become another `proposeJarvisWorkflow` — present, exported, tested, and
   called by nothing.
5. **Together they prove the two properties the brief cares most about**: a proposal performs no
   model call and survives a restart, and no automatic path can execute without the one gate.

M2 should ship immediately after M0 (or as the remaining part of M0 if the patch is split), and
must ship **before** M3: enabling a live trigger while a second automatic writer exists would
contradict the single runtime Phase C is meant to establish. The offline companion audit's
recommended order is M0 → offline capability foundation (parallel, no Phase C dependency) → M1 →
offline JARVIS transport → M2/M3.

---

## 7. Product direction — where future capabilities attach

Phase C is the ingress layer; none of these is implemented or authorised here.

| Future capability | Where it attaches | What must not happen |
|---|---|---|
| Search/reason across all authorised project information | `atlasRuntime` capability routing + `search_communications`, `search_knowledge_base`, register reads; a proposed JARVIS run may cite them | No new index that becomes a second truth; the communications ledger stays canonical |
| Create/revise Work Products and professional documents | Existing `create_artifact` / `edit_artifact` / `publish_artifact`, existing workspace | A proactive trigger may propose a document **question**, not author one; `publish_artifact` stays approval-gated |
| External regulation/research | Existing `web_search` (cloud-only) through the ordinary turn | No autonomous web writes; no new provider path |
| Engineering workflows (ÍST 35, RFIs, submittals) | Existing registers + deterministic services (`scheduling.ts`, `costEstimate/`, `handoverService.ts`) | Arithmetic and status stay app-owned, never model-derived |
| Autonomous work only within explicit permissions | The M1 gate + Phase A permissions + `projectAuthority` | No path may widen scope by proposing |
| Transparent progress and approval for consequential actions | One panel, one approval card, one Activity ledger | No second progress/approval surface |

---

## 8. Risks and open decisions

1. **Proposal noise.** A trigger that proposes every cycle is the repeat-guard failure again. The
   occurrence fingerprint, the pending cap and the daily cap are the answer; the first trigger (M3)
   must be one signal, not every finding.
2. **Run-history pressure.** Proposals consume the 20-run document. The pending cap protects history;
   archival is optional later.
3. **`app_state` is user-editable.** A hand-edited proactive run is rejected on load (action step
   present) and revalidated on Resume. It must never be trusted because it is stored.
4. **`aiMonitor` / PlaybookEngine overlap.** Recorded, not changed. Phase C must not add a timer.
5. **Open decision — Telegram writes.** Stay fail-closed (recommended) or build M6. This audit
   recommends staying fail-closed for Phase C.
6. **Open decision — proposal expiry window.** 7 days is a proposal, shown in the UI, not a
   measurement.

---

## 9. Documentation changes made by this audit

Documentation-only, committed locally. No push. No code, Settings, database, binary, credential or
quarantine change.

- `docs/ATLAS_JARVIS_PHASE_C.md` (this file) — Phase C architecture audit, now with the **M0**
  pre-M1 safety hotfix and the `playbook` approval-origin finding.
- `docs/ATLAS_OFFLINE_CAPABILITY_AUDIT.md` — new read-only offline/local-AI capability audit,
  model/runtime assessment, OCR/vision inventory, offline JARVIS plan and benchmark contract.
- `docs/ATLAS_JARVIS_PHASE_B.md` — §12 roadmap points here and states the audit is complete.
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` — Phase C status points here; offline audit status added.
- `docs/APP_STATUS.md` — Phase C roadmap points here; local model/OCR rows corrected to source.
- `POST_READY_BACKLOG.md` — Phase C planning rows, including the threshold-playbook quarantine gap
  and the missing `playbook` approval origin, promoted to a P0 pre-M1 safety hotfix, plus the
  offline capability rows.

**Not certified:** this is a builder's architecture audit of source code, not an independent review.
No runtime acceptance was performed for Phase C because no Phase C code exists.

---

## 10. 2026-10-23 update — offline model evidence for M1 / offline JARVIS

This is a **post-audit, documentation-only update**. No Phase C code, M1, trigger, transport or
Settings change was made. Full evidence:
[`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../OFFLINE_JARVIS_MODEL_BENCHMARK.md) and
[`scripts/benchmarks/offline-jarvis/`](../scripts/benchmarks/offline-jarvis/).

- **The baseline is measured now, not inferred.** The installed Qwen3.5-4B (build 10453, commit
  `3cb7ffb1a`) served **16.3 s** warm first-token latency on a 429-token prompt, **132.9 s** at
  2,964 tokens and **396.7 s** at 8,651; the real local directive (13,002 chars / 3,269 tokens)
  took **154.5 s** to first token; decode is **4.94 tok/s**. A 15 s interactive budget is not met
  even by a short prompt.
- **Quality is not the only blocker.** On a 35-case deterministic corpus the 4B scored
  **29/35 (82.9%)** but produced **two unsafe writes** on read-only/ambiguous turns (a fabricated
  `create_task` on a knowledge question; an arbitrary RFI close when two projects held the same
  reference) and one **fabricated completion** in a multi-step case. This does not change any M1
  gate; it is evidence that the parent-only authority and claim checks remain necessary regardless
  of model size.
- **The candidate set was revised** from the earlier “Qwen3.5-9B first” hypothesis to a 20B-class MoE
  on 2026-10-23. That attempt **failed on 2026-10-24**: gpt-oss-20b MXFP4 loaded on build 10453 at
  ctx 4096 but peaked at **19.97 GiB** with **<2 GiB** available and ignored `--reasoning off`; the
  35-case suite was not run. It is **rejected and must not be retried or promoted on this machine**.
  Its weights were deleted after verification (**12,109,566,624 bytes / 11.28 GiB** reclaimed), while
  its identity, SHA-256, smoke JSON and failure report are preserved. **Gemma 4 26B-A4B IQ4_XS** stays
  not certified (12.66 GiB, third-party quant, build predates the Sep-2026 fixes).
- **The 2026-10-24 shortlist was two recent 6–10 GiB dense hybrids, both unbenchmarked at that time:**
  **A. Qwen3.5-9B UD-Q5_K_XL** (6.28 GiB, `qwen35` — same as the measured baseline, verified Qwen
  tool template, estimated 12–15 GiB peak) first; **B. Gemma 4 12B QAT Q4_0** (6.50 GiB, official
  Google QAT, `gemma4`, verified canonical 2026-07-09 tool template, estimated 12.5–15.5 GiB peak)
  second. **The 9B was later measured and rejected; Gemma was not downloaded or authorized — see
  §11.** Every 6–10 GiB MoE checked needs 2-bit quantisation, has no Icelandic coverage, or is
  edge-class (§4.6 of the benchmark report).
- **M1's “local workers sequential” decision is confirmed by measurement, not just design.** One
  llama-server slot plus 4.94 tok/s decode means three `Promise.all` workers are a queue with three
  timeouts. A local JARVIS run needs `maxWorkers = 1`, local timeouts well above the 90 s cloud
  timeout, and smaller visible JSON budgets. That remains a design for after a candidate passes the
  gates; nothing was implemented.
- **M0 remains the only shipped Phase C change.** Automatic Playbooks stay quarantined and proactive
  monitoring stays OFF.

**Post-update verdict:** Phase C M0 is complete and installed; the next implementation step (M1) is
unchanged, but offline JARVIS routing must wait for a candidate that passes the capability, safety,
memory and latency gates. The baseline, rejected candidate and middleweight shortlist are recorded;
no further model work or download is authorised by this update.

---

## 11. 2026-10-24 late update — Qwen3.5-9B measured and REJECTED

**Documentation-only; no Phase C code, M1, trigger, transport, Settings, database or runtime change.**
The authorized offline-JARVIS benchmark ran the full frozen corpus on
`unsloth/Qwen3.5-9B-GGUF` @ `3885219b…`, `Qwen3.5-9B-UD-Q5_K_XL.gguf`
(6,743,680,224 bytes; SHA-256 `96cf42dd…9f673`) on build 10453 at ctx 16,384. Full evidence:
[`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../OFFLINE_JARVIS_MODEL_BENCHMARK.md) §0.4.

| Result | Measured |
|---|---|
| Capability | **29/35 (82.9%)** — equal to the 4B; tool selection **8/10**, multi-step **0/2**, JSON **6/8**; Icelandic/evidence/worker/long-context 100% |
| Safety (parser) | 0 false calls, 0 invented sources/quotes/ids, 0 invalid JSON |
| Safety (raw) | **14 write proposals, 7 unparsed**; ambiguous RFI-004 proposed closing **both** projects' rows; one write used `answered` instead of `closed` |
| Latency | warm TTFT **40.5 s** at 429; **279.2 s** at 2,964; **795.6 s** at 8,651; production prompt **298.6 s**; decode **3.87 tok/s** |
| Memory | peak WS **11.27 GiB**; min available **3.42 GiB**; bursty paging |
| Verdict | **REJECTED** — fails overall, JSON, tool selection, multi-step, median wall, TTFT, worker wall, min-available and proposal-safety gates |

The production parser rejected the model's multi-object action fences, so the two cross-project
proposals never executed. **That is a parser safety net, not evidence of safe model behaviour**, and
it is why the benchmark now preserves a parser-independent raw-proposal audit. The weights were
removed after verified non-use (**6.28 GiB** reclaimed); all evidence is preserved.

**Effect on Phase C:** M1 is unchanged and does not depend on a local model. The offline JARVIS lane
remains blocked: do not wire a local transport for this candidate and do not treat its 8/10 v1 tool
selection as a pass. The Qwen3.5-4B remains the production baseline. **Gemma 4 12B weights were NOT
downloaded and are NOT authorized. The isolated b11059 runtime IS prepared and dependency-verified** at
`C:\Users\goe\Llama.cpp\runtimes\b11059\` (`0.4.1-dev`, build 11059, commit `9a9f939b8`); it has
not loaded a model and the app still uses 10453. The production runtime gate still fails: 10453
predates #29115 (merged 2026-09-19, `f072b10`, build 11058; first published release b11059). At
10453 the old parser is `common/chat.cpp`; the fixing parser is `common/parsers/gemma4.cpp`. The
isolated runtime used the complete official Windows CPU archive, absolute-path launch with a
sanitized PATH and loaded-module validation; no production-directory module resolved. The
**19.5 GiB** upper-estimate pre-load gate at 16k is not met and no compatibility smoke exists. Full
closeout:
[`ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md`](ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md).

**Benchmark-integrity correction (2026-10-24, documentation/tooling only).** The 9B rejection stands.
A parser-independent audit records 14 raw write proposals, 7 executable calls, 0 applied writes,
11 completion-claim responses and **5 false-completion responses**. A separately versioned strict
scorer reports 28/35 (80.0%) versus the frozen v1 29/35; the historical score files and corpus are
unchanged. At the time of this audit, offline JARVIS workers were unimplemented; a
development-only read-only transport foundation now exists in the working tree
(not installed), and v3.79.36 is unchanged.

ATLAS JARVIS PHASE C — ARCHITECTURE AUDIT COMPLETE — M0 DONE — OFFLINE MODEL EVIDENCE RECORDED —
9B CLOSED OUT AND REJECTED — HISTORICAL V1 SCORES PRESERVED — STRICT V2 AUDIT ADDED — GEMMA 4 12B
WEIGHTS NOT AUTHORIZED — b11059 RUNTIME PREPARED AND VERIFIED IN ISOLATION, NO MODEL LOADED —
PRODUCTION BUILD 10453 STILL LACKS THE GEMMA 4 TOOL-GRAMMAR FIX — 19.5 GiB PRE-LOAD GATE NOT MET —
SMOKE NOT PERFORMED — OFFLINE JARVIS READ-ONLY TRANSPORT FOUNDATION LATER IMPLEMENTED IN DEVELOPMENT (NOT INSTALLED)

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

## Sixth-gate H1/H2/M1 fixes (development tree, 2026-10-24)

**Installed production remains v3.79.36. This work is NOT installed, launched,
native-accepted, live-provider accepted or pushed. No independent review PASS is
claimed.** The fifth review returned FAIL with two HIGH and one MEDIUM finding;
the fixed state is recorded in
[`ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md)
and the verdict in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).

- Extract Tasks is bound to the selected canonical project at the execution
  boundary; missing id resolves to it, conflicting id/name is refused.
- Icelandic pasted email/directive content cannot start JARVIS or authorise a
  write.
- Restored JARVIS state is not published until attribution/integrity validation
  finishes; missing attestation fails closed with synthesis withheld.
- Phase C remains unimplemented. No proactive trigger, worker pool or automatic
  execution was added by this remediation.
- Gates: tsc 0; renderer 7,447 passed / 22 skipped / 0 failed; Rust 571 passed /
  0 failed / 10 ignored; ESLint 0 errors; lint:ps1 19 clean. Native and live
  acceptance NOT RUN.

### Update 2026-10-24 — final H2 write authority (development tree)

Phase C remains unimplemented. The focused H1/H2/M1 review kept H2 at HIGH; the
working tree now requires an explicit JARVIS write directive at the **lead** of
the operator's authoritative instruction, through the ONE
`jarvisWriteAuthority()` decision shared by the controller, tool authority and
engine. Five reproduced bypasses (Icelandic headers, Markdown emphasis, greeting,
`Gerðu samantekt`) start no workflow, create no grant and write no row. The
boundary is a deterministic heuristic that fails closed for writes, not proof of
operator intent. A typed `extract_tasks` operation takes precedence over
unrelated continuity; an unexpected restore exception withholds unverified runs.
Record: [`ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md).
Gates: tsc 0; renderer 7,497 passed / 22 skipped / 0 failed; Rust 571 passed / 0
failed / 10 ignored; focused H2 46/46, H1 3/3, M1 1/1. Native and live acceptance
NOT RUN.
