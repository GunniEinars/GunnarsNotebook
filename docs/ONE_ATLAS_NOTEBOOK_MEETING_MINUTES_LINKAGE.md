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

## Why this is not implemented in the 2026-11-09 correction

The correction increment was scoped to the Notebook-to-project reconciliation (reading multiple
linked notebooks and proposing/applying existing-task updates) and explicitly told not to implement a
new meeting subsystem. The linkage above is a **one-field reference plus one existing handler's
input**, not a redesign; it should be a separate, reviewed increment with its own native acceptance.
