# Rollback - 3.79.41-rc.1

**Candidate:** `3.79.41-rc.1`, SQLite schema **45** (no schema migration from the installed
`3.79.40-rc.1`, also schema 45).

## Rollback target

| Item | Value |
|---|---|
| Installed production (upgrade base) | `3.79.40-rc.1`, schema 45 |
| Installed 3.79.40 installer | `release-archive/v3.79.40-rc.1/Gunnars Notebook_3.79.40-rc.1_x64-setup.exe` (9,951,687 bytes, SHA-256 `C7DD3425A8F3FDFF9FA06A6A41B6CE40DCA2DCCCE802D389E13179FCE2432579`, unsigned) |
| Installed 3.79.40 executable SHA-256 (NSIS payload) | `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` |
| Prior 3.79.39 installer (older fallback) | `release-archive/v3.79.39-rc.1/Gunnars Notebook_3.79.39-rc.1_x64-setup.exe` (9,899,042 bytes, SHA-256 `5B5C3C18AB4548893721BB214F13D7940BDA95A138E3FC2D46A4D6C9B1DEAFD7`, unsigned) |
| Existing verified backup (pre-3.79.39) | `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824` |

## Candidate identity (what is being rolled back FROM)

| Item | Value |
|---|---|
| Installer | `Gunnars Notebook_3.79.41-rc.1_x64-setup.exe` (9,960,021 bytes, SHA-256 `6997817CEAB72057BAE494B4C450C324679F1F96E6A9DEC4072AD1BEEAFC39DA`) |
| Standalone build SHA-256 | `A1CC7B539AE87F083D70B74FBC122A9914BD4901196B342581709E75BA120562` |
| Derived packaged payload SHA-256 | `92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186` |

## Required order

1. **Stop the application** (no `gunnars-notebook.exe` running).
2. **Restore the pre-upgrade database snapshot** taken immediately before installing this candidate
   (see `OWNER_UPGRADE_RUNBOOK.md`). Do not restore the candidate's database over a newer one.
   Because both versions are schema 45, the pre-upgrade snapshot and the current database are the
   same schema; the snapshot is still the recovery point for any data written by the candidate.
3. Restore the executable: reinstall `3.79.40-rc.1` from the 3.79.40 installer (or place the
   previously installed executable back). Do **not** copy the candidate's executable over the
   installed one.
4. Verify: schema 45, `integrity_check = ok`, `foreign_key_check` empty, provider/model settings
   unchanged, and project/task/register counts match the pre-upgrade snapshot.

## Notes

- 3.79.41-rc.1 makes **no schema change** (45 -> 45). A rollback therefore does not require a
  database downgrade, but restoring the pre-upgrade snapshot is still recommended so that data
  written by the candidate is not left in a database that a rollback decision intended to undo.
- Never launch a schema-45 database with a schema-44 executable. The 3.79.39 fallback is schema 44:
  restore the pre-3.79.39 backup before using it.
- The candidate is **NotSigned**. No Authenticode trust is claimed.
