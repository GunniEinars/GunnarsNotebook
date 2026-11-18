# Gunnars Notebook v3.79.33 — release archive

Archived: 2026-10-22 (preflight, before any installation)
Source commit: `d6e7454beb7fdfce33a043c090e6ec3b8b5d7b7a`
Commit subject: `feat(atlas): establish autonomy safety foundation (v3.79.33)`

## Preflight status

**FAIL — NOT AUTHORIZED FOR INSTALLATION.** One release-truth blocker was found:
the Settings UI advertises an automatic pause after an interactive Atlas action
(`enableAutonomousAgentDesc`), but no production code emits the event its
listener waits for. See "Preflight blocker" below. No source, installer,
database, provider configuration or installed v3.79.32 state was modified.

## Version declarations

| File | Version |
|---|---|
| `src-tauri/Cargo.toml` | 3.79.33 |
| `src-tauri/Cargo.lock` (package `gunnars-notebook`) | 3.79.33 |
| `src-tauri/tauri.conf.json` | 3.79.33 |
| `package.json` | 3.79.33 |
| Artifact `FileVersion` / `ProductVersion` (standalone) | 3.79.33 |

## Artifacts

| File | Bytes | SHA-256 |
|---|---:|---|
| `Gunnars Notebook_3.79.33_x64-setup.exe` | 9,357,914 | `04FB9932DECD8763EB925013DF028246A54562F7FD06706655A803B77FD2F802` |
| `gunnars-notebook.exe` (standalone) | 27,425,589 | `51E3A4CDB40B5C3A8F2C55F1019F8294B612BE1C0165EC96E6102D4EEAE237B1` |

Both archived copies were re-hashed after copying and match the authorized
hashes exactly.

Executable hash note: the NSIS-installed executable and the standalone release
executable differ by exactly 3 bytes: the Tauri bundle-type marker
(`__TAURI_BUNDLE_TYPE_VAR_UNK` in the standalone build, `..._NSS` in the
NSIS-installed build). The standalone archive hash above is therefore expected
to differ from the installed executable hash measured after installation.

## Database / migration compatibility

- Application migrations expect `user_version = 42`; the live v3.79.32
  production database is already at `user_version = 42` (`quick_check = ok`,
  `journal_mode = wal`, 82 tables).
- v3.79.33 changes **no Rust source**: the only `src-tauri` diff from v3.79.32
  is the version fields in `Cargo.toml` and `tauri.conf.json` (plus the
  `Cargo.lock` version). There is no new migration and no schema change.
- Permission-relevant values are stored in the existing `app_state` table
  under key `gunnars_notebook_autonomy_permissions`, as a JSON object containing
  `aiTrustLevel`, `autonomousAgentEnabled`, `inboxWatchEnabled`,
  `inboxWatchMinutes`, `calendarWatchEnabled`, `calendarWatchMinutes`,
  `autonomousActionsPerHour`, `autonomousActionsPerDay`,
  `autonomousAutoResumeMinutes`, `autonomousAgentEngine` and
  `autonomousCloudUrgencyThreshold`.
  - Written by `writeDurable()` → `appState:set`; read at boot by
    `hydrateDurable()` → `appState:get`, with the database authoritative.
  - Absent on v3.79.32 (verified in the rollback copy). On the first v3.79.33
    boot the current localStorage values are adopted into the record.
  - Backup/restore: `app_state` is in `REPLACE_ON_RESTORE`
    (`src-tauri/src/backup.rs`), so a restore replaces the document for that
    key rather than counting the backup copy as "already present". The restored
    values are applied on the next hydration (restart), and are sanitised
    fail-closed before use.

## Preserved functionality (v3.79.30 – v3.79.32)

- Human approval gate, `update_meeting_minutes`, coordination readiness.
- DeepSeek Direct provider, native tools and adaptive reasoning.
- Document/artifact workflow (create, edit with CAS, publish, revision history).
- Focused unit run: 11 files / 304 tests passed, covering autonomy safety,
  fail-closed settings, approval, DeepSeek provider catalog, playbooks,
  tool invariant, sandbox, one-assistant and artifact workflow.

## Autonomy-safety changes in v3.79.33 (verified in source)

- `autonomousAgentEnabled`, `inboxWatchEnabled` and `calendarWatchEnabled`
  default `false`; `sanitizeAutonomySettings()` runs on every rehydrate and
  only an explicit boolean `true` enables a surface.
- Explicit stored values are preserved; missing/corrupt values fail closed and
  cannot raise privileges. A hydration failure makes `decideAutonomyStart()`
  refuse to start.
- `autonomous_enable`, `autonomous_add_goal` and `autonomous_complete_goal` are
  no longer advertised or gated to the model; the executor also refuses a
  direct call with "human-only" and `notApplied`.
- Automatic scheduled and event-triggered Playbook execution is quarantined;
  definitions, Run Now and the approval flow remain.
- Workflow Rules execute through the one `toolExecutor` with a bounded
  project+tool authority; lifecycle, mutation authority and the high-impact
  approval gate apply. `originRequiresHumanApproval()` includes
  `workflow-rule`.
- Goals are mirrored to `app_state`; Missions/reminders tables were not
  changed or deleted; manual Playbooks are preserved.

## Preflight blocker (not fixed in this archive)

`Settings.tsx` renders `settings:enableAutonomousAgentDesc`, which says
"Auto-pauses after an interactive Atlas action" (English and Icelandic). The
only consumer of that condition is `AutonomousAgent.subscribeToUserActivity()`:

```ts
eventBus.on('ai:action_taken', () => {
  this.lastUserActivityTime = Date.now();
  if (!this.isPaused && this.loopState !== 'stopped') this.pause();
});
```

A repository-wide search finds `ai:action_taken` only in its type declaration
(`eventBus.ts`) and this listener. It is never emitted by interactive chat,
Notebook Atlas, the follow-up loop or any Rust event bridge. `app:user_active`
only refreshes `lastUserActivityTime`; it does not pause. The native
autonomy-safety harness tests a MANUAL Dashboard Pause, not an automatic one.
Therefore the advertised automatic pause does not exist, and the UI must not
claim it works. Correcting the UI (or wiring the event) is a release change and
requires separate authorization; it was deliberately not made during preflight.

## Rollback

Fresh verified rollback backup of the installed v3.79.32:
`release-archive/rollback-v3.79.32-before-v3.79.33-20261022-135848/`
(1,462 manifest entries, 0 verification mismatches; installed exe SHA-256
`CF9BF2DDF59592D0465C97E2F97E48528E6F443F7B6C9DF39311A14C5096946C`).
All earlier rollback backups and release archives were preserved.
