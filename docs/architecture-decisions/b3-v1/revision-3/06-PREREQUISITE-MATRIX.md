# 06 - Corrected Prerequisite, Dependency and Acceptance Matrix

> **STATUS: REQUIRED PREREQUISITES - PROPOSED, NONE IMPLEMENTED.**
> This is an ordered correction plan with acceptance gates, not a work log. It does not authorise
> any correction.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. How to read a row

- **Decision** - the owner's choice; no code.
- **Pre-B3 security/authority P0** - a genuine authority issue that must be contained before the
  capability it protects is activated. It is not automatically a technical dependency of task-only
  B3.
- **Pre-B3 safety** - a correction that protects a live path and must land before B3 relies on it.
- **Pre-B3 honesty** - a truthful label/statement; may run in parallel and is not a technical
  blocker for the task pipeline.
- **Optional / future gate** - useful hardening that must not become a v1 implementation blocker.
- **B3 design (Phase 1)** - part of the B3 contract/design, approved under A/B, not a pre-B3 code
  gate.
- **Pre-B3 reliability** - fixes an existing shared path; must pass before B3 apply is accepted.
- **B3 implementation** - part of B3.
- **Separate workstream** - not B3; listed so it is not rediscovered as B3 work.

"Independent verification" means a reviewer who did not write the change can prove it from the diff,
a test that fails without the change, and (where stated) the built app. A test that asserts a
hand-written literal is not evidence.

---

## 2. Ordered summary

| Order | ID | Requirement | Class | Depends on | Blocks |
|---:|---|---|---|---|---|
| 0 | **P-0** | Owner approves the corrected scope and the three revised ADRs | Decision | - | everything |
| 1 | **P-1** | Contain V-10: remove the deferred unapproved decision/action writer | Pre-B3 security/authority P0 (separate) | P-0 | any meeting review that claims decisions are report-only; not task-only B3 correctness |
| 2 | **P-3** | Retire the two direct `task:create` meeting paths (P-2 subsumed) | Pre-B3 safety | P-0 | the one-path claim; structured owner/date preservation |
| 3 | **P-5** | Label the dialog's ephemeral Atlas decisions report-only | Pre-B3 honesty (parallel) | P-0 | the app-wide "decisions are not saved" claim; not the task pipeline |
| 4 | **P-4** | Classify proposal apply as a write (`apply_` prefix) | Optional / future gate | - | any future `apply_*` tool; not v1 |
| 5 | **P-6** | Correct the pure B3 contract: identity, evidence, normalisation | B3 design (**pre-C design gate**) | P-0 | **C (implementation start)** and extraction design; a design artifact, not a runtime code gate |
| 6 | **P-7** | Correct the generic proposal apply: throw, recovery, read-back, cancellation, result params, CAS | **Separate pre-existing reliability (not a B3 v1 gate)** | — | existing Mission/communication reliability only; it does **not** block B3 v1 or C |
| 7 | **P-8** | Meeting proposal + task-link storage: additive columns/indexes, Rust validation, atomic upsert | B3 implementation | P-6; next free schema version | extraction and apply |
| 8 | **P-10** | Extraction pipeline: raw read, app identity, proposals only | B3 implementation | P-6, P-8 | review |
| 9 | **P-12** | Meeting revalidation branch, `describeProposal`, correlation, pending reconciliation | B3 implementation | P-8 | apply |
| 10 | **P-17** | Audit every task metadata writer; merge, never replace | B3 durability/provenance (small; can land earlier) | P-0 | metadata provenance and any non-atomic fallback; not the atomic link |
| 11 | **P-9** | Task idempotency, atomic task+receipt, recovery | B3 implementation | P-8, P-17 | apply |
| 12 | **P-11** | Review UI: per-item only, receipts, report-only, sandbox, stale, restart | B3 implementation | P-9, P-10 | acceptance |
| 13 | **S9** | Acceptance and evidence package | B3 implementation | all B3 | owner acceptance |
| parallel | **P-13** | Docs guard + current-facts document | Separate workstream | - | final acceptance report, not implementation |
| separate | **P-14** | D-01/D-01b conversation history | Separate | - | nothing in B3 |
| separate | **P-15** | V-04 meeting dialog CAS (+ extraction/editor warning) | Separate | - | nothing in B3; revisit before concurrent use |
| separate | **P-16** | D-05 Playbook handler/retirement | Separate | - | nothing in B3 |

**Critical path:** P-0 -> P-1 / P-3 / P-5 (parallel) -> P-6 -> P-8 -> P-10 -> P-12 -> P-17
-> P-9 -> P-11 -> S9. P-4 is optional. P-7 is a separate reliability workstream and is **not** on
the B3 critical path. P-13 is parallel/separate. P-14/P-15/P-16 are separate.

**C gate correction:** C (implementation start) requires the **C gates**: **P-3 and P-6** (and
P-4 only if an apply tool is exposed). **P-6 is the pre-C design artifact** (a pure module with no
production importer), not a runtime code gate. **P-7 is a separate residual reliability workstream**:
it remains documented, but it is not a C gate and not a required B3 v1 implementation dependency.
**P-1 and P-5 are activation gates, not code-start gates:** P-1 must be contained before any meeting
review that claims decisions are report-only is enabled, and P-5 before the review UI ships. The
package still recommends doing P-1 first (S1). P-8/P-9/P-10/P-11/P-12/P-17 are B3 implementation,
not pre-B3. Revision 4 §6.1 is the one authoritative dependency ordering.

---

## 3. Detailed prerequisites

### P-0 - Owner approval

| Field | Detail |
|---|---|
| **Class** | Decision. No implementation may start without it. |
| **Exact source** | None. This package. |
| **Smallest safe correction** | Record the owner's decision against document 12. No code. |
| **Dependencies** | None. |
| **Blocks** | Everything. |
| **Acceptance gate** | The signed checklist names the corrected scope, the three ADRs, the deferred list, the separate C and D authorisations, and every unresolved owner decision in document 10 §5. |
| **Independent verification** | A reviewer confirms the signature is present and that no implementation claim is inferred from it. |

---

### P-1 - Contain V-10 (separate security/authority P0)

| Field | Detail |
|---|---|
| **Class** | **Pre-B3 security/authority P0 (separate).** Blocking for any meeting review that claims decisions are report-only; **not** a technical dependency of task-only B3. |
| **Exact source** | `toolExecutor.ts:5388` (`case 'create_note'`); the deferred block at `5472-5529`; `aiIntegration.ts:76-119`; `meetingNoteProcessor.ts:69+`. Vacuous test: `phase2-e2e.test.ts:33-57`. |
| **Smallest safe correction** | Delete the `setTimeout(45_000 + random*15_000)` block and the `processMeetingNoteWithAI` call from `create_note`. Keep the canonical note write, toast and events unchanged. Leave stored `app_state` values untouched. Add a comment that `decisionActionTracker.meetingId` is a **note** id. Do not delete `create_note`; do not build a replacement writer. |
| **Dependencies** | P-0. |
| **Blocks** | Activation of any meeting review surface that says decisions are report-only; the app-wide "decisions are not written" claim. It does **not** block task-only B3's task pipeline. |
| **Tests / gate** | (a) Source guard: the `create_note` case contains no `processMeetingNoteWithAI` call and no meeting-analysis timer. (b) Fake-timer test: a note containing every meeting keyword advances all timers and asserts zero `addDecision`/`addAction`/`incrementMeetingCount`/`updateLastProcessed`/`updateBriefWithMeeting` calls. (c) `create_note` still creates the canonical note, emits its event and returns an applied result. (d) Caller inventory: no production caller of `processMeetingNoteWithAI` (or the island is removed under a separate authorisation). (e) Replace the vacuous `phase2-e2e` assertion; it is not evidence. |
| **Independent verification** | Read the diff: only the deferred block and its imports changed; the canonical `create_note` path is otherwise byte-identical. Run (a)-(d) and show they fail against the old source. In the built app, create a note containing "fundur" and confirm no tracker row, no project-count change and no brief change after > 60 s. Confirm no stored data was deleted. |
| **Factual note** | The Icelandic keywords are valid UTF-8 (`mötun`, `viðtök`, `atkvaði`, `aðgerð`); the old mojibake claim is withdrawn. P-1 is required for the authority/timer reasons, not encoding. |

---

### P-2 - `assignedTo` / `assignee` (subsumed by P-3)

| Field | Detail |
|---|---|
| **Class** | **Pre-B3 safety (small); subsumed by P-3.** |
| **Exact source** | `MeetingMinutesDialog.tsx:437-445` (`createTaskFromAtlas` sends `assignedTo` at 444); Rust `task_create` reads `assignee` at `entities.rs:777-780`. |
| **Smallest safe correction** | If the direct path is retained, send `assignee`. If P-3 retires the path (recommended), the broken call is removed and P-2 becomes a **source guard** that no `task:create` call sends `assignedTo`. Do not add a second mapping layer. |
| **Dependencies** | P-0; lands with or before P-3. |
| **Blocks** | Direct-path correctness only; not B3 after P-3. |
| **Tests / gate** | A source guard fails on `assignedTo` in any `task:create` call; if the direct path is retained, a UI/native test creates a task with an owner and reads `assignee` back. |
| **Independent verification** | Read the created row from `task_get`/the database, not the toast; confirm the field name on both sides. |

---

### P-3 - Retire the two direct `task:create` meeting paths

| Field | Detail |
|---|---|
| **Class** | **Pre-B3 safety.** |
| **Exact source** | `MeetingIntelligence.tsx:295-307` (`createTaskFromActionItem` calls `task:create`); `MeetingMinutesDialog.tsx:453-470` (`createItemTask` calls `task:create`) and `:437-445` (`createTaskFromAtlas`). |
| **Smallest safe correction** | Remove the direct task-creation buttons/handlers from both meeting surfaces. Point the user to the B3 review when it exists. Do **not** redirect them through `toolExecutor`: that would create a second meeting->task path beside B3. Do not add a fourth path. |
| **Dependencies** | P-0; P-2 guard. |
| **Blocks** | The B3 "one meeting->task path" claim; the structured owner/date regression until P-10 preserves `actionBy`/`dateRequired`. |
| **Tests / gate** | Source guard: no `task:create` invocation in the meeting components. Native: the direct buttons are gone; the meeting page has no unguarded create. A test asserts the B3 path is the only meeting->task path. |
| **Independent verification** | Search the whole renderer for `task:create`/`task_create`; every remaining caller is reviewed and is not a meeting UI. Drive the built meeting page and confirm no direct create remains. |
| **Note** | P-3 removes the only current paths that use `actionBy`/`dateRequired`; P-10 must preserve them (B3-O10) or the owner must record the loss. |

---

### P-4 - Classify proposal apply as a write (V-11)

| Field | Detail |
|---|---|
| **Class** | **Optional / future gate.** Not a v1 blocker because no apply tool exists. **Required before any apply tool is exposed or executed.** |
| **Exact source** | `writePredicate.ts:46-76` (`PREFIXLESS_WRITES`), `:78-136` (`isWriteOperationName`); `sandboxEnforcement.test.ts`. |
| **Smallest safe correction** | Add `apply_` to the write prefixes in `isWriteOperationName`. Do **not** add an apply tool in v1. Keep `apply_workflow_proposals` in the explicit set. |
| **Dependencies** | None for the prefix; a future apply tool depends on this plus a new scope decision. |
| **Blocks** | A future `apply_*` tool only. |
| **Tests / gate** | `isWriteOperationName('apply_meeting_proposals') === true`; `isWriteOperationName('apply_proposal') === true`; existing read/write classifications unchanged; `sandboxEnforcement` enumerates the new names if a tool is added. |
| **Independent verification** | Read the predicate; confirm no `apply_*` tool is advertised; confirm the sandbox/review-turn/lifecycle/claim gates all read the prefix. |

---

### P-5 - Label the dialog's ephemeral Atlas decisions report-only (D-07)

| Field | Detail |
|---|---|
| **Class** | **Pre-B3 honesty (parallel).** Not a technical blocker for task-only B3; required before the app-wide "decisions are not saved" claim is made. |
| **Exact source** | `MeetingMinutesDialog.tsx:181` (`atlasAnalysis` state), `:417-435` (analysis), `:476-490` (`handleSave` persists `{...data, language}` and not the analysis); `meetingMinutesTypes.ts` has no decision field. |
| **Smallest safe correction** | The analysis panel's decisions say **"Report only - not saved as a decision"** and do not sit beside Save as if Save records them. Either label them explicitly or remove the decisions section; do not add a third persistence path. In B3 v1, the meeting review is where report-only findings appear. |
| **Dependencies** | P-0. |
| **Blocks** | The honesty claim; not the task pipeline. |
| **Tests / gate** | A UI/source test asserts the label is rendered and that saving the dialog writes no decision field/row. The old panel fails. |
| **Independent verification** | Save a meeting with analysis decisions, reopen it, and confirm no decision record exists and the UI said so before saving. |

---

### P-6 - Correct the B3 contract (pure module)

| Field | Detail |
|---|---|
| **Class** | **B3 design (pre-C design gate).** Approved under A/B; it is the design artifact C requires, not a runtime code gate. The module is production-unwired. |
| **Exact source** | `src/renderer/lib/projectIntelligence/b3Proposals.ts`; `src/renderer/tests/projectIntelligenceB3.test.ts:138-146` (cross-meeting equality assertion). |
| **Smallest safe correction** | Replace the item-id key with the ADR-02 identity (content anchor + token + value + occurrence); add `itemKey`/`itemRef`/`itemTextHash`/`quoteOffset`/`token`/`valueKey`; enforce `fieldEvidence` for **every** consequential field on every applicable kind; define one `normaliseItemText` and scalar offsets; refuse duplicate-text items for apply; mark legacy items report-only; keep `REPORT_ONLY_KINDS`. The module remains production-unwired until P-8/P-10. |
| **Dependencies** | P-0. |
| **Blocks** | **C (implementation start)** and extraction design. |
| **Tests / gate** | Two meetings with the same title -> different keys; two items in one meeting -> different anchors; two identical items without distinct tokens -> `needs_review`, no proposal; two identical items with distinct tokens -> two proposals; a tokenless item (unique text included) -> `needs_review`, no proposal row; reorder of a token-bearing item -> same content anchor (position is never identity); first save materialises ids -> one `id:` proposal for a previously tokenless item and zero prior rows; a `no:` row is completed to `id:` once; a different title on a `no:`-token row -> supersede, not promote; a `create_task` with an owner/date and no field evidence -> rejected; a quote > 500 scalar values -> rejected; an astral + Icelandic fixture -> same offset in TS/Rust; a curly-quote variant -> accepted; a hedged applicable kind -> rejected. The cross-meeting test is inverted and fails against the old key. |
| **Independent verification** | Run the tests against the old and new module; 12+ assertions fail on the old one. Read the key formulas and confirm the content/promotion anchor is not built from a position and that the promotion key includes the value and occurrence. Confirm the module has no production importer. |

---

### P-7 - Correct the generic proposal apply (affects existing producers)

| Field | Detail |
|---|---|
| **Class** | **Separate pre-existing reliability (not a B3 v1 gate).** It remains documented as a residual workstream; it may run independently or later, and it does not block B3 apply acceptance or C. It also fixes existing Mission/communication proposals. |
| **Exact source** | `actionProposals.ts:265-385` (`approveAndApplyProposal`); the catch at `381-384`; `proposals.rs:307-326` (`mark_applied`/`mark_failed`); `humanApproval.ts` is **not** changed. |
| **Smallest safe correction** | (a) On a thrown executor, `classifyAfterThrow` instead of a blind `markFailed`. (b) Add a bounded reconciliation for `approved` rows: a meeting row uses the task link; a non-meeting row is marked failed/unconfirmed (no producer-specific receipt in v1); never retry, never duplicate. An in-process in-flight set skips an active apply (F-5); the dispatch marker and the link are the durable facts. (c) Add an optional `CancellationToken` and pass it in the executor context. (d) Check every CAS result (`expire`, `claim`, `markApplied`, `markFailed`) and re-read on false. (e) Extend `mark_applied` and `mark_failed` with optional `resultType`/`resultId`/`resultSummary`. (f) Add a dispatch marker for the meeting path. (g) Add a post-claim revalidation hook (the meeting branch is P-12). Keep the existing Mission/communication behaviour otherwise. |
| **Dependencies** | None in B3. It is independent of the B3 sequence; P-6 is not a B3 dependency of this track. |
| **Blocks** | Existing Mission/communication reliability only. It does **not** block B3 v1, B3 apply acceptance or C. |
| **Tests / gate** | Fault injection: throw after claim -> applied if committed, failed/no-link otherwise, never a stuck `approved`; simulated process death after claim -> reconciliation applied/failed/unconfirmed, never duplicated, never auto-retried; a slow handler + a reconciliation pass -> the active apply is skipped, not failed; cancellation before dispatch -> truthful failure; a committed write settles; a refusal -> failed, no success; a `markApplied` failure is reported, not silent; existing Mission/communication tests pass unchanged. |
| **Independent verification** | Read the catch/claim ordering. Force each failure point and read the durable row. Run the Rust suite with `--test-threads=1`. Confirm no second execution on recovery. |

---

### P-8 - Meeting proposal + task-link storage

| Field | Detail |
|---|---|
| **Class** | **B3 implementation** (storage prerequisite for extraction/apply). |
| **Exact source** | `database.rs:2211-2236` (v35 table), `:2327-2329` (v36 columns), `:3008-3027` (`with_transaction`); `proposals.rs:133-214` (create), `:231-290` (list), `:295-367` (transitions); `entities.rs:728-866` (`task_create`), `:1073-1187` (`task_update`); `main.rs` `generate_handler![]`; `ipc.ts` `atlasProposal`/`task`; `bindings/`. |
| **Smallest safe correction** | Add the document 05 columns/indexes (including `tasks.created_by_proposal_id`). Add `atlas_meeting_proposal_upsert` with the ADR-02 validation, one `BEGIN IMMEDIATE` transaction, Rust-constructed keys and a disposition. Add the proposal-bound `task_create` branch (ADR-03 §5.2) with one transaction. Keep `atlas_proposal_create` for Mission/communication and make it refuse `meeting`. Register the commands, add typed IPC wrappers, regenerate bindings, extend `map_proposal`/the struct. |
| **Dependencies** | P-6; the next free schema version. P-7 is not a dependency. |
| **Blocks** | P-9, P-10, P-12. |
| **Tests / gate** | Real on-disk SQLite: create/list/get a meeting proposal; wrong project, missing meeting, wrong tool, wrong action type, locator that does not resolve, quote absent/duplicated/too long, relative date, caller-supplied metadata/hash/token/key -> refused; a caller hash that disagrees with the canonical item -> rejected; two threads upsert one anchor -> one actionable row; a pending row is superseded by a changed value; an `approved` row is never expired (`conflict`); an applied/denied/failed row is not resurrected; an expired row may be re-raised only with its id; a fabricated occurrence is refused; the partial unique index refuses a second actionable row; promotion collision with `UNIQUE(dedupe_key)` -> deterministic terminal/conflict; a task INSERT + proposal receipt commit together; a fault at the receipt leaves no task; the link UNIQUE index refuses a duplicate; Mission/communication tests unchanged; migration re-run twice; backup/restore preserves the columns/link/chain. |
| **Independent verification** | Inspect the SQL (not just tests). Run two concurrent upserts. Confirm the keys are built in Rust and the caller cannot supply them. Confirm the transaction uses the held `conn`, not `database::execute`. Run the migration drill against a **copy**. Confirm generated bindings are not hand-edited. |

---

### P-9 - Task idempotency, atomic receipt and recovery

| Field | Detail |
|---|---|
| **Class** | **B3 implementation.** |
| **Exact source** | `toolExecutor.ts:5107-5245` (`create_task`, `metadata.createdId` at 5239-5244, duplicate check at 5165-5222); `entities.rs:728-866` (`task_create`), `:1073-1187` (`task_update`), `:919` (`task_get`); `actionProposals.ts:419-443`; `database.rs:3008-3027` (`with_transaction`). |
| **Smallest safe correction** | The apply passes `proposalApplicationId` in **trusted execution context**; the `create_task` handler passes it to `task:create` as `proposalId`. It is never a model-supplied arg; a `proposalId`/`_proposalId` in args is ignored and stripped. The Rust command runs the atomic transaction (task INSERT + link + proposal receipt). The apply never uses `metadata` or title matching as proof. Read-back is display verification only. A title collision is `failed` with `result_type='existing'` and the existing id; no global duplicate-rule change. |
| **Dependencies** | P-8, P-17 (for provenance/fallback; the atomic link is the proof). |
| **Blocks** | P-11. |
| **Tests / gate** | Same proposal applied twice -> one task; a crash before dispatch -> failed/no-write + safe retry; a crash after commit -> applied, no duplicate; a throw after commit -> applied, not failed; a throw before commit -> failed/no-write; a link row -> applied from the link, no re-execution; a concurrent apply -> one winner, one actual status; an edited task keeps the link and the receipt; a title collision -> one existing row, `failed/existing`, no second row; a read-back mismatch -> applied + "differs"; a missing link on a non-atomic path -> unconfirmed, no retry; a model-supplied `proposalId`/`_proposalId` in args is ignored and selects no proposal branch. |
| **Independent verification** | Query the database for the link and receipt, not the toast. Confirm `boundArgs` equals the stored args. Confirm the claim is consumed once. Confirm `create_task`'s duplicate rule is unchanged. Force a fault at the receipt update and read the tables. |

---

### P-10 - Extraction pipeline (proposals only)

| Field | Detail |
|---|---|
| **Class** | **B3 implementation.** |
| **Exact source** | `meetingMinutesService.ts:522-593` (`formatMinutesForModel`); `meetingMinutesTypes.ts:331-379, 396-406` (coercion); `meetingMinutesEdit.ts:30-36, 249-259` (raw/normalise); `communications/dates.ts:143` (`resolveCommunicationDate`); `projectAuthority.ts`/`projectLifecycle.ts:223` (lifecycle). |
| **Smallest safe correction** | A manual, app-owned extraction service reads the raw blob, builds bounded candidates with app-computed `itemText`/hash/token/locator/quote, asks the model only for candidate numbers + quotes + fields + certainty, validates with P-6, resolves dates against the meeting date, and calls P-8. It writes no canonical row and no meeting change. A cloud run passes the existing `cloudConsent` request grant (meeting/project/content/payload digest); a denial/headless run fails closed. Local mode is the B3-O9 contract: clearly labelled, same validation, never canonical, never auto-applied. |
| **Dependencies** | P-6, P-8. |
| **Blocks** | P-11. |
| **Tests / gate** | Real SQLite: canonical counts unchanged (tasks/decisions/risks/RFIs/links/meeting). Two meetings/two items distinct. Same meeting twice -> zero new rows. Duplicate text without distinct tokens -> `needs_review`, no proposal. Duplicate text with distinct tokens -> two proposals. Tokenless item (unique text included) -> `needs_review`, no row. Legacy array -> report-only. Reorder of a token-bearing item -> same content anchor; position is never identity. First save -> one `id:` proposal for a previously tokenless item, zero prior rows; a `no:` row is completed to `id:` once. A title change on a `no:`-token row -> supersede, not promote. `actionBy`/`dateRequired` -> assignee/date evidence; conflict -> `needs_review`. Frozen/closed/unknown -> refuse. Provider failure -> error, no partial silent set. Cloud consent denial/mismatch/headless -> no provider request, "nothing was sent". Relative date resolves against the meeting date, not today; unresolved -> no date. Local -> `extraction_engine='local'`, badge, no cloud call, no canonical write. |
| **Independent verification** | Run extraction against a **copy** of a real database and diff every canonical table. Read the raw-blob code path (no `coerceItem`). Inspect the prompt: it must not contain a durable UUID it can return. Confirm no canonical write call exists in the extraction module. Confirm the cloud path goes through `cloudConsent` and the local path makes no cloud call. |

---

### P-11 - Review UI

| Field | Detail |
|---|---|
| **Class** | **B3 implementation.** |
| **Exact source** | `ProjectIntelligencePanel.tsx` and `AtlasActivitySection.tsx` (the two existing bespoke cards); `actionProposals.ts:419-443`; `bulkRegisterUpdate.ts` (honest partial-failure precedent, but bulk is **deferred** here). |
| **Smallest safe correction** | A meeting proposal surface listing one card per proposal: item locator, canonical quote, title, description, due date, assignee, certainty, per-field evidence, project, consequence, status, extraction engine, "meeting changed" notice. Per-item approve/decline only. No "approve selected". Decisions appear in a separate **"Report only - not saved as a decision"** section. No edit-before-approve. No high-impact card. |
| **Dependencies** | P-9, P-10. |
| **Blocks** | Acceptance. |
| **Tests / gate** | Each card shows the quote and frozen values. Approve one -> one task + one receipt. Decline -> no write. A stale item -> expiry message. A frozen project -> expiry message. Restart -> same states. A refusal -> no success line. A local proposal -> badge. No bulk control. The report-only label is asserted. |
| **Independent verification** | Drive the built WebView2 app, not a unit test. Read the created task back from the store. Restart the process and confirm the states. Confirm no direct `task:create` from the UI. Confirm no background caller. |

---

### P-12 - Meeting revalidation branch, `describeProposal`, correlation, pending reconciliation

| Field | Detail |
|---|---|
| **Class** | **B3 implementation.** |
| **Exact source** | `actionProposals.ts:190-249` (revalidate), `:313-318` (correlationId), `:419-424` (describeProposal); `assistantSituation.ts:291-294, 406-412`. |
| **Smallest safe correction** | Add a `sourceKind === 'meeting'` branch **before** the Mission lookup, implementing ADR-02 §§5-6. Add a meeting label branch. Use `correlationId = meeting:<meetingId>`. Add `reconcileMeetingProposals` on review load and after extraction. Leave `assistantSituation` communication-only in v1. |
| **Dependencies** | P-8. |
| **Blocks** | P-9/P-11 apply correctness. |
| **Tests / gate** | A meeting proposal is not treated as a Mission ("Mission no longer exists"). Each stale condition expires with its own reason. A still-valid item survives a meeting edit elsewhere. A meeting-date change expires a date-bearing proposal. A pending row is reconciled on edit/delete/re-add/reorder. `describeProposal` returns a meeting label. The correlation id names the meeting. Mission/communication tests unchanged. |
| **Independent verification** | Read the branch order; run a meeting proposal through the real `revalidateProposal`. Confirm no Mission lookup runs. Drive the review load and confirm no stranded pending card. |

---

### P-13 - Documentation guard and current-facts document

| Field | Detail |
|---|---|
| **Class** | **Separate workstream.** Not a B3 runtime dependency. Required before the final acceptance report, not before implementation. |
| **Exact source** | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`; `toolSchemas.ts`; `database.rs`; `ProjectDetail.tsx`; `README.md`; `release-archive/`. |
| **Smallest safe correction** | Implement the guard **first** against the current docs so it fails on today's stale schema/tool/tab claims; then create `docs/ARCHITECTURE.md` from source; then (separately) create `docs/PROJECT_DOCTRINE.md`, generate the adapters, and move release narratives. Do not edit root files in this task. |
| **Dependencies** | None. |
| **Blocks** | The final acceptance report; not implementation. |
| **Tests / gate** | The guard derives schema 42, 128/105/23 tools, 23 tabs, page count, release identity and links; it fails on `schema v39`, `127` tools, `104` local, `19 project tabs`, `no worker pool`, and the stale Telegram claim (the narrower chat-turn statement is true and not banned). Adapters <= 120 lines, generated block byte-identical. |
| **Independent verification** | Run the guard on the baseline (before the doc rewrite) and confirm it fails on stale facts; then after. Confirm it parses source, not a second hand-list. Confirm no root instruction file changed in this task. |

---

### P-14 - D-01 / D-01b conversation history

| Field | Detail |
|---|---|
| **Class** | **Separate.** Not a B3 prerequisite; no demonstrated B3 dependency. |
| **Exact source** | `knowledge.rs:1746-1770` (save omits `history_summary`), `:1774-1799` (load omits it, returns `Ok(null)`); `agentController.ts:6926-6928`; `tauriAdapter.ts:261`. |
| **Smallest safe correction** | Separate workstream: add `history_summary` to the INSERT/SELECT and bind it; treat a null/empty save as failed for the mirror fallback, or remove the dual authority. Do not bundle. |
| **Dependencies** | None. |
| **Blocks** | Nothing in B3. |
| **Tests / gate** | Rust round-trip with a real on-disk DB; a renderer test returning `null`; a native long-conversation restart. |
| **Independent verification** | Read the SQL; run the native restart. |

---

### P-15 - V-04 meeting dialog CAS

| Field | Detail |
|---|---|
| **Class** | **Separate.** A real data-loss risk; not a B3 apply dependency. |
| **Exact source** | `MeetingMinutesDialog.tsx:476-490` (no `baseUpdatedAt`); `registers.rs:2132-2161` (no CAS); the executor's `baseUpdatedAt` check at `toolExecutor.ts:9718-9729` is renderer-side. |
| **Smallest safe correction** | Pass the loaded `updatedAt` as `baseUpdatedAt` and show a conflict/reload message, or document last-write-wins explicitly. Add an extraction/editor warning. Do not bundle into B3. |
| **Dependencies** | None. |
| **Blocks** | Nothing in B3; revisit before the editor and extraction are used concurrently. The atomic task command re-reads the meeting under `BEGIN IMMEDIATE`, so the proposal's final write is protected. |
| **Tests / gate** | Two-window concurrent edit; one is refused with a conflict; the survivor is read back. |
| **Independent verification** | Two native windows; read the row. |

---

### P-16 - D-05 Playbook handler

| Field | Detail |
|---|---|
| **Class** | **Separate.** |
| **Exact source** | `playbooks/meetingMinutes.ts:84-115` (`store_meeting_data`); no handler in `toolExecutor`; automatic execution quarantined. |
| **Smallest safe correction** | Retire the built-in or implement the handler through the executor/approval. Do not build B3 on it. |
| **Dependencies** | None. |
| **Blocks** | Nothing in B3. |
| **Tests / gate** | Manual Run Now either works or the entry is gone; a source guard that every built-in tool name has a handler. |
| **Independent verification** | Run the Playbook page in the built app. |

---

### P-17 - Audit every task metadata writer (provenance; not the proof link)

| Field | Detail |
|---|---|
| **Class** | **B3 durability/provenance (small; can land earlier).** The atomic link is the proof; P-17 is required for provenance honesty and any non-atomic fallback. |
| **Exact source** | `EditTaskDialog.tsx:235` sends `metadata: { attachments }`; `CreateTaskDialog.tsx:233, 246` also sends `metadata`; Rust `task_update` replaces `metadata` when the key is present (`entities.rs:1151`). |
| **Smallest safe correction** | Every `task:update` caller either omits `metadata` (preserved) or merges `{ ...(task.metadata ?? {}), ...changes }`. `EditTaskDialog` must merge. Do not change the Rust `task_update` rule. |
| **Dependencies** | P-0. |
| **Blocks** | Metadata provenance and the non-atomic fallback; **not** the atomic `created_by_proposal_id` link. |
| **Tests / gate** | Seed a task with `metadata: { meetingProposalId: 'p1', custom: 'keep' }`; edit title/assignee/dates/attachments through the real dialog payload; read back: both keys survive and attachments update. A repo-wide source guard: no `task:update`/`task_update` caller sends a bare `metadata` object that replaces unrelated keys. |
| **Independent verification** | Drive the built app: edit a B3-created task, save, read the row; confirm the metadata and the link survive. Confirm the receipt recovery still finds the link. |

---

## 4. What must not be done while these are pending

- Do not implement extraction before P-6 (the contract would encode the wrong identity).
- Do not add a meeting surface before P-1 if it claims decisions are report-only.
- Do not add a meeting->task path before P-3 (a second path).
- Do not rely on the high-impact card for an approved proposal (it is exempt).
- Do not expose an `apply_*` tool without P-4 and a new scope decision.
- Do not change `create_task`'s global duplicate rule for B3.
- Do not bundle P-13/P-14/P-15/P-16 into the B3 change series.
- Do not treat P-6 as a runtime code gate; it is the pre-C design artifact C requires.
- Do not treat P-7 as a B3 v1 gate or a C gate; it remains a separate residual workstream.
- Do not make P-4 a v1 blocker; no apply tool exists.
- Do not call P-17 "the marker fix" and rely on it as proof; the link is the proof.

---

## 5. Residual risks after the prerequisites

| Risk | Residual | Mitigation / honesty |
|---|---|---|
| Extraction quality | The model may find nothing or phrase a title poorly. | The human approves; refusals are safe; live quality remains NOT VERIFIED until measured. |
| Two same-title tasks | The second is refused by the existing title rule. | Honest failure; deferred rule change. |
| Metadata edited by a caller | Provenance metadata can be lost. | The atomic link and receipt survive; the card still names the task. |
| Legacy meetings | Require a save + re-extract. | Stated in the UI; no automatic migration. |
| Concurrent meeting edit | A meeting update can land after extraction; the final transaction re-reads under `BEGIN IMMEDIATE`. | A source change before the transaction expires the proposal; a change after commit is a later edit, not a misattribution. P-15 is separate. |
| Local model quality | Wording may be poor. | App-validated quote/fields; local badge; human approval; if unacceptable, refuse local (B3-O9). |
| Docs drift | Root docs remain stale until P-13. | The guard is defined and must land before the acceptance report; do not validate B3 against the stale docs. |
| Installer/upgrade | Not verified. | No installer/upgrade claim is made by B3 v1. |

