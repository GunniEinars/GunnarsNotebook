# 2026-11-09 — Reconciliation closeout, multi-document coverage, Meeting Minutes source reuse

**Status: Stage A committed locally; Stages B–F implemented and verified, left uncommitted for
review.** No installer was built or executed, nothing was installed, pushed or tagged. Installed
production remains **3.79.41-rc.1** and was not launched or modified.

## 1. Stage A — the committed reconciliation baseline

| | |
|---|---|
| Commit | `22c50c60499b69a39683ff62c14bd39dd11a31ea` |
| Tree | `3adc546213951fbcb9b2bf0d2cd92fb7f6db3ccc` |
| Message | `feat(atlas): close notebook reconciliation with reviewed existing-task updates` |
| Stashes | both preserved (`gn3796-prior-session-diagnostics`, `Teleport auto-stash`) |

The committed set is the reconciliation implementation, its focused tests, the three contract docs
and the acceptance evidence from the final DeepSeek run. Unrelated dirty/untracked files (older
acceptance JSON, release archives, `ARCHITECTURE_GUIDE.md` line-ending churn) were deliberately NOT
staged. The only correction made to the pending work was a corrupted Icelandic string in
`claimCheck.test.ts` (double-encoded UTF-8), restored to the intended text.

Live reconciliation evidence remains the recorded run: **34/34 application checks**, 0 application
failures, 32 DeepSeek requests. The model did not propose the conflicting/ambiguous change in that
turn — **still a model-quality limitation, not a proven capability.**

## 2. Stage B — realistic multi-document coverage

The original G9 case was ~35 documents, not two. The existing workflow is relevance-first; it does
not and must not claim a full refresh.

- `propose_canonical_records` now reads the project's linked-notebook inventory **once** when the
  turn is a reconciliation, reports `N linked notebook(s) holding M document(s)`, and states plainly
  that the plan is based on retrieved passages and is **not a full read of every document** and not
  a complete project refresh. It offers a narrower continuation (name a document or a topic).
- A failed inventory read is reported as *the document count could not be read*, never as zero.
- The capability prompt and the follow-up obligation both instruct Atlas to call
  `list_knowledge_bases` first and state the real scope.
- **Verified deterministically:** `notebookCoverage.test.ts` (2 linked notebooks, 35 documents)
  drives the real handler; it asserts the exact scope line, the refusal to imply completeness, the
  unknown-inventory honesty, and that a normal plan carries no scope note.
- **Not built:** new/revised/unchanged classification (no durable baseline exists), a document-level
  continuation cursor, or any background processing framework. Contract:
  `docs/ONE_ATLAS_MULTI_DOCUMENT_COVERAGE.md`.

## 3. Stage C — one Notebook document, one canonical meeting source

Implemented as a reference through existing tables and commands (no new ingestion, database or
meeting pipeline):

1. **Rust resolver** — `knowledgebase_document_source(docId, projectId)` is read-only; it proves the
   document's Notebook is linked to the project, resolves the asset, and returns the canonical
   source (`sourceKind: managed` for `source_assets/<assetId>/…`, `original` for the upload-recorded
   DOCX/XLSX path). It refuses an unknown document, an unlinked notebook, a missing asset, a document
   with no source copy, and a missing recorded file. `knowledgebase_open_document_source` opens the
   same resolved path and refuses executable extensions. Six Rust tests.
2. **Service** — `attachNotebookDocumentToMeeting` / `attachNotebookDocumentToRecord` append a
   `data.files[]` entry `{ id, name, sourceDocumentId, assetId, source: 'notebook', … }` with **no
   `storedPath` and no byte copy**, detect an existing `sourceDocumentId` (write nothing), read the
   association back, and enforce the ONE project lifecycle policy (Frozen/Closed refused). Removing
   the entry never deletes the Notebook source.
3. **Atlas tools** — `attach_meeting_minutes` accepts `documentId`; `create_meeting_minutes` accepts
   `sourceDocumentId` (reference file + `data.sourceDocumentId`, read back before success). Both use
   the existing `meeting_minute` create grant.
4. **Calendar** — the link is the existing `data.sourceEventId` stable occurrence key; linking never
   creates or changes an event.
5. **UI** — the Calendar meeting detail panel gains **Attach from Notebook**, a project-scoped picker
   of the linked notebooks' documents. The picker is read-only.
6. **Defect found and fixed** — `meeting_minutes_create` takes ONE command argument named `data`;
   callers passing `{ projectId, title, summary, data }` had the adapter pass only the inner blob,
   silently losing project and title. All create calls now wrap explicitly
   `{ data: { projectId, title, summary, data } }`. Update calls already used the correct
   `{ id, data: { data: … } }` shape. This affected the Atlas handler and the file-attach service
   too, not only the new Notebook path.

### Does a second upload or extraction occur? **No.**

The document is uploaded once. The link stores ids and names only; the physical source remains the
one managed/original file, and the Notebook keeps the only extraction/chunks. The native run checks
that the attachment directory stays empty, the Notebook document count is unchanged, and a repeat
link adds no second association or record.

### Calendar linkage

The existing relationship is `meeting_minutes.data.sourceEventId` (the stable occurrence key:
`<eventId>` or `<eventId>_<startMs>`). Linking a document uses it; no event is invented or changed.
`matchMinutesForEvent` still finds a same-project/same-day record when no explicit id exists.

## 4. Stage E — native acceptance (real built app)

Binary: unbundled release build of this source, 28,754,634 bytes, SHA-256
`B228293047EC6B3CC298B68A15B9D84D6FC4B6365C2FCD56EAFB5939AB9B111D`, FileVersion 3.79.41-rc.1.
Isolated `GUNNARS_DATA_DIR`; no production data or profile.

- `.e2e-tauri/one-atlas-meeting-source-reuse.mjs` — **28/28 PASS**. Creates two projects and two
  linked Notebooks, uploads one DOCX to project A, resolves it in A, refuses it for B, creates a
  meeting, drives the REAL **Attach from Notebook** control, asserts the reference entry (no
  `storedPath`), the event link, the Meeting Minutes view showing the source, no byte copy, no new
  Notebook document; repeats the UI link (no duplicate association/record/bytes); refuses a
  wrong-Notebook source and a no-project link; restarts and proves the record, reference and
  resolvable source survive.
- `.e2e-tauri/meeting-minutes-native.mjs` — **15/15 PASS** (the legacy copied-file path is intact).
- `.e2e-tauri/smoke.mjs` — **PASS** (full native regression).

## 5. Gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Focused reconciliation/meeting/guards | 266 + 66 + 490 + 183 + 14 + ... all green (see log) |
| Full renderer suite | **575/593 files passed**; the only failure is the pre-existing `markdownIntegrity` U+000C in the untouched `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`. A prior parallel run's 3 extra failures were load-sensitive timeouts; each passes individually (e.g. `projectIntelligenceB3` 78/78). |
| Full Rust suite (`--test-threads=1`, skip export_bindings) | **844 passed / 0 failed / 13 ignored** |
| Rust `document_source_tests` | 6/6 |
| ESLint (changed files) | 0 errors (standing `no-explicit-any` warnings) |
| `secretHygiene.test.ts` | 2/2 |

**Real-model:** the Stage A live DeepSeek reconciliation run (34/34) is the recorded evidence. No
live DeepSeek key was used in this session; the new `documentId`/`sourceDocumentId` tool arguments
were not exercised by a live model turn. That is an explicit **NOT VERIFIED** boundary, not a
correctness claim.

## 6. Stage D — authorization contract (no production change)

`docs/ONE_ATLAS_DIRECT_ACTION_AUTHORIZATION.md` traces the current flow and defines the minimum
safe change: an explicit operator instruction for an ordinary internal `update_*` earns the SAME
bounded single-use grant the chat authority already issues, with no second confirmation; destructive,
publication, external-communication and cloud-consent categories are unchanged. Document text,
retrieved evidence and model output never supply authority. **No approval check was removed in this
increment.**

## 7. Security — credential containment

**Affected provider: DeepSeek Direct (`DEEPSEEK_API_KEY`).** A previous investigation printed the
expanded environment value; the key is not repeated here, in any test, or in any committed evidence.
It was present at Process/User scope and in Kilo's local auth store. **No rotation was performed** —
that is an owner decision. `docs/DIAGNOSTIC_SECRET_HYGIENE.md` records the rules;
`secretHygiene.test.ts` fails on a wholesale environment dump in any harness/script/renderer file and
asserts `redactForDisplay()` masks `sk-`, `AIza`, `Bearer` and `?key=` shapes.

## 8. Production preservation

- Installed production: **3.79.41-rc.1**, untouched and not launched.
- No installer built, no installation, no push, no tag.
- Both stashes preserved; unrelated dirty/untracked files and release archives preserved.
- The only build output is the unbundled `src-tauri/target/.../release/gunnars-notebook.exe`.

## 9. Committed vs uncommitted

**Committed (Stage A only):** `22c50c6` / tree `3adc546` — reconciliation implementation, tests,
contract docs and the live reconciliation evidence.

**Uncommitted for review:** Stage B coverage note + prompt/test; Stage C Rust resolver/commands,
service, tool args, UI picker, locale keys, tests, harness; Stage D contract; Stage F
secret-hygiene doc/test and this report.

## 10. Verdicts

- **Reconciliation closeout: CLOSED** (committed, reviewed, boundaries exercised; the one known
  model-quality gap is stated, not reclassified).
- **Meeting-source reuse: IMPLEMENTED AND NATIVE-ACCEPTED** (28/28); no second upload, extraction or
  copy; wrong-project/no-project/Frozen refused; restart-persistent.
- **Realistic multi-document coverage: PARTIAL / RELEVANCE-FIRST.** Scope is now stated and
  completeness is not claimed; exhaustive 35-document processing, revised/unchanged classification
  and a document-level resume cursor are **not** implemented and are not claimed.

## 11. Next smallest implementation step

Stage D: implement `directActionAuthority` for the reversible internal `update_*` family, reusing the
existing bounded grant and executor, with the positive/negative test contract in §4 of the Stage D
document. No new permission system, executor or schema.
