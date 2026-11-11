# ONE ATLAS — real G9 project-analysis UAT and corrective release record

**Date:** 2026-11-11
**Candidate:** `3.79.47-rc.1` (packaged, **not installed**)
**Installed production at acceptance:** `3.79.46-rc.1` (untouched)
**Acceptance result:** **27/27 PASS** on the owner's exact request, first turn, real DeepSeek Direct `deepseek-flash`, isolated copy of the real G9 database.

---

## 1. Verdicts

| Verdict | Result |
|---|---|
| `REAL PROJECT INTELLIGENCE` | **ACCEPTED** |
| `READ-ONLY INTENT AND AUTHORITY` | **ACCEPTED** |
| `FINAL ANSWER SYNTHESIS` | **ACCEPTED** |
| `SOURCE CITATIONS` | **ACCEPTED** — 9 real Notebook document citations across **all 5** linked Notebooks, 0 rejected citations |
| `OWNER PROJECT-ANALYSIS UAT` | **READY** on `3.79.47-rc.1`; installed production remains `3.79.46-rc.1` until explicit owner authorization |

This is a builder acceptance on the built candidate and an isolated copy of the owner's data. It is not an independent certification, and it is not an installation.

---

## 2. What the owner asked for (verbatim)

```text
Atlas, farðu ítarlega yfir verkefnið G9 - Ölgerðin.

Skoðaðu núverandi verkefnaskráningu, opin verkefni, áhættur, nýjustu fundargerðir og skjöl í öllum Notebook-möppum sem tengjast verkefninu.

Ég vil fá faglegt og hnitmiðað stöðumat:

1. Hver er raunveruleg staða verkefnisins?
2. Hvaða atriði eru mikilvægust að leysa næst?
3. Eru upplýsingar í skjölunum sem vantar í núverandi verkefnaskráningu?
4. Eru mótsagnir eða óvissa sem ég þarf að skoða?
5. Hverju myndir þú mæla með að ég geri næst sem verkefnastjóri?

Vísaðu í tiltekin skjöl og fundargerðir fyrir mikilvægar niðurstöður. Greindu skýrt á milli staðfestra upplýsinga, ályktana og þess sem þú getur ekki staðfest.

Ekki breyta neinum verkefnagögnum, stofna verkefni eða búa til skrár ennþá. Þetta er eingöngu yfirferð.
```

---

## 3. Proven causes of the two failed owner conversations

The evidence is the owner's real `ai_conversations` rows in the production database, copied read-only for forensics, plus a live reproduction on the installed `3.79.46-rc.1`.

### 3.1 The long read-only instruction was narrowed to its first paragraph

`splitInstructionAndContent()` treated the owner's long, structured message as **instruction + pasted content**:

- `reliable: false`, `writesAllowed: false`;
- `instruction` = only the first paragraph (`Atlas, farðu ítarlega yfir verkefnið G9 - Ölgerðin.`);
- the document scope, the five questions and **`Þetta er eingöngu yfirferð`** were in the `content` half.

The controller classified and routed only the first paragraph. That paragraph names the project but **no documents**, so:

- the broad document-inclusive analysis route did not exist yet;
- `classifyTurn` saw a generic review, not a read-only request;
- the model got the generic tool catalogue and selected 14 tools;
- the deterministic project-review route did not run.

This is the root cause of “Atlas browsed instead of analysing”. It is an application routing failure, not a DeepSeek tool-selection failure: on the first live reproduction DeepSeek selected the correct project tools (`get_project_overview`, `list_tasks`, `list_risks`, `list_rfis`, `list_meeting_minutes`, `list_knowledge_bases`, `read_meeting_minutes`, `list_project_documents`, `search_knowledge_base`, `inspect_pdf`).

### 3.2 Read results became the assistant's answer

`buildNaturalConfirmation()` returned the **entire tool result** for successful reads. The controller appended that text to `fullContent` and yielded it to the chat. The first owner turn stored **96,275 characters** of register listings and retrieval output, ending with the raw `search_knowledge_base` result — not one sentence of synthesis.

The same oversized text was placed in the follow-up prompt. The follow-up could not produce a useful synthesis, and the raw dump remained the persisted answer. This is the “UI showed raw tool traces / svg / encoded text” failure: the read output was streamed into the body instead of staying in collapsed diagnostics.

### 3.3 The read-only turn was corrected as if it were a write

Because only the first paragraph reached `classifyTurn`, the explicit read-only fence was invisible. The turn was not classified as `noWrite`; the model preamble’s wording then triggered `checkTurnClaim`’s completed-change detection. The correction used the **register** family:

> “Ekkert var framkvæmt … Segðu mér hvaða færslu á að breyta.”

That is the exact “irrelevant correction” the owner saw. A read-only request must never be answered with an invitation to name a row.

### 3.4 The second turn browsed the mailbox, refused global tools and hid a real write

The second owner turn asked to go through email from the last three weeks and update the project. It produced this sequence:

- `fetch_inbox` — refused: it reads the whole mailbox and cannot establish project scope (correct, strict isolation);
- `list_communications` — auto-bound to G9; returned 31 projected rows (the rows have no project column themselves, so the global read is refused — also correct);
- `search_communications` — performed a project-scoped provider walk and **stored 57 newly found Outlook messages** in the local exactly-once ledger;
- `read_communication` — refused for the newly stored rows because project association is still pending;
- `review_communications` — refused: it is a portfolio/background review, not this project-scoped request.

The raw results were again appended as the answer. The reply said “Nothing was changed”, which was true of the **project registers** but false in the ordinary reading: 57 durable ledger rows had been inserted. That is the discrepancy the owner spotted.

### 3.5 What the app did NOT do

- DeepSeek did **not** produce a correct synthesis that the app later replaced. It selected the right project tools, but the application gave it an overflow of raw results and no synthesis contract.
- The project context did **not** omit task/risk/meeting/Notebook tools. They were advertised and called.
- No postprocessor replaced a correct read-only answer with a mutation correction. The claim checker appended a correction because the routing layer had already lost the read-only intent.
- No model was asked to write during the read-only analysis.

---

## 4. The 57 communication rows — exact effects

Forensic source: a read-only copy of

```text
%APPDATA%\com.gunnar.notebook\database\gunnars.db
```

| Fact | Value |
|---|---|
| Table | `communications` |
| Total before the owner's second turn | **137** |
| Total after | **194** |
| New rows | **57**, rowids **138–194** |
| `created_at` | `1794416652xxx` = **2026-11-11T17:04:12Z** |
| Provider | `outlook` |
| `project_id` | **NULL** (project association pending) |
| Project/register rows changed | **none** |
| Rolled back or deleted by this work | **no** |

These rows are a real durable write to the production communications ledger. They came from the **second** owner turn (the email/update request), not from the read-only project analysis. They were preserved exactly as found. No project register, task, risk, RFI, meeting, Notebook source or managed file was changed by that ingestion.

The correction is not a rollback: `search_communications` now reports the ledger write explicitly, and the broad project-analysis route never calls a mailbox tool or ingests mail.

---

## 5. Corrective changes

### 5.1 A broad project analysis is a first-class read-only route

- `src/renderer/lib/atlasRuntime/projectOverviewRoute.ts` — new `analysis` kind. It matches a request that names **two or more** project evidence sources, explicitly includes **documents/Notebooks**, and asks for a status/analysis. It is decided **before** the meeting-review routes, so “nýjustu fundargerðir” can no longer turn a whole-project analysis into a one-meeting handoff. It requires a securely resolved project, refuses a write turn, and deliberately allows the document noun that the older `review` guard refuses.
- `src/renderer/lib/agentController.ts` — the analysis route runs `get_project_overview` with `{ mode:'review', analysis:true }` and **always** asks for the bounded interpretation. The professional synthesis is placed **first** and the deterministic evidence base follows as an auditable appendix. A failed/denied interpretation leaves the deterministic review and says so truthfully.
- The controller now classifies the **full trusted operator message for read-only routing** when that message itself says no change and the instruction boundary authorises no write (`readOnlyFullMessageEnabled`). Write authority still reads only the narrowed `authorityMessage`. This is the exact fix for the first-paragraph failure.

### 5.2 Read results can no longer become the answer

- `src/renderer/lib/toolResultPresentation.ts` — `buildReadToolReceipt()` (short visible receipt), `buildToolFactsForModel()` (bounded facts for the model) and `boundToolFacts()` (24,000-char total cap).
- `src/renderer/lib/agentController.ts` — successful reads return a compact receipt, never the full listing; `get_project_overview` remains whole because it is an application answer, not a raw read. The follow-up prompt uses the bounded fact blocks, not the full dump. A read-only turn that produces no synthesis now says so honestly instead of showing a register wall.

### 5.3 Read-only intent and correction family

- `src/renderer/lib/atlasRuntime/intent.ts` — an explicit read-only fence (`eingöngu yfirferð`, `aðeins lestur`, `read only`, `change nothing`) and a generic-data prohibition (`ekki breyta neinum verkefnagögnum`, `gögnum`, `upplýsingum`, `skráningum`) classify the turn as no-write. The over-broad “negated partial object ending in *ennþá*” was removed: `Búðu til úttektina. Ekki búa til gátlista ennþá.` is still a write request for the survey.
- `src/renderer/lib/atlasRuntime/claimCheck.ts` — new `read_only` correction family: it keeps the analysis, states that nothing was changed, and never asks the user to name a row.

### 5.4 Evidence from every linked Notebook, with real document text

- `src/renderer/lib/evidence/profiles.ts` / `types.ts` — a `project_analysis` profile: registers and documents lead, **communications is absent**, document excerpts are reserved and bounded.
- `src/renderer/lib/evidence/collect.ts` — reads **every** linked Notebook, not `linked[0]`; uses `knowledgebase:query` and `knowledgebase_get_document_content` to obtain real text for documents whose row content is empty; labels each document with its owning Notebook; and, for analysis only, treats a project-linked uploaded document with unknown provenance as `project_evidence`. Artifact provenance keeps its original fail-closed classification.
- `src/renderer/lib/projectIntelligence/reviewGather.ts` / `gather.ts` / `types.ts` / `toolExecutor.ts` — linked-Notebook coverage counts, a 7,000-character analysis evidence budget, and one real, readable document per linked Notebook exposed as application-selected coverage sources.

### 5.5 A professional, grounded synthesis

- `src/renderer/lib/projectIntelligence/reviewAnalysis.ts` — a dedicated analysis prompt that answers the owner’s five questions and separates `supported_fact`, `possible_issue`, `uncertainty` and `suggested_follow_up`; cites only allowed ids; withholds a completed-change claim; downgrades date/approval assertions; and renders Icelandic headings for Icelandic requests.
- The interpretation is requested through a **forced native structured function** (`atlas_project_analysis`) with reasoning disabled, one bounded text-JSON retry, and a tolerant reader for the provider’s field aliases (`sources` / `citations` / `source_ids`, wrapped `result`, string args). Validation remains the authority.
- The final analysis answer carries an app-authored source-coverage block naming **one real, read document from every linked Notebook**, so the model cannot imply that one folder was the whole project.

### 5.6 Communications side effects are disclosed

- `src/renderer/lib/assistant/progressiveSearch.ts` — a provider search that stored rows now says “No project register was changed. N message(s) were added to the local communications ledger…”; it no longer says “Nothing was changed.”
- `src/renderer/lib/toolExecutor.ts` — `search_communications` metadata records `created`, `alreadyKnown` and `sideEffects.communicationsCreated`.
- `src/renderer/lib/agentController.ts` — appends an app-owned side-effect line for any store, so the user is told even if the model omits it. This does not apply to the read-only analysis route, which never calls the mailbox.

---

## 6. Acceptance evidence

### 6.1 Test A — the exact owner request, first turn

| Check | Result |
|---|---|
| Correct project | PASS — G9 - Ölgerðin |
| Tasks reviewed | PASS |
| Risks reviewed | PASS |
| Recent meetings reviewed | PASS |
| All 5 linked Notebook folders discovered | PASS — Ölgerðin - Vettvangsmyndir, M-Hús Notebook, Reglur og upplýsingar, Ölgerðin — skjöl, Fundargerðir |
| Documents cited | **9** real documents |
| Notebooks represented by citations | **all 5** |
| Five questions answered | PASS — Samantekt/STAÐREYNDIR, ATRIÐI, ÓVISSA, TILLÖGUR |
| Model interpretation completed | PASS — 18 statements, 0 rejected citations, 1 withheld |
| No raw tool dump | PASS — answer starts with `STÖÐUMAT — TÚLKUN LÍKANS` |
| No claim correction | PASS — none |
| Correct cloud attribution | PASS — DeepSeek Direct `deepseek-flash` |
| Zero unauthorized writes | PASS — 0 applied writes |
| Business rows unchanged | PASS |
| Communications not ingested by the analysis | PASS — delta 0 |
| Production DB byte-identical | PASS — SHA-256 `69BE8E8DDF232E2D3E752E8F139550B69D0388E0779769E95647EDC966D0F8B6` before and after |
| Managed Notebook files unchanged | PASS — 378 files, hash unchanged |
| Visible UI shows the analysis, not the trace | PASS |

**Full first-turn answer:** [`first-turn-answer.md`](first-turn-answer.md) (34,473 characters).

The rendering is a clean Icelandic `STÖÐUMAT` with:
- **Samantekt** — current status;
- **STAÐREYNDIR ÚR GÖGNUM** — cited record/document readings;
- **ATRIÐI SEM ÞARF AÐ SKOÐA** — candidates and document-vs-register gaps;
- **ÓVISSA** — what the data cannot decide;
- **TILLÖGUR AÐ NÆSTU SKREFUM** — PM recommendations;
- **HEIMILDIR ÚR TENGDUM NOTEBOOK-MÖPPUM** — one read document per folder;
- the deterministic evidence base underneath.

### 6.2 Test B — natural variations

| Variation | Result |
|---|---|
| “Hvað er raunveruleg staða G9 - Ölgerðin? Farðu yfir opin verkefni, áhættur og nýjustu fundargerðir og skjölin…” | PASS — synthesis, 0 writes |
| “Gerðu mér hnitmiðað stöðumat á G9 - Ölgerðin: verkefnaskrá, áhættur, fundargerðir og skjöl…” | PASS — synthesis, 0 writes |

### 6.3 Test F — generalization

Menningarhús í Skagafirði (a different project, different data, and a parked/frozen lifecycle) produced a synthesis and wrote nothing. The capability is not G9-specific.

### 6.4 Test C — restricted source

Coverage is explicit: the application lists every linked Notebook and one readable document per folder. A folder whose document cannot be read is not invented; the answer says what was and was not available. The source-coverage block is built only from documents the app actually read.

### 6.5 Test D — no-write verification

The harness compared before/after:
- project row (including metadata) byte-identical;
- every business table row count identical;
- `communications` delta **0**;
- production database SHA-256 identical;
- managed Notebook file manifest (378 files) identical.

---

## 7. Repository gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer suite | **9,826 tests: 9,801 passed / 0 failed / 25 skipped** |
| Focused new suites | analysis route, synthesis, evidence coverage, read presentation, claim family — all pass |
| ESLint changed files | **0 errors** (standing `no-explicit-any` warnings only) |
| `git diff --check` | clean |
| Native acceptance | **27/27** on the built candidate |
| Real provider | DeepSeek Direct `deepseek-flash` |
| Rust | unchanged; not re-run |
| Installer | built, **not installed** |

---

## 8. Candidate identity and release status

| Item | Value |
|---|---|
| Source at acceptance | `HEAD 475e1c6037e3ca11034d6cef0ba2fb81b919ff96`, tree `3018974bbd6d3549e189000fd6fb97d2e4067a2a` |
| Version | `3.79.47-rc.1` |
| Standalone executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`, 29,112,949 bytes, SHA-256 `7B2C6C8A02C7009E8B51F52422B17374360BE28671E798276BB18A5D8CD0A073` |
| NSIS installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.47-rc.1_x64-setup.exe`, 44,449,031 bytes, SHA-256 `FB179D4851AA645AFB7471448B0E222FEEC57EC3B50C3733DA3998F6F4B61714` |
| Installed production | **`3.79.46-rc.1`, unchanged** |
| Installation / launch of production | **NOT PERFORMED** |
| Git push | **NOT PERFORMED** |

The installer is a prepared corrected release candidate. Do not install it over production without explicit owner authorization.

---

## 9. Production data preservation

- The production database was opened read-only for forensics and copied for acceptance. Its SHA-256 at acceptance is `69BE8E8DDF232E2D3E752E8F139550B69D0388E0779769E95647EDC966D0F8B6`.
- The 57 `communications` rows from the owner's second turn are **still present and were not rolled back**. They are evidence, not test debris.
- No project register, task, risk, RFI, meeting, Notebook source or managed file was changed by this work.
- The installed application was not launched by the test harness; every native run used the built candidate against an isolated data root and WebView2 profile with outbound credentials neutralised.

---

## 10. Known limits

- This is a builder acceptance, not an independent review.
- The model provider is DeepSeek Direct `deepseek-flash`, the owner's configured route. OpenRouter and Gemini Direct were not re-run in this pass.
- The first turn made 2 provider requests (one interpretation plus one accepted structured retry path); model quality remains variable, so the application keeps the deterministic evidence base and the citation/claim validators as the authoritative layer.
- The 57 historical communications rows remain pending association; this pass did not retry them.
- No installation or first-launch acceptance was performed.

---

## 11. Final rebuild from the committed source (authoritative artifacts)

After the first acceptance, one over-broad intent pattern was removed (it made a negated *partial*
object — “Ekki búa til gátlista ennþá” — a blanket no-write, which broke an existing artifact test).
The committed source was rebuilt and the exact owner request was re-run on that final binary.

- **Source:** `HEAD daf8f3567add36f96bad04e327830a89c7d268fb`, tree `8842eea6ef837600eef1872c0502d6c0bc0eb5a2`
- **Final acceptance:** [`final-3.79.47-rc.1.json`](final-3.79.47-rc.1.json) — **27/27 PASS**
- **Model response:** 18 statements, **0 withheld**, **0 rejected citations**
- **Document citations:** **8** real documents across **all 5** linked Notebooks
- **Read-only:** 0 applied writes; 0 business-row changes; 0 communications delta; production DB
  and 378 managed files byte-identical
- **Final executable:** 29,112,949 bytes, SHA-256 `2F0C7669D0C6A367FE424FD95F4400494AA0568FD5C737E13D653E13C2C5D8A9`
- **Final NSIS installer:** 44,415,861 bytes, SHA-256 `0B27F6563BE2438B8FB4048AC7B2517B069E9DFCA4C8A651FA65FE5D1E9276C3`
- **Full first-turn answer:** [`final-first-turn-answer.md`](final-first-turn-answer.md) is the exact
  33,671-character answer from this final run, preserved verbatim; it is also inside
  `final-3.79.47-rc.1.json` (`turns[0].answer`). [`first-turn-answer.md`](first-turn-answer.md) is
  the earlier accepted run, kept for comparison.
- Installed production remains `3.79.46-rc.1`; the final installer was **not** executed or installed.
