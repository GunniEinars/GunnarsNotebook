# Gunnars Notebook v3.79.34 — release archive

Archived: 2026-10-22
Source at archive time: `ce8450d06d4fc7804b4888850094227b53d39233`
Runtime commit of the installed binary: `796d44e` (JARVIS approval-state corrective)
Installed release: **v3.79.34 — JARVIS Phase B — INSTALLED, FIRST LAUNCH PASS**

## Status

**INSTALLED AND FIRST-LAUNCH ACCEPTED (2026-10-22).** One controlled current-user
NSIS installation was performed under separate authorization, and the installed
application was launched once through the existing Start Menu shortcut at
21:45:25 local. This archive holds the verified installer and standalone binary
from the same build. Nothing was rebuilt or modified for this archive.

The v3.79.33 rollback backup and all earlier backups and release archives are
preserved.

## Installation record

| Item | Value |
|---|---|
| Installer | `Gunnars Notebook_3.79.34_x64-setup.exe` · 9,378,236 bytes · SHA-256 `ABD1BCF2DA8B5CD615BB6F6676772A26C8BDDC20912525D88D518ED97C9316CB` (matches this archive) |
| Installed executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` · 27,443,932 bytes · SHA-256 `2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC` · `FileVersion` / `ProductVersion` 3.79.34 · registry `DisplayVersion` 3.79.34 |
| Provenance | Installed bytes equal the archived standalone binary except exactly 3 bytes at offset **19,476,557–59**: the Tauri bundle marker `__TAURI_BUNDLE_TYPE_VAR_NSS` (installed) vs `…_UNK` (standalone). The executables are otherwise byte-identical |
| First launch | 2026-10-22 21:45:25 local; boot log `Version: 3.79.34`; no error, warning, fatal or migration line |
| Schema | `user_version = 42` before and after; `quick_check = ok`; `foreign_key_check` empty; 82 tables (incl. `sqlite_sequence`); no migration |
| Data | All project/register/document/Work Product/settings counts unchanged. Work Products 0 before and after. Only three expected $0 provider health probes during the verification window |
| Settings | Settings row unchanged (`updated_at` 2026-10-22 01:01:54); `openrouter` / `deepseek` / `deepseek-flash`; DeepSeek Direct available |
| Autonomy | `autonomousAgentEnabled = false` retained; Settings shows the master switch OFF; watcher flags unchanged; no loop or watcher poll; Playbooks quarantined; no autonomous writes |
| JARVIS | Feature present in the installed build (frontend bundle and module identity); no run exists, so the panel correctly renders nothing. No workflow started |

Full first-launch evidence: [`ACCEPTANCE.md`](ACCEPTANCE.md) beside this manifest.

## Version declarations

| File | Version |
|---|---|
| `src-tauri/Cargo.toml` | 3.79.34 |
| `src-tauri/Cargo.lock` (package `gunnars-notebook`) | 3.79.34 |
| `src-tauri/tauri.conf.json` | 3.79.34 |
| `package.json` | 3.79.34 |
| Artifact `FileVersion` / `ProductVersion` | 3.79.34 |

## Artifacts

| File | Bytes | SHA-256 |
|---|---:|---|
| `Gunnars Notebook_3.79.34_x64-setup.exe` | 9,378,236 | `ABD1BCF2DA8B5CD615BB6F6676772A26C8BDDC20912525D88D518ED97C9316CB` |
| `gunnars-notebook.exe` (standalone) | 27,443,932 | `968AA126F51245D38BE6D24DFE224A9540405CCF679C63B9FB5A47E37B2D64C0` |
| Installed executable (reference, not in the archive) | 27,443,932 | `2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC` |

Both archived copies were re-hashed after copying and match these values.

### Standalone vs installed marker

The NSIS-installed and standalone executables differ by exactly three bytes — the
Tauri bundle-type marker (`__TAURI_BUNDLE_TYPE_VAR_UNK` standalone,
`..._NSS` installed). A standalone hash is therefore expected to differ from the
installed hash for the same build; size and all other bytes are identical.

### Superseded v3.79.34 builds (do not use)

| Build | Binary | Installer |
|---|---|---|
| First build | 27,442,908 bytes / `78085487382FAAAFCBA7301B27BCDA41E7E79F847EFDD4843ABCED4E6B987C33` | 9,376,299 bytes / `CF0E5D10620283ACA6BE1C1DA5AF6A0BAC26543313293AC801F669637152862F` |
| Intermediate corrective rebuild | 27,444,444 bytes / `00DB37E3A2DF90613F8210364236D69FE31056B31AB8883E1F4C0FCEF1F6DDCD` | 9,378,513 bytes / `8DA169CF3EAE1B733BE8A9263E3099CE3C719AF1B20BA7E6541FB3915951CF30` |

## JARVIS Phase B evidence

The installed binary is the corrective Phase B build. JARVIS was not exercised in
the first-launch session; no run was started and no provider benchmark was run.

The isolated native acceptance (`.e2e-tauri/atlas-jarvis-phase-b.mjs`,
deterministic provider, isolated `GUNNARS_DB_PATH`, real WebView2 controls and the
real `toolExecutor`) ran on this exact build: **39 checks passed, 0 failed**,
including direct ordinary chat, sequential/parallel workflow planning, three concurrent read-only workers,
dependency ordering, restart/resume, cancel, frozen-project refusal, the full
approval lifecycle and duplicate-callback safety. The built frontend asset that
this binary embeds contains the JARVIS runtime (`start_jarvis_workflow`,
`gunnars_notebook_jarvis_runs`, `data-jarvis-run`). Full evidence:
`docs/ATLAS_JARVIS_PHASE_B_RELEASE.md` §4–§6.

**Not verified:** live multi-worker provider performance and cost. The earlier
provider comparison was run on v3.79.31 and did not use the Phase B engine.

## Build and gates

Built 2026-10-22 21:09 local from runtime commit `796d44e` with `build.ps1`
(MSYS2 MingW64, `x86_64-pc-windows-gnu`). Current HEAD `ce8450d` differs from
`796d44e` only in documentation (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`,
`README.md`, and `docs/APP_STATUS.md`, `docs/ATLAS_JARVIS_FOUNDATION.md`,
`docs/ATLAS_JARVIS_PHASE_B.md`, `docs/ATLAS_JARVIS_PHASE_B_RELEASE.md`,
`docs/ATLAS_RUNTIME_CURRENT_STATE.md`, `docs/BUILD_STATUS.md`) plus this
release-archive documentation; no runtime source changed after the build.

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Unit suite | 7,220 passed / 22 skipped (416 files passed / 15 skipped) |
| JARVIS focused suite | 25/25 |
| Rust | 548 passed / 0 failed / 10 ignored |
| ESLint (changed files) | 0 errors |
| `npm run lint:ps1` | 19 scripts clean |
| Native Phase B | 39/39 |
| Native smoke | passed |
| Native auto-pause regression | 18/18 |
| First launch | PASS (see `ACCEPTANCE.md`) |

## Database / migration compatibility

- Application migrations expect `user_version = 42`; live database was already 42
  (82 tables, WAL). Phase B adds only the `app_state` document
  `gunnars_notebook_jarvis_runs`; **no SQLite migration, no schema change**.
- No encryption salt, DPAPI operation, credential export or endpoint-security
  setting was accessed or changed.

## Release handling

- Scoped local commits `ebf0c2d`, `9d42768`, `796d44e`, `192adce`, `940b1f7`,
  `ce8450d`; this archive's documentation commits are `8fc672a` (installation and
  first-launch record) and `cfd7468` (JARVIS direct-path clarification). **No push.**
- Rollback source: `release-archive/rollback-v3.79.33-before-v3.79.34-20261022-212626/`
  (1,462 manifest entries, 0 mismatches).
- Phase C remains unimplemented; its roadmap is in
  `docs/ATLAS_JARVIS_PHASE_B.md` §12.
