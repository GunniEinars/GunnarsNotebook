# ONE ATLAS professional file tools (2026-11-10)

**Status:** implemented, native-accepted and live DeepSeek-accepted on an isolated data root.
Installed production remains `3.79.42-rc.1`; the integrated candidate is `3.79.44-rc.1` and is
**not installed**. This is a builder acceptance, not an independent review.

## The contract

ONE ATLAS must produce the deliverable the operator asked for, from the project's existing
documents, and leave a usable file in the project. A chat answer is not a Word, Excel or
PowerPoint deliverable.

Four rules govern the whole feature:

1. **One executor, one worker, one filing path.** `toolExecutor.execute()` is the only entry;
   `file_tools_execute` is the only native boundary; `scripts/files/file_tools.py` is the only
   file worker; `runProfessionalFileOperation()` is the only "verify → file → Work Product" path.
2. **The app owns projects, sources, paths and authority.** The model never supplies a filesystem
   path or a project. Every source id is resolved through the project's linked Notebooks by
   `document_source_in`, which proves project membership. Every output is written to the
   project's Notebook library and read back.
3. **A source is never modified.** Edit operations copy the source into the worker directory and
   change the copy. The worker re-hashes the source before returning and refuses if it moved.
4. **Verified facts are app-authored.** Page counts, page sizes, slide counts, sheet names,
   formulas, calculated values, pixel dimensions, hashes and file locations come from the worker,
   not from model prose. A file that cannot be opened/rendered/verified is not reported as done.

## Architecture

```
User → Atlas (cloud DeepSeek / OpenRouter / Gemini / explicit local)
     → chat authority (ONE grant per requested file tool)
     → write envelope (file tools are in the notebook scope)
     → toolExecutor.execute()
         → handleProfessionalFileTool()
             → project + lifecycle + source resolution (project-linked Notebooks only)
             → file_tools_execute(operation, projectId, sourceDocumentIds, params)
                 → document_source_in() per source (project proof, app-owned library fallback)
                 → resources/file-tools/file-tools.exe (packaged) | Python fallback (dev)
                 → bounded subprocess, JSON stdin/stdout, wall-clock deadline
                 → verified bytes + facts + checks
             → PDF render-back (pdfjs) before filing
             → knowledgebase:writeLibraryFile + knowledgebase:addDocument + listDocuments read-back
             → artifactService.create/revise (Work Product revision + source manifest)
         → app receipt appended to the final answer
```

### Native boundary

[`src-tauri/src/commands/file_tools.rs`](../src-tauri/src/commands/file_tools.rs)

- Fixed operation allowlist (`pdf.*`, `docx.*`, `xlsx.*`, `pptx.*`, `image.*`, `environment`).
- A project is mandatory; at most 12 sources; 2 MB of parameters; 120 MB per output.
- Every source is resolved by `document_source_in`; no caller path is accepted.
- The packaged worker is resolved from application resources first:
  `resources/file-tools/file-tools.exe` (and the alternative flat layout).
- Development fallback: the reviewed script is embedded with `include_str!`, staged into the
  worker directory and run with Python 3. It is never fetched or downloaded.
- A wall-clock deadline per operation (120–300 s); a timeout kills the worker and returns a
  refusal, never a partial file.
- Output paths are canonicalised and confined to the worker directory; the bytes are hashed and
  returned with the manifest. The temporary directory is always removed.

### Worker

[`scripts/files/file_tools.py`](../scripts/files/file_tools.py)

- PyMuPDF (PDF), python-docx (Word), openpyxl + Excel COM (Excel), python-pptx + PowerPoint COM
  (PowerPoint), Pillow (images). Office automation is used for **rendering and recalculation**,
  not for the document model.
- Reads only the sources it is given, writes only inside its own directory, returns structured
  JSON. No network. No shell. No arbitrary code from the model.
- `pptx.create` renders through a **child worker** with a hard timeout, so a hung PowerPoint COM
  call cannot destroy a valid deck; the file is still structurally verified and the limitation is
  reported honestly.
- `xlsx.create`/`xlsx.edit` recalculate through Excel when installed, read back the computed
  values, and refuse a `#REF!`/`#NAME?`/`#VALUE!`/`#DIV/0!` result. Without Excel the workbook is
  stored formula-only and the result says `calculationEngine: excel_required`; no cached value is
  invented.

### Renderer

- [`src/renderer/lib/files/fileTools.ts`](../src/renderer/lib/files/fileTools.ts) — the ONE client,
  filing path and Work Product link.
- [`src/renderer/lib/files/projectDocuments.ts`](../src/renderer/lib/files/projectDocuments.ts) —
  project-scoped document index and source resolution (id, exact name, unambiguous substring;
  ambiguity/absence refuses with candidates).
- [`src/renderer/lib/atlasRuntime/fileRequest.ts`](../src/renderer/lib/atlasRuntime/fileRequest.ts) —
  recognises a real file request in the operator's own words and issues one grant per requested
  tool. A PDF copy of a Word deliverable is an `export_docx_pdf`, not a second independent PDF.
- [`src/renderer/lib/atlasRuntime/fileIntake.ts`](../src/renderer/lib/atlasRuntime/fileIntake.ts) —
  the provider-independent `atlas-file-json` channel. A provider that ignores `tool_choice` can
  still produce a file; the block is validated and executed by the SAME tool. Prose around the
  block, an unauthorised tool, a project/path, or missing content is refused.
- The artifact authoring tools are withheld on a real file turn, and the file tools are added even
  when the register subset would omit them. This is a correctness constraint: live, "Búðu til
  Word-skjal" created a `weekly_report` artifact before the file toolset was enforced.

## Tools

| Tool | Operation | Produces | Verification |
|---|---|---|---|
| `list_project_documents` | read | — | project-linked Notebooks only |
| `inspect_pdf` | `pdf.inspect` | — | opens, page count/sizes/text |
| `annotate_pdf` | `pdf.annotate` | new PDF | page count/size/text preserved, annotation inside page, render changed, source hash unchanged |
| `create_pdf` | `pdf.create` | new PDF | opens, page count, text present, first page non-blank, A4/A3 geometry |
| `merge_pdfs` | `pdf.merge` | new PDF | page sum, opens |
| `split_pdf` | `pdf.extract_pages` | new PDF | requested pages, opens |
| `rotate_pdf` | `pdf.rotate` | new PDF | page count, rotations applied |
| `compare_pdf_revisions` | `pdf.compare` | — | page count deltas, text token diff, rendered change ratio |
| `create_docx` | `docx.create` | editable DOCX | opens, required text, tables/images, header/footer, Word render |
| `edit_docx` | `docx.edit` | editable DOCX | opens, new content, original content preserved, source hash unchanged, Word render |
| `export_docx_pdf` | `docx.to_pdf` | new PDF | Word render, page count, non-blank |
| `create_xlsx` | `xlsx.create` | editable XLSX | opens, sheet names, formula references, Excel recalculation, no error value |
| `edit_xlsx` | `xlsx.edit` | editable XLSX | opens, unaffected sheets/cells, formulas valid, Excel recalculation, source hash unchanged |
| `create_pptx` | `pptx.create` | editable PPTX | opens, slide count, titles, overflow heuristic, PowerPoint render when available |
| `edit_image` | `image.edit` | new image | opens, dimensions, format, source hash unchanged |

`annotate_pdf` accepts either the original single `page/x/y/text` fields or an `annotations[]`
list of `text`, `rect`, `circle`, `line`, `arrow` and `highlight` entries across multiple pages.
Coordinates are explicit points or millimetres. An annotation that falls outside the page is
refused; the worker never guesses or clamps.

## Authority and lifecycle

- A file request in the operator's own words issues ONE create/update grant per tool. The grant
  family is the tool's derived group key (`create_docx` → `docx`, `create_xlsx` → `xlsx`,
  `annotate_pdf` → `annotate_pdf`). These tools are in the single-record authority set, so a
  project-scoped grant matches exactly one file.
- A Frozen/Closed project is refused by the same lifecycle gate every project write uses.
- The model-supplied project/path is never authority. The app-resolved project and source ids are.
- A file operation is a write: sandbox mode, the review-turn veto, the write envelope, the chat
  grant and the approval policy (where applicable) all apply.
- A compound request (Word + PDF + Excel) gets one grant per format and may produce several files
  in one turn; the follow-up loop stays open while a requested file is outstanding.

## Verification and honesty

- The worker reopens every produced file with the same library that wrote it and, where Office is
  installed, renders it with Word/PowerPoint and recalculates with Excel.
- The app additionally renders a produced PDF back through the existing pdfjs pipeline before it
  is filed.
- A refusal ends with the `wasApplied()` contract sentence ("Nothing was changed."). A partial
  outcome (one file filed, a later one failed) is reported as partial, not success.
- A model claim about a created file is checked by `claimCheck`; the app receipt is appended to
  the answer for every applied file, and PDF page-size claims are reconciled against the verified
  facts.
- A generated file becomes a replacement source: `document_source_in` resolves
  `metadata.libraryPath` inside the document's own Notebook library, confined and existence
  checked, so a produced Word/Excel file can be edited in a later turn.

## Packaging

- [`scripts/files/file_tools.spec`](../scripts/files/file_tools.spec) and
  [`scripts/files/build_worker.ps1`](../scripts/files/build_worker.ps1) build a PyInstaller onedir
  bundle into `src-tauri/resources/file-tools/`.
- `src-tauri/tauri.conf.json` declares `resources/file-tools`, so the installer carries the
  worker and its `_internal` dependencies.
- `build.ps1` runs the worker build and **refuses to package** if it fails. The result is one
  installer with no Python requirement on the owner's machine.
- The generated folder is git-ignored; the source, spec and build script are tracked.

## Drills

```powershell
# worker on synthetic files (all 16 operations, real Office)
python scripts/files/_selftest.py
$env:GNN_WORKER_EXE = 'src-tauri/resources/file-tools/file-tools.exe'
python scripts/files/_selftest.py

# packaged runtime + Rust boundary, isolated data root
$env:GNN_APP_EXE = 'src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe'
node .e2e-tauri/one-atlas-file-tools-smoke.mjs

# genuine DeepSeek, isolated copy of the real database (credential ciphertext only)
$env:GNN_USE_CONFIGURED_CLOUD = '1'
node .e2e-tauri/one-atlas-file-tools-live.mjs
```

## Evidence

- `docs/acceptance-evidence/2026-11-10-one-atlas-file-tools/REPORT.md`
- `native-smoke.json` — 35/35, packaged worker, every format, sources unchanged, production DB
  byte-identical.
- `live-deepseek-file-tools.json` — 39/39, real `deepseek-flash`, five-turn file matrix plus
  cross-format, Work Products, restart persistence.

## Limitations

- PowerPoint visual rendering can be slow or unavailable in a loaded Office session. The deck is
  still produced and structurally verified; the result says rendering was unavailable rather than
  claiming a visual check that did not happen. The render is isolated and bounded.
- Excel calculation depends on the installed Excel engine. Without it, formulas are stored
  uncalculated and labelled `excel_required`; the app never writes a guessed cached value.
- Word-to-PDF export depends on the installed Word engine. Without it, the export is refused with
  that reason; no substitute renderer is claimed.
- The model still authors the content. A provider may occasionally answer a file request in prose;
  the app refuses to fabricate, offers the structured intake, and reports that the file was not
  produced. The live matrix uses a second explicit user request when that happens and records it.
- No CAD/BIM editing, no model-authored geometry, no arbitrary script execution, no cloud file
  upload. Images are processed locally; the cloud sees the request and the content the model
  wrote, not the source bytes.
- The packaged worker is machine-independent but the Office renders require the owner's installed
  Microsoft Office. This is the owner's single-machine application by design.
