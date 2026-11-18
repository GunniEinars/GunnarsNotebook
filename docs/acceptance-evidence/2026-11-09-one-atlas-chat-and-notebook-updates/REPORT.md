# ONE ATLAS — post-release defect investigation and correction

**Date:** 2026-11-09
**Installed baseline:** `3.79.41-rc.1` (read-only use only; not reinstalled)
**Source baseline at start:** branch `feat/atlas-b2-project-intelligence`, HEAD `5ccec66`
**Status:** builder investigation + focused correction. **Not** an independent review, **not** a release.
**Production database:** read from a byte-identical copy; the production file was not modified.

Snapshot: `%APPDATA%/com.gunnar.notebook/database/gunnars.db`, 68,132,864 bytes,
SHA-256 `AF23877790CCC10D6D3118801D3974967C9CC456D9C5B60E607E81056487FFB8`
(copy in `%TEMP%/kilo/gn_prod_snapshot/gunnars.db`, same hash).

---

## Part A — the unsolicited chat turn

Evidence files: `preserved-conversations.json` (all 15 conversation rows verbatim from
the incident-time copy) and `redacted-inventory.json` (counts, ids, hashes and flags).

### A1. What is actually stored

The incident is **not** recoverable as a stored message. The exact texts
`Hvað heitir þú?` and `Ekki breyta neinu.` do **not** occur in:

- any column of any of the 82 production tables (full-table scan);
- the current WebView2 `gunnars-ai-conversations` localStorage value (parsed from the
  LevelDB write-ahead log, 555,514 characters, 9 conversations);
- the compacted LevelDB tables (`000669/671/673.ldb`, decompressed and searched);
- tracked source, `.e2e-tauri/` harnesses, acceptance evidence, or the Kilo storage
  that was reachable.

The "kept local" sentence is the real production constant
`CLOUD_CONSENT_DENIED_NOTICE` in `src/renderer/lib/cloudConsent.ts`; it is rendered only
when an operator declines a cloud-consent prompt. It is an **assistant** message.

### A2. What the durable rows do contain (redacted in `redacted-inventory.json`)

Two conversations matter:

| Conversation | Project | Updated (UTC) | Messages |
|---|---|---|---|
| `default-main-chat` | none (portfolio) | 2026-11-09T13:36:19Z | 10 |
| `default-main-chat::64517cf7-…` | G9 | 2026-11-09T13:53:19Z | **0** |

The 10-message portfolio row is the owner's real G9 conversation. Message ids:
`msg_e14f1b4c…`, `msg_23c7ed7d…`, `msg_f4b45bcb…`, `msg_17720783…`,
`msg_7c621da5…`, `msg_042bb363…`, `msg_139353cc…` (claim correction at 13:34:49),
`msg_8ca6e8c3…`, `msg_a4eba3aa…`, `msg_02e3fd1a…` (claim correction at 13:36:19).
The user turns are the real request and its clarifications; they are **not** lost.

The G9 project-scoped row is **empty** and was written at **13:53:19Z**. That is the
signature of `agentController.clearContext(conversationId, projectId)`, which writes
`messages: []` as the durable clear tombstone
(`src/renderer/lib/agentController.ts`, `clearContext`). So the G9 project conversation
was cleared at 13:53. Whatever it held is not in SQLite any more.

The localStorage mirror still held the two later G9 turns (13:47:30 request,
13:48:00 overview, 13:50:24 clarification, 13:50:49 cross-project refusal), which is
why the visible transcript and the portfolio row disagree: the mirror is keyed by the
base conversation id, while the durable row is `default-main-chat::<projectId>`.

### A3. Writer analysis

A durable `role: 'user'` turn is created in exactly three places, all in
`agentController.ts` and all reachable only from an operator chat turn:

- `crudUserEntry` (direct-CRUD turn);
- `currentUserEntry` (model turn);
- `pushedUserEntry` (legacy/visible turn).

`ChatInterface.handleSend` is the only surface that submits a free-text turn. The
Notebook `oneShot` path is a typed, app-owned operation (Extract Tasks), not arbitrary
text. The AI-request callers (`openRouterService`, `geminiService`, `ollamaService`,
communications, weekly report, etc.) construct provider payloads; they never write a
conversation row.

No background, briefing, probe, acceptance-mode or harness path inserts a user turn
into the production conversation. `acceptanceMode` is a read-only native decision that
renders a separate fixture and never chats. `one-atlas-daily-probe.mjs`,
`installed-restore-smoke.mjs` and the other harnesses either create an isolated
`GUNNARS_DATA_DIR` or refuse to launch. No tracked harness sends
`Hvað heitir þú?`.

**Therefore:** the message was either
1. an operator submission in the now-cleared G9 project conversation, or
2. a UI-driven submission by an external process/person operating the running app
   (WebDriver/automation or a physical input), which leaves no application-side trace.

The available evidence cannot distinguish them. The exact turn is **not** in durable
storage and **not** in the localStorage mirror.

### A4. Correction made (provenance, not a guessed cause)

A durable operator turn now carries:

- `timestamp` — epoch ms of submission;
- `origin: 'operator'` — the only origin allowed to create a user turn (typed
  app operations would use `app_operation`).

Types: `src/renderer/types/agent.ts` (`history[]` entries). Writers:
`agentController.ts` (`crudUserEntry`, `currentUserEntry`, `pushedUserEntry`).
Regression: `oneAtlasMessageIdentityLifecycle.test.ts` asserts the durable user turn
has `origin === 'operator'` and a timestamp within the turn window.

This does **not** recover the missing turn. It makes a future unattributable or
automated user turn visible instead of implicit.

### A5. What was *not* done

- No production chat row was deleted, overwritten or regenerated.
- The 13:53 clear is documented, not reversed. Reconstructing it would require writing
  a message the application cannot prove was submitted.
- No speculation is recorded as causation.

**Chat integrity verdict: `CHAT TURN ORIGIN UNRESOLVED`.**

---

## Part B — G9 Notebook ingestion and project linkage

Inventory (read-only; `redacted-inventory.json`):

- Project: `G9 - Ölgerðin` (`64517cf7-c161-4300-b131-af1733ba92c4`), status planning,
  lifecycle active.
- **5 linked notebooks**: `Ölgerðin — skjöl` (53 docs), `Fundargerðir` (13),
  `Ölgerðin - Vettvangsmyndir` (37), `M-Hús Notebook` (12), `Reglur og upplýsingar` (7).
- **122 documents**; **35 uploaded on 2026-11-09**: 09:32–09:33 into
  `Ölgerðin — skjöl`, and 12:47 into `Fundargerðir`.
- The **newer meetings exist and are ingested**:
  `Hönnunarfundur 005` (20261020), `006` (20261027) and `007` (20261103),
  each with extracted text and 11–12 chunks.

### B1. DOCX extraction is storing raw OOXML

**20 of 21 Word documents** begin with raw OOXML (`<w:tblPr>`, `<w:tblStyle>`,
`<w:tcPr>`, `<w:rPr>`), including uploads from today. Stored sizes are distorted:
120k–260k characters for documents whose readable text is far shorter.

Root cause: `commands/knowledge.rs::extract_docx_text` scanned for `"<w:t"`, which also
matches `<w:tblPr>`, `<w:tblStyle>`, `<w:tcPr>` and `<w:rPr>`. It then captured
everything between that tag and the next real `</w:t>`. The attachment extractor
(`commands/attachment.rs`, `docx_paragraph_text`) already contained the correct rule and
its comment names this exact trap.

Correction: one shared walker. `attachment.rs` now exposes
`pub(crate) fn docx_plain_text(&str) -> String` over the existing `docx_lines`, and
`knowledge.rs::extract_docx_text` calls it. No second parser.
Regression: `commands::knowledge::tests::docx_extraction_never_stores_raw_ooxml` builds a
DOCX with a table and asserts the text is present and **no** `<w:`/`tblPr`/`tcPr`/`rPr`
leaks. This test fails against the previous extractor.

### B2. The newer meetings were starved by retrieval, not missing

The legacy keyword branch skipped **every document whose asset has chunks** whenever any
other branch had produced a hit. On G9 the newer meetings are chunked PDFs; the older
meetings are legacy `.docx` rows with no chunks. So a query naming
"Hönnunarfundur 006" could only score the older files — and their raw OOXML contains
`006` in rsid attributes, inflating them further.

Two corrections in `knowledgebase_query`:

1. `keyword_branch_may_skip(has_prior_results, has_chunks, name_matches_query)` — a
   document whose NAME matches the query is **never** skipped for having chunks.
2. Keywords now keep a short token that carries a digit (`006`), instead of the old
   `len() > 3` filter that silently dropped the most specific identifier a PM types.
3. Scoring and excerpts run on `retrieval_text(content)`, which strips tag markup from
   legacy rows before matching. This keeps existing polluted documents usable without
   rewriting production data.

Regression: `commands::knowledge::tests::retrieval_text_strips_ooxml_but_not_ordinary_prose`,
`...::a_named_document_is_never_starved_by_a_chunk_hit`.

**Measured on the real snapshot** (same query as the live turn:
`hönnunarfundur nr 006 27.10.2026 ákvarðanir aðgerðir`):

| Before | After |
|---|---|
| 001 (legacy) 4, 004 (legacy) 4, … no 006 | **006 (chunked) 7**, 003 6, 007 4, 001 3, 002 3, 005 3 |

The document the owner asked for is now the top result.

### B3. Project-scoped Notebook enumeration

`list_knowledge_bases` was a portfolio read with no `projectId`, so a project-scoped
cloud grant refused it — correctly, but uselessly. It now has an optional `projectId`:

- with a project, it lists **only** `project_get_linked_knowledge_bases` rows, with each
  notebook's real document count and newest document date;
- without a project, the portfolio list is unchanged;
- the egress gate binds the project-scoped form and refuses a different project.

`toolScope.ts` now classifies it `project` (not `portfolio`). Regression:
`notebookScope.test.ts` (3 cases, including the egress-gate binding).

### B4. Meeting-register honesty

`list_meeting_minutes` says outright that the register holds only **saved minutes rows**,
that newer meeting notes may exist as Notebook documents, and that "NEWEST" means the
newest saved row. The live output had said "NEWEST 004" while 005/006/007 existed as
documents, which invited a false "no newer meeting" conclusion.

---

## Part C — why the update stopped

The exact request
`Uppfærðu G9-Ölgerðin verkefnið með þeim nýju upplýsingum sem hafa verið uppfærðar með nýjum skjölum þar inni`
classified as `write / update`, registers `{project, notebook}`, no references, and
settled as **`update_canonical_records`**. That capability assumes a named row. There
was none, so the model read the overview, tasks, minutes and documents, then — correctly
— refused to guess and answered with a 26 KB tool dump. The proposal obligation
(`proposalFollowUpObligation`) fires only for `propose_canonical_records`, so it never
ran. The user got read-only output with no reviewable changes.

Correction, reusing the EXISTING proposal capability (no new engine):

- `capability.ts` routes a **project-wide update from documents** (project object +
  document noun + new/updated language, no explicit reference, no create-document verb)
  to `propose_canonical_records` with `proposalRegister: 'task'` and
  `reconciliation: true`.
- The live-context instruction and the follow-up obligation classify every finding:
  (a) genuinely new record → include in the proposal;
  (b) change to an EXISTING row → do **not** put it in the create proposal; name the row,
  current value, proposed value and evidence, and require separate approval;
  (c) conflict/unapproved technical decision → show both sources, do not pick one;
  never mark a task done because a document says it is done; never duplicate an
  existing task.
- The proposal still writes nothing. Applying it remains the existing explicit
  "create them" turn, with the existing grant, envelope, lifecycle gate and read-back.

Regressions: `notebookReconciliation.test.ts` (7 cases) pins the exact live Icelandic
request, the English clarification, an earlier phrasing, the two negatives
(a specific row update, a document creation), the prompt contract and the controller
wiring. All pass; `atlasCapability` 36/36, `atlasRuntime`/loop/sandbox 136/136,
conversation-integrity 44/44.

### C1. Remaining capability gap (recorded, not hidden)

`propose_canonical_records` proposes **creates** only. A reviewable **update** proposal
for an existing row is not implemented. The reconciliation instruction therefore lists
existing-row changes for separate approval instead of pretending they can be applied
in the same plan. Implementing update proposals is a new review/apply shape and was not
smuggled into this increment.

---

## Part D — user experience

The mode now produced by the router is a plan, not a dump: the live-context instruction
asks for a short classification of new / existing-change / conflict, and the proposal
tool returns a numbered set the owner can approve. The raw tool results remain available
(collapsed) but are no longer the completion state.

---

## Gates run

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer suite (`npm run test`) | **9,517 passed / 25 skipped / 1 failed** — the one failure is the known pre-existing `markdownIntegrity` U+000C in the 2026-11-04 audit evidence file, untouched |
| Focused new/affected renderer tests | `notebookReconciliation` 7/7, `notebookScope` 3/3, `atlasCapability` 36/36, `toolScopeCoverage` 7/7, `toolInvariant` 9/9, `proposalFollowUpObligation` 13/13, runtime/loop/sandbox 136/136, conversation integrity 44/44 |
| Rust `commands::knowledge::tests` | **25 passed / 0 failed / 1 ignored** (includes the 3 new tests) |
| Rust `commands::attachment::tests` | **43 passed / 0 failed** |
| ESLint on changed files | **0 errors** (the repository's standing `no-explicit-any` warnings remain) |

### Not run (explicit)

- **Native WebView2 acceptance** on a rebuilt binary (no build was performed; installed
  `3.79.41-rc.1` was not launched or reinstalled).
- **Live DeepSeek** run with synthetic G9-shaped documents.
- The installer/provenance/installation gates.
- End-to-end retrieval through the real `knowledgebase_query` command on a restored
  copy; the ranking proof above is a row-for-row simulation of the real scorer on the
  real snapshot, not a command invocation.

---

## Preservation

- The investigation read a byte-identical copy of the production database. Every query
  ran against the copy, and the production file was never opened for writing by this
  work.
- **The live database changed afterwards through ordinary application use**: the
  installed app was relaunched at 14:10:33 and exited at 14:14:42 (app log), and the
  live DB mtime/hash changed at 14:14:43. That is the application writing its own
  state, not this investigation. The snapshot hash above is the evidence baseline.
- The suspicious turn and the cleared project conversation are documented, not
  reconstructed. The 13:53 clear tombstone is preserved in the snapshot.
- No installer, installation, push, tag or deployment.
- New implementation changes are left **uncommitted**.
