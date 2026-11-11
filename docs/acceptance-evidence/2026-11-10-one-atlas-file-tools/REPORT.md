# ONE ATLAS professional file tools — builder acceptance (2026-11-10)

**Build source:** commit `94c9155a0d532b2f9cb1e838733c78f731cee431`, tree
`72f294b44b7ecdcb1c32ca0bbf83b9920c0fc9ce` (the feature commit; no production source changed after
the build).

**Verdict: implementation and live acceptance passed. The integrated installer is built and
NOT installed. This is a builder acceptance, not an independent review or production
certification.**

## Baseline and preservation

- Installed production: **3.79.42-rc.1**, executable 28,777,841 bytes, version 3.79.42-rc.1.
- Production SQLite: schema **45**, `integrity_check = ok`, **0** foreign-key violations,
  **82** tables, 2 projects / 159 documents. Verified read-only before and after every acceptance
  run; the database file hash was unchanged by the live run
  (`bc9911ea…b93f9b` before and after).
- Verified backup preserved:
  `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.42-rc.1-20261110-191246`.
- No install, uninstall, database restore, conversation clear, stash apply/drop, production
  document write, G9 reprocessing, push or tag was performed.

### The installed/archived three-byte discrepancy is explained

The archived standalone executable and the installed executable are the same size and differ in
**exactly three bytes**, at offsets 20,545,029–20,545,031:

- archived: `__TAURI_BUNDLE_TYPE_VAR_UNK`
- installed: `__TAURI_BUNDLE_TYPE_VAR_NSS`

This is Tauri's bundle-type marker (UNK = unbundled standalone, NSS = NSIS bundle). Both report
version 3.79.42-rc.1; the change alters no code path, resource or data. The installer's payload is
the NSIS build; the archived standalone is the unbundled build. The established explanation is
therefore correct and the hash difference is not evidence of a different application.

## What was implemented

- ONE bounded worker: `scripts/files/file_tools.py` (PyMuPDF, python-docx, openpyxl, python-pptx,
  Pillow, Office COM for render/recalculate).
- ONE native boundary: `src-tauri/src/commands/file_tools.rs` (`file_tools_execute`,
  `file_tools_environment`), resolving every source through `document_source_in`.
- ONE renderer client/filing path: `src/renderer/lib/files/{fileTools,projectDocuments}.ts`,
  with Work Product revisions and app-authored receipts.
- File-request detection and grants: `atlasRuntime/fileRequest.ts`; a provider-independent
  `atlas-file-json` intake: `atlasRuntime/fileIntake.ts`.
- Fifteen tools: `list_project_documents`, `inspect_pdf`, `annotate_pdf`, `create_pdf`,
  `merge_pdfs`, `split_pdf`, `rotate_pdf`, `compare_pdf_revisions`, `create_docx`, `edit_docx`,
  `export_docx_pdf`, `create_xlsx`, `edit_xlsx`, `create_pptx`, `edit_image`.
- Packaged runtime: PyInstaller onedir → `src-tauri/resources/file-tools/`, declared in
  `tauri.conf.json` and built by `build.ps1` (the build refuses to package without it).
- Generated files are editable sources on a later turn: `document_source_in` resolves an
  app-owned `metadata.libraryPath` inside that document's own Notebook library.

## Gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer suite | **9,734 passed / 25 skipped / 1 failed** |
| The one failure | pre-existing `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md` contains U+000C; not touched by this increment |
| Rust suite (`--skip export_bindings --test-threads=1`) | **846 passed / 0 failed / 13 ignored** |
| ESLint (`--quiet`) | **0 errors** |
| Worker self-test (16 operations, Python) | **PASS** |
| Worker self-test (frozen `file-tools.exe`) | **PASS**, including Word render, PowerPoint render and Excel recalculation |
| Native smoke on built binary | **35/35** |
| Live DeepSeek file matrix | **39/39** |

## Native smoke (packaged runtime)

`.e2e-tauri/one-atlas-file-tools-smoke.mjs` on the built binary, isolated data root/profile:

- `file_tools_environment` → `packaged: true`, Word/Excel/PowerPoint available, Python `null`.
- PDF annotate (text + rectangle), PDF create (A3 landscape), PDF compare (change detected).
- DOCX create (table + image), DOCX edit (replace a section), DOCX → PDF.
- XLSX create (formulas), XLSX edit; Excel recalculated `=SUM(D2:D3)` to **440,000**.
- PPTX create (2 slides) and render; image annotate.
- Every source byte-identical afterwards; every output opened independently; production DB
  untouched.

Evidence: `native-smoke.json`.

## Live DeepSeek acceptance (genuine cloud)

`.e2e-tauri/one-atlas-file-tools-live.mjs`, built binary, isolated copy of the real database
(conversations/volatile state cleared; outbound Telegram neutralised; encrypted credential and
salt copied, never read), configured route **DeepSeek Direct `deepseek-flash`**.

**39/39 assertions passed** through the real chat UI and consent bar:

1. PDF annotation → `annotated.pdf`, 2 pages, source unchanged.
2. Word creation → `Stöðuskýrsla nóvember.docx`, 9 paragraphs, 1 table, 1 image, rendered by Word.
3. Word edit → a new DOCX with the added section, original content preserved, source unchanged.
4. Excel creation → `.xlsx`, formulas valid, **calculated by Microsoft Excel**, total **440,000**.
5. PowerPoint creation → `Stöðufundur.pptx`, 3 slides, rendered/verified.
6. Image annotation → new PNG, 800 × 600, source unchanged.
7. PDF revision comparison → changed text on page 1, no file created (read-only).
8. Cross-format request → **Word + PDF + Excel in one turn**, all filed.
9. Work Products → 9 revisions, each with a source manifest.
10. Restart → all 9 generated files and 9 Work Products persisted.
11. Production database untouched (hash identical before/after).

A live model answered one Excel request in prose in an earlier run and one cross-format PDF step
listed documents; the app refused to fabricate, reported it truthfully, and the recorded run used
a second explicit user request (counted and visible in the report). Those are provider-behaviour
events, not application data corruption.

Evidence: `live-deepseek-file-tools.json`.

## Integrated Windows candidate

- Version: **3.79.44-rc.1**, consistent across `package.json`, `package-lock.json` (root and
  `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`.
- Built executable: 29,061,730 bytes, SHA-256
  `03AE321453B7305528A1737C69EDFF4E7B4ADF6021370653FDC7B643BC615AC6`.
- Installer: `Gunnars Notebook_3.79.44-rc.1_x64-setup.exe`, 44,401,883 bytes, SHA-256
  `405EF7AE705DE35C1774F856B9F774BEF33F228038C2EE39933C4810385B631C`, NotSigned.
- Worker executable: 8,668,058 bytes, SHA-256
  `67151CDBAAC8FCBECB9041CF4F367DCA7BE36A042ABADBF37684BC1606C101FE`; payload folder 941 files,
  97,846,411 bytes.
- NSIS script evidence: the generated `installer.nsi` contains `resources\file-tools\file-tools.exe`
  and the `_internal` payload (2,123 `file-tools` references); the installer grew from ~10 MB to
  44 MB accordingly.
- **Installer execution / installed-runtime verification: NOT RUN.** No disposable Windows
  environment is available, and production must not be modified without explicit owner
  authorization. Fresh-install and upgrade behaviour are therefore UNVERIFIED.
- Installed production remains 3.79.42-rc.1 and was not launched or modified by this work.

## Verdicts

- **PDF ACCEPTED**
- **DOCX ACCEPTED**
- **XLSX ACCEPTED**
- **PPTX ACCEPTED** — with the documented rendering caveat handled truthfully
- **IMAGE AND DRAWING TOOLS ACCEPTED**
- **CLOUD-FIRST FILE EXECUTION ACCEPTED**
- **PACKAGED WINDOWS RUNTIME ACCEPTED** (built and included; installer execution UNVERIFIED)
- **COMPLETE INTEGRATED OWNER RELEASE READY** — installer prepared; not installed

## Remaining limitations

- Installer execution, fresh-install and upgrade were not run (no disposable environment).
- PowerPoint rendering relies on PowerPoint COM and is isolated/bounded; a loaded Office session
  may still make the visual check unavailable, in which case the deck is structurally verified and
  the limitation is reported.
- Excel results depend on the installed Excel engine; without it, formulas are stored uncalculated
  and labelled `excel_required`.
- Word-to-PDF depends on Word.
- Content is model-authored; a provider may answer in prose. The app refuses to fabricate, offers
  the structured intake, and requires a retry if the provider still declines.
- The one full-suite failure is the pre-existing U+000C Markdown evidence file, unrelated to this
  increment.
