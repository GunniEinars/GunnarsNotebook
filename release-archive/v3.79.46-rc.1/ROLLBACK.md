# Rollback — 3.79.46-rc.1

Installed production is `3.79.44-rc.1` and was not modified by this build.

If a later, separately authorised installation of `3.79.46-rc.1` fails:

1. Close the application.
2. Restore the verified backup recorded for the last production upgrade.
3. Reinstall `3.79.44-rc.1` from `release-archive/v3.79.44-rc.1/`.
4. Confirm schema 45 and `integrity_check` on the restored database.

No file in `release-archive/v3.79.46-rc.1/` is installed automatically.
