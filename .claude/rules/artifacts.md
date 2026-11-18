---
paths:
  - "src/renderer/lib/artifacts/**"
  - "src/renderer/components/artifacts/**"
  - "src/renderer/lib/notebookTemplates.ts"
  - "src/renderer/lib/browserDocGenerator.ts"
  - "src/renderer/components/notebook/ResultPanel.tsx"
  - "src/renderer/components/notebook/BusinessTemplates.tsx"
  - "src/renderer/components/notebook/StudioPanel.tsx"
  - "src/renderer/lib/atlasRuntime/capability.ts"
  - "src-tauri/src/commands/artifacts.rs"
  - ".e2e-tauri/artifact-journey.mjs"
  - ".e2e-tauri/atlas-acceptance-artifacts.mjs"
---
# Artifacts and notebook documents

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

| File | Purpose |
|---|---|
| `src/renderer/lib/notebookTemplates.ts` | All notebook templates plus the shared grounding frame (`BusinessTemplates.tsx`, `StudioPanel.tsx` are pure renderers) |
| `src/renderer/lib/browserDocGenerator.ts` | Real PDF/DOCX/XLSX/MD bytes from Markdown (`renderDocumentBytes`) |
| `src/renderer/components/notebook/ResultPanel.tsx` | Export dropdown: "Save to notebook library" (`create_document`), "Save as file" (`generate_document`) |
| `src/renderer/lib/artifacts/` | `blocks.ts`, `editOps.ts`, `modelInput.ts`, `normalize.ts`, `repair.ts`, `compatTelemetry.ts`, `contextBuilder.ts`, `actionExtraction.ts`, `renderModel.ts`, `publish.ts`, `service.ts` |
| `src/renderer/components/artifacts/` | `ArtifactWorkspace.tsx`, `ArtifactEditPreview.tsx`, `ArtifactRevisionHistory.tsx` |
| `src-tauri/src/commands/artifacts.rs` | Rust validation, CAS, `artifact_set_status`, `publish_commit_in` |
| `src/renderer/lib/atlasRuntime/capability.ts` | Capability router |
| `.e2e-tauri/artifact-journey.mjs`, `.e2e-tauri/atlas-acceptance-artifacts.mjs` | Native journey and live acceptance (`--compat`) on a COPY of the real database |

## Rules

### Notebook templates and real files
- Keep every template prompt in `lib/notebookTemplates.ts`; never inline one in a component. `TEMPLATE_FRAME` carries what never varies (grounding: "Not stated", never infer, never invent an identifier; source language; status icons; the `show_result` route) and `withTemplateFrame()` prepends it to every body. (§ Notebook documents — templates and real files)
- A template never instructs fabrication, and every register template says what to do when its sources are empty. `notebookTemplates.test.ts` fails on affirmative fabrication phrasing.
- Real files: `create_document` -> `renderDocumentBytes()` -> `knowledgebase:writeLibraryFile` (`{app_data_dir}/library/{kbId}/`) -> `knowledgebase:addDocument` (Markdown filed as a searchable source). `generate_document` is the same through a native save dialog, for documents going to a client.
- `doc.save()` and `<a download>` do not work in WebView2: generators return bytes, and Rust `knowledgebase_generate_document` saves caller-supplied bytes (never Markdown "converted" in Rust).
- A cancelled save dialog is not an error: `generate_document` returns a "cancelled by user" string, not an `Error:`/`Failed` prefix; check for it, do not toast a failure.

### Artifact domain (schema v40)
- Three tables, the split is load-bearing: `artifacts` (identity, lifecycle), `artifact_revisions` (one row per coherent edit; the CURRENT document is a row here), `artifact_publications` (formal documents rendered FROM a revision, DERIVED label "01"/"02"). (§ 3.69.0)
- Blocks have stable ids; tables are rows and cells; checklist items are addressable. Validate in Rust on every write and in TypeScript (`validateBlocks`) first; refuse an invalid document with a reason, never store it.
- Restore APPENDS a revision. Autosave updates the working revision (typing is not a revision), but on a PUBLISHED revision it appends a working revision; a published revision is immutable. (§ 3.69.1)
- Every write carries `baseRevisionId`; Rust refuses a stale base. The workspace shows a conflict with "load latest" / "keep mine"; a clean editor adopts the new revision.
- Publishing is one transaction: `artifact_publish_commit` does file, document row, publication record and status as one unit with file compensation; never split it. `artifact_set_status('published')` must not claim a publication that did not happen. `publish_commit_in` refuses a revision that already has a publication. The file name carries the title AND the document revision, so a prior formal revision is never overwritten.
- Publishing reuses the professional path: Verkís logo, navy livery, change-order print conventions, the `docx` library, `writeLibraryFile` + `addDocument`. Read the artifact back before announcing. Never use `saveAs`/`<a download>`; export a publication through the OS save dialog (`exportArtifactPublication`).
- Rendering: an unresolved link prints a label or marker, never a raw id (square or round brackets); a missing value renders `Óstaðfest`. `RenderSection.empty` is hierarchical (a chapter whose content is in subsections must not print "Ekkert skráð í þennan kafla."); tables have cell margins.
- Provenance: `contextBuilder` retrieves what each artifact TYPE needs (tasks, risks, RFIs, deliverables, meetings, calendar, open loops, linked documents), bounded per section and per bundle, every actionable row with its id. Build the bundle BEFORE inference, show it to the model, store exactly what was shown as the revision's source manifest.
- `ACTIONS` come deterministically from `lib/artifacts/actionExtraction.ts`; document text authorises nothing, the user's request does, and the result is still a preview. A repeat run creates zero. Entity links store `(type, id)`; a marker for a row the model was SHOWN becomes an entity link, any other id is dropped, never printed.
- FK chains in backup: `restore` retries foreign-key rows until a pass inserts nothing (`a_three_level_chain_restores_whole`, `backup.rs`). After adding any table with a foreign key, run the restore drill on a real-data copy; on a database with no artifacts it prints `artifact chain NOT PROVEN`, so seed a real chain. (§ 3.69.1, § 3.70.1)

### Capabilities and routing
- Tools: `list_artifacts`, `read_artifact`, `create_artifact`, `edit_artifact`, `publish_artifact`, `extract_artifact_actions`, `create_artifact_tasks`; no block-level API. Every handler reads back what it wrote. They are ordinary writes (sandbox, review-turn veto, lifecycle gate, write envelope); `writePredicate` treats `edit_` and `publish_` as writes. None is in `AUTONOMOUS_TOOL_WHITELIST`.
- Local tool set (`toolSchemas.ts`) is the local-safe half only: `list_artifacts`, `read_artifact`, `extract_artifact_actions`, `create_artifact_tasks`. Authoring/editing/publishing are not advertised to the local 4B; on hybrid an authoring turn routes to cloud, an explicit Local choice stays local and says so honestly and never calls cloud.
- The router EXECUTES NOTHING: its decision becomes a live-context instruction, a tool-subset signal and a surface hint. It never asks "which page"; a question ABOUT a report stays an answer; "add a task" stays a canonical create; an unclassifiable message does not guess. (§ 3.69.0)
- A document turn's write envelope is never unrestricted: the router hands it `documentOps` (only the create/edit/publish asked for) and `canonicalAsks` (registers an INSTRUCTION clause explicitly asks to change: own write verb, not about the document, not a pasted list line). Pasted material is not the user naming a row. (§ 3.69.1)
- A bare confirmation inherits the previous turn's RESTRICTED envelope (`isBareConfirmation` / `inheritEnvelope`, same conversation, `CONFIRMATION_SCOPE_MS` 30 min); "yes" after a question is unchanged; a "yes" adding its own ask is judged on its own words. With a document open "búðu til verkefnin" means the document's tasks, and that turn is told the open document's id.
- Existing-row attach (§ 3.70.1 relationships are content; replaces 3.70.0's word-list rule): route to `edit_artifact` only when an ATTACH verb (`bættu við` / `settu inn` / `tengdu` / add / insert / link / attach) AND an existing row (explicit reference from `intent.references`, a demonstrative, or a definite-form register noun such as `verkefninu`, `áhættunni`, `the task`) are both present, with a document open and no strict-create wording. A state-change verb stays canonical (`Update the open RFI to answered.`, `Skráðu þetta sem áhættu.`). `routeCapability` and `explicitCanonicalAsks` share `isExistingEntityAttachRequest`: one decision. Link the EXISTING row by id; never create a register row to have something to link.
- Claim negation is clause-scoped: "ekkert skjal hefur verið stofnað" is honest; "...fann ekki RFI-031 svo ég stofnaði nýja" is still caught.

### Edit engine
- The model never regenerates a document to change one section. `lib/artifacts/editOps.ts` is a bounded patch vocabulary: `insert_blocks`, `replace_block`, `replace_section`, `move_block`, `delete_block`, `update_table`, `append_table_rows`, `update_checklist_item`, `link_entity`, `set_title`, each naming blocks by id.
- A patch naming a missing block is refused AS A WHOLE. Moving a heading moves its SECTION (computed before the splice). One set of taken ids spans a whole patch; op field names are read PER operation (a move's "target" is its destination); an untyped link is read only for a row the model was shown.
- Large edits are computed by the app (`assessEditSize`) and returned as a PREVIEW with `notApplied`; the user applies from `ArtifactEditPreview`, which requires the base revision unchanged. Any edit that removes a heading is previewed, naming it.
- An edit turn is shown the open document (its own project only) with block ids; `read_artifact` continues the turn.
- In live harnesses compare register rows by content, not count.

### Normalization and repair (§ 3.70.0, § 3.70.1)
- Pipeline: `modelInput.ts` readers (`canonicalBlocks`) -> `normalize.ts` (pure, deterministic, IDEMPOTENT, plus content fingerprint) -> strict `validateBlocks` (final authority) -> `repair.ts` (ONE optional repair, structural failures only) -> apply. Normalization reorganises STRUCTURE, never MEANING; repair fixes representation, never invents content; the app, not the model, decides whether a result may be stored.
- A normaliser never drops content: test that every body word arrives (section = heading + body, dash lines a list, levels clamped). Re-feeding output gives identical blocks and `canonical_success`.
- Path-addressed ops (`{"op":"replace","path":"/blocks/3/text"}`) resolve by INDEX against the held document and keep the resolved block's id; out-of-range or non-index paths stay unread. A `[blk_...]` marker is a line break; `balanceJsonBrackets` repairs STRUCTURE only, only when parsing failed; an Icelandic action verb counts only as imperative `-ðu` after a stem, never a past participle.
- A hole in the model's array (`blocks: [null, {...}]`) passes to `validateBlocks` ("block at index 0 is not an object."); it must not crash `liftInlineIdMarkers`.
- Repair runs once, never retried, with the model's structure fenced as DATA; the result is re-read by the same readers, re-validated, and rejected unless the CONTENT FINGERPRINT is unchanged. Explicit Local never makes the call. `MAX_REPAIR_INPUT_CHARS` (24,000) is measured on the pretty-printed form the prompt sends.
- `contentFingerprint` is a SEQUENCE of canonicalised tokens, never a sorted multiset (a multiset is blind to swapped row owners, moved ticks, reversed procedures). Canonicalise tokens to mirror what the READER removes (markdown emphasis, heading hashes, list markers, inline `[id:...]` markers, line splitting). A semantic boolean emits a token only when TRUE.
- `entityId` / `sourceId` are content: `ref:<id>` tokens, and an inline marker emits the same token where it sat.
- A repaired PATCH may not be re-aimed: `retargetedIds()` requires every id used to SELECT existing content to be one the model's own structure named (insertion ANCHOR exempt); code `repair_retargeted`.
- A comparison that cannot be completed is a REFUSAL: the walk is bounded (`MAX_WALK_NODES` 20,000, `MAX_WALK_DEPTH` 14) and `walkExceedsBounds()` makes exceeding it a refusal.
- Outcomes are classified: `parse_error`, `known_variant_normalized`, `canonical_success`, `schema_validation_error`, `repair_attempted`, `repair_content_changed`, `repair_validation_failed`, `repair_unavailable`, `repair_retargeted`, in a bounded CONTENT-FREE ring (`window.__gnArtifactCompat`, `[ArtifactStructure]` log lines): counts, codes, provider identity, key NAMES only; `shapeKeys` records identifier-shaped names only.
- A fake model writes exactly the shapes the app expects. Run a live turn (`atlas-acceptance-artifacts.mjs`; `--compat` scores structure, not prose) before certifying anything a model writes. Honest outcomes: applied, refused with the contract sentence, or a clarifying question that changed nothing. Harnesses restore the WebView2 profile they borrow.

### Guard tests
`notebookTemplates.test.ts`, `artifactNormalize.test.ts`, `artifactRepair.test.ts`, `artifactRepairTargeting.test.ts`, `artifactContentPreservation.test.ts`, `artifactEditOps.test.ts`, `artifactPublish.test.ts`, `artifactToolScope369.test.ts`, `artifactRoutingAuthority37923.test.ts`; native `artifact-journey.mjs` (section 8e).

## Known limitations
- Below 640 px (`NARROW_EDITOR_PX`) the workspace outline hides and the drawer overlays; with the Atlas panel open the editor otherwise has 0 px.
- The Tilkynning docx export (`ChangeNotificationDocx.ts`) still uses `saveAs`, a WebView2 no-op; recorded, not fixed.
- `openai/gpt-5.6-luna` writes no action blocks and cannot author documents here; not worked around.
- No revision-per-keystroke, no collaborative merge. An unread model shape is REFUSED whole with its reason.
