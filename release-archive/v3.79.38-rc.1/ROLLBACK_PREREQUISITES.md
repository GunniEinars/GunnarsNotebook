# v3.79.38-rc.1 — rollback prerequisites

**Nothing in this document was executed against production.** No production database, backup,
credential or WebView2 profile was copied, opened, migrated or modified in the release task.

The installer archive beside this file is an **installer identity**, not a complete user-data
rollback. Before an authorised install, the operations below must be approved and performed by the
operator.

## 1. Previous installer and hash

| Item | Value |
|---|---|
| Installed version at preparation | **v3.79.36** |
| Rollback installer | `release-archive/v3.79.36/Gunnars Notebook_3.79.36_x64-setup.exe` |
| Rollback installer bytes | **9,386,190** |
| Rollback installer SHA-256 | **`4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5`** |
| Archived standalone executable | `release-archive/v3.79.36/gunnars-notebook.exe` |
| Standalone executable SHA-256 | **`746F257BA0F34DBA10E80E47A66B9B83F9EE80FBEACC9A342F1B259770F2F0C9`** |
| Currently installed executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` |
| Installed executable bytes / SHA-256 | **27,451,415 / `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`** |

Also archived, but **not** the installed baseline: v3.79.37 installer
(`release-archive/v3.79.37/Gunnars Notebook_3.79.37_x64-setup.exe`, 9,446,896 bytes, SHA-256
`7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C`). Its upgrade path was never
verified and it must not be treated as the rollback target unless separately approved.

## 2. Expected executable location

`%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`
(`C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` on this machine).

The uninstaller is `%LOCALAPPDATA%\Gunnars Notebook\uninstall.exe`.

## 3. Application data and database locations

| Purpose | Location |
|---|---|
| Production data root | `%APPDATA%\com.gunnar.notebook\` |
| SQLite database | `%APPDATA%\com.gunnar.notebook\database\gunnars.db` |
| WAL / SHM (when present) | `gunnars.db-wal`, `gunnars.db-shm` beside the database |
| Document library | under the production data root (`library\`) |
| Logs | under the production data root |
| WebView2 profile / localStorage | `%LOCALAPPDATA%\com.gunnar.notebook\` |

## 4. SQLite WAL / SHM

Close the application normally before copying. Copy `gunnars.db`, `gunnars.db-wal` and
`gunnars.db-shm` **together**, from the same closed state, or run a proper SQLite backup. Copying only
`gunnars.db` while a WAL holds committed pages can lose recent writes. Record size, mtime and
SHA-256 for every copied file.

## 5. Complete backup requirements

Before install, create a fresh **Complete Backup** through the running v3.79.36 application, including
its `-files/` companion folder, and hash both. In addition copy the database and any WAL/SHM files.
Store the archive outside the installation directory and verify the copy by hashing it again. Do not
treat the installer-only release archive as a user-data backup.

## 6. Schema

| Item | Value |
|---|---|
| Installed baseline (v3.79.36) schema, recorded | **42** |
| Expected target schema (this source) | **44** |
| Migrations in between | v43, v44 (additive) |

The upgrade runs `run_migrations` on first launch. A backup is mandatory because a downgrade after a
migration is not guaranteed to be understood by v3.79.36 even when the migrations are additive.

The production database was **not opened** in this task; schema 42 is the recorded installed value.
The source's own migration test asserts the full run reaches version **44**.

## 7. Restore procedure

1. Close v3.79.38-rc.1 completely; confirm no `gunnars-notebook.exe` process remains.
2. If the application cannot start, run the archived **v3.79.36** installer (currentUser), replacing
   the installed executable.
3. Restore `gunnars.db` plus the matching `gunnars.db-wal` / `gunnars.db-shm` from the pre-install
   copy, **or** import the fresh backup through the app. Never restore over a live WAL without
   closing the application.
4. Verify project, task, RFI, communication and conversation counts, and open one conversation.
5. If the restored database was already migrated to 43/44 and v3.79.36 cannot read it, restore the
   pre-install database copy taken **before** the upgrade rather than attempting a downgrade.

## 8. Optional local model paths

The local AI runtime is **not bundled**. The pinned model remains
`C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` with llama.cpp build 10453. Do not move,
replace or re-download it as part of an install rollback; it is independent of the application
version.

## 9. Verifying an upgrade before accepting it

1. Confirm the installed executable's FileVersion/ProductVersion is `3.79.38-rc.1`.
2. Confirm the app launches normally and the data root is the production one.
3. Confirm schema reaches **44** (through the application's own diagnostics; do not modify the DB).
4. Confirm the pre-install counts for projects, tasks, RFIs, communications, conversations and
   documents are unchanged or explained.
5. Open a pre-existing conversation and confirm content and message identity survive.
6. Confirm a conversation older than 90 days and a project with more than 20 conversations are still
   present after a chat turn (the retention contract).
7. Run the native smoke harness if a disposable environment is available; do not use production as a
   test target.

## 10. Returning to the previous version

1. Keep the pre-install backup and database copy.
2. Uninstall v3.79.38-rc.1 with the standard currentUser uninstaller; leave the optional
   **Delete app data** checkbox unchecked.
3. Install the archived v3.79.36 installer.
4. Restore the pre-install database/WAL/SHM or import the complete backup.
5. Verify the version, counts and one conversation; record the outcome.

## 11. Approval required before installing

The following operations are **not** authorised by the release-candidate build and must be explicitly
approved first:

- creating the pre-install full backup and database/WAL/SHM copy;
- installing v3.79.38-rc.1 over the existing v3.79.36 installation;
- launching the new build against the production data root (which runs schema migrations 43/44);
- any restore of a production backup.

The installer itself was not executed. Actual install, first launch, upgrade migration and uninstall
preservation are **NOT VERIFIED**.
