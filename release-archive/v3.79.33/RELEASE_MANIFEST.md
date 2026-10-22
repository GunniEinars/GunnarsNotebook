# Gunnars Notebook v3.79.33 corrective — release archive

Archived: 2026-10-22
Source commit: `84fc2e86b126c86aecc59e70e7edb1bf72c294b1`
Commit subject: `fix(atlas): implement and verify proactive auto-pause (v3.79.33 corrective)`

The GNU binary and NSIS installer were built from runtime source `0c8c08c`;
`2bd1898` differs only by documentation (the built code is byte-identical).

## Status

**BUILD-TIME STATUS: CORRECTED CANDIDATE — READY FOR A NEW RELEASE PREFLIGHT.
NOT INSTALLED.** This paragraph records the state when the archive was written.
It is superseded by the installation record below.

The installed v3.79.32 Personal Pilot and live production data were not modified
by the build.

This archive SUPERSEDES the first v3.79.33 candidate, whose preflight failed on
an advertised automatic pause that had no emitter. The superseded artifacts are
preserved under `release-archive/v3.79.33-preflight-failed-20261022/` and must
never be presented as this release.

## Installation status (2026-10-22) — INSTALLED, FIRST LAUNCH PASS

The controlled current-user NSIS installation was accepted and completed, and the
installed application was launched once through the existing Start Menu shortcut
at 17:32 local.

| Item | Value |
|---|---|
| Installer | `Gunnars Notebook_3.79.33_x64-setup.exe` · 9,360,766 bytes · SHA-256 `771A13A9BA93677184A1D82128C114D27512784E8DAA9DAF9F5E1B37DF55A641` (matches this archive) |
| Installed executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` · 27,426,101 bytes · SHA-256 `36ABF5E45980281F6EC75272B6EADFEE36ECDE8971020CDDDF3ACF01F17A7035` · `FileVersion` / `ProductVersion` 3.79.33 |
| Provenance | Installed bytes equal the archived standalone binary except exactly 3 bytes at offset 19,459,661–63 — the Tauri bundle marker `__TAURI_BUNDLE_TYPE_VAR_NSS` (installed) vs `…_UNK` (standalone) |
| Schema | `user_version = 42` before and after launch; no migration |
| Data | All project/register/document/settings counts unchanged. Only the durable autonomy-permission and goal adoption (`app_state` 7 → 9) and four expected status-dot health checks during the verification window |
| Autonomy | Monitoring OFF per the persisted choice; inbox/calendar watchers ON; Settings and Dashboard agree; no autonomous writes |
| Playbooks | Automatic execution quarantined; 0 playbooks and 0 rules executed |
| DeepSeek Direct | Configured and answered; health check succeeded |

No DPAPI, `.encryption_salt` or credential operation was performed, and no
project, document or register was mutated. Full acceptance record:
[`docs/BUILD_STATUS.md`](../../docs/BUILD_STATUS.md) and
[`docs/APP_STATUS.md`](../../docs/APP_STATUS.md).

## Version declarations

| File | Version |
|---|---|
| `src-tauri/Cargo.toml` | 3.79.33 |
| `src-tauri/Cargo.lock` (package `gunnars-notebook`) | 3.79.33 |
| `src-tauri/tauri.conf.json` | 3.79.33 |
| `package.json` | 3.79.33 |
| Artifact `FileVersion` / `ProductVersion` | 3.79.33 |

## Artifacts (corrected build)

| File | Bytes | SHA-256 |
|---|---:|---|
| `Gunnars Notebook_3.79.33_x64-setup.exe` | 9,360,766 | `771A13A9BA93677184A1D82128C114D27512784E8DAA9DAF9F5E1B37DF55A641` |
| `gunnars-notebook.exe` (standalone) | 27,426,101 | `3841432EDDB6C2B77C6D2A427A9E4521AB065C336B3CFBC11E345651D05C3045` |

Both archived copies were re-hashed after copying and match these values.

### Superseded first-candidate hashes (FAILED PREFLIGHT — do not use)

| File | Bytes | SHA-256 |
|---|---:|---|
| `Gunnars Notebook_3.79.33_x64-setup.exe` | 9,357,914 | `04FB9932DECD8763EB925013DF028246A54562F7FD06706655A803B77FD2F802` |
| `gunnars-notebook.exe` (standalone) | 27,425,589 | `51E3A4CDB40B5C3A8F2C55F1019F8294B612BE1C0165EC96E6102D4EEAE237B1` |

### Superseded intermediate corrected rebuild (NOT release evidence)

An intermediate corrected build was made before a final `scheduleAutoResume`
precision fix landed (exact inactivity remainder). It was never installed and is
superseded by the final rebuild above:

| File | Bytes | SHA-256 |
|---|---:|---|
| `Gunnars Notebook_3.79.33_x64-setup.exe` | 9,356,691 | `E12FCDC4BDE0CCF6896BBC48C095797422FD0E120010D8AE4F8481CF051AD80B` |
| `gunnars-notebook.exe` (standalone) | 27,426,101 | `7BDF356C3735D57E5E27B978D81B50D02F63C14DFC85E7768A452B4B9BC9C68D` |

Executable hash note: the NSIS-installed executable and the standalone release
executable differ by exactly 3 bytes — the Tauri bundle-type marker
(`__TAURI_BUNDLE_TYPE_VAR_UNK` standalone, `..._NSS` installed). The standalone
hash above is therefore expected to differ from the installed executable hash.

## Database / migration compatibility

- Application migrations expect `user_version = 42`; the live database was
  already at `user_version = 42` (82 tables, WAL) before installation. This
  corrective changes no
  Rust source and adds no migration or schema change.
- Permission values remain in the existing `app_state` record
  `gunnars_notebook_autonomy_permissions` (backed up, replaced on restore,
  sanitised fail-closed before use).
- No encryption salt, DPAPI operation, credential export or endpoint-security
  setting was accessed or changed.

## What the correction changes

- **Operator signal.** `renderer/lib/atlasInteractionSignal.ts` emits
  `atlas:interactive_activity` from a runtime allowlist (`global_chat`,
  `notebook_chat`) at turn START. Background Atlas messages, Telegram, the loop
  and the Rust tool bridge never emit it.
- **Pause reason.** `AutonomousAgent` records `manual | automatic`. Automatic
  pause cancels the run token with `auto-pause`; repeated turns extend the
  inactivity window; manual Pause clears the timer.
- **Resume authority.** Automatic resume requires the configured delay AND
  `decideAutonomyStart()` to permit a start (explicit permission, readable
  settings, no isolated provider). Manual Pause, Stop and OFF are never
  overridden; if monitoring was disabled the runtime stops.
- **Truthful state.** `getRuntimeStatus()` and the Dashboard expose
  `disabled | stopped | running | auto-paused | manual-paused | cancelling`,
  with `data-proactive-status` and `data-pause-reason`.
- **Copy and docs.** Settings text (EN/IS) and the authoritative Markdown were
  reconciled with the code, including the fail-closed defaults, Playbook
  quarantine, Workflow Rules authority, and the on-demand / supervised (planned)
  / proactive distinction.
- **No new engine.** The existing event bus, cancellation token, `executePlan`
  and `toolExecutor` write-boundary checks are reused.

## Gates (corrected build)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Unit suite | **7,195 passed / 22 skipped (7,217 tests, 415 files)** |
| Rust (`--skip export_bindings --test-threads=1`) | **548 passed / 0 failed / 10 ignored** |
| ESLint | 0 errors (repository warnings unchanged) |
| Focused unit `atlasAutoPause.test.ts` | **10/10** (A–I) |
| Related autonomy/settings/i18n/encoding guards | 57/57 |
| Native `atlas-auto-pause.mjs` | **18/18** |
| Native `atlas-autonomy-safety.mjs` | **25/25** |
| Native smoke suite | PASSED |

Native evidence is summarised in `ACCEPTANCE.md` beside this manifest.

## Rollback

Fresh verified v3.79.32 rollback backup made before the first v3.79.33 attempt:
`release-archive/rollback-v3.79.32-before-v3.79.33-20261022-135848/`
(1,462 manifest entries, 0 verification mismatches; installed exe SHA-256
`CF9BF2DDF59592D0465C97E2F97E48528E6F443F7B6C9DF39311A14C5096946C`).
All earlier rollback backups and release archives were preserved.

## Release handling

- Version preserved at 3.79.33 because the project's release policy keeps this
  corrective patch inside the same candidate line; the first candidate is
  recorded as FAILED, not relabelled.
- Scoped local commit `84fc2e8` created. The Git auto-push hook is absent.
- No push, no install, no live Personal Pilot change.
