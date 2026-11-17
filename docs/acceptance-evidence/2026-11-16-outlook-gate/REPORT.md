# ONE ATLAS - Outlook recovery integration and 3.79.53-rc.1 closeout

> **Post-install status (2026-11-16): 3.79.53-rc.1 IS INSTALLED.** The text below records the
> pre-install candidate verification as it stood before execution. See §6 for the installed-binary
> verification and the installation report linked there.

**Date:** 2026-11-16. **Status at the time of this report: candidate prepared and verified; NOT installed.**
Installed production then was **3.79.52-rc.1** and did **not** contain the Outlook
session gate. No installer was executed and no production database, OST, NST,
profile or registry was modified in that pre-install pass.

The source candidate is commit `6fa8aec` (tree `46de24d`), version
`3.79.53-rc.1`, schema 45. The only product change since the accepted 3.79.52
source is the committed Outlook session gate (`80f446d`); the rest of this
increment is the version identity and verification harnesses.

## 1. Outlook environment

Observed read-only, with one running classic Outlook and no dialog:

| Item | Value |
|---|---|
| Outlook | PID 32424, `Responding=True`, title `Innhólf - goe@verkis.is - Outlook` |
| Inbox | 164 items |
| Sent Items | 244 items |
| Calendar | 136 items |
| Contacts | **0 items** |
| Main OST | 1,834,819,584 bytes, still being written |
| `SyncObjects` | one "All Accounts" object; `LastSyncTime` still empty |
| Groups cache | `goe@verkis.is(3).nst`, 16,818,176 bytes; `LastCorruptStore` still names it; no dialog |

The Inbox/Sent/Calendar readers returned real data through the running instance.
The first full synchronization is **not complete**: Sent Items grew from 46 to
244 during the observation window, and Contacts remained 0. Whether this account
has no contacts or the sync has not reached them is **not proven**; the owner
should re-check when synchronization settles. No OST/NST/profile/registry change
was made.

## 2. Reminder stability

The my-agent scheduled task remains `Ready`, `MultipleInstances=IgnoreNew`,
`ExecutionTimeLimit=PT3M`, every 5 minutes, with the supervisor mutex and the
75-second worker timeout.

- Scheduled results observed as **0** at 00:34:51, 00:54:51, 00:59:51,
  01:04:51, 01:09:51, 01:14:52, 01:24:51 and 01:39:51 (plus the four recovery
  runs at 00:14/19/24/29).
- At **00:51:50** the worker exceeded 75 seconds (PID 29212) while the machine
  was under heavy test/build load. The supervisor terminated it; the PID was
  gone, no orphan PowerShell/conhost remained, and later runs returned 0. This
  is the designed failure path, not an unhandled leak.
- No overlapping executions, no dialog, and no orphaned reminder worker was
  observed in any check.
- The earlier labelled Telegram delivery test remains the last real send; no
  meeting was due within the reminder window during this run.

**Word coexistence:** a scratch Word document was opened (Word 16, one document),
then the real Inbox (three messages) and Calendar (one meeting) were read and a
scheduled reminder run completed with result 0. Outlook and Word both stayed
`Responding`, no `Outlook Data File` dialog appeared, and the scratch document
was then closed. No ordinary user document was open or closed.

## 3. ONE ATLAS end-to-end validation

### 3a. Outlook session gate (`outlook-gate-acceptance.mjs`, final binary)

**13/13 PASS**, on the final executable SHA-256
`3175EF64C5C14C466E72A8CADBD2A1A9C39B6F84577BF46C2C24A8D03C9A680B`:

- Inbox: 25 messages (paged, `truncated=true`, `scanned=27`).
- Calendar: 1 meeting in the forward window, `complete=true`.
- Concurrent inbox + calendar calls both succeeded; no staged `gn_outlook_`
  helper survived; the report proves the gate serialized them.
- Attachment: a real 700,310-byte DOCX was acquired and extracted through
  `outlook_read_attachment`, status `complete`, 28 chunks, SHA-256 prefix
  `d7ded91e6f4a`.
- Production database byte-identical before/after:
  `5412523FA861FF8277402FA34B0A35B32030E3F38CA8A1D1118AC38C15FE5BDD`.

Evidence: `outlook-gate.json` (counts and hashes only, no message content).

### 3b. Live DeepSeek email -> project workflow (`one-atlas-email-project-workflow.mjs`)

**34/34 PASS** on an isolated copy of the real G9 database, the real Outlook
mailbox read-only, and the configured DeepSeek Direct route (`deepseek-flash`):

- 57 historical communications preserved; none reclassified; none filed on
  another project.
- Project review: 7 analysed, 0 remaining, 0 failed; final G9 state 150
  analysed, 0 pending, 0 failed.
- 128 of 150 G9 communications carry a G9b/G11/Krones/JTV marker.
- 3 distinct pending proposals; one reviewed approval applied 3 tasks exactly
  once in the disposable copy; no duplicate titles.
- The first and retry answers were model-authored (4,531 and 4,157 characters),
  not raw tool dumps; no foreign-project correspondence appeared.
- **0 writes to production**; the production database hash was unchanged; no
  cross-project leak; no hung helper.

Evidence: the full JSON (`email-project-workflow-3.79.53-final.json`, plus the earlier
`email-project-workflow-3.79.53.json`) contains live correspondence-derived reply text and was moved
out of the repository to
`C:\Users\goe\GunnarsNotebook-Backups\one-atlas-3.79.53-rc.1-evidence\`. The committed record is
this report and the aggregate results above.

### 3c. Regression gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 |
| Full renderer | 9,868 passed / 25 skipped / 0 failed (622 files) |
| Full Rust (`--skip export_bindings --test-threads=1`) | 856 passed / 0 failed / 13 ignored |
| `commands::outlook_session` | 5/5 |
| `outlookSessionSafety` / `outlookReader` | 9/9 / 15/15 |
| Native WebView2 smoke | PASS |
| Candidate launch smoke (production copy) | 8/8 |
| Packaged worker `pdf.create` | OK, 1 page, verified PDF bytes |

## 4. Release candidate

- Version: **3.79.53-rc.1** (five owners agree; `npm run version:check` OK).
- Build source: `6fa8aec` / tree `46de24d`; build inputs clean.
- Installer: 44,464,486 bytes, SHA-256
  `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`,
  unsigned, currentUser.
- Standalone executable: 29,112,812 bytes, SHA-256
  `3175EF64C5C14C466E72A8CADBD2A1A9C39B6F84577BF46C2C24A8D03C9A680B`,
  FileVersion/ProductVersion 3.79.53-rc.1.
- Packaged worker: `file-tools.exe` 8,686,344 bytes, SHA-256
  `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE`;
  declared by `tauri.conf.json`, archived beside the installer, and executed
  successfully.
- Production-data compatibility: a candidate-booted VACUUM copy of the live
  database stayed **schema 45**, `integrity_check=ok`, **0 FK violations**,
  **81 tables**, with **0 row-count differences** against production.
- Archive: `release-archive/v3.79.53-rc.1/` (installer, executable, worker,
  `SHA256SUMS.txt`, metadata, rollback and owner runbook).
- **Installer execution: NOT RUN.** No installation, upgrade, launch of the
  installed candidate, or production write was performed.

## 5. Verified vs. still owner-tested

**Verified here:** the Outlook gate on the final binary against the real
mailbox (inbox, calendar, attachment, concurrency, no helper leftovers,
production untouched); the complete email -> project review and selective
approval workflow on real correspondence and real DeepSeek in an isolated copy;
reminder runs with no orphans/dialogs and Word coexistence; full renderer/Rust
regression; native smoke; schema/count compatibility; candidate build identity
and hashes.

**Requires owner action:** installation/upgrade of 3.79.53-rc.1 (separate
authorization); checking Contacts after the OST's first full sync completes; the
owner's own live UAT of the installed candidate; a decision on the residual
Groups-cache `LastCorruptStore` marker if a dialog ever returns; and acceptance
that one reminder worker timed out safely under CPU load.

**Not claimed:** the installed application contains these fixes. It does not
until 3.79.53-rc.1 is installed and first-launch verified.

## 6. Post-install addendum (2026-11-16)

**3.79.53-rc.1 is now installed** (per-user, no elevation, exit code 0) and the installed binary
was verified against isolated data. The gate acceptance was re-run on the installed executable
(29,112,812 bytes, SHA-256 `7664B96A…89D0`, FileVersion/ProductVersion `3.79.53-rc.1`): **13/13**
(inbox 25, calendar 1, concurrent reads serialized, attachment `complete` with SHA-256 prefix
`d7ded91e6f4a`, no staged helper survived, production DB byte-identical). The installed worker
passed its PDF/DOCX/XLSX/PPTX/image self-tests; launch smoke 8/8; Notebook + route 6/6; selective
review 42/42; live email → project workflow 34/34. Production data remained byte-identical.

The installer was executed on 2026-11-16; the owner's first launch and live UAT remain pending.
Full record:
[`acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`](../2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md).
