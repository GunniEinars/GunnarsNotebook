# Document lifecycle, deletion and RAG invalidation

Status: **implemented, unit-proven and native-accepted in the development tree** (2026-11-05).
Baseline branch `feat/atlas-b2-project-intelligence`, HEAD
`21f0e3e3d9fa8ad317ed6107ab33eeb60ed10051`, source version `3.79.39-rc.1`. Installed production
remains `3.79.38-rc.1`; nothing was installed or pushed.

This document is the canonical description of what a Notebook document owns, what "delete"
means, and why a deleted source cannot return as active evidence. It describes the code as it
is, not an intended future architecture.

---

## 1. The real storage map

A Notebook document is **not** one row. The upload pipeline fans it out, and two different
pipelines exist depending on the format.

| Data class | Actual storage | Owner / parent | Created by | Read by | Removed by |
|---|---|---|---|---|---|
| File bytes (external) | The path the user chose (`assets.path`) | The user | Upload (text/PDF keep the original path) | `knowledgebase_get_document_content` → `resolve_asset_content` (PDF text) | **Never** by document deletion |
| File bytes (app copy) | `{app_data}/source_assets/<assetId>/<sha256>.<ext>` | The app | `write_managed_source_copy` (images) | PDF/image resolvers | The document purge (only inside `source_assets/<assetId>/`) |
| Notebook document row | `knowledge_base_documents` (`content`, `type`, `metadata`) | One Notebook | `knowledgebase_upload_file` / `knowledgebase_add_document` / `create_document` | Every KB-scoped retrieval route | The document purge |
| Notebook association | `knowledge_bases.id` on the document row; `project_knowledge_bases` for project links | Notebook | `knowledgebase_create`, `project_link_knowledge_base` | Notebook list, project library | KB delete cascades; **project unlink removes only the link** |
| Source asset row | `assets` (`type` pdf/image/**document**, `path`, `sha256`, `status`) | Document via `metadata.assetId` | `knowledgebase_upload_file` (PDF/image, and indexable text) | `chunk_search`, vision paths, `resolve_asset_*` | The purge (when no other document references it) |
| Extracted text | `asset_text` (`extracted_text`) | Asset | Ingest worker (`store_asset_text`) | `resolve_asset_content`, analysis | FK cascade on asset delete |
| Vision analysis | `asset_vision`, `asset_vision_revisions` | Asset | Ingest worker / `vision_reanalyze` | Visual evidence resolver, image inventory | FK cascade on asset delete |
| Chunks | `chunks` | Asset | Ingest worker (`store_chunks` for PDF/image, `store_text_chunks` for text sources) | `chunk_search` | FK cascade on asset delete |
| Chunk embeddings | `chunk_embeddings` | Chunk | Ingest worker | `knowledgebase_semantic_search` | FK cascade (chunk → asset) |
| Synthetic questions | `chunk_questions` | Chunk | Ingest worker | Search expansion | FK cascade |
| Question embeddings | `question_embeddings` | Question | Ingest worker | Search expansion | FK cascade |
| Ingest jobs / retry state | `ingest_jobs` | Asset | `create_job` | Ingest worker | FK cascade on asset delete |
| Doc notes (legacy) | `doc_notes` | Asset | Legacy analysis path | Legacy only | FK cascade on asset delete |
| Renderer document index | `document_embeddings` (`source` = **document id**), plus the live in-memory `vectorStore` and the `indexed_documents` localStorage list | Document | Notebook/Catch-Up renderer indexing (`ragService.indexDocument`) | `ragService.query` (local scope), reindex | Rust purge (`source = doc_id`) **and** `ragService.removeDocument` for the live copy |
| Reference-tree cache | `ref_trees` (`doc_id`) | Document | `ref_tree_save` during analysis | `ref_tree_load` | Rust purge |
| Generated document file | `{app_data}/library/<kbId>/<file>` | Notebook / artifact | `knowledgebase_write_library_file` (`create_document`, `publish_artifact`) | Library UI, downloads | Purge only when not referenced by `artifact_publications` |
| Artifact / publication record | `artifacts`, `artifact_revisions`, `artifact_publications` | Artifact | Work Product subsystem | Workspace, handover | Its own delete path; **never** by document deletion |
| Conversation history | `ai_conversations.messages` JSON | Conversation | Chat | Chat history | Clear Chat / conversation delete; **never** by document deletion |
| Confirmed project memory | `project_memory_assertions` | Project | Explicit promotion | `list_memories` | Its own path; **never** by document deletion |
| Backup | One JSON + `<name>-files/` companion | User | `export_backup` / scheduled backup | `import_backup` | Retention policy; document deletion does not touch existing backups |

There is **no full-text (FTS) index**. Keyword search is a linear scan over
`knowledge_base_documents.content` and, for the renderer index, a BM25-style score over the
persisted `document_embeddings.content_preview`. There is also **no persisted vector index for
register rows**; embeddings exist only for document chunks and for the renderer document index.

### Format support (as implemented)

| Format | Row content | `assets` row | Ingest job | Chunks/embeddings | Retrieval |
|---|---|---|---|---|---|
| PDF | Native text extracted at upload | Yes | Yes (`PDF_PREPROCESS`) | Yes (worker) | Keyword immediately; semantic when embeddings exist |
| PNG/JPEG | Placeholder until vision | Yes (managed copy) | Yes (`IMAGE_VISION`) | Chunks from vision text | Vision/analysis; not a text document |
| DOCX | Plain text extracted at upload | Yes (`document`) | Yes (`PDF_PREPROCESS` routed to the text processor) | Yes (worker) | Keyword immediately; semantic when embeddings exist |
| XLSX | All sheets extracted to text (`extract_xlsx_text`, `## Sheet` headings) | Yes (`document`) | Yes (same job) | Yes (worker) | Keyword immediately; semantic when embeddings exist |
| TXT / MD | Direct content | Yes (`document`) | Yes (same job) | Yes (worker) | Keyword immediately; semantic when embeddings exist |
| CSV/JSON/XML/HTML/SVG/code/YAML/TOML | Direct content | Yes (`document`) | Yes (same job) | Yes (worker) | Keyword immediately; semantic when embeddings exist |

Schema v45 adds `document` to the `assets` CHECK. Text formats use the SAME
`chunks`/`chunk_embeddings`/`chunk_questions`/`question_embeddings` store as a PDF, and a deleted
`document` asset cascades exactly like a PDF/image asset.

A failed DOCX/XLSX extraction stores a bracketed placeholder and gets **no** asset, so it stays
keyword-only; indexing a placeholder would put a fabricated sentence into the semantic index.
Embeddings require the local `nomic-embed-text` runtime; without it, chunks remain
keyword-searchable and the retrieval label says so.

---

## 2. What deletion means

| Operation | Meaning | Implemented by |
|---|---|---|
| **Delete a document** (Sources panel, DigestModal) | **Actual source deletion.** The source leaves the Notebook **and every project linked to that Notebook**; all source-owned derived records and indexes are invalidated. | `knowledgebase_delete_document` → `purge_one_document_in` |
| **Delete a Notebook** (Notebook page) | **Actual source deletion for every document in it**, then the Notebook row and project links. Other Notebooks are untouched. | `knowledgebase_delete` |
| **Unlink a project from a Notebook** | **Project unlink only.** The shared Notebook and its documents remain for every other linked project. | `project_unlink_knowledge_base` |
| **Delete a project** | Project rows cascade; the Notebook and its documents are **not** deleted (they may be shared or independently owned). | `project_delete` |
| **Clear Chat / delete a conversation** | Conversation history only. It does not delete documents or their index. | conversation commands |
| **Delete an artifact / Work Product** | Artifact-owned rows and its own publication; document deletion never deletes an artifact. | `artifact_delete` |

The confirmation copy now says what actually happens: the document is removed from the Notebook
and from every linked project, together with its extracted text, chunks, embeddings and search
index. There is **no "remove from this project only"** action for an already-filed document: a
document is owned by a Notebook, and projects link to that Notebook. The only project-scoped
operation is unlinking the whole Notebook.

A document is identified by `knowledge_base_documents.id`. An asset is identified by
`metadata.assetId`. Nothing in the purge resolves a source by filename.

---

## 3. The purge (one transaction, then files)

`purge_one_document_in` (`src-tauri/src/commands/knowledge.rs`) runs inside ONE
`database::with_transaction` (which takes the global SQLite mutex):

1. Read the document row (`knowledge_base_id`, `metadata`).
2. `DELETE FROM document_embeddings WHERE source = <document id>`.
3. `DELETE FROM ref_trees WHERE doc_id = <document id>`.
4. If `metadata.assetId` exists **and no other document row references that asset**
   (`json_extract(metadata,'$.assetId')`), read the asset's path/sha and
   `DELETE FROM assets` — cascading `asset_text`, `asset_vision`,
   `asset_vision_revisions`, `chunks` → `chunk_embeddings` / `chunk_questions` →
   `question_embeddings`, `ingest_jobs` and `doc_notes`.
   **A shared-reference read that cannot be evaluated is not "not shared":** the asset (and its
   bytes) is kept and the reason is reported in `fileCleanupErrors`; the document row is still
   removed, so the source is no longer retrievable.
5. Stage the managed source file for removal **only** when it sits directly inside
   `source_assets/<assetId>/` or a managed copy is found by its stored hash. An external
   original is never staged. The file must also pass a CANONICAL containment check against the
   app-owned root, so a junction/symlink planted inside the asset directory cannot redirect the
   unlink outside our storage. Containment is re-proved immediately before the unlink as well,
   so a directory swapped after the check is refused rather than followed.
6. Stage the generated-document library file only when its parent is exactly
   `library/<sanitized kb id>`, **no `artifact_publications` row references that path**, and no
   other document row records the same `metadata.libraryPath`. A failed publication/shared read
   keeps the file and reports it.
7. `DELETE FROM knowledge_base_documents WHERE id = <document id>`.

A `metadata` column that is NULL means "no source links" and deletes cleanly. Metadata that is
present but unparseable still lets the document row go, but the asset and generated file cannot
be identified, so that is reported in `fileCleanupErrors` rather than silently orphaning them.

The `assetId` / `libraryPath` provenance pair is also preserved across a
`knowledgebase_update_document` call that omits it. That command replaces metadata wholesale (the
Stage-5 writer exists because of it); preserving only these two keys stops a metadata edit from
severing the link a later delete needs, without changing ordinary update semantics.

After the commit, `apply_pending_files` unlinks the staged files and removes an empty asset
directory. A file that cannot be unlinked is returned in `fileCleanupErrors`; the database is
already authoritative, so the source is not retrievable regardless.

Deleting a Notebook applies the same per-document purge to every document in it, then deletes
the Notebook row. `project_knowledge_bases` cascades (FK) but no other Notebook is touched.

### Crash and race behaviour

* The database part is atomic: a crash cannot leave the document row without its derived rows
  or vice versa.
* Files are removed after commit. A **runtime** unlink failure is reported in
  `fileCleanupErrors`. A crash *between commit and unlink* leaves an unreachable managed file
  and no durable record that it was staged; nothing is retrievable, but the bytes remain until
  a maintenance sweep. This is a known limitation, not a claim of full erasure.
* A queued ingest job is removed by the asset cascade, so it can never be picked up.
* A **running** worker that already read the asset cannot write new chunks or embeddings:
  `chunks.asset_id`, `asset_text.asset_id` and `ingest_jobs.asset_id` are foreign keys and
  `PRAGMA foreign_keys = ON` is set on the shared connection. The insertion fails, the job
  fails, and its job row is already gone. This is proven by the Rust test
  `deleting_a_source_purges_every_derived_record_and_only_managed_bytes`.
* A retrieval already in flight is revalidated at the end: `knowledgebase_semantic_search`
  filters results through `retain_live_source_results`, and the legacy keyword branch re-reads
  `knowledge_base_documents` before returning a hit. A delete that commits mid-retrieval
  therefore cannot be served as evidence.
* A new upload after deletion gets a new document and a new asset id; nothing reuses the old
  derived rows.

---

## 4. Live renderer index

The Rust purge removes the durable `document_embeddings` rows. The renderer additionally holds
`vectorStore` in memory, an `indexed_documents` entry in localStorage, and `refTreeService`'s
in-memory tree cache with possible in-flight parses.

Deleting through the UI calls `deleteKnowledgeBaseDocument` / `deleteKnowledgeBase`
(`src/renderer/lib/documentDeletion.ts`), which invokes the Rust command and then:
`ragService.removeDocument(docId)` → `documentIndexer.removeDocument` →
`vectorStore.deleteBySource` + persisted delete + localStorage update, and
`refTreeService.evict(docId)`.

**A deletion is a tombstone, not just a one-time clear.** Three writers can outlive the delete,
and all three are closed:

* `DocumentIndexer` records deleted sources and checks the tombstone before and after its batch;
  a late `indexDocument` rejects and its batch is removed again.
* `vectorStore` keeps a debounced save queue (500 ms). `deleteBySource` tombstones the source
  FIRST, drops its queued entries, and a flush whose durable upsert landed after the delete
  issues a second `embedding_delete_by_source`. The Rust writer is the backstop:
  `embedding_upsert_batch` refuses to index a source whose `knowledge_base_documents` row no
  longer exists, so a batch from a killed process cannot resurrect the index either.
* `RefTreeService.evict` tombstones the id, and a parse that finishes afterwards does not cache
  or re-save the tree.

The chat `delete_notebook` path and `undo_last` clear the same index and tree cache. A zero-row
delete never clears or reports success.

---

## 5. What is deliberately retained

* **External originals** (the PDF a user keeps elsewhere). The app indexed a copy/reference, not
  ownership.
* **`artifact_publications`** and their library files. A formal published document is an
  independently owned artifact record and is not destroyed because its source Notebook entry
  is deleted.
* **Conversation history** containing document-derived text. It is not rewritten; it is not a
  fresh retrieval result. A model's prior conversation context is not evidence of current
  project state.
* **Independently approved tasks, RFIs, decisions, notes and confirmed project memory.** The
  deletion never scans content or titles in those registers.
* **Generated digests/project-state documents.** They remain, but
  `classifyProjectDocument` recomputes the source fingerprint; a digest whose source is gone
  becomes `superseded`, not current evidence.
* **Backups taken before the deletion.** A restore is an explicit act and may bring the
  document back; see §7.

---

## 6. Shared Notebooks and projects

A Notebook may be linked to more than one project. Deleting a **document** is ownership-based,
not link-based, so it removes the source for every linked project. That is the honest meaning of
"delete this source"; the UI says so. Deleting a **project** does not delete a Notebook.
Unlinking a project removes only `project_knowledge_bases`.

If two document rows did reference one asset (currently only possible through an API-created
`metadata.assetId`), the purge leaves the asset and its cascade intact for the surviving
document and removes only the deleted document's own `document_embeddings` / `ref_trees`.
Proven by `a_shared_asset_survives_while_the_removed_document_loses_its_own_index`.

---

## 7. Backup and restore

`backup.rs` derives coverage from `sqlite_master`. Notebook documents, assets, asset text,
chunks, questions, ref-trees and generated files are included. The derived vector tables are
**excluded** (`document_embeddings`, `chunk_embeddings`, `question_embeddings`), so a restore
cannot resurrect a stale semantic index: the restored document starts with no vectors and falls
back to keyword search until re-ingested. This is asserted by
`a_restore_may_bring_the_source_back_but_never_its_stale_vector_index`.

The fallback is now **named**: a restored document's hits carry `matchType: "keyword"` and
`knowledgebase_query.info` says keyword search over indexed chunks (or legacy keyword search over
document text). A keyword hit is never described as semantic search. There is no automatic vector
rebuild; re-processing the document is the rebuild.

The restore result reports `partial`, rejected rows, unknown tables, dangling foreign-key
references, managed-file manifest verification and credentials needing re-entry, and foreign keys
are restored on every exit path (see
[`BACKUP_RESTORE_RECOVERY.md`](BACKUP_RESTORE_RECOVERY.md)). A backup made by this build carries
`files-manifest.json`; a missing or altered managed file is reported rather than silently accepted.
An older backup without a manifest restores as "not verified".

A restore can intentionally bring back a deleted document from an older backup. That is
expected restore semantics, not resurrection by a worker. Normal deletion does **not** erase
existing backup copies and this document makes no such claim. Deleting it again removes the
restored row, its derived records and its app-owned managed copy; the restored vectors were
already absent.

---

## 8. Pre-fix orphans and remaining limits

* Documents deleted **before this correction** may still have an orphaned `assets` row with
  chunks/embeddings/vision/bytes, and their old `document_embeddings` / `ref_trees` rows and
  `indexed_documents` entries were never swept. They are unreachable from the KB-scoped
  retrieval routes (those enumerate documents), and
  `vision_reanalysis_candidates`/`vision_reanalyze` now fail closed on an asset with no document.
  The renderer's local fallback is not reached by any production caller (`ragService.query` only
  uses it for an explicit `sources` list or `allowGlobalReference`, neither of which the app
  passes for normal project chat). Raw internal IPC (`chunk_search`, `asset_get`, `ref_tree_load`)
  can still read a known orphan id; no advertised Atlas tool does. They were **not** destroyed by
  a migration: a blanket orphan sweep cannot distinguish them from an intentionally retained
  asset, and the task forbids destructive cleanup without confirmation. The bounded next task is
  [`ORPHAN_RECLAMATION_CONTRACT_PROPOSED.md`](ORPHAN_RECLAMATION_CONTRACT_PROPOSED.md) — a
  preview-first, user-confirmed maintenance action that is **not implemented**.
* There is no per-project "forget this document for Project A only" operation; the Notebook is
  the ownership boundary.
* Conversation history is retained and can still contain the deleted text. A privacy purge of
  historical derived content is a separate product policy (explicit, confirmed, and aware of
  backups). Normal deletion does not claim full erasure.
* Backup files retain the source until they age out; no automatic backup deletion was added.
* The native acceptance used a deterministic localhost model fixture, not a live provider. It
  proves the application contract, not model quality.
* Native deletion-during-ingest was not made deterministic; the FK + job-cascade guarantee is
  proven by the Rust tests against a real on-disk SQLite database, not by a timed native race.
* File-cleanup failure (permission/lock) is unit/test-reported through
  `fileCleanupErrors`; a native failure injection was not run.

---

## 9. Tests and evidence

* Rust: `commands::knowledge::document_purge_tests` — 14 tests on a real on-disk SQLite database:
  full purge (including `asset_vision_revisions`), shared asset/library, Notebook purge/isolation,
  final retrieval gate, restore/index exclusion, FK resurrection refusal, managed-vs-external byte
  handling, publication-owned library retention, fail-closed shared-check behaviour, provenance
  preservation across a metadata update, deterministic unlink failure reporting, junction escape
  refusal, NULL metadata, unparseable-metadata reporting, and a late embedding batch that cannot
  recreate a deleted source's index.
* Renderer: `src/renderer/tests/documentDeletion.test.ts` (helper contract, live-index clear,
  ref-tree eviction, honest cleanup errors, UI wiring, dev-mock parity, Rust↔TS field parity),
  `deleteIntegrityInventory.test.ts` (report contract and every delete surface),
  `documentIndexerDeletionTombstone.test.ts` (an in-flight index cannot outlive a delete),
  `refTreeDeletionEviction.test.ts` (an in-flight parse cannot repopulate the cache), `vectorStoreDeletionQueue.test.ts` (a debounced save or in-flight upsert cannot re-index a deleted source),
  `stage6GeneratedProjectDocs.test.ts` (a superseded digest is not current evidence).
* Native: `.e2e-tauri/document-deletion-lifecycle.mjs` — **79/79**, isolated data root,
  changed-source unbundled binary. PNG/DOCX/XLSX/MD/PDF uploads, real Sources-panel deletion of
  four formats, 0 rows for document/asset/extracted text/vision/revisions/chunks/embeddings/
  questions/jobs/index/ref-tree/doc-notes, managed PNG copy removed, external PDF and PNG
  originals retained, Project B document + approved task intact, retained sources still answer,
  no retrieval or citation after deletion, no resurrection across a restart, no cloud generation
  during deletion, proactive monitoring OFF, and the production root byte-identical. It also
  drives **whole-Notebook deletion through the real UI** (with a prior project unlink), a **shared
  asset** across two documents, **invalid deletes returning `removed: 0`**, and a **legacy-style
  orphan asset** that the image inventory does not offer and re-analysis refuses.
* Native lifecycle regression: `.e2e-tauri/lifecycle-ui.mjs` — frozen/closed authority and
  reopen still pass on the same binary.
* Independent second-context review: `docs/acceptance-evidence/2026-11-05-document-deletion-lifecycle/REPORT.md`
  §4a (findings and corrections).

Evidence: `docs/acceptance-evidence/2026-11-05-document-deletion-lifecycle/`.
