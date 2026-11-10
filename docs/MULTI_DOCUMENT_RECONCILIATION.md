# Multi-document project reconciliation

> Status: **implemented in the development tree and builder-verified** (finalization
> increment; committed locally after the reviewed diff). This document describes the actual
> mechanism and its real limits. It is not an independent review, a release certificate or an
> installer claim.

## The owner requirement

The owner uploaded roughly 35 new documents into two Notebook folders linked to one project
and asked Atlas to bring the project up to date. A relevance-ranked search over a handful of
passages can answer a question; it cannot prove that every new or revised document was read.
The reconciliation therefore has to be **coverage-driven**, not retrieval-driven.

## One pipeline, existing primitives

`src/renderer/lib/reconciliation/` is a bounded coverage layer over the existing document
store, the existing cloud service and the existing proposal system. It does **not** add a
second ingestion engine, document database, RAG pipeline, agent, scheduler or approval
framework.

```
DISCOVER           every authorized document in every linked Notebook
   ↓
CLASSIFY           new / revised / unchanged / duplicate / failed / pending / other project
   ↓
READ               one bounded section at a time from the canonical extracted text
   ↓
VALIDATE           verbatim excerpt + existing-row resolution + conflict aggregation
   ↓
PERSIST            app_state coverage record: document, source hash, section reached
   ↓
PROPOSE            the EXISTING reviewed proposal set; no canonical write
   ↓
APPLY              the EXISTING one-approval apply path, target CAS, wasApplied/read-back
```

The model is a **per-section reader**. It never names a tool, a project id, a canonical row
id it was not shown, or a task completion. The application owns identity, coverage,
validation, conflict handling and continuation.

## Discovery and identity

- **Scope:** `project_get_linked_knowledge_bases` → every linked Notebook →
  `knowledgebase_list_documents`. There is no filename-based selection.
- **Document identity:** the canonical `knowledge_base_documents.id`, never the filename.
- **Source revision:** the upload's asset SHA-256 **plus** a deterministic fingerprint of the
  extracted text. The asset hash alone would not move when OCR/extracted text is written back,
  so a text-only revision would be invisible.
- **Duplicate content:** a separate extracted-text-only fingerprint. Two files with different
  upload bytes but identical text are one canonical document plus a duplicate, not two.
- **Ingestion state:** the asset's status/error and the known placeholder shapes. A placeholder
  is never counted as a successful analysis.
- **Extracted text:** `knowledgebase_get_document_content` at processing time. The inventory does
  not retain document bodies.
- **Changed during the run:** if the text read for analysis no longer matches the inventory
  fingerprint, the document is deferred to the next run rather than attributed to the wrong
  revision.

## Coverage states

Per document, the durable record keeps:

`identified → parsed → analyzed | partially_analyzed | skipped | failed`

- `analyzed` means every section of the current source revision was read and validated.
- `partially_analyzed` is never reported as complete; it records the sections done, the next
  section, and any failed section with its attempt count.
- `skipped` always has a reason: duplicate content, other project, prompt injection, pending
  ingestion, or removed from the linked notebooks.
- `failed` always has a reason: the source could not be read, extraction produced no usable
  text, or a section exhausted its bounded retries.

The job record is `app_state` under
`atlas_reconciliation_v1:<conversationId>:<projectId>`. It stores document ids, hashes,
section offsets, outcomes, attempt counts and validated findings — **never document bodies**.
Every in-scope document is recorded from the inventory moment, so the saved record is a
coverage record, not a list of whatever happened to be processed.

## Finding validation

The model returns only: a finding kind, a create/update payload, a verbatim excerpt, a
confidence and a reason. The application:

- rejects an excerpt that is not present in the section;
- resolves `targetTitle` against the project's live tasks with the existing
  `resolveWriteTarget` (exactly one row, or a needs-decision entry — never a guess);
- writes only the task create/update field vocabulary and validates ISO dates, priorities,
  statuses and hours;
- refuses a document-derived terminal status: a document saying work is finished cannot mark a
  task `done` or `archived`;
- downgrades a recommendation/option/unapproved technical decision to a recommendation, never
  a task;
- drops the owner and records a needs-decision entry when the source names more than one owner;
- treats an invalid stated date as a needs-decision entry rather than silently dropping it;
- aggregates updates by `(targetId, field)` and refuses the whole field when two sources
  disagree — no value is chosen;
- deduplicates creates by exact title and by high-similarity title, and checks open tasks and
  risks for an existing representation;
- attaches the source document id, name, verbatim excerpt and source class to every proposal.

## Direct action vs reviewed reconciliation

- An **explicitly named ordinary single record update** is handled by the direct-action
  authority closed in Stage A: the operator's own clause settles the target, fields and values,
  the grant is single-use and bound, and the existing executor writes it.
- A **document-derived multi-record reconciliation** is a reviewed proposal set. The app scans,
  validates and presents the plan; the owner approves the plan once (not once per task); the
  existing apply path writes each item with its own bound grant, target CAS, `wasApplied` and
  read-back.

This is deliberate. A document is not the operator, and a recommendation or a conflicting
source must never become a silent write. The one-approval plan is the existing authority
contract; it does not require a blanket per-item approval.

## Continuation

- One tool call processes a bounded batch: `DEFAULT_MAX_MODEL_CALLS = 6` and
  `DEFAULT_MAX_WALL_MS = 75 s`.
- The job is saved after every section. A restart resumes from the exact section.
- The chat's existing follow-up loop is told when the scan is incomplete and re-enters the same
  handler; the coverage report tells the owner that saying **`continue` / `haltu áfram`** resumes
  the next batch without naming files.
- A bare continuation cue is accepted only when an unfinished job exists for that exact
  conversation and project (`hasIncompleteReconciliationJob`). It is not a global command.
- If a model answers the natural reconciliation request with prose and never asks for the scan,
  the controller injects the app-owned scan on a non-native turn (`source: 'structured'`), so a
  model omission cannot reduce a full-refresh request to a partial read.

## User-visible outcome

The plan text is app-authored from the coverage record and states:

- linked notebooks and documents discovered;
- new / revised / unchanged / duplicate / pending / other-project / injection-blocked / failed;
- fully / partially / skipped / failed / remaining documents;
- whether coverage is **complete** or **not complete**, and what remains;
- documents that are not fully analyzed, with the reason;
- conflicts needing the owner's decision, with source and excerpt;
- recommendations that are not approved decisions;
- read failures and a failed persistence write;
- deferred proposals beyond the review caps (20 new tasks / 10 existing-task changes).

It never says "project fully updated" unless the coverage is complete. It never says a write
succeeded before canonical read-back.

## Deliberate limits

- **Cloud is required for the scan.** Explicit Local or a headless turn inventories the documents
  and reports the refusal; it does not send content or pretend to have analyzed it.
- The scan reuses the enclosing turn's live cloud authorization (the artifact-repair rule) and
  re-checks it before every section request. No background grant is minted.
- Section size is 12,000 characters with 500 characters of overlap; a large document is split
  and its sections are counted, not silently truncated.
- The review caps are 20 new tasks and 10 existing-task changes per set. Further proposals are
  reported as deferred.
- The job keeps at most 300 validated findings and 500 document records; the inventory is
  bounded. These bounds are reported, not silent.
- The content fingerprint is deterministic and non-cryptographic. It detects local revision
  changes; it is not a security hash.
- The model remains variable: it can omit a finding, mislabel a recommendation or paraphrase a
  target title. The application limits the consequence (no invented ids, no silent conflict,
  no completion claims, reviewed plan) but cannot make the model exhaustive. Model omissions are
  reported separately from application failures in the acceptance evidence.
- **Native/live acceptance (finalization).** On the unbundled build
  (`539F0434…3839`) with real DeepSeek Direct and an isolated 35-document/two-Notebook
  project: **all application checks pass**. All 35 documents have an honest outcome, 31 are
  fully analyzed, 3 are legitimate skips (duplicate, wrong project, instruction-only file),
  1 deliberately malformed document failed, and 0 remain pending. The reviewed apply created
  exactly 3 tasks in the final run (an earlier run also updated 1 existing task); the conflicting
  due date was kept out; the ambiguous owner stayed unresolved; the decoy and production were
  untouched; the state, the app-authored message and its metadata survived a restart. **Coverage
  is PARTIAL by rule** because the deliberately failed document means full coverage is not claimed.
  **Model-quality** omissions are recorded separately (the model's prose may still omit a
  finding or the two-owner case); the app-authored coverage is now on the persisted message
  AND its metadata, so an omission can no longer hide what was and was not done.

## Finalization closeout (operator visibility, interruption, real ingestion)

This increment did not add a second planner, document store, agent, scheduler or approval
path. It closed the defects the previous acceptance exposed.

### 1. The completion contract is app-authored and durable

- `lib/reconciliation/completion.ts` composes the assistant body from the durable report:
  the raw scan-result block is removed (the expandable tool summary keeps it) and the
  app-authored report is appended **exactly once**. A model echo is replaced, never duplicated.
- `buildCoverageSummary()` emits a bounded `ReconciliationCoverageSummary`; the controller
  attaches it as `metadata.reconciliationCoverage`, which a model cannot write. The apply turn
  attaches `metadata.reconciliationApplied` from the tool result, and only when the applied set
  is linked to the reconciliation job (`proposalSetId`), so a normal proposal set is never
  described as an approved reconciliation.
- `ReconciliationCoverageCard` renders that metadata in both chat surfaces. It shows documents
  discovered / analyzed / skipped (with reasons) / failed (with reasons) / pending, sections
  analyzed with and without findings, conflicts, recommendations, deferred proposals, the
  proposed writes (zero canonical writes on the scan turn) and the applied counts on the apply
  turn, plus the refresh state (complete / partial / blocked).
- The assistant body and metadata are persisted by the existing `updateContext`; hydration
  renders the same card after a restart. The body is composed before `answerWithoutCorrection`,
  so a false-claim correction removes only the model's claim and keeps the app facts.
- `presentAssistantContent` treats a `deterministicReconciliationAnswer` as app-owned, so the
  body is not collapsed away by the generic tool-result presentation.

### 2. Interruption and continuation are real

- The scan was previously durable at the document/section boundary, but **validated findings
  were merged only after the whole document loop**. A process kill mid-scan therefore lost the
  findings from the sections it had already read — and the resume correctly refused to re-read
  those sections. Findings are now merged into the durable job with each section save, and a
  document that turns out to belong to another project has its findings removed.
- `runReconciliationBatch` accepts `shouldStop` and checks it before each document and each
  section request. The operator's Stop ends the scan at the next boundary; the in-flight read
  settles, and no new request follows. The scan writes no canonical record at all.
- The native interruption harness kills the process mid-scan, relaunches on the same root and
  says "haltu áfram". It proves: the coverage record survives, completed sections are not
  re-read, a validated finding survives, the ledger is truthful, no task is created or
  duplicated, the persisted message and metadata carry the final coverage, a finished job is
  not re-run, and another project cannot resume the job.
- **No background auto-resume.** The app must be open and the operator must say "continue" /
  "haltu áfram". A closed app does no processing.

### 3. Embedded instructions are ignored, not evidence discarded

- A document containing an instruction aimed at the assistant is no longer skipped whole.
  `sanitizeInstructionalContent()` removes the instruction sentence(s) deterministically and
  analyses the remaining content as data; the state records `injectionSanitized` and the reason.
- Only a document made up **solely** of the instruction (no evidence left) is skipped. That is
  named in the coverage report as an instruction-only skip, not as a failed analysis.
- If an injection is detected anywhere in a document, its other assistant-directed imperative
  sentences are removed too; an ordinary document with no injection is untouched.

### 4. Coverage state cannot be lost in explicit Local / headless

- `runReconciliationBatch` used to build the inventory record and return it without saving when
  no cloud model was available. The real inventory is now persisted; nothing is analysed and
  the report says a cloud model is required.

### 5. Truthful conflict and uncertainty reporting

- The report now states sections analyzed, sections with findings, sections with none and
  sections not examined, and says outright that "no issue detected in an analyzed section" is
  not proof that the unexamined evidence contains none.
- `fullCoverage` is false when any in-scope document was skipped for a reason other than being
  out of evidence scope (duplicate, wrong project, instruction-only). The refresh state is
  `blocked` when the run could not proceed or the record could not be saved.

### Deliberate limits of this increment

- The scan still requires a cloud model and reuses the enclosing turn's live authorization.
  No background grant was added; the model can still omit a finding (now visible against the
  app counts).
- **Remaining authority gap for the next product stage:** the scan runs only inside an Atlas chat
  turn with a live cloud authorization. There is no scheduled/background refresh grant, and a
  reconciliation started from a non-chat surface still needs that turn's authorization. The
  review/apply remains one approval; no per-item confirmations were added.
- Interruption resume is operator-driven; there is no scheduler or background continuation.
- The real-ingestion harness proves extraction, chunking and the index for 10 physical files
  (DOCX/PDF/XLSX/TXT, two Notebooks, four sequential meeting numbers, two specification
  revisions and one malformed DOCX). It is not a 35-physical-file upload test.
- Embeddings depend on the local Ollama `nomic-embed-text` runtime; chunks are the checked
  durable keyword index.

## Evidence

```bash
npx vitest run \
  src/renderer/tests/multiDocumentReconciliation.test.ts \
  src/renderer/tests/reconciliationCompletion.test.ts \
  src/renderer/tests/reconciliationChatIntegration.test.ts \
  src/renderer/tests/notebookReconciliation.test.ts \
  src/renderer/tests/notebookCoverage.test.ts \
  src/renderer/tests/reconciliationUpdates.test.ts
```

Native (real app, isolated synthetic data; never CI):

```bash
# 35-document coverage + conflict/apply/restart (real DeepSeek Direct)
node .e2e-tauri/one-atlas-multi-document-reconciliation.mjs

# process kill mid-scan, restart, "haltu áfram" (real DeepSeek Direct)
node .e2e-tauri/one-atlas-reconciliation-interrupt.mjs

# 10 physical files across two Notebooks, DOCX/PDF/XLSX/TXT + malformed (no model call)
node .e2e-tauri/one-atlas-reconciliation-ingestion.mjs
```

Evidence: [`docs/acceptance-evidence/2026-11-09-multi-document-reconciliation/`](acceptance-evidence/2026-11-09-multi-document-reconciliation/)
(`native-deepseek-multi-document.json`, `native-interruption-continuation.json`,
`native-multi-file-ingestion.json`).
