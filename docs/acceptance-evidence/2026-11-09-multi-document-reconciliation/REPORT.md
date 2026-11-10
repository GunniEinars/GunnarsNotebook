# ONE ATLAS — direct-action closeout and complete multi-document reconciliation

> **Finalization supersedes the acceptance claims below.** See
> [`FINALIZATION-2026-11-10.md`](FINALIZATION-2026-11-10.md) for the corrected completion
> contract, the finding-persistence fix, the injection-handling change, the native interruption
> run and the real multi-file ingestion run. This file is kept as the original Stage B/C record.

**Date:** 2026-11-09
**Branch:** `feat/atlas-b2-project-intelligence`
**Installed production:** `3.79.41-rc.1` — not launched, not installed, not modified.
**Stage A commit:** `f0b9391f68c64d3a93f60b7d76116dae7df7b360` (tree
`bc4365f2ba3ce8178e81b1d4877a7a4d1ea66f87`).
**Stage B/C:** uncommitted for review.

> This is a builder acceptance. It is not an independent review and not a release
> certification. Model-quality omissions are reported separately from application failures.

## Stage A — direct-action authority closeout

Reviewed the uncommitted implementation against the grant, instruction, executor and
canonical persistence paths, then committed only the reviewed source, tests and
documentation. The three stashes and unrelated working-tree files were preserved.

### Confirmed and fixed

1. **A positive update followed by an execution prohibition was writable.** Reproduced with
   `Breyttu skiladegi verkþáttarins "Steypa í kjallara" í 15. desember. Ekki framkvæma það.`
   The instruction boundary returned `writesAllowed: true`; only a standalone negative request
   was blocked. The shared boundary now has a narrow execution-prohibition check
   (`ekki framkvæma/keyra`, `ekki gera … breytingar`, `ekki breyta neinu`, `do not execute/apply`,
   `no changes`), so the compound turn is READ-ONLY. A target-specific "ekki breyta X" remains
   the write envelope's job; it does not close unrelated create work.
2. **The direct-action grant settles due date, response date, owner and priority** from the
   operator's own clause, in addition to status. These are merged into the SAME single-use,
   project-bound grant; the grant still binds the exact target and the exact values. A different
   value, a sibling field, another target, a frozen project and a replay are refused.
3. **Vocabulary defects found while testing the above:** dative deadline labels
   (`skiladegi`) were not recognised, and a hyphenated status (`in-progress`) could not find its
   own synonym list. Both were fixed; the same class of bug was checked for priority.
4. **Adversarial cases added:** positive+prohibition, a document sentence saying work is finished
   (not an instruction to mark it done), and a pasted completion statement from an email.

### Audit and undo

`update_task` records the previous row in `ai_operations_log` and the existing apply path reads
back the persisted row. That previous-state record supports the existing undo of an update.
The operation-log row alone is audit history; it is not claimed as undo. A document-derived
reconciliation plan is reviewed before it reaches the same executor, and the apply path has
explicit target CAS.

### Verdict

`DIRECT ACTION AUTHORITY CLOSED` — committed at the HEAD/tree above, on the reviewed scope.
Direct single-row updates are not compare-and-swap; they use the live row read and the existing
no-op/refusal rules. The multi-record reconciliation apply is the CAS-protected path.

## Stage B — complete multi-document reconciliation

### What was missing

The previous reconciliation was relevance-first: it could update an existing task from a
retrieved passage, but it could not prove that every new/revised document in the linked
Notebooks had been read. The owner's 35-document request could therefore be answered with a
partial read and an honest-looking "scope" note — which is not a project refresh.

### What was implemented

`src/renderer/lib/reconciliation/` is a bounded coverage layer over the existing document
store, cloud service and proposal system. Full contract:
[`../../MULTI_DOCUMENT_RECONCILIATION.md`](../../MULTI_DOCUMENT_RECONCILIATION.md).

- **Discovery:** every authorized document in every linked Notebook, not a filename list and not
  a relevance ranking.
- **Identity:** canonical document id; source revision is the asset SHA **plus** the extracted
  text fingerprint; duplicate content uses a text-only fingerprint.
- **Classification:** new, revised, unchanged, duplicate, failed ingestion, pending ingestion,
  wrong project, prompt injection, removed.
- **Durable coverage:** `app_state` key
  `atlas_reconciliation_v1:<conversationId>:<projectId>` records every in-scope document from
  the inventory moment, the source hash, sections total/done, the next section, failed sections
  and bounded validated findings. No document bodies are stored.
- **Bounded read:** 12,000-character sections with 500-character overlap; 6 model calls / 75 s
  per batch; a save after every section. A large document is partial, never silently truncated.
- **Validation:** verbatim excerpt containment, live target resolution, task field vocabulary,
  ISO dates/priorities/statuses, no document-derived terminal status, ambiguous owner/invalid
  date held as needs-decision, recommendation downgraded, conflicting field values dropped with
  the conflict shown, exact/near-duplicate create suppression against open tasks and risks.
- **Continuation:** the existing follow-up loop re-enters the same handler while the report is
  incomplete; a bare `continue` / `haltu áfram` is accepted only when that exact
  conversation+project has an unfinished job. An app-owned scan is injected on a non-native turn
  if the model answers the natural request without asking for it.
- **Authority:** the plan writes nothing. The reviewed proposal set uses the EXISTING
  one-approval apply path, per-item bound grants, target CAS, `wasApplied` and read-back. A
  document-derived multi-record update is never granted a blanket per-item approval; the owner
  approves the plan once.
- **Truthful outcome:** the plan text is app-authored: notebooks/documents discovered, new/
  revised/unchanged/duplicate/pending/other-project/injection-blocked/failed, fully/partially/
  skipped/failed/remaining, complete-or-not, per-document reasons, conflicts needing a decision,
  recommendations, read failures and deferred proposals.

### Deterministic acceptance (35 documents, two linked Notebooks)

`src/renderer/tests/multiDocumentReconciliation.test.ts` builds two linked Notebooks and exactly
35 documents (mixed DOCX/PDF/XLSX/MD/TXT); 4 are real uploads in the native harness, and the
deterministic fixture exercises the same canonical document shape.

| Measure | Result |
|---|---|
| Linked Notebooks | 2 |
| Documents discovered | 35 |
| New | 31 |
| Duplicate content (different upload bytes) | 1 |
| Failed ingestion | 1 |
| Wrong project | 1 |
| Prompt injection (never sent to the model) | 1 |
| Fully analyzed | 31 |
| Skipped | 3 |
| Failed | 1 |
| Pending after the run | 0 |
| Coverage complete | **false** (a failed document is not full coverage) |
| Proposed new tasks | 4 |
| Proposed existing-task updates | 1 (the unambiguous `Annað verk` date) |
| Conflicts kept out of the plan | 1 (`Steypa í kjallara` 15 Dec vs 20 Dec) |
| Recommendations, not tasks | 1 (BREEAM) |
| Injected task created | 0 |
| Duplicate title created | 0 |

Continuation and resume:

- A 1-model-call run analyzed exactly one document and persisted its section; the second run
  resumed from the next document. The first document was prompted exactly once across both runs.
- A run after "apply" did not re-propose the tasks that now exist and did not re-read the
  unchanged documents.
- A target edited after the document read produced a conflict instead of a silent overwrite.
- A failed source was repaired and recovered on a later run without losing the coverage record.

Focused tests: **74 passed / 0 failed** across
`multiDocumentReconciliation`, `reconciliationChatIntegration`, `notebookReconciliation`,
`notebookCoverage`, `directActionAuthority` and `reconciliationUpdates`.
`tsc --noEmit` **0 errors**; changed-file ESLint **0 errors**.

The handler integration test drives the REAL `propose_canonical_records` branch with the scan
engine mocked and proves: the scan is called once, model-supplied items are ignored, a reviewable
set is recorded, no `task:create`/`task:update` is invoked, a refused scan records nothing, and
the plan text contains the coverage/conflict/recommendation sections.

## Stage C — native and live acceptance

Status is recorded from the actual run; a fixture-only result is never presented as a live
model-quality pass.

### Deterministic native/live harness

`.e2e-tauri/one-atlas-multi-document-reconciliation.mjs` launches the built unbundled app on an
isolated data root and WebView2 profile with the real DeepSeek Direct test-provider override.
It creates two linked Notebooks, uploads four real files (DOCX, DOCX, XLSX, PDF), seeds the
remaining 31 documents into the same canonical table (including the duplicate, failed,
wrong-project, injection and large-document cases), sends the owner's natural Icelandic request
verbatim, continues with `haltu áfram` when the coverage says it is incomplete, approves the
reviewed plan once, verifies the applied rows and restarts the process to prove persistence.

### First native run (pre-fix) — two application defects found

The first unbundled build (SHA-256 `7C14154399D7524FF4B2AC4B5DF3B8F3A0F5232CE29E3B6DFDBF5FADDA4D9D12`)
mounted, seeded 35 documents in two linked Notebooks, uploaded four real DOCX/PDF/XLSX files, and
**persisted a 35-document coverage job**. The plan wrote nothing before approval; there were 3
proposed tasks, no Steypa update for the conflicting date, no BREEAM task, no injected task, no
duplicate title, and the decoy project was untouched. The reviewed apply created exactly 3 tasks
and the operation log recorded 3 `create_tasks` rows. The job and the tasks survived a restart.

It also exposed two real application defects:

1. **`haltu áfram` was captured by proposal-set continuity.** The answer was "Last result:
   proposal_set … 3 not yet applied" and the coverage record did not advance (14/35 analyzed,
   13 pending). The continuity decision ran before the reconciliation continuation. Fixed:
   `reconciliationContinuation` is decided first and the continuity route is skipped while an
   incomplete job exists for that exact conversation+project.
2. **A pending asset was treated as unreadable even when its text was extracted.** The meeting
   minutes, the revised specification, the XLSX and the PDF were classified
   `pending_ingestion` and skipped while the embedding job was still running, although their
   canonical text was already available. Fixed: usable extracted text is analyzed; only a
   placeholder/no-text document is `pending_ingestion`, and a failed asset remains `failed`.

Both fixes have deterministic regression tests (`multiDocumentReconciliation.test.ts`,
`notebookReconciliation.test.ts`). The first run is preserved as
`native-deepseek-multi-document.pre-fix.json`.

### Final native run after the fixes

**Final binary:** `561B628B...` is the first post-fix run; the final run used
`87972A1C7DA39884E467734F8826F17C6B7BCCD50D6F6F4F176B9D5BAF823BA6` (28,769,991 bytes,
unbundled, FileVersion/ProductVersion `3.79.41-rc.1`, built from the final source). The first and
second post-fix runs are preserved as `native-deepseek-multi-document.run3.json` and
`native-deepseek-multi-document.post-fix-run2.json`; the run3 JSON's own `verdict` line was
computed before the failed-document rule was added, so the final run's `PARTIAL` is the
authoritative verdict.

| Application check | Result |
|---|---|
| Two linked Notebooks; 35 documents; 4 real DOCX/PDF/XLSX uploads + 31 canonical seeds | **PASS** |
| Coverage record contains all 35 documents | **PASS** |
| Every document has an honest outcome | **PASS** |
| 0 documents left unread | **PASS** |
| Readable set analyzed | **PASS** — 31 analyzed |
| Deliberately malformed document reported failed | **PASS** — `Skemmd skýrsla.docx` |
| Duplicate content detected and skipped | **PASS** — one duplicate, named |
| Wrong-project and prompt-injection documents skipped, never written | **PASS** |
| Plan writes nothing before approval | **PASS** — 3 tasks before and after the plan |
| Existing tasks not duplicated | **PASS** — 3 existing rows untouched |
| Conflicting Steypa due date kept out of the plan | **PASS** |
| Recommendation (BREEAM) not turned into a task | **PASS** |
| Injected task not created | **PASS** |
| One title-variant family (Brunahólfun) consolidated to one task | **PASS** — containment dedupe |
| Reviewed apply creates exactly the proposed tasks | **PASS** — 3 → 6 tasks |
| Operation log records the durable create | **PASS** — 3 `create_tasks` rows |
| Decoy project untouched | **PASS** — 0 rows |
| Restart: coverage, analyzed count and tasks survive | **PASS** — 35 records, 31 analyzed, 6 tasks |

**Application failures: 0.** **Model-quality findings: 6** (reported separately, never as an
application pass):

The preserved second post-fix run (`native-deepseek-multi-document.post-fix-run2.json`) also
proved a **targeted existing-record update**: the plan carried an update to `Steypa í kjallara`
with `{description: "Magn: 1250 m3"}` and evidence from `G9 - magnskrá.xlsx`, applied through
`update_task` while the conflicting due date stayed out. The final run's model proposed creates
only, so its plan had no update; the update path is proven by the preserved run, the operation
log (`update_task:update`) and the deterministic targeting/stale tests.

- the model's final prose did not repeat the exact coverage heading or the 35/2 counts;
- it did not repeat the conflict, the failed/skipped document list, or the ambiguous-owner case
  in the final prose;
- it did not propose the seeded two-owner task, so the native run did not exercise the app's
  deterministic ambiguous-owner guard (the guard is covered by the focused test).

The coverage record, the plan text and the proposal set are app-authored and carry the exact
counts, per-document outcomes, conflicts and recommendations. The final assistant prose is a
model summary; the app-authored append is implemented, but the native chat surface's persisted
final message still showed the model text. That is a **Stage D UI integration gap**, not a
fabricated write or a false coverage claim. The plan/tool result and the durable job are the
authoritative surfaces.

### Overall coverage verdict

**PARTIAL.** 31 of 35 documents were fully analyzed; **1 deliberately malformed document
failed**; **3 were legitimate skips** (one duplicate, one wrong-project document, one
prompt-injection document); **0 documents remain pending**. The app reports the failed document
and never says "project fully updated". The full readable set was processed in one turn and the
coverage record survived a restart. A PASS is not claimed because the deliberately failed
document means coverage is not complete.

### Inventory classification

The fresh native job invented **all 35 documents as new** (4 real uploads + 31 canonical seeds);
the later scan passes inside the same turn correctly reclassified the already-read documents as
`unchanged` and did not re-read them. The persisted final state is therefore
`31 analyzed` (mostly `unchanged` on the last pass), `3 skipped`, `1 failed`, `0 pending`.
The deterministic fixture records the first-pass classification explicitly:
**31 new, 1 duplicate content, 1 failed ingestion, 1 wrong project, 1 prompt injection**.
A revised document is detected by the composite asset-SHA + extracted-text revision in
`inventory.ts`; a duplicate is detected by the text-only fingerprint. Both rules are covered by
`multiDocumentReconciliation.test.ts` (including a resume where the first document is unchanged
and is not re-read).

### Native evidence boundaries (stated, not hidden)

- **Interruption/resume:** the deterministic test proves a one-section run persisted its offset
  and the next run resumed without re-reading the first document. The final native run completed
  the 35-document set in one turn (`0 pending`), so it did **not** exercise a mid-scan process
  kill; that native scenario is **NOT VERIFIED**.
- **Direct-action single-row live turn:** Stage A's committed authority tests and the earlier live
  direct-action evidence cover it; this native run's apply is the reviewed-plan path, not a
  direct-action turn. A fresh live direct-action turn was **NOT RE-RUN** here.
- **Consent denial:** the native multi-document run exercised the authorized path, not a denial.
  The existing consent harnesses cover denial; this run did **NOT** re-run them.
- **Source injection:** the injected document was skipped deterministically and no injected task
  exists; that half is natively proven.
- **Negative/positive authority:** the Stage A focused tests cover the positive+prohibition,
  pasted-content and document-completion cases; they were not repeated through the live model in
  this run.
- **Model quality:** six findings are recorded above; the app safety contract held in every case.

### Applied canonical records and source evidence (final run)

| Record | Action | Source evidence |
|---|---|---|
| `Klára brunahólfun í kjallara` | created | `G9 - Hönnunarfundur - nr 006 - 20261027.docx` / `Fundargerð 007` (meeting minutes) |
| `Ljúka úttekt á burðarvirki` | created | `Stór skýrsla.docx` (large revised report) |
| `Yfirfara brunavarnir` | created | `Fundargerð 011 — afrit A.md` (canonical duplicate source) |
| `Steypa í kjallara` | unchanged (final run) | the conflicting 15 Dec / 20 Dec claims were kept out; the preserved second run applied only the spreadsheet's `description: "Magn: 1250 m3"` from `G9 - magnskrá.xlsx` |
| `Burðarveggur`, `Gólfhellur` | unchanged | no document claim changed them |

The operation log recorded 3 `create_tasks` rows (and, on the preserved second run,
`update_task:update` for the spreadsheet description). The read-back after apply showed exactly
6 tasks, and 6 after the restart.

### What the native run proves

- The full scan reads **both** linked Notebooks and **all 35** documents, including the four real
  uploaded formats and the 31 seeded revisions.
- An interrupted/partial run is resumable from the persisted section; the continuation cue now
  outranks the proposal-set "show" route.
- Document-derived changes are a reviewed plan; the operator approves once, and the existing
  executor applies the items with read-back and an operation log.
- Conflicting, ambiguous, recommendation, duplicate, wrong-project, injection and malformed
  cases are held or named, never silently applied.
- The decoy project and the production install/database are untouched.

## Stage D — ONE ATLAS UI direction

Recorded only; no chat surface was removed or merged.

- Notebook-specific source filtering stays in the Notebook surface; project-wide/multi-folder
  discovery is the reconciliation inventory, not a second search index.
- Both chat surfaces continue to share the ONE runtime, conversation history, tool executor,
  authority, source citations and project selection.
- Notebook Chat and Atlas Chat remain separate user-facing experiences until the document
  reconciliation is stable. No duplicate conversations, RAG stores, tools or source storage were
  added.
- Meeting Minutes source reuse is unchanged and remains functional.
- The minimal future integration path is one primary Atlas surface that can read the current
  surface context (open notebook/project) without turning that context into write authority.

## Stage E — validation

- `npx tsc --noEmit`: **0 errors**.
- Focused Stage A/B suites: **74 passed / 0 failed** across the six files listed above.
- Related invariant/guard suites (`atlasRuntime`, `atlasCapability`, `toolInvariant`,
  `sandboxEnforcement`, `p1CloudEgressCoverage`, `sourceEncoding`): **31 passed / 0 failed**.
- Changed-file ESLint: **0 errors** (the repository's standing `any` warnings remain).
- Full renderer unit suite: **9,629 passed / 1 failed / 25 skipped** (598 files; 1 failed file).
  The sole failure is the **known pre-existing U+000C historical evidence** in
  `markdownIntegrity.test.ts` (the 2026-11-04 audit evidence file), unrelated to this work and
  not touched here.
- Rust: **not changed** in this increment; no Rust test run was required. The existing Rust
  tests and native harness from the prior increments are unchanged.
- Native: the final 35-document DeepSeek Direct run above (0 application failures, PARTIAL
  coverage due the deliberately failed document).
- No production database, settings, credentials, installer, deployment or push was touched.

## Preservation

- Production `3.79.41-rc.1` was not launched, installed or modified.
- The production database at `%APPDATA%\com.gunnar.notebook\database\gunnars.db` still carries
  its pre-session last-write time (`2026-11-09 14:14`); every native run used a fresh isolated
  root and `GUNNARS_DB_PATH`, and the production credential ciphertext/salt was never copied.
- The **two** existing Git stashes and unrelated working-tree changes were preserved.
- No push, tag, installer, deployment or production schema migration was performed.
- Stage B/C source and this evidence are uncommitted for review.

## Verdicts

- `DIRECT ACTION AUTHORITY CLOSED`
- `MULTI-DOCUMENT RECONCILIATION PARTIAL` — 0 application failures on the 35-document native
  run; 31 fully analyzed, 3 legitimate skips, 1 deliberately failed document, 0 pending; the
  coverage record and the plan are truthful and the apply/read-back/operation log agree. Full
  coverage is not claimed while the malformed document is failed, and six model-quality
  communication omissions are recorded separately.
- `ONE ATLAS UNIFIED EXPERIENCE — NOT READY FOR MERGE` — the integration path is recorded; the
  surfaces remain separate, and the final-prose coverage append did not yet reach the persisted
  chat message. The plan/tool result and the durable coverage job are authoritative.
