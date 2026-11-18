# ONE ATLAS — 3.79.53-rc.1 installation and installed verification

**Date:** 2026-11-16
**Installed version:** 3.79.53-rc.1 (previous production 3.79.52-rc.1)
**Installation result:** PASSED (per-user, no elevation, exit code 0)
**Verification result:** PASSED on the installed binary against isolated data; owner first launch is
still pending.
**Scope:** controlled installation and verification. No product feature work, no production project
write, no production mailbox ingestion, no proposal approval in production, no push and no tag.

## 1. Release verification

- Archived installer:
  `release-archive/v3.79.53-rc.1/Gunnars Notebook_3.79.53-rc.1_x64-setup.exe`
  - 44,464,486 bytes
  - SHA-256 `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`
  - unsigned; NSIS `currentUser` (per-user, no elevation)
  - the SHA-256 matched the authorized value exactly before execution
- Standalone executable: 29,112,812 bytes, SHA-256
  `3175EF64C5C14C466E72A8CADBD2A1A9C39B6F84577BF46C2C24A8D03C9A680B`
- Build metadata: build source `6fa8aec` (tree `46de24d`); the documentation/evidence HEAD at
  archive time was `e1b2000` and the build-input diff between them is empty.
- Five-owner version consistency: `node scripts/version-consistency.cjs` reports **OK —
  3.79.53-rc.1** for `package.json`, `package-lock.json` (root and `packages[""]`),
  `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`.

## 2. Backup and production protection

Verified recovery point:
`C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.53-rc.1-20261116-015814`

- Created with the application **closed** (no `gunnars-notebook.exe` process).
- **All checks true** (`VERIFICATION.json`): every managed tree copied and re-hashed with
  0 mismatches and 0 copy errors; live database equals the cold copy; cold and vacuum integrity
  `ok`; 0 foreign-key violations; vacuum counts equal; salt copy matches.
- 3,532 files / approximately 2.03 GB. It includes:
  - cold database `gunnars.db`, 68,898,816 bytes, SHA-256
    `5412523FA861FF8277402FA34B0A35B32030E3F38CA8A1D1118AC38C15FE5BDD`, plus WAL/SHM, and a
    consistent single-file `gunnars-vacuum.db` (SHA-256
    `479B8BA6766B91E97E58D8031CF2442A07CCD805F993F76D9F584EECEA1F71F8`).
  - schema 45, `PRAGMA integrity_check` = `ok`, 0 foreign-key violations, 82 tables.
  - counts at snapshot: projects 2 · tasks 135 · notes 39 · RFIs 36 · change orders 12 ·
    risks 30 · meeting minutes 8 · documents 159 · assets 145 · chunks 621 ·
    conversations 15 · communications 238 · proposals 65 · contacts 21 · artifacts 0.
  - Notebook files: library 328, source_assets 45, photos 1, task_attachments 4,
    telegram_downloads 0; the app's own 1,872 scheduled backups; logs.
  - Work Products: the artifacts/revisions/publications tables were present and empty (0 rows);
    the notebook/library files that carry generated documents were captured in full.
  - credentials and settings: the database (encrypted credential ciphertext and settings row) and
    the 32-byte encryption salt (SHA-256
    `8374AD5E4CEE5ED9F92D510F2696E06E904688B56789F0C03CE283395C786DBA`); WebView2
    `Local Storage` and `Preferences` were also copied for completeness.
  - the pre-upgrade installed application folder (944 files), both installers (3.79.52 rollback and
    3.79.53 target), release metadata and shortcuts.
  - external originals: 151 referenced paths, 135 existing copied and verified, 16 missing recorded
    in `EXTERNAL-SOURCES-MANIFEST.json`; the attached M-Húsið folder (139 files,
    193,522,525 bytes) copied with 0 mismatches.
- Every earlier backup folder was preserved; none was deleted or overwritten.
- Rollback installer preserved:
  `release-archive/v3.79.52-rc.1/Gunnars Notebook_3.79.52-rc.1_x64-setup.exe`
  (44,460,945 bytes, SHA-256
  `C8E6708B1BE9EA2F05A5B14F4B10C78CA1C29CBB16CC21DD60C2BD574360B499`).

## 3. Installation

- Command: the archived installer with `/S`, started with `Start-Process -Wait`; **exit code 0**.
- No elevation, no automatic launch.
- Installed executable:
  `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`
  - 29,112,812 bytes
  - SHA-256 `7664B96A3807250B2040F545366193B83C9759B1117214ECCE428B8BFC8289D0`
  - FileVersion/ProductVersion `3.79.53-rc.1`
  - the installed file differs from the standalone artifact by exactly **3 bytes** at offsets
    20,802,565–20,802,567 (the documented NSIS `NSS` marker). Normalising those bytes reproduces the
    standalone SHA-256 `3175EF64…A680B`; this is packaging, not a different build.
- HKCU uninstall entry: `Gunnars Notebook` · `3.79.53-rc.1` · currentUser.
- Packaged file worker:
  `%LOCALAPPDATA%\Gunnars Notebook\resources\file-tools\file-tools.exe`
  - 8,686,344 bytes
  - SHA-256 `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE`
  - 941 files installed (the executable and its `_internal` runtime); the hash equals the release
    artifact hash.

## 4. Installed worker self-tests

Executed the installed worker (`GNN_WORKER_EXE` pointing at the installed `file-tools.exe`) through
the existing `scripts/files/_selftest.py`:

**ALL FILE WORKER SELF-TESTS PASSED**

- PDF: inspect, render, annotate (source unchanged, output opens), create, A3 landscape, merge,
  extract pages, rotate, compare.
- DOCX: create, Word render, edit with original content preserved, source unchanged, rendered text
  present; hung-render path classified as `render_timeout` and structurally verified; bounded
  `docx.to_pdf` timeout.
- XLSX: create, Excel recalculation (`440000` total), edit and recalculation, hung-Excel path
  classified and structurally verified.
- PPTX: 3-slide create with PowerPoint render verification.
- Image: edit and compare.

This closes the installer-packaging verification gap for the worker: the worker is present in the
installed payload and executes the real format paths, not only the archived copy.

## 5. Installed application verification (isolated data)

All automated runs used disposable VACUUM copies of the production database, a disposable WebView2
profile, and outbound messaging neutralised. No model or mailbox call was made by the launch and
Notebook checks; the live workflow is described separately. Production was hashed before and after
each run.

### 5.1 Installed launch smoke — 8/8

`.e2e-tauri/installed-launch-smoke.mjs` on the installed binary:

- Dashboard morning briefing rendered; no load-error state; real work present.
- Both existing projects opened and rendered: **G9 - Ölgerðin** and
  **Menningarhús í Skagafirði**.
- Production database byte-identical before/after.

Evidence: `installed-launch-smoke-3.79.53.json`, `installed-launch-smoke.log.txt`.

### 5.2 Notebook data and configured route — 6/6

A disposable copy of the production database was booted with the installed binary and queried
through the real IPC:

- 6 knowledge bases read; a real document query on one Notebook returned **22 results**.
- Settings still report `ai_provider=openrouter`, `cloud_provider=deepseek`,
  `deepseek_model=deepseek-flash` (DeepSeek Direct remains configured).
- Production database byte-identical before/after.

Evidence: `installed-notebook-route-3.79.53.json`, `installed-notebook-route.log.txt`.

### 5.3 Outlook session gate — 13/13

`.e2e-tauri/outlook-gate-acceptance.mjs` on the installed binary against a disposable synthetic
data root and the real mailbox, read-only:

- Inbox returned 25 messages (paged, truncated); calendar returned 1 meeting in the forward window.
- Concurrent inbox + calendar calls both succeeded; **no staged `gn_outlook_` helper survived**.
- A real 700,310-byte DOCX attachment was acquired through `outlook_read_attachment`; status
  `complete`, content SHA-256 prefix `d7ded91e6f4a`.
- Production database byte-identical before/after.

The installed executable therefore contains the Outlook session gate, and the three readers
(inbox, calendar, attachment) share the serialized gate.

Evidence: `installed-outlook-gate-3.79.53.json`, `installed-outlook-gate.log.txt`.

### 5.4 No auto-launch and no orphan helper

- After all installed verification runs there is exactly **one** `OUTLOOK.EXE` process: PID 32424,
  started **00:01:50**, `Responding=True`, title `Innhólf - <owner address> - Outlook`. Its start time
  predates the installation and the verification runs; no second Outlook instance was launched.
- No `gunnars-notebook.exe` process remains after the sessions were stopped.
- No PowerShell process carrying a staged `gn_outlook_` helper command line remains.
- A forced 90-second helper timeout was **not** induced natively because that would require wedging
  Outlook. The kill-on-timeout path is covered by the build's focused Rust tests (5/5) and the
  real/concurrent reads left no orphan. This is recorded as a limit, not claimed as a native forced
  timeout.

### 5.5 Selective proposal review — 42/42

`.e2e-tauri/one-atlas-proposal-review.mjs` on the installed binary, against the preserved audited
3.79.51 acceptance database (disposable copy; no model or mailbox call):

- 55 reviewed cards; per-row Approve, **Defer**, Reject and Open source; group Approve-all,
  Defer-all and Reject-all with confirmation.
- Two deferred and restored without a write; 21 rejected without a write; the 34 justified
  proposals applied through the ONE executor; read-back found **26 tasks + 8 risks**, 0 missing.
- No other project changed; production database byte-identical.

Evidence: `installed-selective-review-3.79.53.json`.

### 5.6 Live email-to-project workflow — 34/34

`.e2e-tauri/one-atlas-email-project-workflow.mjs` on the installed binary, against a disposable
VACUUM copy of the real database (57 historical communications preserved), the real Outlook mailbox
read-only and the configured **DeepSeek Direct `deepseek-flash`** route:

- The 08:57 read-only analysis produced a 9,724-character model answer and wrote nothing.
- The 09:03 request ran on DeepSeek Direct; `review_communications` was invoked; no project-scope
  block; no foreign-project correspondence; the answer was a 5,040-character synthesis, not a raw
  tool dump.
- Coverage: 7 reviewed, 0 remaining, 0 failed; final G9 state 150 analysed / 0 pending / 0 failed;
  128 of 150 G9 communications carry a G9b/G11/Krones/JTV marker.
- Three distinct pending proposals; the reviewed change set applied and read back in the copy:
  tasks +3, risks +0, applied 3, existing/expired 0, failed 0, no duplicate titles.
- All 57 historical communications still present; none reclassified; no other project changed.
- **0 writes to production**; production database byte-identical.

The full JSON contains live correspondence-derived reply text and is kept outside the repository at
`C:\Users\goe\GunnarsNotebook-Backups\one-atlas-3.79.53-rc.1-evidence\installed-email-project-workflow-3.79.53.json`
(and the run log beside it).

### 5.7 No automatic project updates, ingestion or approvals

- Proactive monitoring is **off**: `gunnars_notebook_autonomy_permissions` has
  `autonomousAgentEnabled=false`. The owner-configured watcher flags remain
  `inboxWatchEnabled=true` and `calendarWatchEnabled=true`; the watchers are polled by the
  autonomous loop, so no watcher runs while monitoring is off. These settings were not changed.
- The production database hash and **all 13 production database-directory files** are unchanged from
  the backup (the only extra file in the backup directory is `gunnars-vacuum.db`).
- Production row counts are unchanged: projects 2 · tasks 135 · notes 39 · RFIs 36 · change orders
  12 · risks 30 · meeting minutes 8 · documents 159 · assets 145 · chunks 621 · conversations 15 ·
  communications 238 · proposals 65 · contacts 21 · artifacts 0.
- No production mailbox row, proposal approval or register write occurred during installation or
  verification. The scheduled task `Atlas Meeting Reminders` remains `Ready` and was not modified.

## 6. Production integrity after installation

| Item | Result |
|---|---|
| Database | byte-identical, 68,898,816 bytes, SHA-256 `5412523F…FE5BDD` |
| Schema / integrity / FKs | 45 / `ok` / 0 violations |
| Managed Notebook files | 0 mismatches vs the backup (library, source_assets, photos, task_attachments, telegram_downloads) |
| Logs and app scheduled backups | 0 mismatches vs the backup |
| Encryption salt | identical, 32 bytes, SHA-256 `8374AD5E…86DBA` |
| Settings | `openrouter` / `deepseek` / `deepseek-flash` unchanged |
| Outlook | one existing instance, responding; no new instance, OST/NST untouched |
| Reminder task | `Atlas Meeting Reminders` `Ready`; not modified |

## 7. Remaining limitations

- The installer is **unsigned** (expected for this project) and was executed per-user on the
  owner's machine. No disposable Windows environment was available, so the installer file-placement
  path was exercised on the authorized machine after the verified backup.
- The **owner has not launched the installed application yet**. This report is installation and
  automated installed-binary verification; live owner UAT remains pending.
- Outlook's first full synchronization was still in progress and Contacts remained 0. Whether the
  account has no contacts or synchronization has not reached them is **not proven**. The Groups
  cache `LastCorruptStore` marker remains; no OST/NST/profile/registry change was made.
- A forced native helper timeout was not induced; the timeout-kill code is build-tested (5/5) and no
  orphan appeared in real/concurrent reads.
- Live model quality varies; a different mailbox window can produce a different proposal count and
  wording. The workflow result is not a benchmark.
- Selective approval was exercised on the audited 3.79.51 set with the installed binary, not on a
  newly generated live proposal set.
- Watcher flags remain owner-configured (`inboxWatchEnabled=true`, `calendarWatchEnabled=true`,
  `autonomousAgentEnabled=false`). No setting was changed by this installation.

## 8. Evidence index

- `INSTALL_SUMMARY.json` — machine-readable installation, backup and verification summary.
- `installed-launch-smoke-3.79.53.json`, `.log.txt`
- `installed-notebook-route-3.79.53.json`, `.log.txt`
- `installed-outlook-gate-3.79.53.json`, `.log.txt`
- `installed-selective-review-3.79.53.json`
- `installed-file-tools-selftest.log.txt`
- external (live-content) evidence:
  `C:\Users\goe\GunnarsNotebook-Backups\one-atlas-3.79.53-rc.1-evidence\`
  (`installed-email-project-workflow-3.79.53.json`, `installed-email-project-workflow.log.txt`,
  `installed-selective-review.log.txt`, plus the preserved candidate runs).
- backup evidence: `VERIFICATION.json`, `SNAPSHOT.txt`, `PRE-EXPORT-STATE.json`,
  `EXTERNAL-SOURCES-MANIFEST.json`, `ATTACHED-FOLDERS-MANIFEST.json` and `SHA256SUMS-*.txt` in the
  backup root.
