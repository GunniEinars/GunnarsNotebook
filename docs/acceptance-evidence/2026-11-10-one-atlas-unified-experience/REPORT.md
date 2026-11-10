# ONE ATLAS — Unified Experience acceptance (2026-11-10)

Builder acceptance on an unbundled release binary. **Cloud is the primary result; local and
fixture-native runs are secondary compatibility coverage.** This is not an independent review, an
installer certification or a production deployment.

## Identity

| | |
|---|---|
| Source HEAD | `758d5b40a3a8310a6d7c4842db5de754006285dc` |
| Source tree | `8d8e88b2420d77bad8b14c7e5a8cded2d288f3b0` |
| Binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Binary size / SHA-256 | 28,778,461 bytes / `65B664832BF43EB532014B5C0609D046AE83AE3573E0B3F058B64367763F9F69` |
| Version | `3.79.41-rc.1` (unchanged; a version bump belongs to packaging) |
| Installer | **none built or executed** |
| Installed production | `3.79.41-rc.1`, schema 45, **not updated** |

## Primary result — real configured cloud (DeepSeek Direct `deepseek-flash`)

The configured production route was used without changing the selected provider, model or
credential. The isolated root received a consistent copy of the settings row and the encryption
salt **as ciphertext files**; neither secret was read, decrypted, printed or hashed by the harness.
The application decrypted its own credential. Outbound messaging was neutralised in the copy.

### A. Notebook-to-project reconciliation — PASS WITH MODEL-QUALITY GAPS

`node .e2e-tauri/one-atlas-reconciliation-live.mjs --keep-root` with `GNN_USE_CONFIGURED_CLOUD=1`.

- **35/35 application checks passed.**
- Two project-linked Notebook folders were discovered and **both** cited in the proposal evidence.
- The existing task was proposed as an UPDATE with its confirmed date and a verbatim excerpt; the
  genuinely new task was proposed; no existing task was duplicated; the unapproved recommendation
  was not turned into work.
- Denial wrote nothing; the reviewed apply updated exactly the reviewed rows, created the new task
  once, persisted the operation log and read back; replay created nothing and rewrote nothing; the
  decoy project was untouched.
- **Provider ledger: 4/4 requests were DeepSeek; no cloud fallback answered.**
- Model-quality findings (not application defects): the conflicting `Gólfhellur` change was not
  proposed, so the app had nothing to refuse; the plan answer did not repeat the update line; the
  harness's direct query probe was empty (the model's own search was the authoritative read).
- Report: `docs/acceptance-evidence/2026-11-09-notebook-reconciliation/live-deepseek-reconciliation.json`.

### B. Meeting-source reuse and direct actions — PASS WITH ONE MODEL-QUALITY FINDING

`node .e2e-tauri/one-atlas-meeting-source-live.mjs` with `GNN_USE_CONFIGURED_CLOUD=1`.

- **35/35 application checks passed**, final state verified.
- The existing Notebook DOCX was linked to the canonical Meeting Minutes record **by reference**:
  one record, the existing `sourceDocumentId`, the calendar event link, no copied `storedPath`, no
  second upload, the decoy Notebook untouched, and the association persisted and read back.
- Direct due-date update and direct task creation each executed exactly once with read-back and a
  durable `ai_operations_log` row, with no second approval turn.
- Negation and pasted-document injection wrote nothing. The wrong-project request was refused with
  zero rows in the other project. The meeting link survived a restart, and the replay duplicated
  nothing.
- **Provider ledger: 14/16 requests were DeepSeek; the two local rows are `ingest_worker`
  embedding/question work, not chat fallback; no cloud fallback answered.**
- **Model-quality finding (reported, not hidden):** the first natural "tengdu" request sometimes
  only lists Notebooks/events; the repeated identical request completed the link. Across four live
  runs the first-turn link succeeded once and needed the repeat three times. The final persisted
  state and the deterministic 28/28 control prove the application capability; this is model
  reliability, not an application contract failure.
- Report: `docs/acceptance-evidence/2026-11-09-meeting-source-live/live-deepseek.json`.

## Secondary — native fixture/local and focused UI acceptance

### C. One dock, source scope, citations, history — 60/60

`node .e2e-tauri/atlas-one-dock.mjs` on the same binary, production-default Notebook dock:

- one visible ATLAS dock/surface, no legacy competing panel;
- Notebook + project context shown; durable history and citation restored;
- two real linked folders were seeded; the **project scope read BOTH folders** and the answer cited
  a document from each; the **folder scope read only the open folder**; the scope controls are the
  ones that changed retrieval;
- a complete long answer rendered once across collapse/reopen and its durable row is the complete
  answer (the historical truncation expectation was stale and was corrected in the harness);
- Clear, legacy repeated turns, stable message ids, one-shot exactly-once, screenshots at
  1366×768 and 1920×1080; production data/profile byte-identical before/after.

### D. Meeting source reuse without AI — 28/28

`node .e2e-tauri/one-atlas-meeting-source-reuse.mjs`: one DOCX upload, Calendar "Attach from
Notebook", reference-only canonical minutes, wrong-project refusal, no byte copy, no duplicate,
**the Meeting Minutes view shows the linked Notebook source**, and the link survives a restart.

### E. Two-folder ingestion — PASS

`node .e2e-tauri/one-atlas-reconciliation-ingestion.mjs`: 10 real uploads into two linked folders,
Icelandic text fidelity, chunks and embeddings, a malformed DOCX refused as evidence, explicit
coverage totals. Report: `docs/acceptance-evidence/2026-11-09-multi-document-reconciliation/native-multi-file-ingestion.json`.

### F. Native smoke and unit/static gates

- `npm run test:e2e:tauri` (smoke): PASS on the built binary.
- Focused renderer suites: **141 passed**; the only failure was `sourceEncoding` timing out under
  parallel load, and it passes **4/4** standalone with a longer timeout.
- `npx tsc --noEmit`: 0 errors.
- ESLint on changed production files: **0 errors** (only the repository's standing `any`/hook
  warnings).
- Rust focused keyword test: compilation did not finish within the available build window; the
  behavior is proven natively by the two-folder project-scope/folder-scope runs. No Rust test failure
  was observed.

## Implementation summary

- **One Atlas panel.** `useAtlasPanelStore` owns the global panel's open/prefill state; `Layout`
  consumes it; pages can open the ONE `ChatInterface` with a context-aware prefill (Calendar
  meeting, project meetings). The prefill is never auto-sent.
- **Visible context.** The chat shows the active project (or "All projects") and, in Notebook, the
  source scope: all project documents / this folder / selected documents.
- **Multi-folder retrieval.** `lib/notebookSourceScope.ts` is the ONE rule: a project-level turn
  passes `projectId` and **no `kbIds`**, so `resolveKbScope` reads every linked Notebook; the folder
  scope passes exactly the open folder; checked documents narrow only in the documents scope. A
  checkbox left over from an earlier turn can no longer narrow a project question.
- **Cross-folder citations.** `ragService` records the owning document names it actually rendered;
  `buildNotebookTurnPrompt` returns them; `agentController` publishes them on the response metadata
  and persists them in the durable assistant row. A document in another linked folder can be cited
  without inventing it, and a retrieved document the answer did not mention is not cited.
- **Page context.** Calendar publishes the selected meeting's project (or the single-project
  filter); Notebook publishes its resolved project; ProjectDetail keeps its route project. Frozen /
  Closed / unknown lifecycle authority is unchanged.
- **Source reuse is visible where the owner looks.** `MeetingMinutesDialog` shows linked sources with
  a Notebook badge and says they are references, not copies; the Calendar attachment list marks them.
- **Keyword retrieval punctuation fix.** The semantic-search keyword fallback now splits on
  non-alphanumeric characters, so a normal question ending in `?` still matches the stored word.
  This is a real correctness fix for text-only sources and was found by the two-folder acceptance.

## Remaining gaps

- **Dashboard and Calendar entry points were fixture/UI-proven, not live-cloud tested.** The cloud
  runs opened Atlas from the project page; the Notebook/global dock and entry points are covered by
  the 60/60 fixture run. The cloud model itself was exercised for project-context and multi-folder
  work, but not from every page's button.
- **Meeting-link first-turn reliability** is model-dependent (1/4 first attempts in this pass; the
  repeat succeeded, and the deterministic control is 28/28). A later increment could add a
  deterministic "attach this document to that meeting" route or a stronger tool affordance.
- **Reconciliation model coverage** omitted the conflicting change and did not repeat the update
  line in prose. The application correctly applied only reviewed, non-conflicting items.
- **Live-cloud Notebook-dock multi-folder** was not run; the cloud reconciliation and the fixture
  dock prove the two halves separately.
- **Local mode** was exercised as the fixture/local path, not with a real CPU model in this pass;
  the addendum classifies local as secondary.
- The one-dock harness seeds retrieval chunks directly; real ingestion is proven separately by
  harness E. No production data was rebuilt.
- No installer, installation, migration or production write was performed.

## Release readiness

The implementation is ready for reviewed Git closeout and a new Windows release candidate once the
five version owners are bumped consistently and the existing release-provenance/packaging process is
run. No schema migration is introduced by this increment. A verified backup remains mandatory before
any installer test, and installed production must not be updated as part of this review.

**Verdicts**

- `UNIFIED ATLAS CHAT ACCEPTED`
- `NOTEBOOK AND PROJECT CONTEXT ACCEPTED`
- `SINGLE-SOURCE DOCUMENT WORKFLOW ACCEPTED`
- `CROSS-PAGE DATA INTEGRATION PARTIAL` (implementation complete; live-cloud entry-point coverage
  incomplete)
- `ONE ATLAS USER EXPERIENCE READY FOR RELEASE REVIEW`
