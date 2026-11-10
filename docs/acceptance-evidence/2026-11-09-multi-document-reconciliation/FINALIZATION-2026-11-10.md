# Multi-document reconciliation — finalization acceptance (2026-11-10)

**Verdict: builder-verified finalization increment. Not an independent review, not an installer
release.** Installed production remains **3.79.41-rc.1**; no installer, installation, push, tag or
production database change was made.

**Commit (local only):** `9e5d31dd0d43f5831a202a83fa38f3d1b9c3037d` (tree
`10365e5d36b970e5cbd2f00104128a5064b30550`), branch
`feat/atlas-b2-project-intelligence`. No upstream is configured for this branch and nothing was
pushed.

Build under test: unbundled Windows GNU release binary
`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
**28,774,087 bytes · SHA-256 `539F04347EAF7B64881C09AE728852C48BF6E628B507445BA56D74D568E73839`**,
built from the working tree after the final code change. Provider for the model-facing runs: real
**DeepSeek Direct** (`deepseek-flash`) through the isolated test-provider override; isolated data
root and WebView2 profile; synthetic content only.

## Defects confirmed and fixed

1. **The app-authored coverage was not reliably visible in the persisted chat.** The body contained
   the raw scan result, which the chat presentation collapsed into the tool summary, and no
   structured completion was persisted.
   Fixed with a two-channel contract: `composeReconciliationBody()` removes the exact raw scan
   result and appends the app report once; `metadata.reconciliationCoverage` carries the bounded
   structured summary; `ReconciliationCoverageCard` renders it from persisted metadata in both
   chat surfaces. The apply turn carries `metadata.reconciliationApplied` **only** when the
   applied set is linked to the durable reconciliation job (`proposalSetId`), so a normal proposal
   set is never described as an approved reconciliation. A deterministic apply turn appends the
   app-authored applied line to its body too.
2. **A process kill lost validated findings from already-read sections.** Findings were merged only
   after the whole document loop, while completed sections were correctly not re-read on resume.
   Findings are now merged into the durable job at each section save; a document that turns out to
   belong to another project has its findings removed.
3. **A document with an embedded instruction was discarded whole**, losing its legitimate evidence.
   `sanitizeInstructionalContent()` removes the instruction sentence(s) deterministically and
   analyses the rest as data. Only a document made up solely of the instruction is skipped, and
   that is named as an instruction-only skip.
4. **Explicit Local / headless lost the inventory record.** The job was built but not saved when no
   cloud model was available. It is persisted now; no analysis is claimed.
5. **Uncertainty was not stated.** The report now distinguishes sections analyzed (with / without
   findings) from sections not examined and says that absence in the examined sections is not proof
   about the unexamined evidence. `fullCoverage` excludes in-scope skips; refresh state is
   complete / partial / blocked.
6. **Operator Stop was not checked inside a scan.** `shouldStop` is checked before each document and
   each section request; the in-flight read settles, no new request follows, and the scan writes no
   canonical record.

## Native acceptance

### A. 35-document coverage, apply and restart — **all application checks pass**

`.e2e-tauri/one-atlas-multi-document-reconciliation.mjs` (real DeepSeek Direct; isolated synthetic
project; 4 real uploads + 31 seeded rows = 35):

- 35 document records, 0 pending; **31 fully analyzed**, **3 legitimate skips** (duplicate content,
  wrong project, instruction-only file), **1 deliberately malformed document failed**.
- Turn 1 persisted the coverage job, wrote no task, and the **persisted answer named the coverage**;
  `metadata.reconciliationCoverage = { discovered: 35, refreshState: 'partial' }`; the coverage card
  rendered from metadata.
- Plan: 3 new tasks proposed; existing tasks not duplicated; duplicate meeting task not re-created;
  BREEAM recommendation not turned into a task; injected task not created; conflicting Steypa due
  date kept out of the plan; ambiguous responsibility flagged.
- Apply: **3 created, 0 existing updated, 0 refused** in the final run (an earlier run
  applied **3 created + 1 updated**); applied metadata in the final run
  `{ created: 3, updated: 0, existing: 0, blocked: 0, refused: 0, applied: true }`; the app line
  "Applied from the approved reconciliation plan" is in the answer; the conflicting due date was not
  written; no duplicate titles; no injected task; 3 create operation-log rows in the final run (an
  earlier run logged 4, including the update).
- Decoy project untouched. Restart: coverage record, completed work, 6 tasks and a persisted
  assistant message with coverage metadata all survived.
- Coverage is **PARTIAL by rule** because the deliberately failed document prevents a full-coverage
  claim.

### B. Interruption / restart / continuation — **all checks pass**

`.e2e-tauri/one-atlas-reconciliation-interrupt.mjs` (12 documents: 4 real uploads + 8 seeds):

- Killed the real app process mid-scan after **1 analyzed document and 1 validated finding**.
- Relaunch on the same data root: coverage record survived (12 documents); the interrupted scan had
  written no task (3 → 3).
- "haltu áfram": the same job continued (`runCount 1 → 5`), all 12 analyzed, the validated finding
  **1/1 survived**, completed documents were **not re-read**, no task was created or duplicated.
- The persisted answer carried the app coverage; `metadata.reconciliationCoverage` =
  `{ discovered: 12, refreshState: 'complete' }`; the card rendered.
- A finished job was not re-run (`runCount 5 → 5`, 3 → 3 tasks).
- A different project could not resume the job and was not written.
- **Limitation:** there is no background auto-resume. The app must be open and the operator must say
  "continue" / "haltu áfram".

### C. Real multi-file ingestion — **all checks pass**

`.e2e-tauri/one-atlas-reconciliation-ingestion.mjs` (no model call; isolated app):

- **10 real uploads, 0 synthetic seeds** across two linked Notebooks: four sequential meeting DOCX
  (001–004), two specification revisions (DOCX rev A / rev B), an XLSX quantity sheet, a PDF, a TXT
  and one malformed DOCX.
- **9 judged real documents parsed**, each with exact extracted content:
  - DOCX accents preserved verbatim (`Þórður Ægir`, `Guðrún Björk`, `sökkli`, `tímaáætlun`);
  - XLSX numeric requirement `1250` present;
  - PDF and TXT content present;
  - each real document produced a durable chunk (`chunks=1`); embeddings produced where the local
    `nomic-embed-text` runtime answered (a transient 0 was observed on one document in one run).
- The malformed DOCX is stored as a **"could not be read"** placeholder, has no asset index, and is
  **not** parsed evidence.
- Report totals: real uploads 10 · synthetic seeds 0 · inventoried 10 · judged real documents 9 ·
  parsed 9 · skipped/failed 1 (the malformed file).

## Gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer unit suite | **9,644 passed / 25 skipped / 1 failed** — the one failure is the pre-existing `markdownIntegrity` U+000C in `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`, not touched by this increment |
| Full Rust suite (`--skip export_bindings --test-threads=1`) | **845 passed / 0 failed / 13 ignored** |
| ESLint | **1 error**, pre-existing and unrelated (`src/renderer/tests/jarvisRestoreErrorPanel.test.tsx:147` `prefer-const`); all changed files have 0 errors; 5,478 standing warnings |
| Native 35-document | **all checks pass** (see A) |
| Native interruption/continuation | **all checks pass** (see B) |
| Native real ingestion | **all checks pass** (see C) |

The historical `markdownIntegrity` U+000C failure and the unrelated ESLint `prefer-const` are
explicitly **not** regressions of this increment.

## What is still unresolved / not covered

- **Live-model quality remains variable.** DeepSeek omitted some findings and the two-owner case in
  earlier runs; in the final 35-document run the app counts, conflict and ambiguous responsibility
  were visible, but a model can still omit a finding. The app now makes the coverage and the
  uncertainty explicit, so an omission cannot silently read as "no issue exists".
- **No background resume.** A closed app does no processing.
- **No 35-physical-file upload test.** The ingestion harness proves 10 physical files across
  DOCX/PDF/XLSX/TXT and the malformed case; the 35-document coverage test uses 4 real uploads plus
  31 seeded rows, and the report says so.
- **Embeddings** depend on the local Ollama runtime; chunks are the checked durable index.
- **Authority is unchanged.** The scan writes nothing; the reviewed apply remains the single
  approval boundary. No per-item confirmations were added, no grant was broadened, project isolation
  and document-instruction boundaries are intact.
- **Installed production, credentials, stashes, backups, unrelated changes and G9 documents were
  not modified.**
