# Owner upgrade runbook - 3.79.53-rc.1

> **Post-install status (2026-11-16): this runbook was executed.** 3.79.53-rc.1 is installed and
> the installed binary was verified against isolated data; see `INSTALLED.md`. The instructions
> below are preserved as the runbook that was used.

**At the time this runbook was written, the candidate was prepared and verified but not installed;
installation required separate owner authorization.**

When authorised:

1. Take a verified pre-upgrade backup of the production database and managed
   files.
2. Confirm the installer hash:
   `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`.
3. Install `Gunnars Notebook_3.79.53-rc.1_x64-setup.exe` per-user
   (currentUser, no elevation). Do not launch automatically if the installer
   offers that choice.
4. Launch once through the existing Start Menu shortcut and confirm:
   - FileVersion/ProductVersion `3.79.53-rc.1`;
   - schema 45, `PRAGMA integrity_check` = `ok`, zero foreign-key violations;
   - project/register/document counts unchanged;
   - one read-only Atlas turn answers;
   - Outlook remains open and responsive with no `Outlook Data File` dialog.
5. The installed executable will differ from the archived standalone by the
   documented 3-byte NSIS marker; record the resulting hash.
6. Do not approve or apply pending communications proposals during the
   verification unless the owner intends to.

Expected residual behaviour: the first full Outlook synchronization may still be
in progress; Contacts remained 0 at the last check. A reminder worker that
exceeds 75 seconds is killed by the supervisor by design.
