# Document deletion & RAG lifecycle integrity — acceptance report

Date: 2026-11-05
Branch: `feat/atlas-b2-project-intelligence`
HEAD / tree at start: `21f0e3e3d9fa8ad317ed6107ab33eeb60ed10051` /
`c993b041ef67f63a1fc114db28e4a921b3a95780`
Source version: `3.79.39-rc.1`
Installed production: `3.79.38-rc.1` (not launched, not modified)
Status: **uncommitted; no installer, no installation, no push**

---

## 1. What was wrong

The full-system audit's **P2-19** (A2-F7) was confirmed in source and in the built app:
`knowledgebase_delete_document` executed a single row delete on `knowledge_base_documents`.
Everything the source owned remained:

* the `assets` row and its cascade — `asset_text`, `asset_vision`/revisions, `chunks`,
  `chunk_embeddings`, `chunk_questions`, `question_embeddings`, `ingest_jobs`, `doc_notes`;
* the app-owned image copy under `source_assets/<assetId>/`;
* `document_embeddings` keyed by the **document** id (the renderer's live vector index);
* `ref_trees` keyed by the document id;
* a queued or running ingest job that could still rebuild chunks after the document row was gone.

`knowledgebase_delete` (whole Notebook) had the same defect for every document in it. The
renderer also kept the deleted document in its in-memory `vectorStore` and `indexed_documents`
for the rest of the session. The visual image inventory listed assets whose document no longer
existed.

The KB-scoped retrieval routes enumerate `knowledge_base_documents`, so most stale rows were not
returned after the row delete — but they were still present, still listable through the image
inventory, still rebuildable by a job, and still a privacy/storage defect. That is the defect
this increment closes.

---

## 2. The correction

See `docs/DOCUMENT_LIFECYCLE_AND_DELETION.md` for the canonical description. In summary:

* `knowledgebase_delete_document` and `knowledgebase_delete` run one `with_transaction` purge:
  document row + `document_embeddings` + `ref_trees` + (when not shared) the asset and all its
  cascading derived rows; then remove app-owned files only.
* `apply_pending_files` removes a managed copy inside `source_assets/<assetId>/` (or a managed
  copy found by hash) and an unreferenced `library/<kbId>/` file; it never removes an external
  original and never removes a library file referenced by `artifact_publications`.
* A shared asset survives while another document references it; the deleted document still loses
  its own index and tree.
* Both `knowledgebase_semantic_search` result paths revalidate sources at the end
  (`retain_live_source_results`), and the legacy keyword branch re-reads the row before returning
  a hit.
* `vision_reanalysis_candidates` requires a live document, and `vision_reanalyze` refuses an
  asset with no document (including pre-fix orphans).
* `src/renderer/lib/documentDeletion.ts` is the one UI deletion path and clears the live
  `vectorStore` / `document_embeddings` / `indexed_documents`; the chat `delete_notebook` path
  and `undo_last` do the same. The response reports `removed`, counts and
  `fileCleanupErrors`; `0` is never a success and a file failure is surfaced.
* No schema migration. No new executor, agent, router, memory store, consent path or deletion
  authority.

---

## 3. Native acceptance

Harness: `.e2e-tauri/document-deletion-lifecycle.mjs`
Report: `document-deletion-native.json` (this directory)
Verdict: **DOCUMENT DELETION NATIVE ACCEPTANCE PASSED — 79 assertions, 0 failures**
Duration: 2026-11-05T17:25:31Z → 17:26:27Z

Binary (unbundled changed-source release build):

| Item | Value |
|---|---|
| Path | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Bytes | 28,555,700 |
| SHA-256 | `C895C60CC842CCD00860F5BF1244ED24CAFFA9FCF17612885F1BC66E28D45AB9` |
| FileVersion / ProductVersion | `3.79.39-rc.1` / `3.79.39-rc.1` |
| Build | `npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu` (frontend `npm run build` from the same source) |

Environment: isolated `GUNNARS_DATA_DIR` under `%TEMP%`, deterministic localhost model fixture
(`127.0.0.1:18131`), WebView2 profile lock, no production data or credential. The harness
records a before/after metadata digest of the production roots:
`dataChanged: false`, `localChanged: false`.

### Synthetic fixture and exact counts

Two projects (`Deletion Fixture Alpha`, `Deletion Fixture Bravo`), two Notebooks linked one to
each, and one independently approved task in Project B. Uploads through the real
`dialog_parse_and_upload_file` path:

| Document | Format | Extracted chars | Asset | Index before delete |
|---|---|---:|---|---|
| `source.pdf` | PDF | 49 | `assets` pdf row | chunks + chunk embedding present; keyword + semantic hit |
| `source.docx` | DOCX | 38 | none (keyword-only) | keyword hit |
| `source.xlsx` | XLSX | 75 | none (keyword-only) | keyword hit |
| `source.md` | MD | 47 | none | keyword hit |
| `retained.md` | MD | 51 | none | retained |
| `source.png` | PNG | 178 (vision placeholder) | managed image copy | asset only |
| Project B `project-b.md` | MD | — | none | retained |

The renderer index was seeded through the real IPC commands (`embedding_upsert_batch`,
`ref_tree_save`) for four documents, because the harness uploads through IPC rather than the
renderer's file-input path; those are the exact rows `ragService.indexDocument` writes.

Retrieval before deletion (`knowledgebase_query`, the same command `search_knowledge_base`
calls) returned 1 result for each of PDF/DOCX/XLSX/MD/retained and Project B. A real Atlas turn
on Project A called `search_knowledge_base`; the app's own result message reported
`Found 1 matching document(s) … using semantic chunk search`, and the pre-deletion result body
contained the unique statement.

Deletion through the real Sources panel control (`data-testid="notebook-delete-document"` and
the real AlertDialog): PDF, DOCX, XLSX and PNG.

Rows after deletion (read-only SQLite while the app held it):

| Table / relation | Count |
|---|---:|
| deleted `knowledge_base_documents` rows | **0** |
| deleted `assets` rows (pdf + png) | **0** |
| `chunks` for those assets | **0** |
| `ingest_jobs` for those assets | **0** |
| `asset_text` for those assets | **0** |
| `asset_vision` / `asset_vision_revisions` for those assets | **0** |
| orphaned `chunk_questions` | **0** |
| orphaned `question_embeddings` | **0** |
| `doc_notes` for those assets | **0** |
| `document_embeddings` for those document ids | **0** |
| `ref_trees` for those document ids | **0** |
| retained documents in Notebook A | **2** (`source.md`, `retained.md`) |
| retained renderer embedding | **1** (`retained.md`) |
| Project B documents | **1** |
| Project B Notebook link | **1** |
| Project B approved task | **1** |
| managed PNG copy | **removed** |
| external PDF original | **present** |
| uploaded PNG original | **present** |

Retrieval after deletion returned **0** for PDF/DOCX/XLSX and for the deleted image question;
retained MD, retained `.md` and Project B still returned 1. A fresh, cleared Atlas conversation
asked for the deleted statement and answered
`I couldn't find any documents matching "…" in the selected notebooks.` No provider request in
that turn contained the deleted document (`atlas-retrieval-after-deletion`).

There were no provider/streaming requests during the four deletions (`delete-no-model-call`),
proactive monitoring was off (`autonomousAgentEnabled=false`, inbox/calendar watchers false),
and no background request occurred while idle for 3.5 s.

After a full process restart on the same database: documents 3, assets 0, jobs 0 (identical);
the deleted PDF/DOCX/XLSX statements returned 0, the retained statement returned 1. Project B
read-only access (`project_get`, `knowledgebase_list_documents`) still worked.

Screenshot: `sources-after-deletion.png`.

### Additional native cases (second-context pass, 2026-11-05)

Sixteen assertions were added after the first acceptance, driving the paths the 63-check run
did not cover. All sixteen pass on the binary above:

* **Whole-Notebook deletion through the REAL UI.** A third Notebook with DOCX + MD + PNG, two
  seeded renderer index rows and two project links. Project B was first unlinked through
  `project_unlink_knowledge_base` — the Notebook, its documents and its other link survived. The
  Notebook was then deleted through `data-testid="notebook-delete-kb"` and the real AlertDialog:
  Notebook row 0, documents 0, the PNG `assets` row and managed copy gone, both
  `document_embeddings` and both `ref_trees` rows 0, both project links 0, and the other
  Notebooks (2 and 1 documents) plus the approved Project B task unchanged.
* **Shared asset.** Two documents referencing one uploaded PNG asset (the second created through
  `knowledgebase_add_document` with the same `metadata.assetId`). Deleting the first kept the
  asset, the managed copy and the surviving document; deleting the last removed the asset and the
  managed copy (`removed: 1`).
* **Invalid delete is not success.** `knowledgebase_delete_document` and `knowledgebase_delete`
  with an unknown UUID both return `removed: 0` and change nothing.
* **Legacy-style orphan is not a source.** An `asset_create` image with no document is absent
  from `vision_reanalysis_candidates`, `vision_reanalyze` refuses it with "not a document
  source", and `knowledgebase_query` returns 0 results for it.

---

## 4. Regression gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Changed-file ESLint (`documentDeletion.ts`, `Notebook.tsx`, `DigestModal.tsx`, indexer, ref-tree, executor, mock, tests) | 0 errors (standing `no-explicit-any` warnings only) |
| Rust full suite `cargo test -- --skip export_bindings --test-threads=1` | **768 passed / 0 failed / 11 ignored** |
| Focused Rust `document_purge_tests` | 14/14 |
| Full renderer suite `npx vitest run` | **9,222 passed / 1 failed / 25 skipped** (562 files) |
| Focused renderer (deletion, vector-store queue, index tombstone, ref-tree eviction, inventory, generated docs, notebook context, project isolation, lifecycle authority, encoding, i18n) | 111/111 |
| `sourceEncoding` / `i18nDiscipline` | included above, pass |
| Native lifecycle regression `.e2e-tauri/lifecycle-ui.mjs` | PASS — freeze/reactivate/close/reopen through the real controls, Atlas refused on Frozen/Closed, applied once when Active |
| Version consistency | `3.79.39-rc.1` across all five owners |
| Production root | byte-identical (native report `production-untouched`) |

The one full-suite failure is the **pre-existing historical** `U+000C` control character in
`docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52` (the tracked
`markdownIntegrity` failure documented in the repository memory). It is unrelated to this
change and was **not** edited to make the suite green.

---

## 4a. Adversarial review (fresh context) and corrections

A separate reviewer inspected the uncommitted diff at ~13:30 and ran focused unit/Rust gates. It
found no proven functional blocker in the exercised deletion paths and raised the following,
all of which were corrected before the final build:

| Finding | Classification | Correction |
|---|---|---|
| A late renderer `indexDocument` could re-insert `document_embeddings` after the delete (fire-and-forget upload indexing). | **Confirmed and fixed** | `DocumentIndexer` records a per-session deletion tombstone; `indexDocument` checks before and after `addBatch`; a late batch is deleted again and the call rejects. Test: `documentIndexerDeletionTombstone.test.ts` (3 cases). |
| The in-memory `RefTreeService` cache and an in-flight parse were not evicted. | **Confirmed and fixed** | `RefTreeService.evict` tombstones the id; a late parse does not cache or re-save; `documentDeletion.ts` evicts the tree. Test: `refTreeDeletionEviction.test.ts` (2 cases). |
| Three shared/published checks used `.unwrap_or(0)`, treating a failed read as "not shared". | **Confirmed and fixed** | A failed shared-reference read keeps the asset and reports it; publication/shared-library check failures keep the file and report it. The document row still goes. Test: `an_unevaluable_shared_source_check_keeps_the_asset_and_reports_it`. |
| The chat `delete_notebook` `afterDelete` swallowed index-cleanup failures. | **Confirmed and fixed** | It now throws; `deleteRegisterTarget` records `cleanupErrors` on the result. |
| The legacy no-`undoData` undo branch bypassed the helper. | **Confirmed and fixed** | Both undo branches call `deleteKnowledgeBase`. |
| File containment was lexical, so a junction/symlink inside an asset/library directory could redirect an unlink. | **Confirmed and fixed** | `file_is_inside_root` canonicalizes the file and root and requires containment; a miss is a refusal (the file is kept). |
| A metadata update could sever `metadata.assetId` / `libraryPath`, orphaning the source. | **Confirmed and fixed** | `knowledgebase_update_document` preserves exactly those two provenance keys when the incoming blob omits them. Test: `a_metadata_update_cannot_sever_the_source_link_a_later_delete_needs`. |
| The doc said a crash-between-commit-and-unlink is "reported on the next attempt". | **Confirmed and fixed (documentation)** | The doc now states the truth: the bytes remain unreachable and no durable record is kept. |
| `ipc.knowledgebase.delete` was typed `number` while the command returns a report. | **Confirmed and fixed** | Typed as `{ removed, fileCleanupErrors }`. |
| TS report interfaces were hand-mirrored. | **Confirmed and fixed (guard)** | `documentDeletion.test.ts` parses both Rust structs and TS interfaces and fails on drift. |
| Harness claimed more orphan tables than it asserted. | **Confirmed and fixed** | Native report now checks `asset_text`, `asset_vision`, `asset_vision_revisions`, orphaned `chunk_questions`/`question_embeddings` and `doc_notes`. |
| Native evidence predated the final tree. | **Confirmed and fixed** | Rebuilt after every source change; the final 79/79 run is on the binary whose SHA-256 is recorded above. |

The reviewer also classified the following as **documented limitations**, not defects: pre-fix
orphaned rows, the crash cleanup window, raw internal IPC reachability of a known orphan id,
no native whole-Notebook/chat/undo/tombstone race, the fake-model fixture, and no native
file-unlink failure injection. It did not test a real delete-during-ingest race, a symlink/junction
escape, or a legacy backup containing vector tables. No release blocker remains in the deletion
paths after these corrections.

### 4b. Second-context review (2026-11-05) — reproduced defects corrected

A fresh pass re-read the implementation and re-ran the gates rather than trusting §4a. It found
one weak test and four narrow correctness gaps, all corrected before the final build:

| Finding | Classification | Correction |
|---|---|---|
| The publication-retention assertion in `deleting_a_source_purges_every_derived_record_and_only_managed_bytes` purged a document whose `libraryPath` was NOT the published file, so the rule was never exercised. | **Confirmed test gap** | New `a_purge_never_removes_a_library_file_a_publication_owns` purges the document that RECORDS the published path and asserts the file survives with `files_removed == 0`. |
| Containment was checked at staging time only; a directory swapped for a junction between staging and the post-commit unlink could redirect the removal. | **Confirmed (TOCTOU)** | `PendingFile` carries the app-owned root and `apply_pending_files` re-proves containment immediately before every unlink; a miss is a refusal, not a removal. |
| `purge_one_document_in` read `metadata` as a non-null `String`; a NULL metadata column failed the whole delete and rolled back. | **Confirmed** | Read as `Option<String>`; NULL is treated as "no source links" and deletes cleanly (test `a_null_metadata_document_still_deletes_cleanly`). |
| Unparseable metadata silently left the asset/bytes behind with no report. | **Confirmed** | It is reported in `fileCleanupErrors` and the document still goes (test `unparseable_document_metadata_is_reported_not_silently_orphaned`). |
| `mockElectron.ts` still returned `true` / `1` for the two delete commands, so browser-mode UI would read `removed` as 0 and report a successful deletion as a failure. | **Confirmed contract drift** | Both mock handlers return the same purge-report shape and accept `{ id }` or a bare id; asserted in `documentDeletion.test.ts`. |
| Whole-Notebook deletion, shared assets, invalid deletes and legacy-orphan inventory had no native coverage. | **Confirmed coverage gap** | 16 native assertions added (above). |
| `vectorStore`'s 500 ms debounced save queue was not cleared by `deleteBySource`, and a flush already in flight was not revoked — either could write the deleted source's embeddings to SQLite AFTER the purge, to be reloaded at the next startup. | **Confirmed (headline claim)** | `vectorStore` tombstones the source first, drops queued entries, and re-deletes a flush that landed after the delete; `embedding_upsert_batch` now refuses any source with no live document, which also covers a killed process. `vectorStoreDeletionQueue.test.ts` (3 cases) and Rust `a_late_embedding_batch_cannot_recreate_a_deleted_sources_index`. |
| The cleanup toast said "a stored file could not be removed", but `fileCleanupErrors` also carries index/structure-cache failures. | **Confirmed wording** | Both locales now say "some cleanup did not complete", which is true for every cause. |
| A malformed `metadata` value makes `json_extract` raise, so one corrupt row could break the image inventory and degrade semantic retrieval to keyword search. | **Confirmed robustness** | The read paths (`vision_reanalysis_candidates`, `live_source_assets_in`) guard with `json_valid`; the purge's shared/library checks deliberately still FAIL CLOSED (keep the asset/file) rather than skipping the row. |
| `with_transaction` documented a panic rollback it does not perform. | **Confirmed documentation** | The comment is truthful; a failed COMMIT now attempts ROLLBACK. A panic still unwinds (documented), and a process crash is safe because SQLite rolls back uncommitted work. |

File-unlink failure is now injected deterministically (a read-only-sharing handle makes
`DeleteFileW` fail while reads still work), and a real Windows junction is created inside
`source_assets/<assetId>/` to prove an out-of-root file is refused. Both are Rust tests against a
real on-disk SQLite database and a real filesystem.

---

## 5. Remaining limitations

1. **Pre-fix orphans are not destroyed.** Documents deleted before this correction may still
   have an asset/chunks/embeddings/vision/bytes, and their old `document_embeddings` /
   `ref_trees` rows and `indexed_documents` entries were never swept. They are unreachable from
   KB-scoped retrieval; the renderer local fallback is not used by any production caller, and
   the image inventory/re-analysis fail closed on them. Raw internal IPC (`chunk_search`,
   `asset_get`, `ref_tree_load`) can still read a known orphan id, but no advertised Atlas tool
   does. A blanket migration was deliberately not run: it cannot distinguish a true orphan from
   an intentionally retained asset without a preview/confirmation UI.
2. **No per-project document removal.** Ownership is the Notebook; deleting removes the source
   for every linked project (the UI now says so). Project unlink is the only project-scoped
   operation.
3. **Conversation history is retained** and may still contain extracted text. It is not a fresh
   retrieval result and is not rewritten. A privacy purge is a separate, explicitly confirmed
   product policy.
4. **Backups retain copies.** Normal deletion does not erase existing backups; a restore can
   intentionally bring a document back, but the vector indexes are excluded from the backup, so
   no stale semantic index is restored.
5. **Native concurrency is not timed.** Delete-during-ingest is proven by the FK + job-cascade
   Rust tests on a real on-disk database, not by a deterministic native race. The renderer
   re-index tombstone is unit-tested against a delayed batch, not run natively. File-cleanup
   failure and junction containment are now injected deterministically in Rust (a
   share-denying handle; a real Windows junction), not in the native UI.
6. **A crash between commit and file unlink** leaves an unreachable managed file with no durable
   cleanup record. The source is not retrievable; the bytes remain for a future maintenance
   sweep. This is not full erasure.
7. **Whole-Notebook deletion through the real UI is now native (added in the second-context
   pass).** `DigestModal` bulk delete, chat `delete_notebook` and `undo_last` are covered by the
   Rust core and renderer unit/source tests, not by the native harness. The chat tool is not
   advertised, so it is currently unreachable from a model turn.
8. **The fresh-Atlas-turn assertion is supplementary.** The authoritative "cannot retrieve"
   evidence is the post-deletion `knowledgebase_query` returning 0 and the full row-count audit;
   the fixture's scripted answer is not evidence of model behavior. No provider request in that
   turn contained the deleted document name.
9. **DOCX/XLSX/MD remain keyword-only** in the Rust pipeline; the renderer index can embed them
   only when the UI upload path indexes the text. They are not "semantically indexed" by the
   chunk pipeline.
10. **The native fixture is a fake model**, so this proves the application contract, not model
    quality or live-provider behavior.

---

## 6. Verdict

**DOCUMENT DELETION & RAG LIFECYCLE ACCEPTED** for the active retrieval and persistence
contracts exercised here: a deleted source cannot be returned by the supported Notebook/Atlas
retrieval routes, its chunks/embeddings/extracted text/ingest jobs/renderer index/ref-tree cache
are removed, its app-owned bytes are removed while external originals and formal publications
are retained, other projects and approved records survive, and no source returns after a
restart.

This is a builder acceptance. An independent review is recorded separately; no independent
certification is claimed.
