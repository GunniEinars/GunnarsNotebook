# Rollback - 3.79.53-rc.1

No installation was performed, so no rollback is required now.

If a future, separately authorised installation is performed:

1. Close the app.
2. Restore the pre-upgrade backup taken immediately before installation.
3. Reinstall the known-good installed release from
   `release-archive/v3.79.52-rc.1/Gunnars Notebook_3.79.52-rc.1_x64-setup.exe`
   (SHA-256 `C8E6708B1BE9EA2F05A5B14F4B10C78CA1C29CBB16CC21DD60C2BD574360B499`).
4. Verify the installed executable reports 3.79.52-rc.1 and the database remains
   schema 45 with an `ok` integrity check and zero foreign-key violations.
5. Do not delete the backup or the Outlook OST backup while investigating.
