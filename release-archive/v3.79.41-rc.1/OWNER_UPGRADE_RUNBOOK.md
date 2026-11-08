# Owner upgrade runbook - 3.79.41-rc.1

**This candidate has NOT been installed. Nothing here runs automatically.** Installation is a
separate, explicit owner decision.

## Candidate facts

- Version: `3.79.41-rc.1`
- Installer: `Gunnars Notebook_3.79.41-rc.1_x64-setup.exe`, 9,960,021 bytes,
  SHA-256 `6997817CEAB72057BAE494B4C450C324679F1F96E6A9DEC4072AD1BEEAFC39DA`
- Installation mode: **NSIS, currentUser** (per-user; no elevation)
- WebView2 install mode: `downloadBootstrapper`
- Signature: **NotSigned** (unsigned; no signing is claimed)
- SQLite schema: **45** (same as the installed 3.79.40-rc.1; no migration)
- Build source: HEAD `3a1ff49` / tree `063fe3f6`, build inputs clean

## Step 1 - Fresh pre-upgrade snapshot (REQUIRED)

Do this **before** installing, with the application closed.

1. Close the app (`gunnars-notebook.exe` must not be running).
2. Create a consistent database copy plus the managed files, using the app's own backup path if the
   app is used for it, or a read-only SQLite `VACUUM INTO` of
   `%APPDATA%\com.gunnar.notebook\database\gunnars.db`.
3. Copy the encryption salt `%APPDATA%\gunnars-notebook\.encryption_salt` alongside the snapshot,
   or record its SHA-256 so you can confirm it is unchanged after the upgrade. Do **not** print
   key material.
4. Record, and keep with the snapshot:
   - database file bytes and SHA-256;
   - salt SHA-256 (continuity only);
   - `PRAGMA user_version` (must be 45);
   - `PRAGMA integrity_check` (must be `ok`);
   - `PRAGMA foreign_key_check` (must be empty);
   - counts for `projects`, `tasks`, `notes`, `rfis`, `change_orders`, `project_risks`,
     `knowledge_base_documents`, `assets`, `chunks`, `chunk_embeddings`, `artifacts`,
     `artifact_revisions`, `artifact_publications`, `communications`.
5. Suggested location (mirroring prior backups):
   `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.41-rc.1-<timestamp>\`

A verified snapshot is the only rollback point. Do not rely on the older `pre-3.79.39` backup as a
3.79.41 rollback point: it predates the 3.79.40 upgrade.

## Step 2 - Install

1. Run `Gunnars Notebook_3.79.41-rc.1_x64-setup.exe` (current-user install).
2. Do not enable any extra task or auto-start option unless you intend it.

## Step 3 - First launch checks

1. App launches; Dashboard renders.
2. Settings still show `openrouter` / `deepseek` / `deepseek-flash` (or the owner's current route).
3. `PRAGMA user_version` remains 45; `integrity_check` is `ok`; `foreign_key_check` is empty.
4. Project, task and register counts match the pre-upgrade snapshot.
5. A Notebook source still opens and searches; a Work Product (if any) still opens.
6. A read-only Atlas turn answers; a write still requires its normal approval.

## Rollback

If anything fails, follow `ROLLBACK.md`: stop the app, restore the pre-upgrade snapshot, then
reinstall 3.79.40-rc.1.

## What was and was not proven before this runbook

- **Proven:** the binary builds, the installer is produced, the candidate boots twice against a
  consistent schema-45 copy with no migration and unchanged counts/settings, and the native
  acceptance harnesses pass (see `../docs/acceptance-evidence/2026-11-08-one-atlas-3.79.41-rc.1/REPORT.md`).
- **Not proven:** installer execution, file placement, upgrade-in-place behaviour and first launch,
  because no disposable Windows environment exists on this machine. The payload hash is derived,
  not extracted (see `PACKAGED_PAYLOAD_VERIFICATION.md`).
