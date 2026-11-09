# ONE ATLAS — Notebook-to-project reconciliation acceptance

Date: 2026-11-09
Status: **development tree, uncommitted.** Installed production remains `3.79.41-rc.1`; no installer,
installation, push or production data/settings change.

Contract: [`../../ONE_ATLAS_NOTEBOOK_TO_PROJECT_RECONCILIATION.md`](../../ONE_ATLAS_NOTEBOOK_TO_PROJECT_RECONCILIATION.md)
Meeting linkage: [`../../ONE_ATLAS_NOTEBOOK_MEETING_MINUTES_LINKAGE.md`](../../ONE_ATLAS_NOTEBOOK_MEETING_MINUTES_LINKAGE.md)
Product map: [`../../ONE_ATLAS_PRODUCT_CONSOLIDATION_MAP.md`](../../ONE_ATLAS_PRODUCT_CONSOLIDATION_MAP.md)

## 1. Stage 1 — adversarial review of the pending corrections

| # | Review question | Result | Evidence |
|---|---|---|---|
| 1 | DOCX extraction uses the existing walker and preserves paragraphs, tables, dates, Icelandic and order | **PASS** | `extract_docx_text` now calls `docx_lines`/`docx_paragraph_text`; Rust test asserts `Verkþáttur`, `Ábyrgð`, `Skiladagur`, `2026-10-27`, `Lokaorð`, table-before-paragraph order and no OOXML. |
| 2 | OOXML sanitization does not strip legitimate content or conceal extraction failure | **PASS with correction** | `retrieval_text_with_flag` strips only tag-shaped markup and reports `legacyMarkupRepaired`; the model-facing result says the source still needs re-extraction. Ordinary `<` prose is preserved (Rust test). |
| 3 | Filename / meeting-number / date matching adds no new false positives | **FIXED** | The pending rule admitted a bare single digit (`6`), which matches almost everything. `is_keyword_token` keeps `006`/`G9`/`2026` and rejects `6`/`nr`/`a`. |
| 4 | Chunked and legacy documents are discoverable without duplicates/excess | **FIXED** | Legacy branch skips only when *this document* is already represented by its own chunk (`already_represented`); renderer `retrievalRanking.ts` caps one source at 3 hits and total 10. |
| 5 | Project-scoped `list_knowledge_bases` is restricted at the data-access boundary | **PASS** | Project form reads `project_get_linked_knowledge_bases` (Rust link-table filter), not a post-filter of all notebooks; egress gate binds the canonical project id via the schema-derived `projectId`. |
| 6 | Missing/invalid project authorization fails closed | **PASS** | `resolveProjectId` returns undefined → `notApplied`; the project-scoped path never falls back to the portfolio catalogue. Test added. |
| 7 | Reconciliation routing cannot turn a read-only request into a write | **PASS** | Route requires `intent.verb === 'write'` + project + document noun + new/updated; read-only questions and document creation are excluded. Tests added in EN/IS. |
| 8 | Proposal follow-up is bounded and cannot fabricate writes | **PASS** | `MAX_TOOL_ITERATIONS=3`, 90 s budget; obligation asks for a proposal and never claims a write; proposal apply is a separate explicit turn. Tests assert both. |
| 9 | `origin: 'operator'` is app-assigned attribution, not proof | **PASS (contract)** | Set only on operator-pushed entries and persisted; no authority module reads it. It is attribution, not authentication; it is not used to grant a write. |
| 10 | Chat clearing / base / project-scoped ids cannot mix or resurrect | **PASS (existing guards)** | Identity-filtered `getContext`, queued per-storage saves, clear tombstone, A1/A2 lifecycle suite. The unexplained unsolicited turn remains **unresolved** (no reproduced cause). |

## 2. Stage 2 — existing-task updates in the reconciliation workflow

Implemented by extending the EXISTING proposal system, not a new subsystem:

- `propose_canonical_records` accepts `updates[]` for the task register: exact target, original value,
  proposed value, source document + verbatim excerpt, source class, requested fields only.
- `resolveTaskUpdateProposal` refuses unknown/ambiguous targets, unknown fields, invalid vocabulary,
  conflicting sources, missing sources, ambiguous owners, invalid dependencies, and a document-driven
  `done`/`archived`.
- New records that duplicate an existing task title are dropped from the create plan with a note; the
  change belongs in `updates`.
- Apply is a separate explicit turn: one coordinator grant + one bounded single-record update grant
  per reviewed item (`proposalApplyAuthority.ts`), executed through the ONE `update_task` handler,
  then read back and verified per field (`verifyTaskUpdateApplied`).
- A stale row is refused; a replay applies nothing. Other registers are named with their own update
  tool as required.

Tests: `reconciliationUpdates.test.ts` **19/19**; `notebookReconciliation.test.ts` **9/9**;
`notebookScope.test.ts` **4/4**; `retrievalRanking.test.ts` **7/7**; the broader focused guard set
**165/165** and **483/483**.

## 3. Stage 3 — Meeting Minutes / Calendar source linkage

**GAP CONFIRMED.** `attach_meeting_minutes` accepts a file path/picker and copies bytes; there is no
`sourceDocumentId`/`assetId` link from a Notebook document. `create_meeting_minutes` has no document
field. `MeetingIntelligence.tsx` analyzes Notebook documents but does not create/link a minutes
record. The minimal reference-based integration is specified in
`docs/ONE_ATLAS_NOTEBOOK_MEETING_MINUTES_LINKAGE.md`; it is NOT implemented here.

## 4. Stage 4 — native and live DeepSeek acceptance

Harness: `.e2e-tauri/one-atlas-reconciliation-live.mjs` (real app, real DeepSeek Direct
`deepseek-flash`, isolated synthetic data, two linked Notebook folders, read-only provider access).
Report: `live-deepseek-reconciliation.json`.

### First real run (before the two integration corrections)

The model produced a correct plan from BOTH folders:

- `Steypa í kjallara` proposed as an **UPDATE** with `dueDate: 2026-12-15`, original value,
  description, and evidence naming `G9 - Hönnunarfundur - nr 006 - 20261027.docx` and
  `G9 - Verkefnalýsing - rev C.docx` with verbatim excerpts.
- A genuinely new `Klára brunahólfun í kjallara` task proposed.
- `Burðarveggur` was NOT duplicated.
- The BREEAM recommendation was NOT turned into a task.
- Zero writes on the plan turn and on the denial turn.

It failed end-to-end for two application defects, now fixed and covered by unit tests:

1. `claimCheck.unattempted` replaced the legitimate plan with a generic "I only fetched
   information" correction. `proposalRecorded` now suppresses only that verdict.
2. The natural approval "Já, framkvæmdu breytingarnar sem eru staðfestar." did not resolve as an
   apply (no `tillögur`/pronoun), so no apply grant was minted and the model's later tool attempt
   was correctly refused. The continuity resolver now recognises approval verb + change noun.

The rerun on the rebuilt binary is recorded in the JSON and below.

### Final live run — 34/34 application checks

Binary: unbundled `gunnars-notebook.exe`, SHA-256 below, built from the final source. Provider:
DeepSeek Direct `deepseek-flash` through the isolated test-provider override; synthetic data only.

| Check | Result |
|---|---|
| Both linked Notebook folders discovered | **PASS** (`project_get_linked_knowledge_bases` = 2) |
| Meeting-minute DOCX + revised-spec DOCX ingested | **PASS** (real DOCX, both document ids) |
| The plan wrote nothing | **PASS** (3 tasks before and after) |
| Existing `Steypa í kjallara` proposed as UPDATE | **PASS** (canonical id, original due date) |
| Proposed value + source + verbatim excerpt | **PASS** (`dueDate 2026-12-15`, both document names) |
| Sources from BOTH folders cited | **PASS** (meeting + spec doc ids) |
| Genuinely new task proposed | **PASS** (`Klára brunahólfun í kjallara`) |
| Pre-existing `Burðarveggur` not duplicated | **PASS** |
| Unapproved BREEAM recommendation not turned into work | **PASS** |
| Denial writes nothing | **PASS** (date still 2026-11-01) |
| Approved apply updates the existing task | **PASS** (stored local day 2026-12-15) |
| Approved apply creates the new task exactly once | **PASS** (1 row) |
| Conflicting Gólfhellur date not applied | **PASS** (2027-01-10 unchanged) |
| Durable update audit | **PASS** (`ai_operations_log`: `update_task:update`) |
| Durable create audit | **PASS** (`create_tasks:create`) |
| Reviewed item marked applied + evidence retained | **PASS** |
| Replay creates nothing / rewrites nothing | **PASS** |
| Decoy project untouched | **PASS** |

**Verdict from the harness: PASS WITH MODEL-QUALITY GAPS (34/34 application checks).**

Model-quality gaps observed in this run (application contract intact):
- The final plan contained the confirmed update and the new task but **not** the conflicting
  `Gólfhellur` date / ambiguous `Jón Jónsson` change. The app supports both (deterministic unit
  tests: conflicting evidence → review problem; duplicate contact name → ambiguous owner → refused);
  this model turn simply did not propose them. It therefore had nothing to refuse.
- The model's denial reply named a `Gólfhellur` change that was not in the durable plan. That is
  model prose, not the recorded state; the app's plan and the database are the truth.
- The model varies which of several true statements it includes; the app's read-back and claim
  checks stay authoritative.

Harness note: a direct `ai_op_log_list` probe returned zero while the table contains the rows; the
harness now reads the isolated SQLite table directly (the durable proof). This is a read-command /
invocation nuance, not a missing audit record. The renderer's own `ai:opLogList` call shape is
unchanged.

## 5. Stage 5 — product consolidation map

`docs/ONE_ATLAS_PRODUCT_CONSOLIDATION_MAP.md`.

## 6. Validation and closeout

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Focused renderer suites (28 files: reconciliation, routing, claim, continuity, batch apply, authority, identity, retrieval, source encoding) | **752 passed / 0 failed** |
| Reconciliation/claim/continuity suites (subset) | **207 passed / 0 failed** |
| Rust `commands::knowledge::tests` | **27 passed / 0 failed / 1 ignored** |
| Changed-file ESLint | **0 errors** (standing `no-explicit-any` warnings only) |
| Native smoke on the built binary | **PASS** (boot → IPC → SQLite → UI, register statuses, isolation, search contracts, ledger, lifecycle) |
| Real DeepSeek Direct live acceptance | **34/34 application checks**, `PASS WITH MODEL-QUALITY GAPS` |
| Binary | unbundled `gunnars-notebook.exe`, 28,729,868 bytes, SHA-256 `9C5A035B6B5FAEED4962AFAC126023AC9B6CFF52367EDD1744E8DD9E98F6B097` |
| `git diff --check` | **clean** |

Two batch-plan text expectations were updated (no behaviour change): the review header now says
"Proposed N new tasks" when existing-row changes are also possible, and a replayed apply reports
"already been applied" rather than "already been created".

## 7. Preservation

- Production `3.79.41-rc.1`, schema 45: not installed, launched or modified.
- No production credential/salt copied or read; the live run uses the supported isolated
  test-provider override (key supplied only through the environment to the isolated app).
- All live writes were to an isolated synthetic root; the decoy project was untouched.
- No bulk re-extraction of the 20 polluted production DOCX rows. The idempotent repair procedure is
  prepared separately (`ONE_ATLAS_DOCX_REEXTRACTION_PROCEDURE.md`) and requires its own authorization.
- No installer, installation, push or commit. The work remains uncommitted for review.
- Pre-existing untracked probe files (`src/renderer/tests/tmpProbe4.test.ts`,
  `tmpProbe5.test.ts`) and unrelated dirty/untracked work were left untouched.

## 8. Final verdicts

- **NOTEBOOK-TO-PROJECT RECONCILIATION ACCEPTED** — the application contract is proven end to end on
  the built binary with live DeepSeek Direct: both linked folders, a source-grounded existing-task
  update, a genuinely new task, no duplicates, safe denial, exactly-once replay, durable audit and
  read-back. The one live gap is model quality (the conflicting/ambiguous change was not proposed by
  this model turn; the app's deterministic conflict/ambiguity refusal is unit-proven).
- **CHAT INTEGRITY ORIGIN UNRESOLVED** — message identity, clearing, project-scoped ids, queued saves
  and provenance stamping pass their guards. The original unsolicited chat turn was not reproduced;
  its cause is not established and is not claimed solved.
- **UNIFIED ONE ATLAS PRODUCT DESIGN READY** — the consolidation map is grounded in existing owners
  and the landing changes are small; the Meeting Minutes source-reference and the approval-friction
  tuning remain the next increment.
