# ONE ATLAS — new-project workflow, native acceptance (2026-11-05, review-corrected 2026-11-06)

**Verdict: `ONE ATLAS CORE PROJECT WORKFLOW ACCEPTED` for the tested workflow, with
the remaining integration gaps named below. This is a builder acceptance, not an
independent certification and not a live-model-quality benchmark.**

- Evidence: `docs/acceptance-evidence/2026-11-05-one-atlas-new-project-workflow/native-new-project-workflow.json`
  (`62/62` assertions, `verdict: NEW PROJECT WORKFLOW ACCEPTED`).
- Harness: `.e2e-tauri/one-atlas-new-project-workflow.mjs`.
- Built binary (review-corrected run, 2026-11-06):
  `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`, 28,610,407 bytes,
  SHA-256 `0BC9289724E833326F9189A7FACE754D4731D762CEC3E7E84B25C6AC2643AF1C`
  (unbundled release build from this working tree; no installer, no install). The earlier
  pre-review run used `AC866C84…00EC9`; see §5b.
- Environment: disposable `GUNNARS_DATA_DIR`, disposable SQLite, disposable WebView2
  profile, synthetic documents only, deterministic localhost OpenAI-compatible
  provider. **No production data, credential or external provider was contacted.**

## 1. What ran

The harness drives the real native app (Tauri boot → WebView2 → React → live IPC →
Rust → SQLite) and the real ONE executor. The model boundary is the deterministic
fake server; every application layer above it is production code.

1. **Atlas creates the project** from the owner's multi-part request
   ("create a new engineering project called North Harbor Development …").
2. Five synthetic source documents are imported (four Markdown, one PDF) and the
   notebook is linked to the project (user action / IPC).
3. Atlas searches the documents and returns retrieved evidence.
4. Atlas creates three tasks with owners and due dates.
5. Atlas registers a risk (4×4, owner, mitigation).
6. Atlas records a decision (stored as a project note).
7. Atlas writes the durable project profile.
8. Atlas produces a real Markdown status report in the project library and files it
   as a searchable source.
9. Atlas answers open questions / next actions from the live project state.
10. A write against an unknown task is refused and the false completion is corrected.
11. Cross-project isolation: a decoy project/task never reaches the provider.
12. A Watch and a Mission are created while proactive monitoring is OFF; both say
    **saved, not evaluated**.
13. The process restarts; project, tasks, risk, note, documents, commitments and the
    conversation survive, and the recovered state is grounded in the new process.
14. Explicit Local mode makes no cloud request and shows no consent prompt.

## 2. Verified durable results

| Fact | Value |
|---|---|
| Project row | `North Harbor Development`, lifecycle `active` |
| Uploaded documents | 5 (4 Markdown + 1 PDF), all text extracted |
| Generated report | `North-Harbor-Development---Project-Status-Report.md`, 877 bytes, 824 characters of source, `metadata.generated=true`, `libraryPath` on disk |
| Tasks | 3, one row each, owners and due dates exact (`2026-12-01`, `2026-12-05`, `2026-12-10`) |
| Risk | 1 row, owner Jon Jonsson, likelihood 4 / impact 4 |
| Decision | 1 note containing DEC-01/DEC-02/DEC-03 |
| Profile | contract type, client disposition, phase and priority notes persisted in `projects.metadata.profile` |
| RFI fixture | `RFI-001` (user-created setup row) |
| Commitments | 2 `scheduled_intents` rows (Watch + Mission) |
| Restart | every count unchanged; conversation content durable |
| Cross-project | decoy row absent from every provider request |
| Consent | 1 prompt on the first project-scoped request; 0 dispatches before approval |
| Local mode | 0 cloud-model requests, 0 consent prompts |

## 3. Retrieval and report evidence

- `knowledgebase_query` for `tender` returned both conflicting dates
  (`2027-06-15` from the brief, `2027-07-01` from the requirements register).
- The Atlas `search_knowledge_base` turn returned **5 matches**, naming
  `02-technical-requirements.md`, `01-project-brief.md`, the decision/risk sources and
  the PDF chunk, with the label:
  **"semantic chunk search plus keyword search over text documents"**.
- The generated report is searchable (mixed retrieval found it) and its stored
  Markdown contains both dates plus the requirements and open actions.
- The PDF was extracted and chunked by the asset pipeline; the Markdown documents are
  not chunked by the ingest worker and are served by the legacy keyword branch.

## 4. What was executed, proposed, refused or unsupported

| Outcome | Items |
|---|---|
| **Executed by Atlas** | create project; search documents; create 3 tasks; create risk; create decision note; update project profile; create status-report document; create Watch; create Mission |
| **Proposed / awaiting approval** | formal publication of a work product (`publish_artifact`) — human approval gate not exercised |
| **Correctly refused** | `update_task` against "Nonexistent task": no write, no false confirmation ("Nothing was changed.") |
| **Unsupported by design / not implemented** | Atlas upload of a file; Atlas attaching an EXISTING notebook to a project (`link_notebook_to_project` creates a new one); a first-class decision register; batch task creation from one sentence (single-use grants); semantic indexing of text documents |
| **Not model-quality-verified** | the fake model wrote no prose reasoning; retrieval, grounding, authority and persistence are real |

## 5. Defects reproduced and fixed in this pass

1. **Project creation from chat was impossible for a realistic request.**
   `REGISTER_GRANTS.project` was UPDATE-only and `create_project` was absent from
   `CHAT_SINGLE_RECORD_TOOLS`; only the bare-sentence fast path worked.
   Fixed with a bounded project CREATE grant (project noun must be the OBJECT of a
   create verb, one per turn) and membership. Guard:
   `projectCreationChatAuthority.test.ts`.
2. **`create_document` was refused as "not the named register".** Its authority and
   envelope group key were `document`, which no resolver claims. Fixed:
   `create_document` shares the artifact family/group and the single document-write
   grant. Guard: same test (second document write = REPLAY).
3. **"Register the risk … mitigation: complete …" granted nothing.** The whole-message
   `writeKind` became `unknown` because `complete` appears in the mitigation text.
   Fixed: a clause's own leading verb decides its family (`leadingWriteFamily`).
4. **"Record the decision …" granted nothing.** Decisions had no register noun and
   `record` was not a create verb. Fixed: decision nouns join the note register;
   `record` is a create verb. Guard: same test.
5. **A Watch on `RFI-001` granted nothing.** Preflight stores `RFI-1`; the grant
   compared a raw substring. Fixed with `normalizeRef` on both sides. Guard: same
   test (`exactTargetId`).
6. **One PDF hid every Markdown source in a mixed notebook.** Legacy document
   search ran only when semantic/chunk results were empty; every upload has an
   asset row, but only PDF/image assets have chunks. Fixed: text documents (no
   chunks for their asset) are always keyword-searched; the result set says when
   both methods ran.
7. **Long documents returned their opening paragraph as evidence.** The legacy
   preview was `truncate_ellipsis(content, 200)`. Fixed with a character-safe,
   match-centred 600-character excerpt.
8. **The tool layer overstated the retrieval method.** A semantic hit made
   `search_knowledge_base` say "semantic chunk search" while the set also contained
   keyword text hits. Fixed: the label names both methods when both ran.

All fixes have focused tests. The review-corrected tree: `tsc` 0, changed-file
ESLint 0 errors, **1,363 focused renderer tests passed / 1 skipped** (59 files),
Rust `commands::knowledge::tests` **22 passed / 1 ignored**, and the native workflow
**62/62** on binary SHA-256 `0BC92897…AF1C`.

## 5b. Independent review corrections (2026-11-06)

The eight fixes were reviewed against adversarial inputs before closeout. Four
authority defects were reproduced and corrected; each has a regression test that
fails against the pre-correction code (`projectCreationAuthorityAdversarial.test.ts`,
`fileWriteContainment.test.ts` 17b/17c, `workdayTaskCreateAuthority.test.ts`).

1. **The project-create guard over-granted on a document request.** The guard used
   an allow-list of nouns that may FOLLOW the project word, so only the examples it
   was written for were covered. All of these authorised `create_project`:
   `Create a summary of project X`, `Create a plan based on project X`,
   `Búðu til samantekt um verkefni X`, `Create a project status report`.
   The rule is now structural: the project noun must head the object of the create
   verb — no preposition/particle between the verb and the noun — and what follows
   it must be the end of the clause, an explicit naming cue (`called`, `named`,
   `heitir`, `sem heitir`), a quoted name or a comma apposition. `project and …
   plan/report/structure` is a PART of a project, never a project.
2. **`register`/`record` as bare create verbs over-granted on READ questions.**
   `What does the risk register say?`, `Review the risk register`,
   `Summarise the risk register` and `List the risks in the register` all issued a
   `create_risk` grant (create is not approval-gated). The verb must now GOVERN a
   register noun — `register the risk`, `record the decision`, `register risks` —
   which is the shape that actually brings a row into existence.
3. **A question lost its terminator at clause level.** The clause splitter consumes
   `?`, so `Did you create the task?` / `Did you register the risk?` reached the
   authority as an imperative and authorised the create. The clause's own source
   terminator is now re-attached for the ONE question verdict; requests phrased as
   questions (`Can you create a task?`) are unchanged.
4. **`create_document` was the only artifact write with no lifecycle check.** Making
   it reachable from chat exposed that it filed into any notebook a Frozen/Closed
   project owned. It now checks the ONE lifecycle policy on the project in scope AND
   requires positive proof that the notebook is that project's library
   (the `update_document_classification` contract). A standalone notebook with no
   project in scope is unaffected.

The retrieval corrections were also reviewed: the Rust sort comment claimed the
semantic and keyword branches were mutually exclusive (they now run together), and
the label did not name both keyword methods when embeddings were absent. Both are
corrected and tested (`mixed_keyword` case), with no change to retrieval results.

## 6. Remaining gaps (owner impact order)

1. **Batch task creation from one sentence.** Chat grants are single-use per family;
   the tested plan needed three turns. A bounded batch tool with one explicit
   confirmation is the next product increment.
2. **Text documents are not chunked/embedded.** Keyword retrieval works; semantic
   retrieval cannot see Markdown/text. The ingest worker only processes assets.
3. **No first-class decision register.** A decision is a note; searchable and
   durable, but not a typed register.
4. **Atlas cannot upload a file or attach an existing notebook.**
5. **Formal publication is approval-gated and was not exercised natively.**
6. **Missions/Watches are saved, not evaluated, while proactive monitoring is OFF**
   (the default). Always-on monitoring is not claimed.
7. **The model was a deterministic fixture.** Live DeepSeek quality on this
   workflow is not verified by this run; it is the same route the 2026-11-03
   workday acceptance exercised live.
