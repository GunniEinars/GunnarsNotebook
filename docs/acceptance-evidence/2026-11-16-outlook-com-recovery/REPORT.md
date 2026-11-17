# Outlook COM recovery — 2026-11-15/16

**Status:** recovery complete enough to re-enable reminders; the main OST is still completing its
first full synchronization. No Gunnars Notebook build, installer or installation was performed in
this recovery pass. Installed production at that time was 3.79.52-rc.1. **It is now 3.79.53-rc.1**
(installed 2026-11-16; see
[`../2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`](../2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md)).

## Symptom

Repeated Windows dialogs titled **"Outlook Data File"** with:

> Outlook has exhausted all shared resources, please close all messaging applications and restart
> Outlook (example: Skype for Business).

The dialog appeared three at a time, repeatedly.

## Root cause (two layers)

1. **A separate automation task was leaking MAPI sessions.** `C:\Users\goe\my-agent`'s scheduled
   task **Atlas Meeting Reminders** ran every 5 minutes. Each run opened classic Outlook over COM.
   Task Scheduler's 10-minute limit ended the task but left the PowerShell child running; the next
   run started another. The orphans accumulated, holding MAPI sessions. Live evidence at
   2026-11-15 20:49: PID 27300 (started 20:36) and PID 30828 (started 20:51) were both alive, and
   the task had already reported `267014` (terminated).
2. **Gunnars Notebook made a wedged Outlook worse.** `fetch_inbox`, `check_calendar` and attachment
   reads could each spawn a PowerShell process; a 90-second timeout returned an error but did not
   kill the child; and both readers launched Outlook when it was closed. Fixed in commit
   `80f446d` (`fix(outlook): serialize readers and never start Outlook`):
   - `src-tauri/src/commands/outlook_session.rs` is now the ONE gate/runner for inbox, calendar and
     attachment reads. One COM read at a time; a timeout kills only its own child and arms a
     60-second cool-down.
   - All three readers require ONE running classic Outlook, attach with `GetActiveObject` (with a
     `New-Object` fallback only after that check), refuse while Outlook is opening or showing a
     modal dialog, and never launch it.
   - Guard: `outlookSessionSafety.test.ts` and Rust `outlook_session::tests`.

## Automation repair and containment

Repaired in `C:\Users\goe\my-agent`:

- `a885609` — `outlook/lib.ps1` attaches only to a running Outlook and refuses through dialogs;
  `telegram/meeting-reminders.ps1` is a supervisor with a named mutex, a child worker, a 75-second
  hard timeout and orphan cleanup; `register-tasks.ps1` uses `-NonInteractive`, a 3-minute task
  limit and a `-Task` filter. The task was stopped and disabled before any further runs.
- `04bb776` — the supervisor also reclaims a worker orphaned before its PID file was written.
- The two orphaned PowerShell processes were terminated; only processes whose command line matched
  the reminder script were touched.
- Outlook was closed cleanly. The queued "Outlook Data File" dialogs were dismissed.

## Outlook cache recovery

Owner approved a backed-up OST rebuild (no profile reset, no account-setting change, no deletion).

| Item | Value |
|---|---|
| Original OST | `C:\Users\goe\AppData\Local\Microsoft\Outlook\goe@verkis.is.ost` |
| Original size | 2,101,682,176 bytes |
| Backup | `C:\Users\goe\GunnarsNotebook-Backups\outlook-ost-repair-20261115-234857\goe@verkis.is.ost.corrupt-20261115-234857` |
| Backup SHA-256 | `2E507F2D1039813F8C869209B8ABACB1C8464E611E2D01017E243D8860C238C6` |
| Registry backup | `PST_KEY_BEFORE.reg` and `PST_KEY_AFTER.reg` in the same folder |
| Registry change | only `HKCU\Software\Microsoft\Office\16.0\Outlook\PST\LastCorruptStore` removed |
| Account | `goe@verkis.is`, Exchange Online (`autodiscover-s.outlook.com`, `/o=ExchangeLabs/...`) |
| Server reachability | `autodiscover-s.outlook.com:443` and `outlook.office365.com:443` reachable; autodiscover HTTPS responded 405 to HEAD (endpoint reachable) |

The original OST was moved, never deleted or overwritten. The full record, including the original
`LastCorruptStore` value, is in `RECOVERY_RECORD.txt` in the backup folder.

The first restart still showed the exhaustion dialog and did not create an OST. A live module scan
found **WINWORD.EXE PID 17544** holding `OLMAPI32.DLL`, `mapir.dll` and `EMSMDB32.DLL`; Teams,
Phone Link and OneDrive showed no MAPI modules. Word's only document (`Work in C.docx`, SharePoint)
reported `Saved=True`. The owner closed Word. Outlook was restarted normally (declining the
safe-mode prompt), recreated the OST, and opened to **"Innhólf - goe@verkis.is - Outlook"** with no
dialog.

## Verification

- **Outlook UI:** open and responsive; the only visible window is the main Outlook window
  (`rctrl_renwnd32`, "Innhólf - goe@verkis.is - Outlook"). No `#32770` dialog.
- **MAPI:** connects through the running instance; `New-Object` succeeds. `GetActiveObject` returns
  `MK_E_UNAVAILABLE` on this session, so the readers' `New-Object` fallback is required and is
  present.
- **Data accessible:** Inbox **164** items (9 subfolders), Calendar **136** items, Sent Items
  **46**. Contacts were **0** at the last check while the first full sync was still running.
- **Synchronization:** the new OST grew through 16.8 MB, 100 MB, 367 MB, 1.0 GB, 1.3 GB and
  1.57 GB; `SyncObjects` reports one "All Accounts" object whose `LastSyncTime` was still empty
  (first full sync not complete). The Inbox count grew 64 → 91 → 164, proof that sync is active.
- **Groups cache marker:** Outlook now reports `LastCorruptStore =
  C:\Users\goe\AppData\Local\Microsoft\Outlook\goe@verkis.is(3).nst`. That file is 16,818,176 bytes
  and was last written at 00:27; no dialog appeared. This is a separate Groups cache, not the main
  OST, and was not modified.
- **Reminder task:** re-enabled after the live `-DryRun` succeeded (3.1 s, no worker left). Four
  scheduled runs completed with result **0**: 00:14:51, 00:19:51, 00:24:51 and 00:29:51. No worker,
  conhost or PowerShell process from the reminder script remained after them.
- **Delivery:** one labelled Telegram test (`2026-11-16 00:09:46`, 84 chars) sent successfully
  through the same `telegram/send.ps1` path the reminder uses; logged in `telegram/logs/sent.log`.
  No meeting starts within 15 minutes until 17 Nov 10:00, so a real reminder cannot fire in this
  observation window.
- **No dialogs:** none appeared during the four scheduled runs.

## Residual limits

- The main OST's first full synchronization was still in progress. Sent Items had populated (46);
  Contacts were 0 at the last check; re-check after the sync settles.
- `LastCorruptStore` now names the Groups cache `goe@verkis.is(3).nst`. It is updating and caused no
  dialog. If a dialog returns, a separate backed-up Groups-cache rebuild needs owner approval.
- At the time of this report the full Gunnars Notebook email/project workflow had **not** been
  re-run. The live Outlook reader path was exercised by the reminder scan, the attachment path by
  its guards/tests, and the Rust gate by `outlook_session::tests`. **Follow-up (2026-11-16): it was
  re-run on 3.79.53-rc.1 and passed 34/34** — see below.
- No app build, installer, installation, push or production database write was performed at the
  time of this report. The follow-up built a candidate but did not install it.

## Evidence locations

- OST backup and registry exports:
  `C:\Users\goe\GunnarsNotebook-Backups\outlook-ost-repair-20261115-234857\`
- Reminder log: `C:\Users\goe\my-agent\telegram\state\meeting-reminders.log`
- Telegram send log: `C:\Users\goe\my-agent\telegram\logs\sent.log`
- Repo commits: `80f446d` (Gunnars Notebook), `a885609` and `04bb776` (my-agent)

## Follow-up verification (2026-11-16, later)

- **Environment:** Outlook remained open and responsive, no `Outlook Data File` dialog. Inbox 164,
  Sent Items **244**, Calendar 136, Contacts **0**. The OST was still growing (1,834,819,584
  bytes); `SyncObjects.LastSyncTime` was still empty. Contacts remain unproven (empty account vs.
  incomplete sync). The Groups-cache `LastCorruptStore` marker remained; no further OST/NST/
  profile/registry change was made.
- **Reminders:** scheduled runs through 01:39:51 returned result 0 with no overlap, orphan or
  dialog. One worker at 00:51:50 exceeded 75 seconds under heavy CPU load and was killed by the
  supervisor; no orphan remained and later runs returned 0.
- **Word coexistence:** with a scratch Word document open, real Inbox/Calendar reads and the
  01:04:51 scheduled run succeeded; Word and Outlook stayed responsive and no dialog appeared.
- **Candidate:** 3.79.53-rc.1 was built (installer SHA-256
  `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`) and **not installed**.
  Outlook gate **13/13** and live email/project workflow **34/34** on the final binary. Full record:
  [`../2026-11-16-outlook-gate/REPORT.md`](../2026-11-16-outlook-gate/REPORT.md).
