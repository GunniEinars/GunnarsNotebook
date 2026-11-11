> **2026-11-10 — superseded implementation.** The narrow `pdf_annotate_source` command and
> `scripts/pdf/annotate_source.py` were replaced by the unified `file_tools_execute` boundary and
> `scripts/files/file_tools.py`. The annotation operation and its verification are unchanged; the
> new worker also produces Word, Excel, PowerPoint and image outputs. See
> [`ONE_ATLAS_FILE_TOOLS.md`](ONE_ATLAS_FILE_TOOLS.md).

# ONE ATLAS — source-preserving PDF annotation (3.79.43-rc.1 increment, 2026-11-10)

Status: **implemented, built as the separate `3.79.43-rc.1` increment and proven on real files with
genuine DeepSeek Direct; NOT committed, NOT installed, NOT independently reviewed, and NOT in the
3.79.42-rc.1 release candidate.** This is the first vertical slice of the professional file-tool
roadmap in [`ONE_ATLAS_PROFESSIONAL_FILE_TOOLS_BASELINE.md`](ONE_ATLAS_PROFESSIONAL_FILE_TOOLS_BASELINE.md).

## What it does

An operator asks Atlas, in normal language, to mark an existing project PDF (drawing, plan or
report). The app:

1. resolves the project from the conversation (never a model-supplied project id);
2. resolves the EXISTING Notebook document through `knowledgebase_document_source`
   (`document_source_in`): the document must belong to a Notebook linked to that project, and its
   app-recorded source path is the only file the worker sees;
3. requires a 1-based page and an explicit x/y placement (points from the top-left, or mm). A
   request with no location is REFUSED with a focused question — the model never guesses a
   measurement;
4. runs a bounded Python worker (PyMuPDF) on an in-memory COPY, stages the script in a random temp
   directory, passes the request as JSON on stdin (no shell, no text interpolation), and enforces a
   120 s wall clock plus 80 MB source / 60 MB output bounds;
5. verifies page count and size, every original text token, the annotation text, the annotation
   rectangle inside the page, and that the rendered page actually changed;
6. independently renders the OUTPUT page again with the app's existing pdfjs pipeline; a file that
   cannot be rendered back is not filed;
7. files the real bytes through `knowledgebase_write_library_file` + `knowledgebase_add_document`
   into the project's Notebook library and reads the document row back;
8. links the output to the project's **existing Work Products** domain: one revision series per
   source PDF, naming both the original source and the generated file, with the verification checks
   stored as document content (a failure to link is reported, and the filed file is not rolled back);
9. reports the output document id, the page geometry, the checks, and that the original is
   unchanged.

There is **one** tool, **one** handler, **one** storage path, and **no** second ingest or document
generator.

## Fully specified requests are settled in software (2026-11-10)

Two live DeepSeek Direct runs answered *"I have no tool that writes an annotation onto a PDF"* and
created nothing. The tool was implemented, gated and (after the first review) advertised, so this
was **tool-choice reliability**, exactly the class the meeting-source fix addressed. Two app defects
compounded it:

1. **`annotate_pdf` was unclassified in `toolScope`**, so the cloud-egress gate removed it from the
   provider request entirely. It is now a **project write** (its source must belong to the project).
2. **`isDenialCue` read a source-preservation clause as a blanket denial.** "Merktu teikninguna …
   Ekki breyta upprunalega skjalinu" was classified `noWrite` because the message contained a
   negation and the word "breyta" — even though the user asked for an annotated COPY. The cue is now
   clause-scoped, ignores quoted annotation text, and treats a prohibition that protects the
   ORIGINAL/SOURCE file as a preservation constraint.

When the operator supplies **the source document id (or an exact PDF filename), the page, both
coordinates and the text**, `atlasRuntime/pdfAnnotationRequest.ts` parses them and the controller
executes the SAME `annotate_pdf` handler through the SAME grant, project/lifecycle gate, worker and
verification — with no model call. Anything missing falls through to the ordinary model path, which
may ask. The route never guesses a page, position, source or measurement.

This keeps the cloud model in charge of interpretation and of every request that is not fully
specified; it stops a fully specified file operation from failing because a model did not notice
one obscure schema among 127.

## Authoritative file facts — the receipt wins, not model prose (2026-11-10)

The first live run's file, checks and receipt were correct, but the same answer's model prose said
`síðustærð 190 × 842 pt` while the app's receipt said `1190 × 842 pt`, and the prose never settled on
the right number. A prompt-only fix is not a guard.

`src/renderer/lib/atlasRuntime/verifiedFileFacts.ts` reads the **applied `annotate_pdf` result**
(metadata, never prose) and makes its page size, page count and output identity authoritative in the
final answer:

- a contradictory page-size pair near a page-size cue (or a pair where one side matches the verified
  dimension) is replaced with the verified value; an enclosing parenthetical is replaced whole, so a
  model's self-doubting fragment cannot survive beside the correction;
- a placement pair such as `72 × 200 pt` is left alone — it names no page size;
- a contradictory page count is corrected only in a document statement;
- when a correction happens, an app-authored verified line is appended, and the response metadata
  carries `verifiedFileFacts` (already asserted by the native harness);
- no applied fact, no change.

Guard: `verifiedFileFacts.test.ts` replays the live contradiction, the correct size, a placement
pair, a page count and an unrelated pair.

## Work Products binding (2026-11-10)

The output is both a Notebook document and a revision of the project's Work Product series, built on
the EXISTING artifact service (no second storage system):

- series identity `pdf_annotation_v1:<projectId>:<sourceDocumentId>` (one series per source PDF);
- each annotation appends a revision; a re-run that already links the same output is idempotent;
- the revision manifest names the **original source** and the **generated file**; blocks carry the
  annotation, page, placement, verified page size, the check list and both source references;
- the artifact stays `draft`; publishing is a separate, approval-gated action;
- a link failure is reported in the tool result (`workProductError`) and never hides the filed file.



## The pieces

| Layer | File | Role |
|---|---|---|
| Tool schema | `src/renderer/lib/toolSchemas.ts` (`annotate_pdf`) | Cloud-facing contract; requires source id, page, x, y, text; tells the model to ask when placement is unknown |
| Gate | `src/renderer/lib/agentController.ts` (`isValidToolName`) | Dispatch gate |
| Chat authority | `src/renderer/lib/atlasRuntime/chatAuthority.ts` (`annotatePdfGrants`) | ONE create-only grant, bound to the turn's project, only for an explicit annotation verb + file noun |
| Authority membership | `src/renderer/lib/atlasRuntime/mutationAuthority.ts` | `annotate_pdf` in `CHAT_SINGLE_RECORD_TOOLS` |
| Write classification | `src/renderer/lib/writePredicate.ts`, `turnPolicy.ts` | A write; project-scoped, so a review-only turn refuses it |
| Tool selection | `src/renderer/lib/atlasRuntime/intent.ts` | Notebook register claims the group key |
| Handler | `src/renderer/lib/toolExecutor.ts` (`annotate_pdf`) | Project/lifecycle proof, worker call, independent render, library write, Work Product link, read-back |
| Authoritative facts | `src/renderer/lib/atlasRuntime/verifiedFileFacts.ts` | Applied tool metadata replaces contradictory model measurements in the final answer |
| Rust boundary | `src-tauri/src/commands/file_tools.rs` (`file_tools_execute`) | Resolves every source through the project's linked Notebooks, stages and supervises the ONE worker, returns verified JSON |
| Worker | `scripts/files/file_tools.py` | PyMuPDF annotation + deterministic verification; the same worker also produces DOCX/XLSX/PPTX/images |
| Dependency preflight | `file_tools_environment` | Reports the packaged worker and Office engines; `scripts/files/build_worker.ps1` builds the bundled runtime |
| Registration | `src-tauri/src/main.rs` | `file_tools_execute` / `file_tools_environment` in `generate_handler![]` |

## Live cloud acceptance (2026-11-10)

- **Natural request, genuine DeepSeek Direct `deepseek-flash`, 23/23 native checks.** The request
  named neither the document id nor `x=`/`y=`: "merktu nýjustu PDF-teikninguna í verkefninu á
  blaðsíðu 1 … við 72 punkta frá vinstri brún og 200 punkta frá efri brún". The model called
  `list_knowledge_bases`, `search_knowledge_base`, then **`annotate_pdf`**; the app executed the
  real worker, rendered and filed the output, and read it back. **4 DeepSeek requests, 4/4 success,
  0 local-LLM calls** (`providerUsage` in `live-deepseek-natural.json`). The original file is
  byte-identical, the row and file survive a restart, and the production database hash is unchanged.
- **The app's verified receipt is authoritative and the false-claim correction is gone.** The
  accepted run initially triggered "Svarið hér að ofan lýsti aðgerð sem var EKKI framkvæmd" even
  though `annotate_pdf` had applied. `annotate_pdf` is now accepted as evidence for both its create
  and update claim shapes, and the read-back's new-document id/name/source identity travel as claim
  references. `annotatePdfClaim.test.ts` pins both shapes and still corrects a claim about another
  reference.
- **Model-prose contradiction — FIXED and re-proven.** In the first run the same answer restated the
  verified page size as "190 × 842 pt" (the app receipt immediately above it said 1190 × 842 pt) and
  never settled on the right number. `verifiedFileFacts.ts` now replaces that contradiction from the
  applied tool result. The final `3.79.43-rc.1` native run passed **29/29**: the answer does not
  contain the wrong pair, the response carries `verifiedFileFacts` (1190 × 842), and the app-authored
  verified line is present. The file operation, verification, persistence and Work Product revision
  all passed.

## Verification (what was actually run)

- **Real files, real worker** (`src/renderer/tests/pdfAnnotationWorker.test.ts`): 4/4 on a
  synthetic 2-page 1190×842 PDF — source byte-identical, page count/size preserved, original text
  preserved, annotation present and inside the page, rendered pixels changed, Icelandic text
  written, out-of-page placement refused with no file, missing page refused.
- **Fully specified route through the REAL controller and executor**
  (`pdfAnnotationController.test.ts`): the first turn calls the worker, files the document and makes
  ZERO model calls; `pdfAnnotationRequest.test.ts` (4/4) pins the parse and every refusal shape
  (missing page/x/y, a question, a prohibition, no source); `fileRequest.test.ts` (3/3) pins the
  follow-up obligation. **These were written after the live failure and are the regression guard.**
- **App half through the REAL executor** (`src/renderer/tests/annotatePdf.test.ts`): 9/9 — one
  chat grant for an explicit request, none for a question/no-write/unbound project; missing
  placement/source refused before the worker; a verified output is filed and read back; no save
  when the output cannot be rendered; no save when the worker refuses; no success when the document
  row is missing on read-back.
- **Gates:** `tsc` 0; focused authority/routing/worker suite **246/246** across 10 files
  (`workflowContinuity`, `writeEnvelope`, `turnMutationPolicy`, `atlasRuntime`, `toolInvariant`,
  `sandboxEnforcement`, `toolScopeCoverage`, `annotatePdf`, `pdfAnnotationRequest`,
  `pdfAnnotationController`, `fileRequest`); plus `verifiedFileFacts.test.ts` and the Work Product
  cases in `annotatePdf.test.ts`; `cargo check` clean (pre-existing warnings only); Rust
  `keyword_fallback_strips_question_punctuation` **1/1**.
- **Final native run on the `3.79.43-rc.1` binary (genuine DeepSeek Direct, natural request): 29/29.**
  The file is filed, the source is byte-identical, the page geometry/checks are correct, the Work
  Product series exists with both source ids and a draft revision, and the answer no longer carries
  the contradictory measurement. Report: `docs/acceptance-evidence/2026-11-10-one-atlas-pdf-annotation/live-deepseek-natural.json` (re-written by the final run).
- **Packaged runtime:** `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/files/build_worker.ps1` builds `resources/file-tools/file-tools.exe`; `build.ps1` refuses to package without it.
  reports `READY <interpreter>` with the Python/PyMuPDF/Pillow versions, or a non-zero exit naming the
  missing package and the install command.

## Not verified / limitations

- **The increment is separate from the release candidate.** `3.79.43-rc.1` contains this work; the
  `3.79.42-rc.1` installer does not. The increment is not committed, installed or independently
  reviewed, and the installed application remains `3.79.41-rc.1`.
- **The annotation is a text callout, not a redline.** No freehand/arrow/measurement markup, no
  revision cloud, no layer management, no multi-page batch.
- **Coordinates are operator-supplied or model-derived from the reported page size.** The worker
  refuses an out-of-page rectangle; it cannot decide whether a stated dimension is engineeringly
  correct, and the report never claims that visual verification is professional approval.
- **Python + PyMuPDF + Pillow is an external runtime dependency.** The worker script is embedded in
  the app; the interpreter and its two packages are not. The Rust boundary tries
  `GUNNARS_PDF_PYTHON`, then `GUNNARS_PYTHON`, the known WindowsApps interpreter and bare
  `python`/`python3`, and its refusal names the install command and the override. A machine without
  the runtime refuses; it never falls back to a cloud file service. On the owner's machine the
  preflight reports `READY` with Python 3.12, PyMuPDF 1.27 and Pillow; **no bundled Python runtime
  is claimed**. The smallest practical follow-up for a distribution build is a frozen
  `file-tools.exe` built from the unified worker and resolved first by the Rust boundary; that is
  a packaging task, not a second implementation. Do not add a cloud file service or a second
  annotation engine.
- **The Work Product revision points at the generated Notebook document.** The binary file itself is
  the document's app-owned library file; it is not embedded in the revision and there is no formal
  publication of an annotated PDF yet. Publishing remains a separate, approval-gated action.
- **No new file format.** DOCX editing, Excel formulas, presentations and drawing comparison remain
  on the roadmap; none was started here.
