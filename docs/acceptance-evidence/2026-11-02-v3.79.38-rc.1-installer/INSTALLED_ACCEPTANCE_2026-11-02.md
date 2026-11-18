# ONE ATLAS v3.79.38-rc.1 — real installation and installed-application acceptance

**Date:** 2026-11-02
**Verdict:** **INSTALLATION ACCEPTANCE PASSED**

The real NSIS installer was executed. The installed application reached the Dashboard, was driven
through its real WebView2/Tauri/SQLite surface, was migrated against a disposable copy of the
production database, was uninstalled and reinstalled, and was removed again. The pre-existing
v3.79.36 installation and the production database were preserved byte-for-byte.

This is an installation and product-acceptance record, not an independent certification. No Git
commit, tag, push or release publication was made.

## 1. Release identity

| Item | Value |
|---|---|
| Repository HEAD | `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2` |
| Installer | `release-archive/v3.79.38-rc.1/Gunnars Notebook_3.79.38-rc.1_x64-setup.exe` |
| Installer bytes | 9,732,693 |
| Installer SHA-256 | `32D076A9BAE18A407BA6AD61159275D3B5634B43082AC012CB095DD537CC7CE7` (matches the recorded candidate) |
| Installer signature | NotSigned |
| Install mode | `currentUser` / NSIS |
| Standalone build SHA-256 | `D51B1B2566F4E8630AF6F1D09BCF35F65853E12990BB00ECD8720EF628D963A0` |
| Installed executable SHA-256 | `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7` |
| Installed version | `3.79.38-rc.1` |

The installed executable differs from the certified standalone build in exactly three bytes
(offsets 20,118,389–20,118,391): `UNK` becomes `NSS`, the documented Tauri NSIS bundle-type marker.
No other byte differs.

## 2. Installation boundary and safety preparation

No separate Windows user profile or VM was used. The NSIS installer supports a current-user
installation into a chosen directory, so the candidate was installed into a separate directory:

`C:\Users\goe\AppData\Local\GunnarsNotebook-3.79.38-rc.1`

This keeps every rc.1 binary away from the existing v3.79.36 installation in
`C:\Users\goe\AppData\Local\Gunnars Notebook`. NSIS still writes the current-user uninstall
registration and shortcuts, so those were snapshotted before installation and restored verbatim
afterwards. The installer was never allowed to replace or uninstall the existing installation.

At runtime, the installed application was launched with `GUNNARS_DATA_DIR` pointing at a disposable
root. That resolver moves the database, WAL/SHM, library, photos, logs, backups and the WebView2
profile (and therefore localStorage) under that root; the UI displays `ISOLATED — GUNNARS_DATA_DIR`.
No test launch used the production data root.

### Backup and rollback

| Item | Value |
|---|---|
| Backup root | `C:\Users\goe\GunnarsNotebook-backups\v37936-pre-v37938rc1-20261102-082251` |
| Roaming data copy | 1,460 files / 762.96 MB |
| WebView2 profile copy | 5,508 files / 251.79 MB |
| Installed v3.79.36 application | copied, including the executable |
| v3.79.36 installer | copied (SHA-256 `4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5`) |
| Registry | uninstall key and `HKCU\Software\gunnar\Gunnars Notebook` exported as `.reg` |
| Shortcuts | Start Menu and Desktop `.lnk` files copied |

The source and backup database files were byte-identical
(`17E03585CC26EAC68334D91F7A7583057D1163E58011ED8DD0165DDC9AA5FAF0`), both were schema 42, and
`PRAGMA integrity_check` returned `ok` (82 tables; 2 projects, 100 tasks, 36 RFIs, 15 risks,
12 change orders, 8 meeting minutes, 13 conversations, 137 communications).

A restore drill was run on a fresh disposable copy: integrity `ok`, schema 42, the same counts, and
a successful write probe. `BACKUP_MANIFEST.json` records the hashes and exact recovery steps.

## 3. Installation result

| Check | Result |
|---|---|
| Installer exit code | 0 |
| Install directory created | PASS |
| Installed files | `gunnars-notebook.exe`, `uninstall.exe`, `WebView2Loader.dll` |
| Installed version metadata | `3.79.38-rc.1` |
| Installed executable hash | matches the installer-produced hash above |
| Uninstall registration | version `3.79.38-rc.1`, new install location |
| Start Menu shortcut | created, target = installed rc.1 executable |
| Desktop shortcut | created, target = installed rc.1 executable |
| WebView2 | launched and mounted the React UI |
| Dashboard | reached |
| Existing v3.79.36 installation | executable unchanged (`49A485…410F`, 3.79.36) |
| Production database | unchanged (`17E035…FAF0`), WAL 0 bytes, SHM 32,768 bytes |
| Production WebView2 profile | byte-identical (5,508 files, 0 differences) |

The pre-existing Start Menu shortcut was already pointing at `conhost.exe` before this work. It was
backed up and restored exactly as found; it is not an rc.1 regression.

## 4. Installed-application acceptance

All suites below ran against the **installed executable** (not the development build), through the
real tauri-driver → msedgedriver → WebView2 → Tauri IPC → SQLite path, with isolated synthetic data.

| Area | Evidence | Result |
|---|---|---|
| Native smoke / IPC / SQLite | `.e2e-tauri` smoke suite | **PASS** — five register status vocabularies, cross-project isolation, document library, search contracts, communications ledger, Commitments/Routines, deliverable issuance, Pulse, onboarding, lifecycle, error recovery |
| Project briefing | briefing acceptance | **30/30 PASS** — identity, counts, meeting actions, commitments, correspondence, freshness, Icelandic briefing, zero model requests for the deterministic route, production untouched |
| Evidence-grounded project review | project-review acceptance | **32/32 PASS** — represented actions, candidates, source references, unknown/legacy disclosure, no foreign-project data, zero provider requests, no register writes |
| Meeting-to-Task | daily-use acceptance | **57/57 PASS** — correct meeting, P-11 review surface with no automatic extraction, one consent-gated extraction, evidence quotes, one approved proposal → exactly one task, one declined proposal → nothing, unapproved proposal stays pending, Bravo decoy untouched |
| Conversation integrity | daily-use + conversation-history + durable-retention + full-answer | **21/21, 13/13, 18/18 PASS** — stable message ids, portfolio/project separation, no silent trimming at 201 messages / 218,198 chars or 38,232-char answers, restart preserves ids/content, explicit Clear is durable and scoped |
| Actions and Undo | Actions/Undo acceptance | **30 assertions, 0 failed** — action log contract, update → undo restores title/status, repeated undo refused, refused write creates no row, chat-created task undo, unsupported rows offer no Undo |
| Local AI | installed app's managed llama-server | **PASS** — see §5 |

The four legacy suites previously reported with stale English-heading assertions in Icelandic turns
passed on this installed build without modification: briefing 30/30, review 32/32, daily use 57/57.

## 5. Local AI

The installed application discovered its configured runtime, started its own `llama-server`
(`b10453-3cb7ffb1a`) and loaded the pinned `Qwen3.5-4B-Q4_K_M.gguf` model.

One real synthetic request through the installed app's `ai_text_chat_blocking` IPC:

- Prompt: `Svaraðu í einni setningu á íslensku: hvað er upplýsingabeiðni (RFI) í byggingarverkefni?`
- Latency: **36,040 ms**
- Answer: 248 characters, non-empty, Icelandic
- Model path reported by the server: `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf`
- Server build: `b10453-3cb7ffb1a`
- The app log records `Version: 3.79.38-rc.1` and the isolated `Data directory`.

A separate direct request to the same production-argument runtime answered in 38,156 ms
(111 completion tokens, 3.27 tokens/s, `finish_reason: stop`). No paid cloud provider was called.

Honest observations:

- The legacy Gate B deadline prompt was answered deterministically in 1 s, so it did not exercise
  the model and is not counted as a model result.
- One earlier probe failed after three 120-second transport attempts while the previous probe's
  managed server was still shutting down. A clean app-managed startup then answered normally; this
  is recorded as a probe/server race, not a reproduced product failure. It is a reminder that the
  first request immediately after a server restart can be lost while the port is changing hands.
- One request cannot establish model answer quality; it establishes that the installed app really
  reaches the local model and returns its answer.

## 6. Schema 42 → 44 migration

Run against a disposable copy of the production database with the installed executable.

| Check | Result |
|---|---|
| First boot reaches Dashboard | PASS |
| `user_version` | 42 → **44** |
| Integrity | `ok` |
| Tables | 82 → 82 |
| Row counts | all identical |
| Business-content hashes | all identical (projects, tasks, meetings, commitments, conversations/messages, proposals, events, RFIs, risks, change orders, contacts, communications, deliverables, notes) |
| v43 proposal columns | 23 present |
| v43 task link | `tasks.created_by_proposal_id` present |
| v43 indexes | 6 present, including the unique partial proposal/occurrence and task-link indexes |
| v44 calendar occurrence | `events.outlook_occurrence_key` + unique partial index present |
| Unique constraints | duplicate event occurrence, duplicate task proposal link and duplicate proposal occurrence were all **refused** by SQLite |
| Restart | second and third boots reached Dashboard; version stayed 44; no counts or hashes changed |
| Failed migration | a disposable copy forced to fail v43 (non-benign schema conflict) stayed at `user_version = 42` on two consecutive launches and never gained the new column |

The fail-closed drill confirms a failed migration is retried rather than recorded as applied.

## 7. Uninstall and reinstall

The rc.1 installation was disposable, so both were tested.

- **Default silent uninstall:** exit 0; the rc.1 directory, uninstall registration and shortcuts were
  removed; the production database hash was unchanged.
- **Reinstall:** exit 0; the installed executable hash was identical to the first install
  (`0AAD4713…D12D7`), registration and shortcuts were correct.
- **Reinstalled boot:** reached the Dashboard on a fresh isolated data root; schema 44, integrity
  `ok`, clean quit.
- **Final state:** rc.1 was uninstalled again. The v3.79.36 registration, Start Menu shortcut and
  Desktop shortcut were restored from the pre-install snapshot. The existing v3.79.36 executable is
  present and unchanged.

## 8. Final state

| Item | State |
|---|---|
| Repository HEAD | `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2` (unchanged) |
| Both Git stashes | preserved |
| Existing v3.79.36 installation | present, registered, executable unchanged |
| rc.1 installation | removed after acceptance |
| Production database | byte-identical to the pre-install backup; schema 42 |
| Production WebView2 profile | byte-identical (0 file differences) |
| rc.1 installer | unchanged, archived, never rebuilt |

## 9. Limitations

- This was not a separate Windows user or VM. Binaries and runtime data were isolated; the shared
  HKCU uninstall registration and shortcuts were temporarily replaced and then restored verbatim.
- The installed app was always launched with `GUNNARS_DATA_DIR`; the ordinary production data-root
  launch was deliberately not performed, to avoid migrating the live database.
- The local-AI evidence is one real request plus one direct runtime request, not a quality benchmark.
- Real cloud-model interpretation, real Outlook connectivity and meeting-extraction quality were not
  separately re-certified here; the acceptance used deterministic and synthetic provider seams where
  the product is deterministic, and the configured local model for the one live request.
- The production database contains real project data. Only counts, schema facts and content hashes
  are recorded; no private project content is reproduced in this report.

## 10. Verdict

**INSTALLATION ACCEPTANCE PASSED** — the real installer was executed, the installed application was
tested through its real runtime, required data-preservation conditions were satisfied, the schema
migration was verified on a disposable copy, and uninstall/reinstall worked. The installed release
is suitable for daily internal evaluation, subject to the limitations above.
