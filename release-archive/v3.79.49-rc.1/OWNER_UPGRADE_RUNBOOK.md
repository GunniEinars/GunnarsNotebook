# Owner upgrade runbook — 3.79.49-rc.1 (NOT YET INSTALLED)

**This candidate is packaged and has NOT been installed. Installation is a separate owner decision.**

## Before installing

1. Confirm the installed production version is `3.79.46-rc.1` (or record the actual installed
   version) and that the application is closed.
2. Create a full verified backup of the production database and managed Notebook files.
3. Verify the installer hash against `SHA256SUMS.txt`:
   `A5359E029C3D7922874F125CADA2096F0288BED3A86432B3606FA0C32E3004E9`.
4. Keep the previous installer/rollback package available.

## Install

Run `Gunnars Notebook_3.79.49-rc.1_x64-setup.exe` as the current user. The installer is unsigned;
Windows SmartScreen may require an explicit confirmation.

## First launch checks

- Application version reports `3.79.49-rc.1`.
- SQLite schema remains **45** (no migration in this candidate).
- Project/register/document/Work Product counts are unchanged.
- Proactive monitoring remains in its prior state (off by default).
- No Playbook, workflow or Atlas turn starts automatically.
- Run one read-only Atlas project-analysis request and confirm no write occurs.

## Scope

This candidate corrects the G9 project-analysis overstatements: physical execution is not inferred
from task status, the 79/24 reconciliation is a hypothesis over all register meetings, and older
drawing/wall naming is disclosed as unverified rather than presented as current truth. It does not
add an agent, executor, schema migration or production data change.
