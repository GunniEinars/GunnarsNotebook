# Rollback - 3.79.52-rc.1

The previous installed production version is `3.79.49-rc.1`. This candidate introduces
**no schema migration** (schema remains 45), so rollback is an application reinstall,
not a database downgrade.

1. Close the application.
2. If the candidate was installed, reinstall the previous `3.79.49-rc.1` installer from
   `release-archive/v3.79.49-rc.1/Gunnars Notebook_3.79.49-rc.1_x64-setup.exe`
   (44,457,756 bytes, SHA-256
   `A5359E029C3D7922874F125CADA2096F0288BED3A86432B3606FA0C32E3004E9`).
3. If any unexpected write occurred, restore the pre-upgrade backup created in this
   handoff. The backup is the authority; do not hand-edit the database.
4. Verify the restored database hash and row counts against the pre-upgrade record.
5. Do not delete the candidate evidence or the production backup.

If the installer itself fails or the app does not launch, do not attempt a partial
manual copy of the executable; use the previous installer and restore path.
