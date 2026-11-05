# Proposed orphan-reclamation contract (NOT IMPLEMENTED)

Status: **proposal only.** Nothing in this document is implemented, scheduled or run at boot.
This is the bounded next task for reclaiming records that earlier application versions left
behind when a Notebook document was deleted. It is deliberately separate from
[`DOCUMENT_LIFECYCLE_AND_DELETION.md`](DOCUMENT_LIFECYCLE_AND_DELETION.md), which describes the
deletion path that now prevents NEW orphans.

## Why this is separate

A blanket migration cannot tell a true orphan from an intentionally retained asset:

* an `assets` row may exist before its document row is written (upload window), and a failed
  upload can legitimately leave one for a moment;
* an external original is user-owned even when no document references it;
* a library file may be independently owned by an `artifact_publications` row;
* a pre-fix deletion may have left a complete but unreachable source, and destroying it without
  confirmation is exactly the destructive cleanup this codebase forbids by default.

The existing deletion contract therefore leaves pre-fix orphans **in place and unreachable**.
Reclamation needs its own preview, confirmation and audit.

## Scope (what may be reclaimed)

Only records that are provably source-owned AND have no live owner:

1. `assets` rows with an `image`/`pdf` type whose id appears in no
   `knowledge_base_documents.metadata.assetId`, plus their FK cascade (`asset_text`,
   `asset_vision`, `asset_vision_revisions`, `chunks`, `chunk_embeddings`, `chunk_questions`,
   `question_embeddings`, `ingest_jobs`, `doc_notes`).
2. `document_embeddings` rows whose `source` matches no `knowledge_base_documents.id`.
3. `ref_trees` rows whose `doc_id` matches no `knowledge_base_documents.id`.
4. `source_assets/<assetId>/` directories with no matching `assets` row and no live document.
5. `library/<kbId>/` files with no matching `knowledge_base_documents.metadata.libraryPath`,
   no `artifact_publications.library_path`, and no owning Notebook (or a Notebook with no
   document recording that path).

## Explicit exclusions

* Any file outside `source_assets/` and `library/` (external originals are never app-owned).
* Any library file named by an `artifact_publications` row.
* Any asset referenced by at least one document, even a document in another project.
* Conversation history, backups, published artifacts, approved registers, confirmed memory.
* Anything the preview could not classify with certainty.

## Required behaviour

1. **Preview first, always.** `preview: true` (the default) returns counts, bytes, ids/labels and
   a reason per candidate; it writes NOTHING.
2. **User confirmation for apply.** Applying requires a separate explicit action bound to the
   previewed set (a token/digest of the candidate list), so a changed set cannot be applied by a
   stale click.
3. **One transaction for the database.** All candidate deletions run in ONE
   `database::with_transaction`; files are removed after commit, exactly as the document purge
   does today.
4. **Canonical containment.** Every file must pass `file_is_inside_root` immediately before the
   unlink; junctions/symlinks are refused, never followed.
5. **Honest reporting.** `removed`, `skipped` (with reason), `bytesReclaimed` and
   `fileCleanupErrors` are separate outcomes. A partial file cleanup is reported, never counted
   as full reclamation.
6. **Idempotent and re-runnable.** Running it twice removes nothing extra and never fails on an
   already-reclaimed candidate.
7. **No startup or migration hook.** It is an explicit maintenance action. A boot-time purge is
   forbidden: it would be an irreversible decision made without the owner present.
8. **Read-only fallbacks excluded.** No Atlas tool, no autonomous cycle and no Playbook may call
   it. It is a UI maintenance action, not a model capability.

## Acceptance for the future task

* Rust tests on a real on-disk SQLite database: each candidate class, shared/published retention,
  an unlink failure, a junction escape, a candidate set that changes between preview and apply,
  and a second apply that removes nothing.
* A native harness against a COPY of the real database containing genuine pre-fix orphans
  (never the live database, never a destructive call on it): preview counts match the copy's
  orphan inventory, apply removes exactly the previewed set, live documents and publications are
  untouched, and the production root is byte-identical.
* A separate report stating exactly what was reclaimed and what was deliberately kept.

## Out of scope

* Full erasure of conversation history or backups.
* Restoring or re-embedding documents.
* Any change to the deletion path described in `DOCUMENT_LIFECYCLE_AND_DELETION.md`.
