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

## 8. AS CERTIFIED (3.79.6)

The 3.79.6 release certified the artifact edit contract end to end. This section is
the conceptual record; the release facts live in
[`ATLAS_3_79_6_RELEASE_VERIFICATION.md`](ATLAS_3_79_6_RELEASE_VERIFICATION.md).

### 8.1 Edit targeting and the no-substitute rule

An existing work product named by its full title resolves to its canonical id — from
the global chat as well as from a project-scoped surface. The app-resolved document
(`turnArtifactId`) binds the write whenever the model's own reference resolves to no
in-scope real artifact (not-found or ambiguous); a **real** reference is still
respected and a **cross-project** reference is still refused. Two identical titles are
`ambiguous` and resolve nothing.

`create_artifact` refuses to stand in for an edit: it refuses when the request
names/points at an existing document without asking for a new/separate one, or when the
requested title carries a revision suffix whose base matches an existing artifact. The
`turnArtifactId` is a **hint** — every write still resolves and gates in `toolExecutor`.

### 8.2 App-decided type authority

**The app-decided type overrides the model-supplied type.** `primaryArtifactType` reads
the CREATE clause: an explicitly named type is the requested type; a create clause
naming a durable document but no type is the professional default
(`freeform_professional`); two primary types is a multi-document request that the
one-artifact path cannot honour, so the app decides nothing rather than picking by
keyword order. Downstream/future/negated type mentions are excluded. The executor treats
`context.turnArtifactType` as authoritative: a model's own valid type cannot change the
type the request decided. `checklist` stays `checklist` when explicitly requested.

### 8.3 Multi-document create = clarification + zero writes

A request to create two documents in one turn asks **which to create first** and writes
nothing. It is never collapsed into a single artifact. This is a deterministic
capability decision, not a model choice.

### 8.4 Whole-document echo normalization

A model that answers an append with the WHOLE DOCUMENT is normalized deterministically
to `insert_blocks` — but only when the app can **strictly prove** every existing block is
present, exactly once, in order, unchanged (id, type, text, list/table content, source
references, visual identity). The reader accepts every representation the app has
evidence for (block objects; `[blk_…]` display strings; `{blockId, content}` records; a
single wrapper under `blocks`/`document`/`content`/`body`, with or without an op name).
Otherwise it refuses deterministically, and an identifiable echo is **never sent to
repair** — a repair cannot see the document. There is **no fuzzy equivalence**.

### 8.5 Keyed operation normalization

A provider that names the operation as the object's **key** — `{ "insert_blocks": { … } }`
— is read into the canonical `{ op, … }` form, but only when no explicit
`op`/`operation`/`action` or operation-bearing `type` is present and **exactly one** key
is drawn from the canonical/alias registries. The key is confirmed by the **same
resolver** used everywhere else, so no second operation-name list can drift. Structure
only: no argument is altered, invented or dropped; existing validation, target
resolution and authority run afterwards unchanged. This shape needs **no repair-model
round trip**; ambiguity beyond the known-operation registry still refuses.

### 8.6 The `repair_content_changed` boundary

Each model writes structure its own way. Known variant shapes (including §8.4 and §8.5)
are normalized deterministically and idempotently. An unknown-but-JSON shape gets
**exactly one** bounded repair call whose result must pass the same validator **and** an
order-sensitive content fingerprint (3.70.1 made it a *sequence*, so a swapped table row,
a moved checklist tick or a reversed procedure is caught). If the conversion would
change the text, the guard refuses with `repair_content_changed`: **nothing is stored**
and the cost is one turn. The application — never the model — decides whether the result
may be stored.

### 8.7 Authority is unchanged

Artifact edits remain ordinary `toolExecutor` writes: sandbox, the review-turn veto, the
project lifecycle gate (Frozen/Closed/unreadable) and the write-authority envelope all
apply unchanged. A model cannot widen deterministic authority; success is reported only
from persistence/read-back truth (`wasApplied()`).

### 8.8 Diagnostic observability (opt-in, non-production)

`artifacts/editDiagnostic.ts` is an opt-in, in-memory, bounded trace of the exact model
payload and every deterministic step that acted on it. It is **off by default**
(`__GN_ARTIFACT_DIAG__`), writes no disk or DB state, holds no secrets, and is enabled
only by the acceptance harness. Production behaviour is byte-for-byte unchanged when the
flag is absent. It is an acceptance/debug facility, not a user-facing logging feature.

---

## 9. AS CERTIFIED (3.79.19, extended 3.79.20)

> Runtime `af7a08029c801a51d5db469c9b8ef2c0ac7947d4`, tag `v3.79.19`; extended by v3.79.20
> (runtime `71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a`, tag `v3.79.20` — see §9.6). This section
> records the **released** artifact-edit contract, including the R-2 fix. It extends §8 (AS
> CERTIFIED 3.79.6); it does not replace it.

### 9.1 Identity is canonical; a patch is refused whole

- **Strict canonical block/item ids.** Every targeted operation names blocks by id; list edits
  name both `blockId` and `itemId`.
- **Whole-patch atomic refusal.** A patch that names a missing block or item is refused **as a
  whole** — there is no partial application and no silent drop of the bad operation.
- **No fuzzy / nearest-id repair, no fabricated placeholder ids.** The engine never guesses a
  nearby id and never invents a placeholder (`itm_new_1`, a fabricated `blk_…`) to make a patch
  apply. A model-authored invalid patch is a safe refusal ending
  `Nothing was changed.`

### 9.2 `update_list_item` (released, R-2)

Before R-2 the only way to change one list item was to replace the whole block, which the model
handled poorly. `update_list_item` now edits a single item:

| Field | Required | Meaning |
|---|---|---|
| `blockId` | yes | the list block being edited |
| `itemId` | yes | the item within that block |
| `text` | yes | the new item text |

- **Supported block types: `bullet_list`, `numbered_list` only.** Any other block type is
  refused.
- **`ListItem` currently contains `id` and `text` only.** It does **not** carry `owner` or
  `dueDate` — those belong to checklist semantics and are deliberately not part of
  `update_list_item`.

### 9.3 `update_checklist_item` (documented separately)

Checklist item semantics are distinct from list-item semantics and are edited with
`update_checklist_item`. Checklist items are the ones that carry completion state (and, where a
checklist block defines them, ownership/dates). Do not conflate the two: `update_list_item`
edits list text; `update_checklist_item` edits a checklist entry (including its checked state).

### 9.4 Repair may normalize shape, never identity

Repair may normalize a **deterministic structural shape** so a model's variant can be read
(§8.4, §8.5). It may **not**:

- invent or retarget a canonical id — every id an operation uses to **select** existing content
  must be one the model's own structure named (`retargetedIds`);
- change meaning — the result must pass the **order-sensitive** content fingerprint (§8.6); a
  comparison that exceeds its bounds is itself a refusal (`walkExceedsBounds`);
- re-aim a repaired patch at a different paragraph, checklist item or linked record.

An insertion **anchor** is exempt from the retargeting rule: it removes nothing, and the reader
supplies a default when the model gives none.

### 9.5 Authority unchanged

Artifact edits remain ordinary `toolExecutor` writes: the write-envelope authority, the sandbox,
the review-turn veto and the project lifecycle gate (Frozen/Closed/unreadable) all apply. A
canonical register write is never implied by a document-scope edit. See
[`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md)
§19 (R-1) and §20 (R-2).

### 9.6 v3.79.20 extensions

- **Localized artifact types canonicalize at ONE shared boundary.** `resolveArtifactType`
  (`lib/artifacts/blocks.ts`) maps the application's OWN Icelandic display labels
  (`TYPE_LABELS_IS`: Framkvæmdaáætlun, Fundarboð / dagskrá, Fundargerð, Verkefnalýsing,
  Áhættugreining, Samantekt ákvarðana, Gátlisti, Vikuskýrsla, Yfirferð fyrirspurna, Skjal)
  plus the genitive spelling `framkvæmdaráætlun` to the canonical machine values, before the
  freeform aliases. Canonical state stays machine-valued; an unknown string still fails
  closed; there is no provider-specific branch and the Gemini schema still advertises the
  canonical enum. (This was the live defect behind the failed third live attempt.)
- **Formal publication runs a deterministic quality gate first.** `lib/artifacts/quality.ts`
  (pure validator) + `lib/artifacts/qualityGate.ts` (app-owned bridge) run at the canonical
  finalization boundary inside `publishArtifact`, before anything is rendered or committed:
  unknown cannot silently become confirmed, inferred cannot silently become observed, an open
  decision cannot silently become a decided action, and traceability/source integrity is
  required. A refusal returns before rendering (no file, no document row, no publication
  record, no status). Draft/working copy is unaffected. See
  [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) §13.
