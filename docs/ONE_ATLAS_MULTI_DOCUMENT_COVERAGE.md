# ONE ATLAS — realistic multi-document coverage (Stage B)

> **Superseded for the coverage mechanism by
> [`MULTI_DOCUMENT_RECONCILIATION.md`](MULTI_DOCUMENT_RECONCILIATION.md).** This file records the
> Stage B assessment and the Stage D plan. The durable coverage ledger, new/revised/unchanged
> classification, bounded batches, per-document outcome, continuation and the app-authored
> completion contract now exist; the rows below describe the state *before* that increment and are
> kept as history. The current limits are in the reconciliation contract.

**Status: verified and tightened; not an exhaustive document sweep.** The original G9 case was
~35 newly uploaded documents across two project-linked Notebooks, not two synthetic files. This
stage asked what the existing reconciliation workflow actually does at that scale.

## What the workflow can do

| Question | Answer | Evidence |
|---|---|---|
| Identify the full in-scope inventory? | **Yes, now.** A project reconciliation reads every linked notebook and counts every document once, then states the scope in the plan. | `notebookCoverage.test.ts` (2 linked notebooks, 35 documents) drives the real `propose_canonical_records` handler. |
| Distinguish new / revised / unchanged? | **No.** There is no persisted per-run baseline to compare against. The plan does not claim it. | Contract limitation below. |
| Avoid silently omitting documents due to retrieval limits? | **It does not silently omit; it does not read everything.** Retrieval is relevance-ranked and bounded (10 matches, 3 per document). The plan says so explicitly. | `retrievalRanking.test.ts`; the coverage note. |
| Prioritise relevant documents without claiming completeness? | **Yes.** Named documents are kept, relevance ranking is explicit, and the plan states it is not a full read. | `retrievalRanking.ts` + the coverage note. |
| Report scanned / processed / skipped / failed? | **Scope is reported (notebooks + documents); per-document processing is not.** A failed notebook inventory is reported as unknown, never as zero. | `notebookCoverage.test.ts` case 3. |
| Resume/continue incomplete work using durable state? | **Partially.** The proposal set is durable (`app_state`) and re-opening/continuing it is supported; there is no document-level cursor. A follow-up narrows by naming a document/topic and searches it directly. | Existing proposal-set durability. |
| Prevent duplicate business records across repeated runs? | **Yes.** Create proposals are deduped by title/owner/date; applying an already-applied set creates nothing. | `taskBatchPlanning.test.ts`, `reconciliationUpdates.test.ts`. |

## The truthful change made in this stage

A reconciliation works from **retrieval**, not from reading every file. When the turn is a
reconciliation (`ExecutionContext.reconciliation`), `propose_canonical_records`:

- reads the linked-notebook inventory **once** and reports
  `N linked notebook(s) holding M document(s)`;
- states plainly that the plan is based on the passages retrieved and is **not a full read of every
  document** and **not a complete project refresh**;
- offers a controlled continuation: name a document or a topic and Atlas searches it directly.

A failed inventory read is reported as *the document count could not be read*, never as zero. The
common (non-reconciliation) task-plan path is unchanged and adds no extra IPC.

The capability prompt and the follow-up obligation both instruct Atlas to call
`list_knowledge_bases` with the project first and to state the real scope instead of claiming a
complete refresh.

## Deliberate limitations

- **No exhaustive 35-document promise.** Reading all documents into one prompt is neither possible
  in the context budget nor safe to claim. The system is relevance-first.
- **No new/revised/unchanged classification.** That needs a per-run baseline the application does
  not have; inventing one would be a new memory system. Not built.
- **No document-level continuation cursor.** The durable proposal set is the resume point; the
  controlled continuation is a narrower search, not a background sweep.
- **No new background processing framework.** Nothing in this stage adds a worker, queue or
  scheduler; it uses the existing linked-notebook read and retrieval.
- **Live 35-document model-quality is not claimed.** The deterministic test proves the data and the
  wording; a model's compliance with the wording remains model-quality, verified only by the
  existing two-notebook live acceptance.

## Minimal implementation plan for exhaustive coverage (Stage D — plan only)

The existing pieces a future increment should REUSE, not replace:

- the linked-notebook inventory already read once per reconciliation (`project:getLinkedKnowledgeBases`
  → `knowledgebase:listDocuments`);
- the durable proposal set in `app_state` (`assistant_focus_v1:<conversation>` workflow state);
- `ingest_jobs` / `assets` / `chunks` for processing state;
- the exactly-once proposal keys and the task batch idempotency already in the native store;
- the existing relevance retrieval (`ragService` + `retrievalRanking.ts`).

The smallest honest increment, in order:

1. **A durable coverage ledger, not a new memory system.** One `app_state` document per project:
   `{ projectId, runId, startedAt, documents: [{ documentId, assetId, name, contentHash,
   modifiedAt, state: 'pending'|'processed'|'skipped'|'failed', reason, attemptCount, lastAttemptAt }] }`.
   `contentHash` (the asset/document text hash) is what makes new/revised/unchanged DETECTION
   possible; without it the app cannot honestly distinguish a revision from a re-read.
2. **Detection is a comparison, not a guess.** A reconciliation opens with an inventory diff:
   no ledger entry → `new`; same content hash → `unchanged` (skip); different hash → `revised`
   (re-process). A document whose hash cannot be computed is `failed`/unresolved, never `unchanged`.
3. **Bounded batches.** Process at most N documents (start with 5) or a bounded character budget per
   cycle, chosen from the measured context budget, not a promise. Each document's finding is stored
   before the next starts, so a crash loses at most the in-flight document.
4. **Record every outcome.** `processed` (with the proposal/evidence ids), `skipped` (unchanged or
   out of scope, with a reason), `failed` (with the reason and attempt count). The report shows the
   counts and names the unresolved documents. A partial run is `incomplete`, never `complete`.
5. **Continuation.** A follow-up turn (or the next reconciliation) resumes the ledger at the first
   non-terminal document. The same content hash cannot be processed twice; an applied proposal
   cannot be applied again. Reaching the batch cap persists the cursor, it never silently drops the
   remainder.
6. **Accurate reporting.** The plan/answer states `X of Y documents reviewed this run; Z pending;
   W failed` and names what was not read. A Notebook/document COUNT is never presented as proof that
   every document was read (the v3.66.0 defect this file already records).
7. **No new framework until 1–6 are proven.** The ledger can be read and driven by the existing
   reconciliation turn; a background worker is a later, separate decision. If a scheduled sweep is
   wanted, it must reuse the existing proactive runtime and its consent policy, not add a second
   background agent.

**Do not build:** a flat “memory” table, a vector store over register rows, or a model-owned
coverage claim. Coverage is application state computed from hashes and recorded outcomes.

## One Atlas — UI direction (design ready, no merge this increment)

Notebook Chat should become a contextual Atlas surface that reuses the SAME runtime
(`processMessageStream`, one executor, one authority, one claim check), while preserving what makes
Notebook research distinct: the notebook/document scope, retrieval and citations, and its existing
conversation history. Do not merge the pages or delete Notebook-specific research before those
capabilities have a home in the unified surface. The meeting-source work above already passes the
SAME document ids and the SAME ledger through chat, so it is a first step toward one assistant, not
a second one.
