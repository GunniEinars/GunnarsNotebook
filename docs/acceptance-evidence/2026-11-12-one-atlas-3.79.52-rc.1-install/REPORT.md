# ONE ATLAS — 3.79.52-rc.1 installation and owner handoff

**Date:** 2026-11-12
**Installed version:** 3.79.52-rc.1 (previous production 3.79.49-rc.1)
**Installation result:** PASSED (per-user, no elevation, exit code 0)
**Scope:** controlled installation for real owner UAT. No push, tag, production project
write, production proposal approval or production mailbox ingestion. The live acceptance
read Outlook read-only into a disposable database copy only.

## 1. Release verification

- Installer archived at
  `release-archive/v3.79.52-rc.1/Gunnars Notebook_3.79.52-rc.1_x64-setup.exe`
  - 44,460,945 bytes · SHA-256
    `C8E6708B1BE9EA2F05A5B14F4B10C78CA1C29CBB16CC21DD60C2BD574360B499` · unsigned
  - FileVersion/ProductVersion `3.79.52-rc.1`; `currentUser` install mode
- Standalone executable: 29,138,799 bytes · SHA-256
  `0F944BFF24F70762638C45D1B915E568E990C37409753EBE3B40A4C40CA2439B`
- Source/build provenance: build inputs clean; compiled from
  `4882b49a78dbb27f86e1e330fe0b303bccebaf61` (tree
  `dc6f6ee8d6206969ea099adf342b86e952f10a25`); documentation HEAD at install
  `a863c750451a7f4b57c12cbebe986a54b0e77f8b` (docs/evidence only after the build).
  Schema 45.
- Five-owner version consistency: `package.json`, `package-lock.json` (root and
  `packages[""]`), `src-tauri/Cargo.toml`, `Cargo.lock` and `tauri.conf.json` all
  report `3.79.52-rc.1` (`node scripts/version-consistency.cjs` OK).
- Packaged file worker: `resources/file-tools/file-tools.exe`
  - 8,686,344 bytes · SHA-256
    `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE`
  - 941 files installed (the executable and its `_internal` runtime).

### Installed artifact

- `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`
  - 29,138,799 bytes · SHA-256
    `11935FAD0E5B9C3B63EF300F5502EF772F6682FAA42F4A5DA9AA406040B291AE`
  - FileVersion/ProductVersion `3.79.52-rc.1`
  - The installed file differs from the standalone artifact by exactly **3 bytes**
    (offsets 20,820,485–20,820,487, the documented NSIS `NSS` marker). Normalising
    those three bytes reproduces the standalone SHA-256 above; this is packaging,
    not a different build.
- HKCU uninstall entry: `Gunnars Notebook` · `3.79.52-rc.1` · currentUser.
- Packaged worker hash equals the release artifact hash.

## 2. Backup and production preservation

- Verified pre-upgrade backup:
  `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.52-rc.1-20261112-192517`
  - Created with the application closed.
  - **All checks true** (`VERIFICATION.json`): 0 copy mismatches, 0 copy errors,
    live DB equals cold copy, cold and vacuum integrity `ok`, 0 FK violations,
    ledger equal, 57 historical rows present, credentials equal, salt equal,
    managed trees match.
  - 3,543 files · 2.07 GB, including:
    - cold database `68,214,784` bytes · SHA-256
      `4FC0638F7843AEDA0875FD88F4F98F39DC71AB10ED1E6C5897FC58DE3C8C2E8E`
      (schema 45, integrity ok, 81 tables, 0 FK violations); WAL/SHM preserved;
      consistent vacuum copy SHA-256
      `C45C028ED101B82E9FD6889AF33F9718793F42451893021B3517A4012DADC1BA`.
    - Notebook files: library 328, source_assets 45, photos 1,
      task_attachments 4, telegram_downloads 0.
    - The app's own 1,872 scheduled backups, logs and the pre-upgrade installed
      application folder.
    - Both installers (3.79.49 rollback and 3.79.52 candidate).
    - 135 existing external originals; 16 missing at backup time are recorded in
      `EXTERNAL-SOURCES-MANIFEST.json`; the attached M-Húsið folder (139 files).
    - Encryption salt: 32 bytes · SHA-256
      `8374AD5E4CEE5ED9F92D510F2696E06E904688B56789F0C03CE283395C786DBA`.
  - Existing backups were preserved (16 backup folders now; none deleted).
  - Rollback installer available:
    `release-archive/v3.79.49-rc.1/Gunnars Notebook_3.79.49-rc.1_x64-setup.exe`
    (44,457,756 bytes · SHA-256
    `A5359E029C3D7922874F125CADA2096F0288BED3A86432B3606FA0C32E3004E9`).

### Production unchanged after installation

- Database remains byte-identical: `68,214,784` bytes · SHA-256
  `4FC0638F7843AEDA0875FD88F4F98F39DC71AB10ED1E6C5897FC58DE3C8C2E8E` before and
  after installation and after both acceptance runs.
- Schema 45, integrity `ok`, 0 FK violations, 81 tables.
- Counts: projects 2 · tasks 100 · notes 39 · RFIs 36 · change orders 12 · risks 15 ·
  meetings 8 · documents 159 · assets 145 · chunks 621 · conversations 15 ·
  communications 194 · proposals 17 (pre-existing; no test proposal imported).
- Communications ledger: **194 Outlook rows, including the 57 historical rows
  created 2026-11-11.** All-row digest
  `52047587F7A9235D2E1A27B0D6F80AE3A22E2AEBCC6CE74A1838FFE269DA915C` and
  historical digest
  `B8926EC163818336B388D900D91EEA1BE4DF8E68E87402B834AAD77AF4273CD3` are
  identical before and after. No ledger row was deleted, changed or reclassified.
- Managed files, logs and the app's scheduled backups: 0 differences against the
  cold backup.
- Salt unchanged; credential ciphertext digest unchanged.
- Settings remain `ai_provider=openrouter`, `cloud_provider=deepseek`,
  `deepseek_model=deepseek-flash`.

## 3. Installed minimal acceptance (disposable data only)

### Selective proposal review — 42/42

`.e2e-tauri/one-atlas-proposal-review.mjs` on the **installed** binary, against a
disposable VACUUM copy of the audited 3.79.51 acceptance database, outbound
messaging neutralised. No model or mailbox call.

- 55 pending proposals render as individual cards with source evidence,
  possible-existing-record, similar-pending-proposal and later-thread-reply hints.
- Approve / **Defer** / Reject on every row; group Approve-all / Defer-all /
  Reject-all, with confirmation for group reject.
- Two deferred and restored (reversible, no write); 21 rejected one by one
  (no write); the 34 justified proposals applied through the ONE executor.
- Read-back: 26 tasks + 8 risks, all approved rows present, 0 missing.
- No other project changed; production database byte-identical.

Evidence: `installed-selective-review-3.79.52.json`.

### Live email → project workflow — 34/34

`.e2e-tauri/one-atlas-email-project-workflow.mjs` on the **installed** binary,
against a disposable VACUUM copy of the real database (57 historical
communications preserved, conversations/telemetry cleared, outbound messaging
neutralised), the real configured **DeepSeek Direct** route and the real Outlook
mailbox, read-only. Owner's exact 08:57 / 09:03 / 09:07 turns.

- The mailbox read ran with proper project authorization; no mailbox tool was
  blocked by project scope; no unrelated-project correspondence reached the tool
  results or the answer.
- **144/144 G9-relevant messages analysed** (0 pending, 0 failed); the two
  per-request coverage lines are **143 + 1**.
- **47 project-update proposals** were created (36 tasks + 11 risks were applied
  in the disposable copy through the one approval control and read back; this is
  a mutation test, not production).
- The visible 09:03 answer is **6,493 characters, `answerAuthoredBy: model`**
  (6,567 model characters), a synthesis with `[id:…]` sources — not a raw tool
  dump. It states that nothing was written and that 47 proposals await review.
- 57 historical communications preserved; none reclassified; no other project
  register changed; production database byte-identical before and after.
- 155 provider calls, 740,051 tokens, approximately **$0.135** (ledger estimate).

Evidence: `installed-live-email-workflow-3.79.52.json`,
`installed-first-turn-answer-3.79.52.md`, `installed-live-run.log.txt`.

### Installed launch and packaging

`.e2e-tauri/installed-launch-smoke.mjs` on the installed binary against a
disposable VACUUM copy of the real database: **8/8**.

- The Dashboard morning briefing renders and shows real work (1 active project,
  21 open tasks, 8 in progress, 1 open risk) with no load-error state.
- **Both existing projects open** (`G9 - Ölgerðin` and
  `Menningarhús í Skagafirði`) with no load-error state.
- Production database byte-identical before and after.

The **packaged file worker** self-test (installed
`resources/file-tools/file-tools.exe`, synthetic files only) passed every
PDF / DOCX / XLSX / PPTX / image operation, including real Word/PowerPoint
rendering and Excel recalculation, and the bounded hung-render/hung-Excel
behaviour. Evidence: `installed-file-tools-selftest.log.txt`.

### The 144/144 vs 143 difference

The test's 144 is the **sum of two per-request coverage lines**: the 09:03 review
analysed **143** (`remaining=0`, `failed=0`) and the 09:07 retry analysed the
remaining **1** (`remaining=0`, `failed=0`). The project's final analysis state is
**144 analysed, 0 pending, 0 failed**. The model-authored 09:03 answer quoted the
first pass's **143** and the 09:07 answer explicitly says one further message was
analysed. No message was skipped; the difference is per-request reporting, not
coverage.

## 4. Owner handoff

**Development and automated project updates stop here.**

- The owner opens the normal desktop shortcut and tests the live G9 email workflow.
- **No proposal was approved, applied or imported by this handoff.** Production
  still has its pre-existing 17 proposal rows and 194 communications; the test
  databases' 34 audited or 47 newly generated proposals were not imported.
- The owner reviews the newly generated proposals in Project Intelligence and
  chooses individually or in groups. "Approve all" is available but is not a
  recommendation for an unreviewed set.
- The disposable acceptance roots are not production and are not a source to copy
  from.

## 5. Remaining limitations

- The installer is unsigned and was executed silently on the authorised machine;
  no disposable Windows environment was available for installer-isolation testing.
- DeepSeek Direct does not self-report a model id, so `modelIdentityVerified` is
  false even though the requested and reported model are both `deepseek-flash`.
- Live model output varies: this installed run produced 47 proposals from 144
  analysed messages; the pre-install 3.79.52 run produced 46. Neither set was
  imported into production.
- The 3.79.52 audit covers the audited 55-proposal set, not the 47 proposals
  generated by this installed run. The owner reviews the live set.
- The live harness performs its own bulk approval inside its disposable copy to
  prove apply and read-back; the selective per-row contract is proven separately
  by the 42/42 review harness.
- The production application was not launched against live data during this
  handoff. The owner's own live UAT is the next acceptance gate.

## Verdicts

- **INSTALLATION PASSED**
- **PRODUCTION PRESERVED**
- **READY FOR OWNER EMAIL-TO-PROJECT UAT**
