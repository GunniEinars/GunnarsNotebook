# ONE ATLAS â€” 3.79.44-rc.1 integrated installation and owner UAT handoff

**Date:** 2026-11-11
**Scope:** install the verified `3.79.44-rc.1` integrated release over the installed
`3.79.42-rc.1`, verify the fresh pre-upgrade backup, and exercise cloud-first Atlas and the
professional file toolset on the **installed** executable.
**Nature:** builder acceptance on the owner's machine. Not an independent review and not a
production certification.

**Required verdicts**

| Verdict | Result |
|---|---|
| `INTEGRATED WINDOWS INSTALLATION` | **PASSED** |
| `INSTALLED CLOUD-FIRST ATLAS` | **PASSED** |
| `INSTALLED PROFESSIONAL FILE TOOLS` | **PARTIAL** |
| `OWNER UAT` | **READY â€” with documented PARTIAL file-tool gaps** |

The installer is verified and installed, production data is preserved, the installed app uses
DeepSeek Direct through the consent gate, and most file workflows work on real files. The file
toolset is **not** fully accepted: the cross-format PDF copy was refused by the app's authority,
and a requested image frame was not applied (the model claimed it; the produced file was unchanged
and overwrote the earlier same-name output). Those are capability/truthfulness defects, not a
data-integrity or installation failure.

---

## 1. Exact installer execution result

| Item | Value |
|---|---|
| Installer | `release-archive/v3.79.44-rc.1/Gunnars Notebook_3.79.44-rc.1_x64-setup.exe` |
| Bytes | `44,401,883` |
| SHA-256 | `405EF7AE705DE35C1774F856B9F774BEF33F228038C2EE39933C4810385B631C` |
| Signature | `NotSigned` (as documented) |
| Invocation | `Start-Process -FilePath <installer> -ArgumentList '/S' -Wait -PassThru` |
| Start (UTC) | `2026-11-11T07:34:27.613Z` |
| End (UTC) | `2026-11-11T07:34:57.884Z` |
| Duration | `30.3 s` |
| Exit code | **0** |
| Elevation | none; current-user NSIS (`installMode: currentUser`), existing install upgraded in place |

Source provenance: `94c9155a0d532b2f9cb1e838733c78f731cee431` (tree
`72f294b44b7ecdcb1c32ca0bbf83b9920c0fc9ce`), matching `PROVENANCE.json`. The generated
`installer.nsi` contains `resources\file-tools\file-tools.exe` and the 941-file worker payload.

## 2. Installed version and executable hash

| Item | Value |
|---|---|
| Path | `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` |
| FileVersion / ProductVersion | `3.79.44-rc.1` / `3.79.44-rc.1` |
| Bytes | `29,061,730` |
| SHA-256 | `5DE3750DDD6051C0DFCA73A7EF4BE71C05E73E499D55B1CFB26488BB9023597C` |
| Standalone build | `03AE321453B7305528A1737C69EDFF4E7B4ADF6021370653FDC7B643BC615AC6` |
| Difference | exactly 3 bytes at offset `20,744,133`: `UNK` (standalone) â†’ `NSS` (installed bundle marker) |
| `uninstall.exe` | present, 197,680 bytes |
| `WebView2Loader.dll` | present, 160,320 bytes |
| HKCU uninstall entry | `Gunnars Notebook` / `3.79.44-rc.1` |
| Start Menu / Desktop shortcuts | byte-identical to the pre-install backups (`7D34F68Aâ€¦DBA5`, `8B1FBDA1â€¦7AC1`) |

## 3. Fresh backup and recovery readiness

Backup root: `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.44-rc.1-20261111-072944`
(total 1,091 files, 1,192,268,130 bytes / 1.11 GB).

The earlier backup `pre-3.79.42-rc.1-20261110-191246` is preserved unchanged.

Created with the installed app's own backup path (`Settings â†’ GÃ¶gn â†’ Taka afrit nÃºna` â†’
`backup_run_now` â†’ `scheduled_backup::run_now`) plus a cold copy of the data root.

| Check | Result |
|---|---|
| Portable export | `gunnars-backup-20261111-073127.json`, 23,298,443 bytes, SHA-256 `6FF59DB9â€¦16AA8`, format 2.0, schema 45, 76 tables, 10,157 rows |
| Companion files | 378 files / 164,397,114 bytes; manifest complete, 0 copy errors; **378/378** verified against the companion and cold-data, 0 size/hash mismatches |
| Cold DB (post-export) | 68,132,864 bytes, SHA-256 `99154D31â€¦8E77A`, schema 45, integrity `ok`, 0 FK violations, 81 tables |
| Cold DB (pre-export) | 68,132,864 bytes, SHA-256 `BC9911EAâ€¦93F9B`, schema 45, integrity `ok`, 0 FK violations |
| Managed assets | source_assets 45 (138,037,851 B), library 328 (24,234,393 B), photos 1 (1,730,151 B), task_attachments 4 (394,719 B) â€” all 378 files re-hashed against the live root, 0 differences |
| Encryption salt | `cold-data/salt/.encryption_salt`, 32 bytes, SHA-256 `8374AD5Eâ€¦86DBA`; live and backup identical |
| Credentials | encrypted ciphertext retained in the DB; provider presence OpenRouter/Gemini/DeepSeek = true; no value read, printed or exported |
| External sources | 139 files / 416,202,935 bytes copied and hash-verified; 17 referenced originals missing at copy time (recorded by path); all 139 copied originals matched the prior verified snapshot |
| Attached folder | `external-folders/M-HÃºsiÃ°`, 139 files / 193,522,525 bytes |
| Rollback installer | `installers/Gunnars Notebook_3.79.42-rc.1_x64-setup.exe`, 10,005,754 bytes, SHA-256 `D2A97D4Fâ€¦37F5A` |
| Deeper rollback | 3.79.41 installer, 9,960,021 bytes, SHA-256 `6997817Câ€¦39DA` |
| Integrity evidence | `VERIFICATION.json`, `SNAPSHOT.txt`, `PRODUCTION-DELTA.json`, per-tree `SHA256SUMS-*.txt` |

The only database delta caused by creating the backup was `ai_model_performance` **4414 â†’ 4416**
(runtime telemetry) and the app's own `app_state` backup timestamp/path. Every project, task, note,
RFI, change order, risk, meeting, document, asset, chunk, conversation, Work Product and register
row was logically identical.

**Restoration has not been executed.** The snapshot is integrity-verified; rollback remains an
unverified procedure and must not be exercised without the owner's decision.

## 4. Database integrity and record-count comparison

Final production state after installation and all testing:

| Check | Before install | Final |
|---|---|---|
| `PRAGMA user_version` | 45 | 45 |
| `PRAGMA schema_version` | 297 | 297 |
| `integrity_check` | ok | ok |
| `foreign_key_check` | 0 | 0 |
| Tables | 81 | 81 |
| projects | 2 | 2 |
| tasks | 100 | 100 |
| notes | 39 | 39 |
| rfis | 36 | 36 |
| change_orders | 12 | 12 |
| project_risks | 15 | 15 |
| meeting_minutes | 8 | 8 |
| knowledge_base_documents | 159 | 159 |
| assets | 145 | 145 |
| chunks / chunk_embeddings | 621 / 621 | 621 / 621 |
| ai_conversations | 15 | 15 |
| artifacts / revisions / publications | 0 / 0 / 0 | 0 / 0 / 0 |
| app_state | 11 | 11 |

A per-table logical row-content comparison against the verified post-export snapshot found
**only** `ai_model_performance` changed (`+2` startup provider health rows). `businessTablesChanged`
was empty. Settings (`openrouter` / `deepseek` / `deepseek-flash`) and credential presence are
unchanged. Evidence: `production-db-comparison.json`.

## 5. Installed worker and dependencies

The app reports `file_tools_environment` = `{ ok: true, packaged: true, code: "ready", office:
{ word: true, excel: true, powerpoint: true } }` from the **installed** application, not the IDE.

| Item | Value |
|---|---|
| Installed worker | `C:\Users\goe\AppData\Local\Gunnars Notebook\resources\file-tools\file-tools.exe` |
| Worker bytes / SHA-256 | `8,668,058` / `67151CDBAAC8FCBECB9041CF4F367DCA7BE36A042ABADBF37684BC1606C101FE` (matches the release manifest) |
| Installed payload | 941 files / 97,846,411 bytes |
| Dependencies present | `python3.dll`, `fitz`, `docx`, `openpyxl`, `pptx`, `PIL`, `win32com` |
| Worker after restart | still `ready`; a real `pdf.inspect` call returned `opened: true`, `pageCount: 2` |

## 6. DeepSeek Direct cloud acceptance (installed binary)

The harness ran the **installed** `gunnars-notebook.exe` against a disposable data root, a
configured copy of the encrypted credentials and salt, and synthetic project data. Production was
never used for the turns.

- Route: `ai_provider=openrouter`, `cloud_provider=deepseek`, `deepseek_model=deepseek-flash`,
  OpenRouter-style selection with **DeepSeek Direct** answering; every attributed turn reported
  `{"model":"deepseek-flash","provider":"deepseek","route":"cloud","reportedModel":"deepseek-flash","modelIdentityVerified":true}`.
- **Clean installed run: 43/43 checks passed** (`entrypoints-installed-3.79.44.json`).
  - Dashboard: portfolio conversation `default-main-chat`, cloud=2, no local model answered, no writes.
  - Calendar: project-scoped conversation, consent bound to the project, cloud=2, no writes.
  - Notebook: project source scope across **two linked folders**, both documents named in the answer, Notebook conversation identity, no writes.
  - Project Detail: deterministic read-only overview (app-authored, no model call), a live cloud analysis turn, and exactly one requested task creation with owner `Anna JÃ³nsdÃ³ttir` and operation-log read-back.
  - Restart: task, project conversation and Notebook conversation persist.
- A first run recorded **41/43** because a startup `qwen3.5:4b` **readiness warmup** row landed
  during the calendar and project-analysis turns. The turns' own attribution was cloud
  (`modelIdentityVerified: true`, cloud requests â‰¥ 1); no local model answered. The clean re-run
  had no warmup row during those turns and passed 43/43. Both reports are preserved.
- No unexpected local-LLM fallback was observed. `local / ingest_worker` rows are deterministic
  document ingestion; the `llamacpp / qwen3.5:4b` rows are startup warmups, not answers.
- Production DB was byte-identical before and after the harness run.

## 7. PDF installed workflow â€” PASS

Request (natural language): annotate `Teikning 001.pdf` on page 1 with
`ATH: StaÃ°festa burÃ°arvegg` at x=80, y=200, without changing the original.

- Tool used: `annotate_pdf`; output `annotated.pdf` filed in the project Notebook and linked to a Work Product.
- Output opens: 2 pages, page size 1190 Ã— 842 pt, same as the source.
- Geometry: the text is found at bbox `[83.0, 200.9, 107.0, 217.4]`, next to the requested point.
- Source preservation: the original PDF SHA-256 is unchanged; page 2 original text is unchanged.
- Source: `source_sha256` facts and the harness `source pdf unchanged` check.

## 8. Word installed workflow â€” PASS

- Create: `BÃºÃ°u til editbert Word-skjal â€¦ StÃ¶Ã°uskÃ½rsla nÃ³vember` produced
  `StÃ¶Ã°uskÃ½rsla nÃ³vember.docx` (40,525 bytes).
  Opened in **Word**: 1 page, 17 paragraphs, 1 table, 1 inline image.
- Edit: adding `NÃ¦stu skref` produced `StÃ¶Ã°uskÃ½rsla nÃ³vember - meÃ° nÃ¦stu skrefum.docx` (40,642 bytes).
  Opened in **Word**: 1 page, 20 paragraphs, 1 table, 1 image, and the new `NÃ¦stu skref` section is present; the original content survives.
- Both filed in the project Notebook and linked to Work Product revisions; source DOCX unchanged.

## 9. Excel installed workflow â€” PASS

- Create: `KostnaÃ°arÃ¡Ã¦tlun - steypa og jÃ¡rn.xlsx` (9,001 bytes).
- Formulas: `D2 = =B2*C2`, `D3 = =B3*C3`, `D4 = =SUM(D2:D3)`.
- Opened and recalculated in **Excel**: `CalculateFull()` yields 300,000 / 140,000 / **440,000**.
- The app's own result reports `reiknaÃ° af Microsoft Excel`; the independent Office COM check agrees.
- Filed and linked to a Work Product; source XLSX unchanged.

## 10. PowerPoint installed workflow â€” PASS

- Create: `StÃ¶Ã°ufundur.pptx` (30,962 bytes), 3 slides.
- Opened in **PowerPoint**: 3 slides, 3 shapes each; slide 1 `StÃ¶Ã°ufundur` / `StaÃ°a verkefnis`,
  slide 2 `StaÃ°a` with `Steypa Ã­ vinnslu` and `JÃ¡rn eftir`, slide 3 `NÃ¦stu skref` with
  `KlÃ¡ra jÃ¡rn fyrir 20. nÃ³vember`.
- The worker reported `frÃ¡gangur staÃ°festur skoÃ°aÃ°ur`; filed and linked to a Work Product.

## 11. Image and drawing installed workflow â€” PARTIAL / FAIL

### PDF revision comparison â€” PASS

`Teikning 001.pdf` vs `Teikning 001 - rev B.pdf`: both 2 pages; text changed on page 1
(`rev`, `b`, `breyting`), no pages added or removed; no file created; both source PDFs unchanged.

### Image annotation â€” PARTIAL / FAIL

Two natural-language attempts were made against the same synthetic image:

1. **First request** (red frame + `ATH` text): a file `LjÃ³smynd - merkt.png` was created. Its only
   difference from the source was a **text label** at bbox `[48, 55, 118, 81]` (709 pixels); the
   requested red frame at 40 px inset was **not present**.
2. **Explicit second request** (red frame, no text): a second document row was created with the
   same name and the same `libraryPath`. The resulting file is **byte-identical to the source**
   (0 differing pixels, no red pixels). The model's prose claimed "meÃ° rauÃ°um ramma 40 pixlum innan
   viÃ° jaÃ°ar, engum texta", but the app's own verified result only claimed file creation and
   dimensions â€” it did not verify the frame. The second write also **overwrote the earlier
   same-name output**, while a second document row still points to that path.

This is a real capability/truthfulness defect: the requested visual edit was not delivered, the
model's claim exceeded the app's verification, and repeated same-name output aliases/overwrites
the earlier file. It is confined to the isolated synthetic UAT project; no production document was
touched. It is the principal reason the file-toolset verdict is **PARTIAL**.

## 12. Cross-format Work Products â€” PARTIAL

- **Single compound natural-language request** (Word report + PDF copy + Excel summary from the
  same sources): **no files were produced on the first turn**. The app truthfully reported
  "Ekkert skjal var stofnaÃ° eÃ°a breytt. Nothing was changed." â€” it did not pretend success.
- **Separate explicit retry** on the same sources:
  - Excel `KostnaÃ°ur â€“ samantekt.xlsx` created; opened in Excel, `D2/D3/D4` formulas recalc to
    **440,000**. Work Product created.
  - Word `StÃ¶Ã°uskÃ½rsla â€“ samantekt.docx` created; opened in Word, 1 page, 117 words, introduction
    and two bullet points from the source documents. Work Product created.
  - **PDF copy was refused**: the app answered "I did not run `export_docx_pdf` â€” that change is
    not covered by the request's authority â€¦ Nothing was changed." No PDF was created. This is a
    genuine authority/edge-case gap for a PDF copy of a previously created Word file, and it means
    the requested Word + PDF + Excel set is incomplete.
- Work Products: the successful file outputs are filed and linked (9 artifacts / 10 revisions in
  the synthetic project); the PDF copy has no artifact.
- **First-turn reliability:** the compound request failed; the separate requests succeeded for
  Word and Excel but not the PDF copy.

## 13. Restart persistence â€” PASS (9/9)

After a full process restart of the installed app against the same disposable UAT root:

- worker still `packaged: true`, `ready`, Office available;
- a real `pdf.inspect` file operation still works (`opened: true`, 2 pages);
- generated UAT files still exist on disk;
- 9 Work Products and 10 revisions persist;
- Atlas conversations persist;
- cloud selection persists (`openrouter` / `deepseek` / `deepseek-flash`);
- the synthetic UAT project persists;
- the production database hash is unchanged (`31934381â€¦6E69` before and after).

## 14. First-turn model/tool reliability

| Workflow | First natural-language request | Result |
|---|---|---|
| PDF annotation | yes | PASS |
| Word create | yes | PASS |
| Word edit | yes | PASS |
| Excel create | yes | PASS |
| PowerPoint create | yes | PASS |
| PDF revision comparison | yes | PASS |
| Image text label | yes | PASS (text only; requested frame missing) |
| Image red frame | no (first attempt text-only; second attempt unchanged) | FAIL |
| Compound cross-format (Word+PDF+Excel) | no | FAIL |
| Separate cross-format retries | Excel, Word yes; PDF copy refused | PARTIAL |

No text-only promise was counted as a generated file: every PASS above is backed by a real file,
a real Office open/recalculation, source-hash preservation and/or a Work Product revision.

## 15. Remaining genuine limitations

1. **PDF copy authority** â€” `export_docx_pdf` was refused for a PDF copy of a Word file created in
   the previous turn (`"not covered by the request's authority"`). The same operation succeeded in
   the primary run's retry when the source Word file was created earlier in that conversation; the
   edge case is not consistent. The app refused safely (nothing changed), but the cross-format
   workflow is incomplete.
2. **Image visual edit** â€” the requested 40 px red frame was not applied; the second attempt
   produced a file identical to the source and overwrote the earlier same-name output. The app's
   verified result did not claim the frame, but the model's prose did. Repeated same-name outputs
   need unique naming or a collision refusal.
3. **Compound file requests** â€” one request for several different file families produced no files
   on the first turn; explicit separate requests were needed.
4. **Startup local warmup attribution** â€” the clean installed entrypoint run passed 43/43; a first
   run recorded a startup `qwen3.5:4b` warmup row during two turns and its over-strict check
   failed 2/43. No local model answered; this is a harness timing/attribution artifact, preserved
   in the evidence.
5. **Provider coverage** â€” only the configured **DeepSeek Direct `deepseek-flash`** route was
   exercised live. OpenRouter `deepseek/deepseek-v4.1-flash-1017`, Gemini Direct and alternative
   OpenRouter models were not live-tested in this installation run.
6. **Installer/rollback execution** â€” the installer was executed and passed. Rollback, restore from
   the snapshot, uninstall and reinstall were **not** executed; they remain unverified. The
   installer is **NotSigned**.
7. **Test data** â€” the cloud and file tool acceptance used synthetic project data in a disposable
   root with a copied encrypted credential/salt; no production project was written to. This is not
   a model-quality benchmark.
8. **PowerPoint â€œlayoutâ€** â€” verified by opening in PowerPoint and reading slide/shape text and
   shape counts, plus the worker's layout check; a rendered pixel-level slide comparison was not
   produced.

## 16. Production preservation status

- Installed application upgraded to **3.79.44-rc.1**; production schema remains **45**, no migration.
- Final production DB: `C:\Users\goe\AppData\Roaming\com.gunnar.notebook\database\gunnars.db`,
  68,132,864 bytes, SHA-256 `31934381409A1CCC78DB2BC3E2FEC41B6AFAA4D07474DB8D36EA23390A3A6E69`,
  integrity `ok`, 0 FK violations, 81 tables, 0 artifacts.
- Business counts identical to the verified snapshot: 2 projects, 100 tasks, 39 notes, 36 RFIs,
  12 change orders, 15 risks, 8 meeting minutes, 159 Notebook documents, 145 assets, 621 chunks,
  15 conversations, 0 Work Products. The only DB change is `+2` runtime `ai_model_performance` rows
  from the startup health probe.
- No production project, register, document, conversation, Work Product or credential was modified
  by the acceptance runs; the file-tool UAT used a disposable synthetic root.
- Encryption salt hash unchanged: `8374AD5Eâ€¦86DBA`. Provider credentials remain encrypted and
  present; no credential value was read, printed, exported or logged.
- The pre-3.79.42 backup remains preserved. The fresh pre-3.79.44 snapshot is verified and
  available for recovery; restoration is untested.

---

## Evidence files

- `entrypoints-installed-3.79.44.json` â€” clean installed cloud acceptance, 43/43.
- `entrypoints-installed-3.79.44-run1-warmup.json` â€” first run, 41/43, startup-warmup timing artifact.
- `file-tools-installed-3.79.44.json` â€” primary installed file-tool run, 37/39 (cross-format Word/Excel absent).
- `file-tools-cross-format-redo.json` â€” separate retry: Excel + Word created, PDF copy refused, image file unchanged.
- `file-tools-restart-check.json` â€” restart 9/9.
- `office-verification-primary.json` â€” Word/Excel/PowerPoint/PDF/image opened and verified.
- `production-db-comparison.json` â€” business-table comparison against the snapshot.
- `backup-verification.json`, `backup-SNAPSHOT.txt`, `backup-PRODUCTION-DELTA.json` â€” backup integrity.

**No production data was modified during this acceptance.**


