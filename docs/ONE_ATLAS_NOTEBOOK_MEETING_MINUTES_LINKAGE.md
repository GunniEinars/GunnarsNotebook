# ONE ATLAS — Notebook document → Meeting Minutes / Calendar source linkage

Status: **INVESTIGATION RECORD (2026-11-09). No meeting subsystem was added. The gap is real; the
minimal integration is specified below and is NOT implemented in this correction increment.**

Owner concern: a meeting document should not require three independent uploads merely to be useful
in **Notebook**, **Meeting Minutes** and **Calendar**. This record traces the existing relationships
and states exactly what is missing.

## What exists today

```
Notebook upload
  knowledgebase:addDocument / upload
    → knowledge_base_documents (id, knowledge_base_id, name, content, metadata.assetId)
    → assets (id, type) + source_assets/<assetId>/<sha>        (app-owned stored copy)
    → ingest_worker chunks/embeds (asset pipeline)

Calendar
  events (id, title, start_date, project_id, outlook_entry_id)

Meeting Minutes (fundargerð)
  meeting_minutes (id, project_id, title, meeting_date, data JSON)
    data.sourceEventId  → events.id  (occurrenceKey)
    data.files[]        → { id, name, storedPath, … } copied by task:addAttachment
```

The three records are linked only in these ways:

| Link | Where | What it proves |
|---|---|---|
| Meeting record → Calendar event | `meeting_minutes.data.sourceEventId` (`meetingMinutesService.seedMinutesFromEvent`, `occurrenceKey`) | The minutes are for that meeting occurrence. |
| Calendar event → Outlook occurrence | `events.outlook_entry_id` (schema v30) | The event came from Outlook; dedup key. |
| Notebook document → Notebook | `knowledge_base_documents.knowledge_base_id` + `metadata.assetId` | The document belongs to that source library. |
| Notebook → Project | `project_knowledge_bases` (`project:getLinkedKnowledgeBases`) | The project may read that notebook. |
| Meeting attachment → file | `meeting_minutes.data.files[].storedPath` (`attachFileToRecord`) | A COPY of the bytes is filed against the minutes record. |

There is **no** link from `meeting_minutes` (or `data.files[]`) to a
`knowledge_base_documents.id` / `assets.id`, and no command accepts one.

## The concrete gap

1. **`attach_meeting_minutes` requires a local path, not a Notebook document.**
   `toolExecutor.ts` (`case 'attach_meeting_minutes'`) resolves the meeting, then:
   - uses `args.filePath` if supplied, otherwise opens the OS file picker
     (`dialog:openFile`, extensions pdf/doc/docx/txt/md/png/jpg);
   - calls `attachFileToMeeting()` → `attachFileToRecord()` → `task:addAttachment`, which copies the
     bytes into the app's attachment directory.
   A document already ingested into a Notebook is not addressable: the user must find the original
   file on disk and upload it a second time. The original may no longer exist (the app-owned
   `source_assets/` copy is the only durable one).

2. **`create_meeting_minutes` has no document/source field.**
   `toolExecutor.ts` (`case 'create_meeting_minutes'`) accepts `title`, `projectId`,
   `sourceEventId`, `attendees`, `decisions`, `actionItems`. It creates a `meeting_minutes` row and
   nothing else. There is no `sourceDocumentId`/`assetId` in the row or `data.files[]`.

3. **`MeetingIntelligence.tsx` reads Notebook documents for ANALYSIS only.**
   It lists the project's linked notebooks (`project:get_linked_knowledge_bases`), analyzes their
   documents (`analyzeNotebook`) and stores a `meeting_intelligence` analysis keyed by
   `(projectId, notebookId)`. It does not create/attach a `meeting_minutes` record and does not
   link a document to an event.

4. **Calendar is created independently.**
   `calendarWatcher` creates an `events` row with `outlook_entry_id`; `create_meeting_minutes` can
   link to an existing event by `sourceEventId`, but a Notebook document cannot create or attach to
   that event. A Word minutes document uploaded to the Notebook is therefore invisible to the
   Calendar until a person separately creates the event or files the minutes.

**Result:** one meeting DOCX can currently need three actions — upload to Notebook, re-pick the
original file for Meeting Minutes, and create/link the Calendar event — with three independent
identities and no durable cross-reference. The G9 snapshot (5 linked notebooks, 122 documents, 35 new
on 9 Nov; meeting documents 005/006/007 ingested; only three saved minutes rows, newest 004) is the
observed consequence: the documents exist, but the register/calendar linkage does not.

## Minimal integration (not implemented here)

The existing domain is sufficient. **No new meeting subsystem, table, or ingestion path is needed.**
Add a *reference* form to the two existing commands and one column-free field in the existing JSON:

1. **Resolve the Notebook document to its stored source (read-only).**
   Extend the `attach_meeting_minutes` handler:
   - accept `documentId` (a `knowledge_base_documents.id`) and/or `assetId`;
   - read the document row, require it belongs to a notebook linked to the meeting's project
     (`project_knowledge_bases`), and resolve `metadata.assetId` to the app-owned
     `source_assets/<assetId>/<sha>` path;
   - if the row has no asset/source copy, REFUSE with the reason (never guess a path).
2. **Attach by reference, not by copy.**
   `attachFileToRecord` gains an optional `sourceDocumentId`/`assetId` recorded in
   `data.files[]`:
   ```ts
   { id, name, storedPath?, sourceDocumentId?, assetId?, addedBy }
   ```
   `storedPath` remains for a legacy copied file; a referenced document does not need a second copy.
   Removing the meeting file must not delete the Notebook's asset.
3. **Create the minutes record from the document (optional, same path).**
   `create_meeting_minutes` accepts `sourceDocumentId`; the handler reads the document name/text,
   seeds title/date from the document's metadata if present, stores `sourceDocumentId` in `data`,
   and does not re-ingest the file.
4. **Calendar remains the event identity.**
   `data.sourceEventId` (already present) is the link. If the document is a meeting minute, the
   handler may propose a matching event but must not create/update the Calendar without the user's
   explicit instruction; the existing `create_event`/`attach_meeting_minutes` authority applies.
5. **One document, one ingestion.** Notebook owns the text/chunks; Meeting Minutes references the
   source; Calendar references the event occurrence. No bytes are stored twice.

### Acceptance for that increment

- Upload one DOCX → ingest once → attach to a meeting minutes record **without a file picker**.
- The record's `data.files[]` carries `sourceDocumentId` + `assetId`; the Notebook document still
  exists and its chunks are searchable.
- Deleting the meeting file does not delete the Notebook source; deleting the Notebook source marks
  the meeting reference as missing (no silent copy).
- The Calendar event link is the existing `sourceEventId`; no duplicate event is created.
- Native harness: one upload, one minutes record, one event link, zero extra file copies.

## Implemented (Stage C, 2026-11-09 — uncommitted for review)

The linkage is implemented as a **reference plus an existing handler's input**, not a new subsystem.

- **Rust resolver** — `knowledgebase_document_source(docId, projectId)` (read-only) proves the
  document's Notebook is linked to the project, resolves its asset, and returns the app-owned
  source: `sourceKind: "managed"` for an immutable `source_assets/<assetId>/…` copy, or
  `sourceKind: "original"` for the path the uploader recorded (DOCX/XLSX/… are extracted at upload
  and keep their original path). A missing recorded file is refused. A document with no asset is
  refused. `knowledgebase_open_document_source` opens the same resolved path and refuses an
  executable extension (ShellExecute containment).
- **Service** — `attachNotebookDocumentToMeeting` / `attachNotebookDocumentToRecord` write a
  `data.files[]` entry `{ id, name, sourceDocumentId, assetId, source: 'notebook', … }` with **no
  `storedPath` and no byte copy**, detect an existing `sourceDocumentId` and write nothing, read the
  association back, and check the ONE project lifecycle policy before any write. Removing the entry
  deletes only a legacy `storedPath`, never the Notebook source.
- **Atlas tools** — `attach_meeting_minutes` accepts `documentId` (no file picker, no copy);
  `create_meeting_minutes` accepts `sourceDocumentId` (reference file + `data.sourceDocumentId`,
  read back before success). Both are covered by the existing `meeting_minute` create grant.
- **Calendar** — the link is the existing `data.sourceEventId` stable occurrence key; no event is
  created or changed by linking a document.
- **UI** — the Calendar meeting detail panel gains **Attach from Notebook**, a project-scoped picker
  listing the linked notebooks' documents. The picker is read-only; it never uploads or re-ingests.
- **Defect found and fixed while implementing** — `meeting_minutes_create` takes ONE command
  argument named `data`; callers that passed `{ projectId, title, summary, data }` had the adapter
  pass the inner blob through, silently losing project and title. The create calls now wrap
  explicitly as `{ data: { projectId, title, summary, data } }`. Update calls already used the
  correct `{ id, data: { data: … } }` shape.
- **Evidence** — `.e2e-tauri/one-atlas-meeting-source-reuse.mjs` **28/28** on the built binary:
  one upload, one reference link, no copy, no duplicate on repeat, event link, restart persistence,
  wrong-project and no-project refusals, and the linked source visible in the Meeting Minutes view.
  Unit: `meetingNotebookSource.test.ts` (14, including a Frozen-project refusal); Rust
  `document_source_tests` (7).

**Not built:** auto-classifying every uploaded document as an approved meeting record. A link is an
explicit user/Atlas action; uploading to a Notebook creates no meeting record.

### Stage A review fixes (2026-11-09)

Three defects were found in the review of the implementation above and fixed with regressions; none
of them changed the reference design.

1. **A managed source path could climb out of app storage.** `document_source_in` compared the
   stored path to `source_assets/<assetId>` lexically. `Path::starts_with` compares components,
   so `source_assets/<asset>/../../outside.docx` passed and opened a file outside the app's own
   storage. Managed sources are now canonicalised on both sides (`path_within_root`), which also
   resolves a symlink planted inside the managed directory; an escape returns
   `code: "unsafe_path"` and is never opened. Rust test
   `refuses_a_managed_path_that_escapes_the_root_via_dot_dot`. External/uploader-recorded sources
   are still reported as `sourceKind: "original"` — they are by definition outside the app root,
   and they are reused by reference, never copied.
2. **A meeting in another project could receive an Atlas-attached document.** `attach_meeting_minutes`
   resolves the meeting from a two-year CROSS-PROJECT event list. It already checked the meeting's
   lifecycle, but not that the meeting's project was covered by the USER's authority. It now applies
   the same `projectAuthorityRefusal` every project write uses, so a model-supplied event id cannot
   file a document against a project the request did not name. Renderer test
   `refuses a meeting that belongs to another project than this turn`.
3. **A repeated `create_meeting_minutes` call could store a second minutes record for the same
   source and meeting.** The same Notebook source linked to the same `sourceEventId` now resolves
   to the existing record and writes nothing. Renderer test
   `a repeated create for the same source and meeting duplicates nothing`.

`meeting_minutes_create` callers were audited: the dialog (`ipc.meetingMinutes.create`), the
file-attach service, the Atlas handler and every test mock now use the one-argument `data` envelope
correctly, and update calls keep `{ id, data: { data: … } }`.

**Evidence:** .e2e-tauri/one-atlas-meeting-source-reuse.mjs **28/28** on the built binary; Rust
document_source_tests **7/7**; focused renderer **17** meeting-source cases. A live DeepSeek
Direct turn (natural Icelandic request, isolated synthetic data) is recorded in
docs/acceptance-evidence/2026-11-09-meeting-source-live/.

### Stage A live DeepSeek findings (fixed in the same increment)

The deterministic native harness used the Calendar control, so it never exercised Atlas's own tool
route. A live DeepSeek Direct turn on isolated synthetic data (the owner's natural Icelandic
request) exposed four more defects, each fixed with a regression:

1. **The request routed to `edit_artifact`.** `Tengdu` is an edit-work-product verb and
   `fundargerð`/`skjal` are durable nouns, so the meeting-minutes association was never offered and
   the answer talked about artifacts. `capability.ts` now recognises an ATTACH verb + a
   meeting/minutes noun + a document/source object and routes it to `update_canonical_records`
   (`canonicalAsks: ['meeting']`). A structural attach with no meeting ("tengdu kaflann við
   innganginn") stays a document edit. Guard: `meetingSourceRouting.test.ts`.
2. **No meeting-minutes grant for `tengdu`.** `MEETING_ATTACH_VERB` knew `hengdu`/`attach` only, so
   even the corrected route would have been refused with `NO_MATCHING_GRANT`. `tengdu`/`tengja`/
   `tengið` are now attach verbs. The same request earns one bounded `meeting_minute` grant.
3. **Retrieval named the document but withheld its id.** The model could find the right passage and
   still had no legal `documentId` to pass, so it correctly refused to invent one. A retrieved
   passage now states `Document ID: <id>` (the app-resolved owning document, never the chunk id).
   Guard: `retrievalDocumentIdentity.test.ts`.
4. **A sourced minutes record could be created with no meeting link.** `create_meeting_minutes`
   resolved `sourceEventId` with `event:get` only, so a title (or any non-id) was silently dropped
   and the record was stored unassociated — the exact half-association the owner asked to avoid. It
   now resolves the event by id OR title within the project, and a `sourceDocumentId` with no
   resolvable meeting is REFUSED with the real meetings named, writing nothing. A repeated call for
   the same source + meeting remains idempotent. Guards in `meetingNotebookSource.test.ts`.

**Live result (DeepSeek Direct, isolated synthetic data, app SHA-256 `6D2F2424…F7C5`): 35/35 live checks — one meeting
and one Notebook link; the existing document is reused by reference (no upload, no copy, no second
document); the direct due-date update and direct task creation execute with read-back and a durable
operation-log row; the negation turn and the pasted-email injection turn write nothing; the
wrong-project request is refused with zero writes in the other project. Detailed checks and the
provider ledger: `docs/acceptance-evidence/2026-11-09-meeting-source-live/live-deepseek.json`.

### 2026-11-10 — deterministic first-turn link (development tree)

The 1-of-4 first-turn reliability result was closed by moving the DECISION into
the application, not by asking the model more firmly. `atlasRuntime/meetingSourceRoute.ts`
classifies the request from the operator's own instruction half (attach verb +
meeting/minutes noun + document/source object, `intent.verb === 'write'`, no
prohibition, no question, no new-meeting request) and provides the pure lexical
matching that links a meeting document's own words ("Hönnunarfundur 006") to the
project's calendar meeting.

The controller resolves the project the surface established, reads EVERY Notebook
linked to it and the project's calendar meetings, then:

- **unique document + unique meeting** → executes the EXISTING
  `attach_meeting_minutes` handler through the turn's own chat grant and write
  envelope. No model call, no new upload, no byte copy, no re-ingestion; the
  handler still proves the Notebook belongs to the project, checks lifecycle and
  reads the association back.
- **two meeting documents**, **two equally good meetings**, or a **document no
  meeting matches** → asks a focused question and writes nothing.
- **a meeting named from another project** → refuses and names the project
  boundary; it is never replaced with a different meeting.
- **an existing association** → the handler reports it and writes nothing.

The repeat request remains idempotent, and the deterministic route is reachable
only on a trusted operator turn with an established project (named or open). A
pasted document turn, a no-write turn and a structural document edit are not
routed; they keep the ordinary path.

Guards: `meetingSourceRoute.test.ts` (classifier + pure matching) and
`meetingSourceController.test.ts` (the REAL controller and executor: first-turn
link with zero model calls, idempotent repeat, two-document ambiguity, and a
foreign-project meeting refusal). The live harness's first turn is again a HARD
check — a model that only lists records is not a completed request.

### 2026-11-10 unified-experience rerun

On the unified-experience build, the **Meeting Minutes dialog now shows the linked Notebook source**
as a reference with a Notebook badge. The configured DeepSeek Direct route was used (the selected
provider/model/credentials were not changed): **35/35 application checks passed, 14/16 requests on
DeepSeek, two local `ingest_worker` rows, no cloud fallback**. The final state is exactly one
canonical minutes record, linked by reference to the existing project-A document and the calendar
meeting, read back and persisted across restart.

Model-quality finding, reported rather than hidden: the first natural “tengdu” request sometimes
only lists Notebooks/events; repeating the identical request completes the link. In this pass the
first-turn link succeeded once and needed the repeat in three of four runs. The deterministic
Calendar control (**28/28**) and the final persisted state prove the application capability; the
variance is model reliability, not an application contract failure. Full report:
`docs/acceptance-evidence/2026-11-10-one-atlas-unified-experience/REPORT.md`.
