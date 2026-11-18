# 04 - ADR-03 (Revised) - Review and Apply Contract

> **STATUS: PROPOSED B3 ARCHITECTURE - AWAITING OWNER APPROVAL.**
> This ADR defines how a meeting task proposal is reviewed, approved, applied, refused, recovered
> and retried. It does not implement the UI, the executor change or the state transitions.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.
>
> **The one sentence that governs this ADR:** an approval is a human decision about **one frozen
> task-creation request**; it is applied exactly once through the **one executor**, and success is
> only claimed after the created row is **read back**.

---

## 1. Decision

**PROPOSED B3 ARCHITECTURE:**

> **Adopt per-item approval with optional multi-selection implemented as repeated individual
> approvals. In v1 the only permitted apply operation is `create_task`.** Reuse the existing durable
> proposal, `claim()`, `createSystemAuthority`, the one `toolExecutor`, `wasApplied()` and the
> existing proposal card. Add no batch endpoint, no batch transaction, no second approval store, no
> second executor and no new status.

The reviewed ADR-03 was directionally right. This revision constrains it to the task-only scope,
corrects the high-impact-gate claim, and closes the recovery and idempotency holes.

---

## 2. The permitted operation and fields

### 2.1 The authoritative allowlist

```text
MEETING_V1_TOOL_ALLOWLIST = ["create_task"]
MEETING_V1_FIELD_WHITELIST = ["title", "description", "dueDate", "assignee"]
```

- The list is enforced in **Rust at storage** (ADR-02 section 8) and again in the **renderer before
  apply** (section 5.4).
- `actionType = toolName = "create_task"` in v1. A mismatch is refused.
- No `update_task`, no `create_risk`, no `create_rfi`, no `create_decision`, no `milestone_impact`
  apply. They are deferred (document 06).
- No `extract_meeting_proposals` or `apply_meeting_proposals` is advertised as a model tool in v1.
  Extraction and apply are app-owned UI actions. This is deliberate: a model tool would need a
  catalogue entry, a scope classification, a whitelist decision and a new claim surface for no v1
  benefit.

### 2.2 Why `create_task` is not the high-impact gate

**The reviewed ADR-03 was wrong.** `originRequiresHumanApproval('approved-proposal')` returns
`false` (`humanApproval.ts:138-149`); the executor's `mustApprove` is false for that origin
(`toolExecutor.ts:4713-4728`). Therefore an approved proposal naming `publish_artifact`, a
`delete_*`, a folder write or a non-preview `sync_calendar` would execute **without** the
high-impact `ApprovalCard`.

That is safe in v1 **only because `create_task` is not in `GATED_APPROVAL_TOOLS`**
(`humanApproval.ts:65-78`) and the allowlist cannot name a gated tool. The proposal card is the
human step for this tool. The contract:

- every allowed meeting tool must return `false` from `requiresHumanApproval(tool, args)`;
- a test asserts that; adding a gated tool to the allowlist must fail the test and require a new
  owner decision about the second human step;
- the ADR must never again claim "the executor's high-impact gate still applies". It does not.

### 2.3 Field rules

| Field | Required | Evidence rule |
|---|---|---|
| `title` | yes | The proposal's `source_quote` is the evidence for the action. The title is model-authored prose the human approves; it must not contain a person or date that the quote does not support. |
| `description` | no | Prose. The quote is the evidence for the action; no separate field evidence. |
| `dueDate` | no | Only if the quote contains a date phrase the **app** resolves against the meeting date. `fieldEvidence.dueDate` must resolve to a unique span in the item (stored as the canonical slice). Stored as `YYYY-MM-DD`; a relative phrase is refused at storage. If unresolved or the meeting has no date -> omit the field and say so. |
| `assignee` | no | Only a person named in the quote/item. `fieldEvidence.assignee` must resolve to a unique span in the item (stored as the canonical slice). Stored as free text; **no contact id and no fuzzy contact mapping in v1**. |
| `status` | **not permitted** | A new task starts at the register default. Proposing `in_progress`/`done` would encode workflow state the meeting did not decide. |
| `priority` | **not permitted** | A judgement, not an evidenced meeting fact. Deferred. |
| `dependencies`, `tags`, `estimatedHours` | **not permitted** | Not evidence-grounded from minutes; `task_create` also hardcodes `[]` for dependencies/tags in its INSERT, so they would not persist as supplied. |
| `metadata` | **not permitted from the caller** | Rust injects the source marker (section 9). |
| `projectId` | injected | Rust sets it to the meeting's project and refuses a conflicting supplied value. |

### 2.4 Evidence for every consequential field (required definition 3)

The reviewed contract enforced `fieldEvidence` only inside the `update_task` branch. v1 has no
`update_task`, so the rule is restated for creates:

```text
for each of dueDate, assignee supplied in the payload:
  fieldEvidence[field] must be present
  and must resolve to a unique span in the item text under the documented normalisation
  and must be <= 500 normalised chars
  and the app stores the canonical slice of that span, not the model's raw string
otherwise: reject the candidate (no proposal)
```

A create that carries an owner or a date with no evidence is a fabricated commitment and is
refused before storage.

---

## 3. Per-item approval (required definition 1)

- One proposal = one human decision = one `claim()` = one execution.
- The card shows: the meeting and item locator, the verbatim quote, the proposed title/description/
  due date/assignee, the certainty, the project, and the consequence ("creates one task in
  <project>").
- **No edit before approval.** The frozen arguments are the safety property. The user corrects the
  meeting (or declines) and re-extracts. This is the reviewed package's position and it is retained.
- Decline is `denied` (the stored vocabulary, not "rejected") and performs zero canonical writes.
- The high-impact `ApprovalCard` is **not** used. The proposal card is the human step (section 2.2).

## 4. Optional multi-selection (required definition 2)

- "Approve selected" is a client-side loop over `approveAndApplyProposal(id)`; N items, N claims, N
  receipts.
- There is **no** `apply_meeting_proposals` endpoint and no transaction across items.
- Partial failure is the normal case and is reported per item: applied / already applied / expired /
  denied / failed / skipped / not started.
- Applied items are not rolled back. Items not attempted remain `pending`.
- The summary never says "all done" when any item failed or was skipped.

## 5. Binding, classification and authority (required definitions 4, 5, 6)

### 5.1 Exact project and meeting binding

Every one of the following must agree, or the apply refuses:

1. `proposal.projectId` (the proposal row);
2. the meeting's `project_id` re-read at apply;
3. `toolArgs.projectId` (Rust injected at storage; re-checked at apply);
4. the `createSystemAuthority` project;
5. the created row's `projectId` (read back).

A meeting with no project is not eligible for extraction. A **stored meeting proposal with a null or
empty `projectId`** (for example, an edited restore) is refused before claim; it is never allowed to
fall back to the active project. A project frozen/closed/unknown after extraction expires the
proposal, with a lifecycle-specific reason.

The `create_task` handler independently re-resolves the project from the args and calls
`projectAuthorityRefusal` against the execution context (`toolExecutor.ts:3112-3141`), so a
`toolArgs.projectId` that disagrees with the turn's authority is refused **inside the handler** as
well as by the one-shot authority. This is a second, independent project check; v1 does not weaken
it.

### 5.2 Explicit write classification

- `create_task` is a write by its `create_` prefix (`writePredicate.ts:78-136`). It is gated by the
  sandbox, the review-turn policy, the lifecycle gate and the mutation authority today.
- No `apply_*` tool exists in v1. **V-11 is closed by making the class safe for the future:**
  `apply_` is added to the write prefixes in `isWriteOperationName`, with a test that
  `apply_meeting_proposals` and `apply_proposal` classify as writes. If an apply tool is ever added,
  it is a write to every gate on the day it exists.
- No new `KNOWN_READS`/`PROJECT_WRITE` entry is needed for a tool that does not exist; the prefix
  change is the durable guard.

### 5.3 Canonical write authority

```ts
const effectiveArgs = frozenArgs; // already complete: projectId + metadata marker were injected
const authority = createSystemAuthority({
  subsystem: 'approved-proposal',     // the existing one
  projectId: proposal.projectId,
  tools: [proposal.toolName],         // validated === 'create_task'
  oneShot: true,
  boundArgs: effectiveArgs,           // exactly what was approved
});
```

- Authority is one-shot and content-bound (`mutationAuthority.ts:296-316`).
- The executor consumes it only for an applied write; a replay is refused.
- The proposal `claim()` is the exactly-once gate; the authority is the permission half.
- No direct `task:create` from the review UI. No new authority mechanism.

### 5.4 Allowlist re-check before apply

`approveAndApplyProposal` must, for `sourceKind === 'meeting'`:

1. require `proposal.toolName === 'create_task'` and `proposal.actionType === 'create_task'`;
2. require the frozen args to satisfy the v1 field whitelist and the project binding;
3. require `requiresHumanApproval(proposal.toolName, args) === false`;
4. otherwise **expire** the proposal with "this proposal names an operation this release does not
   permit" and execute nothing.

The Rust storage validation is authoritative; this is the second, independent check the mission
requires. A parity test asserts both allowlists equal `["create_task"]`.

---

## 6. State model (required definition 7)

The stored vocabulary is unchanged: **`pending | approved | applied | denied | failed | expired`**
(`database.rs:2223` for the column; `proposals.rs:71` for the vocabulary comment). `denied` is the
real word; "rejected" is a documentation error.

```text
                    +---------------- user declines ----------------+
                    |                                              v
extracted (transient) -> pending ------------------------------> denied
                          |  ^
              claim CAS   |  | manual retry (new occurrence, new row)
                          v  |
                       approved
                          |
          +---------------+----------------+
          |                                |
  wasApplied + read-back              throw / refusal / cancel
          |                                |
          v                                v
       applied                          failed
                                          |
  revalidation fails at any point -> expired
```

| State | Written by | Meaning | Terminal? |
|---|---|---|---|
| `pending` | upsert | awaiting a human decision | no |
| `approved` | `claim()` | claimed for execution; **not a success** | no (recovery) |
| `applied` | apply, after `wasApplied` + read-back | the canonical row is confirmed | yes |
| `denied` | human | declined; nothing written | yes |
| `failed` | apply/handler/recovery | not applied, or applied-but-unconfirmed | yes |
| `expired` | revalidation/apply | the source/project/target no longer permits it | yes |

**No new status** (`applying`, `cancelled`) in v1. A new status would require a schema-visible
vocabulary, a UI state and a recovery rule; `approved` + `approved_at` + the receipt already carry
the information, and `failed` with a truthful reason is honest for a cancellation before execution.

**`approved` is never presented as done.** The card says "Applying..." while it is claimed; if the
process dies or the handler throws, recovery converts it.

---

## 7. Apply algorithm (authoritative sequence)

`approveAndApplyProposal(proposalId, options?: { cancellation?: CancellationToken })`

1. Read the proposal. If missing -> `missing`. If status is not `pending` -> return its status
   ("already approved/applied/denied/..."). **No execution.**
2. If `sourceKind === 'meeting'`: run the allowlist/field/project re-check (section 5.4).
3. **Pre-claim revalidation** (`revalidateProposal`): project lifecycle, meeting exists, project
   matches, stored locator resolves, text hash matches, quote present at the offset, frozen args
   valid, existing-task marker lookup (scoped to the proposal's project).
   - a **stale verdict** -> `expire` with the reason; no claim;
   - a **marker row that matches** -> proceed to claim, then step 7 records the receipt rather than
     creating a second row;
   - an **inability to read** the meeting/project/marker source -> refuse before claim and leave the
     proposal `pending` (no state is invented from a failed read).
4. If a cancellation token is already cancelled -> return `cancelled` **before** claiming; status
   stays `pending`.
5. `claim()` (CAS `pending -> approved`). If false -> "already approved"; **no execution**.
6. **Post-claim revalidation**, fresh: re-read the meeting and the project; re-resolve the locator
   and quote; re-check the marker. A **stale verdict** here -> `expire` with its reason; an
   **inability to read** the source -> `markFailed` (best effort) with the read error. This closes
   the race between review and claim without pretending a read failure is a stale source.
7. Look up a task whose `metadata.meetingProposalId === proposal.id`:
   - exactly one -> `markApplied` with that row as the receipt; **do not create**;
   - more than one -> `markFailed` "more than one task claims this proposal"; no write;
   - none -> continue.
8. Build the effective args = the frozen args (already contain `projectId` and the marker).
9. Execute through `toolExecutor.execute` with the one-shot authority and the cancellation token.
10. If the executor **throws** -> `markFailed` with the error and `result_type='unconfirmed'` (a
    throw may have occurred after a write; it is not retryable). If `markFailed` itself fails, the
    stuck-recovery path owns it.
11. If `wasApplied(result)` is false:
    - `markFailed` with the executor's message and `result_type=''` (a proven not-applied refusal);
    - if the executor's metadata has `skipped`/`existingId` (the title-duplicate case), report
      "Not created - already represented by task X" and store `result_type='task'`,
      `result_id=<existingId>`, `result_summary=<existing title>`. Do **not** link, do **not** claim
      creation; this is not retryable;
    - no success line.
12. If `wasApplied` is true:
    - take `metadata.createdId` from the result (the `create_task` handler returns it, the same
      precedent as `create_artifact_tasks`);
    - read the row back with `ipc.task.get(createdId)` (the command exists);
    - verify id, project, marker, and **each field the proposal actually supplied** (title always;
      assignee and due-date **day** where supplied);
    - if the read-back fails or a supplied field differs under the documented normalisation ->
      `markFailed` "a row was written but could not be confirmed against the approved values" with
      `result_type='task'`, `result_id=<createdId>`; do not claim success; this is not retryable;
    - otherwise `markApplied` with `result_type='task'`, `result_id`, `result_summary` (read back);
13. Write one `atlas_activity` receipt event (proposal applied / failed) with the proposal id and
    the result id. No decision text.
14. Return the receipt: `{ ok, status, message, resultType, resultId, resultSummary }`.

**Documented normalisation for read-back:** `create_task` may normalise a status to the register
default, convert an ISO date to end-of-day epoch ms, and default the priority. v1 supplies no status
or priority; the due-date comparison is on the **local calendar day** (`toIsoDate`), not raw ms; the
title and assignee are compared trimmed and exactly.

---

## 8. Durable result receipts (required definition 10)

- The receipt is stored on the proposal row: `result_type`, `result_id`, `result_summary`, written
  in the same CAS `approved -> applied` (`atlas_proposal_mark_applied` gains optional result
  parameters; existing callers are unaffected by defaults).
- `result_type` values in v1: `'task'` (a real task id is in `result_id`), `'unconfirmed'` (a write
  may or may not have happened; no retry), `''` (a proven not-applied failure). This is the
  machine-readable evidence the Retry rule uses.
- A **not-applied** outcome that still has a durable reference (an unrelated title collision naming
  the existing task, or a write that could not be confirmed after the row id was known) stores the
  same `result_*` fields through `atlas_proposal_mark_failed`, which gains the same optional
  parameters. A proven not-applied failure stores `result_type=''` and only `failure_reason`.
- The task carries `metadata.meetingProposalId` (plus `meetingId`, `source_item_key`,
  `source_quote_offset`), and `task_get`/`task_list` return `metadata`.
- The activity event carries the proposal id and result id.
- The UI's success line uses the **read-back row** (title/id), never the request.
- A refusal uses the executor's own message and the `Nothing was changed.` sentence;
  `wasApplied()` is checked before any confirmation.
- There is no "success" toast for `approved`; only `applied` is success.

---

## 9. Idempotency and duplicate detection (required definition 9)

### 9.1 Two layers

1. **Claim CAS** - `pending -> approved`; a double click, reload or retry gets `false`. One execution
   per proposal.
2. **Source marker** - `tasks.metadata.meetingProposalId` identifies the row a proposal created.
   Before execution (pre- and post-claim) the apply looks for it; if it exists and matches, the
   proposal is `applied` with that row, not duplicated.

### 9.2 The marker is frozen into the args

Rust injects `metadata` into the stored `tool_args` at upsert time, after generating the proposal id.
It refuses a caller-supplied `metadata`. Therefore:

- the frozen args are complete (project + marker);
- `boundArgs` equals exactly what is stored and executed;
- recovery can reconstruct the marker from the proposal id without a second source.

`task_create` persists `metadata` (`entities.rs:855-862`). `task_update` preserves it when the
`metadata` key is absent (`entities.rs:1151`). **But the task edit dialog sends a bare
`metadata: { attachments }` (`EditTaskDialog.tsx:235`), which replaces the whole blob and wipes the
marker.** P-17 fixes the dialog to merge (`{ ...(task.metadata ?? {}), attachments }`); it is part
of P-9's durability. With P-17 the marker survives an ordinary edit. Without it (or if another
caller sends a bare object), a lost marker only weakens recovery — the claim still prevents a second
execution, and recovery treats a missing marker as "cannot confirm", never as "create a second row".

### 9.3 Existing-task title collision

`create_task` has exact + fuzzy title duplicate detection for open tasks
(`toolExecutor.ts:5165-5222`) and is best-effort (a failed `task:list` falls through). **v1 does not
change that global rule.** Consequences, stated honestly:

- if an unrelated open task has the same/similar title, the create is blocked;
- the proposal is `failed` with "Not created - already represented by task X" and the existing id in
  the receipt;
- no marker is written, no link is created, no second row is created;
- the UI offers "open the existing task", not "link it" (linking is deferred).

This avoids the reviewed N-11 blast radius (changing a rule used by every caller). The cost is that
two meetings with the same task title produce one task and one honest refusal. That is acceptable
for v1 and recorded as deferred.

### 9.4 Re-application

Applying the same proposal twice: the second call sees status `applied` (not `pending`) and refuses
before claim. Recovery of an `approved` row uses the marker; it never executes a second time. A
directly invoked `create_task` outside the proposal path is a different action and is not covered by
this contract.

---

## 10. Recovery after the executor throws (required definition 8)

### 10.1 The path the reviewed package missed

The reviewed ADR covered "the process dies after `claim()`". The code has a second path to the same
state: if `toolExecutor.execute(...)` **throws** after the claim, the catch at
`actionProposals.ts:381-384` logs and returns `failed` **without** `markFailed`. The durable row stays
`approved` forever.

### 10.2 Required handling

1. **Catch and mark failed.** Wrap the execution; on a throw, call `markFailed(id, reason)` best
   effort. If `markFailed` succeeds, the row is terminal and honest.
2. **If `markFailed` fails**, the row is `approved` with `approved_at` and no receipt. The
   reconciliation below owns it.
3. **Bounded reconciliation** (`reconcileMeetingProposals`):
   - runs when a meeting review surface loads its proposals, and when the project's meeting list is
     opened; it is a bounded query (`source_kind='meeting'`, `status='approved'`,
     `approved_at < now - 10 min`), not a scheduler;
   - for each row: re-read the source; look up the task marker;
     - exactly one marker row, matching project and title -> `markApplied` with the receipt;
     - no marker row -> `markFailed` with `result_type='unconfirmed'` and "the application was
       interrupted before confirmation; nothing is confirmed to have been written"; not retryable;
     - more than one -> `markFailed` with `result_type='unconfirmed'` and "more than one task claims
       this proposal"; no deletion; not retryable;
   - it is idempotent: a second run sees a terminal row and does nothing.
4. **Non-meeting proposals (generic P-7):** a stuck `approved` row is marked **failed** with
   `result_type='unconfirmed'` in v1. The meeting marker is the only producer-specific proof that
   lets recovery infer `applied`; Mission/communication receipts are deferred. This is conservative:
   a real write may be reported as unconfirmed, never as a duplicate, and never as a success without
   proof.
5. **No automatic retry.** A recovered failure is terminal. The user may retry manually (section 11);
   a non-meeting proposal has no v1 retry path.
6. **No write is undone.** A row that was created is not deleted by recovery; it is reported.

---

## 11. Safe retry (required definition 11)

- `failed` is terminal; a retry is a **new proposal**, never a status reversal. The history must not
  lie about what was attempted.
- The UI may offer **Retry** only when all of these hold:
  1. the proposal is `failed`;
  2. `occurrence_id` is **empty** (it is an original proposal, not itself a retry);
  3. `result_type === ''` (a **proven not-applied** failure: the executor returned `wasApplied=false`
     without a `skipped`/existing row, or the cancellation happened before dispatch) and a fresh
     marker lookup proves **no task** carries `meetingProposalId = proposal.id`. A **thrown** handler
     is `'unconfirmed'`, never `''`, because a throw may occur after a write;
  4. no row reference exists (`result_id === ''`).
- A `failed` row with `result_type = 'task'` is either **already represented** (title collision,
  `result_id` names the existing task) or **written but unconfirmed** (read-back failed, `result_id`
  names the created row). Neither is retryable.
- A `failed` row with `result_type = 'unconfirmed'` came from a **thrown handler** or from recovery
  finding no marker but unable to prove no write; it is **not retryable** (a second create could
  duplicate). The user must inspect the project and re-extract only after confirming no row exists.
- A Retry re-raises the **same anchor/value** with `occurrence_id = <failed proposal id>`. That
  produces a new `dedupe_key` (occurrence differs), a new row, a fresh human approval, and a
  one-step lineage. The old row stays `failed`.
- **A retry row is not itself retryable.** If the retry fails, the UI offers no further Retry; the
  user fixes the cause and re-extracts (which sees the terminal retry row and reports "already
  attempted"). The chain is therefore bounded at one retry per original proposal.
- Re-extraction without an explicit Retry sees the terminal row and reports "already
  decided/attempted". It does not silently create a second proposal. If the original failed and has
  no retry, the card offers Retry; if a retry already exists, it reports that.
- A Retry after `expired` is not offered as a button: expiry means the source/project changed.
  Re-extracting after the cause is fixed raises a new occurrence automatically (the upsert does this
  for an expired row); it is not a status reversal. If the item itself changed, the anchor is new and
  the re-extraction is an ordinary new proposal.
- No automatic retry exists anywhere: not in the loop, not in the watcher, not in recovery.

---

## 12. Cancellation and stale proposals (required definition 12)

### 12.1 Cancellation

- `approveAndApplyProposal` accepts an optional `CancellationToken` and passes it in the executor
  context (`context.cancellation`); the executor already checks it at the tool boundary
  (`toolExecutor.ts:4464-4469`) and immediately before a write (`4733-4736`).
- A bulk loop checks the token **between items**; it never starts the next item after cancellation.
- If cancelled **before claim** -> return `cancelled`; the proposal stays `pending`.
- If cancelled **after claim and before dispatch** -> `markFailed` with `result_type=''` and
  "cancelled before execution - nothing was changed"; terminal, retryable by a new occurrence.
- If the write has been dispatched, it is allowed to settle (the executor's committed-write rule);
  the apply then completes normally and reports the result. A committed write is never interrupted
  mid-transaction.
- Applied items are not rolled back. Items not started stay `pending`.

### 12.2 Stale conditions

| Condition | Outcome | Reason shown |
|---|---|---|
| project frozen/closed/unknown | `expired` | the project is frozen/closed/unrecognised |
| meeting deleted | `expired` | the source meeting no longer exists |
| meeting moved to another project | `expired` | the meeting now belongs to a different project |
| locator no longer resolves | `expired` | the source item no longer exists |
| item text hash changed | `expired` | the meeting item changed |
| quote absent/moved | `expired` | the quoted text is no longer in the meeting at that position |
| itemNo now duplicated | `expired` | the item number is no longer unique |
| duplicate-text item without distinct tokens | never proposed | needs review |
| already-applied value, same key | `terminal` | already decided |
| an `approved` row for the same anchor, different value | `conflict` | a decision is already being applied |
| target task already carries this proposal | `applied` (receipt) | already applied |
| unrelated title collision | `failed` | not created - already represented by task X |
| cancellation before dispatch | `failed` | cancelled before execution - nothing was changed |
| cancellation before claim | stays `pending` | cancelled before approval |
| meeting changed elsewhere, item valid | apply proceeds | card notice: the meeting changed after extraction |

A stale proposal never applies. Expiry preserves history; it does not delete the row.

---

## 13. Bulk reporting contract

Per item, exactly one **outcome label**:

```text
applied              the canonical row was created and read back
already_applied      the marker row existed; the receipt names it
expired              the source/project/target no longer permits the apply
denied               a human declined it
failed               not applied (with the executor's reason) or unconfirmed
skipped              an unrelated title collision (stored failed)
not_started          the bulk loop stopped before this item
```

These are UI/report labels, **not** additional proposal statuses. The durable status remains one of
the six in section 6. A title collision is stored `failed` with `result_id` naming the existing task
and is labelled `skipped (already represented)` in the summary. A marker row that already carries
this proposal is `already_applied`, not `skipped`.

The summary lists every item. The failed/skipped source items stay selected for a possible retry.
"No rollback" is stated in the UI. A bulk stop reports the partial result and leaves the unattempted
items pending.

---

## 14. Compatibility

| Area | Change |
|---|---|
| `atlas_action_proposals` | Additive meeting columns + `result_*` from ADR-02; no status change. |
| `atlas_proposal_mark_applied` / `atlas_proposal_mark_failed` | Optional `resultType`, `resultId`, `resultSummary` parameters; defaults preserve existing callers. A failure that names an existing/known row can still carry the receipt. |
| `approveAndApplyProposal` | Meeting branch, post-claim revalidation, allowlist re-check, throw handling, read-back, optional cancellation. The claim/authority/`wasApplied` half is unchanged. |
| `revalidateProposal` | Meeting branch before the Mission default (ADR-02). |
| `describeProposal` | Meeting label branch; otherwise a raw action type appears. |
| `correlationId` | `meeting:<meetingId>` for meeting proposals (today it is `communication:<id>` or the commitment id). |
| `create_task` | **No global duplicate-rule change**; the handler already returns `metadata.createdId`. |
| `humanApproval` | **No change**; the allowlist test relies on `create_task` not being gated. |
| `writePredicate` | `apply_` becomes a write prefix (V-11 future-proofing). |
| `ProjectIntelligencePanel` | Unchanged; meeting surface separate. |
| `assistantSituation` | Unchanged; meeting proposals remain excluded in v1. |
| JARVIS / loop / Playbook / Telegram | No meeting apply tool, no whitelist entry, no writer. |
| Hand-over | No decision section; task rows already appear. |

---

## 15. Acceptance criteria

1. **Per-item:** each proposal has its own approve/decline; "approve selected" calls the same
   per-item path N times; no batch endpoint, transaction or status.
2. **No pre-approval mutation:** extraction + review leaves canonical table counts unchanged against
   a real SQLite file.
3. **Authority:** every apply carries a one-shot `createSystemAuthority` bound to the frozen args; a
   wrong tool/args/project or a replay is refused.
4. **Allowlist:** a proposal naming anything other than `create_task` is refused at storage and
   expired before apply; no allowed tool is in `GATED_APPROVAL_TOOLS`; the test fails if one is.
5. **Lifecycle:** frozen/closed/unknown, deleted meeting, moved meeting, changed item, missing quote
   -> expire, no write.
6. **Idempotency:** applying the same proposal twice yields one row; the second reports
   "already applied"; the marker is found and matches; a thrown handler leaves `failed`, not
   `approved`.
7. **Recovery:** a simulated crash/throw after claim reconciles on the next review load: applied if
   the marker row exists and matches, failed otherwise, never duplicated, never auto-retried.
8. **Receipts:** the success line shows the created id and title read back; a refusal shows its
   message and `Nothing was changed.`; `approved` is never shown as success.
9. **Retry:** a failed **proven not-applied** proposal (`result_type=''`, no marker) can be re-raised
   once with a new occurrence; a failed unconfirmed (`'unconfirmed'`) or already-represented
   (`'task'`) proposal cannot; re-extraction does not silently duplicate.
10. **Cancellation:** a bulk apply stops between items, reports the partial result, does not roll
    back; a pre-dispatch cancellation marks failed with the truthful reason; a committed write
    settles.
11. **Project isolation:** every one of the five project bindings agrees; a mismatch never writes.
12. **Native:** a built binary creates one task from one meeting proposal, shows the receipt,
    survives a restart, refuses a frozen project, and shows no success for a refusal.

---

## 16. Owner decisions required

1. Confirm `create_task` only (no `update_task`) in v1.
2. Confirm no edit-before-approve.
3. Confirm the allowlist and the explicit statement that `approved-proposal` bypasses the
   high-impact card.
4. Confirm one retry per **original** failed not-applied proposal via `occurrence_id`; a retry row is
   not itself retryable.
5. Confirm the honest `create_task` title-collision behaviour and no global rule change.
6. Confirm the `result_*` receipt columns.
7. Confirm bulk = N individual approvals, no batch endpoint.
