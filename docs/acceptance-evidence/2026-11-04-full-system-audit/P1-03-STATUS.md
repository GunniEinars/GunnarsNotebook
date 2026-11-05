# P1-03 status addendum (2026-11-04)

This addendum records the correction status. The original discovery record (`FINDINGS_REGISTER.md`
P1-03 and `agent-reports/A5-jarvis-missions-watches.md` A5-F1) is preserved unchanged.

## Original finding (unchanged)

While proactive monitoring is OFF (the fail-closed default), `create_mission` returned
"Mission created — I'll keep on …" and `watch_for_event` returned "Watching … I'll let you know …"
unconditionally. Missions are evaluated only from `AutonomousAgent.tickInterval()`; event triggers
start only inside `AutonomousAgent.start()`. The commitment was persisted and silently inert.

## Correction status

`P1-03 COMMITMENT TRUTHFULNESS ACCEPTED`, and **CLOSED** after native acceptance on the
changed-source Windows build: **81/81** native checks on SHA-256
`A492A944C3240B1E56C6110F9193AE093200611C74B2A904F0F951F4BF94E1D0` (isolated data root and
WebView2 profile, deterministic localhost provider). Committed locally; not installed, pushed or
tagged. Production remains v3.79.38-rc.1.

Implemented in the development tree:

- ONE projection: `src/renderer/lib/autonomousAgent/commitmentStatus.ts`
  (`readCommitmentRuntimeSnapshot`, `deriveCommitmentTruth`, `describeCommitmentDormancy`).
- `toolExecutor`: `create_mission`, `watch_for_event`, `schedule_reminder` confirmations and
  `list_reminders` all use the projection.
- Commitments panel, JARVIS verified-state block + prompt rule, `atlas_behaviour.md`, Morning Brief,
  project briefing, Project Pulse evidence, RFI/Deliverable register badges, row-level Monitor
  toasts and the onboarding hand-over all use the same truth.
- A manual pause stops the semantic event layer; resume restarts it. An automatic pause keeps it
  registered so a short interactive turn does not drop a watch notification.
- New truthful EN/IS keys: `atlasStateSaved`, `atlasMonitoringSavedOff`,
  `atlasRfiMonitoringSavedOff`, `setupSaved`, `responsibilitySaved`, `responsibilityPaused`,
  `pulseAtlasLineSaved`, `pulseAtlasLinePaused`, `pulseAtlasLineParked`,
  `pulseAtlasLineUnknown`, `pulseAtlasLineProjectUnknown`, `pulseMonitoringStale`,
  `commitmentStatusSaved/Parked/Unknown/DeliveryUnconfirmed`, `missionOutcome*`.
- Frozen/Closed projects: `readCommitmentRuntimeSnapshot` also reads project manageability; a Mission
  on a parked project is `Saved — project parked`, and a present-but-UNRECOGNISED lifecycle value is
  `Saved — project state unknown` (a separate `unrecognisedProjectIds` fact), never `Monitoring`.
- Project Pulse: per-project manageability, paused/parked/off wording (the parked line now says
  "frozen, closed or in an unrecognised state"), and the card overlays a STORED review with the live
  runtime (with a stale notice and present-tense model prose rewritten).
- Project briefing: a paused / delivery-unconfirmed / saved Mission carries no "Monitoring" outcome
  label; Icelandic outcomes are localized.
- `AtlasMonitoringSetup` reports "now monitoring" only when the loop is live **and** the project is
  manageable; otherwise the saved wording is reason-neutral. Reproduced natively: a Frozen project
  previously produced `Atlas is now monitoring 1 new item(s):`. Its existing-responsibility group and
  chip now read **Already saved** / **Saved — resolution**, never "Already monitoring".
- Duplicate Mission/Watch requests (the real executor) now say the responsibility **is already
  saved** plus the runtime reason, never `Already monitoring` / `Already watching`.
- JARVIS's verified current-state block carries the activation on its compact LEAD line, so a context
  budget trim cannot leave the model a count with no status.
- Regression: `src/renderer/tests/commitmentTruthfulness.test.ts` (16 cases) drives the REAL
  executor. The two inactive cases fail against the pre-correction strings. Additional paused
  Mission / Pulse paused / Frozen project / unrecognised-lifecycle / unreadable-project cases live in
  the briefing, Pulse and projection suites.

## State contract (summary)

- Mission/Watch pending + monitoring OFF → **Saved — monitoring off**; no evaluation/notification.
- Mission pending + loop running → **Monitoring**.
- Watch pending + event triggers registered → **Watching**.
- Time reminder pending + commitment runtime running → **Scheduled** (app open; startup recovery).
- Persisted paused → **Paused**; terminal outcomes keep their own labels.
- Enabled but stopped → **Saved — monitoring not running**.
- Manual pause → event triggers stopped → **Saved**. Automatic pause → watches remain registered,
  Missions **Saved** while the sweep is paused.
- Frozen/Closed project → an EXISTING deferred Mission reads **Saved — project parked**, never
  **Monitoring**. (Mission creation through the onboarding IPC path is **not** lifecycle-gated — see
  the N-01 observation below; the evaluator still defers the row.)
- Unrecognised lifecycle value → **Saved — project state unknown**.
- Unreadable project state → **Saved — project state unknown** (fail-closed authority read).

## Explicitly unchanged

No scheduler, agent, executor, approval path, cloud egress, register-write authority or schema
migration. No autonomous execution was enabled to make a test pass.

## Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | PASS (0 errors) |
| Focused commitment suite | PASS — 16/16 |
| Focused P1-03 suites (12 files) | PASS — 225/225 |
| Guard suite (`atlasPrompt`, `i18nDiscipline`, `sourceEncoding`, `commitmentRuntime`, `atlasCapability`, `toolInvariant`, `sandboxEnforcement`) | PASS — 93/93 |
| Full renderer suite | 9,154 passed / 25 skipped / 12 failed — 11 are load-sensitive 30 s timeouts across four files (`acceptanceIsolation`, `jarvisPhaseB`, `workdayCommitmentsReadTool`, `workingSetProjectIsolation`) that pass 77/77 together when re-run; the 12th is the known unrelated U+000C in `RELEASE_GO_NO_GO.md` (not rewritten) |
| Changed-file ESLint (32 files) | 0 errors |
| **Native WebView2 (unbundled changed-source)** | **PASS — 81/81** |
| Installer / installation / live provider | NOT RUN |

## Independent review

Three adversarial passes were run over the diff. The first two found remaining claims on Project
Pulse, the project briefing, register badges, the fail-open project read and the auto→manual pause
upgrade; all were corrected. The final pass found **no remaining BLOCKER/HIGH** and returned
`P1-03 COMMITMENT TRUTHFULNESS ACCEPTED`.

## Remaining limitations

- **Native WebView2 acceptance PASSED** for the unbundled changed-source build (81/81). It used an
  isolated synthetic database and a deterministic localhost provider; live model quality is NOT
  verified and the installer/installed app were not used.
- **Auto→manual pause upgrade is not reachable through a supported UI control.** While auto-paused
  the Dashboard offers Resume only. The reason-upgrade and event-trigger stop remain
  unit/integration-verified (`atlasAutoPause.test.ts` G2), not driven through a control that does
  not exist.
- **N-01 observation (pre-existing, NOT changed by P1-03):** the onboarding path
  (`startRfiResolutionMonitoring` / `startDeliverableIssuanceMonitoring`) calls
  `ipc.scheduledIntent.create` directly, not the tool executor, so the renderer lifecycle gate is not
  applied. The native run reproduced a Mission row stored on a Frozen project. The evaluator defers
  it and every P1-03 surface says `Saved — …`, so no false active claim remains, but the write is not
  lifecycle-gated. Also, `project_create` stores a raw `lifecycle` value verbatim, which is how an
  unrecognised state can enter. Both belong to N-01.
- A stored Pulse's arbitrary model prose is only partially neutralised (known present-tense phrases
  are rewritten; the live summary/stale notice do not depend on it).
- Event occurrences while the app is closed are not replayed; a due time reminder recovers on the
  next launch.
- An automatic pause keeps event Watches armed; a Mission's sweep is paused and reads Saved during
  that window.

## Evidence

- `docs/acceptance-evidence/2026-11-04-p1-03-commitment-truthfulness/REPORT.md`
- `docs/acceptance-evidence/2026-11-04-p1-03-native/REPORT.md` + report JSON + 6 screenshots
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` section 39
- `docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md` P1-03 addendum
