# ONE ATLAS professional file tools (2026-11-10; corrected 2026-11-11)

**Status:** implemented and native/live DeepSeek-accepted on an isolated data root. The integrated
candidate `3.79.44-rc.1` was installed by the owner on 2026-11-11 and the cross-page acceptance
passed. Real installed-app acceptance then exposed three file-workflow defects — image annotation
with no pixel change, same-name output overwrite, and a compound Word+PDF+Excel request that
produced nothing — which are corrected in the development tree described at the end of this
document. This is a builder acceptance, not an independent review.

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

## 2026-11-11 — post-install file-workflow corrections

Installed-app acceptance exposed three real defects. They are corrected here without a second
worker, store, executor or authority system.

### Image annotation — actual pixels, requested geometry

**Root cause.** The worker read one spelling of an annotation (`annotations[]` with `kind`), silently
skipped an item it did not understand, and used the same `width` field as BOTH the rectangle size
and the stroke thickness. A model that put the geometry on the `annotate` operation (or used
`type`/`shape`, `frame`, or a missing field) drew nothing, and the worker still returned
`ok: true`; a rectangle with `width: 720` also became a 720-pixel-thick stroke. The app had no
pixel verification, so the failure surfaced as "the red frame is missing" or a byte-identical copy
Atlas narrated as marked.

**Correction.**

- `image.edit` reads a shape from `kind`/`shape`/`type`, from nested `annotations[]` OR from the
  operation's own geometry, and accepts `frame`/`border`/`box`/`rect`, `circle`/`ellipse`,
  `line`, `arrow`, `highlight`, `text`/`label`.
- `width`/`height` size the box; `lineWidth`/`strokeWidth`/`borderWidth` set the stroke (default 4).
  `frame` uses `inset` from each image edge; explicit x/y/width/height are also accepted.
- Unknown shapes, missing geometry, an invisible annotation, a colour that cannot be parsed, a
  changed pixel outside the annotation's own region, and an annotate/text operation that changed
  no pixels are **refusals** (`annotation_invalid`, `no_visual_change`), never success.
- The operator's own request is read by `atlasRuntime/imageEditRequest.ts` into a bounded
  `requestedVisual` (shape families, colours, explicit inset, NO-text), passed to the worker as
  app-owned verification input. The worker refuses a text label as a substitute for a requested
  frame, refuses a frame that does not reach all four requested edges, and verifies the requested
  colour exists in the produced pixels. When the operator specified a frame and inset but the model
  omitted it, the app completes that explicit frame deterministically and reports it.
- Verified facts now include `contentChanged`, `annotationApplied`, `regionVerified`,
  `colorVerified`, `frameVerified`, changed pixels and the changed region; the app-written receipt
  prints them.

### Same-display-name revisions — unique storage identity

**Root cause.** `knowledgebase_write_library_file` wrote `library/<kbId>/<sanitised name>` with
`std::fs::write`, which overwrites. Two image revisions both requested
"Ljósmynd - merkt.png"; the second replaced the bytes the first document row and its Work Product
revision still referenced. The display name was being used as the storage identity.

**Correction.** `write_unique_library_file` reserves a name with `create_new(true)` and writes the
bytes there: `name.ext`, then `name (2).ext`, and so on. It never overwrites, and the returned
`fileName` is the actual stored name. The requested name remains the document's DISPLAY name; the
document row records `displayName`, `storedFileName` and the real `libraryPath`, and the filing path
reads the row back and refuses to claim an association if the path does not match. File operations
also carry a deterministic `fileOperationKey` (operation + project + ordered source ids and hashes +
parameters + output name); an identical replay reuses the existing document and creates no duplicate
row or revision.

### Compound Word + PDF + Excel — one turn, one grant per output

**Root cause (two defects).**

1. **Authority.** `detectFileToolRequests` strips quoted spans from the instruction (correctly — a
   quoted document is not an instruction). The live request
   `Búðu til PDF-afrit af „Stöðuskýrsla – samantekt.docx“` therefore lost the `.docx` signal,
   authorised `create_pdf`, and the model's correct `export_docx_pdf` call was refused with
   `NO_MATCHING_GRANT`. A Word source named only in a quoted filename now counts as the SOURCE of
   the PDF copy: the request earns an `export_docx_pdf` grant and does not earn a `create_docx`
   grant merely because the source file is a `.docx`.
2. **Loop entry and obligation.** The tool follow-up loop only ran when the first model leg had
   executed a tool. A prose answer therefore ended the turn and the follow-up — the step that
   actually creates files — never ran. The obligation also disappeared after the first create, so
   the PDF and workbook were dropped. `toolLoopNeedsFollowUp()` now enters on an outstanding file
   request even with zero executed tools, the compound request gets one step per requested file
   (bounded to six), and the follow-up always names the still-outstanding tools. A created DOCX is
   offered to the export follow-up by id.

The turn now records an app-owned `fileOperationManifest` (requested / completed / failed / pending
/ artifact references) from the executor's metadata. A partial turn appends a notice naming the
exact failed and unrun steps while stating which produced files are saved; it never reports the
whole request as successful.

### Verification status for this correction

- Real worker tests (`imageEditWorker.test.ts`) prove: red frame at 40 px inset changes the pixels
  on all four edges, the requested colour is present, a text label alone is refused, a central
  rectangle is refused for a requested border, a no-op/invalid annotation is refused, `width` is no
  longer a stroke, and the source hash is unchanged.
- Unit tests prove the quoted-source grant, the compound obligation, the loop-entry decision, the
  manifest split and the same-name revision/replay storage contract.
- Rust tests prove the storage writer never overwrites an existing name and stays inside its folder.
- Schema reconciliation: the production database and the verified pre-3.79.44 backup both report
  **82 `sqlite_master` tables = 81 user tables + `sqlite_sequence`**, schema 45, `integrity_check`
  ok and 0 foreign-key violations. The earlier "81 vs 82" difference was this counting convention,
  not a structural change.
- Native + genuine DeepSeek acceptance is recorded in
  `docs/acceptance-evidence/2026-11-11-file-workflow-corrections/`: live file tools **39/39**
  (including the verified red-frame image and the one-turn Word+PDF+Excel request), packaged-worker
  smoke **36/36**, artifact-version integrity **17/17** across a restart, full renderer
  **9,761 passed / 0 failed**, Rust **848 passed / 0 failed / 13 ignored**, production DB unchanged.

## 3.79.46-rc.1 — DOCX/Excel render reliability and PDF source provenance (2026-11-11)

A genuine DeepSeek Direct compound turn hit the 300 s worker deadline inside `create_docx`; the
whole operation failed after the DOCX had already been generated, and the subsequent PDF export
was not bound to any newly produced Word document. This increment closes that class.

### The render stage is the long stage, and it is now bounded

Measured on the packaged worker: `docx.create` generation ~40–60 ms, structural verification
~40 ms, Word render 6–13 s (and 40.9 s in one loaded live turn). `docx.edit` is the same. The
render ran **in the worker process** with no bound; the Rust 300 s deadline was the only limit, so
a hung Word killed the worker and discarded a valid DOCX. Word renders (`docx.create` / `docx.edit`
/ `docx.to_pdf`) and Excel recalculation (`xlsx.create` / `xlsx.edit`) now run in a **child
worker** with its own COM apartment and a hard `office_render_timeout()` (default 90 s, capped by
the 300 s process ceiling). Only that child is stopped; no user Word/Excel session is enumerated or
killed.

- A generated, structurally verified DOCX is returned even when rendering times out or is
  unavailable: `verificationLevel: "structurally_verified"`, `rendering.state:
  "render_timeout" | "render_failed"`, and a warning. It is **never** labelled visually verified.
- A workbook is returned even when Excel cannot recalculate: `verificationLevel:
  "structurally_verified"`, `recalculation.state`, `checks.recalculated: false`. Formulas stay
  stored and open in Excel; the app never invents a cached value.
- `docx.to_pdf` is a deliverable, not optional: a timed-out Word render refuses bounded with
  `render_unavailable` instead of holding the worker for five minutes.
- Stage timings are recorded: `facts.timings.generateMs/verifyMs/renderMs` for Word and
  `facts.timings.recalculateMs` for Excel, plus `facts.rendering` / `facts.recalculation`.
- The result facts distinguish **failed generation**, **created and structurally verified**, and
  **visually verified**; the chat renders the structural state without calling it invalid.

### A dependent PDF is bound to the Word document this turn produced

`export_docx_pdf` is app-bound when the operator asked for a new Word document and a PDF copy of
it. The executor takes the produced DOCX from **applied tool results** (never model prose),
overrides the model's source with that document id, and requires the worker's `sourceSha256` to
equal the created DOCX's SHA-256. The relationship is persisted on the filed PDF row:
`sourceDocumentIds`, `sourceSha256`, and `sourceProvenance {sourceDocumentId, dependencyTool,
boundByApp}`. A matching display name is never accepted as provenance.

If the Word document was not produced, the PDF is **blocked**, not exported from an older
same-name document. The manifest gained a `blocked` state, and the notice names it. A single
request to export an existing Word document is unchanged and needs no dependency.

### Three truthfulness defects found while closing it

- A status-worded file request (`… um stöðuna …`) was answered by the deterministic project-overview
  route **before** file detection, so no file tool ran. The overview route is now gated on
  `isFileWorkRequest(...)`.
- After files were created, the deterministic overview replaced the answer with the read-only text
  "AÐEINS LESIÐ: engu var breytt". The replacement is now gated on `!fileWorkWrite`, so a file turn
  keeps its composed answer and verified confirmations.
- A continuation phrased "Búðu **núna** til …" / "Búðu **aftur** til …" was not recognised as a
  create request; the verb pattern now allows an adverb between "búðu" and "til".
- A refused dependent export now carries the worker's own cause into the manifest instead of the
  generic "the operation was refused".

### Verification for this increment

- Packaged worker self-test: **all formats pass**, plus a controlled hung Word render and a
  controlled hung Excel recalculation. In both cases the file is kept, the verification level is
  structural, and the render stage is classified — in ~1 s with a 1 s bound.
- Deterministic native harness (`.e2e-tauri/one-atlas-file-reliability.mjs`, real app + real
  worker + fake model): **25/25** — Phase A stalled Word (DOCX survives, PDF fails bounded, Excel
  completes), Phase B deliberately failed DOCX with an older same-name file (PDF blocked, older
  file byte-identical), Phase C continuation (Word reused exactly once, missing PDF created and
  bound by id + hash, completed Excel not duplicated), Phase D identical replay (no duplicate
  document, no duplicate Work Product revision). Production DB byte-identical.
- Genuine DeepSeek Direct live file matrix: **46/46**, including the first-turn Word+PDF+Excel
  request with `boundByApp`, matching source hash, a visually verified Word document, restart
  persistence, and no production change.
- Native smoke passed on the built binary.
- Full renderer suite **9,773 passed / 25 skipped / 0 failed**; `tsc` 0; ESLint 0 errors;
  `lint:ps1` 19 clean.
- Candidate `3.79.46-rc.1` is built and **not installed**.

### Current limitations after this increment

- The packaged worker is the final modified artifact; the earlier 3.79.45 worker does not contain
  these changes.
- A hung Office render still consumes the bounded window (default 90 s; a test override can lower
  it). It cannot be interrupted earlier without killing the child, which is what the bound does.
- An Office automation instance created by a killed child may take time to exit; the app never
  enumerates or kills Word/Excel, so unrelated user sessions are untouched.
- The live model remains variable: one live run answered a file request in prose and truthfully
  created nothing; the deterministic harness is the repeatable proof of the failure paths.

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
