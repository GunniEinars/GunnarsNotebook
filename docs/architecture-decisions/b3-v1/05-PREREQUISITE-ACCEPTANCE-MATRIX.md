# 05 - Prerequisite and Acceptance Matrix

> **STATUS: REQUIRED PREREQUISITES - PROPOSED, NONE IMPLEMENTED.**
> This document is an ordered correction plan with acceptance gates. It is not a work log and it
> does not authorise any correction.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.
>
> **PROPOSED B3 ARCHITECTURE:** task-only v1, `create_task` only, decisions report-only.

---

## 1. How to read a row

- **Pre-B3** means the correction must land and be independently verified **before** the B3
  capability it protects is activated. It is not a B3 feature and must not be bundled into the B3
  contract commit series without the owner's explicit approval.
- **B3** means it is part of the B3 implementation itself.
- **Separate** means it is a different workstream, not a B3 prerequisite. It is listed so it is not
  rediscovered as B3 work.
- "Independent verification" means a reviewer who did not write the change can prove it from the
  diff, a test that fails without the change, and (where stated) the built app. A test that asserts a
  hand-written literal is not evidence.

---

## 2. Ordered summary

| Order | ID | Requirement | Class | Blocks |
|---:|---|---|---|---|
| 0 | **P-0** | Owner approves the v1 scope and the three revised ADRs | Decision | everything |
| 1 | **P-1** | Contain V-10: remove the deferred unapproved decision/action writer | Pre-B3 | any meeting review surface |
| 2 | **P-2** | Fix `assignedTo` / `assignee` on the meeting->task path | Pre-B3 | meeting->task correctness |
| 3 | **P-3** | Retire the two direct `task:create` meeting paths | Pre-B3 | one meeting->task path |
| 4 | **P-4** | Classify proposal apply as a write (`apply_` prefix) | Pre-B3 | V-11 |
| 5 | **P-5** | Label the dialog's ephemeral Atlas decisions as report-only | Pre-B3 | D-07 honesty |
| 6 | **P-6** | Correct the B3 contract: identity, evidence, normalisation | Pre-B3 (pure) | extraction design |
| 7 | **P-7** | Correct the generic proposal apply: throw, recovery, read-back, cancellation, result params | Pre-B3 | B3 apply |
| 8 | **P-8** | Meeting proposal storage: additive columns, Rust validation, atomic upsert | B3 | extraction |
| 9 | **P-9** | Canonical task idempotency: marker, lookup, receipts | B3 | apply |
| 10 | **P-10** | Extraction pipeline: raw read, app identity, proposals only | B3 | review |
| 11 | **P-11** | Review UI: per-item, bulk loop, receipts, report-only label | B3 | acceptance |
| 12 | **P-12** | Meeting revalidation branch, `describeProposal`, correlation | B3 | apply |
| 13 | **P-13** | Docs guard + current-facts document | Separate (design stability) | acceptance report |
| 14 | **P-14** | D-01 / D-01b conversation history | Separate | nothing in B3 |
| 15 | **P-15** | V-04 meeting dialog CAS | Separate | nothing in B3 |
| 16 | **P-16** | D-05 Playbook handler | Separate | nothing in B3 |
| 17 | **P-17** | Preserve task metadata on edit (the marker) | B3 (small; can land earlier) | P-9 marker durability |

**Critical path:** P-0 -> P-1/P-2/P-3/P-4/P-5 -> P-6 -> P-7 -> P-8 -> P-10 -> P-12 -> P-17 -> P-9
-> P-11 -> acceptance. P-13 can run in parallel from day one; it is a B3 acceptance prerequisite,
not a runtime one.

---

## 3. Detailed prerequisites

### P-0 - Owner approval

| Field | Detail |
|---|---|
| **Exact source** | None. This package. |
| **Smallest safe correction** | Record the owner's decision against the checklist in document 08. No code. |
| **Required regression tests** | None. A decision is not a test. |
| **Independent verification** | The signed checklist names the scope, the three ADRs, the deferred list and the separate implementation-authorisation gate. |
| **Class** | Decision. No implementation may start without it. |

---

### P-1 - Contain V-10 (the unapproved deferred decision/action writer)

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/lib/toolExecutor.ts:5388` (`case 'create_note'`); the deferred block at `5472-5529`; `src/renderer/lib/aiIntegration.ts:76-119`; `src/renderer/lib/meetingNoteProcessor.ts:69+`. Existing vacuous test: `src/renderer/tests/phase2-e2e.test.ts:33-57`. |
| **Smallest safe correction** | Delete the `setTimeout(45_000 + random*15_000)` block and the `processMeetingNoteWithAI` call from the `create_note` case. Keep `create_note`'s canonical note write, toast and events unchanged. Leave all stored `app_state` tracker values untouched. Add a comment that `decisionActionTracker.meetingId` is a **note** id. Do not delete `create_note`. Do not build a replacement writer. |
| **Required regression tests** | (a) Source guard: the `create_note` case contains no `processMeetingNoteWithAI` call and no meeting-analysis timer. (b) Fake-timer test: creating a note containing every meeting keyword advances all timers and asserts **zero** `addDecision`/`addAction`/`incrementMeetingCount`/`updateLastProcessed`/`updateBriefWithMeeting` calls. (c) `create_note` still creates the canonical note, emits its event and returns an applied result. (d) Caller inventory: no production caller of `processMeetingNoteWithAI` (or the island is removed under a separate authorisation). (e) Replace the vacuous `phase2-e2e` assertion; it must not remain as evidence. |
| **Independent verification** | Read the diff: only the deferred block and its imports changed; `create_note`'s canonical path is byte-identical otherwise. Run (a)-(d) and check they fail against the old source. In the built app, create a note containing "fundur" and confirm no tracker row, no project-count change and no brief change after > 60 s. Confirm no stored data was deleted. |
| **Class** | **Pre-B3, blocking for any meeting review surface.** |

---

### P-2 - Fix `assignedTo` / `assignee`

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/components/meetings/MeetingMinutesDialog.tsx:437-445` (`createTaskFromAtlas` sends `assignedTo` at 444); Rust `task_create` reads `assignee` at `src-tauri/src/commands/entities.rs:777-780`. |
| **Smallest safe correction** | If the direct path is temporarily retained, send `assignee`. If P-3 retires the path (recommended), the broken call is removed and P-2 becomes a source guard that no `task:create` call sends `assignedTo`. Do not add a second mapping layer. |
| **Required regression tests** | A UI/native test creates a task from the meeting analysis with an owner and reads the row back: `assignee` equals the typed name. A source guard fails on `assignedTo` in any `task:create`/`task_create` call. The old code must fail the test. |
| **Independent verification** | Read the created row from `task_get`/the database, not the toast. Confirm the field name on both sides of the boundary (`assignedTo` vs `assignee`). |
| **Class** | **Pre-B3** (small; becomes a source guard if P-3 lands first). |

---

### P-3 - Retire the two direct `task:create` meeting paths

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/components/project/MeetingIntelligence.tsx:295-307` (`createTaskFromActionItem` calls `task:create`); `src/renderer/components/meetings/MeetingMinutesDialog.tsx:453-470` (`createItemTask` calls `task:create`) and `:437-445` (`createTaskFromAtlas`). |
| **Smallest safe correction** | Remove the direct task-creation buttons/handlers from both meeting surfaces. Point the user to the B3 review when it exists. Do not redirect them through `toolExecutor`: that would create a second meeting->task path beside B3, which is the problem this release exists to end. Do not add a fourth path. |
| **Required regression tests** | Source guard: no `task:create` invocation in the meeting components. Native: the direct buttons are gone; the meeting page has no unguarded create. A test that the B3 path is the only meeting->task path. |
| **Independent verification** | Search the whole renderer for `task:create` and `task_create`; every remaining caller is reviewed and is not a meeting UI. Drive the built meeting page and confirm no direct create remains. |
| **Class** | **Pre-B3.** |

---

### P-4 - Classify proposal apply as a write (V-11)

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/lib/writePredicate.ts:46-76` (`PREFIXLESS_WRITES`), `:78-136` (`isWriteOperationName`); `sandboxEnforcement.test.ts` classification. |
| **Smallest safe correction** | Add `apply_` to the write prefixes in `isWriteOperationName`. Do **not** add an apply tool in v1. This is future-proofing so any later `apply_meeting_proposals`/`apply_proposal` is a write to every gate on the day it exists. Keep `apply_workflow_proposals` in the explicit set (redundant but harmless). |
| **Required regression tests** | `isWriteOperationName('apply_meeting_proposals') === true`; `isWriteOperationName('apply_proposal') === true`; existing read/write classifications unchanged; `sandboxEnforcement` enumerates the new names if a tool is added. |
| **Independent verification** | Read the predicate; confirm no `apply_*` tool is advertised; confirm the sandbox/review-turn/lifecycle/claim gates all read the prefix. |
| **Class** | **Pre-B3** (small). |

---

### P-5 - Label the dialog's ephemeral Atlas decisions as report-only (D-07)

| Field | Detail |
|---|---|
| **Exact source** | `MeetingMinutesDialog.tsx:181` (`atlasAnalysis` state), `:417-435` (analysis), `:476-490` (`handleSave` persists `{...data, language}` and not the analysis); `meetingMinutesTypes.ts` has no decision field. |
| **Smallest safe correction** | The analysis panel's decisions must say **"Report only - not saved as a decision"** and must not sit beside Save as if Save records them. Either label them explicitly or remove the decisions section; do not add a third persistence path. In B3 v1, the meeting review is the place report-only findings appear. |
| **Required regression tests** | A UI test (or a component source test) asserts the label is rendered and that saving the dialog writes no decision field/row. The old panel fails the assertion. |
| **Independent verification** | Save a meeting with analysis decisions, reopen it, and confirm no decision record exists and the UI said so before saving. |
| **Class** | **Pre-B3** (small; honesty). |

---

### P-6 - Correct the B3 contract (pure module)

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/lib/projectIntelligence/b3Proposals.ts` (contract only; not imported by the executor); `src/renderer/tests/projectIntelligenceB3.test.ts:138-146` (the cross-meeting equality assertion). |
| **Smallest safe correction** | Replace the item-id key with the ADR-02 anchor (`meeting + itemTextHash + quoteOffset + tool + field + value + occurrence`); add `itemKey`/`itemRef`/`itemTextHash`/`quoteOffset`; enforce `fieldEvidence` for **every** consequential field on every applicable kind; define `normaliseItemText`/`normaliseEvidence`; refuse duplicate-text items for apply; mark legacy items report-only; keep `REPORT_ONLY_KINDS`. The module remains production-unwired until P-8/P-10. |
| **Required regression tests** | Two meetings with the same title -> **different** keys; two items in one meeting -> different anchors; two identical items without distinct tokens -> `needs_review`, no proposal; two identical items with distinct tokens -> two proposals; a reorder -> the same content anchor; a first save that materialises ids -> the same proposal (token/locator promoted, zero new rows); a `create_task` with an owner/date and no field evidence -> rejected; a quote > 500 chars -> rejected; a curly-quote variant -> accepted; a hedged applicable kind -> rejected. The cross-meeting test is inverted and fails against the old key. |
| **Independent verification** | Run the tests against the old and new module; 10+ assertions must fail on the old one. Read the dedupe formulas and confirm the locator is not in them. Confirm the module has no production importer. |
| **Class** | **Pre-B3 (pure, test-first).** |

---

### P-7 - Correct the generic proposal apply (affects existing producers)

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/lib/actionProposals.ts:265-385` (`approveAndApplyProposal`); the catch at `381-384`; `src-tauri/src/commands/proposals.rs:307-315` (`atlas_proposal_mark_applied`); `humanApproval.ts` is **not** changed. |
| **Smallest safe correction** | (a) On a thrown executor, call `markFailed` best effort. (b) Add a bounded `approved`-row reconciliation: a meeting row uses the task marker to infer applied/failed; a non-meeting row is marked **failed/unconfirmed** (no producer-specific receipt in v1); never retry, never duplicate. (c) Add an optional `CancellationToken` and pass it in the executor context. (d) Read the created row back by id before `markApplied`. (e) Extend `atlas_proposal_mark_applied` **and** `atlas_proposal_mark_failed` with optional `resultType`/`resultId`/`resultSummary` (a title collision or an unconfirmed write stores the known row reference). (f) Add a post-claim revalidation hook (the meeting branch itself is P-12). Keep the existing Mission/communication behaviour otherwise. |
| **Required regression tests** | Fault injection: throw after claim -> `failed`, not `approved`. Simulated process death after claim -> on the next review-load/list reconciliation, applied if the marker row exists and matches, failed/unconfirmed otherwise, never duplicated, never retried. Cancellation before dispatch -> truthful failure; a committed write settles. A refusal -> `failed`, no success. Existing Mission/communication apply tests pass unchanged. |
| **Independent verification** | Read the catch/claim ordering. Force each failure point and read the durable row. Run the Rust suite with `--test-threads=1`. Confirm no second execution on recovery. |
| **Class** | **Pre-B3** (it also fixes existing proposals; it must land before B3 apply is certified). The meeting-specific revalidation branch is P-12 (B3). |

---

### P-8 - Meeting proposal storage (schema + Rust validation + atomic upsert)

| Field | Detail |
|---|---|
| **Exact source** | `src-tauri/src/database.rs:2211-2236` (v35 table), `:2326-2340` (v36 columns); `src-tauri/src/commands/proposals.rs:133-214` (create), `:231-290` (list), `:295-367` (transitions); `src-tauri/src/main.rs` `generate_handler![]`; `src/renderer/lib/ipc.ts` `atlasProposal`; `src/renderer/lib/bindings/` (generated). |
| **Smallest safe correction** | Add the ADR-02 columns/indexes (additive). Add `atlas_meeting_proposal_upsert` with the validation in ADR-02 section 8, one `BEGIN IMMEDIATE` transaction, Rust-constructed keys, and a disposition. Keep `atlas_proposal_create` for Mission/communication and make it refuse `sourceKind='meeting'`. Register the command, add the typed IPC wrapper, regenerate bindings with `npm run gen:bindings`, and extend `map_proposal`/the struct. |
| **Required regression tests** | On a real on-disk SQLite: create/list/get a meeting proposal; wrong project, missing meeting, wrong tool, wrong action type, locator that does not resolve, quote absent/duplicated/too long, relative date, caller-supplied `metadata`, caller-supplied `itemTextHash`/token/key -> refused; a caller-supplied hash that disagrees with the canonical item is rejected (Rust recomputes); two threads upserting one anchor -> one actionable row; a pending row is superseded by a changed value; an `approved` row is never expired (`conflict`); an applied/denied/failed row is not resurrected by re-extraction; an expired row may be re-raised with a new occurrence; a retry occurrence is the only path beside a failed row; the partial unique index refuses a second actionable row; Mission/communication tests unchanged; migration re-run twice; backup/restore preserves the columns. |
| **Independent verification** | Inspect the SQL (not just the tests). Run two concurrent upserts. Confirm the key is built in Rust and the caller cannot supply it. Run the migration drill against a **copy** of a real database. Confirm generated bindings are not hand-edited. |
| **Class** | **B3 implementation** (storage prerequisite for extraction). |

---

### P-9 - Canonical task idempotency and receipts

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/lib/toolExecutor.ts:5107-5245` (`create_task`, `metadata.createdId` at 5239-5244, duplicate check at 5165-5222); `src-tauri/src/commands/entities.rs:855-863` (metadata persisted), `:1073-1151` (`task_update` preserves metadata when absent), `:919` (`task_get`); `src/renderer/lib/actionProposals.ts:419-443` (`proposalTaskTitle`/`Due`); `toolExecutor.ts:7134-7240` (`create_artifact_tasks` marker/id precedent). |
| **Smallest safe correction** | Rust injects `metadata.meetingProposalId` (+ `meetingId`, `source_item_key`, `source_quote_offset`) into the frozen `tool_args` at upsert. The apply looks up a task by that marker before executing; after `wasApplied`, it reads the row back by id and writes `result_*`. The proposal is `applied` only after the read-back matches. A title collision is `failed` with the existing id and "already represented"; no global duplicate-rule change. |
| **Required regression tests** | Same proposal applied twice -> one task; a recovery after a simulated crash finds the marker and does not create a second; an edited task keeps the marker (ordinary update, with P-17's metadata merge); a title collision -> one existing row, `failed` receipt, no second row, no link; read-back mismatch -> `failed`, no success; a missing marker on recovery -> failed with `result_type='unconfirmed'`, no retry. |
| **Independent verification** | Query the database for the marker, not the toast. Confirm `boundArgs` equals the stored args. Confirm the claim is consumed once. Confirm `create_task`'s duplicate rule is unchanged. |
| **Class** | **B3 implementation.** |

---

### P-10 - Extraction pipeline (proposals only)

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/lib/meetingMinutesService.ts:522-593` (`formatMinutesForModel`, no item ids); `meetingMinutesTypes.ts:331-352, 396-405` (coercion); `meetingMinutesEdit.ts:249` (`rawMinutesData`); `communications/dates.ts:143` (`resolveCommunicationDate`); `projectAuthority.ts:78` / `projectLifecycle.ts:223` (lifecycle). |
| **Smallest safe correction** | A manual, app-owned extraction service reads the raw blob, builds bounded candidate items with app-computed locators/anchors, asks the model only for candidate numbers + quotes + task fields, validates with P-6, resolves dates against the meeting date, and calls P-8. It writes no canonical row and no meeting change. Local mode is report-only or refused, never a silent cloud call. |
| **Required regression tests** | Real SQLite: canonical counts unchanged (tasks/decisions/risks/RFIs/links/meeting). Two meetings/two items distinct. Same meeting twice -> zero new rows. Duplicate-text item without distinct tokens -> `needs_review`, no proposal. Duplicate text with distinct tokens -> two proposals. Legacy array -> report-only. Reorder -> same content anchor. First save -> same content anchor + token/locator promotion, zero new rows. Frozen/closed/unknown -> refuse. Provider failure -> error, no partial silent set. Relative date resolves against the meeting date, not today; unresolved -> no date. |
| **Independent verification** | Run extraction against a **copy** of a real database and diff every canonical table. Read the raw-blob code path (no `coerceItem`). Inspect the model prompt: it must not contain a durable UUID it can return. Confirm no canonical write call exists in the extraction module. |
| **Class** | **B3 implementation.** |

---

### P-11 - Review UI

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/components/communications/ProjectIntelligencePanel.tsx` (the per-item card precedent); `actionProposals.ts:419-443`; `BulkActionBar`/`bulkRegisterUpdate.ts` (honest partial-failure reporting precedent). |
| **Smallest safe correction** | A meeting proposal surface listing one card per proposal: item locator, quote, title, description, due date, assignee, certainty, project, consequence, status. Per-item approve/decline. "Approve selected (N)" calls the same per-item path N times and shows N receipts. Decisions appear as a separate **"Report only - not saved as a decision"** section. No edit-before-approve. No high-impact card. |
| **Required regression tests** | Each card shows the quote and the frozen values. Approve one -> one task + one receipt. Decline -> no write. Bulk of three with one stale -> two applied, one expired, honest summary, failed row retained. Restart -> same states. Frozen -> expiry message. No success line for a refusal. The report-only label is asserted. |
| **Independent verification** | Drive the built WebView2 app, not a unit test. Read the created task back from the store. Restart the process and confirm the states. Confirm no direct `task:create` from the UI. |
| **Class** | **B3 implementation.** |

---

### P-12 - Meeting revalidation branch, `describeProposal`, correlation

| Field | Detail |
|---|---|
| **Exact source** | `actionProposals.ts:190-249` (revalidate), `:313-318` (correlationId), `:419-424` (describeProposal); `assistantSituation.ts:291-294, 406-412` (communication-only counts). |
| **Smallest safe correction** | Add a `sourceKind === 'meeting'` branch **before** the Mission lookup, implementing ADR-02 section 5. Add a meeting label branch to `describeProposal`. Use `correlationId = meeting:<meetingId>`. Leave `assistantSituation` communication-only in v1. |
| **Required regression tests** | A meeting proposal is not treated as a Mission ("Mission no longer exists"). Each stale condition expires with its own reason. A still-valid item survives a meeting edit elsewhere. `describeProposal` returns a meeting label, not a raw action type. The correlation id names the meeting. Mission/communication revalidation tests unchanged. |
| **Independent verification** | Read the branch order; run a meeting proposal through the real `revalidateProposal`. Confirm no Mission lookup runs. |
| **Class** | **B3 implementation.** |

---

### P-13 - Documentation guard and current-facts document

| Field | Detail |
|---|---|
| **Exact source** | `AGENTS.md` (5,974 lines), `CLAUDE.md` (6,037), `GEMINI.md` (5,514); pairwise diffs 1,501 / 650 / 923; `src/renderer/lib/toolSchemas.ts` (`getChatTools()` / `getLocalChatTools()`); `src-tauri/src/database.rs` (schema); `src/renderer/pages/ProjectDetail.tsx` (23 tabs); `README.md`; `release-archive/`. |
| **Smallest safe correction** | Implement the guard **first** (`docsConsistency.test.ts` or `scripts/verify-docs.mjs`) against the **current** docs, so it fails on today's stale schema/tool/tab claims; then create `docs/ARCHITECTURE.md` from source; then (separately) create `docs/PROJECT_DOCTRINE.md`, generate the adapters, and move release narratives. Do not edit the root files in this task. |
| **Required regression tests** | The guard derives: schema 42; 128/105/23 tools; 23 tabs; page count; release identity; links. It fails when a derived count changes without the doc; it fails on `schema v39`, `127` tools, `104` local, `19 project tabs`, `no worker pool`, and `Telegram has no execution-claim check` in current docs (the narrower chat-turn statement is true and is not banned). Adapters are <= 120 lines, contain only allowed headings, and carry the generated mandatory block byte-identical to the doctrine. |
| **Independent verification** | Run the guard on the baseline (before the doc rewrite) and confirm it fails on the stale facts; then after. Confirm it parses source, not a second hand-list. Confirm no root instruction file changed in this task. |
| **Class** | **Separate workstream, required for B3 design stability and the acceptance report.** Not a runtime dependency. |

---

### P-14 - D-01 / D-01b conversation history

| Field | Detail |
|---|---|
| **Exact source** | `src-tauri/src/commands/knowledge.rs:1746-1770` (save omits `history_summary`), `:1774-1799` (load omits it and returns `Ok(null)`); `agentController.ts:6926-6928` (`ai:getConversation` twice); `tauriAdapter.ts:261`. |
| **Smallest safe correction** | Separate workstream: add `history_summary` to the INSERT/SELECT and bind it; treat a null/empty save as failed for the mirror fallback, or remove the dual authority. Do not bundle. |
| **Required regression tests** | Rust round-trip with a real on-disk DB; a renderer test returning `null`; a native long-conversation restart. |
| **Independent verification** | Read the SQL; run the native restart. |
| **Class** | **Separate. Not a B3 prerequisite.** B3 v1 reads durable proposals and the meeting page; it does not depend on chat history. No direct dependency is demonstrated. |

---

### P-15 - V-04 meeting dialog CAS

| Field | Detail |
|---|---|
| **Exact source** | `MeetingMinutesDialog.tsx:476-490` (no `baseUpdatedAt`); `registers.rs:2132-2161` (no CAS); the executor's `baseUpdatedAt` check at `toolExecutor.ts:9718-9729` is renderer-side. |
| **Smallest safe correction** | Pass the loaded `updatedAt` as `baseUpdatedAt` and show a conflict/reload message; or document last-write-wins explicitly. Do not bundle into B3. |
| **Required regression tests** | Two-window concurrent edit; one is refused with a conflict; the survivor is read back. |
| **Independent verification** | Two native windows; read the row. |
| **Class** | **Separate.** It is a data-loss risk, but B3's apply-time revalidation protects the proposal. Revisit before the meeting editor and extraction are used concurrently. |

---

### P-16 - D-05 Playbook handler

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/lib/playbooks/meetingMinutes.ts:84-115` (`store_meeting_data`); no handler in `toolExecutor`; automatic execution quarantined. |
| **Smallest safe correction** | Retire the built-in or implement the handler through the executor/approval. Do not build B3 on it. |
| **Required regression tests** | Manual Run Now either works or the entry is gone; a source guard that every built-in tool name has a handler. |
| **Independent verification** | Run the Playbook page in the built app. |
| **Class** | **Separate.** |

---

### P-17 - Preserve task metadata on edit (the source marker)

| Field | Detail |
|---|---|
| **Exact source** | `src/renderer/components/task/EditTaskDialog.tsx:235` sends `metadata: { attachments: finalAttachments }`; Rust `task_update` replaces `metadata` when the key is present (`entities.rs:1151`). |
| **Smallest safe correction** | Send `metadata: { ...(task.metadata ?? {}), attachments: finalAttachments }`. The task's other metadata keys (including `meetingProposalId`, `meetingId`, `source_item_key`, `source_quote_offset`) survive an ordinary edit; the attachments still update. Do not change the Rust `task_update` rule. |
| **Required regression tests** | Seed a task with `metadata: { meetingProposalId: 'p1', custom: 'keep' }`; edit title/assignee/dates/attachments through the real dialog payload; read the row back: both keys survive and attachments are updated. A source guard: no task-update caller sends a bare `metadata: { attachments: ... }`. |
| **Independent verification** | Drive the built app: open a B3-created task, edit it, save, and read the row (`task_get`). Confirm the marker is intact; confirm the receipt recovery still finds it. |
| **Class** | **B3 implementation** (small; can land as a pre-B3 metadata-preservation fix). |

**Dependency:** P-9's marker durability assumes P-17. Without it, an ordinary task edit wipes the
source marker; the claim still prevents a duplicate execution, but recovery cannot confirm the row.

---

## 4. Acceptance matrix by ADR

| ADR | Gate | Proof | Evidence class |
|---|---|---|---|
| **ADR-01** | No decision table, no decision writer, no import, V-10 contained, report-only label | Schema inspection; source guard; fake-timer note test; built-app label check; tracker data untouched | PROVEN by source + tests; native NOT VERIFIED until run |
| **ADR-02** | Anchor identity, duplicate-text refusal, reorder, materialised ids, atomic upsert, partial index | Pure contract tests; Rust on-disk DB; two-thread upsert; real-copy migration drill; extraction no-write diff | PROVEN by tests; live provider NOT VERIFIED |
| **ADR-03** | Per-item, allowlist, no high-impact claim, states, throw recovery, marker idempotency, receipts, retry, cancellation | Fault-injection tests; real executor; built-app journey; restart; frozen refusal; read-back | PROVEN by tests; native NOT VERIFIED until run |
| **Scope** | No autonomous apply, no Risk/RFI/decision apply, no new executor/approval | Tool catalogue/whitelist assertions; proposal `source_kind` inspection; no code path | PROVEN by source |

---

## 5. What must not be done while these are pending

- Do not implement extraction before P-6 (the contract would encode the wrong identity).
- Do not add a meeting surface before P-1 (the deferred writer remains live).
- Do not add a meeting->task path before P-3 (a second path).
- Do not rely on the high-impact card for an approved proposal (it is exempt).
- Do not expose `apply_meeting_proposals` as a model tool without P-4 and a new scope decision.
- Do not change `create_task`'s global duplicate rule for B3.
- Do not bundle P-13/P-14/P-15/P-16 into the B3 change series.

---

## 6. Residual risks after the prerequisites

| Risk | Residual | Mitigation / honesty |
|---|---|---|
| Extraction quality | The model may find nothing, or phrase a title poorly. | The human approves; refusals are safe; live quality remains NOT VERIFIED until measured. |
| Two same-title tasks | The second is refused by the existing title rule. | Honest failure; deferred rule change. |
| Marker wiped by a caller sending `metadata: {}` | Recovery cannot confirm. | Claim prevents a second execution; recovery fails closed. |
| Legacy meetings | Require a save + re-extract. | Stated in the UI; no automatic migration. |
| Docs drift | Root docs remain stale until P-13. | The guard is defined and must land before the acceptance report. |
| Installer/upgrade | Not verified. | No installer/upgrade claim is made by B3 v1. |
