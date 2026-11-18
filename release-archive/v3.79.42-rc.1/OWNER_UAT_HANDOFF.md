# ONE ATLAS — Owner UAT handoff (3.79.42-rc.1)

**Status: prepared, not installed, not executed, production unchanged.**

This is the reviewed owner handoff for the Unified Experience release candidate. It supplements
`OWNER_UPGRADE_RUNBOOK.md` in this archive. Where the two differ on rollback, **this document is
authoritative**, because the application's restore feature is additive and cannot remove rows
created after a backup.

- **RC:** `3.79.42-rc.1`
- **Installed production:** `3.79.41-rc.1` (unchanged)
- **Installer execution:** **NOT RUN**
- **Upgrade-in-place / first launch / uninstall / rollback:** **NOT RUN**
- **Owner authorisation required before installation:** yes

No application, database, settings, credential or installer state was changed while preparing this
handoff. The only new file is this document.

---

## 1. Verified RC package

Archive: `release-archive/v3.79.42-rc.1/`

| Artifact | Bytes | SHA-256 | Version |
|---|---:|---|---|
| **Installer** `Gunnars Notebook_3.79.42-rc.1_x64-setup.exe` | 10,005,754 | `D2A97D4F4002807A881ED13CB07F7B399385EFC255010747EEEFC16966937F5A` | FileVersion/ProductVersion `3.79.42-rc.1` |
| Standalone `gunnars-notebook-3.79.42-rc.1.exe` | 28,777,841 | `E4F17F1ED0512CCC43EFB2BFE78F5B8A4109F5DCAE076A0C4029576717470FA0` | `3.79.42-rc.1` |
| WebView2 loader `WebView2Loader.dll` | 160,320 | `8427B1FC58EC707813E5C0A51EB5D69397BB333250A7B891BE4D3B123F1E0F1C` | `1.0.3650.58` |
| Runbook `OWNER_UPGRADE_RUNBOOK.md` | 7,496 | `AD69E1BEEE768A3C15E3A460C52B157B05BFBACA3D562566179159F9BC6F8433` | — |
| Provenance `PROVENANCE.json` | 9,053 | `3602D2D5F422754A492C7A93BFC53226EAE766B4C52EAADABE35C7F7494C5F58` | — |

- **Installer mode:** NSIS, `currentUser` (per-user; no elevation).
- **Signature:** **NotSigned**. Windows may show an unknown-publisher/SmartScreen warning; verify the
  hash before running. No Authenticode trust is claimed.
- **Use the installer for the owner upgrade.** The standalone is an acceptance/diagnostic artifact;
  it requires `WebView2Loader.dll` beside it and does not test installation.
- The standalone is **not self-contained**: without the loader beside it, it fails before the window
  appears. The installer bundles the loader.

### Version consistency at the RC source

At source HEAD `4dafd5f5b3d2e3b556f6409c684c161e56ce59d9` (tree
`a618a1d4af6f84c2ca2679027328731eb11f45eb`), all five version owners declared `3.79.42-rc.1`:

- `package.json`
- `package-lock.json` (root and `packages[""]`)
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/tauri.conf.json`

The packaged artifacts embed the same version.

**Warning:** the current working tree declares `3.79.43-rc.1` because it contains the separate,
uncommitted PDF annotation increment. **Do not build the owner RC from the current dirty tree.** Use
the already-packaged artifacts in this archive.

### Source and build provenance

- Branch: `feat/atlas-b2-project-intelligence`
- RC source commit: `4dafd5f5b3d2e3b556f6409c684c161e56ce59d9`, tree
  `a618a1d4af6f84c2ca2679027328731eb11f45eb`
- Later closeout commit: `2964312af806d76ff3ca97e7736e6db043507192` (tree
  `9b7e02db306b1aed604e3855fbcd8c2e616c6aaf`) is **documentation only**; the diff from the RC source
  touches only `docs/` and `release-archive/`, no `src/`, `src-tauri/`, `package*` or `scripts/`.
- `PROVENANCE.json`: `worktreeClean: false`, **`buildInputsClean: true`**; the recorded dirty paths
  are documentation, evidence and release-archive files, not build inputs.
- Build command recorded: `npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu`.
- The standalone executable's bytes and hash are recorded in `PROVENANCE.json` and match this
  archive.

**Provenance limitation (not an artifact defect, do not rebuild):** `PROVENANCE.json` records
`"installer": null`, `"bundle": "none"`, `"packaged": false`. The NSIS installer's identity therefore
rests on the release manifest/runbook and the hash above, not on a provenance entry for the
installer. Its internal payload was not extracted or derived in this handoff. The installer hash
itself was verified against the file in the archive.

**Documentation amendment:** the archive's `RELEASE_CANDIDATE_MANIFEST.md` has uncommitted edits that
record the later 43/43 acceptance and the WebView2 loader note. Those edits do not change the
installer or executable bytes. The runbook and binaries are untracked/ignored in Git; the
manifest/provenance are the tracked records.

---

## 2. Installed baseline and compatibility

| Field | Value |
|---|---|
| Installed executable | `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` |
| Installed bytes / SHA-256 | 28,719,063 / `92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186` |
| Installed version | `3.79.41-rc.1` |
| 3.79.41 rollback installer | `release-archive/v3.79.41-rc.1/Gunnars Notebook_3.79.41-rc.1_x64-setup.exe`, 9,960,021 bytes, SHA-256 `6997817CEAB72057BAE494B4C450C324679F1F96E6A9DEC4072AD1BEEAFC39DA`, NotSigned |
| Install location | `%LOCALAPPDATA%\Gunnars Notebook` |
| Data root | `%APPDATA%\com.gunnar.notebook` |
| Encryption salt | `%APPDATA%\gunnars-notebook\.encryption_salt` |
| SQLite schema | **45** |
| Database | `%APPDATA%\com.gunnar.notebook\database\gunnars.db`, 68,132,864 bytes |
| Database SHA-256 | `E45BD10758FB35BBB4FFDE48874BDA2A8A7F5ECA841C7C7FD4A504CB224C3D71` |
| `integrity_check` | `ok` |
| `foreign_key_check` | 0 violations |

The installed executable hash equals the 3.79.41 **derived NSIS payload** hash recorded in
`release-archive/v3.79.41-rc.1/BUILD_METADATA.txt` (`92F144EC…`), which corroborates that the
installed application is 3.79.41-rc.1.

### Expected upgrade behaviour

- **No schema migration**: 45 → 45. The 3.79.42 application can read the existing database, and the
  3.79.41 application can read it again if you roll the binary back.
- The installer replaces **program files** under `%LOCALAPPDATA%\Gunnars Notebook`; the data root is
  a separate `%APPDATA%` tree. The installer does not intentionally overwrite project records.
- Settings and encrypted provider keys are in the existing database; on the same machine the salt is
  unchanged, so the configured route should continue to work without re-entering keys.
- Normal runtime writes still occur on launch (settings/app state, logs, scheduled backup, etc.).
  The authoritative guarantee is the pre-upgrade snapshot, not an assumption about the installer.
- Existing route: `ai_provider=openrouter`, `cloud_provider=deepseek`,
  `deepseek_model=deepseek-flash`. The RC preserves explicit provider/model choices; the cloud-first
  default only applies to a fresh profile with no stored model.

### WebView2 runtime

- Installed **Microsoft Edge WebView2 Runtime 157.0.4341.42** at
  `C:\Program Files (x86)\Microsoft\EdgeWebView\Application`.
- The installer uses `webviewInstallMode: downloadBootstrapper`, so it can install the Evergreen
  runtime if a machine lacks it.
- The application requires `WebView2Loader.dll`; the installer carries it, and the standalone needs
  the copy in this archive beside the `.exe`.

---

## 3. What was actually tested

| Evidence | Result | Notes |
|---|---|---|
| Cross-entry-point live acceptance on the RC binary | **43/43 application checks, 0 failures** | Dashboard, Calendar, Notebook dock with two linked folders, and Project Detail, including exactly one canonical task creation with operation-log read-back; real DeepSeek Direct; isolated synthetic database |
| Meeting-source live acceptance | **39/39** (per RC manifest; 4/4 fresh first-turn links after the fix) | Existing Notebook meeting document linked by reference; zero provider requests on the deterministic first turn; wrong-project refusal |
| Notebook multi-folder reconciliation | **35/35 application checks** | Both linked folders cited; one update, one new task, no duplicate; PASS WITH MODEL-QUALITY GAPS |
| Native one-dock UI | **60/60** | One Atlas dock, project/folder/selected-documents scope, history, resize/collapse, cancellation |
| Native smoke | PASS | `npm run test:e2e:tauri` on the built binary |
| Unit/type gates | Recorded pass | `tsc` 0; focused suites; full suite has the known historical U+000C fixture failure, not touched |

The 43/43 evidence is
`docs/acceptance-evidence/2026-11-10-one-atlas-entrypoints/live-deepseek-entrypoints-3.79.42-rc.1.json`.
It records `appExe` as a temporary path
(`C:\Users\goe\AppData\Local\Temp\gn_rc_37942\gunnars-notebook.exe`) that no longer exists, so the
acceptance binary cannot be re-hashed from the evidence file now; the archive executable hash is
recorded separately in `PROVENANCE.json`. The evidence records the production database
`hashBefore` as `E45BD107…C3D71`; the current production database hash is **exactly that value**, and
no `gunnars-notebook` process is running, so the production database is unchanged since the
acceptance guard was taken.

### What remains unverified

- **Installer execution**, file placement, upgrade-in-place, first launch, Add/Remove Programs entry,
  Start Menu/desktop shortcut behaviour and the WebView2 bootstrapper path.
- **Uninstall and rollback** on this machine.
- **The owner's real production data** in the UAT flow; the 43/43 run used a synthetic project,
  synthetic documents and a synthetic meeting in an isolated data root.
- **Code signing**: the installer and executable are unsigned.
- **The installer's internal payload provenance** (see §1).
- **Model quality** in some flows: the meeting-source first-turn link needed a repeat in earlier
  runs; the reconciliation run did not propose one conflicting recommendation and one claim was
  corrected by the app; Meeting Minutes cloud review remains single-source.
- **Warmup labelling**: the RC logs the startup local-model warmup as `request_type: 'chat'` in the AI
  performance ledger. It is a readiness warmup, not a local answer; the turn attribution is cloud
  (`deepseek-flash`). The separate 3.79.43 increment labels it `warmup`.
- **Unsolicited-chat incident**: the earlier closeout records an unsolicited-chat incident whose
  origin remains unresolved; it was not reproduced by the latest runs. Treat any unsolicited Atlas
  message or unrequested write during this UAT as a stop condition, especially while proactive
  monitoring is off.

---

## 4. Backup-first installation runbook

### 4.1 Preflight (do not skip)

1. Confirm the installer hash and size with PowerShell:
   ```powershell
   Get-FileHash -Algorithm SHA256 'release-archive\v3.79.42-rc.1\Gunnars Notebook_3.79.42-rc.1_x64-setup.exe'
   # expected D2A97D4F4002807A881ED13CB07F7B399385EFC255010747EEEFC16966937F5A
   (Get-Item 'release-archive\v3.79.42-rc.1\Gunnars Notebook_3.79.42-rc.1_x64-setup.exe').Length
   # expected 10005754
   (Get-Item 'release-archive\v3.79.42-rc.1\Gunnars Notebook_3.79.42-rc.1_x64-setup.exe').VersionInfo.FileVersion
   # expected 3.79.42-rc.1
   ```
   If any value differs, **STOP**. Do not install.
2. Confirm the installed baseline:
   - `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` reports `3.79.41-rc.1`.
   - The installed executable hash is `92F144EC…7B186` (optional but useful).
3. Close every running instance of the app. `Get-Process gunnars-notebook` must return nothing.
4. Prepare an external backup folder, for example:
   `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.42-rc.1-<YYYYMMDD-HHMMSS>\`
   Do **not** put the only copy inside `%APPDATA%`.

### 4.2 Create the pre-upgrade backup (required)

**A. Application backup (the supported path).**

1. Start the installed `3.79.41-rc.1` application.
2. Open **Settings → Data / Stillingar → Gögn**.
3. Under **Data Management / Gagnastjórnun**, choose **Back up everything / Taka afrit af öllu** and
   press **Export / Flytja út**.
4. Save as:
   `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.42-rc.1-<timestamp>\gunnars-backup-<timestamp>.json`
5. Keep the sibling `<name>-files/` folder with the JSON. The restore looks for it there.
6. Verify the success panel/report:
   - the JSON path is the external folder;
   - the row/table/file counts are shown;
   - **no** “Backup saved, but some files were not copied” message;
   - `Last backup taken / Síðasta afrit tekið` shows this path.
7. Inspect the companion `files-manifest.json`: it must exist, have `"complete": true`, a non-empty
   file list and an empty `copyErrors` list. If it is missing or incomplete, **STOP**.

**B. Cold filesystem snapshot (the exact rollback point).**

Close the application completely, then copy these to the same external folder:

```text
%APPDATA%\com.gunnar.notebook\database\gunnars.db
%APPDATA%\com.gunnar.notebook\database\gunnars.db-wal     (if present)
%APPDATA%\com.gunnar.notebook\database\gunnars.db-shm     (if present)
%APPDATA%\com.gunnar.notebook\source_assets\              (whole tree)
%APPDATA%\com.gunnar.notebook\library\                    (whole tree)
%APPDATA%\com.gunnar.notebook\photos\                     (whole tree)
%APPDATA%\com.gunnar.notebook\task_attachments\           (whole tree)
%APPDATA%\gunnars-notebook\.encryption_salt
```

At handoff time the app was not running and `gunnars.db-wal` was 0 bytes. Still capture any
`-wal`/`-shm` file present when you take the snapshot, and close the app before copying.

Suggested layout:

```text
pre-3.79.42-rc.1-<timestamp>\
  gunnars-backup-<timestamp>.json
  gunnars-backup-<timestamp>-files\
  cold-data\
    database\gunnars.db (+ -wal/-shm if present)
    source_assets\
    library\
    photos\
    task_attachments\
    salt\.encryption_salt
  SNAPSHOT.txt
```

**C. Record the snapshot facts in `SNAPSHOT.txt`.**

- Installer hash and size.
- Installed executable hash and version.
- Database bytes and SHA-256.
- Salt SHA-256 (continuity only; not a key).
- `PRAGMA user_version` (must be `45`).
- `PRAGMA integrity_check` (must be `ok`).
- `PRAGMA foreign_key_check` (must be empty).
- Counts for `projects`, `tasks`, `notes`, `rfis`, `change_orders`, `project_risks`,
  `meeting_minutes`, `knowledge_base_documents`, `assets`, `chunks`, `chunk_embeddings`,
  `communications`, `ai_conversations`, `artifacts`, `artifact_revisions`,
  `artifact_publications`.
- Managed file counts/bytes for `source_assets`, `library`, `photos`, `task_attachments`.

Current reference values at handoff time (use the fresh snapshot's values, not these, as the
rollback contract):

- Database SHA-256: `E45BD10758FB35BBB4FFDE48874BDA2A8A7F5ECA841C7C7FD4A504CB224C3D71`
- Salt SHA-256: `8374AD5E4CEE5ED9F92D510F2696E06E904688B56789F0C03CE283395C786DBA`
- Schema: `45`; integrity: `ok`; FK violations: `0`
- Counts: projects 2, tasks 100, notes 39, RFIs 36, change orders 12, risks 15, meeting minutes 8,
  documents 159, assets 145, chunks 621, chunk_embeddings 621, communications 137,
  conversations 15, artifacts 0.
- Managed files: 378 files / 164,397,114 bytes (source_assets 45, library 328, photos 1,
  task_attachments 4).

**D. What the backup covers (and what it does not).**

The database dump is derived from `sqlite_master`, so it carries every real table except the named
exclusions. It includes:

- projects, tasks, notes, events and time entries;
- all registers: RFIs, change orders, risks, submittals, transmittals, procurement, coordination,
  contacts, deliverables, meeting minutes, email intelligence and finance;
- Notebook document records, assets, extracted text, chunks, questions, ingest jobs, ref trees and
  doc notes;
- Work Products (`artifacts`, `artifact_revisions`, `artifact_publications`), including revision
  manifests and publication metadata;
- conversation history (`ai_conversations`), the communications ledger, proposals, approvals,
  Activity, agent logs, `app_state` and settings;
- the managed bytes in `photos/`, `library/`, `source_assets/` and `task_attachments/`, plus the
  `files-manifest.json` completeness record.

It deliberately does **not** carry:

- derived vectors (`document_embeddings`, `chunk_embeddings`, `question_embeddings`) — a restore is
  keyword-searchable until documents are re-processed;
- transient caches (`model_health_cache`, `available_models`) and `sqlite_sequence`;
- external original files in user-chosen folders — those remain referenced by path and are not
  copied;
- `telegram_downloads/` (transient download copies), pre-existing backup files, or the encryption
  salt.

**Credentials:** provider keys in `settings` are carried as ciphertext. The salt is separate. On the
same machine and the same install the salt is unchanged, so the configured route should continue to
work without re-entering a key. A restore on another machine cannot decrypt those keys and reports
`credentialsNeedReentry`; do not print or export the key values. `user_preferences` may contain the
Telegram bot token and loopback API key in plaintext, so **treat the whole backup folder as secret
material** — do not upload it, email it, or place it in a shared folder.

The latest automatic backup already on the machine
(`%APPDATA%\com.gunnar.notebook\backups\gunnars-auto-20261109-092558.json`) is **not** the
pre-upgrade point: it predates the last database write and its counts are stale (documents 124,
assets 110, chunks 371, conversations 14). It is a useful fallback reference only. Older backups
(2026-11-02 schema 44, 2026-10-20 schema 42) must not be used for this upgrade.

### 4.3 Verify the backup before installing

Run the read-only checker against the **cold copy** (never the live file):

```powershell
python release-archive\v3.79.40-rc.1\check-upgrade-state.py --db "C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.42-rc.1-<timestamp>\cold-data\database\gunnars.db"
```

The JSON must show `schema: 45`, `integrity: "ok"`, `foreignKeyViolations: 0`, the expected counts
and `credentialsPresent` booleans (it never prints key values). Compare the counts with
`SNAPSHOT.txt`.

Also verify the backup JSON parses and its header matches:

- `format: "2.0"`
- `schemaVersion: 45`
- a plausible `tableCount` (76 at this baseline), `rowCount` and `rowCounts`
- the companion manifest `complete: true` with 0 `copyErrors`

If any of these is wrong, **STOP** and do not install.

### 4.4 Install

Only after explicit owner authorisation and a verified backup:

1. Run `Gunnars Notebook_3.79.42-rc.1_x64-setup.exe`.
2. It is a per-user installer; do not enable extra tasks or auto-start unless intended.
3. Do not run it while `gunnars-notebook.exe` is open.
4. If Windows warns about an unknown publisher, that is expected for an unsigned artifact; verify
   the hash first. Do not proceed if the hash does not match.

### 4.5 First launch

1. Launch the app normally.
2. Confirm the version is `3.79.42-rc.1`.
3. Confirm the Dashboard renders and the ONE ATLAS header is present.
4. Confirm **Settings → AI** still shows `openrouter` / `deepseek` / `deepseek-flash`; do not
   re-enter a key unless the app asks.
5. Confirm schema 45, integrity ok, 0 FK violations and the expected counts. A cold snapshot is the
   fallback; the app's normal launch may write runtime state.
6. Open a project, a Notebook source, a meeting and a conversation history entry.
7. Then run the UAT checklist in §5.

### 4.6 Rollback

**Exact rollback = restore the cold snapshot; the app's “Import” is not an exact rollback.** The
application's restore is additive (`INSERT OR IGNORE` for records) and replaces settings/app state.
It will not delete rows created after the backup. Use it to recover missing records, not to undo a
successful upgrade.

Choose the case that applies:

**Case A — the RC fails to launch and you created no new data.**
1. Stop the app.
2. Uninstall `3.79.42-rc.1` through Windows Settings → Apps (current-user uninstall).
3. Reinstall `3.79.41-rc.1` from
   `release-archive/v3.79.41-rc.1/Gunnars Notebook_3.79.41-rc.1_x64-setup.exe` (hash
   `6997817C…39DA`).
4. Launch and verify `3.79.41-rc.1`, schema 45, integrity ok, 0 FK violations and the expected
   counts. Because schema 45 is unchanged, the existing database is readable. If anything is wrong,
   go to Case B.

**Case B — the RC wrote data and you want the exact pre-upgrade state.**
1. Stop the app and confirm no `gunnars-notebook` process remains.
2. Uninstall the RC (or keep it; the data rollback is independent of the binary because both are
   schema 45).
3. Replace the data root contents from `cold-data\`:
   - `database\gunnars.db` and any captured `-wal`/`-shm`;
   - `source_assets\`, `library\`, `photos\`, `task_attachments\`.
   Preserve or restore the snapshot's `.encryption_salt` if it changed. On the same machine it
   should be unchanged; restoring the snapshot's salt keeps the snapshot's encrypted keys
   decryptable.
4. Reinstall `3.79.41-rc.1` if you uninstalled the RC.
5. Launch and verify the counts, integrity and documents against `SNAPSHOT.txt`.

**Case C — keep post-upgrade data.**
Do not replace the database. Export a **post-upgrade** backup first. The 3.79.41 executable can
read a schema-45 database, so a binary rollback does not require a database downgrade. This is not a
promise that every post-upgrade feature's data is meaningful to the older build; it is the same
schema. Record what was created.

**Rollback is not proven on this machine.** The installer, uninstall, reinstall and cold-snapshot
replacement have not been executed in this handoff. Earlier restore drills and the 2026-11-09
backup's complete manifest prove the mechanism, not this exact upgrade/rollback. Treat the first
rollback as an unverified procedure and do not delete the snapshot until UAT has passed.

---

## 5. Owner UAT checklist

Use **G9 - Ölgerðin** for the main flow. It is the active project (`status: planning`,
`lifecycle: active`) with 34 tasks and five linked Notebooks:

- `Ölgerðin — skjöl` (53 documents)
- `Fundargerðir` (13 documents)
- `Reglur og upplýsingar` (7 documents)
- `Ölgerðin - Vettvangsmyndir` (37 documents)
- `M-Hús Notebook` (12 documents)

`Menningarhús í Skagafirði` is **frozen** (`lifecycle: frozen`); use it only for a read-only check
and, optionally, to confirm that a write is refused by design. Do not use it for the write test.

**Work Products:** the current production database has **0** artifact rows, so there is no existing
Work Product to open. The RC's Work Product capability is covered by the synthetic acceptance; do
not create one merely to satisfy this checklist.

**Proactive monitoring:** for the first UAT session, confirm Settings → AI shows proactive
monitoring **off**, so every Atlas action is user-initiated. If it is on, turn it off before the
session and record that. An unsolicited message or write while it is off is a stop condition.

| # | Action | PASS criteria | Result | Notes |
|---:|---|---|---|---|
| 1 | Launch the updated app. | Window opens; Dashboard renders; ONE ATLAS header; version `3.79.42-rc.1`; no crash. | PASS / FAIL | |
| 2 | Settings → AI. | Provider `openrouter`, cloud provider `deepseek`, model `deepseek-flash`; credentials present; no re-entry prompt. | PASS / FAIL | |
| 3 | Open Atlas from the Dashboard. Ask a read-only portfolio question. | Answer is grounded in the real projects; a consent prompt, if shown, names DeepSeek/`deepseek-flash`; no register write. | PASS / FAIL | |
| 4 | Open `G9 - Ölgerðin` → Atlas. Ask a read-only status question (e.g. overdue tasks). | Answer uses real G9 tasks; no write; no invented ids; no confirmation claim. | PASS / FAIL | |
| 5 | In the Notebook/Atlas dock, ask across two linked folders, e.g. `Hvað segja skjölin í Ölgerðin — skjöl og Fundargerðir um framvindu og ákvarðanir?` | Retrieval covers both linked Notebooks; the answer cites documents from both; project scope is G9. | PASS / FAIL | |
| 6 | Open the citations/sources. | Each cited source resolves to a real G9 Notebook document; no Menningarhús or other-project leakage; project records are distinguished from source documents. | PASS / FAIL | |
| 7 | Review Meeting Minutes and Calendar associations. Open the most recent G9 meeting, `G9 - Hönnunarfundur` (2026-10-13), and find it in Calendar. | The meeting is associated with G9 and its calendar event; no duplicate meeting is created. The existing G9 meetings have `sourceDocumentId` empty and no files, so the linked-Notebook-source display is only exercised on a meeting that has one; do not create one just for this smoke test. | PASS / FAIL | |
| 8 | Create one reversible task via Atlas: `Búðu til verkþátt 'UAT smoke — má eyða' í G9 - Ölgerðin, ábyrgð <owner>, skila <date>.` Approve only that write. | Exactly one task is created in G9; owner/date exact; the app reports a verified write; no duplicate, no wrong project, no invented values. | PASS / FAIL | |
| 9 | Open the Tasks page for G9. | The task appears exactly once with the right project, owner and date; no other row changed. | PASS / FAIL | |
| 10 | Close and reopen the app. | The task and the conversation are still present; the cloud route is unchanged; no duplicate task. | PASS / FAIL | |
| 11 | Notebook reconciliation in **review-only** mode: ask Atlas to review/reconcile the G9 linked documents against the task register, explicitly `aðeins tillaga / review only — ekki framkvæma`. | It produces a reviewed proposal and writes nothing; the review card names the project and evidence; dismiss/decline it. Do **not** approve bulk changes in this first session. | PASS / FAIL | |
| 12 | Data-intact check against `SNAPSHOT.txt`. | Schema 45, integrity ok, 0 FK violations; project/register/document/Work Product counts match the snapshot; the only new business record is the one UAT task (the UAT conversation/turn rows may also be new); documents, meetings, conversations and credentials still work. | PASS / FAIL | |
| 13 | Cleanup: delete the UAT test task. | The task is gone exactly once; no other record changed; the backup folder is retained. | PASS / FAIL | |

**Do not** approve a document-derived bulk write against live project data during this first UAT
session. Step 11 is review-only by design. A real bulk apply is a separate, reviewed exercise.

### Stop conditions

Stop immediately and roll back if any of these occurs:

- Installer size/hash/version mismatch, or the installer requests elevation/behaves unexpectedly.
- The app fails to launch, crashes, or reports a version other than `3.79.42-rc.1`.
- `PRAGMA user_version` is not 45, `integrity_check` is not `ok`, or `foreign_key_check` returns any
  row.
- Any project/document/meeting/conversation is missing, or a credential no longer decrypts.
- Atlas performs or claims a write without the specific approval, creates a duplicate, writes to the
  wrong project, or leaks another project's data.
- Atlas posts an unsolicited message or performs an unrequested write while proactive monitoring is
  off.
- The reconciliation step writes or updates anything before approval.
- The app is unresponsive or repeatedly falls back when the configured cloud route should answer.

On stop: do not “fix forward.” Close the app, do not create new records, and use Case A or Case B in
§4.6. Keep the snapshot and the installer archive.

---

## 6. Separate PDF annotation increment (3.79.43-rc.1)

**Not part of the Unified Experience RC. Do not merge it into 3.79.42-rc.1.**

| Field | Status |
|---|---|
| Version | `3.79.43-rc.1` (five owners, working tree) |
| Source HEAD | `2964312af806d76ff3ca97e7736e6db043507192`, tree `9b7e02db306b1aed604e3855fbcd8c2e616c6aaf` |
| Worktree / build inputs | **dirty / not clean** — uncommitted increment |
| Committed | **No** |
| Installed | **No** |
| Independently reviewed | **No** |
| RC archive | `release-archive/v3.79.43-rc.1/` |
| Installer | `Gunnars Notebook_3.79.43-rc.1_x64-setup.exe`, 10,028,256 bytes, SHA-256 `FE7940A015893D347540B60B88C958B101B119E58D78FBB5DD85600B886BEBF5` |
| Standalone | `gunnars-notebook-3.79.43-rc.1.exe`, 28,902,566 bytes, SHA-256 `8D0A4BC859D925207E53859440223ADAFCA0BBD8A566FDEAC641E566BE7D61C2` |
| WebView2 loader | same `WebView2Loader.dll` (160,320 bytes, SHA-256 `8427B1FC…1E0F1C`) |

The `3.79.43` archive's `INCREMENT_MANIFEST.md` and `PROVENANCE.json` record the dirty build,
`buildInputsClean: false`, and `installer: null`. The installer hash is asserted by the increment
manifest and verified against the file; it is not a reviewed release.

### Current Git status of the PDF increment

- Branch: `feat/atlas-b2-project-intelligence`.
- HEAD: `2964312af806d76ff3ca97e7736e6db043507192` (unchanged; the RC closeout commit).
- Worktree: **dirty**. The version bump to `3.79.43-rc.1` modifies `package.json`,
  `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and
  `src-tauri/tauri.conf.json`.
- Modified tracked build inputs: `src-tauri/src/commands/knowledge.rs`,
  `src-tauri/src/main.rs`, the renderer `agentController`/`atlasRuntime`/`toolExecutor`/
  `toolSchemas`/`writePredicate`/`models`/`ollamaService` files and the two test updates listed
  below.
- Untracked build inputs: `scripts/pdf/`, the three new `atlasRuntime` files and the eight new PDF
  test files listed below.
- Untracked documentation/evidence: `docs/ONE_ATLAS_PDF_ANNOTATION_WORKFLOW.md`,
  `docs/acceptance-evidence/2026-11-10-one-atlas-pdf-annotation/`, the live PDF harness, and the
  `release-archive/v3.79.43-rc.1/` manifest/provenance.
- **Unrelated pre-existing dirty/untracked files** (documentation, evidence JSON and older
  release-archive files) are also present in `git status`; they are not part of this increment and
  must not be conflated with it. The exact build-input list is
  `release-archive/v3.79.43-rc.1/PROVENANCE.json` → `source.buildInputDirtyPaths`.
- The archive's `.exe`/`.dll` are gitignored; its `INCREMENT_MANIFEST.md` and `PROVENANCE.json` are
  untracked. They are preserved on disk but not committed.

### PDF source/tests/evidence preserved

The working tree contains the uncommitted increment, including:

- Rust: `src-tauri/src/commands/knowledge.rs` (`pdf_annotate_source`), `src-tauri/src/main.rs`
  registration.
- Worker: `scripts/pdf/annotate_source.py` (embedded with `include_str!`), `scripts/pdf/check_worker.ps1`.
- Renderer authority/tooling: `src/renderer/lib/atlasRuntime/fileRequest.ts`,
  `pdfAnnotationRequest.ts`, `verifiedFileFacts.ts`, plus the `agentController`, `chatAuthority`,
  `claimCheck`, `claimEvidence`, `continuityTurn`, `intent`, `mutationAuthority`, `toolScope`,
  `turnPolicy`, `writeEnvelope`, `models`, `ollamaService`, `toolExecutor`, `toolSchemas` and
  `writePredicate` edits.
- Tests: `annotatePdf`, `annotatePdfClaim`, `fileRequest`, `localWarmupAttribution`,
  `pdfAnnotationController`, `pdfAnnotationRequest`, `pdfAnnotationWorker`, `verifiedFileFacts`,
  plus the `claimCheck`/`crudAcceptanceMatrix` updates.
- Docs/evidence: `docs/ONE_ATLAS_PDF_ANNOTATION_WORKFLOW.md`,
  `docs/acceptance-evidence/2026-11-10-one-atlas-pdf-annotation/`, and
  `.e2e-tauri/one-atlas-pdf-annotation-live.mjs`.

### Packaging dependency

- Runtime: **Python 3 + PyMuPDF + Pillow**.
- The worker script is embedded in the binary; the interpreter and packages are **not** bundled by
  the installer.
- Preflight: `powershell -ExecutionPolicy Bypass -File scripts\pdf\check_worker.ps1`.
- Overrides: `GUNNARS_PDF_PYTHON` (preferred) or `GUNNARS_PYTHON`; otherwise it probes the Windows
  Store Python, `python` and `python3`.
- This machine currently passes the preflight: Python 3.12.10, PyMuPDF 1.27.2.3, Pillow 12.2.0.
  That is a machine fact, not a packaging solution.
- The increment manifest's planned packaging follow-up is a frozen `annotate_source.exe` resolved
  first by the Rust boundary, not a second implementation. It is not built.

### PDF acceptance status

- Live PDF annotation on the 3.79.43 build: **29/29**, real DeepSeek Direct, real PDF, source file
  byte-identical, Work Product series with both source ids and a draft revision, restart persistence.
- Cross-entry-point on the 3.79.43 build: **43/43**.
- The 3.79.43 build output executable hash matches the archived standalone `8D0A4BC8…D61C2`.
- Not reviewed, not installed, and not covered by the 3.79.42 owner UAT. After owner UAT, it can go
  through a separate reviewed release process.

---

## 7. Production-unchanged statement

At handoff time:

- The installed application is still `3.79.41-rc.1` at
  `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`.
- No installer was executed. No app was launched for this handoff. No migration was run.
- Production database SHA-256 is `E45BD10758FB35BBB4FFDE48874BDA2A8A7F5ECA841C7C7FD4A504CB224C3D71`,
  exactly the hash recorded as `hashBefore` by the 43/43 acceptance run. Schema 45, integrity ok,
  0 FK violations.
- No production project, task, document, setting or credential was modified.
- No backup file was created by this handoff; the existing 2026-11-09 automatic backup is unchanged.
- The only new file is this handoff document.

**The next step requires explicit owner authorisation: run the backup checklist, then install.**
Do not install, migrate, or modify the production application on the basis of this document alone.

---

## 8. Open items to record after UAT

1. Record the actual installer execution result (PASS/FAIL), first-launch version, and whether
   Add/Remove Programs and shortcuts are correct.
2. Record whether the uninstall/reinstall rollback path works; if not, update this document.
3. Record whether the cold-snapshot restore is exercised; do not mark it proven until it is.
4. Record any model-quality findings separately from application failures.
5. Record the 3.79.42 installer's provenance in the next release record (`PROVENANCE.json` currently
   records `installer: null`).
6. Keep the PDF increment uncommitted and separate until it has its own review and release decision.
