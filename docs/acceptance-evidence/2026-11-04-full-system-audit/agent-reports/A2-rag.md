# A2 — RAG, ingestion and document intelligence (read-only source audit)

**Agent:** A2 · **Method:** source inspection at frozen HEAD. No build/native run.
**Lead-Architect spot-check:** A2-F1 (ingest skipped for text types) and A2-F2
(explicit KB id not project-checked) re-read and confirmed in
`commands/knowledge.rs:1189-1207` and `toolExecutor.ts:8142-8162`.

## End-to-end path (verified)

Upload → `knowledgebase_upload_file` (`commands/knowledge.rs:684`) classifies by
extension (`:940-1000`), extracts text synchronously (`:1003-1063`), creates an
asset only for `pdf|image` (`:1070-1074`), inserts the document row
(`:1156-1185`), then queues an ingest job **only** for pdf/image (`:1193-1207`).
Worker (`ingest_worker.rs`) resets interrupted jobs, polls queued, retries 3×,
then marks failed. PDF (`:416-551`): text → OCR fallback (<100 chars) →
`sync_document_content` → `chunk_text(600)` → `store_chunks` → per-chunk
embedding → synthetic questions → asset `searchable`. Image (`:553-743`) mirrors
with vision caption.

Query → `knowledgebase_query` (`knowledge.rs:1268`) →
`knowledgebase_semantic_search` (`:2780`) → cosine on `chunk_embeddings` +
1.1× boosted `question_embeddings`, threshold 0.30 (`:2836`, `:2885`), sort
`as_f64` (`:2914-2919`); legacy keyword fallback only when semantic empty
(`:1308-1341`). Renderer: `ragService.query` → fail-closed `resolveKbScope`
(`kbScope.ts:96-141`) → semantic search (`ragService.ts:350-388`) → prompt.

## Capability matrix

| Input | Text | Chunk+embed | Retrieval |
|---|---|---|---|
| PDF (text) | lopdf | YES | semantic |
| PDF (scanned) | JPEG OCR ≤20, 300 s | CONDITIONAL | semantic/keyword |
| DOCX | yes | **NO** | keyword only |
| XLSX/XLS | all sheets | **NO** | keyword only |
| MD/TXT/CSV/JSON/HTML/code | yes | **NO** | keyword only |
| png/jpg/gif/webp/bmp/tiff | vision | YES | semantic |
| SVG | raw | **NO** | keyword only |
| ppt/odt/rtf/dwg/archive | placeholder | **NO** | placeholder keyword |

## Findings

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A2-F1 | P2 | **VERIFIED (source, Lead spot-check)** | Only PDF and images are chunked+embedded. DOCX/XLSX/MD/TXT/CSV are keyword-only (documented for XLSX; DOCX/MD share the gap). | `knowledge.rs:1189-1207` |
| A2-F2 | P2 | **VERIFIED (source)** | `search_knowledge_base` accepts an explicit `knowledgeBaseId` with no project-membership check; `list_knowledge_bases` returns every KB. Automatic RAG is scoped; the explicit tool path is not. | `toolExecutor.ts:8142-8162`, `:8375-8389` |
| A2-F3 | P2 | VERIFIED (source) | Backup excludes `chunk_embeddings`/`question_embeddings` as "rebuilt by re-indexing", but no Rust re-embed job exists; after restore semantic search is empty and silently falls back to keyword. | `backup.rs:44-55`, `documentIndexer.ts:477-513`, `knowledge.rs:1299-1305` |
| A2-F4 | P2 | VERIFIED (source) | A partially embedded document is marked `searchable`; per-chunk embedding failures are logged and skipped; a dimension change silently scores 0.0. | `ingest_worker.rs:514-526`, `:719-723`, `knowledge.rs:2756-2767` |
| A2-F5 | P2 | SUSPECTED | `chunk_text` splits on blank lines; PDF extraction emits single newlines, so a line-broken PDF can collapse to one oversized chunk and lose overlap. Needs a real-PDF fixture. | `ingest_worker.rs:1719-1731`, `:1809-1812`, `:1414-1421` |
| A2-F6 | P2 | VERIFIED (source) | A failed extraction still stamps `metadata.modality="native_text"`, which maps to epistemic `observed`; a failure can read as observed native text. | `knowledge.rs:1153-1154`, `:1012-1045`, `:1176-1180`, `documentClass.ts:196-200` |
| A2-F7 | P2 | VERIFIED (source) | Deleting a document leaves asset, chunks, embeddings, questions, vision text and source bytes (asset cascade only). Unreachable from query, but retained (storage/privacy). | `knowledge.rs:1260-1265`, `database.rs:1163-1238` |
| A2-F8 | P2 | VERIFIED (source) | A failed ingest is invisible: `ingest_job_list` returns only queued/running/paused, and the document was already stamped `completed` at upload. | `knowledge.rs:2097-2103`, `:1169`, `JobProgressPanel.tsx:108-111` |
| A2-F9 | P2 | VERIFIED (source) | Document grounding is prompt-only; `[id:…]` resolves communications only; `claimCheck` covers write claims, not document citations. A title can be named without quoting a passage. | `agentController.ts:3664-3748`, `AtlasSourceLinks.tsx:40-44` |
| A2-F10 | P3 | VERIFIED (source) | Question-generation bound uses `chunk_text.get(..900)`, which returns `None` on an Icelandic char boundary and falls back to the whole chunk. | `ingest_worker.rs:2194-2201` |
| A2-F11 | P3 | VERIFIED (source) | Embeddings are one-per-chunk, not batched, despite a batch-capable endpoint. | `ingest_worker.rs:1848-1855`, `inference_backend.rs:205-224` |
| A2-F12 | P3 | SUSPECTED | `knowledgebase_update_document` omitting metadata writes `{}`, dropping `assetId`/`modality`; current callers merge, so reachability unproven. | `knowledge.rs:290-308` |
| A2-F13 | P3 | VERIFIED (source) | Semantic-search lock timeout silently returns `[]` (keyword fallback); `info`/`usedSemanticSearch` is ignored by the tool handler. | `knowledge.rs:2686-2739`, `toolExecutor.ts:8218-8322` |
| A2-F14 | P3 | VERIFIED (source) | Dead duplicate `_extract_xlsx_text_local` still reads only sheet1. `#[allow(dead_code)]`, uncalled. | `knowledge.rs:718-900` |

## Documented claims verified in source

Multi-sheet XLSX and real sheet names; rich-text `<si>` run joining; inline
strings/column fidelity/entity decode; `truncate_chars` cap; `DOCUMENT_CONTENT_SYNC_SQL`;
`as_f64` comparator; ingest worker has no XLSX job type. XLSX is documented;
DOCX sharing the same outcome is not.

## Not verified (needs execution)

Live retrieval quality on Icelandic sources; lopdf line structure (A2-F5);
restore→empty-vector consequence; cloud vision routing per provider; tiff/svg
routing; production vector dimension consistency; whether any UI calls
`update_document` without metadata.

## Classification

RAG is **IMPLEMENTED + INTEGRATED** for PDF/image; **PARTIAL** for text-office
formats (keyword only); **PARTIAL** for citation verification (supplied, not
app-verified); **PARTIAL** for failure visibility.
