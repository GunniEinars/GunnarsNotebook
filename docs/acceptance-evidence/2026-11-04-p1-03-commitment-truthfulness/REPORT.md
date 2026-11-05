# P1-03 — Mission and Watch commitment truthfulness

**Status: NATIVE-ACCEPTED on the changed-source Windows build and committed locally as
`2d20a556a9181fcb72b19906646afc2e3eccf141` (tree `29d96220e614b3d3cfed34f52b7882b6efa3d250`),
on top of `a6f5823` (the projection) and `6e2b57d` (evidence).
NOT installed, NOT pushed, NOT tagged. Installed production remains v3.79.38-rc.1.**
Native WebView2 acceptance ran on an isolated, guarded data root and a deterministic localhost
provider: **81/81 checks passed** on binary SHA-256
`A492A944C3240B1E56C6110F9193AE093200611C74B2A904F0F951F4BF94E1D0`. Evidence:
[`../2026-11-04-p1-03-native/REPORT.md`](../2026-11-04-p1-03-native/REPORT.md) and its
`p1-03-native-report.json` + screenshots.

## 1. Baseline

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `54c63e489e23411683349dcc6114ac9fe4f3c7c4` |
| Tree | `027781bf95633c9583b8a957a23d010391607163` |
| Stashes | `stash@{0}` `gn3796-prior-session-diagnostics`, `stash@{1}` `Teleport auto-stash` — preserved |
| Production | v3.79.38-rc.1, untouched |
| Production SQLite / credentials / settings | untouched |

## 2. The original finding

Audit `docs/acceptance-evidence/2026-11-04-full-system-audit/agent-reports/A5-jarvis-missions-watches.md`
(A5-F1, P1):

- `create_mission` returned `"Mission created — I'll keep on …"` unconditionally.
- `watch_for_event` returned `"Watching … I'll let you know …"` unconditionally.
- Missions are evaluated only from `AutonomousAgent.tickInterval()` (the proactive loop).
- Event triggers start only inside `AutonomousAgent.start()`.
- `autonomousAgentEnabled` defaults to **false** and is fail-closed.

So a freshly created Mission or Watch was persisted, promised as armed, and then never evaluated
until the user enabled proactive monitoring — silently.

The same false claim was visible on four other surfaces: the Atlas Commitments panel, JARVIS's
verified current-state block, the Morning Brief / project briefing / Pulse evidence, and the
register "Atlas" badge plus the row-level `Monitor` toasts.

## 3. What the product actually supports

| Capability | Implementation | Requires |
|---|---|---|
| Time-based reminder / routine | `commitmentRuntime.ts` on the app `timer:minute` heartbeat, `runDueIntents()` | The app to be running. Independent of proactive monitoring. |
| Mission fallback sweep | `AutonomousAgent.tickInterval()` → `runDueMissions()` | `autonomousAgentEnabled` true, loop started, not paused/stopped. |
| Mission target-event evaluation | `startEventTriggers()` → `evaluateMission()` | Agent started and event triggers registered. |
| Event Watch | `startEventTriggers()` → `evaluateEventTriggeredCommitment()` | Agent started, event triggers registered, monitoring enabled. |
| Notification delivery | `atlasMessenger` / presence routing | Live runtime as above. |
| Background work while the app is closed | none | Event occurrences are ephemeral and are not replayed. A due time reminder is recovered on the next launch by `commitmentRuntime` startup recovery. |

## 4. Authoritative state matrix

| Scenario | Persisted | Runtime | Truthful state | Background work possible? |
|---|---|---|---|---|
| New Mission, monitoring OFF | `pending`, `missionStatus=active` | loop stopped | **Saved — monitoring off** | No |
| New Watch, monitoring OFF | `pending`, `triggerKind=event` | triggers not registered | **Saved — monitoring off** | No |
| Monitoring OFF after creation | same rows | loop stopped | **Saved — monitoring off** | No |
| Monitoring ON later | same rows, not rewritten | loop idle/observing, triggers registered | **Monitoring / Watching** | Yes |
| Mission with no execution schedule | `fireAt=now` only | loop running | **Monitoring** (sweep) | Yes |
| Notify-only Watch with supported event source | `action=notify`, event-bound | triggers registered | **Watching** | Yes |
| Unknown event type / unresolvable entity | — | — | tool refuses before write | N/A |
| Cancelled / expired / paused | matching status | — | **Cancelled / Expired / Paused** | No |
| Completed / blocked Mission | terminal `missionStatus` | — | **Completed / Blocked** | No |
| App closed | durable rows | no process | **Saved** (the app is not running) | No; time reminders recover next launch |
| Provider / cloud unavailable | unchanged | loop may run | Mission evaluation stays deterministic; an optional impact Skill may be unavailable | Mission outcome still evaluates |
| Restart with stored rows | unchanged | recomputed from settings + loop | **Saved** until monitoring is enabled, then **Monitoring** | Yes after enable |

## 5. The correction

### One projection

`src/renderer/lib/autonomousAgent/commitmentStatus.ts`:

- `CommitmentRuntimeSnapshot` — the permission, loop state, pause reason, event-trigger registration
  and commitment-runtime heartbeat.
- `deriveCommitmentTruth(intent, runtime)` — the only place that decides `monitoring` vs `saved`.
  It never uses the persisted `status` alone as proof of execution.
- `readCommitmentRuntimeSnapshot()` — the one reader; dynamic imports avoid a cycle; a failed project
  read fails closed (`Saved — project state unknown`), never `Monitoring`.
- `describeCommitmentDormancy()` — the truthful sentence fragment used by confirmations.
- `projectLifecycleKnown` / `manageableProjectIds` — a Mission on a Frozen/Closed project is deferred
  by `evaluateMission`, so it is `Saved — project parked`, not `Monitoring`.
- `unrecognisedProjectIds` — a present-but-unrecognised lifecycle value (a typo, a future value, a
  hand-edited backup) is `Saved — project state unknown`, never "parked" and never `Monitoring`.
  This was reproduced natively on a project created through the app's own `project_create`.
- The compact LEAD line of the verified current-state block now carries the activation
  (`Missions (1): "…" — Saved — monitoring off`), so a context-budget trim of the detailed fact lines
  cannot leave the model with a label and no status.

### Surfaces changed

| File | Change |
|---|---|
| `lib/toolExecutor.ts` | `create_mission`, `watch_for_event`, `schedule_reminder` confirmations use the projection; a duplicate Mission/Watch says the responsibility **is already saved** with the runtime reason, never "Already monitoring"; `list_reminders` prints per-row activation and a precise runtime line. |
| `lib/autonomousAgent/commitmentsDisplay.ts` | Optional runtime input; `activation`, `activeNow`, `dormancyReason`; truthful chip labels/tones. |
| `components/dashboard/AtlasCommitmentsSection.tsx` | Reads the live snapshot; "monitoring is off — saved, not evaluated" notice; active count vs saved count; `data-activation`/`data-active-now`. |
| `lib/assistant/stateEvidence.ts` | `commitmentFact()` carries the activation; a pending row with monitoring OFF is `Saved — monitoring off`, not `active`. |
| `lib/atlasRuntime/stateQuestion.ts` + `directives/atlas_behaviour.md` | Prompt rule: a saved commitment is not proof monitoring is running; never call it armed. The LEAD canonical_state line carries the activation so a budget trim cannot drop it. |
| `components/dashboard/MorningBriefingCard.tsx` + `briefing` locales | Responsibility count reads "{{n}} ongoing" only when the loop is live; otherwise "{{n}} saved — monitoring off". |
| `lib/projectIntelligence/briefing.ts`, `lib/projectIntelligence/render.ts`, `lib/skills/projectPulse.ts` | Commitment labels and the Pulse evidence packet carry the runtime and project-lifecycle facts; a paused Mission is `Paused`, never `Monitoring`; Icelandic outcomes are localized. |
| `components/project/ProjectPulseCard.tsx` | A STORED review is overlaid with the live runtime: live/paused/parked/unknown lines, a stale notice, and present-tense model prose rewritten to "was monitoring when this review was generated". |
| `lib/autonomousAgent/missionMonitoring.ts`, `rfiResolution.ts`, `deliverableIssuance.ts` | New `saved` register state; wrappers accept the runtime. |
| `components/registers/AtlasMonitoringCell.tsx`, `pages/RfiLog.tsx`, `components/project/RFITracker.tsx`, `components/project/DeliverablesTracker.tsx` | Register badge shows **Saved** when the Mission is not being evaluated; creation toast says saved, not "now monitoring". |
| `components/project/AtlasMonitoringSetup.tsx` | "Monitor selected" outcome/toast reports "now monitoring" only when the loop is live **and the project is manageable**; otherwise the wording is saved and reason-neutral. The existing-responsibility group/chip reads **Already saved** / **Saved — resolution**, not "Already monitoring". |
| `lib/autonomousAgent/AutonomousAgent.ts` | A MANUAL pause stops event triggers; resume restarts them. An automatic (interactive) pause deliberately leaves them registered. |
| `lib/useCommitmentRuntime.ts` | React subscription to the ONE permission + loop state for the register pages. |
| `i18n/locales/en|is/project.json`, `briefing.json` | New truthful keys: `atlasStateSaved`, `atlasMonitoringSavedOff`, `atlasRfiMonitoringSavedOff`, `setupSaved`, `responsibilitySaved`. |

### Explicitly NOT changed

- No new scheduler, agent, executor, planner, memory store or approval path.
- No cloud/provider call and no new cloud egress.
- No register-write authority, no CREATE-ONLY grant change.
- No schema migration.
- No autonomous execution enabled to satisfy a test.
- Missions remain evaluated only by the existing loop; event Watches only by the existing semantic
  event layer.

## 6. Reproduction and regression

`src/renderer/tests/commitmentTruthfulness.test.ts` (16 cases) drives the REAL executor and the REAL
projection:

- Mission with monitoring OFF: persisted row exists, confirmation contains
  `proactive monitoring is currently OFF`, does **not** contain `I'll keep on`.
- Watch with monitoring OFF: persisted row exists, confirmation says saved and
  `No notification will run`, does **not** contain `I'll let you know`.
- The same Watch with the event runtime genuinely started: `Watching … I'll let you know`.
- `list_reminders` reports `activation: Saved — monitoring off`.
- Pure projection/display/JARVIS-fact cases for saved, armed, stopped, paused, terminal,
  time-reminder, Frozen/Closed and unreadable-project states.
- The briefing suite proves a paused Mission carries no "Monitoring" outcome label; the Pulse suite
  proves a paused loop is `paused` (not `off`) and a Frozen project is not live.

Against the pre-correction handlers, the two inactive cases fail (the old strings were
unconditional). The `event-watch-authority` test's confirmation assertion was updated to accept
`Watching|Watch saved` because that suite runs with the fail-closed default.

## 7. Verification run (actual)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **PASS** (0 errors) |
| Focused P1-03 suite (12 files) | **PASS** — 225 tests |
| Earlier focused unit/integration suite (22 files) | **PASS** — 387 tests |
| Focused guard suite (`atlasPrompt`, `i18nDiscipline`, `sourceEncoding`, `commitmentRuntime`, `atlasCapability`, `toolInvariant`, `sandboxEnforcement`) | **PASS** — 93 tests |
| Full renderer suite | **9,154 passed / 25 skipped / 12 failed** — 11 are load-sensitive 30 s timeouts across four files (`acceptanceIsolation`, `jarvisPhaseB`, `workdayCommitmentsReadTool`, `workingSetProjectIsolation`) that pass **77/77 together** when re-run; the 12th is the pre-existing unrelated **U+000C** in `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md` (tracked; deliberately not rewritten) |
| Changed-file ESLint (32 files) | **0 errors**; 653 standing `no-explicit-any` warnings |
| `sourceEncoding` + `i18nDiscipline` | **PASS** — 10 tests |
| Rust suite | **NOT RUN** (no Rust source changed) |
| **Native WebView2, unbundled changed-source binary** | **PASS — 81/81** on SHA-256 `A492A944C3240B1E56C6110F9193AE093200611C74B2A904F0F951F4BF94E1D0` |
| Installer / installation / live provider | **NOT RUN** |

## 8. No-execution / no-egress assertions

- Unit tests assert that creating a Mission/Watch while monitoring is OFF writes exactly one
  `scheduled_intents` row and returns a dormancy statement; it starts no worker, Playbook, approval,
  model call or notification.
- The projection and every consumer are pure/local; `readCommitmentRuntimeSnapshot()` reads only
  existing stores and module flags, never a provider.
- No source file in this change imports a cloud adapter or constructs a provider request.
- `commitmentRuntime.ts` / `intentRunner.ts` remain provider-free (existing guard).
- The `manual pause` change stops an in-process event subscription; it starts nothing.
- **Native, measured:** with monitoring OFF, no provider request occurred after the creation turns
  (only the header health check is allowed); exactly 1 Mission + 3 Watches + 2 reminders were stored;
  0 proposals, 0 approvals, 0 extra tasks; a due reminder fired once on the heartbeat; the isolated
  production database and profile were never opened.

## 9. Remaining limitations

- **Native acceptance is complete for the changed-source Windows build** (81/81). It used an
  isolated synthetic database and a deterministic localhost provider: live model quality is NOT
  verified, and the installer/installed app were not used.
- **Auto→manual pause upgrade is not reachable through a supported control.** While auto-paused the
  Dashboard offers Resume only, so no UI path issues `pause('manual')` from that state. The
  reason-upgrade and event-trigger stop remain unit/integration-verified.
- **Pre-existing lifecycle-authority gap on the onboarding path (N-01).**
  `startRfiResolutionMonitoring` / `startDeliverableIssuanceMonitoring` call
  `ipc.scheduledIntent.create` directly, not the tool executor, so the renderer lifecycle gate is not
  applied there. The native run reproduced a Mission row being stored on a Frozen project. The
  evaluator defers it and every P1-03 surface now says `Saved — …`, so no false active claim remains,
  but the write itself is not lifecycle-gated. P1-03 deliberately did not change lifecycle
  authority; this must be fixed under N-01.
- **`project_create` stores a raw `lifecycle` string.** That is how an unrecognised value can enter
  (the native unknown-state fixture used it). The projection fails closed and now reports
  `Saved — project state unknown`; validating the value belongs to N-01.
- A stored Pulse's MODEL-authored prose is rewritten for the known present-tense phrases
  ("Atlas is monitoring", "actively tracking/watching"); other arbitrary model wording is not
  semantically rewritten, but the live summary line, stale notice and `Saved`/`Paused`/`Parked`
  status do not depend on it.
- Event occurrences while the app is closed are ephemeral and are not replayed. A due time reminder
  is recovered on the next launch; a Watch waiting on an event that occurred while closed will not
  retroactively fire.
- An automatic pause (interactive Atlas turn) keeps event Watches armed — proved natively by a Watch
  firing during the pause; a Mission's sweep is paused and reads Saved during that window.
- The Mission count in `communications/briefing.ts` remains a count of persisted `active` outcomes;
  the CARD chooses the truthful wording from the live loop state. The data field keeps its existing
  name for compatibility.
- There is no status-transition matrix for Missions; the projection reports the persisted lifecycle
  and the runtime fact, and does not invent a new state machine.

## 10. Verdict

`P1-03 COMMITMENT TRUTHFULNESS ACCEPTED`, and **CLOSED** after native acceptance on the changed-source
Windows build: **81/81** native checks, plus tsc 0, 225 focused tests, changed-file ESLint 0 errors,
and the full renderer suite at 9,154 passed with only the known U+000C document defect and
load-sensitive timeouts that pass 77/77 together when re-run.

An earlier INDEPENDENT ADVERSARIAL REVIEW ran three passes over the source diff. Its first two passes
found real remaining claims (Project Pulse, project briefing, register badges, a fail-open project
read and a manual-pause upgrade path); every BLOCKER/HIGH was corrected and re-verified. The final
pass found **no remaining BLOCKER/HIGH**.

The native pass then found and corrected five further presentation defects (the Frozen-project
“now monitoring” setup toast, the unrecognised-lifecycle “parked” label, a trimmable
verified-state status, duplicate Mission/Watch replies that said “Already monitoring/watching”, and
the onboarding card’s “Already monitoring” group/chip labels) before this verdict. The remaining
N-01 lifecycle-authority observation in §9 is a separate, pre-existing blocker, not a P1-03
truthfulness failure.

This is a builder acceptance. It is not an independent review, and it does not certify the installer
or production installation.
