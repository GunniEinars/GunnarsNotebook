# Gunnars Notebook v3.79.38-rc.1 — release candidate

**Status: BUILT — READY FOR INSTALLATION APPROVAL.**
The installer was **not run**, nothing was installed or upgraded, the production data root was not
opened or modified, and no Git commit, tag or push was made.

This directory contains the installer and its identity. It is **not** a complete user-data rollback:
a fresh backup and database copy must be created separately and approved before installing.

---

## 1. Source identity

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2` |
| Tree | `ba155c665adaae7b1f71653f9bd100583de0cd89` |
| Version | `3.79.38-rc.1` |
| Build command | `powershell -ExecutionPolicy Bypass -File ./build.ps1` |
| Build target | `x86_64-pc-windows-gnu` (MSYS2 MingW64) |
| Bundler | Tauri v2 / NSIS |
| Build result | **SUCCESS** |

The working tree contained pre-existing unrelated documentation changes and untracked acceptance
artifacts. Both Git stashes were preserved. No `git clean`, reset, stash apply or archive overwrite
was performed.

## 2. Artifacts

### Installer (archived here)

| Item | Value |
|---|---|
| File | `Gunnars Notebook_3.79.38-rc.1_x64-setup.exe` |
| Bytes | **9,732,693** |
| SHA-256 | **`32D076A9BAE18A407BA6AD61159275D3B5634B43082AC012CB095DD537CC7CE7`** |
| FileVersion / ProductVersion | `3.79.38-rc.1` / `3.79.38-rc.1` |
| ProductName / FileDescription | `Gunnars Notebook` |
| Authenticode | **NotSigned** |
| Install mode | `currentUser` (`RequestExecutionLevel user`, `$LOCALAPPDATA\Gunnars Notebook`) |
| WebView2 | `downloadBootstrapper` from `go.microsoft.com` |
| Uninstall data deletion | Standard optional `Delete app data` checkbox, **unchecked by default**; acts only when checked and not updating |

### Built executable (build output; not archived here)

| Item | Value |
|---|---|
| File | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Bytes | **28,316,060** |
| SHA-256 | **`D51B1B2566F4E8630AF6F1D09BCF35F65853E12990BB00ECD8720EF628D963A0`** |
| FileVersion / ProductVersion | `3.79.38-rc.1` / `3.79.38-rc.1` |
| ProductName / FileDescription | `Gunnars Notebook` |

The installer filename contains `3.79.38-rc.1`, so it cannot be confused with the archived
`v3.79.37` installer (`7B86FDF5…6D6C`).

## 3. Version identity

All owners were updated together, with only the version value changed:

- `package.json`
- `package-lock.json` (root and `packages[""]`)
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock` (`gunnars-notebook` package)
- `src-tauri/tauri.conf.json`

No dependency version was changed. There is no dedicated version label in the running UI; the
renderer's capability records read the version from `package.json`, and the executable/installer
carry `3.79.38-rc.1` in their Windows metadata.

## 4. Retention correction

`maybeSweepDurableConversations` is now the production save-path entry point and consults
`AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED = false`. While false it performs **no list and no
delete**, so an ordinary chat save can no longer delete a whole conversation by 90-day age or the
20-per-project cap.

- The reviewed `sweepDurableConversations` orchestrator and the pure `applyRetention` policy remain
  for explicit maintenance and their existing tests.
- Individual messages are not trimmed from the durable row (P3 behaviour preserved).
- Explicit Clear Chat and deliberate deletion are unchanged.
- Failed-Clear and stale-turn protections are unchanged.
- Conversation identity, project isolation and stable message IDs are unchanged.
- The model-context projection and the bounded localStorage mirror are unchanged.
- No database migration, archive service or new retention subsystem was added.

**This does not mean conversations are preserved for ever.** Backups, explicit deletion, database
corruption, filesystem limits and future retention policies remain distinct concerns.

## 5. Installer verification status

| Check | Status |
|---|---|
| Installer file exists, non-empty, valid PE (`MZ`) | PASS |
| Version metadata `3.79.38-rc.1` | PASS |
| Generated NSIS script: `currentUser`, `RequestExecutionLevel user`, `$LOCALAPPDATA` install dir | PASS |
| WebView2 `downloadBootstrapper` | PASS |
| Payload: application executable + `WebView2Loader.dll`; no resources or external binaries | PASS |
| No `Delete app data` default; deletion only on checked checkbox and not updating | PASS |
| No credential-shaped literals in the renderer bundle or NSIS script | PASS |
| Actual install / first launch / upgrade / uninstall preservation | **NOT VERIFIED** (no disposable Windows profile or VM was used) |

## 6. Acceptance summary

Full detail: [ACCEPTANCE_REPORT.md](ACCEPTANCE_REPORT.md).

- Isolated whole-data-root gate: **18/18 PASS**; production data root and WebView2 profile digests
  identical before and after.
- Native smoke: **PASS**.
- ONE ATLAS suites: language **29/29**, meeting handoff **43/43**, durable retention **13/13**,
  full answer **18/18**, conversation integrity **21/21**, Actions/Undo **30/30**.
- Legacy suites with stale English-heading assertions in Icelandic turns: briefing **28/30**,
  project review **31/32**, daily use **56/57**. The four failing assertions are test-fixture
  staleness (the product intentionally localizes those headings); see the acceptance report.
- TypeScript: **0 errors**.
- Unit suite: **8,819 passed / 24 skipped / 0 failed**.
- Rust suite: **701 passed / 0 failed / 11 ignored** (`--test-threads=1`, `export_bindings` skipped).
- ESLint on changed retention files: **0 errors** (warnings are the repository's standing
  `no-explicit-any` count).

## 7. Real-model quality

No new paid model benchmark was run. Deterministic briefings, review and reconciliation have native
evidence; fixture-model tests prove integration behaviour only. Real local-model reasoning quality,
real cloud-model interpretation quality and real meeting-extraction quality remain **NOT VERIFIED**.
This candidate exists to enable that practical evaluation. Model routing and provider configuration
were not changed as part of packaging.

## 8. Limitations and installation prerequisites

- Local AI runtimes and models are **not bundled**. The pinned local model
  `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` and llama.cpp build 10453 remain
  machine-specific prerequisites.
- This is a single-machine-oriented internal release, not a public distribution.
- Installer upgrade from the installed **v3.79.36** is unverified. The source migrations advance
  schema **42 → 44** (v43, v44 additive migrations).
- Installation requires the rollback prerequisites in
  [ROLLBACK_PREREQUISITES.md](ROLLBACK_PREREQUISITES.md), including a fresh full backup and a
  database/WAL/SHM copy. Those production files were **not** copied in this task.

## 9. Installation authorization

**NOT AUTHORIZED BY THIS ARTIFACT.** The installer is ready for a separate installation-approval
decision. Installing over the existing application, opening the production database with the new
build, or restoring production backups are separate operations that require explicit approval.
