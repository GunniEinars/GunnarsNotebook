---
paths:
  - "src/renderer/lib/autonomousAgent/**"
  - "src/renderer/lib/skills/**"
  - "src/renderer/lib/atlasActivity.ts"
  - "src/renderer/lib/actionProposals*"
  - "src/renderer/lib/presence.ts"
  - "src/renderer/lib/updateDiff.ts"
  - "src/renderer/lib/atlasInteractionSignal.ts"
  - "src/renderer/lib/autonomyPermissions.ts"
  - "src/renderer/lib/atlasMemory.ts"
  - "src/renderer/store/useAtlasProactiveStore.ts"
  - "src-tauri/src/commands/operator.rs"
  - "src/renderer/components/**/AtlasCommitmentsSection.tsx"
  - "src/renderer/components/**/ApprovalCard.tsx"
---
# Autonomous agent and commitments

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

| File | Purpose |
|---|---|
| `lib/autonomousAgent/AutonomousAgent.ts` | Loop, self-trigger suppression, pause reason, `getRuntimeStatus()` |
| `.../observationLayer.ts`, `planningLayer.ts`, `executionLayer.ts`, `reportingLayer.ts`, `types.ts` | Observe; prompts + plan validation; rate limit + approval gate; narration; `AUTONOMOUS_TOOL_WHITELIST` |
| `.../repeatGuard.ts`, `lib/updateDiff.ts` | Hard repeat suppression + escalation; no-op update refusal |
| `.../intentRunner.ts`, `routineRecurrence.ts`, `commitmentsDisplay.ts`, `commitmentStatus.ts`, `commitmentRuntime.ts` | Commitment runner, recurrence, UI grouping, truthful state, heartbeat |
| `.../domainEvents.ts`, `eventTriggers.ts`, `missions.ts` | Event vocabulary + matching; Mission type registry |
| `lib/skills/`, `lib/atlasActivity.ts`, `lib/actionProposals.ts` | Skills (the ONE `executor.ts`); Activity ledger; Mission proposals |
| `.../alertQuality.ts`, `atlasMessenger.ts`, `presenceTracking.ts`, `lib/presence.ts` | Alert gate; delivery chokepoint; presence |
| `.../osToast.ts`, `store/useAtlasProactiveStore.ts` | Native Windows toast for the `nearby` tier only (never `away`); live-append + unread badge for unprompted chat messages |
| `lib/atlasMemory.ts` | Legacy "Minni" memory: read-only, no writer, no prompt injection |
| `.../cancellation.ts`, `startDecision.ts`, `lib/autonomyPermissions.ts`, `lib/atlasInteractionSignal.ts` | Cancellation, start decision, permissions, activity signal |
| `src-tauri/src/commands/operator.rs` | `scheduled_intent_*` commands, `enforce_commitment_project_authority` |
| `components/dashboard/{AtlasCommitmentsSection,AutonomousAgentPanel}.tsx`, `components/ai/ApprovalCard.tsx` | Commitments UI, dashboard, approval card |

## Rules

### Loop and planning
- One autonomous path: observe -> plan -> execute through `AutonomousAgent`/`executionLayer.ts`. Never add a parallel agent pool or call `toolExecutor.execute()` from a side path; new background insight = a planning-layer step. (§ second agent system)
- Ladder: urgency 0 -> 3h, <5 -> 2h, <10 -> 1.5h, <15 -> 1h, else 35 min; urgency > 9 allows 2 actions/cycle; keep `clampToWatcherIntervals()` in `scheduleNextTick()`. In the loop, the Mission sweep `runDueMissions()` and the inbox/calendar polls run BEFORE the rate-limit gate; 90s self-trigger cooldown; steps 2+ of an authorised multi-action cycle skip the inter-step rate limit. Time reminders run on the app heartbeat: `commitmentRuntime.ts` (on `timer:minute`) is the ONE production caller of `runDueIntents()`, so reminders fire with proactive monitoring OFF; `AutonomousAgent.ts` must NOT call it (`loopInvariants.test.ts`). (§ loop orderings; § P1-03)
- Every actionable row in the planning prompt carries `[id:…]`; no section gives an affirmative `create_*` instruction for existing rows. Guard: `planningPromptIds.test.ts`. (§ Atlas autonomous agent)
- `planningLayer` discards the WHOLE plan on the first step outside `AUTONOMOUS_TOOL_WHITELIST`: never name a tool in a prompt the whitelist lacks (and no stale whitelist entries). Guard: `loopToolReachability.test.ts`. Both prompts keep tier 2 (NEW MAIL / UPCOMING MEETING). (§ whitelist forbade; § defaults to live)
- Keep the post-`Restrict()` re-check of `Start` in `scripts/outlook_calendar.ps1`. The loop uses tools, never Skills. (§ defaults to live; § Atlas Skills)

### Repeat guard
- `checkRepeat()` is a hard filter: `update_*` 24h, `create_*` 72h, `log_email` 72h, `send_telegram_message` 12h keyed on PROJECT; default 24h. Suppression logs `skipped` with reason; only successful actions count; Escalate after `STUCK_THRESHOLD` (3). Guard: `repeatGuard.test.ts`. (§ must escalate)
- Each newly whitelisted verb needs a row identity in `repeatGuard` (`log_email` by subject, `link_entities` by edge `fromId->toId`). `diffUpdate()` refuses updates where every field already matches (`notApplied`). (§ whitelist forbade; § escalate, not repeat)

### Messaging and presence
- `deliverAtlasMessage()` is the ONLY composer/sender of alert-class messages; never call `telegram:sendPush` directly (it takes `{ text }`). Guard: `atlasMessenger.test.ts`. (§ Atlas talks back)
- Delivery by `userPresence` (`auto|atDesk|away`): chat at desk, toast when `nearby`, Telegram when away; no toast for `away`; `resolvePresence()` stays pure; a forced `away` reverts to `auto` on real activity. The `⚠️ Atlas alert — <project>` header is Telegram-only; dedup fingerprints the RAW validated message, never the channel-formatted text. (§ Atlas talks back)
- `create_*` register tools need approval via the shared `ApprovalCard` or Telegram buttons; both resolve the SAME `pendingApprovals` entry. (§ Atlas autonomous agent)
- Every model-authored user-facing line (incl. `plan.question`) passes imported `validateAlertMessage` (`alertQuality` rejects truncated, short, garbled and repetitive text; 6 h dedup); suppress rather than show. `hasExcessiveRepetition` needs 2+ repeated trigrams, exempts distinct digit anchors; re-measure on Icelandic alerts before changing it. (§ Every model-authored line; § repetition gate)
- `isSignificantAction` names the READS (`READ_ONLY_TOOLS`); a new write tool needs a `ROUTINE_ACTION_VERBS` phrasing. `buildRoutineNarration()` appends the plan's reasoning (skipped under 15 characters or when it restates the result); both system prompts describe `send_telegram_message` as how Atlas talks to the user; the planning prompt carries a `USER PRESENCE` line. Guards: `routineNarration.test.ts`, `presencePromptLine.test.ts`. (§ narrated the log)

### Reminders, Routines, Watches (`scheduled_intents`)
- ONE commitment primitive: no second scheduler/approval/scope logic. Conditions (`always|task_open|rfi_unanswered|deliverable_not_issued|event_upcoming`) are evaluated in TypeScript, never SQL; `event_upcoming` holds within `thresholdHours` (default 24, in `action_payload`); a missing, deleted or past event does not hold. A cleared reason EXPIRES with a reason, never fires; an unrecognised condition FIRES. Tools: `schedule_reminder`, `list_reminders`. Guard: `intentRunner.test.ts`. (§ act in the future; § Routines)
- Routines: `commitment_kind` (`deferred|routine`) + `recurrence_rule`. A Routine reschedules via `scheduled_intent_reschedule` (guard `WHERE id = ? AND status = 'claimed'`), never goes terminal; one-shots use `scheduled_intent_resolve`. `nextOccurrence()` is the ONLY recurrence computation: pure, LOCAL time, from now (no backlog), shapes `daily|weekdays|weekly|interval`; invalid input refused, never clamped. Notify only when the condition holds, else reschedule SILENTLY. Guard: `routineRecurrence.test.ts`. (§ Routines)
- `checkScopeBlocksWrite()` runs first in `schedule_reminder`; ambiguous scope refuses; a deleted project expires the Routine. `scheduled_intent_set_status` accepts only `pending|paused|cancelled`. Actions are `notify|run_skill` only; unknown actions are REJECTED. Guard: `commitmentsDisplay.test.ts`. (§ Routines)
- Event watch: `commitment_kind='routine'` + `trigger_kind='event'`, no cadence; a fire stamps `fired_at`, stays pending. `scheduled_intent_due()` MUST filter `trigger_kind='schedule'`. (§ semantic event triggers)
- `emitDataChanged()` stays the one write boundary; derive an event only from real before/after. `domainEvents.ts` owns exactly 10 types (`task.created|completed|due_date_changed|updated`, `rfi.created|status_changed|updated`, `risk.created|status_changed`, `deliverable.status_changed`); ONE event per mutation, most specific wins. `eventTriggers.ts` matches, `intentRunner.ts` evaluates; never a second executor. Idempotency `(commitmentId, eventId)`; loop prevention via `correlationId`, not `origin`. `startEventTriggers()`/`stopEventTriggers()` are owned by `AutonomousAgent.start()`/`stop()`: Watches fire only while the opt-in proactive runtime runs, so a disabled agent is really disabled. Guard: `delivery5Events.test.ts`. (§ semantic event triggers)
- A commitment with no `projectId` matches nothing; only the resolved canonical id is stored. Chat watch creation: bounded `watch` register, CREATE-ONLY single-use grant for exactly ONE app-resolved row, event concept must be emittable by that entity, `action` = `notify` only; a duplicate creates no row and no applied-write record (`notApplied`) and replies "A watch on … is already saved — nothing new was created" (the old "Already watching/monitoring" wording is asserted absent); starts no model/worker. Guard: `eventWatchAuthority.test.ts`. (§ Event watches from chat; § P1-03)

### Skills
- A Skill is code, never a DB prompt: `id`, `version`, `scope`, `execution`, zod schemas, `execute(input, context)`. Chat `run_skill` and Routines go through the ONE `executor.ts`; duplicate `id+version` throws. `context.projectId` and `now` come from the caller. Failures are truthful codes (`missing_scope`, `invalid_output`, …). (§ Atlas Skills)
- `rfi_impact_review`: zero tools; an invented, duplicate or omitted RFI rejects the whole result; `label`, `materialCount`, `truncated` are derived by the app. `deadline_review` is deterministic. Guards: `skillExecutor.test.ts`, `rfiImpactReview.test.ts`. (§ Atlas Skills)
- A call-supplied project reference that fails to resolve REFUSES; only "no project named" inherits the route. A failed Skill reschedules a Routine, resolves a one-shot `expired`. `run_skill` is CLOUD-ONLY as a model-selected tool: never add it to `LOCAL_TOOL_NAMES`, loosen the RFI coverage validator or widen the production TTF to make it work locally (`atlasRuntime.test.ts`). (§ Atlas Skills)
- The `run_skill` enum is derived from the registry (`SKILL_IDS = listSkills()`), never hand-listed. A Routine records `skillVersion` and passes it, so a changed Skill fails as `version_mismatch`; a skill-backed Routine's input is validated at creation against the same `inputSchema` used when it fires. Atlas Reviews derives its actions from `listSkills()` and calls the same `runSkill()`; there is no Skills page, editor or marketplace. (§ Atlas Skills)

### Missions and proposals
- Missions: `commitment_kind='mission'` + `trigger_kind='mission'`; no second engine. `mission_status` (`active|needs_attention|completed|blocked`) is NOT `status`. Completion is a fact (`answered`/`closed`); `rejected`/`cancelled` or a deleted target BLOCKS; no model decides completion; Missions never write. (§ Missions Delivery 6)
- ONE `evaluateMission()` (event, `runDueMissions()` sweep, startup recovery). `update_mission` MUST re-arm `status='pending'` (`update_mission_rearms_the_row_so_it_can_be_evaluated_again`). Notify only on structured transitions (`mission_last_status`/`mission_last_impact`). Chat `create_mission` uses a CREATE-ONLY single-cardinality project-bound grant that authorises the commitment row ONLY (no worker, Playbook, message, task or register write); two targets or a read-only question yield no grant; the handler reads the persisted row back before reporting success; a duplicate creates nothing (`notApplied`, "… is already saved — no second one was created"). Impact analysis may raise `needs_attention` but never decides completion, target identity or a destructive action; a failed analytical substep never fails the Mission. Guards: `delivery6Missions.test.ts`, `missionChatAuthority.test.ts`. (§ Missions Delivery 6; § cloud conversation consent & outcome accuracy)
- Mission types are `missions.ts` registry entries; `evaluateTarget` is reporting-only; never branch on kind in `evaluateMission`. `fetchMissionTargets(targetType, projectId)` is project-scoped; deliverable vocabulary asserted against `DELIVERABLE_TERMINAL_STATUSES`, deadline field `plannedDue`. A passed deadline is `needs_attention`, not `blocked`; an explicit Mission deadline overrides the derived one; `deliverable_issuance` makes ZERO model calls. Matching uses the registry's `activationEvents`/`targetType`, so one type's events never wake another; a deliverable is labelled `code — title` via `registerLabel`. Guard: `delivery8MissionTypes.test.ts`. (§ Mission types are registry entries)
- Proposing creates NOTHING: task fields are deterministic (zero model calls); scope comes from `proposal.projectId`, never the open page. Revalidation checks the project, that the Mission is live, `needs_attention` and non-terminal, that the target exists, and that the type's evaluator says the outcome is not yet reached; expiry is state-based, never a timer.
- Mission -> proposal -> USER APPROVES THE EXACT ACTION -> revalidate -> `toolExecutor` -> `wasApplied()`. Only `create_follow_up_task` -> `create_task` via `MISSION_ACTION_CAPABILITIES`; frozen args executed verbatim; durable in `atlas_action_proposals` (UNIQUE `dedupe_key`); stale proposals EXPIRE; exactly-once via `claim()`; applying never completes a Mission; acknowledge is not approve. `parseNaturalLanguageDate` accepts `string|number|null|undefined`; keep real-executor test `createTaskRepro.test.ts`. Guard: `delivery9Proposals.test.ts`. (§ Missions may PROPOSE)

### Activity ledger
- COMMITMENTS = `scheduled_intents`, ACTIVITY = `atlas_activity`, INBOX = query `requiresAttention && resolvedAt IS NULL`. ONE writer `recordAtlasActivity()` (cannot throw); `ATLAS_ACTIVITY_REGISTRY` owns classification, unknown type REFUSED. `dedupeKey = eventType|sourceId|occurrenceId`, UNIQUE. `resolved_at`/`acknowledged_at`/`seen_at` stay separate; acknowledgement changes no project state. Record NOTHING for no-change reevaluations, no-finding Routine cycles, unmatched events, `DATA_CHANGED`, child Skill steps. Rows come only from verified structural outcomes; auto-resolution is deterministic and limited to the source (optionally the event type) that raised the row. Guard: `delivery7Activity.test.ts`. (§ Activity / Inbox)

### Autonomy safety
- `autonomousAgentEnabled`, `inboxWatchEnabled`, `calendarWatchEnabled` default `false` (fresh/corrupt); only explicit boolean `true` enables; unknown `aiTrustLevel` -> `supervised`. Permissions persist via `autonomyPermissions.ts`. Guards: `autonomySafety.test.ts`, `autonomyFailClosed.test.ts`. (§ 3.79.33 foundation + corrective)
- One switch, started/stopped via `decideAutonomyStart()`. The model cannot manage autonomy: `autonomous_enable|add_goal|complete_goal` stay removed; only `autonomous_list_goals` remains. Background paths take a `CancellationToken`; writes are classified by `writePredicate.ts`. `toolExecutor` rechecks the token at the tool boundary and again immediately before a write handler; a committed transaction settles and is never interrupted. The operator's interactive turn never receives the proactive token, so pausing proactive work never cancels or delays chat or an explicitly requested write; on-demand Atlas is never gated by `autonomousAgentEnabled`. (§ 3.79.33 foundation)
- `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true`; `autopilotService` dormant; `ruleEngine` runs via `toolExecutor` (`aiSource: 'workflow_rule'`) under a bounded project+tool system authority; a Frozen/Closed project refuses the write, and a rule that cannot establish authority is refused, never silently executed. Proactive code may only PROPOSE a paused JARVIS run. (§ 3.79.33 foundation)
- Auto-pause: `atlasInteractionSignal.ts` (surfaces `global_chat`, `notebook_chat`) emits `atlas:interactive_activity` at turn START only; pause reason `manual|automatic`; manual is never overridden; `resume('automatic')` needs an automatic pause AND `decideAutonomyStart()`. `getRuntimeStatus()` = `disabled|stopped|running|auto-paused|manual-paused|cancelling`. The signal carries `origin:'operator'` and no authority; Telegram, the loop and the Rust bridge never emit it. Repeated turns re-arm `scheduleAutoResume()`; a manual Pause clears the resume timer; an automatic resume when monitoring is no longer enabled stops instead of restarting; stop/shutdown clears the pause reason and timer; restore never calls start or resume. Guard: `atlasAutoPause.test.ts`. (§ 3.79.33 corrective)
- `atlas_memory` ("Minni") is legacy read-only; durable memory is `project_memory_assertions`, read explicitly via `list_memories`, never as an ambient chat or loop injection. (§ autonomous agent)

### Commitment truthfulness and lifecycle (P1-03, N-01)
- A stored Mission/Watch is intent, not proof of evaluation. `commitmentStatus.ts` (`deriveCommitmentTruth()`) is the ONE projection, fail-closed: `monitoring` only when the row's evaluator is live, else `Saved` + reason; all surfaces use it. Manual pause stops event triggers; automatic pause keeps them. Frozen/Closed -> `Saved — project parked`; unreadable/unrecognised lifecycle -> `Saved — project state unknown`. A saved-but-inert `create_mission`/`watch_for_event`/`schedule_reminder` reply says so and promises no notification or action; the JARVIS state prompt forbids calling a saved commitment armed. (§ P1-03)
- Lifecycle: `active` manageable; `frozen`/`closed` readable not managed; unrecognised = `unknown` fails closed; missing = Active. Missions and event Watches are project management; plain reminders/routines and global intents are allowed when parked. (§ N-01)
- Rust `enforce_commitment_project_authority`: check + INSERT in ONE `with_transaction` (`BEGIN IMMEDIATE`) for `commitment_kind='mission'` and `trigger_kind='event'`; onboarding callers use `blockMutationForProjectId` first and check that the ROW's project matches the Mission's project; `project_create` refuses lifecycle outside `active|frozen|closed`; an unrecognised stored lifecycle is preserved, never rewritten automatically. The governing lifecycle is the VERIFIED TARGET project (see `write-authority.md`). Guards: `n01LifecycleWriteAuthority.test.ts`, `n01_commitment_toctou_tests`. (§ N-01)

## Known limitations
- Events during app closure are not replayed; due reminders recover at startup.
- `alertQuality` dedup is text-based: similar Routines can suppress each other.
- Plain mouse/key activity does not pause the loop; no UI path upgrades auto-pause to manual.
