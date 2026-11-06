# ONE ATLAS — unified text semantic retrieval (Part B)

- **Date:** 2026-11-06
- **Verdict:** **UNIFIED TEXT SEMANTIC RETRIEVAL ACCEPTED** (builder acceptance)
- **Scope:** extend the EXISTING Notebook RAG pipeline so text-extractable sources are chunked and
  embedded exactly like a PDF. No second parser, no second vector store, no new agent, no cloud
  embedding.
- **Baseline:** Part A is committed at `acf442c921b974ae54bda71e8aed55b9ef9af83b` (tree
  `34b8ce00d971cc0ef0f206b2d04f2bddbe36c3ee`). Part B is **uncommitted** in the working tree.
- **Production:** untouched. Installed `3.79.39-rc.1`, SQLite **44**. No installer, install,
  version bump, push or production database write. Schema **v45** exists only in the changed source
  and the isolated test database.

## 1. Binary used

`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`

- Unbundled release build (`npx tauri build --target x86_64-pc-windows-gnu --no-bundle`).
- SHA-256 `FA26BA4B026D98199EAE1455352BE33D6D9ED550A998267ECDD9FEF05156CABB`.
- Isolated data root + WebView2 profile; the production database/profile/schema were not opened
  for writing. The harness checks the production root afterwards.

## 2. Actual per-format capability (native, real SQLite rows)

Source: `document-deletion-native.json` → `indexing`, `ingest`, `before`.

| Format | Extracted | Assets row | Ingest job | Chunks | Vectors | Keyword | Semantic |
|---|---|---|---|---|---|---|---|
| PDF | native text | `pdf` | `PDF_PREPROCESS` | 1 | 1 × 768-d | yes | yes |
| Markdown | direct | `document` | `PDF_PREPROCESS` → text processor | 1 | 1 × 768-d | yes | yes |
| TXT | direct | `document` | same | 1 | 1 × 768-d | yes | yes |
| DOCX | native text | `document` | same | 1 | 1 × 768-d | yes | yes |
| XLSX (one sheet) | `## Deilt á hús` + rows | `document` | same | 1 | 1 × 768-d | yes | yes |
| Retained MD | direct | `document` | same | 1 | 1 × 768-d | yes | yes |
| PNG | OCR/vision path | `image` | `IMAGE_PREPROCESS` | image path | — | — | — |

Every text vector was recorded as `nomic-embed-text:latest`, **768 dimensions**, through the real
local Ollama runtime. No fixture vector was inserted for these rows. The harness also seeds the
renderer-side `document_embeddings` separately; those are labelled and are not evidence of model
quality.

## 3. Retrieval evidence

All queries went through `knowledgebase_query`, the same IPC route `search_knowledge_base` uses.

| Check | Result |
|---|---|
| PDF-only unique statement | found before deletion; absent after PDF deletion |
| Markdown-only unique statement | found before deletion; absent after MD deletion |
| DOCX-only unique statement | found before deletion; absent after DOCX deletion |
| TXT-only unique statement | found before deletion; still found after unrelated deletions and after restart |
| XLSX numeric requirement (`8%` contingency) | returned from the spreadsheet |
| Cross-format contradiction | one query returned BOTH `2027-06-15` (MD) and `2027-07-01` (DOCX) |
| Paraphrase with no shared keywords | **real semantic hits**, `matchType: "semantic"`, scores 0.417–0.586 |
| Cross-notebook query | 0 results from another notebook's assets (source ids checked) |
| Keyword-only path | still labelled `keyword` / `legacy_document`; never reported as semantic |
| Deleted source | never returned, including after restart |

A semantic query for a nonsense token can still return OTHER retained chunks that are merely near
it (the existing 0.30 cosine floor). The verified contract is source correctness: no deleted asset
id and no deleted text ever appears; not that an irrelevant query returns zero.

## 4. Deletion and restart (mandatory)

After deleting the PDF, DOCX, XLSX, Markdown and PNG through the REAL Sources UI:

- `documents`, `assets`, `chunksForDeleted`, `embeddingsForDeleted`, `assetTextForDeleted`,
  `ingestJobsForDeleted`, `document_embeddings` and `ref_trees` for those sources were **0**.
- The retained Markdown and TXT kept their documents, chunks and vectors and still answered.
- An evidence-grounded task plan (requested from the project documents) proposed one task and
  wrote nothing; saying "Create them." created exactly one task. Re-reading the project's task
  table proved the plan itself added zero rows and the approval added one.
- Another project's documents/task/link were unchanged; cross-notebook evidence was excluded.
- Process restart: `restart-no-resurrection` counts were identical before/after; deleted phrases
  leaked 0 rows; retained MD/TXT still answered.
- A shared asset survived the first document's deletion and was removed with the last reference.
- Whole-Notebook deletion removed the rows, documents, assets, index and links, and kept other
  notebooks.
- A legacy-style orphan asset was not offered as an image candidate, could not be re-analysed and
  was not retrievable.
- Production data root and production WebView2 profile were byte-identical before/after.

**111 assertions passed, 0 failed.**

## 4a. Real-database migration drill (a COPY, never the original)

The production database was copied (read-only source) to a disposable `*-copy*.db`, migrated by
the real `init_database`, and checked:

- `[Database] Schema v45 migration complete (assets.type admits text documents)`.
- `projects` 2 rows, `communications` 137, `tasks` 100, `rfis` 36 — all **unchanged**.
- `assistant_open_loops` 7 rows and `assistant_alias` 0 rows still present.
- `[migration-drill] PASS — real database migrated in place, nothing lost`.

The original production file's SHA-256 is unchanged (`6633671A…48CA`, 57,737,216 bytes) and the
disposable copies were deleted afterwards. No production row was written.

## 5. Exact changes

- `src-tauri/src/database.rs`: schema **v45**. Base `assets` CHECK includes `document`; existing
  databases run a transactional table rebuild (rows, six child FK references, three indexes
  preserved; FKs restored on every exit; `pragma_foreign_key_check` empty before COMMIT).
- `src-tauri/src/commands/knowledge.rs`: one shared `TEXT_INDEXABLE_EXTENSIONS` list;
  `text_extraction_ok` guard (a placeholder is never indexed); indexable text gets a `document`
  asset and the same `PDF_PREPROCESS` job; non-extractable text stays keyword-only.
- `src-tauri/src/ingest_worker.rs`: `process_text_document` reads the text already stored on the
  document, stores `asset_text`, chunks with the existing `chunk_text`, embeds with the existing
  local model, and generates the existing synthetic questions. `store_text_chunks` checks a live
  document and writes inside one `BEGIN IMMEDIATE` transaction; every vector write re-checks the
  source. `section_title` is derived from a real Markdown/`## Sheet` heading.
- `.e2e-tauri/document-deletion-lifecycle.mjs`: extended with TXT, per-format chunk/vector/model
  assertions, cross-format contradiction, spreadsheet number, paraphrase, cross-notebook isolation,
  deleted-asset row counts and source-correct after/restart checks. Evidence now writes to this
  directory; the historical 2026-11-05 evidence is preserved unchanged.

## 6. Gates

- Rust full suite (`--bin gunnars-notebook -- --skip export_bindings --test-threads=1`):
  **801 passed / 0 failed / 12 ignored**.
- New Rust tests: text-index **6/6**, v45 migration **1/1**.
- `npx tsc --noEmit`: **0 errors**.
- Source encoding + i18n discipline: **10/10**.
- Full renderer: **9,337 passed / 1 failed / 25 skipped**. The one failure is the pre-existing
  `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52 U+000C`
  historical control character; it was deliberately not rewritten to force a green suite.
- Native: **111/111** on the binary above.

## 7. Limitations

- Embeddings require the local Ollama `nomic-embed-text` runtime. Without it, chunks remain
  keyword-searchable and the label says keyword; no fake vector and no semantic claim.
- Synthetic-question generation uses the local text model and is best-effort.
- A failed DOCX/XLSX extraction stores a placeholder and is NOT indexed; it remains keyword-only.
- The legacy binary `.doc` format is not extracted by the current DOCX parser; keyword-only.
- A low-relevance query may return a semantically near chunk (existing 0.30 floor). Source
  correctness is guaranteed; general relevance tuning is a separate iteration.
- No cloud embedding is used or authorised.
- The native harness uses a deterministic fixture chat model for the Atlas turn; the embeddings
  and SQLite rows are real local-runtime evidence, not a live-model-quality claim.

## 8. Files

- `document-deletion-native.json` — full run report (per-format indexing, retrieval, deletion,
  restart, production-untouched).
- `sources-after-deletion.png` — the Sources panel after the real UI deletions.
- Historical 2026-11-05 evidence remains at
  `docs/acceptance-evidence/2026-11-05-document-deletion-lifecycle/`.

## 9. Part A adversarial review corrections (2026-11-06)

This increment was reviewed against the production code, not only its own report. Two defects
were reproduced and corrected before closeout; both are now guarded.

1. **Telegram DOCX would have indexed a placeholder.** `process_pdf` routed to the text processor
   when `asset.asset_type == "document"` **or the file name had a text extension**. Telegram stores
   a DOCX/TXT as a `pdf` asset whose `knowledge_base_documents.content` is only a `[File: …]` or
   caption placeholder (it never extracts the file at upload). The name-based branch therefore sent
   a Telegram DOCX to `process_text_document`, which would have chunked/embedded the placeholder
   instead of the real Word text, regressing the existing DOCX extraction path. Routing is now by
   asset TYPE only; a Telegram DOCX keeps `process_pdf`'s real DOCX extractor. Guard:
   `ingest_worker::text_index_tests::only_a_document_asset_uses_the_text_processor` (non-vacuous:
   it asserts the old name rule DID match `scope.docx` while the new rule does not).
2. **A pre-existing unrelated FK violation could permanently block v45.** The post-rebuild
   `pragma_foreign_key_check` counted violations across the WHOLE database. A restore deliberately
   reports dangling rows rather than hiding them; on such a database v45 would fail and retry on
   every launch forever. The check is now scoped to the six tables that reference `assets`.
3. **A failed rebuild could stamp v45.** The error arm used `advance_or_retry`, whose
   "already exists" tolerance is correct for additive migrations but not for a transactional table
   REBUILD: a rolled-back rebuild must never advance. The v45 error arm now logs and stops without
   stamping. Guards: `v45_is_not_blocked_by_a_preexisting_violation_outside_the_asset_graph` and
   `a_failed_rebuild_does_not_stamp_v45_or_lose_the_old_table`.

Migration baseline was re-proven independently on a **copy** of the 57,737,216-byte production
database (SHA-256 `6633671ABF4EA87704877D1895866115E4BA52ADF2A40EF32B7DB1440B2848CA`, captured
read-only, schema 44): 110 assets (47 image / 63 pdf), 96 `asset_text`, 371 chunks, 371 chunk
vectors, 1,839 questions/embeddings, 0 FK violations, `integrity_check` ok. After the real
`init_database`: schema 45, the same 110 assets and every child count unchanged, three indexes and
the primary key preserved, 0 FK violations, a `document` asset inserts, and deleting it cascades
its chunk and vector to 0. The production file was not modified.

The full native mixed-document workflow was then re-run against the corrected binary
(SHA-256 `FA26BA4B026D98199EAE1455352BE33D6D9ED550A998267ECDD9FEF05156CABB`):
**111 assertions passed, 0 failed**, and the production data root and WebView2 profile were
byte-identical before and after (digests `14f36c8d…` and `c52b1d62…`). The JSON in this folder is
that run.
