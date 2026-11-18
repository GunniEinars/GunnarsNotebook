# ONE ATLAS — 3.79.46-rc.1 integrated installation and owner UAT report

**Date:** 2026-11-11
**Scope:** verify the archived `3.79.46-rc.1` release, take a verified pre-install production
backup, install over the installed `3.79.44-rc.1`, verify production preservation, and exercise the
**installed** cloud-first Atlas and professional file tools.
**Nature:** builder acceptance on the owner's machine. Not an independent review and not a
production certification.

**Required verdicts**

| Verdict | Result |
|---|---|
| `3.79.46 INSTALLATION` | **PASSED** |
| `INSTALLED CLOUD-FIRST ATLAS` | **PASSED** (first-turn Notebook synthesis needed one bounded retry; disclosed in §5) |
| `INSTALLED FILE WORKFLOWS` | **PASSED** |
| `OWNER UAT` | **READY FOR OWNER REAL-PROJECT UAT** |

No production business row, credential, salt or managed file was modified. The installer and every
live acceptance run used either an isolated disposable root or an isolated VACUUM copy of the real
database.

---

## 1. Release verification and installation result

### Release artifacts (verified before execution)

| Item | Expected | Actual |
|---|---|---|
| Installer bytes | 44,449,592 | **44,449,592** |
| Installer SHA-256 | `D0F1A9F72236BA83A0AE645F4BF105C8180F7B3E3B50309DD87F7488ECA5B278` | **match** |
| Standalone bytes | — | 29,100,246 |
| Standalone SHA-256 | `5D52DC28EA3E50ECDB278CB38C0B5A69BA4E08BEDE335FD6AD415AC1EABC086C` | **match** |
| Packaged worker SHA-256 | `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE` | **match** |
| Source commit | `a8c9a3457fd76e4382999ce959565b3b10ecb5e2` | **match** (`PROVENANCE.json`) |
| Version owners | 3.79.46-rc.1 | **all five agree** |
| Signature | unsigned | **NotSigned** (documented) |
| Schema | 45 (no migration) | **45** |

The standalone build, the local release worker (`src-tauri/target/x86_64-pc-windows-gnu/release/resources/file-tools/file-tools.exe`) and the installed worker all hash to the release values.

### Installed baseline before the upgrade

`C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe`
— FileVersion/ProductVersion **3.79.44-rc.1**, 29,061,730 bytes, SHA-256
`5DE3750DDD6051C0DFCA73A7EF4BE71C05E73E499D55B1CFB26488BB9023597C`;
HKCU `DisplayVersion` was **3.79.44-rc.1**; its worker was
`67151CDBAAC8FCBECB9041CF4F367DCA7BE36A042ABADBF37684BC1606C101FE`.

### Installation execution

| Item | Value |
|---|---|
| Installer | `release-archive/v3.79.46-rc.1/Gunnars Notebook_3.79.46-rc.1_x64-setup.exe` |
| Invocation | `Start-Process -ArgumentList '/S' -Wait -PassThru` |
| Start (UTC) | `2026-11-11T16:16:02Z` |
| End (UTC) | `2026-11-11T16:16:23Z` |
| Duration | 21.6 s |
| Exit code | **0** |
| Elevation | none; current-user NSIS, in-place upgrade |
| Auto-launch | no |

### Installed result

| Item | Value |
|---|---|
| Executable | `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` |
| FileVersion / ProductVersion | **3.79.46-rc.1** / **3.79.46-rc.1** |
| Bytes | 29,100,246 |
| Installed SHA-256 | `1105970FF9A7B0913772EFE048F2C952655738BF9D9A9F7E848DFB370014DB1C` |
| Difference from standalone | exactly **3 bytes** at offset `20,790,149`: `UNK` → `NSS` (the documented NSIS installed-bundle marker) |
| Worker | `C:\Users\goe\AppData\Local\Gunnars Notebook\resources\file-tools\file-tools.exe` |
| Worker bytes / SHA-256 | 8,686,344 / `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE` (**matches release**) |
| Worker payload | 941 files / 97,864,697 bytes |
| Dependencies reported by the installed app | `packaged: true`, `code: ready`, Office `word: true`, `excel: true`, `powerpoint: true` |
| HKCU uninstall | `Gunnars Notebook` / `3.79.46-rc.1`, same InstallLocation and uninstall.exe |
| Start Menu shortcut | present, SHA-256 `7D34F68AFA68E7C4DCAB9DC889F728FF9C19903AAF6D39B8126D24848965DBA5` (unchanged) |
| Application startup | **PASS** — native WebDriver sessions mounted the installed UI in four independent harnesses |

No second version was installed and no global Windows security setting was changed.

---

## 2. Pre-install backup and recovery readiness

Backup root: `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.46-rc.1-20261111-161442`
(694 files, 1044361525 bytes / 1.04 GB). All earlier verified backups remain untouched.

| Check | Result |
|---|---|
| Cold DB | `cold-data/database/gunnars.db`, 68,132,864 bytes, SHA-256 `31934381409A1CCC78DB2BC3E2FEC41B6AFAA4D07474DB8D36EA23390A3A6E69`, plus `-wal` and `-shm` |
| Consistent single-file copy | `cold-data/database/gunnars-vacuum.db`, 67,362,816 bytes, SHA-256 `17B7B69CF1F329C1E5EEA73FC120DA27BFF88D4D2A3E480DC0FC4E5E1283DC3A`, integrity `ok`, 0 FK violations |
| Cold DB integrity | `PRAGMA user_version` 45, `schema_version` 297, `integrity_check` **ok**, `foreign_key_check` **0**, 82 tables (81 user + `sqlite_sequence`) |
| Managed Notebook/documents | `library` 328 files / 24,234,393 B; `source_assets` 45 / 138,037,851 B; `photos` 1 / 1,730,151 B; `task_attachments` 4 / 394,719 B; `telegram_downloads` 0 — **all re-hashed against the live root, 0 differences** |
| Encryption salt | `.encryption_salt`, 32 bytes, SHA-256 `8374AD5E4CEE5ED9F92D510F2696E06E904688B56789F0C03CE283395C786DBA`; live and backup identical |
| Conversations / settings / credentials | included in the DB; provider ciphertext retained; credential presence OpenRouter/Gemini/DeepSeek = true; no value read, printed or exported |
| External source references | 151 referenced originals: **135 copied and hash-recorded**, **16 missing at backup time** recorded by path in `EXTERNAL-SOURCES-MANIFEST.json` |
| Linked external folder | `Menningarhús í Skagafirði` attached folder copied whole: 139 files / 193,522,525 B |
| Rollback installers | 3.79.44 (`405EF7AE…B631C`), 3.79.42 (`D2A97D4F…37F5A`), 3.79.41 (`6997817C…39DA`) |
| Release metadata / shortcuts | copied and hash-recorded |

Evidence: `backup-verification.json`, `backup-SNAPSHOT.txt`,
`backup-EXTERNAL-SOURCES-MANIFEST.json`, `backup-ATTACHED-FOLDERS-MANIFEST.json`, per-tree
`SHA256SUMS-*.txt` in the backup root.

**Backup verification result: PASS.** Restoration was **not executed**; recovery remains an
unexercised procedure and must not be attempted without separate authorisation.

---

## 3. Production-data comparison (after installation and after all acceptance runs)

| Check | Before install | Final |
|---|---|---|
| Live DB SHA-256 | `31934381409A1CCC78DB2BC3E2FEC41B6AFAA4D07474DB8D36EA23390A3A6E69` | **identical** |
| `PRAGMA user_version` | 45 | **45** |
| `schema_version` | 297 | **297** |
| `integrity_check` | ok | **ok** |
| `foreign_key_check` | 0 | **0** |
| Tables | 82 | **82** |
| projects | 2 | **2** |
| tasks | 100 | **100** |
| notes | 39 | **39** |
| rfis | 36 | **36** |
| change_orders | 12 | **12** |
| project_risks | 15 | **15** |
| meeting_minutes | 8 | **8** |
| knowledge_base_documents | 159 | **159** |
| assets | 145 | **145** |
| chunks / chunk_embeddings | 621 / 621 | **621 / 621** |
| ai_conversations | 15 | **15** |
| communications | 137 | **137** |
| artifacts / revisions / publications | 0 / 0 / 0 | **0 / 0 / 0** |
| settings | 1 | **1** (same provider/model route) |

A per-table **content-hash** comparison against the verified cold snapshot found **zero changed
tables** (`production-db-comparison.json`). No telemetry row was added either, because the
production application was never launched against the live data root.

Accessibility was exercised, not merely counted: the installed app loaded the real **G9 - Ölgerðin**
project page, its real task and risk registers, and its real Notebook sources read-only; the
dashboard listed the real **Menningarhús í Skagafirði** project. Credentials were exercised by the
live DeepSeek Direct calls, which decrypted the production ciphertext under the copied production
salt. The table count is 82 total = 81 user tables + `sqlite_sequence`.

Final managed-file and salt verification: 328 + 45 + 1 + 4 files re-hashed, **0 mismatches**; salt
unchanged (`managed-file-verification.json`).

**Legitimate backup/telemetry updates vs unauthorised business changes:** no backup was run against
production and no telemetry was written; therefore there is nothing to classify. The only new
artifacts are the backup files in the private backup root and the acceptance evidence files in the
repository.

---

## 4. Live DeepSeek Direct — installed Atlas entry points

Evidence: `entrypoints-live-deepseek-installed-3.79.46.json` — **43/43 checks passed**, all on the
installed executable (`appExe` recorded), against a disposable copy of the real database with
neutralised outbound messaging. Only the configured route was used:
`ai_provider=openrouter`, `cloud_provider=deepseek`, `deepseek_model=deepseek-flash`, answered by
**DeepSeek Direct**.

| Surface | Result | Attribution |
|---|---|---|
| Dashboard / global Atlas | PASS — portfolio answer, cloud=2, no writes | `{model: deepseek-flash, provider: deepseek, route: cloud, reportedModel: deepseek-flash, modelIdentityVerified: true}` |
| Calendar / meeting context | PASS — selected synthetic meeting named, project-scoped consent, no writes | same, verified |
| Notebook, two linked folders | PASS after one bounded retry — first turn listed the two Notebooks; retry named both documents; two-folder scope proved | cloud=1 on retry, verified |
| Project Detail | PASS — deterministic read-only overview (app-authored, no model call), then a live cloud analysis, then exactly one requested task creation with owner `Anna Jónsdóttir` and operation-log read-back | cloud=1 on analysis and write; verified |
| Conversation persistence | PASS — task and both project/Notebook conversations survive a full restart | — |
| Production DB | PASS — byte-identical before/after | — |

No local model answered a turn. The only local rows were deterministic document ingestion and the
startup readiness warmup; the turn-level attribution was cloud in every case.

### Read-only real-project acceptance (installed executable)

Evidence: `real-project-readonly.json` — **15/15 checks passed**. The installed app booted against a
disposable VACUUM copy of the real production database (business rows intact; volatile tables
cleared by the configured-cloud-root helper) and performed **read-only** turns on the real
**G9 - Ölgerðin** project and its real linked Notebook folders.

| Check | Result |
|---|---|
| Real project row exists in the copy | PASS — `G9 - Ölgerðin`, active |
| Project Detail Atlas | PASS — live cloud analysis grounded in real open tasks/risks (`list_tasks`/`list_risks`), not the deterministic overview |
| Cloud attribution | PASS — `route: cloud`, `provider: deepseek`, `model: deepseek-flash`, `modelIdentityVerified: true` |
| Notebook across real linked folders | PASS after one bounded retry — first turn returned raw retrieval output; retry produced synthesised prose naming a real fundargerð (`G9 - Hönnunarfundur - nr 006 - 20261027 (ID 548511).pdf`) |
| Read-only | PASS — zero applied writes on both turns |
| Project isolation | PASS — the real project row is byte-identical and no business table row count changed |
| Production DB | PASS — SHA-256 identical before/after |

The real-project copy contained all five of the project's linked Notebooks
(Fundargerðir, M-Hús Notebook, Reglur og upplýsingar, Ölgerðin — Vettvangsmyndir,
Ölgerðin — skjöl). No production project was written to.

---

## 5. First-turn vs retry (reported separately)

| Surface / request | First turn | Outcome |
|---|---|---|
| Dashboard portfolio read | answered | PASS, no retry |
| Calendar meeting read | answered | PASS, no retry |
| Notebook, synthetic two folders | listed the two Notebooks, no grounded synthesis | **retry needed**; retry named both documents |
| Notebook, real G9 project | raw retrieval output | **retry needed**; retry synthesised and named the real fundargerð document |
| Project Detail, synthetic | deterministic overview + cloud analysis + one create | PASS, no retry |
| Project Detail, real G9 | first prompt “Hver er staðan…” took the deterministic overview route; the acceptance used an explicit analysis prompt and got a live cloud turn | configured analysis prompt, no retry |

The two Notebook retries are a model-quality/first-turn synthesis variance, not a crash or a false
success. No retry fabricated data, and every retry was a new explicit request.

---

## 6. Installed professional file tools

Evidence: `file-tools-live-deepseek-installed-3.79.46.json` — **46/46 checks passed** on the
installed executable, live DeepSeek Direct, disposable synthetic UAT project, five real source files
(PDF, PDF rev B, DOCX, XLSX, PNG).

| Workflow | Result | Verified by |
|---|---|---|
| PDF annotation | PASS — `annotated.pdf`, 2 pages, 1190×842 pt, visible annotation, source unchanged | file opens; source SHA unchanged |
| Word create | PASS — `Stöðuskýrsla nóvember.docx`, 1 table + 1 image | opened in Word: 9 paragraphs, 1 table, 1 image |
| Word edit | PASS — `Stöðuskýrsla nóvember - með næstu skrefum.docx`, original content survived | opened in Word: 12 paragraphs, table and image retained |
| Excel create + recalculation | PASS — `Kostnaðaráætlun - steypa og járn.xlsx`, `=B2*C2`, `=B3*C3`, `=SUM(D2:D3)`, Excel-calculated **440,000** | opened in Excel; values 300,000 / 140,000 / 440,000 |
| PowerPoint | PASS — `Stöðufundur.pptx`, 3 slides | opened in PowerPoint: 3 slides |
| Image annotation (red frame + text) | PASS — `Ljósmynd - merkt.png`, 800×600, 15,445 changed pixels | independent Pillow check: **720/720** red pixels on top and bottom frame lines, **520/520** on left and right, source has **0** red pixels, text present top-left |
| PDF revision comparison | PASS — one page of changed text, no file created | word-level compare |
| Immutable artifact revisions | PASS — two same-name images got distinct stored paths (`Merkt.png`, `Merkt (2).png`), two document rows, one Work Product with **two revisions**, each citing its own document; survive restart | `file-version-integrity-installed-3.79.46.json` — **17/17** |
| Work Products | PASS — 9 artifacts / 9 revisions linked to the generated files | DB read-back |
| Sources unchanged | PASS — all five source files byte-identical | SHA-256 before/after |
| Production DB | PASS — byte-identical | — |

The installed worker environment reported `packaged: true`, `code: ready`, Office Word/Excel/
PowerPoint available. The packaged worker self-test also passed every format plus the controlled
hung-Word and hung-Excel cases (`worker-selftest-installed-3.79.46.txt`).

---

## 7. One-turn compound Word + PDF + Excel and PDF source binding

A single natural-language request produced all three files **on the first turn**:

- Word: `Stöðusamantekt.docx`
- PDF: `Stöðusamantekt.pdf` (copy of that Word document)
- Excel: `Kostnaðarliðir - Upprunaleg kostnaðaráætlun.xlsx`

Verified:

- PDF `sourceDocumentIds` contains **only** the DOCX created in the same turn.
- `sourceProvenance.boundByApp = true`, `dependencyTool = create_docx`,
  `sourceDocumentId` = the created DOCX id.
- The PDF source hash equals the created DOCX bytes:
  `8ff0d303e25a940c5484d74a68969f44f3b68527d08a3e8462d6efbf06831604`.
- The Word document reached `verificationLevel: visually_verified` (Word rendering completed,
  one non-blank page).
- All three files were filed in the project Notebook and linked to Work Product revisions.

Failure-path proof: a deliberately failed DOCX with an older same-name Word document present left
the PDF **BLOCKED** (never substituted the older document), reported the Word failure, and left the
older source byte-identical (`file-reliability-installed-3.79.46.json`, Phase B).

---

## 8. Office child-worker timeout handling and unrelated sessions

Evidence: `file-reliability-installed-3.79.46.json` (**25/25**) and
`worker-selftest-installed-3.79.46.txt` (**ALL FILE WORKER SELF-TESTS PASSED**).

| Case | Result |
|---|---|
| Word render stall (2 s bound in the native run; 1 s in the worker self-test) | DOCX **survived**: 37,428 bytes, opens, `verificationLevel: structurally_verified`, `rendering.state: render_timeout` at 1,031–2,039 ms, never labelled visually verified |
| Dependent `docx.to_pdf` | failed **bounded** with `render_unavailable` at ~1.0 s; no false success |
| Excel recalculation stall | XLSX **survived**: 5,019 bytes, opens, `recalculated: false`, `recalculation.state: render_timeout` at 1,030 ms, structurally verified |
| Boundedness | the native stalled-render phase completed in 14,025 ms, not a 300 s block |
| Unrelated Office session | a controlled **Word** probe (PID 2648, its own `gn-office-probe.docx`) was running before the worker self-test; after both hung-render cases it was **still alive, responding, and titled with its own document**. It was then closed gracefully by the tester. |
| Design | rendering/recalculation runs in an isolated child created with `DispatchEx`; only that child process is killed by PID. The worker never enumerates or terminates Word/Excel/PowerPoint processes. |
| Office processes after all tests | none left behind |

No owner Office application was open at the start; the probe was created solely for the isolation
check and was closed afterwards.

---

## 9. Restart persistence

| Item | Result |
|---|---|
| Generated files after a full installed-app restart | 9 before / 9 after, **0 missing** |
| Work Products and revisions after restart | 9 / 9 persisted; two-revision artifact kept both revisions and both source citations |
| Project conversation | persisted (8 messages) |
| Notebook conversation | persisted |
| Created task | persisted, exactly one row |
| Cloud selection | persisted (`openrouter` / `deepseek` / `deepseek-flash`) |
| Production DB through every restart | unchanged |

---

## 10. Remaining limitations

1. **Notebook Atlas first-turn synthesis** required one bounded retry in both the synthetic and
   real-project runs. The retry is a new explicit request; no data was fabricated. Cited sources
   appear as document names in the answer; the durable assistant row in these runs did not retain
   `documentReferences` or `toolCalls`, so citation metadata is thinner than the prose.
2. **Provider coverage:** only the configured **DeepSeek Direct `deepseek-flash`** route was
   live-tested. OpenRouter `deepseek/deepseek-v4.1-flash-1017`, Gemini Direct and alternative
   OpenRouter models were not live-tested in this installation run.
3. **Test data:** cloud and file acceptance used an isolated copy of real data or a synthetic UAT
   project. The owner's live projects were read-only; no real project row was written. This is not a
   model-quality benchmark.
4. **Production app not launched against the live data root.** Startup is proven on the installed
   executable with isolated roots; credentials are proven to decrypt and work because the live
   provider calls used the production ciphertext + salt in the isolated copies. Telemetry from a
   normal first launch was therefore not produced.
5. **Installer/rollback:** the installer was executed and passed. Uninstall, rollback, restore and
   reinstall were **not executed**. The installer is **NotSigned**. Restoration of the verified
   backup remains an unexercised procedure.
6. **Office timeout test** used the worker's test-only stall; no genuinely hung Office engine was
   created. The isolation probe proves an unrelated Word session survives.
7. **Image verification** was an independent pixel check of the produced PNG; it is not visual
   design acceptance of arbitrary source images.
8. **External originals:** 16 referenced source files were already missing from the OneDrive
   locations at backup time; their paths are recorded. Their Notebook copies remain in the managed
   data.
9. **No Git push, tag or installer rebuild** was performed by this run.

---

## 11. Evidence files

- `installed-identity.json` — installer/installed/worker hashes, 3-byte NSIS marker, registry and shortcuts.
- `backup-verification.json`, `backup-SNAPSHOT.txt`, external/attached manifests — backup integrity.
- `production-db-comparison.json` — per-table content comparison and integrity.
- `managed-file-verification.json` — managed trees and salt re-hash.
- `entrypoints-live-deepseek-installed-3.79.46.json` — 43/43 cloud entry points.
- `real-project-readonly.json` — 15/15 real-project read-only acceptance.
- `file-tools-live-deepseek-installed-3.79.46.json` — 46/46 live file matrix.
- `file-reliability-installed-3.79.46.json` — 25/25 bounded render/recalculation and provenance.
- `file-version-integrity-installed-3.79.46.json` — 17/17 immutable revisions.
- `image-verification.json` — independent red-frame/text pixel check.
- `office-isolation.json` — Office probe survival and bounded timeout results.
- `worker-selftest-installed-3.79.46.txt` — packaged worker self-test.

**No production data was modified during this installation or acceptance.**




