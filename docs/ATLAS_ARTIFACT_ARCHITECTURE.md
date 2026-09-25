# Atlas Project Workspace — Artifact Architecture

> Phase 1 audit for the 3.69.0 build, written BEFORE implementation against the
> actual 3.68.1 tree. §1–§5 are the audit and the plan as they stood; §6 is the
> AS-BUILT record, written after the implementation and the gates. Where the two
> differ, §6 is the truth.

> Status: audit + plan (§1–§5) and as-built record (§6).

## Why this document exists

The product goal is that the user describes an OUTCOME and Atlas chooses the
capability, the destination and the artifact type. That is only possible if the
surfaces already exist and are reusable. This audit answers, concretely:

1. What does Notebook / Yfirferð / the document engine ACTUALLY store and render
   today?
2. What can be reused without a second implementation?
3. What does not exist and must be built?

## 1. What exists (verified in source)

### 1.1 Notebook — sources, not documents

| Thing | Where | What it is |
|---|---|---|
| Route | `src/renderer/App.tsx:260` → `pages/Notebook.tsx` (1694 lines) | Knowledge-base workbench |
| KB table | `knowledge_bases` (database.rs:578) | `id, name, description, created_at, updated_at` |
| Sources | `knowledge_base_documents` (database.rs:587) | `id, knowledge_base_id, name, content, type, metadata, timestamps` |
| Project link | `project_knowledge_bases` (database.rs:599) | Many-to-many link table |
| Ingest | `assets` / `asset_text` / `chunks` / `chunk_embeddings` / `ingest_jobs` | Uploaded files → extracted text → embedded chunks |
| Upload | `knowledgebase_upload_file` (knowledge.rs:545), `knowledgebase_add_document` (:100) | Adds a source row; the worker writes extracted text back |
| Query | `knowledgebase_query` (:1090), `knowledgebase_semantic_search` (:1981) | Retrieval over chunks/legacy text |
| Library files | `knowledgebase_write_library_file` (:3923) | Writes bytes to `{app_data_dir}/library/{kbId}/{name}` |
| Existing doc record | `create_document` tool (toolExecutor.ts:4399) | `renderDocumentBytes` → library file → `addDocument` row with `metadata.generated:true` |

**There is no notebook-page / artifact concept.** The `notes` table is the
separate Notes feature (`/notes`); `doc_notes` is a dormant per-asset summary
table with no renderer consumer. A Notebook "document" is a SOURCE (something
read), never a work product (something authored).

### 1.2 Yfirferð = the Catch-Up page

| Thing | Where |
|---|---|
| Route / label | `App.tsx:261` `/catchup` → `pages/CatchUp.tsx` (2094 lines); is/nav.json `"/catchup": "Yfirferð"` |
| Input | Component state: free text + attachments. **Not durable** |
| Attachments | Auto-KB "Catch-Up Inbox" via `dialog:parseAndUploadFile`; indexed through `ragService.indexDocument` |
| Classification | `lib/catchup/contentClassifier.ts` → project_documentation / meeting_notes / mixed / unknown |
| Extraction | `catchup/index.ts` routing: local handler (`LocalCatchUpHandler`) or cloud (`CloudCatchUpHandler`) |
| Write path (≤50 KB) | `toolExecutor.execute` with `{ aiSource: 'CatchUp' }`, confidence ≥ 0.75 auto-executes, below goes to a review queue |
| Write path (>50 KB) | Rust `job:create` → `process_job_background` → `execute_crud_action` — **a second executor in `commands/settings.rs`**, predating the one-assistant work |
| Durability | The model is told to save the full text as a `Catch-Up: <date>` note; the summary also goes to the attached folder. The input itself is not stored. |

### 1.3 The professional document engine

Two independent halves exist, and they do not share a render model:

| Path | Implementation | Output | Branding |
|---|---|---|---|
| Tilkynning print | `components/changeorder/ChangeNotificationPrint.ts` → `printHtmlReport` (iframe print) | A4 HTML, `@page { margin: 0mm }`, navy `#1e3a5f`, Segoe UI, Verkís logo PNG | Logo from `src/renderer/assets/verkis-logo.png` |
| Tilkynning Word | `components/changeorder/ChangeNotificationDocx.ts` — hand-built OOXML via JSZip, letterhead + footer + logo | `.docx` bytes | Same logo, embedded as `media/image1.png` |
| Hand-over | `lib/handoverService.ts` (1270+ lines) — full HTML with cover, contents index, 15 register sections | HTML → print (PDF via the print dialog) | Segoe UI, `#1e293b`, tables, `no-break` boxes |
| Generic bytes | `lib/browserDocGenerator.ts` `renderDocumentBytes(title, content, format)` — jsPDF / `docx` lib / XLSX / MD from **Markdown** | real bytes for 4 formats | none (plain) |
| Save paths | `knowledgebase_generateDocument` (native Save dialog, caller-supplied bytes); `knowledgebase:writeLibraryFile` + `addDocument` (library + searchable source) | | |

**Known defect found during this audit (not in scope, recorded):**
`exportChangeNotificationDocx` finishes with `saveAs(blob, …)` from `file-saver`,
i.e. `<a download>`, which AGENTS.md documents as a silent no-op in WebView2.
Publishing must therefore never use that pattern — it writes through
`writeLibraryFile` / `knowledgebase_generateDocument` and verifies the result.

### 1.4 Project document storage

- Files: `{app_data_dir}/library/{kbId}/` (sanitised names).
- Records: a `knowledge_base_documents` row per generated file, with
  `metadata.generated`, `metadata.format`, `metadata.libraryPath`, `metadata.bytes`.
- There is **no revision lineage** on a file: writing `Name.pdf` twice replaces
  the bytes and creates/keeps a source row. Version history is a property of the
  cost-estimate feature (`cost_estimates`), not of documents generally.

### 1.5 Atlas safety primitives (3.68.1 + Phase 0 of this build)

- ONE executor: `toolExecutor.execute()`, reached from chat, the autonomous loop,
  Telegram via `renderer_bridge`, proposals and CatchUp.
- ONE prompt identity: `buildAtlasChatPrompt` / `buildAtlasLoopPrompt` /
  `buildAtlasAgentPrompt`.
- `checkTurnClaim` (Phase 0A: answer-centred, evidence-based).
- `deriveWriteEnvelope` / `checkWriteAuthority` (Phase 0B: one named target may
  not fan out).
- `historySemantics` (Phase 0C: `claim_correction` never replayed).
- `buildVerifiedConfirmation` + `VerifiedConfirmations` (Phase 0D: styling is
  app-only, `data-verified`).
- Project lifecycle authority (`projectAuthority`, `blockMutationForProjectId`),
  `resolveWriteTarget` / `resolveRegisterTarget`, `wasApplied()`.

## 2. What will be reused (no second implementation)

| Capability | Reused as |
|---|---|
| `toolExecutor` | Every Artifact tool goes through it; the envelope, lifecycle gate, sandbox and `wasApplied` all apply unchanged |
| Project resolution | `preflightProject` / `projectScope` / `namedProject` — Artifact tools are project-scoped writes |
| Prompt assembly | `buildAtlasChatPrompt` only; the artifact list is part of the tool catalogue, generated from `toolSchemas.ts` |
| Tool catalogue | `renderToolCatalog` from `toolSchemas.ts` (local + cloud) |
| Claim check + confirmations | Phase 0 machinery, unchanged — Artifact tools are writes and earn verified lines |
| Notebook sources | `knowledgebase_*` commands and `ragService` for grounding and for filing published files |
| Yfirferð | `lib/catchup/*` extraction, the review-queue contract, `aiIntegration` — Artifact material is derived from an existing review, never a parallel one |
| Document engine | The handout/print conventions (`@page 0`, body margin, `no-break`, tables) and the Verkís logo/livery from `ChangeNotificationPrint.ts`; `printHtmlReport` for the immediate print; `writeLibraryFile` for the durable file |
| Project document library | `knowledge_base_documents` rows with `metadata.generated` + library path |
| Activity ledger | `recordAtlasActivity` (one writer) for Artifact lifecycle events that deserve an Inbox/feed entry |
| Backup/restore | Derived from `sqlite_master` — new tables are covered automatically; only the drill and `handoverCoverage` need updating |

## 3. Gaps that must be built

1. **A durable structured work product does not exist.** Sources are read-only
   documents; Notes are flat text. Nothing stores authored sections, tables,
   checklists, entity references or revisions. → Phase 3.
2. **No artifact workspace.** Notebook has no editor for an authored document;
   the only "editor" surface is the Notes page (plain text). → Phase 4.
3. **No structured edit engine.** Model edits today are whole-string updates
   (`note_update` replaces content). There is no block identity, no patch
   vocabulary, no stale-revision guard. → Phase 5/6.
4. **No capability router.** `classifyTurn` decides register/verb; nothing maps
   "build me an execution plan" → create_artifact, or "turn this into minutes" →
   intake → artifact. → Phase 2.
5. **No provenance on authored content.** Sources have retrieval provenance, but
   authored narrative carries none. → Phase 7.
6. **No professional publication of authored content.** The Tilkynning renderer
   is bespoke to one form; there is no general structured-document → Verkís
   document pipeline. → Phase 10.
7. **No canonical-action derivation from authored content** (checklist → tasks
   with existing-row detection). → Phase 9.

## 4. Implementation plan (maps to the build phases)

| Phase | Deliverable | Files (new unless noted) |
|---|---|---|
| 0 | Universal claim check, write envelope, typed history, verified confirmations | `atlasRuntime/claims.ts`, `claimCheck.ts`, `writeEnvelope.ts`, `historySemantics.ts`, `verifiedConfirmation.ts`, `components/ai/VerifiedConfirmations.tsx`, `toolExecutor.ts`, `agentController.ts` — DONE |
| 2 | Capability router | `atlasRuntime/capability.ts` (targets: answer / review / create_artifact / edit_artifact / publish / canonical / search / clarify) + wiring in `agentController` and tool selection |
| 3 | Artifact domain | Rust: `commands/artifacts.rs`, tables `artifacts` + `artifact_revisions` (schema v40), commands `artifact_create/get/list/update/delete/list_revisions`; TS types via ts-rs |
| 4 | Notebook workspace | `components/notebook/ArtifactWorkspace.tsx`, `ArtifactOutline.tsx`, `ArtifactEditor.tsx`, `ArtifactRevisionHistory.tsx`; Notebook gets a Notes/Artifacts mode switch |
| 5 | Structured edit engine | `lib/artifacts/blocks.ts` (block model + validation), `lib/artifacts/editOps.ts` (apply patch, preview, read-back) |
| 6 | Model-facing tools | `create_artifact`, `edit_artifact`, `publish_artifact`, `list_artifacts`, `read_artifact` in `toolSchemas.ts` + `toolExecutor` |
| 7 | Context builder | `lib/artifacts/contextBuilder.ts` — bounded per-type retrieval over registers, sources, communications, notes |
| 8 | Yfirferð → artifacts | `lib/artifacts/intake.ts` — review output → artifact material + separate canonical candidates |
| 9 | Canonical action extraction | `lib/artifacts/actionExtraction.ts` (deterministic match against tasks/RFIs/risks/deliverables) + preview flow |
| 10 | Publishing | `lib/artifacts/publish.ts` (artifact → render model → Verkís HTML/DOCX) + publication records linked to the artifact revision |
| 11-19 | Acceptance, QA, performance, security, backup drill, full gates | as specified |
| 20 | Documentation | AGENTS.md / CLAUDE.md / GEMINI.md / BUILD_STATUS / APP_STATUS + this document updated to "as built" |

## 5. Architectural decisions fixed before implementation

1. **Artifact content is NOT canonical project truth.** A sentence in an
   artifact creates nothing. Entity references store `(type, id)` and display
   values resolve from live rows.
2. **One executor, one authority.** Artifact writes are ordinary
   `toolExecutor` writes and obey the write envelope, project lifecycle, sandbox
   and `wasApplied`.
3. **Structured blocks, not a blob.** Every block has a stable id; tables are
   rows/cells; checklist items are addressable. Marks/formatting stay in a
   bounded inline model (no HTML).
4. **Revisions are recoverable, and only coherent edits make one.** Restore
   itself creates a new revision.
5. **Presentation is app-owned.** The model produces content; the renderer is
   deterministic (Phase 10) and reuses the Verkís livery.
6. **No schema change without the drill.** v40 ships with the backup drill
   re-run against a copy of the real database (Phase 18).

## 6. AS BUILT (3.69.0)

### 6.1 Schema v40 — three tables

| Table | Columns | Notes |
|---|---|---|
| `artifacts` | id, project_id (FK → projects, CASCADE), title, artifact_type, status, template_key, current_revision_id, current_revision_number, published_document_id, created_by, created_at, updated_at | lifecycle + identity; index `(project_id, updated_at DESC)` |
| `artifact_revisions` | id, artifact_id (FK, CASCADE), revision_number, title, blocks_json, change_summary, source_manifest, created_by, created_at, UNIQUE(artifact_id, revision_number) | the CURRENT document is a row here |
| `artifact_publications` | id, artifact_id (FK, CASCADE), revision_id, revision_number, document_revision, document_id, knowledge_base_id, format, file_name, library_path, content_sha256, bytes, created_at | the DERIVED label ('01', '02') |

All three are dumped by the backup automatically (coverage is derived from `sqlite_master`) and restored additively.

### 6.2 Block model (as built)

`src/renderer/lib/artifacts/blocks.ts` — ten block types, every one with a stable
`id`: `heading` (level 1-3), `paragraph`, `bullet_list`, `numbered_list`,
`checklist` (items addressable, optional owner/dueDate), `table` (columns +
rows of cells), `callout` (info|warning|attention), `divider`,
`entity_reference` (entityType + entityId + note), `source_reference`
(sourceType + sourceId + note). `validateBlocks` refuses duplicate ids, empty
headings/items, ragged tables and unknown link types. `outlineOf` derives
sections from heading levels; `blocksToPlainText` is the model's read view.

### 6.3 Revision model (as built)

- `artifact_create` writes revision 1.
- `artifact_update` APPENDS a revision (the recoverable edit).
- `artifact_autosave` updates the CURRENT revision in place (typing is not a
  revision) — the editor uses it.
- `artifact_revision_restore` APPENDS a revision reproducing the older one and
  records `Restored revision N` as its summary; history is never destroyed.
- `artifact_revision_list` returns summaries; `artifact_revision_get` reads one.

### 6.4 Entity and source model (as built)

An `entity_reference` stores `(entityType, entityId)` only. `resolveEntityLabels`
(in `renderModel.ts`) resolves display labels from the live registers through the
existing `*_get` commands, capped and failure-tolerant: an unresolvable link
still renders (a deleted row is information). The revision's `source_manifest`
is written by `contextBuilder` from the sections it actually drew on, and is what
the workspace Sources drawer and the published document's source note read.

### 6.5 Status (as built)

`draft` | `published` | `archived` — deliberately independent of the project
lifecycle. `artifact_publication_record` moves an artifact to `published`;
`artifact_set_status` changes it; an unknown value is REFUSED, never coerced.

### 6.6 Tools (as built)

Advertised on cloud AND local: `list_artifacts`, `read_artifact`,
`create_artifact`, `edit_artifact`, `extract_artifact_actions`,
`create_artifact_tasks`. Cloud-only: `publish_artifact`. None is in
`AUTONOMOUS_TOOL_WHITELIST` — the unattended loop may read a work product but
never authors one, and never publishes. Low-level block mutation stays
app-owned: the model speaks the bounded patch vocabulary of §6.7.

### 6.7 Edit engine (as built)

`insert_blocks`, `replace_block`, `replace_section`, `move_block`,
`delete_block`, `update_table`, `append_table_rows`, `update_checklist_item`,
`link_entity`, `set_title`. Any invalid operation refuses the WHOLE patch. A
heading moved alone takes its section. `assessEditSize` marks a patch large when
it replaces ≥6 blocks, deletes ≥4, inserts ≥12, moves ≥3, links ≥6, or touches
more than half the document — a large patch returns `notApplied` with
`metadata.artifactEditPreview`, and `ArtifactEditPreview` applies it only when
the base revision is unchanged.

### 6.8 Publishing (as built)

`publishArtifact` → `buildRenderModel` (live entity labels, `Óstaðfest` markers)
→ branded DOCX (`docx` library: Verkís logo in the header, navy headings,
page-numbered footer, meta table with project/type/revision/date) → project
document library (`writeLibraryFile`) → `knowledge_base_documents` row
(`metadata.artifact*`) → `artifact_publications` row with the derived label →
READ BACK the artifact and verify the link → only then a verified confirmation.
HTML for the print path is `renderVerkisHtml`; Markdown for the byte renderers is
`renderVerkisMarkdown`. Formats actually produced and stored: **DOCX**. The
change-order style hand-built OOXML path was studied and deliberately not copied;
the one thing taken from it is the logo and livery. `saveAs`/`<a download>` are
never used (WebView2 no-op).

### 6.9 Workspace (as built)

`components/artifacts/ArtifactWorkspace.tsx` (list + editor + header actions),
`ArtifactRevisionHistory.tsx` (view/restore), `ArtifactEditPreview.tsx` (apply a
proposed large edit), `Sources` drawer in the workspace. Notebook gains an
**Artifacts** tab; it passes the open artifact to `EnhancedChatPanel` as
`surfaceArtifactId`, which forwards it to `processMessageStream` and thence into
every tool call's context. Nothing else changed in Notebook: sources, the guide,
the studio, the results panel and the chat are untouched.

### 6.10 What was NOT built, deliberately

- No artifact tool in the autonomous whitelist (read-only there).
- No local `publish_artifact` (cloud-only; local stays honest and says so).
- No collaborative merge, no revision-per-keystroke, no comments/threads.
- No second document renderer: the Verkís livery and print conventions are the
  existing ones, and the DOCX builder is the only new rendering code.
- The Rust `jobs`/`execute_crud_action` path (>50 KB CatchUp) is untouched and
  still exists; artifact tools are not reachable from it.

## 7. AS REVIEWED (3.69.1)

The independent review (`docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md`) kept the
architecture of §6 and corrected these statements about it:

- **6.3 Revisions.** `artifact_autosave` updates the current revision in place
  ONLY while it is a draft. On a published revision it APPENDS a working revision
  ("Edited after publication NN") — a published revision is never rewritten.
  Every `artifact_update` / `artifact_autosave` / restore carries the revision it
  was computed against (`baseRevisionId`) and Rust refuses a stale one; the
  pointer moves only if it still points where the transaction read it.
- **6.4 Sources.** The grounding bundle is built BEFORE inference and shown to the
  model under "# Project knowledge for this document"; the manifest records
  exactly the rows that bundle showed, plus the rows the document links. A link to
  a row of another project, or to no row, is refused at write time. An
  unresolvable link renders a label or a marker — never the raw id.
- **6.5 Status.** `published` is a fact, not a setting: only
  `artifact_publish_commit` sets it, `artifact_set_status('published')` is
  refused, and a new revision after publication returns the artifact to `draft`.
- **6.6 Tools.** `create_artifact` / `edit_artifact` are cloud-only (like
  `publish_artifact`): authoring a professional document is a long structured
  write the local 4B cannot do reliably. On hybrid an authoring turn is sent to
  cloud; an explicit Local choice stays local and is told the limitation.
- **6.7 Edit engine.** Sections are hierarchical for move / replace / end of
  section. A large-edit proposal's text is conditional ("would remove 5 blocks")
  and ends with the `wasApplied()` contract sentence; the proposal reaches the
  chat card through the response metadata, and the card revalidates the base
  revision AND the project lifecycle when it is applied.
- **6.8 Publishing.** `artifact_publish_commit` writes the file, the document
  row, the publication record and the status as ONE unit, with file
  compensation; a failure at any stage leaves nothing. The file name carries the
  title and the document revision, so no artifact overwrites another's formal
  document. A heading whose content is in its subsections is not "empty"; table
  cells have margins.
- **6.9 Workspace.** The editor adopts a revision written elsewhere when it has no
  unsaved typing, and shows a conflict ("load latest" / "keep mine") when it
  does. Sources and History share one drawer; each toggle closes the other.
- **Test isolation.** `GUNNARS_DB_PATH` isolates the database only: a publication
  is written to the real app-data `library/` folder. The artifact harnesses remove
  the library folders of the notebooks they create; older suites do not.
