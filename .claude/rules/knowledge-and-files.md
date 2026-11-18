---
paths:
  - "src-tauri/src/ingest_worker.rs"
  - "src-tauri/src/commands/knowledge.rs"
  - "src-tauri/src/commands/file_tools.rs"
  - "src/renderer/lib/ragService.ts"
  - "src/renderer/lib/documentDeletion.ts"
  - "src/renderer/lib/documentIndexer.ts"
  - "src/renderer/lib/refTreeService.ts"
  - "src/renderer/lib/vectorStore.ts"
  - "src/renderer/lib/visionInput.ts"
  - "src/renderer/lib/files/**"
  - "src/renderer/lib/atlasRuntime/fileIntake.ts"
  - "scripts/files/**"
  - ".e2e-tauri/document-deletion-lifecycle.mjs"
---

# Knowledge, documents and files

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

| File | Purpose |
|---|---|
| `src-tauri/src/ingest_worker.rs` | Ingest worker: vision, OCR, chunking, embeddings |
| `src-tauri/src/commands/knowledge.rs` | Notebook commands: query, purge, xlsx extraction, `document_source_in` |
| `src-tauri/src/commands/file_tools.rs` | The ONE native file-tool boundary (`file_tools_execute`) |
| `scripts/files/file_tools.py` | The ONE file worker (+ `build_worker.ps1`, `file_tools.spec`) |
| `src/renderer/lib/files/fileTools.ts` | The ONE renderer filing path for generated files |
| `src/renderer/lib/ragService.ts` | Automatic document retrieval for chat |
| `src/renderer/lib/mockElectron.ts` | Dev-browser IPC mock; mirrors Rust commands exactly |
| `.e2e-tauri/document-deletion-lifecycle.mjs` | Native lifecycle harness |

## Rules

### Image and ingest
- Notebook upload writes a placeholder onto the `knowledge_base_documents` row; the worker must write the extraction back. Images and OCR'd PDFs close that loop with `sync_document_content()`, whose SQL stays the const `DOCUMENT_CONTENT_SYNC_SQL` with Rust unit tests. Analysis must read the synced content, never the placeholder. (§ Images and ingest)
- Cloud vision in ingest goes through `resolve_cloud_vision()`, which reads `settings_get()` and honours `ai_provider`: cloud first when cloud is selected, local first on the fully-local stack, each falling back to the other. Never read provider keys from env vars (`OPENROUTER_API_KEY`): real keys live in SQLite. (§ Images and ingest)
- Every vision backend shares `VISION_SYSTEM_PROMPT` and `parse_vision_json()` so all return the same `VisionResult` shape.
- Chat images route through `visionInput.ts`: cloud vision only when the provider takes images natively (Gemini/OpenRouter) and consent allows; otherwise Ollama `qwen3-vl:4b-instruct`.

### Document search tools
- `search_knowledge_base` and `list_knowledge_bases` must stay advertised to Atlas on local AND cloud. `toolInvariant.test.ts` cannot see a tool gated and implemented but advertised to nobody. (§ Atlas could not search the documents)
- `ragService.detectRAGQuery` matches Icelandic as well as English. Match stems with a loose suffix (`skjal` declines and compounds: skjal/skjals/skjali/skjöl/skjölum, útboðsskjal, verkskrá); use `\p{L}`, never `\b` (ASCII-only, never fires after ð/á/ö); the possessive trails the noun ("gögnunum okkar"); definite dative is `gögnunum`, not `gögnum`.
- Rust `search_global` returns `{ id, name, type }` (plus description/status/priority) for all four row kinds — there is no `title` or `projectId`. `global_search` must read `name`, never `title`/`projectId`. Guard: `searchReachability.test.ts` runs the handler against the real shape; do not add a `title` to its fixture.
- Every `mockElectron.ts` entry mirrors its Rust command exactly. A mock that disagrees certifies the bug; never validate AI features in the browser (`invoke` returns `any`, only a real call catches IPC drift). The native harness pins the `search_global` and `knowledgebase_query` contracts.
- `knowledgebase_query` scores are f64 cosine similarities (floor `0.30`; below is discarded). Never cast to `i64` (every score became 0, killing relevance sorting in Rust and in the renderer merge). Sort with `as_f64` + `partial_cmp`. One result set CAN mix a similarity (semantic) and a keyword hit count (legacy branch runs beside the chunk branches in a mixed notebook): the order between the two scales is not meaningful (kept stable), and every hit carries its match-type label. Guards: three `commands::knowledge::tests` asserting the old `as_i64()` returns `None`.
- Keep **Notebook** as a surface in `assistantCoverage.test.ts`.
- Retrieval renders the owning document's name (`**Document: …**`) and id; the model names that document and never invents one. "This project's documents" counts as a RAG query; register facts stay separate from source documents. Guard: `retrievalDocumentIdentity.test.ts`. (§ Real DeepSeek project-manager acceptance; § structured task planning)

### Spreadsheet extraction
- `extract_xlsx_text` reads EVERY sheet in workbook order, resolved through `workbook.xml` and its rels, and emits the real sheet NAME as a heading so a retrieved chunk says where it came from. (§ A spreadsheet contributed one sheet)
- Join rich-text `<si>` runs into ONE shared string (separate entries shift later indexes). Read `<is><t>` inline strings as well as `<v>`, decode XML entities, and keep each cell's real column so a row skipping B does not shift C into B.
- Truncation is capped, says so in the text, and goes through `text.rs` (character boundary).
- Drill against real files, not only synthetic fixtures: `GNN_XLSX_DIR=/path/to/folder cargo test xlsx_drill -- --ignored --nocapture`.

### Unified text semantic retrieval (schema v45)
- Every text-extractable Notebook source enters the SAME RAG pipeline as a PDF: upload extracts text, a `document` asset is queued for `ingest_worker`, which chunks the stored text into `chunks`, embeds each chunk with local `nomic-embed-text` and builds the synthetic-question index. No second parser, no second vector store. (§ unified text semantic retrieval)
- Schema v45 adds `document` to `assets.type` (table rebuild preserving rows, child FKs and indexes; `PRAGMA foreign_keys` off only around it). `process_pdf` routes a `document` asset to `process_text_document`, which reads the upload-time text.
- Formats: Markdown, TXT, DOCX, XLSX, CSV/JSON/XML/HTML/SVG and common code/text files. A DOCX/XLSX extraction failure stores a placeholder and gets NO asset (stays keyword-only).
- Route by asset TYPE, never by file name: only a `document` asset uses the text processor. A Telegram DOCX/TXT is a `pdf` asset whose body is a `[File: …]`/caption placeholder and must stay on the real DOCX extractor. Guard: `ingest_worker::text_index_tests::only_a_document_asset_uses_the_text_processor`.
- v45 must not be blocked by unrelated data: the post-rebuild `pragma_foreign_key_check` is scoped to the six tables referencing `assets`. Stamp v45 only on a committed rebuild. Guards: `v45_is_not_blocked_by_a_preexisting_violation_outside_the_asset_graph`, `a_failed_rebuild_does_not_stamp_v45_or_lose_the_old_table`.
- `store_text_chunks` re-checks a live `knowledge_base_documents` row inside the same `BEGIN IMMEDIATE` transaction as the purge, and the embedding loop re-checks before each vector write.
- `knowledgebase_query` merges semantic chunk hits with the legacy keyword branch and labels every result `semantic_chunk` / `keyword_chunk` / `legacy_document`. If the embedding runtime is unavailable, chunks stay keyword-searchable and the label says so. A DELETED or FOREIGN source is never returned; a low-relevance query may still return near chunks (0.30 floor).

### Document deletion and RAG lifecycle
Contract: `docs/DOCUMENT_LIFECYCLE_AND_DELETION.md`. (§ Document deletion & RAG lifecycle integrity)
- ONE purge, ONE transaction: `commands/knowledge.rs::purge_one_document_in` deletes the document, its own `document_embeddings` and `ref_trees`, and (only when no other document references the asset) the `assets` row and every FK cascade. `knowledgebase_delete_document` and `knowledgebase_delete` both use it.
- Remove files AFTER commit and only when app-owned: `source_assets/<assetId>/` (never an external original) and an unreferenced `library/<kbId>/` file (never one referenced by `artifact_publications` or recorded by another document). Failures return `fileCleanupErrors`; never silent. A failed shared/publication read is NOT "not shared": keep the asset/file and report, never guess.
- Shared sources survive: a second document on the same asset keeps it, while the deleted document still loses its own index and tree. Preserve `metadata.assetId`/`libraryPath` across a metadata update that omits them.
- Deletion is ownership-based, not link-based: it removes the document for every project linked to that Notebook, and the confirmation dialog says so. Unlinking a project removes only `project_knowledge_bases`; deleting a project never deletes a Notebook.
- Revalidate pending retrieval: `retain_live_source_results` filters semantic results and the keyword branch re-reads the row, so a delete committing mid-search is never served.
- Deletion is a tombstone, not a one-time clear: `DocumentIndexer` and `RefTreeService` record the deleted id (an in-flight batch or parse finishing later is deleted again and rejected); `vectorStore` tombstones the source, drops its debounced save queue and revokes a late flush. `embedding_upsert_batch` is the durable backstop and refuses a source whose `knowledge_base_documents` row is gone.
- A running ingest cannot resurrect a source: FK enforcement plus the asset→`ingest_jobs` cascade makes the late write fail. Never disable FKs or add a best-effort insert.
- The renderer index is part of the source: `lib/documentDeletion.ts` calls the Rust purge and `ragService.removeDocument`; the chat `delete_notebook` path and `undo_last` do the same. `removed === 0` is never a success.
- No new deletion tool or authority: document deletion stays a user action in the Notebook; Atlas has no document/Notebook delete tool. History, approved records, artifacts/publications and backups are retained deliberately; a restore may bring a document back.

### Project from documents and new-project workflow
- "New Project with AI → Set up from documents" creates the project AND its notebook, links them, sets `useNotebookResultStore.selectedKbId`, then lands on the Notebook page. Never navigate to `/notebook` before creating them. (§ Starting a project from documents)
- The Notebook scaffold button renders whenever the notebook has documents: linked project → "Scaffold into project"; no project → "Create project from these documents", which runs `create_project_from_documents` through `toolExecutor` (one code path for button and Atlas). `create_project_from_documents` LINKS an existing `knowledgeBaseId`; it never creates a second notebook or copies files. Guard: `scaffoldEntryPoints.test.ts`.
- New-project path from chat (§ ONE ATLAS new-project workflow): a project CREATE grant from chat follows the project-create object rule; bare `register`/`record` verbs and clause-level write families ("register the risk…", "record the decision…") resolve to the right register without losing a clause-?; `create_document` shares the artifact authority and lifecycle; Watch references are zero-padded; evidence is match-centred; retrieval labels are honest. See `docs/ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md`.

### Integrated professional file toolset
Canonical detail: `docs/ONE_ATLAS_FILE_TOOLS.md`. (§ ONE integrated professional file toolset)
- ONE worker: `scripts/files/file_tools.py` (PyMuPDF, python-docx, openpyxl, python-pptx, Pillow, Office COM). It replaced `scripts/pdf/annotate_source.py` and the `pdf_annotate_source` command; no second file worker, and `pdf_annotate_source` must not return.
- ONE native boundary: `src-tauri/src/commands/file_tools.rs` (`file_tools_execute`). It accepts a fixed operation allowlist, resolves EVERY source through `document_source_in` (project-linked Notebooks only), runs the packaged `resources/file-tools/file-tools.exe` first (Python only as a development fallback), bounds time and bytes, and returns verified bytes + facts + checks. No path, project or arbitrary script ever comes from the model.
- ONE renderer filing path: `files/fileTools.ts` writes output with `knowledgebase:writeLibraryFile`, adds the document row, reads it back, renders a PDF back through pdfjs, and links a Work Product revision with a source manifest. A refusal ends with the `wasApplied()` sentence; `claimCheck` still applies.
- Tools: `list_project_documents`, `inspect_pdf`, `annotate_pdf` (multi-page text/rect/circle/line/arrow/highlight), `create_pdf`, `merge_pdfs`, `split_pdf`, `rotate_pdf`, `compare_pdf_revisions`, `create_docx`, `edit_docx`, `export_docx_pdf`, `create_xlsx`, `edit_xlsx`, `create_pptx`, `edit_image`.
- A generated file is a later source: `document_source_in` resolves the app-owned `metadata.libraryPath`, confined to that document's own Notebook library. An uploaded source is reused by reference and never modified; the worker edits a temporary copy.
- Routing and authority: a real file request is detected in the operator's own words; grants use the tool's derived group key (`docx`, `xlsx`, `pptx`, `pdf`, `edit_docx`, …) and the single-record authority set. A file turn withholds artifact authoring tools and adds the file tools. A PDF copy of a Word deliverable is `export_docx_pdf`, not a second PDF. A compound request may produce several files in one turn.
- Provider independence: if a provider answers in prose, ONE `atlas-file-json` block is accepted by `atlasRuntime/fileIntake.ts`, validated and executed by the same tool. Prose around it, an unauthorised tool, a project/path, or missing content is refused; after one corrective attempt the app says the file was NOT produced. Guard: `professionalFileTools.test.ts`.
- Packaging: `scripts/files/build_worker.ps1` + `file_tools.spec` build the PyInstaller onedir runtime; `tauri.conf.json` includes `resources/file-tools`; `build.ps1` refuses to package without it.

## Known limitations
- Embeddings need the local Ollama `nomic-embed-text` runtime; synthetic-question generation uses the local text model and is best-effort. No live cloud embedding is used or authorised.
- New-project chat path: one create per family per turn; decisions are notes; Atlas cannot upload or attach an existing notebook; publication is approval-gated.
