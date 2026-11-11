# ONE ATLAS — professional file tools: capability baseline (2026-11-10)

Status: **discovery record for the file-tool increment. Slice 1 (source-preserving PDF annotation)
is now implemented in the separate `3.79.43-rc.1` increment — see
[`ONE_ATLAS_PDF_ANNOTATION_WORKFLOW.md`](ONE_ATLAS_PDF_ANNOTATION_WORKFLOW.md); it is not in the
`3.79.42-rc.1` release candidate.** The rest of this document remains the evidence and ordering for
the later slices. It does not claim that a capability is reachable by Atlas because a library is
installed.

## The four states

### 1. Working and accessible to Atlas (through the ONE executor)

| Capability | Owner | Evidence |
|---|---|---|
| Real PDF creation from Markdown | `create_document`, `generate_document` → `browserDocGenerator.renderDocumentBytes` (`jspdf`) | `toolExecutor.ts` handlers; `fileWriteContainment.test.ts`; `docs/ONE_ATLAS_*` generation records |
| Real DOCX creation from Markdown | same path (`docx`), plus artifact publication and the Verkís change-order/Tilkynning documents | `artifacts/publish.ts`, `browserDocGenerator.ts`, `ChangeNotificationDocx.ts` |
| Real XLSX creation from Markdown | same path (`xlsx`) | `browserDocGenerator.ts` |
| Markdown save to the Notebook library | `create_document` (`format: 'md'`) | `toolExecutor.ts` |
| Notebook source resolution by document + project | `knowledgebase_document_source` → `document_source_in` | `commands/knowledge.rs`; meeting-source linkage uses it |
| Open an app-owned source | `knowledgebase_open_document_source` (UI action) | `commands/knowledge.rs` |
| PDF text extraction | Rust `lopdf` at ingest; `pdfjs-dist` in the renderer | `ingest_worker.rs`, `pdfExtractor.ts` |
| DOCX / XLSX / CSV / MD / TXT text extraction and semantic indexing | Rust `zip` + XML extractors; schema v45 text-document assets | `commands/knowledge.rs`, `ingest_worker.rs` |
| Image decode, resize, vision analysis | Rust `image`, `vision_pipeline.rs`; renderer `sharp`; Ollama/cloud vision | existing vision pipeline |
| PDF **page rendering to images** | `vision/render.ts` (`renderPdfPages`, pdfjs-dist + canvas) — used by the vision pipeline, not advertised as a tool | `vision/render.ts` |
| Work Products | artifact domain: structured blocks, revisions, restoration, one DOCX publication, provenance manifest | `artifacts/`, schema v40 |
| Project-linked Notebook storage | `knowledgebase_write_library_file` + `knowledgebase_add_document` | `commands/knowledge.rs`; `create_document` handler |
| Deterministic charts in the UI | Recharts components | existing dashboard pages |

### 2. Implemented but not exposed to Atlas

- **PDF page rendering.** `renderPdfPages` exists and is production code, but only the vision
  pipeline calls it. There is no model-facing "render this page and verify it" tool.
- **Library file writing + document filing.** Both commands exist and are used by
  `create_document`, but not as a general "store this artifact" operation.
- **Document source resolution with project proof.** `document_source_in` is the safe resolver used
  by meeting attachment; no file tool uses it yet.
- **Browser PDF text extraction.** `extractTextFromPDF` is used by the upload UI and is not a tool.

### 3. Partially implemented

- **XLSX output.** `browserDocGenerator` writes a single sheet from Markdown. It does not preserve a
  workbook, write formulas, or export the cost-estimate model in its own structure. `openpyxl` is
  available locally but is not connected.
- **DOCX output.** New documents can be created; an EXISTING DOCX cannot be round-tripped and
  edited with its styles. `mammoth` extracts text only.
- **Image output.** Images can be analysed and resized; there is no deterministic drawing,
  annotation or drawing-comparison operation.
- **Cost estimate files.** The estimate parser and arithmetic are strong, and the estimate can be
  saved to a Notebook as text, but no workbook is generated from the structured estimate.

### 4. Missing

- **Source-preserving PDF editing / drawing annotation.** No PDF writer for an existing document.
  `jspdf` creates new documents; `lopdf` is used for extraction only; `pdf-lib` is not installed.
- **PDF geometry as a model-facing input.** No page-size / coordinate resolution, no
  annotation-placement verification, no render-diff QA.
- **Editable Word document updates** (open an existing DOCX, change paragraphs/tables, keep styles).
- **Excel workbook editing and formula authoring.**
- **Presentations** (no `pptxgenjs`, no `python-pptx`).
- **Image/drawing comparison and geometric verification.**
- **A bounded local processing worker.** No Python sidecar or worker exists (only benchmark scripts
  under `scripts/needle/`).

## Local environment (verified 2026-11-10)

`python` 3.12.10 is available (`C:\Users\goe\AppData\Local\Microsoft\WindowsApps\python.exe`), with:

| Library | Present | Use |
|---|---|---|
| PyMuPDF (`fitz`) 1.27.2.3 | **yes** | open, annotate, render, verify PDF |
| `pdfplumber` | yes | independent text/layout inspection |
| `pypdfium2` | yes | independent PDF rendering check |
| `python-docx` | yes | future editable Word work |
| `openpyxl` | yes | future Excel work |
| Pillow | yes | image inspection |
| reportlab, pypdf, cv2, cairosvg, matplotlib, graphviz, python-pptx | no | not required for the first slice |

Node/renderer side already has `pdfjs-dist`, `jspdf`, `docx`, `xlsx`, `sharp`, and `pdf-parse`.
**No new npm package and no Python installation is required for the first slice.**

## Selected first vertical slice

**Annotate an existing project PDF by PyMuPDF, preserve the source, verify geometry/text/render, and
store the output as a new project document (Notebook library) — with an explicit link back to the
source document.**

Why this slice:

- it is the only missing capability that the mission names first, and the local tools are already
  installed;
- the safe source resolver (`document_source_in`) and the storage path
  (`knowledgebase_write_library_file` + `knowledgebase_add_document`) already exist;
- it forces the two things the app is missing: a bounded local file worker and deterministic output
  verification;
- it avoids building DOCX/Excel/PPTX partial implementations before the file-worker boundary is
  proven.

### Architecture (existing-first)

```
Atlas (cloud DeepSeek) chooses annotate_pdf and supplies page + coordinates + text
  → toolExecutor validates (project, lifecycle, source document, explicit geometry)
  → Rust file_tools_execute:
      document_source_in(docId, projectId)  (project proof + safe source path)
      → embedded Python worker (PyMuPDF) in a random temp dir, JSON stdin/stdout,
        120 s wall clock, bounded input/output, no shell
      → annotate a COPY, preserve page sizes, verify text + geometry, render the page
  → renderer independently renders the OUTPUT page with pdfjs and checks it is non-blank
  → knowledgebase_write_library_file + knowledgebase_add_document (project library)
  → read back the document row; return source id, output id, geometry and checks
```

Rules that will not be weakened:

- **The source file is never modified.** The worker opens it read-only and writes a new file.
- **No guessed geometry.** `page`, `x` and `y` are required; a request without a location is
  refused with a focused question. The worker verifies the annotation rectangle is inside the page
  and reports the page size it used.
- **No silent success.** The tool is `notApplied` unless every check passes and the output document
  row is read back.
- **No second ingestion.** The output is one Notebook document; the source is unchanged and still
  indexed.
- **Project scope.** The Rust resolver proves the source document belongs to a Notebook linked to
  the project; the tool refuses a Frozen/Closed/unknown project before any processing.
- **Model limitation.** Cloud annotation placement is an engineering-adjacent decision. The tool
  reports uncertainty and never turns a pixel result into a professional approval.

### Subsequent roadmap (ordered, not started)

1. Source-preserving PDF manipulation and drawing annotation — **implemented in the separate
   `3.79.43-rc.1` increment** (text callout only; verified, filed, Work Product revision). Not in
   the `3.79.42-rc.1` release candidate.
2. Editable Word document updates (python-docx / `docx`).
3. Excel workbook creation, formulas and cost-estimate export (`openpyxl`).
4. Image/drawing comparison and geometric verification (Pillow, pypdfium2).
5. Editable PowerPoint generation (`python-pptx` or `PptxGenJS`).

Word and Excel are not easier first slices in this tree: both would still need the bounded worker
and the same storage/verification contract, and neither has the existing page-geometry proof that
PyMuPDF gives for PDF. The PDF slice establishes the worker boundary with the least new surface.
