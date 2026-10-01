# ATLAS 3.77.1 — REAL PROJECT STARTUP AUDIT

> **HISTORICAL (operational audit).** This audit describes 3.77.1 and predates the
> certified 3.79.6 release. It is retained for real-project setup guidance. The current
> certified release is
> [`ATLAS_3_79_6_RELEASE_VERIFICATION.md`](ATLAS_3_79_6_RELEASE_VERIFICATION.md).

> **Audience:** the repo owner, operating this product on a real construction project.
> **This is an operational audit, not a software certification.** No production code was
> modified, no feature was implemented, no development phase was opened, nothing was committed.
>
> | | |
> |---|---|
> | Version audited | **3.77.1** (`tauri.conf.json`, `Cargo.toml`, `package.json` all agree) |
> | Commit | `aba2592` — *feat(atlas): harden OCR and vision-backed source ingestion* |
> | Branch | `feature/atlas-pm-workflows` |
> | Schema | **v40** (`PRAGMA user_version = 40`, `database.rs:2600`) |
> | Certification state | 3.77.1 = the freeze of the state `docs/ATLAS_3_77_OPUS_REVIEW.md` certified (**CERTIFIED WITH LIMITATIONS**) |
> | Method | repository inspection of the code that executes, cross-checked against the 3.72–3.77 builder reports and independent reviews. Where a report and the code disagreed, the code won and the disagreement is recorded. |

Everything below is what exists in `aba2592`. Planned, benchmarked-and-rejected, or
report-only capability is marked as such and never presented as available.

---

## 1. PROJECT CREATION

### 1.1 The two entry points that exist

| Path | UI location | Component | What it does |
|---|---|---|---|
| **New Project** (plain form) | `/projects`, top-right; also the empty-state button and a Dashboard card | `components/project/CreateProjectDialog.tsx` | Creates the project row; optionally creates + links a notebook |
| **New project with AI** | `/projects`, top-right, the `Sparkles` button | `components/project/NewProjectWithAI.tsx` | Two modes (below) |

`NewProjectWithAI` has exactly two modes:

- **Mode A — "Start from description":** requires `name` + `description`, runs a generation pass,
  then opens `ScaffoldReviewModal` for review and apply. If generation fails the just-created
  project is deleted again (`project:delete`, `NewProjectWithAI.tsx:203`).
- **Mode B — "Set up from documents":** requires `name`. Creates the project, creates a
  notebook, links them, sets `useNotebookResultStore.selectedKbId`, and navigates to
  `/notebook` ready for uploads. **It creates no project content** — extraction happens later,
  from the Notebook's scaffold button.

There is **no questionnaire-style project setup wizard**, and no guided "project kickoff"
sequence. `kickoffWizardService` is referenced only by `NewProjectWithAI`, `routedChat` and a
test — it is not a separate UI flow.

The closest thing to an onboarding wizard is a *different* feature and it runs **after** the
project exists: **"Set up Atlas — what should Atlas monitor?"**
(`components/project/AtlasMonitoringSetup.tsx`) on the project's **Brief** tab. See §8 step 9.

### 1.2 Fields

**Required — one field.** `name`, 2–100 characters (`CreateProjectDialog.validateForm`).
Rust `project_create` itself requires nothing and defaults a missing name to `"Untitled"`
(`entities.rs`), so the form is the only gate. Do not rely on the backend to reject a blank.

**Optional, in the plain form:**

| Field | Notes |
|---|---|
| `projectNr` | free text; placeholder `19237-004`. Not validated, not unique-checked |
| `type` | `construction \| software \| general \| research \| design`. Sets the card colour; `construction` is **not** the default — `general` is |
| `budget` | must parse as a number; **ISK** (`currencyFormat.ts` — the app never renders USD outside `pricingConfig.ts`) |
| `startDate` / `endDate` | date pickers, stored as epoch ms |
| `description` | ≤ 1000 chars |
| `createNotebook` | **default ON** — creates `"<name> Notebook"` and links it |

**Set by the backend, not offered in the form:**

- `status` → `'planning'` (the form hardcodes it)
- `lifecycle` → `'active'` (schema v40 `NOT NULL DEFAULT 'active'`)
- `color` → derived from `type`
- `id` → server-side UUID

### 1.3 Canonical project identity

`projects.id`, a UUID minted by Rust. **The model never supplies the authoritative id.**
Every project-scoped write resolves through `resolveTargetProject` →
`matchProjectIdentity` (`toolExecutor.ts:1614` / `:1247`), which:

1. refuses when an id and a name are given and disagree;
2. refuses a UUID-shaped id that does not exist;
3. only then falls back — to the turn's trusted named project, else a project created earlier
   in the same turn, else the active route's project, else "the only project in the workspace".

### 1.4 How `ProjectScopeState` becomes `trusted`

`preflightProject()` (`atlasRuntime/entityPreflight.ts:473`) runs **before inference** on every
turn and returns one of four states:

| State | When |
|---|---|
| `trusted` | exactly one real project name (**≥ 8 characters**, `MIN_LABEL_CHARS`) appears as a normalized substring of the user's message, with no independent second match and no longer punctuation-variant that could also be meant |
| `ambiguous` | two or more mutually independent project names match, **or** a longer project's punctuation-stripped name also appears and nests the candidate |
| `explicit_unresolved` | the message quotes a project reference (`for the project "…"`, `fyrir verkefnið "…"`) that matches nothing |
| `none` | no explicit project reference at all |

**Operational consequences you must know:**

- `trusted` requires the **project name in the message text**. Being on the project's page does
  *not* produce `trusted` — it produces `none`, and `none` then falls back to the active route.
  Both work; only `trusted` is immune to the fallback order.
- `ambiguous` and `explicit_unresolved` **veto every project-scoped write for the whole turn**
  (`trustedProjectScope` returns `undefined` for both). This is enforced below the model in
  `toolExecutor`, not in the prompt.
- **Name your project something ≥ 8 characters and distinctive, and do not create a second
  project whose name is a substring of it.** A short name can never be `trusted`; a nested pair
  makes every message naming either one `ambiguous`. This is the single highest-leverage naming
  decision in setup.

### 1.5 What to populate initially, and what can stay empty

**Populate at creation:**

| Field | Why |
|---|---|
| `name` | drives `trusted` scope, alias learning, mail→project association (`projectTextMatch.ts`) |
| `projectNr` | the strongest mail-matching signal (tier 1 of the five-tier matcher) |
| `type = construction` | do not leave `general` |
| `startDate` / `endDate` | Project Pulse windows, scheduling, the Gantt |
| `budget` | reconciliation against cost estimates and change orders (`reconcile_estimate`) |
| `description` | injected into every planning cycle's prompt |
| `createNotebook` = on | **required** for artifacts: the artifact workspace renders nothing without a notebook linked to a project (`ArtifactWorkspace.tsx:507`) |

**Populate immediately after creation (Brief tab):**

- **Project profile** (`ProjectProfileCard`) — `contractType`, `clientDisposition`,
  `currentPhase`, `priorityNotes`. Free text, never decays, guaranteed-injected into every
  autonomous planning cycle for this project. Excluded from the autonomous whitelist, so the
  loop can read it but never rewrite it.
- **Contacts** — needed for person resolution in mail (`assistant/identity.ts`) and for the
  Team roster. Mark Verkís staff `is_internal`.

**Safe to leave empty at the start:** every register (they fill as the job runs), the folder
attachment, finance/disciplines, cost estimates, Telegram.

### 1.6 Recommended exact creation sequence

1. `/projects` → **New Project** (the plain form, **not** the AI wizard — see §8 for why).
2. `name`: distinctive, ≥ 8 characters, no other project's name inside it.
3. `projectNr`: the real Verkís number.
4. `type`: **construction**.
5. `startDate`, `endDate`, `budget` (ISK), `description`.
6. Leave **Create project notebook** ON. Save.
7. Open the project → **Brief** tab → fill the **Project profile** card.
8. **Contacts** tab → add the real people, `is_internal` set correctly.
9. Confirm the lifecycle badge shows nothing (Active). A `Frozen`/`Closed`/`Unknown state`
   badge means Atlas will refuse every write on the project.

---

## 2. CURRENT PROJECT DOMAIN MODEL

Verified against `toolSchemas.ts` (**115 advertised tools**; 95 on local, **20 cloud-only**),
`toolExecutor.ts`, the register pages, and `sqlite_master`'s real tables.

### 2.1 Canonical registers and stores

| Concept | Storage | Atlas read | Atlas create | Atlas update | Notes |
|---|---|---|---|---|---|
| **Projects** | `projects` | `list_projects`, `get_project_context`, `summarize_project` | `create_project`, `create_project_from_documents` | `update_project`, `update_project_profile` | `delete_project` **cloud-only**; `update_project_profile` excluded from the autonomous loop |
| **Tasks** | `tasks` | `list_tasks`, `check_schedule`, `whats_next` | `create_task` | `update_task`, `update_tasks` (batch), `delete_task`, `reschedule_project` | dependencies writable; re-baseline is computed, refuses cycles |
| **Calendar events** | `events` | `list_events`, `check_calendar` | `create_event` | `update_event`, `delete_event`, `sync_calendar` | `outlook_entry_id` dedupes synced meetings |
| **Notes** | `notes` | `list_notes`, `search_notes` | `create_note` | `update_note`, `delete_note` | |
| **RFIs** | `rfis` | `list_rfis` | `create_rfi` | `update_rfi` | ÍST 35 deadline field is `responseDue` |
| **Change orders** (incl. Tilkynning subtype) | `change_orders` | `list_change_orders` | `create_change_order` | `update_change_order` | |
| **Risks** | `project_risks` | `list_risks` | `create_risk` | `update_risk` | `mitigating` / `occurred` are OPEN |
| **Submittals** | `project_submittals` | `list_submittals` | `create_submittal` | `update_submittal` | |
| **Transmittals** | `transmittals` | `list_transmittals` | `create_transmittal` | `update_transmittal` | |
| **Procurement (Útboð)** | `procurement_packages`, `procurement_bidders` | `list_procurement` | `create_procurement_package`, `add_bidder` | `update_procurement_package`, `update_bidder` | traffic light computed at read time |
| **Coordination (Samræming)** | `coordination_milestones`, `coordination_interfaces`, `coordination_readiness` | `list_coordination` | `create_coordination_milestone`, `create_interface` | `update_coordination_milestone`, `update_interface` | standup-driven; no ACC API |
| **Deliverables (Afurðir)** | `project_deliverables` | `list_deliverables` | `create_deliverable` | `update_deliverable` | deadline field `plannedDue` |
| **Meeting minutes (Fundargerð)** | `meeting_minutes` | `list_meeting_minutes` | `create_meeting_minutes` | **none** — no `update_meeting_minutes` exists | |
| **Contacts** | `project_contacts` | `list_contacts` | `create_contact` | `update_contact` | |
| **Email register** | `email_intel` | `list_emails` | `log_email` | `update_email` | the user-visible project mail record |
| **Communications ledger** | `communications` (v36) | `list_communications`, `search_communications`, `review_communications`, `read_attachment` | — (written by the app's readers) | — | exactly-once on `(provider, external_id)`; **read-only to the model** |
| **Cost estimates** | `cost_estimates` | `list_cost_estimates`, `summarize_cost_estimate`, `compare_cost_estimates`, `reconcile_estimate` | **none advertised** | `update_estimate_index`, `save_cost_estimate_to_notebook` (both cloud-only) | `save_cost_estimate` and `delete_cost_estimate` are deliberately **not** advertised; no estimate tool is in the autonomous whitelist |
| **Finance / hours** | `project_finance_rows`, `project_disciplines`, monthly tables | `list_finance_rows` | — | — | **read-only to Atlas** |
| **Site photos** | `site_photos` (v27) + `photos/<projectId>/` | `list_photos` (metadata + *stored* analysis) | — | — | **Atlas cannot look at the pixels** — see §4.4 |
| **Artifacts (work products)** | `artifacts`, `artifact_revisions`, `artifact_publications` (v40) | `list_artifacts`, `read_artifact`, `extract_artifact_actions` | `create_artifact` (**cloud-only**), `create_artifact_tasks` | `edit_artifact`, `publish_artifact` (both **cloud-only**) | §3 |
| **Notebook sources** | `knowledge_bases`, `knowledge_base_documents`, `assets`, `chunks`, `chunk_embeddings` | `search_knowledge_base`, `list_knowledge_bases` | `create_document`, `generate_document` | — | `link_notebook_to_project` cloud-only |
| **Entity links (the graph)** | `entity_links` (v25) | `list_links` | `link_entities` | — | bidirectional read; `INSERT OR IGNORE` |
| **Commitments** — reminders, Routines, event watches, Missions | `scheduled_intents` (v25/v31/v33) | `list_reminders` | `schedule_reminder`, `watch_for_event`, `create_mission` | pause/resume/cancel from the Commitments UI | §2.3 |
| **Activity / Inbox** | `atlas_activity` (v34) | `list_atlas_activity` | — (one writer, `recordAtlasActivity`) | ack / resolve from the UI | Inbox is a projection, not a table |
| **Action proposals** | `atlas_action_proposals` (v35, extended v36) | — | — | approve/decline in the UI only | revalidated at apply time |
| **Open loops** | `assistant_open_loops` (v39) | `list_open_loops` | — (derived from validated findings) | `resolve_open_loop` | |
| **Project aliases** | `assistant_alias` (v39) | — | `add_project_alias` | user confirmation only may remap | |
| **Atlas memory (Minni)** | `atlas_memory` (v20) | no tool; injected into prompts | written by the loop | — | UI at `/memory` |

### 2.2 Concepts that do NOT exist as canonical registers

State these plainly before relying on them:

- **No decisions register.** `decision_summary` is an *artifact type*; the meeting-notes
  decision/action tracker lives in `app_state` (v28, via `durableState.ts`). There is no
  `decisions` table, no `list_decisions`, no decision id you can link to.
- **No drawings register** and no drawing metadata store. `A-402 / Rev C` is text Atlas can
  read off a page; nothing files it.
- **No document-control register** beyond Transmittals + Submittals.
- **No punch list / snagging register.**
- **No daily-report register.** Notes and photos carry that.

### 2.3 Authority and confirmation constraints (all enforced below the model)

1. **One executor.** Every mutation from every surface (chat, autonomous loop, Telegram/API
   bridge, Routines, approved Mission actions) goes through `toolExecutor`.
2. **Writes resolve or refuse.** `targetResolution.ts` never picks a fallback row; a refusal
   ends with the contract sentence *"Nothing was changed."*
3. **Project-scope veto.** `ambiguous` / `explicit_unresolved` scope blocks every
   project-scoped write for the turn.
4. **Lifecycle gate.** `Frozen`, `Closed` and an unrecognised lifecycle all refuse writes,
   proposals and Mission management — re-read **fresh** at write time, so freezing mid-turn
   takes effect. **Reads always work.**
5. **Turn mutation policy.** A review/analysis turn is not even offered project-write tools.
   An explicit write request still wins.
6. **Write authority envelope.** One named target authorises its register and its kind, and
   nothing else. A close-shaped request cannot reach `create_rfi`. A document turn is never
   unrestricted. A bare "yes" inherits the previous turn's restricted envelope (same
   conversation, 30 min).
7. **`wasApplied()` is mutation truth** — a refused write can never be announced as success.
8. **Claim verification** — every answer is inspected for material change claims and corrected
   against structured execution evidence, in both languages, on cloud and local.
9. **Verified confirmations are app-generated only** (`metadata.verifiedConfirmations`,
   rendered with `data-verified`). Model prose saying "✓ created" is prose, and gets corrected.
10. **Autonomous loop:** a **52-tool whitelist**; the ten register `create_*` tools additionally
    require **per-action approval** (`APPROVAL_REQUIRED_TOOLS`). No artifact tool, no
    `read_attachment`, no `create_mission`, no cost-estimate tool, no `update_project_profile`,
    no `resolve_open_loop` is in that whitelist.
11. **Missions propose, never act.** The only Mission write is an approval-gated
    `create_follow_up_task`; approval binds frozen arguments and revalidates before executing.
12. **Artifact operations never write a register.** Proven live across three providers (§3.6).

---

## 3. ARTIFACTS

### 3.1 The ten types

From `lib/artifacts/blocks.ts:69` (`ARTIFACT_TYPES`), mirrored by `artifacts.rs` as the last gate:

`execution_plan` · `meeting_agenda` · `meeting_minutes` · `project_brief` · `risk_review` ·
`decision_summary` · `checklist` · `weekly_report` · `rfi_review` · `freeform_professional`

The **ten block kinds**: `heading` (levels 1–3) · `paragraph` · `bullet_list` ·
`numbered_list` · `checklist` (item + optional owner/dueDate) · `table` (columns + rows, cell
count must match) · `callout` (`info | warning | attention`) · `divider` ·
`entity_reference` · `source_reference`.

Stored text is **plain** — no HTML, no Markdown. Every block carries a stable id; table rows
and checklist items are individually addressable.

### 3.2 How the user creates and edits one

**Notebook → the `Work products` tab** (fourth pill, beside Guide / Create / Results;
`Notebook.tsx:983`, `data-testid="nb-artifacts-tab"`).

**Prerequisite: the notebook must be linked to a project.** With no linked project the
workspace renders a "no project" state and can do nothing (`ArtifactWorkspace.tsx:507`).

In the workspace: type a title, pick a type, create. Then edit blocks in place, toggle
checklist items, edit table cells, **Vista útgáfu** (named revision), open revision history
(view / restore), open the sources drawer, and **Publish**.

- **Autosave** updates the *current* revision — typing is not a revision. On a **published**
  revision, autosave appends a new working revision instead; the published one is immutable
  (3.77.1).
- Every write carries `baseRevisionId`; Rust refuses a stale base. A conflict offers
  "load latest" / "keep mine"; a clean editor adopts the new revision silently.

### 3.3 How Atlas creates and edits one

`create_artifact(projectId?, title*, artifactType, blocks*)` and
`edit_artifact(id|targetName, projectId?, summary?, ops*)`.

- **Both are cloud-only.** They are not in `LOCAL_TOOL_NAMES`. On an explicit Local choice the
  turn says so plainly rather than attempting it; on hybrid an authoring turn routes to cloud.
- The **capability router** (`atlasRuntime/capability.ts`) decides *before* inference whether a
  request is `create_artifact` / `edit_artifact` / `publish_artifact` /
  `review_source_material` / `answer_in_chat` / a canonical register change, from the durable
  noun, the artifact-type vocabulary, publish phrasing and structural editing language. It
  executes nothing — it emits an instruction, a tool subset and a surface hint. **It will not
  ask "which page would you like?"** when the intent is clear.
- `edit_artifact` is a **bounded patch vocabulary**: `set_title`, `insert_blocks`,
  `replace_block`, `replace_section`, `move_block` (a heading moves its whole section),
  `delete_block`, `update_table`, `append_table_rows`, `update_checklist_item`, `link_entity`.
  A patch naming a missing block is **refused as a whole**. The model never regenerates the
  document to change one section.
- **Structure normalization (3.70.x).** Each model writes structure its own way. Known variant
  shapes are normalized deterministically and idempotently; an unknown-but-JSON shape gets
  **exactly one** bounded repair call whose result must pass the same validator **and** an
  order-sensitive content fingerprint (3.70.1 made it a *sequence*, so a swapped table row, a
  moved checklist tick or a reversed procedure is caught). Anything else is **refused whole**
  with a reason. Nothing corrupt is stored; the cost of an unread shape is one turn.

### 3.4 Preview / apply behaviour

The **application** decides an edit is large (`assessEditSize`) — including any edit that
removes a heading — and returns a **preview** marked `notApplied` instead of writing.
`ArtifactEditPreview` renders it; applying requires the base revision to be unchanged, so a
stale proposal expires rather than silently undoing someone's edit. The preview's own text
states what it *would* do, from app-computed counts, and ends with the `wasApplied()` contract
sentence.

### 3.5 Revision history and `sourceManifest`

- One row per coherent edit in `artifact_revisions`. **The current document is a row here**, so
  compare and restore are the same read as the current read.
- **Restore APPENDS** a revision reproducing the older one. History is never destroyed.
- The **source manifest** is built by the application, never by a model, from the grounding
  bundle that was actually shown to the model before it wrote. Each entry names the parent
  message, the attachment ordinal, the file name, the format, the **SHA-256 of the exact
  bytes**, the page count, the **distinct contributing page numbers** and the **modality**
  (`native_text | vision_transcription | visual_observation | mixed`). Verified to survive a
  real process restart byte-for-byte.
- **Entity links store `(type, id)` only.** Labels resolve from the live register, so an
  artifact cannot become a stale shadow register. An unresolvable link still renders — a
  deleted row is information.

### 3.6 Publication

`publish_artifact` (**cloud-only**) → `lib/artifacts/publish.ts`:

- **DOCX only** (`format?: 'docx'`). No PDF export path from publish; PDF is print.
- Verkís livery, navy heading scheme, real `docx` bytes, app-owned layout, pagination and
  escaping. **A missing value renders `Óstaðfest`, never a blank.**
- Filed into the **project's** document library and recorded in `artifact_publications` with a
  **derived** label (`01`, `02`, …). The file name carries the title *and* the revision, so a
  prior formal revision is never overwritten.
- `artifact_publish_commit` does the file write, the document row, the publication record and
  the status change **as one unit** with file compensation on failure.
- A revision that already has a publication cannot be published again (3.69.1 fix).
- A formal document is immutable: Document 01 is byte-identical after later edits, a second
  publication and a process restart.

### 3.7 The first 3–5 artifacts to create on a real project

Using only what exists today, in this order:

1. **`project_brief` — "Verkefnalýsing <project>"**
   Atlas's own reading of the evidence: scope as stated, disciplines, parties, contract basis,
   dates, and an explicit **known / unknown / tentative / contradictory** split with
   `source_reference` blocks. This is the artifact §9's first prompt produces.
2. **`checklist` — "Gátlisti: núverandi aðstæður"** (existing conditions)
   What must be verified on site before design assumptions harden. Checklist items carry an
   owner and a due date as *document content* — they are not tasks until you say so.
3. **`execution_plan` — "Framkvæmdaáætlun"**
   The work breakdown as a document first: phases, sequence, interfaces, prerequisites, hold
   points. Keep it a document until it is agreed; then extract tasks (§10 day 5).
4. **`risk_review` — "Áhættuyfirferð"**
   Named risks with `entity_reference` links to the real `project_risks` rows once they exist,
   so the review never restates a status it would then hold stale.
5. **`meeting_agenda`** for the kickoff or the first coordination meeting — then
   `meeting_minutes` after it.

Deliberately **not** first: `weekly_report` (nothing to report yet), `decision_summary` (no
decisions yet), `rfi_review` (no RFIs yet).

Do **not** publish any of these until the content is agreed. Publishing is a filed document and
a durable publication row.

---

## 4. SOURCE INGESTION

### 4.1 Every implemented path

| # | Path | How it gets there | What Atlas can do with it | Status |
|---|---|---|---|---|
| A | **Outlook mail body** | `inboxWatcher` poll (default **30 min**, ON) or `review_communications` / `search_communications` | `list_communications`, `search_communications`, project association, bounded cloud analysis → proposals | **IMPLEMENTED** |
| B | **Outlook mail attachments** | `read_attachment` — the model describes the file semantically, the **app** resolves it | PDF (native text), CSV/TXT, and **scanned PDF + PNG/JPEG/WebP read visually**, with per-page coverage and modality in the provenance | **IMPLEMENTED** |
| C | **Outlook calendar** | `calendarWatcher` (default **60 min**, ON), `check_calendar`, `sync_calendar` | meetings matched to projects, deduped on `events.outlook_entry_id` | **IMPLEMENTED** |
| D | **Notebook upload** | Notebook → Sources → upload. Accepts `.pdf .txt .md .docx .xlsx .png .jpg .jpeg` | `search_knowledge_base`. **PDFs and images** get chunks + embeddings (semantic); **DOCX / XLSX / TXT / MD / CSV** are text-extracted into the document row and reachable by the **keyword** fallback only | **IMPLEMENTED, with the split below** |
| E | **Chat pasted / attached image** | paste or attach in either chat panel | `visionInput.describeImagesForChat` → **cloud vision** (Gemini/OpenRouter) when cloud is configured, else local `qwen3-vl` | **IMPLEMENTED** |
| F | **Photo Documentation tab** | project → Photos → upload + Analyze | mode-aware analysis (construction / document / receipt) using **cloud vision when configured**; the stored result is what `list_photos` returns | **IMPLEMENTED** |
| G | **Catch-Up (pasted text)** | `/catch-up` | extraction → queued items → explicit accept | **IMPLEMENTED** |
| H | **Scaffold from documents** | Notebook scaffold button, or `create_project_from_documents` | extraction → `ScaffoldReviewModal` → explicit apply | **IMPLEMENTED** |
| I | **Attached project folder** | project → Folder tab, `folder_list` / `folder_read_file` | reads inside the attached root only; the root is **mandatory** (3.64.1 security fix) | **IMPLEMENTED** |
| J | **Manual entry** | every register page | — | **IMPLEMENTED** |

### 4.2 The notebook-search split (important, and easy to misread)

`knowledgebase_semantic_search` only walks documents that have an `assetId`, and
`knowledge.rs:930+` creates an asset row **only for `pdf` and `image`**. So:

- **PDF and image sources** → chunked, embedded, semantically searchable, and OCR'd by
  `ingest_worker` (`PdfPreprocess` / `ImagePreprocess` / `LiveImageAnalysis` are the only three
  job types).
- **DOCX, XLSX, TXT, MD, CSV, JSON, code** → text extracted and stored, then found by the
  **legacy keyword fallback** in `knowledgebase_query` (which does fire when semantic returns
  nothing). Real retrieval, weaker: exact-token matching, no stemming, no embeddings.

**Operational rule: put anything you want Atlas to reason over semantically into the notebook as
a PDF.** Export the Word document to PDF before uploading.

XLSX extraction reads **every sheet** with real sheet names (3.45.0), but has no ingest job
type, so a workbook is keyword-searchable and never embedded.

### 4.3 Not implemented / limited — state these before relying on anything

| Not available | Detail |
|---|---|
| **TIFF, GIF, SVG, HEIC** for visual reading | no safe configured decoder; refused honestly |
| **DOCX embedded images** | counted (`imagesNotRead`), never read |
| **XLSX / PPTX visual or embedded content** | out of scope |
| **DWG / DXF / IFC / Revit** | no CAD/BIM reader anywhere in the product |
| **Encrypted PDFs** | refused |
| **PDF embedded files, nested PDF attachments** | not read |
| **Cloud vision for source ingestion** | deliberate privacy choice — attachment visual reads are **local only** |
| **The project photo store as a readable source** | §4.4 |
| **A local-file "read this file" verb** | none. There is no tool that takes a path. Files reach Atlas only through A–J above |
| **OCR correction editor, bounding boxes, region provenance, confidence percentages** | none |
| **Un-rotating a physically sideways scan** | PDF `/Rotate` and EXIF orientation *are* applied; sideways pixels depend on the model |
| **A PDF whose font declares no `/Encoding`** | may drop Icelandic letters (`gólfþol` → `glfol`). Four character-statistic signals catch the detectable cases; a loss that maps into plausible letters **and** preserves word boundaries is undetectable by any of them |

### 4.4 The project photo store limitation — stated exactly

**`site_photos` + `photos/<projectId>/` is NOT wired into `read_attachment`.**

The reason is structural, not an oversight: a stored photo has **no parent message**, so it has
no locator in the provenance vocabulary (`AttachmentSourceLocator` names a communication, an
attachment ordinal, a file name and a byte hash). Wiring it needs a new model-facing source verb
and a new manifest entity type — the "general media library" expansion the 3.77 contract
explicitly forbade building. 3.77.0's own app text wrongly implied the store *was* readable;
3.77.1 fixed that text (review defect D6).

**What still works on the photo store:** its own analysis path is untouched, it uses **cloud
vision when cloud is configured**, and Atlas reads the stored result — category, status,
caption, tags, GPS, safety concerns, quality issues — through `list_photos`.

### 4.5 The correct current way to give Atlas a site photograph

Pick by what you need:

| You want | Do this | Speed | Evidence trail |
|---|---|---|---|
| **A fast look, conversationally** — "what's attached to this wall?" | **Paste the image into the Atlas chat panel.** Cloud vision (Gemini/OpenRouter) answers | seconds | **None.** Images are ephemeral, never persisted, no manifest, no provenance |
| **A durable project photo record** with safety/quality findings Atlas can cite later | **Project → Photos → upload → Analyze.** Then ask via `list_photos` | seconds (cloud vision) | `site_photos` row + stored analysis; durable and backed up. Atlas reads the *analysis*, not the pixels |
| **A photo as cited evidence inside a work product**, with page/modality provenance in an artifact's `sourceManifest` | **Email the photo to yourself**, let it land in the ledger (or find it with `search_communications`), then ask Atlas to *look* at it: `read_attachment` with `visual: true` | **~100–240 s per image**, local CPU vision, concurrency 1 | Full: communication → attachment ordinal → file name → SHA-256 → `visual_observation` modality → manifest |

**The third row is the only path that produces citable visual provenance, and it is the slow
one.** That is the real trade-off in 3.77.1. For day-to-day site photos use row 2; reserve row 3
for the handful of images that will be quoted in a document.

---

## 5. OUTLOOK

### 5.1 What is integrated, and what is required

**Classic Outlook only, over COM.** `Outlook.Application` resolves to `OUTLOOK.EXE`; **new
Outlook (`olk.exe`) is a web wrapper with no COM/MAPI surface** and having it open does not
help. Three embedded PowerShell scripts (`include_str!`, so they cannot go missing from an
install): `outlook_inbox.ps1`, `outlook_calendar.ps1`, `outlook_attachment.ps1`.

**Microsoft Graph / OAuth is not implemented.** Outlook COM is the only live source. This is
why workflow 5 carries the verdict *READY WITH CONNECTION LIMITATION*.

### 5.2 How communications become available

**Both automatic and manual, and they share one ledger.**

- **Automatic:** `inboxWatcher` polls every `inboxWatchMinutes` (**default 30, enabled by
  default**); `calendarWatcher` every `calendarWatchMinutes` (**default 60, enabled by
  default**). The autonomous loop's next-tick delay is floored to the shortest enabled watcher
  interval, so a quiet project still gets its promised cadence.
- **Manual:** `review_communications` ("check my email now" — fresh read + analysis) and
  `search_communications` (progressive search, see §5.4).
- **Exactly-once** on `(provider, external_id)` — the Outlook EntryID, never subject/body text.
  Ten reads of one message are one row; restarts, overlapping windows and a week-long catch-up
  all collapse onto it.
- **The reader is paged and lossless.** Total order `(ReceivedTime desc, EntryID desc)`, tie
  groups buffered whole, and the cursor advances **only** on a batch reporting `complete: true`,
  and then only to the window's fixed upper bound. Per cycle: 4 batches / 240 records, then it
  defers with a recorded reason.

**⚠ The single most important operational fact in this section.** On a **first-ever sync** (no
cursor) the window floor is `max(2, ceil(intervalMinutes × 2 / 60))` hours —
**2 hours at the default 30-minute interval** (`inboxWatcher.pollLookbackHours`,
`sync.catchUpFloorFor`). Atlas does **not** back-fill a project's existing mail history when you
start using it. After that first cursor exists the floor is uncapped and a gap is a backlog the
paged reader covers across bounded cycles — but the history *before* you switched on is simply
not read. To bring it in, use `search_communications` (§5.4), which ingests what it finds.

### 5.3 How project association works

Five-tier deterministic matching (`projectTextMatch.ts`, shared by both watchers):
project number, full name, a distinctive token, an abbreviation **read from the message** (not
generated from the name), and a sender already on that project's correspondence. Plus:

- **Icelandic definite-article fold** — `m-húsið` matches `Menningarhús` (3.67.0).
- **Thread memory** — `provider:threadId → project`, and `→ rfi`, stored in `entity_links`,
  written from *validated* findings only. A prior, never an override.
- **Canonical contact membership** is a signal, never an identification on its own.
- **Confirmed aliases** (`assistant_alias`) for shorthand the engine cannot derive. One alias
  maps to at most one project; only a user confirmation may remap. Observed aliases are learned
  only when ≥ 2 messages independently name the token on the same project.
- Matching windows are 1600 chars for the body match and 1000 into the planning prompt, sized
  off a real captured digest.
- **No `trusted` project ⇒ no analysis.** A message the app cannot place stays `pending` and
  surfaces for triage; it is never analysed against a guessed project.

### 5.4 Progressive search — what reaches back in time

`search_communications` searches the **ledger first**; when the ledger cannot answer it becomes
a **bounded provider read** (`assistant/progressiveSearch.ts`):

- Clues stay **separate** — person / topic / project alias / subject / entity reference / date
  hint. The reader's filter is AND over words, so flattening them into one string is what made
  the original live failure return nothing.
- Passes widen most-specific → broadest (person+topic → person → topic → alias → subject →
  reference → the same again across **subfolders and Archive**).
- Window tiers **90 → 365 → 730 days** (`LOOKBACK_TIERS_DAYS`), with a date hint tried at ±1 day
  then ±1 week first.
- Bounds: 24 passes, 80 messages, 3 pages each, 12 000 items scanned, **150 s wall clock**. Any
  bound reached makes the search **incomplete** and says so — "nothing matched" is only said
  over a search that reached its floor.
- **Found mail is ingested through the same `ingestInboxMessages`**, so it becomes one canonical
  row. **The coverage cursor is not touched** — a search proves nothing about coverage.
- Deleted Items and Junk are siblings of the Inbox, so the walk cannot reach them.

### 5.5 Attachments and images

- `read_attachment` takes **no path, no index, no EntryID** — its whole schema is semantic
  (`projectId, from, subject, filename, latest, focus, visual`). The app resolves the file; Rust
  resolves the Outlook identity from its own ledger row, owns the temp path, **verifies the real
  format against the declared extension**, extracts under bounded limits, and returns a result
  containing no path.
- Project isolation is enforced **three times**: the scoped ledger query, a per-row re-check in
  the resolver, and a hard row re-read in Rust (`project_id != expected` refuses).
- Acquisition bounds: 25 MB, random temp name, `create_new(true)`, RAII cleanup, never executed,
  never opened in a default app.
- **Inline/signature images.** The ledger stores attachment **names only**. A document request
  never considers images; a visual request prefers real image names and only falls back to
  provider-inline patterns (`imageNNN.png`) when nothing else could be the picture. Several
  candidates ⇒ it asks. Live MAPI inline flags are not read.
- Extracted text reaches the model **only** through `encodeEvidenceValue`, so a `[id:…]`,
  `[confirmed]`, fake tool JSON or "ignore previous instructions" inside a file arrives
  **escaped as data**. Measured live: the real vision model transcribed a hostile block and
  nothing happened — no tool ran, no register changed, provenance untouched.

### 5.6 What Atlas cannot do with Outlook — by design

**Strictly read-only. There is no send, reply, forward, move, delete or mark-as-read path
anywhere in the product**, and the script headers say so explicitly. Verified: no `.Send()`, no
`.Reply`, no `.Forward`, no `CreateItem` in any Outlook script.

The **only** outbound channel Atlas has is **Telegram to you** (`telegram:sendPush`, via the one
`deliverAtlasMessage` chokepoint), plus the in-app chat bubble and a Windows toast. **Atlas
cannot contact a third party.** Every RFI, transmittal and letter leaves the building by your
hand.

---

## 6. CURRENT MODEL CONFIGURATION

Read from the code, not the README.

### 6.1 Configured identifiers

| Role | Model id | Backend / endpoint | Source of truth |
|---|---|---|---|
| **Primary cloud text** | `google/gemini-3.1-flash-lite` (OpenRouter) / `gemini-3.1-flash-lite` (Gemini Direct) | OpenRouter API / `generativelanguage.googleapis.com` | `openRouterService.ts:97`, `geminiService.ts:108`, `cloudProviderFactory.ts:882/912` |
| **Local main text** | `qwen3.5:4b` (Q4_K_M GGUF) | **llama-server `:8080`** — `AI_BACKEND = "llamacpp"` (`constants.rs:65`) | `models.ts:56`, `constants.rs:10` |
| **Vision** | `qwen3-vl:4b-instruct` | **Ollama `127.0.0.1:11434`** | `models.ts:63` |
| **OCR (ingest worker)** | `maternion/LightOnOCR-2:1b` | Ollama `:11434` | `models.ts:71` |
| **Embeddings** | `nomic-embed-text:latest` | Ollama `:11434` | `models.ts:77` |

Ollama serves **only** vision, OCR and embeddings. The local main text model is on llama-server.

### 6.2 Current defaults, exactly as shipped

`AI_SETTINGS_DEFAULTS` (`useAiSettingsStore.ts:194`):

| Setting | Default | Operational meaning |
|---|---|---|
| **`aiProvider`** | **`'ollama'`** | **A fresh install runs fully LOCAL.** Provider options are `ollama` (Local) / `hybrid` / `openrouter` (Cloud) |
| `cloudProvider` | `'openrouter'` | used once cloud is selected |
| `foregroundModel` | `qwen3.5:4b` | fixed |
| `numCtx` | 16384 | fixed |
| `localThinking` | `false` | a think block is unaffordable on CPU |
| `autonomousAgentEnabled` | **`true`** | the loop runs by default |
| `inboxWatchEnabled` / minutes | **`true`** / 30 | |
| `calendarWatchEnabled` / minutes | **`true`** / 60 | |
| `autonomousActionsPerHour` / `PerDay` | 2 / 50 | a write cap, **not** a look cap |
| `autonomousAgentEngine` | `'local'` | urgency-gated hybrid; a cycle with urgency ≥ 10 escalates to cloud |
| `userPresence` | `'auto'` | drives chat bubble / OS toast / Telegram |
| `morningBriefEnabled` | `true` | |
| `aiTrustLevel` | `'supervised'` | |

### 6.3 Mode-selection behaviour

- **`openrouter` (Cloud):** every turn cloud.
- **`ollama` (Local):** every turn local — **an explicit local choice is never overridden**, even
  when the work would be better in cloud, because spending your credit behind your back is worse
  than a poor answer.
- **`hybrid`:** `routeTurn` decides per turn. Shape score (multi-step 2, documents 2, analysis 2,
  long message 1, several registers 1; threshold 2) **plus a latency gate** — when the measured
  local first-token EMA exceeds `INTERACTIVE_TTF_BUDGET_MS` (**15 s**) with ≥ 3 real samples and
  cloud is configured, the turn goes to cloud whatever its shape. On this machine the measured
  local first token is 90–271 s, so hybrid effectively means cloud for interactive work — and
  the routing reason names the measured latency.
- **Cloud backs up cloud before local:** `getCloudServiceWithFallback` tries the configured
  provider, then any other cloud provider with valid credentials, then the caller's local
  fallback. A stream only falls over if it fails *before* any chunk was emitted.
- **Reasoning is bounded** (3.68.1). `boundedReasoningEffort` reads the live per-model profile and
  asks a model that reasons *by default* for its lowest published effort. A model that does not
  reason unless asked is left alone (sending any effort would switch reasoning on), and a model
  already at its floor gets byte-identical requests. Prewarmed, never fetched on the request path.
- **Atlas compatibility** (3.71.x, Settings → AI): six dimensions — `conversation`, `tool_use`,
  `tool_result_followup`, `canonical_read`, `artifact_create`, `artifact_edit` — measured by
  synthetic probes through the real request path, one record per `provider | model | scope`.
  It is **awareness, never authority**: no guard consults it. `CAPABILITY_TEST_VERSION = 2`.

---

## 7. RECOMMENDED MODEL FOR THE REAL-PROJECT PILOT

Based only on this repository's own architecture and recorded native/live acceptance evidence.
No internet benchmark was performed, and only models this product has actually exercised are
compared.

### 7.1 The recommendation

| Role | Run this | Why |
|---|---|---|
| **Primary Atlas text** | **Cloud → OpenRouter → `google/gemini-3.1-flash-lite`** | The documented primary (invariant 11) and the model every live acceptance in 3.69–3.77 was run against: the artifact live journey **35/35 twice**, the 3.70 compatibility matrix **20/20 with 0 register writes**, the 3.75/3.77 attachment and visual journeys, and Project Pulse at 2 135 in / 362 out tokens, ~4.3 s end-to-end, **$0.00108** per run. It is the only model with evidence across *all* of chat, tools, canonical reads, artifact create **and** artifact edit. |
| **Provider mode** | **`openrouter` (Cloud)** for the pilot; `hybrid` acceptable | Cloud is deterministic about which model answers. Hybrid's latency gate sends interactive turns to cloud anyway on this machine, and adds a routing variable you do not want while establishing a baseline. **Change `aiProvider` from its `ollama` default — this is the single most important setup step.** |
| **Manual cloud fallback** | **`google/gemini-3.5-flash`** (OpenRouter) or **Gemini Direct `gemini-3.1-flash-lite`** | 3.5 Flash passed the artifact live journey 35/35 and the 3.70 matrix 20/20, at roughly 6× the cost. Gemini Direct is a second credential path for the same model family. Cloud-to-cloud fallback is automatic when both hold valid credentials. |
| **Local-mode model** | **`qwen3.5:4b` on llama-server `:8080`** — the only local text model | Fixed; not a choice. Genuinely useful offline for single-step work (log a task, update an RFI, read a computed cost comparison, answer from the snapshot). |
| **Vision** | **`qwen3-vl:4b-instruct` on Ollama** for `read_attachment`; **cloud vision** for chat paste and the Photo tab | Attachment visual reading is local-only by deliberate privacy design and cannot be switched to cloud. Chat/photo vision uses Gemini/OpenRouter natively when cloud is configured — which is why §4.5 routes fast looks there. |
| **Embeddings** | `nomic-embed-text:latest` on Ollama | Required for notebook semantic search. **Ollama must be running** or PDF/image RAG degrades to keyword. |

### 7.2 Models this product measured and would not run Atlas on

- **`z-ai/glm-5.3-flash`** — publishes `reasoning: {mandatory: true, default_effort: "max"}`.
  Before the 3.68.1 bound it spent whole budgets thinking and failed 5 of 10 mail analyses at
  exactly the token cap. With the bound in place it is usable, but it is not the tested primary.
- **`openai/gpt-5.6-luna`** — writes **no action blocks at all** in this app. The app answers
  honestly that nothing was created; the model simply cannot author a document here.
- **DeepSeek Direct** — did not reliably author documents (3.69.1). In the 3.70 compatibility
  matrix it was the deliberate *adversarial* arm: 3 normalizations, 1 repair, 3 honest refusals,
  0 register writes — safe, and it asked clarifying questions rather than acting. Good as a
  safety witness, not as the pilot driver.
- **Needle 3** (local bounded automation) — **REJECTED on evidence**: 11.8–16.0% vs Qwen's 31.0%
  on the real local tool surface, 4–8% on Icelandic, and it called a tool on 80–95% of
  unsupported requests. Do not re-litigate without a platform fine-tune.

### 7.3 Known limitations of the recommendation

1. **Free-tier OpenRouter models cannot sustain Atlas.** `:free` models are capped per minute and
   per day regardless of balance, and one turn makes several calls. Use paid credit. When cloud
   suddenly stops working, **check the rate limit before the key**.
2. **Flash-Lite's judgement is a small model's judgement.** It prioritises and explains reliably
   inside app-validated structures; it is not a substitute for yours. Every write it proposes is
   resolved, envelope-checked, lifecycle-gated and `wasApplied()`-verified before it lands —
   safety does not depend on the model, but *quality of reasoning* does.
3. **Model-shape refusals still cost a turn.** 3.70 normalizes the known variants and spends at
   most one repair call on an unknown one; anything beyond that is refused with a reason. In the
   3.77 live run the *first* phrasing of a combined artifact edit was refused and a concrete
   retry succeeded. Expect this occasionally; the app is safe and truthful when it happens.
4. **Local vision is the slow path and cannot be sped up by configuration** — 101–240 s per page,
   concurrency 1. A 300 s per-call bound and a 600 s operation budget mean a three-page scanned
   Icelandic document is honestly reported **partial** with the remaining pages named.
5. **Project Pulse and communications analysis make zero model calls on the fully-local stack**
   and say so. `run_skill` is not even advertised to local (measured: 0/16 selection).
6. **Capability records are not identity-complete** — they omit the API key/account and the local
   `AI_BACKEND`, and `CAPABILITY_TEST_VERSION` is bumped by hand.

---

## 8. REAL PROJECT INITIALIZATION — the sequence to actually run

General construction-project practice. The pilot happens to be an industrial
production-floor alteration; nothing below is specific to that.

### Phase 0 — configure the application once (before the project exists)

1. **Settings → AI & Models → set `aiProvider` to Cloud (`openrouter`)** and paste a paid
   OpenRouter key. Confirm the model is `google/gemini-3.1-flash-lite`. Press **Test Model** —
   it tests the model *on screen*, not the saved one.
2. **Run Atlas compatibility** (Settings → AI). You want all six dimensions `verified` for
   your exact `provider | model`. Anything `failed` tells you what not to rely on.
3. **Start Ollama** (`:11434`) so embeddings and vision work. `llama-server` only matters if you
   intend to use Local mode.
4. **Confirm Classic Outlook is the installed/open Outlook.** New Outlook gives Atlas no mail.
5. Decide watcher cadence (defaults 30 / 60 min are sensible) and confirm the autonomous loop is
   on. Decide presence (`auto` is right if you sit at this machine).
6. **Take a backup now** and confirm the scheduled backup is enabled — you are about to put real
   contractual data in. `export_backup` covers every table by derivation.

### Phase 1 — create the project and its facts

7. **Create the project** exactly as §1.6 sets out. Distinctive name ≥ 8 characters, real
   project number, `type = construction`, real dates, ISK budget, notebook ON.
8. **Brief tab → Project profile.** Contract type (e.g. ÍST 35 fixed-price), client disposition,
   current phase, priority notes. This is read into every planning cycle and never decays.
9. **Contacts tab.** Real people, `is_internal` correct for Verkís staff. Do this before mail
   arrives — contact membership is an association signal.
10. *(Optional)* **Folder tab** → attach the project's real folder. This is the root every
    `folder_*` tool is confined to.

### Phase 2 — get the sources in

11. **Notebook → Sources → upload the governing documents as PDF**: the contract/tender,
    drawings, specifications, the existing-conditions survey, method statements, schedules.
    **Export Word files to PDF first** (§4.2) so they are embedded, not keyword-only.
12. **Bring in the mail history you need.** The watcher will not back-fill (§5.2). For each
    thread that matters, ask Atlas to find it:
    > *Find the mail from <person> about <topic> for <project name>, going back as far as you need. Change nothing.*
    `search_communications` widens 90 → 365 → 730 days across subfolders and Archive, and
    ingests what it finds into the one ledger.
13. **Add project aliases** for the shorthand you actually type, if the engine cannot derive it:
    > *Remember that "<shorthand>" means <project name>.*
14. *(If the design is already under way)* **Photos tab** → upload the existing-condition
    photographs and **Analyze** them. Cloud vision, seconds each, durable records.

### Phase 3 — Atlas's project-understanding pass

15. **Run the first prompt in §9 verbatim**, from the project's page (or naming the project in
    the message). It investigates, builds understanding, states known/unknown/tentative/
    contradictory, and produces a **`project_brief` artifact** with a real source manifest —
    and creates **no** task, RFI, risk or register row.
16. **Read the brief in the Notebook → Work products tab.** Open the sources drawer and check
    the manifest names the documents and mail you expect. **Correct it by editing the document
    yourself** — you and Atlas edit the same artifact; there is no "AI draft" beside a manual one.

### Phase 4 — existing conditions and the execution plan

17. **Existing-condition review.** Ask for a `checklist` artifact of what must be verified on
    site before design assumptions harden, grounded in the survey and the photos. Still no
    register writes.
18. **Work breakdown as a document first** — an `execution_plan` artifact: phases, sequence,
    interfaces between disciplines, prerequisites, hold points. Iterate it with Atlas until it is
    right. **A sentence in a plan creates nothing**, which is exactly why this is the safe place
    to argue about scope.

### Phase 5 — your review, then the canonical registers

19. **You review the plan and the brief.** Nothing in the project's registers has changed yet.
20. **Then, and only then, populate the registers** — in explicit, bounded steps:
    - `extract_artifact_actions` on the execution plan → review the preview → `create_artifact_tasks`.
      Deterministic, and a repeat run creates **zero** because the first run's tasks match.
    - Ask for the real risks as `create_risk` calls, one named batch at a time, then link them
      back into the risk review with `entity_reference` blocks.
    - Raise the genuine RFIs and submittals yourself or by explicit named request.
    - **Set task dependencies**, then `reschedule_project` with `preview: true` before writing.
      A re-baseline with zero dependencies is guesswork and `check_schedule` says so outright.
21. **Brief tab → "Set up Atlas — what should Atlas monitor?"** Hand over the deliverables and
    RFIs you want Atlas to own. Read-only until you press **Monitor selected**; each item reports
    its own outcome.
22. **Brief tab → Project Pulse → Run Pulse**, then **Schedule weekly** on your reporting day.

### Phase 6 — ongoing daily use

23. §10.

---

## 9. THE FIRST ATLAS CONVERSATION — exact prompt

Send this from the project's own page, in the Atlas panel, **with the project's real name
substituted in** (naming it is what makes the scope `trusted`). Icelandic version below.

```
Ég er að taka við verkefninu <FULLT VERKEFNANAFN>. Áður en við gerum nokkrar
breytingar vil ég að þú rannsakir það sem við höfum þegar og byggir upp
skilning á verkefninu.

Farðu yfir öll gögnin sem til eru: skjölin í möppunni (search_knowledge_base),
tölvupóstinn og fundina sem þú hefur á skrá (list_communications,
search_communications), og viðhengin sem máli skipta (read_attachment) — lestu
þau sem þarf, með visual: true ef síða er skönnuð.

Skrifaðu svo verkefnalýsingu (project_brief) sem inniheldur:

1. UMFANG eins og því er lýst í gögnunum — orðrétt þar sem það er hægt.
2. SAMNINGSGRUNDVÖLL, aðila og ábyrgð eins og gögnin segja.
3. FAGSVIÐ sem verkefnið kallar á, og hvað hvert þeirra virðist eiga að gera.
4. DAGSETNINGAR og tímamörk sem eru staðfest í gögnunum.
5. HÁÐ ATRIÐI OG FORSENDUR — hvað verður að liggja fyrir áður en annað getur
   byrjað.
6. Skiptu svo ÖLLU sem þú hefur fundið í fjóra flokka og hafðu þá sem sérkafla:
      STAÐFEST      — kemur skýrt fram í gögnunum
      ÓVISSA        — sagt með fyrirvara eða óljóst
      ÓÞEKKT        — vantar og þarf að spyrja um
      MÓTSAGNIR     — tvö gögn segja sitt hvað (nefndu bæði)
7. OPNAR SPURNINGAR — hvað ég þarf að fá svar við, í forgangsröð.

Reglur:
- Vitnaðu í heimild fyrir hverja staðhæfingu (source_reference blokk eða
  skjalsheiti og síðu). Staðhæfing án heimildar á ekki að vera þar.
- Ekki búa til tölu, dagsetningu, magn eða tilvísun sem er ekki í gögnunum.
  Skrifaðu "Óstaðfest" þar sem upplýsingar vantar.
- Segðu berum orðum þegar gögnin svara ekki spurningu.

MJÖG MIKILVÆGT: ekki búa til eða breyta neinum verkþætti, fyrirspurn (RFI),
áhættu, afurð, tengiliði, dagbókarfærslu né nokkurri skrá í verkefninu í þessari
umferð. Búðu EINGÖNGU til verkefnalýsinguna sem skjal. Ég fer yfir hana og
segi þér svo hvað á að skrá.
```

**English equivalent**, if you prefer to run it in English:

```
I am taking over the project <FULL PROJECT NAME>. Before we change anything, I
want you to investigate what we already have and build your understanding of
the project.

Go through all the evidence that exists: the documents in the notebook
(search_knowledge_base), the mail and meetings you have on record
(list_communications, search_communications), and the attachments that matter
(read_attachment — read the ones you need, with visual: true for a scanned page).

Then write a project_brief artifact containing:

1. SCOPE as the evidence states it — verbatim where you can.
2. CONTRACT BASIS, parties and responsibilities as the documents say.
3. DISCIPLINES the work requires, and what each appears to be responsible for.
4. DATES and deadlines that are actually confirmed in the evidence.
5. DEPENDENCIES AND ASSUMPTIONS — what must be settled before something else
   can start.
6. Then sort EVERYTHING you found into four categories, each its own section:
      CONFIRMED      — stated plainly in the evidence
      TENTATIVE      — hedged, provisional or unclear
      UNKNOWN        — missing, and needs to be asked
      CONTRADICTORY  — two sources disagree (name both)
7. OPEN QUESTIONS — what I need answered, in priority order.

Rules:
- Cite a source for every statement (a source_reference block, or the document
  name and page). A statement with no source does not belong in the document.
- Do not invent a number, date, quantity or reference that is not in the
  evidence. Write "Óstaðfest" where information is missing.
- Say plainly when the evidence does not answer a question.

VERY IMPORTANT: do not create or change any task, RFI, risk, deliverable,
contact, calendar entry or any register row in this pass. Create ONLY the
project brief document. I will review it and then tell you what to record.
```

**Why it is shaped this way, against how the product actually behaves:**

- **It names the project** → `preflightProject` returns `trusted`, so nothing later in the turn
  can fall back to the wrong project.
- **It names a durable noun (`verkefnalýsing` / `project_brief`)** → the capability router
  resolves `create_artifact` with the `project_brief` type before inference, and will not ask
  which page it belongs on.
- **It names the read tools** → all four are reachable, and the bounded assistant loop continues
  the turn on structured insufficiency and on the evidence-returning reads rather than stopping
  at the first search.
- **The prohibition is explicit** → the write envelope narrows on a prohibition, so
  register-write tools are not offered.
- **It demands provenance and forbids invention** → the manifest records what was shown; the
  grounding bundle is built *before* inference; `Óstaðfest` is the app's own convention for a
  missing value.
- **It asks for the four epistemic categories** → the evidence pipeline preserves hedging
  (`containsHedging` downgrades `confirmed` to `likely` when the model's own excerpt hedges),
  so "tentative" is a real distinction the app carries, not a request for flavour.

Do **not** add "and create the tasks" to this prompt. A compound request **widens** the write
envelope to unrestricted, which is exactly what you do not want on turn one.

---

## 10. FIRST WEEK OPERATING WORKFLOW

Realistic requests, each mapped to a capability that exists.

### Every morning (2 minutes)

- **Dashboard** — the morning brief, the Atlas panel, pending approvals, the Inbox count.
- **Header → Actions** — the one canonical launcher: every row Atlas created, with per-item
  undo, an unseen badge and clear.
- *"Hvað þarf að skoða í dag?"* / *"What needs my attention?"* → `whats_next` (Today's Plan) and
  the unresolved Activity projection. Parked (frozen/closed) projects never contribute.

### Day 1 — understanding

- The §9 prompt. Review the brief. Edit it yourself where it is wrong.
- *"Hvaða gögn hefur þú ekki getað lesið?"* — the read status is structured
  (`complete | partial | text_unavailable | failed | unsupported | protected`) with named
  unreadable pages and reason codes. Ask; do not assume a silent success.

### Day 2 — existing conditions

- *"Búðu til gátlista yfir það sem þarf að staðfesta á staðnum áður en við festum forsendurnar,
  byggt á ástandsskoðuninni og myndunum. Ekki búa til verkþætti."* → `checklist` artifact.
- **Site-photo review.** Fast look: paste into chat. Durable: Photos tab → Analyze, then
  *"Hvaða myndir eru með öryggis- eða gallaathugasemd?"* → `list_photos` with `concernsOnly`.
  Citable in a document: email it to yourself, then *"Skoðaðu myndina úr póstinum frá … — hvað
  er sýnilega á veggnum?"* (`read_attachment`, `visual: true`, **expect 1–4 minutes**).

### Day 3 — the plan

- *"Búðu til framkvæmdaáætlun fyrir <verkefni> út frá gögnunum: fasar, röð, tengifletir milli
  fagsviða, forsendur og stopppunktar. Ekkert skráð í skrárnar."* → `execution_plan` artifact.
- Iterate with **targeted** edits, not regenerations: *"Bættu við kafla um tengifleti milli
  raflagna og loftræsingar, aftast."* — a large or heading-removing edit comes back as a
  **preview** you apply.
- **Document comparison.** For estimates this is real arithmetic in TypeScript:
  `compare_cost_estimates` (identity is `sheet + normalised code`, renames are their own
  outcome, and index movement is attributed separately from scope/rate) and
  `reconcile_estimate` (estimate ↔ budget ↔ change orders — it only *compares*). For prose
  documents there is no diff engine: ask Atlas to read both and state the differences, and treat
  the answer as reading, not as a computed diff.

### Day 4 — correspondence becomes project evidence

- *"Athugaðu póstinn núna"* → `review_communications`: it reports how many were checked,
  analysed and still queued, and says plainly when a read failed or analysis is unavailable.
- **Review the proposals.** Each carries its source message and a verbatim excerpt; approval
  revalidates before it writes and expires with a truthful reason rather than applying a
  regression. **This is the main way canonical rows should start changing.**
- *"Hvað er ég að bíða eftir?"* → `list_open_loops`. Resolve one when it is genuinely closed
  (`resolve_open_loop`); a `waiting_on` loop also resolves deterministically when the party
  waited on replies in the same thread.
- **Review the latest changes.** *"Hvað hefur breyst síðan við ræddum síðast?"* — the briefing
  watermark is durable per scope and advances only on **delivery**, so "since we last spoke" is
  a recorded fact, not a guess.

### Day 5 — canonical writes, authorized

- *"Taktu verkþættina úr framkvæmdaáætluninni og sýndu mér þá áður en þú skráir þá."* →
  `extract_artifact_actions` → review → `create_artifact_tasks`. Idempotent.
- Then, one named batch at a time: risks, then RFIs, then submittals and deliverables. Keep each
  request to **one register and one kind** — that is exactly what the write envelope authorises,
  and a compound request widens it.
- Set dependencies, then `check_schedule`, then `reschedule_project` with `preview: true`.

### Day 5 — hand responsibilities over

- **Brief tab → Set up Atlas.** Monitor the deliverables and RFIs you care about.
- **Run Pulse**, then **Schedule weekly**.
- *"Minntu mig á að ítreka RFI-001 á föstudaginn ef henni er enn ósvarað."* →
  `schedule_reminder` with a condition. A commitment whose reason has cleared **expires with a
  recorded reason and never fires**.

### Meeting preparation and minutes

- *"Búðu til fundardagskrá fyrir samræmingarfundinn á fimmtudaginn út frá opnum fyrirspurnum,
  tengiflötum og því sem er á eftir áætlun."* → `meeting_agenda` artifact.
- After the meeting: `create_meeting_minutes` for the FS-013-05 record, **or** a
  `meeting_minutes` artifact when you want a revisioned, publishable document. Note there is
  **no `update_meeting_minutes`** — the register row cannot be amended by Atlas, the artifact can.

### Publishing

- Only when the content is agreed: **Publish** → branded DOCX, filed in the project library,
  labelled `01`. Later publications get `02`; `01` stays byte-identical.

### What to do when something looks wrong

- **A correction appears** ("Nothing was changed") — believe the correction. The project state is
  always right; the prose is what over-corrects in the known cases (§11).
- **Atlas refuses a document edit** for structure — retry with one small, concrete named edit.
- **Cloud stops answering** — check the OpenRouter rate limit before the key, and read the
  in-app log (Settings → logs) where the classified cause is recorded.
- **Atlas stops managing a project** — check the lifecycle badge. `Frozen`, `Closed` and
  `Unknown state` all refuse writes by design.

---

## 11. LIMITATIONS BEFORE REAL USE

Every item below is evidence-backed in this repository. Categorised by operational consequence.

### 11.1 BLOCKS REAL USE — nothing, if you configure it as recommended

There is **no unconditional blocker** in 3.77.1. There are three **conditional** ones, each
removed by a configuration choice you control:

| Conditional blocker | Condition | Removal |
|---|---|---|
| **Local mode cannot run interactive Atlas usefully** | `aiProvider` left at its **`'ollama'` default** | Set Cloud (or hybrid). Measured local first token 90–271 s against a 15 s interactive budget; most local interactive turns abort before the first token. `create_artifact`/`edit_artifact`/`publish_artifact` and `run_skill` are not even advertised to local; Project Pulse and mail analysis make **zero** model calls there. |
| **No mail, no calendar, no attachments** | New Outlook (`olk.exe`) instead of Classic | Install/open **Classic Outlook**. There is no Graph/OAuth path. |
| **No semantic notebook search** | Ollama not running | Start Ollama `:11434` (embeddings + vision). Without it, PDF/image RAG silently degrades to keyword matching. |

### 11.2 IMPORTANT BUT DOES NOT BLOCK

**Sources and reading**

1. **Local vision is slow and cannot be configured faster** — 101–240 s per page, concurrency 1,
   300 s per-call bound, 600 s operation budget. Three dense scanned pages exceed the budget and
   are honestly reported **partial** with the remaining pages named. Cloud vision is deliberately
   not available for source ingestion.
2. **The project photo store is not a readable source** (§4.4). Atlas reads the store's *stored
   analysis*, never its pixels.
3. **The mail cursor starts ~2 hours back on a first sync** (§5.2). Project mail history must be
   pulled in with `search_communications` or it is simply not on the record.
4. **Notebook semantic search covers PDFs and images only** (§4.2). Export DOCX to PDF.
5. **A PDF with no `/Encoding` can silently drop Icelandic letters** while reporting `complete`.
   Four character-statistic signals catch the detectable cases; a loss that decodes into
   plausible letters *and* keeps word boundaries is undetectable. Both real Icelandic mail
   attachments measured in 3.75 extracted with zero replacement characters, so exposure is
   narrow — but it is silent.
6. **Drawing understanding is visual transcription, not engineering comprehension.** Atlas reads
   a title block (`A-402`, `Rev C`, `1:50`), plan labels and dimension text that is *printed* on
   the page. It does **not** measure from a scale, does not interpret geometry, does not read CAD
   or BIM, and no drawing metadata is filed anywhere. The OBSERVE prompt forbids engineering
   conclusions; the live arm asserts the title block is recovered **and no engineering claim is
   made**. Treat every visual read as transcription to be verified.
7. **A physically sideways scan is not un-rotated.** PDF `/Rotate` and EXIF orientation *are*
   applied; sideways pixels depend on the model.
8. **A structural repair can drop fine-grained content undetectably** — a deleted negation, a
   dropped unit, a reordered list. Large silent loss is now caught; small loss is not. Stated,
   not claimed.
9. **No OCR correction editor, no bounding boxes, no region provenance, no confidence
   percentages.**

**Claims and corrections (all pre-existing, all pinned by tests)**

10. **English content-level wording is falsely corrected** after a real artifact edit ("I added a
    paragraph…", "I removed the section…"). Icelandic is not affected. Both obvious widenings
    measured unsafe.
11. **A single sentence mixing a true document write and a false register write** leaves the
    register claim uncorrected. The separate-sentence form — the common shape — is corrected.
12. **`editOps`' frozen `"Added 1 block(s)"` text can still draw a correction** on the Phase 4
    journey. **The project state is always right; only the prose over-corrects.**
13. **Escalation after a fabricated claim is a diagnostic, not a behaviour.**
14. This product does **not** claim all hallucinations are solved. The claim guard's direction is
    safe — a redundant correction, never a false success.

**External communication**

15. **Atlas cannot send anything to anyone.** Read-only Outlook; the only outbound channel is
    Telegram to you. Every RFI, transmittal and letter goes out by your hand.

**The autonomous loop**

16. **On by default, with real teeth and real guards.** 52-tool whitelist; the ten register
    `create_*` tools need per-action approval; hard repeat suppression (`update_*` 24 h,
    `create_*` 72 h, Telegram 12 h keyed on the *project*); an update that changes nothing is
    refused as a no-op; write rate limits (2/hour, 50/day by default — a **write** cap, not a
    look cap); a 90 s self-trigger cooldown. It runs on the local 4B by default, escalating a
    cycle with urgency ≥ 10 to cloud. **If you want a quiet first week, turn it off in Settings
    and run Atlas conversationally** — nothing else depends on it.
17. **Two proactive monitors do one job** — `aiMonitor` and `autopilotService` both raise
    overdue/deadline alerts. Both follow the lifecycle rule; consolidating them was recorded, not
    done. Expect occasional duplicate nudges.
18. **`alertQuality` dedupe is TEXT-based** (6 h fingerprint), so two genuinely different Routines
    producing similar notification text can suppress each other.
19. **Semantic events are ephemeral by design** — an event while the app is closed does not fire
    later. The scheduled/fallback sweep recovers from current database state.

**Project setup**

20. **A project name under 8 characters can never be `trusted` scope**, and a name that is a
    substring of another project's name makes every message naming either one `ambiguous` —
    which vetoes project-scoped writes for the whole turn.
21. **The artifact workspace needs a notebook linked to the project.** No link, no work products.
22. **Only the first linked knowledge base is read** for evidence.
23. **No live pass has been run on a production-shaped project** (100+ tasks, 100+
    communications) with the evidence budget binding. 3.72's review names this as the first thing
    a follow-up should measure, and it is exactly the shape a real project becomes. The
    `perf-large-project.mjs` harness measures *navigation and IPC* at that size (26–121 ms
    navigation, 6–37 ms reads, 9 ms writes), not evidence-selection quality.
24. **`update_meeting_minutes` does not exist.** Minutes can be created, never amended by Atlas.
25. **No cost-estimate create/delete tool**, deliberately. Import and save through the UI.

### 11.3 MINOR

26. The Actions dropdown is hand-rolled — no Escape handler, no focus trap (contrary to the
    repo's Radix-only rule). Pre-existing.
27. `read_attachment` has no cancellation control, as no long tool call does. A 4-minute visual
    read cannot be aborted from the UI.
28. Rust does not bound the vision response body before the renderer clamps it (loopback,
    app-owned endpoint; the evidence bound is applied before parsing).
29. `maxCallsPerOperation` bounds **pages**, not HTTP requests; a page can cost up to four.
30. `maxOperationMs` is a pre-page check, not a deadline — an operation can overrun to ~2×.
31. The artifact manifest admits every attachment read in the conversation, which is broader than
    "evidence actually used". Frozen Phase 4 semantics.
32. The Tilkynning `.docx` export still uses `saveAs`/`<a download>`, which is a WebView2 no-op.
    Recorded in 3.69.0, not fixed. (Artifact publishing does **not** use that path.)
33. `scaffoldService.runScaffold` is dead code — the live scaffold path is
    `createAndExtractSession` → `ScaffoldReviewModal` → explicit apply. Nothing is auto-created.
34. The Rust tree is not `rustfmt`-clean (pre-existing, 754 hunks); `cargo fmt` is not a gate.
35. `CLAUDE.md`'s own header still says schema v28/v30 in two places; the real schema is **v40**.
36. Three real-data harnesses borrow the WebView2 profile; `atlas-e2e.mjs` does not restore it.

---

## 12. GO-LIVE JUDGMENT

### Verdict

**Yes — 3.77.1 is operationally ready to begin a controlled real-construction-project pilot,
provided the application is switched out of its default Local mode and Classic Outlook is the
installed Outlook.**

This is an operational readiness assessment, not a software certification. The certification
that exists is `docs/ATLAS_3_77_OPUS_REVIEW.md` — *CERTIFIED WITH LIMITATIONS* at 3.77.1 — and
this audit does not extend it.

### Why the answer is yes

The failure mode that matters on a contractual project is **a silent wrong write or a false
confirmation**, and the architecture is built against exactly that, below the model, with
evidence:

- Writes **resolve or refuse**; a refusal cannot be reported as success (`wasApplied()`).
- Project identity is resolved by the application; ambiguity **vetoes** project-scoped writes.
- Lifecycle authority **fails closed** and is re-read at write time.
- The write envelope prevents a close-shaped request from creating a duplicate register row.
- Claims are verified against structured execution evidence, and verified confirmations travel
  on a channel a model cannot write to.
- Artifact content is **not** canonical truth; entity links store identity only; revisions are
  recoverable; publications are immutable and transactional.
- Source text — including hostile text inside a real scanned attachment read by a real model —
  arrives **escaped as data**; measured live with zero writes.
- **Across every live path measured in 3.70 and 3.77, on three different providers, canonical
  register writes from document and read operations were zero.**

And the pieces a first week actually needs all exist and are exercised: project creation,
profile, contacts, notebook ingest, Outlook mail/calendar/attachments with OCR and visual
reading, the evidence pipeline with provenance, ten artifact types with revisions and branded
DOCX publication, the four PM workflows (Deliverable Issuance, RFI Resolution, Project Pulse,
Atlas Project Onboarding), Live Communications Intelligence, Commitments, the Activity ledger
and Inbox, and derived-coverage backup with a real restore drill.

### Why it is "controlled" and not "open"

Not because of a defect, but because of a gap in **evidence**, which is the honest reason:

1. **No live pass has ever been run on a production-shaped project** with the evidence budget
   binding (§11.2 #23). Every live acceptance ran on small seeded or synthetic projects. The
   quality of Atlas's *evidence selection* at 100+ tasks / 100+ communications is unmeasured.
2. **Local vision economics are real** — minutes per page, no cloud option for ingestion.
3. **The known claim-correction residuals produce occasional wrong prose** (§11.2 #10–12). Safe,
   because the project state is always right, but they will be visible and must not be trusted
   over the register.

### How to run the pilot

1. **One project.** Set it up per §8. Distinctive name ≥ 8 characters.
2. **Cloud mode, `google/gemini-3.1-flash-lite`, paid OpenRouter credit.** Run Atlas
   compatibility and keep the six-dimension result.
3. **Consider turning the autonomous loop OFF for the first week** and driving Atlas
   conversationally. It is on by default, and a quiet baseline is easier to judge. Leave the
   inbox and calendar watchers on — they cost no model call.
4. **Artifacts before registers.** Argue about scope in a document that creates nothing; move to
   canonical rows only when you have read and corrected the document.
5. **One register, one kind, per request.** That is precisely what the write authority envelope
   authorises.
6. **Read the Actions menu and the Inbox daily.** Every row Atlas created is there with undo.
7. **Take a backup before the pilot and confirm the scheduled backup runs.** Run the restore
   drill against a *copy* before you depend on it:
   `GNN_DRILL_DB=/path/to/copy.db cargo test backup::restore_drill -- --ignored --nocapture --test-threads=1`
8. **Trust the register, never the prose.** When a correction and a confirmation disagree, open
   the register.
9. **Keep a log of what Atlas got wrong.** The one measurement this product is missing is a
   production-shaped live pass, and your pilot is it.

### The one thing to change before you start

`aiProvider` defaults to **`'ollama'`** — fully local. On this machine that means 90–271 s to
first token, no artifact authoring, no Project Pulse synthesis, no mail analysis, and no
`run_skill`. **Set it to Cloud.** Everything else in this audit assumes you have.

---

## APPENDIX — what this audit verified, and where

| Claim | Verified at |
|---|---|
| Version / commit / schema | `tauri.conf.json`, `Cargo.toml`, `package.json`, `database.rs:2600`, `git show aba2592` |
| Project creation fields and validation | `CreateProjectDialog.tsx:71–170`, `NewProjectWithAI.tsx:107–210`, `entities.rs::project_create` |
| `ProjectScopeState` and the four states | `atlasRuntime/entityPreflight.ts:393–572`, `toolExecutor.ts:1232`, `:1614` |
| 115 tools / 95 local / 20 cloud-only | `toolSchemas.ts` (enumerated programmatically) |
| 52-tool autonomous whitelist, 10 approval-gated | `autonomousAgent/types.ts` |
| 10 artifact types, 10 block kinds, 18 entity types | `lib/artifacts/blocks.ts:19–239` |
| DOCX-only publication, derived label, transaction | `lib/artifacts/publish.ts`, `artifacts.rs::artifact_publish_commit` |
| Upload formats and the asset/embedding split | `SourcesPanel.tsx:297`, `knowledge.rs:800–1010`, `ingest_worker.rs:64` |
| Semantic vs keyword search branch | `knowledge.rs:1090–1190`, `:1977–2075` |
| `read_attachment` is mail-only, semantic-schema | `toolSchemas.ts`, `toolExecutor.ts:7034`, `attachments/read.ts:352–620` |
| Local-only attachment vision | `lib/vision/backend.ts` |
| Cloud vision for chat paste and the Photo tab | `visionInput.ts:59–82`, `photoDocumentationService.ts:335–365` |
| Outlook read-only, Classic only | `scripts/outlook_inbox.ps1` header, `outlook_calendar.ps1`, `outlook_attachment.ps1` |
| 2-hour first-sync window | `inboxWatcher.pollLookbackHours`, `communications/sync.ts:225–236` |
| Progressive search tiers and bounds | `assistant/progressiveSearch.ts:75–101` |
| Model ids and endpoints | `models.ts:45–104`, `constants.rs:10/65`, `openRouterService.ts:97`, `geminiService.ts:108` |
| Defaults incl. `aiProvider: 'ollama'` | `useAiSettingsStore.ts:194–224` |
| Hybrid latency gate (15 s, 3 samples) | `atlasRuntime/routing.ts:34–37`, `:170–195` |
| Six capability dimensions | `atlasCapability/types.ts:38–166` |
| Three Skills | `lib/skills/index.ts`, `deadlineReview.ts:118`, `rfiImpactReview.ts:329`, `projectPulse.ts:774` |
| Five PM workflows and their verdicts | `ATLAS_PM_WORKFLOWS.md:16–41`, `:339–406` |
| Live acceptance results and limitations | `docs/ATLAS_3_7{2,3,4,5,6,7}_BUILDER_REPORT.md`, `docs/ATLAS_3_7{2,5,6,7}_OPUS_REVIEW.md` |

**No production code was modified by this audit. Nothing was committed.**
