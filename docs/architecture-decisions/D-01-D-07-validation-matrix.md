# D-01 … D-07 — Validation Matrix and Dispositions

> **STATUS: PROPOSED — NOT APPROVED.**
> This is a validation record and a scheduling recommendation, not an implementation plan.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`
> Discovery input: [`../architecture-discovery/10-risks-and-technical-debt.md`](../architecture-discovery/10-risks-and-technical-debt.md)

---

## 1. Method

Each discovery finding was checked against the function the discovery cites:

- open the source at the baseline;
- read the actual command/handler, not only the caller;
- verify the field/name/shape on both sides of the boundary;
- verify whether the claimed consumer exists;
- record whether a runtime reproduction would add evidence or only confirm what the source already
  proves;
- classify the disposition against the five permitted categories:
  **Must fix before B3**, **Must address within B3**, **Separate reliability correction**,
  **Deferred with explicit risk**, **Requires further runtime evidence**.

The pass also added eleven findings the discovery did not record (V-01 … V-11). They are included
because several change the B3 contract before implementation starts.

---

## 2. Summary matrix

| ID | Finding | Source (baseline) | Current behaviour | Expected contract | Demonstrated inconsistency | Impact | Runtime repro? | Disposition | B3 prerequisite? |
|---|---|---|---|---|---|---|---|---|---|---|
| **D-01** | Lost `historySummary` round-trip | `knowledge.rs:1746-1800`; `agentController.ts:6930-6937, 7354-7365`; `database.rs:854` | Renderer sets `context.historySummary`; `conversation_save` INSERT and `conversation_load` SELECT omit `history_summary` | The field supplied to save is returned by load after a restart | Column exists; both SQL statements omit it; the renderer's local slice does not persist it | Long conversation loses compressed summary after reload; assistant context degrades silently | Not necessary to establish; a native restart test is the user-visible proof | **Separate reliability correction** (recommended before B3, not a hard dependency) | No; B3 uses durable proposals, not chat history |
| **D-01b** | Failed-save localStorage fallback never fires on `null` | `agentController.ts:6915-6965`; `knowledge.rs:1795-1798` | Fallback to `readDurable` is in the `catch` only; a command returning `Ok(null)` for "no row" takes the non-error path | A failed/empty save falls back to the local mirror and reloads it | `conversation_save` returns `Ok` with a row count of 0/1, not an error; the fallback is unreachable for the "no row" case | The very case the fallback exists for can return an empty conversation | Not necessary; a unit test can return `null`; a native forced-failure restart is stronger | **Separate reliability correction** (same change set as D-01) | No |
| **D-02** | Two correspondence stores | `observationLayer.ts:393`; `toolExecutor.ts:10152-10157, 11111`; `communications/*` | `email_intel` feeds the `list_emails` register and `observationLayer.emailSummary`; `communications` feeds `list_communications`, search and Ambient Atlas | One stated ownership/projection, or one store | The same fact can exist in both; no reconciliation; readers differ | A decision or action traced to "email" may cite one store and be invisible to the other; duplicate/ambiguous evidence | A live mailbox walk would show it; source is conclusive | **Deferred with explicit risk** (product decision) | No; B3 does not read correspondence |
| **D-03** | Two activity logs | `reportingLayer.ts:196`; `AtlasActivity.tsx:15,32`; `toolExecutor.ts:11077` | `agent_action_log` records executed actions; `atlas_activity` records semantic events; `/activity` reads the former; `list_atlas_activity` reads the latter | Documented distinct purposes and one reader contract | The names are ambiguous; neither is the whole history | "What did Atlas do?" depends on which surface is asked; no single audit trail | Not needed for B3 | **Deferred with explicit risk** (document the distinction) | No; B3 should write proposal events to `atlas_activity` |
| **D-04** | `assignedTo` vs `assignee` | `MeetingMinutesDialog.tsx:439-445`; `entities.rs:777-780` | The dialog sends `assignedTo`; `task_create` reads `assignee` | The owner typed/selected in the meeting UI is stored on the task | Field name mismatch on a live write path | Every task created from the dialog loses its owner; silent | Not necessary; a native meeting→task test confirms | **Must fix before B3** (small) | Yes; directly on the B3 surface |
| **D-05** | Missing Playbook handler | `playbooks/meetingMinutes.ts:84-115`; `PlaybookEngine.ts:73` | The built-in calls `store_meeting_data`; no handler implements it; it uses only the first action; automatic execution is quarantined | A run either works or is not offered | A manual "Run Now" fails with an unknown tool; the built-in is still listed | A user sees a meeting-minutes Playbook that cannot run; B3 should not reuse it | Optional; source proves the handler is absent | **Separate reliability correction** (retire or repair; not B3) | No (do not build on it) |
| **D-06** | Direct `task:create` bypasses authority/dedupe | `MeetingIntelligence.tsx:295-307`; `MeetingMinutesDialog.tsx:453-470` | Two UI paths call `task:create` directly | Every canonical write goes through the one executor with project authority, dedupe, provenance, `wasApplied` | The executor's `create_task` has duplicate detection (`toolExecutor.ts:5165-5222`), project resolution and provenance; these paths bypass all of it | Duplicate tasks, wrong project, model-invented fields, no audit, no data-changed event consistency | Native UI test is the strongest proof; source is conclusive | **Must address within B3** (redirect or retire both) | Yes; B3 must not become a fourth path |
| **D-07** | Ephemeral meeting-analysis decisions | `MeetingMinutesDialog.tsx:462-492`; `atlasAnalysis` state; `meetingMinutesTypes.ts` has no decision field | The Atlas analysis shows decisions; `handleSave` writes `{...data, language}` and drops the analysis | A decision shown to the user is either persisted or labelled ephemeral | The decisions are not in `finalData`; closing the dialog loses them | A PM believes a decision is recorded; it is not; the minutes may show only the prose item | A native save/reopen test would show it; source is conclusive | **Must address within B3** (persist via ADR-01 or remove the promise) | Yes; this is the decisions half |
| **G-04 / V-03** | Legacy meeting item ids are not durable; read tool omits ids | `meetingMinutesTypes.ts:331-405`; `meetingMinutesService.ts:522-593`; `MeetingMinutesDialog.tsx:333-335` | `coerceItem` assigns `i-<random>`; legacy arrays get `i-d0`/`i-a0`; the model-facing read has no item ids; "load previous" regenerates ids | A proposal has a stable item locator across reads/edits | Random ids change on every read; the model cannot cite one | Proposal source cannot be revalidated; a second extraction points at a different item | A real legacy row + two reads would show different ids; source is conclusive | **Must address within B3** (ADR-02) | Yes; identity prerequisite |
| **V-01** | B3 dedupe key not meeting/item-scoped | `b3Proposals.ts:145-171`; `projectIntelligenceB3.test.ts:138-146` | Create keys are `meeting|kind|title`; the test asserts two meetings collide | Identity includes meeting + item | The test encodes the wrong invariant | One proposal suppresses another meeting's action; wrong review set | No; the test itself proves it | **Must address within B3** (contract correction) | Yes; before extraction |
| **V-02** | `fieldEvidence` only enforced for `update_task` | `b3Proposals.ts:222-237` | A `create_task` with a due date/owner passes without evidence | Every consequential field carries its own quote | The contract's own rule is not applied to creates | A model-invented date/owner is promoted to a proposal with no evidence | No; source + a unit test | **Must address within B3** (contract correction) | Yes; before extraction |
| **V-04** | Meeting dialog saves whole blob with no CAS | `MeetingMinutesDialog.tsx:476-492`; `toolExecutor.ts:9718-9809` | The dialog calls `meetingMinutes:update` with `{ data }`; no `baseUpdatedAt` | A concurrent edit is detected or last-write-wins is explicit | `update_meeting_minutes` has `baseUpdatedAt` + re-read; the dialog does not | Atlas's patch or the user's edit can overwrite each other silently | Yes, a two-window/concurrent test; source is strong | **Requires further runtime evidence** / separate reliability correction | No; apply-time revalidation covers the B3 proposal, but the dialog is a data-loss risk |
| **V-05** | Stuck `approved` proposal after a crash | `actionProposals.ts:279-353`; `proposals.rs:296-304` | `claim()` sets approved; a crash before `markApplied` leaves it approved; nothing reconciles | A claimed-but-unconfirmed proposal is recovered truthfully | No boot/list recovery; `claim` only accepts pending | An approved proposal is stuck forever; the user cannot retry or see the outcome | A fault-injection test is the proof | **Must address within B3** (ADR-03 §4.7) | Yes; apply contract |
| **V-06** | Proposal table cannot represent a meeting source | `proposals.rs:137-151`; `database.rs:2211-2236, 2326-2330` | `source_kind` validates only mission/communication; no meeting/item columns | A meeting proposal is representable and validated | The B3 contract has a meeting source; the store does not | B3 cannot persist a durable meeting identity without a workaround | No; source | **Must address within B3** (ADR-02) | Yes; core |
| **V-07** | `INSERT OR IGNORE` can return a terminal row | `proposals.rs:198-214`; `communications/proposals.ts:189-200` | A duplicate key returns the existing row, whatever its status | A terminal decision is not silently re-proposed | The create command does not compare status; the communications producer handles it with occurrence keys | A denied/applied action can look pending or be skipped as a duplicate | No; a unit test with a denied row | **Must address within B3** (ADR-02 §4.3) | Yes; dedupe semantics |
| **V-08** | `evidence_text` truncates at 500 chars | `proposals.rs:182-186` | The display/evidence field is capped; no separate exact quote | The quote used for revalidation is exact and bounded | A longer quote cannot be the source of truth | Evidence shown is truncated; revalidation needs a separate quote/hash | No; source | **Must address within B3** (ADR-02 §4.7) | Yes; evidence contract |
| **V-09** | Existing decision tracker was missed by discovery | `decisionActionTracker.ts:15-39, 74-99, 444-470`; `durableState.ts:31-32` | A durable project-keyed decision/action tracker exists in app_state | ADR-01 must evaluate it | Discovery's "no existing entity" is incomplete | Could have led to an unnecessary new table **or** a wrong reuse | No; source | **Must address within ADR-01** | Yes; decision model |
| **V-10** | Deferred note processing writes decisions without approval | `toolExecutor.ts:5472-5528`; `aiIntegration.ts:76-117` | `create_note` → 45–60 s timer → `processMeetingNoteWithAI` → `addDecision`/`addAction`/project counts, no approval/evidence/lifecycle/cancel/read-back | A decision record requires a human decision point and evidence | An autonomous writer exists on the decision surface | Unapproved, model-authored decisions can appear as project records; a frozen project can be written; a note containing "meeting" triggers it | A timed native test could show it; source is conclusive | **Must fix before B3** if decisions are surfaced; otherwise a separate correction | Yes; authority |
| **V-11** | A new `apply_meeting_proposals` would be classified as a read | `writePredicate.ts:46-76, 78-136`; `toolScope.ts:109-139` | Only `apply_workflow_proposals` is named; `apply_` is not a prefix | Every apply tool is a write for every gate | A new `apply_*` name would bypass sandbox, review-turn veto, lifecycle and claim check | A model-originated apply could run where a write is forbidden | No; source + `sandboxEnforcement` guard | **Must address within B3** | Yes; safety |

---

## 3. Detailed findings

### D-01 — Lost `historySummary` SQLite round-trip

**Actual source.** `agentController.saveContext` sends `{ id, messages, title, historySummary }`
(`agentController.ts:6930-6937`). Rust `conversation_save` writes `id, title, messages,
created_at, updated_at` only (`knowledge.rs:1746-1786`). `conversation_load` selects `id, title,
messages, created_at, updated_at` and parses `history_summary` only if it happens to be present —
but the `SELECT` does not include it (`knowledge.rs:1789-1800`). The v? migration added
`ALTER TABLE ai_conversations ADD COLUMN history_summary TEXT` (`database.rs:854`).

**Current behaviour.** The summary exists in the in-memory context for the session; it is lost on
reload. The renderer's local storage path also stores only `messages` explicitly and may include the
summary by object spread; it is not the canonical path.

**Expected contract.** A value supplied to `conversation_save` is returned by `conversation_load`.
The field is optional; an absent value is `null`/empty, not a parse error.

**Demonstrated inconsistency.** Column exists; both SQL statements omit it. **PROVEN.**

**Impact.** Long conversations lose compressed history after a restart; the assistant silently
behaves as if the earlier summary never existed. It is not a corruption, but it is a truth gap and
the discovery's `b2ProjectHistory.test.ts` passes because its mock preserves the field.

**Runtime reproduction.** Not necessary to establish the defect. A native restart test is the
user-visible proof and should be part of the fix's acceptance.

**Disposition.** **Separate reliability correction.** Fix at the Rust boundary (add the column to
the INSERT and SELECT, bind the optional value), then make the test drive the real command shape.
Do not bundle into B3.

**B3 prerequisite.** No for extraction/apply; yes if the B3 review flow is chat-driven across
turns and relies on the summary. Recommended before B3, not a hard dependency.

### D-01b — Failed-save localStorage fallback

**Actual source.** `agentController.ts:6915-6965`.

**Current behaviour.** `saveContext` awaits `conversation:save`; on a thrown error it falls back to
`readDurable(CONVERSATION_KEY)`. `conversation_save` returns `Ok(1)` even when it inserts nothing
(or `Ok(0)` for an "already exists" path); it does not throw for a missing row. `loadContext` first
calls `conversation:load`; if the returned object has no messages, it tries `conversation:get`; if
that is also null, it returns null. The `catch` fallback is only for a thrown IPC error.

**Expected contract.** When the database save cannot be confirmed, the local mirror is the
fallback; when the database read returns nothing and the mirror has a conversation, the mirror is
used.

**Demonstrated inconsistency.** A `null`/empty result is a normal return, not an exception; the
fallback is unreachable for that case. **PROVEN.**

**Impact.** The exact scenario the fallback exists for — a save that did not land — can present an
empty conversation with no notice.

**Runtime reproduction.** A unit test can return `null`; a native forced-failure restart is the
strongest proof. Not required to establish.

**Disposition.** **Separate reliability correction**, same change set as D-01. Prefer one durable
conversation path over two authorities.

**B3 prerequisite.** No.

### D-02 — Two correspondence stores

**Actual source.** `observationLayer.emailSummary` reads `emailIntel:list`
(`observationLayer.ts:393`). `list_emails` reads `emailIntel:list` (`toolExecutor.ts:10152-10157`).
`list_communications` reads `communication_list`/`communication_search` (`toolExecutor.ts:11111`).
The Ambient Atlas pipeline writes `communications` (`communications/sync.ts`).

**Current behaviour.** The two stores are populated by different paths and read by different
surfaces. No reconciliation or projection exists.

**Expected contract.** One stated owner for "an email as project evidence" and one for "the
user-facing email register", with a defined projection; or one store with a view.

**Demonstrated inconsistency.** The same fact can be in neither, one, or both; the reader
determines which truth is shown. **PROVEN (source divergence); the live mailbox would show the
extent, but it is not needed for the conclusion.**

**Impact.** A B3 decision citing "the email" could cite a row invisible to the register, or a
register row with no analysed evidence. Not a B3 blocker because B3 is meeting-first.

**Runtime reproduction.** Not necessary for the architecture conclusion; a live mailbox walk would
quantify the overlap.

**Disposition.** **Deferred with explicit risk.** Make the ownership explicit in
`docs/ARCHITECTURE.md`; do not add a third store in B3.

**B3 prerequisite.** No.

### D-03 — Two activity logs

**Actual source.** `reportingLayer.ts:196` writes `agent_log_add`; `AtlasActivity.tsx:15,32` reads
`agent_log_list`; `toolExecutor.ts:11077` reads `atlas_activity` via `list_atlas_activity`.

**Current behaviour.** `agent_action_log` is the executed-action log; `atlas_activity` is the
semantic event/attention log. They record different things and have different readers.

**Expected contract.** The distinction is documented; a surface that claims "what Atlas did" names
which log it reads.

**Demonstrated inconsistency.** The names are ambiguous; there is no single audit trail. **PROVEN.**

**Impact.** Low for B3 if proposal lifecycle events go to `atlas_activity` and the apply receipt is
in the proposal/`agent_action_log` path. The risk is a future "activity" claim that reads the wrong
log.

**Runtime reproduction.** Not needed.

**Disposition.** **Deferred with explicit risk** (document; do not merge two different histories).

**B3 prerequisite.** No; but B3 must state where its events go.

### D-04 — `assignedTo` vs `assignee`

**Actual source.** `MeetingMinutesDialog.createTaskFromAtlas` sends:

```ts
await tauriAdapter.invoke('task:create', {
  projectId, title, description, status, priority, dueDate,
  assignedTo: item.assignee || '',   // ← Rust reads `assignee`
});
```

(`MeetingMinutesDialog.tsx:439-445`)

Rust `task_create` reads `data.get("assignee")` (`entities.rs:777-780`).

**Current behaviour.** The owner is dropped; the task is created with an empty assignee.

**Expected contract.** The selected owner is persisted and read back; the confirmation shows the
owner from the row, not the request.

**Demonstrated inconsistency.** A live write path sends a field the command does not read.
**PROVEN.**

**Impact.** Every task created from this dialog loses its owner. The user sees an unowned task;
the PM workflow ("who owes what") is broken. Silent.

**Runtime reproduction.** Not necessary; a native meeting→task test is the acceptance.

**Disposition.** **Must fix before B3.** Preferred fix: redirect the dialog's action creation to the
executor's `create_task` (which uses `assignee`, dedupe and provenance). A one-line rename is the
minimum if the direct path is kept for a short time, but it leaves D-06.

**B3 prerequisite.** Yes.

### D-05 — Missing Playbook handler

**Actual source.** `playbooks/meetingMinutes.ts:84-115` builds a step with
`tool: 'store_meeting_data'`; no handler exists (`grep` across `src`/`src-tauri` finds only the
definition). It uses `analysis.actionItems[0]` only. `PlaybookEngine.ts:73` sets
`AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true`; the manual Run Now path is still offered.

**Current behaviour.** Manual execution fails at the unknown tool; automatic execution is
quarantined.

**Expected contract.** A built-in either works or is not offered; a partial run must not silently
drop all but the first action.

**Demonstrated inconsistency.** A declared capability has no implementation; the page lists it.
**PROVEN.**

**Impact.** Contained (quarantine) but user-facing: a Playbook that cannot run. B3 must not reuse it.

**Runtime reproduction.** Optional; source proves the absence. A manual Run Now would show the
error.

**Disposition.** **Separate reliability correction**: implement `store_meeting_data` (only if the
decision model exists) or retire the built-in and point users to the B3 meeting flow. Do not bundle.

**B3 prerequisite.** No; explicitly do not build on it.

### D-06 — Direct `task:create`

**Actual source.**

- `MeetingIntelligence.createTaskFromActionItem` calls `task:create` directly
  (`MeetingIntelligence.tsx:295-307`).
- `MeetingMinutesDialog.createItemTask` calls `task:create` directly
  (`MeetingMinutesDialog.tsx:453-470`), then emits `DATA_CHANGED_EVENT`.

The executor's `create_task` has project resolution, duplicate detection, provenance, approval and
read-back (`toolExecutor.ts:5107-5240`).

**Current behaviour.** The direct paths bypass all of it. A task can be created in the wrong
project, with a model-invented date/owner, duplicate an existing task, and skip the audit.

**Expected contract.** Every canonical write goes through the one executor; the UI may be a
convenience, not a second writer.

**Demonstrated inconsistency.** Two live paths call the Rust command directly. **PROVEN.**

**Impact.** Duplicate tasks, wrong project, no dedupe, no `wasApplied`, no consistent data-changed
event. This is the same class as the retired `agentPool` writers.

**Runtime reproduction.** A native UI test is the strongest proof; source is conclusive.

**Disposition.** **Must address within B3.** Redirect both paths to `toolExecutor.execute({
name: 'create_task', args, context })` or retire them in favour of the new proposal flow. Do not
leave a fourth path.

**B3 prerequisite.** Yes.

### D-07 — Ephemeral meeting-analysis decisions

**Actual source.** `MeetingMinutesDialog` holds `atlasAnalysis` in React state (analysis panel) and
`handleSave` builds `finalData = { ...data, language }` from `data`, not from `atlasAnalysis`
(`MeetingMinutesDialog.tsx:480-492`). `MeetingMinutesData` has no `decisions` field
(`meetingMinutesTypes.ts`); `coerceMeeting` reads legacy `decisions` only into `items` when `items`
is empty.

**Current behaviour.** The analysis's decisions are displayed and then lost when the dialog closes
or the minutes are saved. They are not in the saved `data`.

**Expected contract.** A decision shown as a project record is either persisted through the
decision model or explicitly labelled "not saved — for discussion only".

**Demonstrated inconsistency.** The UI presents decisions next to a Save button; Save does not
persist them. **PROVEN.**

**Impact.** A PM believes a decision is recorded; the minutes may contain only a prose item or
nothing. This is the decisions half of B3.

**Runtime reproduction.** A native save/reopen test would show it; source is conclusive.

**Disposition.** **Must address within B3.** Either persist through ADR-01 (recommended) or remove
the decisions section from the analysis so it does not promise a record. Do not add a third
decision path.

**B3 prerequisite.** Yes.

### G-04 / V-03 — Unstable legacy meeting item ids

**Actual source.** `meetingMinutesTypes.ts:396-405` (`coerceItem` random id), `:331-352` (legacy
`decisions`/`actionItems` → synthetic `i-d0`/`i-a0`), `MeetingMinutesDialog.tsx:333-335`
(`loadPreviousMeeting` regenerates ids), `meetingMinutesService.ts:522-593`
(`formatMinutesForModel` prints no item ids).

**Current behaviour.** A legacy item without an id gets a different random id on every read. The
model-facing read does not expose an id at all.

**Expected contract.** A proposal can point at an item across reads/edits; the model can cite a row
the app can resolve.

**Demonstrated inconsistency.** The same legacy row read twice produces different ids; the read
tool omits the id. **PROVEN.**

**Impact.** A proposal cannot be revalidated; re-extraction points at a different item; a
model-driven update cannot address the item.

**Runtime reproduction.** A real legacy row + two reads would show different ids; source is
conclusive.

**Disposition.** **Must address within B3** via ADR-02's `itemKey`/`itemRef`: read the raw blob;
use `id:` only if persisted; else `no:`/`ord:` + text hash; never the random id. A one-time
"stabilise item ids" save is a separate option, not part of extraction.

**B3 prerequisite.** Yes.

---

## 4. New findings (V-01 … V-11)

### V-01 — The dedupe key is not meeting- or item-scoped

**Source.** `b3Proposals.ts:145-171`; `projectIntelligenceB3.test.ts:138-146`.

**Current behaviour.** `proposalDedupeKey` for `create_task` is
`meeting|create_task|<title>`. The test asserts that `meeting-1` and `meeting-2` with the same
title are duplicates and that only the first survives.

**Expected.** `meeting|<meetingId>|<itemKey>|create_task|...|<title>`; two meetings are two
proposals; two items in one meeting are two proposals.

**Impact.** Wrong review set before a line of B3 is written. This is the highest-value contract
correction in the package.

**Disposition.** **Must address within B3** before extraction. Invert the test and add a
cross-meeting + same-meeting-two-items case.

### V-02 — Consequential fields are only evidence-checked on `update_task`

**Source.** `b3Proposals.ts:222-237`.

**Current behaviour.** The `fieldEvidence` loop is inside `if (proposal.kind === 'update_task')`.
A `create_task` with `dueDate`/`assignee` (or a create with priority/status) has no evidence
requirement.

**Expected.** Every kind that carries a consequential field requires evidence for that field. The
mission's "a due date, owner or status needs its own quote" is not kind-specific.

**Impact.** A model-invented owner/date becomes a proposal with no evidence, and the approval card
shows a fabricated value as if the meeting said it.

**Disposition.** **Must address within B3** before extraction. Extend the loop to any kind with
consequential fields; add tests for create and update.

### V-03 — The read tool withholds item ids

**Source.** `meetingMinutesService.ts:522-593`; `meetingMinutesTypes.ts:396-405`.

**Current behaviour.** `formatMinutesForModel` prints `Items (N)`, itemNo/topic/content/actionBy/
due, but no `id`; it uses `recordToMeeting`, which coerces random ids.

**Expected.** A model that must reference an item is given a durable locator (or the app resolves
the item itself and never asks the model for an id).

**Impact.** A model-driven `update_meeting_minutes` or proposal cannot address the item reliably.
The safe design is app-computed locators (ADR-02), not asking the model.

**Disposition.** **Must address within B3**: the extractor reads raw items; the read tool may add a
locator for human display if needed, but the proposal identity must not depend on the model.

### V-04 — Dialog save has no compare-and-swap

**Source.** `MeetingMinutesDialog.tsx:476-492`; `toolExecutor.ts:9718-9809`.

**Current behaviour.** The dialog calls `meetingMinutes:update` with the whole `data` blob; no
`baseUpdatedAt`. The `update_meeting_minutes` handler has `baseUpdatedAt`, a re-read and a read-back
verification.

**Expected.** A concurrent edit is detected, or last-write-wins is an explicit, documented choice.

**Impact.** A user edit can overwrite Atlas's patch (or vice versa) with no error. B3 apply-time
revalidation protects the proposal, but not the underlying minutes.

**Disposition.** **Requires further runtime evidence** (a two-window test) and then a **separate
reliability correction** (pass `baseUpdatedAt` and show a conflict). Not a hard B3 dependency, but
recommended before the meeting editor and extraction run concurrently.

### V-05 — A claimed proposal can be stuck

**Source.** `actionProposals.ts:279-353`; `proposals.rs:296-304`.

**Current behaviour.** `claim()` sets `approved`; if the process dies before `markApplied`, the row
remains `approved`; `claim` only accepts `pending`; no boot/list recovery.

**Expected.** A claimed-but-unconfirmed row is reconciled: applied if the source row exists and
matches, expired/failed otherwise; never duplicated.

**Impact.** The user sees an approved proposal that never applied and cannot retry.

**Disposition.** **Must address within B3** (ADR-03 §4.7). It affects existing Mission and
communication proposals too, so a separate fix is acceptable if it lands before B3 apply is
certified.

### V-06 — The proposal table cannot represent a meeting source

**Source.** `proposals.rs:137-151`; `database.rs:2211-2236, 2326-2330`.

**Current behaviour.** `source_kind` accepts only mission/communication; there is no meeting/item
column.

**Expected.** `source_kind='meeting'` plus the meeting source identity (ADR-02).

**Impact.** B3 cannot persist a durable meeting identity without overloading `commitment_id` or
`evidence_text` — exactly the "flatten truth" mistake to avoid.

**Disposition.** **Must address within B3** (ADR-02).

### V-07 — `INSERT OR IGNORE` can return a terminal row

**Source.** `proposals.rs:198-214`; `communications/proposals.ts:189-200`.

**Current behaviour.** A duplicate key returns the existing row, whatever its status. The
communications producer handles terminal rows with occurrence-scoped keys; the generic create
command does not.

**Expected.** A terminal decision is not silently re-proposed; a new decision point has a new key
(or a changed value).

**Impact.** A denied/applied proposal can look pending, or a real new action can be skipped as a
duplicate.

**Disposition.** **Must address within B3** (ADR-02 §4.3). Compare the returned key/status; do not
treat the returned row as success blindly.

### V-08 — `evidence_text` truncates at 500 chars

**Source.** `proposals.rs:182-186`.

**Current behaviour.** The stored evidence is capped at 500 chars; there is no separate exact
quote.

**Expected.** The revalidation source is exact and bounded; a quote longer than the bound is
refused at extraction, not silently shortened.

**Impact.** A long quote cannot be the source of truth; the card shows a truncated excerpt.

**Disposition.** **Must address within B3** (ADR-02 §4.7): cap the quote at extraction and store
the exact quote/hash in the new `source_quote` column.

### V-09 — The existing decision tracker was missed

**Source.** `decisionActionTracker.ts:15-39, 74-99, 444-470`; `durableState.ts:31-32, 132-168`.

**Current behaviour.** A durable project-keyed decision/action tracker exists in `app_state`; it
was not in the discovery's list.

**Expected.** ADR-01 must evaluate it rather than assert "no entity exists".

**Impact.** Without this, the owner could approve a new table without knowing a store already
exists, or reuse a store that is not safe.

**Disposition.** **Must address within ADR-01** (done).

### V-10 — Deferred note processing writes decisions without approval

**Source.** `toolExecutor.ts:5472-5528`; `aiIntegration.ts:76-117`.

**Current behaviour.** Creating a note whose content contains a meeting keyword schedules
`processMeetingNoteWithAI` 45–60 s later. That function writes decisions, actions, project counts
and a brief update directly — no approval, no evidence validation, no lifecycle, no cancellation,
no read-back, no `wasApplied`.

**Expected.** A decision record is created only after a human decision point and evidence
validation; a background job may propose, not record.

**Impact.** Unapproved, model-authored decisions can appear as project records; a frozen project can
be written; a note containing "meeting" is enough to trigger it. This is the most serious authority
finding in the package.

**Disposition.** **Must fix before B3** if decisions are surfaced; otherwise a **separate
reliability correction** to retire or convert the deferred path to proposals. Do not ship a decision
UI while this writer is live.

### V-11 — A new `apply_*` tool would be classified as a read

**Source.** `writePredicate.ts:46-76, 78-136`; `toolScope.ts:109-139`.

**Current behaviour.** `apply_workflow_proposals` is named explicitly in `PREFIXLESS_WRITES`;
`apply_` is not a prefix. A new `apply_meeting_proposals` would be a read to the sandbox,
review-turn veto, lifecycle gate and claim check.

**Expected.** Every apply tool is a write for every gate; the name is classified deliberately.

**Impact.** A model-originated apply could run where a write is forbidden; the lifecycle gate would
not run; the claim check would not see it.

**Disposition.** **Must address within B3.** Add the exact name to `PREFIXLESS_WRITES` and
`PROJECT_WRITE`; add a `sandboxEnforcement` case; keep `extract_meeting_proposals` a named read.

---

## 5. Other discovery findings (D-08 … D-15)

These were validated enough to classify, but they are not B3 prerequisites.

| ID | Finding | Validation | Disposition |
|---|---|---|---|
| D-08 | `project_briefs` is a real table with a renderer service | Table exists; `livingProjectBrief` is now a transient projection; the table is read as legacy (`livingProjectBrief.ts:127-188, 909-975`). The discovery's "real table, used by ProjectBrief/DashboardInsights/observationLayer" is true for legacy reads. | **Deferred with explicit risk**; document as legacy/non-canonical. |
| D-09 | Legacy/unadvertised tool handlers | The `toolInvariant` invariant permits advertised ⊆ gate ⊆ implemented; handlers with no caller are not automatically unsafe. No new reachability found in B3 paths. | **Deferred with explicit risk**; do not add B3 handlers without a caller/test. |
| D-10 | Mojibake in cleanup/export strings | Source-level; not on the B3 path. | **Separate low-priority correction**; do not bundle. |
| D-11 | Telegram chat turn lacks a claim check | `api_server.rs:842` calls `verify_execution_claim`; the root docs are stale. | **Documentation correction**, not code. |
| D-12 | CreateTaskDialog does not emit `DATA_CHANGED_EVENT` | UI refresh issue; outside B3. | **Separate low-priority correction** if observed live. |
| D-13 | `get_project_overview` section allowlist | Intentional bound; documented in the tool description. | **No action**; not a defect. |
| D-14 | Proactive JARVIS proposal not wired | `proposeJarvisWorkflow()` exists; no watcher calls it. | **Roadmap / deferred**; not B3. |
| D-15 | Duplication across registers/dates/activity | Real; the examples are mostly intentional or bounded. A full de-duplication is a cross-cutting refactor. | **Deferred with explicit risk**; do not expand B3. |

---

## 6. Runtime reproduction: what is necessary, what is not

**Not necessary to establish the defect** (source is conclusive):

- D-01, D-01b, D-04, D-05, D-06, D-07;
- V-01, V-02, V-03, V-06, V-07, V-08, V-09, V-11.

**Useful to prove the user-visible consequence**:

- D-01/D-01b — a native restart with a long conversation and a forced save failure;
- D-04/D-06 — a native meeting→task create with an owner and a duplicate title;
- D-07 — a native save/reopen of meeting minutes with analysis decisions;
- V-05 — a fault-injection test that kills the process between claim and apply;
- V-10 — a timed native test that creates a "meeting" note and observes the tracker/app_state
  write without approval;
- V-04 — a two-window concurrent edit test.

**Requires a built binary / real data / live provider** (NOT VERIFIED in this pass):

- the native UI behaviours above;
- the real SQLite migration/backup drill;
- any cloud extraction quality claim;
- the documentation guard against the built docs.

---

## 7. Minimum verification / correction plan (not implemented)

| Order | Work | Proof | Bundle? |
|---|---|---|---|
| 1 | Correct V-01 (dedupe key) and V-02 (field evidence) in `b3Proposals` + tests | Unit tests: two meetings differ; two items differ; a create with a date/owner needs evidence; old key fails | B3 contract, not a separate release |
| 2 | Define the raw-item locator (G-04/V-03) and test legacy rows | Unit tests: persisted id; unique itemNo; ordinal + text hash; random id never stored | B3 contract |
| 3 | Retire/redirect D-06 paths and fix D-04 | Native meeting→task uses the executor; owner persists; duplicate is refused | B3 integration (small) |
| 4 | Gate/retire V-10 deferred decision writer | Source guard: no `addDecision` from the deferred path; test that a note create does not write decisions | Before the decision UI |
| 5 | D-01/D-01b conversation durability | Rust round-trip + native restart | Separate; recommended before B3 |
| 6 | V-04 dialog CAS | Two-window test; conflict message | Separate; can follow B3 if apply-time revalidation is in place |
| 7 | D-05 Playbook retire/repair | Manual Run Now either works or the entry is gone | Separate |
| 8 | D-02/D-03 ownership documentation | `docs/ARCHITECTURE.md` store table; no code | Separate |
| 9 | V-05 proposal recovery | Fault-injection test; no duplicate; truthful terminal | B3 apply or a separate proposal fix before B3 certification |
| 10 | V-11 tool classification | `writePredicate`/`toolScope`/`sandboxEnforcement` test | B3 |

**Do not** put 5–8 inside the B3 implementation. They are separate corrections with their own
verification.

---

## 8. Classification summary

- **Must fix before B3:** D-04, V-10 (if decisions are surfaced).
- **Must address within B3:** D-06, D-07, G-04/V-03, V-01, V-02, V-05, V-06, V-07, V-08, V-11.
- **Separate reliability correction:** D-01, D-01b, D-05, D-09 (if touched), D-10; V-04 after
  runtime evidence.
- **Deferred with explicit risk:** D-02, D-03, D-08, D-13, D-14, D-15.
- **Requires further runtime evidence:** V-04; the user-visible extent of D-02; the live provider
  quality of extraction.
