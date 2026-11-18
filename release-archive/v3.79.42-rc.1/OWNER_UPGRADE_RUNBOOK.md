# Owner upgrade runbook — 3.79.42-rc.1

**This candidate has NOT been installed. Nothing here runs automatically.** Installation is a
separate, explicit owner decision. The installed application is `3.79.41-rc.1` and was not
launched, replaced or modified while this candidate was prepared.

## Candidate facts

- Version: `3.79.42-rc.1`
- Installer: `Gunnars Notebook_3.79.42-rc.1_x64-setup.exe`, 10,005,754 bytes,
  SHA-256 `D2A97D4F4002807A881ED13CB07F7B399385EFC255010747EEEFC16966937F5A`
- Standalone executable (requires `WebView2Loader.dll` beside it),
  `gunnars-notebook-3.79.42-rc.1.exe`, 28,777,841 bytes,
  SHA-256 `E4F17F1ED0512CCC43EFB2BFE78F5B8A4109F5DCAE076A0C4029576717470FA0`
- WebView2 loader: `WebView2Loader.dll`, 160,320 bytes,
  SHA-256 `8427B1FC58EC707813E5C0A51EB5D69397BB333250A7B891BE4D3B123F1E0F1C`
- Installation mode: **NSIS, currentUser** (per-user; no elevation)
- Signature: **NotSigned** (unsigned; no signing is claimed)
- SQLite schema: **45** (same as the installed 3.79.41-rc.1; **no migration**)
- Build source: HEAD `4dafd5f5b3d2e3b556f6409c684c161e56ce59d9` / tree
  `a618a1d4af6f84c2ca2679027328731eb11f45eb`, build inputs clean
- The uncommitted PDF annotation work (prepared separately as `3.79.43-rc.1`) is **not** in this
  candidate.

## Why the installer execution is unverified

No disposable Windows environment is available on this machine:

- Windows Sandbox is not installed (`C:\Windows\System32\WindowsSandbox.exe` is absent);
- Hyper-V services are absent/stopped and the session is not elevated, so it cannot be enabled;
- WSL is not installed;
- no third-party hypervisor or VM image is available;
- the only Windows profile is the production profile.

Executing the installer against production is **not authorised**. The installer is therefore a
packaged artifact whose installation behaviour is **UNVERIFIED**. Do not treat "built" as
"installed".

## Step 1 — Fresh, verified pre-upgrade snapshot (REQUIRED)

Do this **before** installing, with the application closed.

1. Close the app (`gunnars-notebook.exe` must not be running).
2. Create a consistent database copy plus the managed files. Prefer the app's own backup
   (Settings → Data → Backup) and keep the produced JSON **and** its `-files/` companion folder.
   Alternatively, with the app closed, take a read-only SQLite copy of
   `%APPDATA%\com.gunnar.notebook\database\gunnars.db` (include `-wal`/`-shm` if present) and copy
   the managed directories (Notebook library, generated files) alongside it.
3. Copy the encryption salt `%APPDATA%\gunnars-notebook\.encryption_salt` alongside the snapshot,
   or record its SHA-256 so you can confirm continuity. Do **not** print key material.
4. Record, and keep with the snapshot:
   - database file bytes and SHA-256;
   - salt SHA-256 (continuity only);
   - `PRAGMA user_version` (must be **45**);
   - `PRAGMA integrity_check` (must be `ok`);
   - `PRAGMA foreign_key_check` (must be empty);
   - counts for `projects`, `tasks`, `notes`, `rfis`, `change_orders`, `project_risks`,
     `knowledge_base_documents`, `assets`, `chunks`, `chunk_embeddings`, `artifacts`,
     `artifact_revisions`, `artifact_publications`, `communications`,
     `ai_conversations`, `project_knowledge_bases`.
5. Save the snapshot outside the app data directory, for example:
   `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.42-rc.1-<timestamp>\`

A verified snapshot is the only rollback point. Do not reuse an older pre-3.79.41 snapshot.

## Step 2 — Verify the installer before running it

From PowerShell, in the folder containing the installer:

```powershell
Get-FileHash -Algorithm SHA256 'Gunnars Notebook_3.79.42-rc.1_x64-setup.exe'
# expected D2A97D4F4002807A881ED13CB07F7B399385EFC255010747EEEFC16966937F5A
(Get-Item 'Gunnars Notebook_3.79.42-rc.1_x64-setup.exe').Length
# expected 10005754
(Get-Item 'Gunnars Notebook_3.79.42-rc.1_x64-setup.exe').VersionInfo.FileVersion
# expected 3.79.42-rc.1
```

If a hash does not match, **stop** and do not install.

## Step 3 — Install (only after explicit owner authorisation)

1. Run `Gunnars Notebook_3.79.42-rc.1_x64-setup.exe`.
2. The installer is current-user; do not enable extra tasks or auto-start unless intended.
3. Do not run it while the 3.79.41-rc.1 application is open.

## Step 4 — First-launch checks

1. The app launches and the Dashboard renders; the ONE ATLAS header is present.
2. **Installed identity:** the executable reports `3.79.42-rc.1`.
3. **Settings and credentials survive:** Settings → AI shows the same provider/model route as
   before (expected `openrouter` / `deepseek` / `deepseek-flash`). Do not re-enter a key unless the
   app asks.
4. **Schema and data survive:** `PRAGMA user_version` is 45; `integrity_check` is `ok`;
   `foreign_key_check` is empty; project/task/register/document/Work Product counts match the
   pre-upgrade snapshot.
5. **Notebook associations survive:** a project still lists its linked notebooks; a source opens
   and searches; an existing Work Product opens.
6. **Conversation history survives:** open Atlas on a project with history and confirm the prior
   turns are present.
7. **Main cloud route:** ask one short read-only question. The answer names Atlas and the
   configured DeepSeek route; if a consent prompt appears, read the disclosed provider/model and
   approve (or keep local).
8. **A canonical write:** create one clearly named test task, confirm it appears exactly once in
   the task register, and the app reports the real write. Delete it afterwards if desired.
9. **Restart:** close and reopen the app; the task and conversation are still present.

If any check fails, stop and follow the rollback below.

## Rollback

1. Stop the application.
2. Uninstall `3.79.42-rc.1` through Windows Settings → Apps (current-user uninstall).
3. Reinstall the previous `Gunnars Notebook_3.79.41-rc.1_x64-setup.exe` from
   `release-archive/v3.79.41-rc.1/`.
4. Restore the pre-upgrade snapshot only if data was changed or the app reports a database
   problem. Because schema 45 is unchanged, the 3.79.41 application can read the same database;
   the snapshot is the authoritative fallback.
5. Do not delete the snapshot until the 3.79.42 candidate has been used successfully for a period
   you are comfortable with.

## What was proven before this runbook

- The installer and executable were built, hashed and version-checked against the committed
  source; `buildInputsClean` was recorded.
- The **3.79.42-rc.1 binary** (staged with its required `WebView2Loader.dll`) passed the live
  cross-entry-point cloud acceptance **43/43** on an isolated synthetic database and the real
  configured DeepSeek Direct route: Dashboard, Calendar, Notebook dock with two linked folders,
  and Project Detail (including a canonical task creation read back from SQLite). Conversation
  identities, navigation and restart persistence passed; the production database was byte-identical.
  Report: `docs/acceptance-evidence/2026-11-10-one-atlas-entrypoints/live-deepseek-entrypoints-3.79.42-rc.1.json`.
- **Not proven:** installer execution, file placement, upgrade-in-place behaviour and first launch,
  because no disposable Windows environment exists on this machine. The installer is not extracted
  or re-packed by the release process; its integrity is established by hash and version, not by
  executing it. Do not claim installation passed until this runbook is actually run in a
  disposable environment.
