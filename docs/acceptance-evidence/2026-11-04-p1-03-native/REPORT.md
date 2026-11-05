# P1-03 — Native commitment-truthfulness acceptance (Windows / WebView2)

**Status: PASSED — 81/81 native checks on the changed-source, UNBUNDLED Windows binary.
Not installed, not pushed, not tagged. Installed production v3.79.38-rc.1 was not launched or
modified.** Committed locally as `2d20a556a9181fcb72b19906646afc2e3eccf141` (tree
`29d96220e614b3d3cfed34f52b7882b6efa3d250`), on top of `a6f5823` (the projection) and `6e2b57d`
(evidence).

This is a builder acceptance against an isolated synthetic database. It proves the application's
behaviour around the shared commitment-state projection; it is **not** a model-quality benchmark and
**not** an independent certification.

## 1. Baseline

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| Committed HEAD | `54c63e489e23411683349dcc6114ac9fe4f3c7c4` |
| Committed tree | `027781bf95633c9583b8a957a23d010391607163` |
| Stashes | `stash@{0}` `gn3796-prior-session-diagnostics`, `stash@{1}` `Teleport auto-stash` — preserved |
| Working tree | P1-03 source, tests, docs and evidence (this increment) |
| Production | v3.79.38-rc.1, untouched; installation, profile, SQLite, credentials and release/rollback archives untouched |

## 2. Executable and isolation

| Item | Value |
|---|---|
| Build | `npx tauri build --target x86_64-pc-windows-gnu --no-bundle` (unbundled; **no NSIS**) |
| Path | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Declared version | `3.79.38-rc.1` |
| Bytes | 28,490,603 |
| SHA-256 | `A492A944C3240B1E56C6110F9193AE093200611C74B2A904F0F951F4BF94E1D0` |
| Built | 2026-11-05T00:33:57Z |
| Launcher | `.e2e-tauri/lib/tauri-session.mjs` → `lib/test-launch-guard.mjs` / `lib/launch-isolated-app.mjs` (fail-closed) |
| Data root | `%TEMP%\gn_p103_16524_1793838950368` (`GUNNARS_DATA_DIR`) |
| SQLite | `<root>\database\gunnars.db` (`GUNNARS_DB_PATH`) |
| WebView2 profile | `<root>\webview2` (`WEBVIEW2_USER_DATA_FOLDER`) |
| In-app proof | `data_root_status` → `{"isolated":true,"label":"ISOLATED — GUNNARS_DATA_DIR","root":"…gn_p103_16524_1793838950368"}` |
| Provider | deterministic localhost `openai-compatible` fixture (`127.0.0.1`, ephemeral port). No real provider was contacted; no fixed-host provider was redirected. |
| Production guard | `.e2e-tauri/neutralise-outbound.mjs` was **not needed** — no production database was copied. The guard refused any production path before launch. |

Commands:

```powershell
# One unbundled changed-source executable
npx --no-install tauri build --target x86_64-pc-windows-gnu --no-bundle

# Acceptance (isolated root + synthetic project + localhost fixture)
node .e2e-tauri/p1-03-commitment-truthfulness.mjs
```

The harness refuses to run without the guard's disposable root, refuses an already-running
`gunnars-notebook`, and never launches the installed application.

## 3. Fixture

One active synthetic project (`P1-03 Commitment Truthfulness`), RFI-901 (`under_review`), three
open tasks (`P103-T1`, `P103-T2`, `P103-T3`), one Mission, three event Watches (`task.completed`,
`action: notify`), two time reminders, and a second project created with an unrecognised lifecycle
value (`froze`) plus a seeded Mission. The isolated root is left under `%TEMP%` as evidence; the
production database and WebView2 profile were never opened.

## 4. Results by phase

| Phase | Checks | Result |
|---|---|---|
| Isolation, default permission | 2 | PASS |
| Monitoring OFF — Mission creation through the real chat tool path | 5 | PASS |
| Monitoring OFF — duplicate Mission request (no second row, truthful reply) | 2 | PASS |
| Monitoring OFF — three event Watches | 5 | PASS |
| Monitoring OFF — duplicate Watch request (no second row, truthful reply) | 2 | PASS |
| Monitoring OFF — no background provider dispatch | 1 | PASS |
| Commitments panel (dormant, saved, no `Watching`) | 5 | PASS |
| Morning Brief (saved; not “ongoing”; monitoring off) | 4 | PASS |
| RFI register badge (`Saved`) | 3 | PASS |
| Project Pulse (deterministic; saved wording; no monitoring claim) | 3 | PASS |
| JARVIS verified current state | 3 | PASS |
| Monitoring ON (loop running; Monitoring/Watching; no dormant notice) | 4 | PASS |
| Morning Brief + register badge while ON | 2 | PASS |
| Automatic pause (interactive turn) | 6 | PASS |
| Manual pause (event layer stopped; no fire; not upgraded) | 6 | PASS |
| Manual resume (event layer restored; watched completion fires) | 1 | PASS |
| Project lifecycle: ACTIVE / FROZEN / CLOSED / REOPEN | 5 | PASS |
| Unrecognised lifecycle (`froze`) | 2 | PASS |
| Time reminder with monitoring OFF | 6 | PASS |
| No duplicate rows / no proposal / no approval / no extra writes | 6 | PASS |
| Frozen project “Monitor selected” | 3 | PASS |
| Restart (rows, ids, permission, projection) | 5 | PASS |
| **Total** | **81** | **PASS** |

Screenshots (in this directory): `phase-a-monitoring-off-dashboard.png`,
`phase-b-monitoring-on-dashboard.png`, `phase-c-automatic-pause.png`,
`phase-d-manual-pause.png`, `phase-e2-frozen-monitor-selected.png`,
`phase-h-after-restart.png`.

## 5. What the native run proved

### Monitoring OFF (the fail-closed default)

- A Mission and three event Watches were persisted **exactly once** through the real Atlas tool path.
- Confirmations: `Mission created — but proactive monitoring is currently OFF … It is saved.` and
  `Watch saved … No notification will run until it becomes eligible.` Neither contains
  `I'll keep on` / `I'll let you know`.
- No provider request after the creation turns (only the header health check is allowed).
- Commitments: `data-activation="saved"`, `data-active-now="false"`, `Saved — monitoring off`, and
  the panel’s dormant notice. No watch rendered `Watching`.
- Morning Brief: `1 saved — monitoring off`, never `ongoing`; the pill read `Proactive monitoring is off`.
- RFI register badge: `data-atlas-state="saved"`, label `Saved`.
- Project Pulse: `1 saved Atlas responsibility(ies) — proactive monitoring is off, so Atlas is not
  evaluating them`, never `Atlas is monitoring N item(s)`.
- JARVIS’s verified current-state block carried
  `Missions (1): "…" — Saved — monitoring off` **on the compact LEAD line**, so a context-budget
  trim cannot separate the count from the status. The scripted fixture quoted that line back.

### Monitoring ON, and the two pause kinds

- Enabling through the Dashboard switch started the loop (`status=running`); the same rows read
  `Monitoring` / `Watching` and the dormant notice disappeared. No row was rewritten.
- **Automatic pause** (an interactive Atlas turn) reported `status=auto-paused`,
  `data-pause-reason="automatic"`. The event layer stayed registered: completing the watched task in
  that very turn fired the Watch (`firedAt` set, result `🔔 Task completed — Fylgjast med T1`, row
  stayed `pending`/armed). The Mission read `Saved — monitoring paused`. All three watches read
  `Watching` — truthful, because they genuinely could still fire.
- **Manual pause** (Dashboard Pause from a running loop) reported `status=manual-paused`,
  `data-pause-reason="manual"`. All watches fell to `Saved`; completing a different watched task did
  **not** fire it (`firedAt=null`). A subsequent manual resume restored the event layer and the next
  watched completion fired.
- **Auto→manual upgrade:** not reachable through a supported UI control (the Dashboard shows Resume,
  not Pause, while paused). The state machine path is covered by the unit suite; see §9.

### Project lifecycle

| Project state | Mission truth | Badge | Evaluation |
|---|---|---|---|
| Active, loop running | `Monitoring` | `Monitoring` | Sweep + target events |
| Frozen | `Saved — project parked` | `Saved` | Deferred by `evaluateMission` |
| Closed | `Saved — project parked` | `Saved` | Deferred |
| Reopened | `Monitoring` (no row rewrite) | `Monitoring` | Resumes |
| Unrecognised (`froze`) | `Saved — project state unknown` | `Saved` | Never claimed armed |
| Project read failure | `Saved — project state unknown` (unit) | `Saved` | Fail-closed |

### Time reminder (separate from Missions/Watches)

- Created with proactive monitoring **OFF**; the confirmation scopes the promise to
  `while Gunnars Notebook is running` (or the next launch).
- `list_reminders` reported `activation: Scheduled` for a pending reminder, proving the heartbeat
  runner is independent of proactive monitoring.
- An immediately-due reminder fired **once** (`status=fired`) with monitoring OFF, on the app
  heartbeat. No OS-level always-on scheduler was added or implied.

### No authority expansion

- Exactly 1 Mission + 3 Watches + 2 reminders for the project; no duplicate rows.
- 0 proposals, 0 approvals, 3 seeded tasks (no task created by Atlas), no worker/JARVIS run.
- No background provider request while monitoring was OFF.
- Monitoring OFF persisted across a process restart; all ids and rows survived; projection recomputed
  from runtime, not from stored status.

## 6. Defects found by the native run and corrected

1. **A Frozen project’s “Monitor selected” said “Atlas is now monitoring 1 new item(s)”.**
   Reproduced on the first changed-source build (SHA-256 `D919E9B2…7967D`, pre-correction):
   `AtlasMonitoringSetup` decided the toast from the loop alone, while the Mission it had just
   created is deferred for a parked project. Corrected to require the loop live **and** the project
   manageable; the saved wording is now reason-neutral. Re-verified on this build:
   `1 responsibility(ies) saved — Atlas is not evaluating them yet:`.
2. **An unrecognised lifecycle read as “Saved — project parked”.**
   The projection only carried “manageable ids”, conflating a deliberate freeze with a typo/unknown
   value. It now carries `unrecognisedProjectIds` and reports `Saved — project state unknown`.
3. **The verified-state status could be trimmed out of the prompt.**
   The detailed per-family fact line is a later canonical_state candidate; the compact lead carried
   labels only. The LEAD now carries the activation, so a budget trim cannot leave
   `Missions (1): "…"` with no status.
4. **Duplicate Mission/Watch replies claimed an armed responsibility.**
   The real executor returned `Already monitoring …` / `Already watching …` whenever a row existed,
   even with the evaluator off. Both now say the responsibility/watch **is already saved** and add
   the projection’s reason. Re-verified natively: two duplicate turns created no second row and the
   replies contained `already saved`, never `Already monitoring` / `Already watching`.
5. **The onboarding card labelled an existing saved responsibility “Already monitoring”.**
   The `alreadyMonitored` group heading and its chip said `Already monitoring` / `Already monitoring
   resolution` while monitoring was OFF. They now say `Already saved` / `Saved — resolution`
   (EN/IS). This was caught by the native duplicate check, which reads the whole rendered page.

## 7. Observed, NOT changed in P1-03 (recorded blocker)

**A pre-existing lifecycle-authority gap on the same path.** `startRfiResolutionMonitoring` and
`startDeliverableIssuanceMonitoring` call `ipc.scheduledIntent.create` directly, not the tool
executor, so the renderer lifecycle gate is **not** on that path. The native run reproduced it: with
the project Frozen and monitoring ON, “Monitor selected” stored one Mission row. The evaluator
defers it, and every P1-03 surface now says `Saved — …`, so no false active claim remains — but the
write itself is not lifecycle-gated. That is an N-01 authority finding, not a P1-03 truthfulness
defect; P1-03 deliberately does not change lifecycle authority. It must be fixed under N-01.

## 8. Gates (this acceptance)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Focused P1-03 suites (12 files) | **225/225 passed** |
| Full renderer suite | **9,154 passed / 25 skipped / 12 failed** — 11 are load-sensitive 30 s timeouts across four files (`acceptanceIsolation`, `jarvisPhaseB`, `workdayCommitmentsReadTool`, `workingSetProjectIsolation`) that pass **77/77 together** when re-run; the 12th is the pre-existing **U+000C** in `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md` (tracked, deliberately not rewritten) |
| Changed-file ESLint (32 files) | **0 errors**, 653 standing `no-explicit-any` warnings |
| `sourceEncoding` + `i18nDiscipline` | **10/10 passed** |
| Native WebView2 (this harness) | **81/81 passed** |
| Rust | **NOT RUN** — no Rust source changed |
| Installer / installation / production launch | **NOT RUN / NOT PERFORMED** |

## 9. Limitations and NOT VERIFIED

- **Live model quality is NOT verified.** The provider was a deterministic localhost fixture. It
  proves the application contract and the prompt content, not Gemini/DeepSeek/GLM quality.
- **Auto→manual pause upgrade is not natively reachable.** While auto-paused the Dashboard offers
  Resume only; no supported control issues `pause('manual')` from that state. The
  `pauseReason` upgrade and event-trigger stop are unit/integration-verified
  (`atlasAutoPause.test.ts` G2), not driven through a control that does not exist.
- **An unrecognised lifecycle was injected through the app’s own `project_create`**, which stores
  the raw `lifecycle` string verbatim; there is no supported lifecycle control that produces an
  invalid value. The projection was then exercised against the persisted row. `project_create` not
  validating the value is a pre-existing lifecycle-authority issue (N-01), not P1-03.
- **Event occurrences while the app is closed are not replayed.** A due time reminder is recovered at
  the next launch; a Watch whose event happened while the app was closed does not retroactively fire.
- **Stored Pulse prose** is rewritten only for known present-tense monitoring phrases; the live
  summary line, stale notice and status line do not depend on it.
- Fixture selection and isolated data are synthetic; the production database, profile and
  credentials were never opened.
