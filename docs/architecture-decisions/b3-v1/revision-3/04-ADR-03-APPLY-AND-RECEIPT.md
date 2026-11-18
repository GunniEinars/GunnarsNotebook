# 04 - ADR-03 (Revised 3) - Review, Apply, Atomic Receipt and Recovery

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This ADR defines how a meeting task proposal is reviewed, approved, applied, refused, recovered
> and retried. It does not implement the UI, the executor change, the Rust command or the state
> transitions.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.
>
> **The governing sentence:** an approval is a human decision about **one frozen task-creation
> request**; it is applied at most once through the **one executor**, and the task creation and the
> proposal receipt are committed in **one SQLite transaction**. Success is claimed only when the
> immutable task link and the receipt exist.

---

## 1. Decision

**PROPOSED.** Adopt **per-item approval only** (bulk deferred). In v1 the only permitted apply
operation is `create_task`. Reuse the existing durable proposal store, `claim()`,
`createSystemAuthority`, the one `toolExecutor`, `wasApplied()` and the existing proposal apply
function. Add no batch endpoint, no batch transaction, no second approval store, no second executor
and no new stored status.

The two material changes from revision 2:

1. **A durable, immutable proposal->task link** (`tasks.created_by_proposal_id`, UNIQUE partial
   index) replaces `tasks.metadata.meetingProposalId` as proof.
2. **The task INSERT and the proposal receipt UPDATE are one transaction** in the existing
   `task_create` command's proposal-bound branch, called by the existing `create_task` handler.

`tasks.metadata` may still carry human-readable provenance, but it is **never** authoritative and
never the basis of an applied/failed decision.

---

## 2. The permitted operation and fields

### 2.1 Authoritative allowlist

```text
MEETING_V1_TOOL_ALLOWLIST = ["create_task"]
MEETING_V1_FIELD_WHITELIST = ["title", "description", "dueDate", "assignee"]
```

- Enforced in **Rust at storage** (ADR-02 section 10) and again in the **renderer before apply**
  (section 4.4).
- `actionType = toolName = "create_task"` in v1. A mismatch is refused.
- No `update_task`, `create_risk`, `create_rfi`, `create_decision`, `milestone_impact` or
  submittal/CO apply.
- No `extract_meeting_proposals` or `apply_meeting_proposals` is advertised as a model tool in v1.
  Extraction and apply are app-owned UI actions.
- If an `apply_*` tool is ever exposed, `writePredicate` must classify it as a write **before** it is
  advertised or executed (B3-O13 / P-4). It does not exist in v1.

### 2.2 The high-impact truth

**SOURCE FACT.** `originRequiresHumanApproval('approved-proposal')` returns `false`
(`humanApproval.ts:138-149`); the executor's `mustApprove` is false for that origin
(`toolExecutor.ts:4716-4731`). An approved proposal naming `publish_artifact`, a `delete_*`, a
folder write or a non-preview `sync_calendar` would execute **without** the high-impact
`ApprovalCard`.

That is safe in v1 **only because `create_task` is not in `GATED_APPROVAL_TOOLS`**
(`humanApproval.ts:65-78`) and the allowlist cannot name a gated tool. The proposal card is the human
step for this tool.

The contract:

- `originRequiresHumanApproval('approved-proposal') === false` is a **constant** test;
- `requiresHumanApproval(tool, args) === false` for every allowlisted tool;
- the apply refuses a tool not in the allowlist **before** claim;
- Rust storage refuses a non-allowlisted tool;
- adding a gated tool to the allowlist must fail the test and require a new owner decision about the
  second human step;
- the ADR never claims "the executor's high-impact gate still applies". It does not.

### 2.3 Field rules

| Field | Required | Evidence rule |
|---|---|---|
| `title` | yes | The proposal's `source_quote` is the evidence for the action. The title is model-authored prose the human approves; it must not contain a person or date the quote/field evidence does not support. |
| `description` | no | Prose. The quote is the evidence for the action; no separate field evidence. |
| `dueDate` | no | Only from `dateRequired` or a date phrase in `itemText`, resolved by the **app** against the meeting date. `field_evidence.dueDate` must resolve to a unique span in the named source. Stored as `YYYY-MM-DD`; a relative phrase is refused at storage. If unresolved or the meeting has no date -> omit and say so. |
| `assignee` | no | Only from `actionBy` (preferred) or a person phrase in `itemText`, with `field_evidence.assignee`. Stored as free text; **no contact id and no fuzzy contact mapping** in v1. |
| `status` | not permitted | A new task starts at the register default. |
| `priority` | not permitted | A judgement, not an evidenced meeting fact. |
| `dependencies`, `tags`, `estimatedHours` | not permitted | Not evidence-grounded; `task_create` also hardcodes `[]` for dependencies/tags. |
| `metadata` | not permitted from the caller | Rust injects provenance and the proposal id; metadata is not proof. |
| `projectId` | injected | Rust sets it to the meeting's project and refuses a conflicting supplied value. |

### 2.4 Evidence for every consequential field

For each of `dueDate`, `assignee` supplied in the payload:

```text
field_evidence[field] must be present
and must name a source (item | actionBy | dateRequired)
and must resolve to a unique span in that source under the documented normalisation
and must be <= 500 Unicode scalar values
and the app stores the canonical slice of that span, not the model's raw string
and the canonical value in tool_args must match the structured source / resolved date
otherwise: reject the candidate (no proposal)
```

A create carrying an owner or date with no evidence is a fabricated commitment and is refused
before storage. Conflicts between `actionBy`/`dateRequired` and prose are `needs_review` (ADR-02
section 5.5), not a silent choice.

---

## 3. Per-item approval (bulk deferred)

- One proposal = one human decision = one `claim()` = one execution.
- The card shows: the meeting and item locator, the canonical quote, the proposed title/description/
  due date/assignee, the certainty, the per-field evidence, the project, the consequence ("creates
  one task in <project>"), the extraction engine and whether the meeting has changed since
  extraction.
- **No edit before approval.** The frozen arguments are the safety property. The user corrects the
  meeting (or declines) and re-extracts.
- Decline is `denied` (the stored vocabulary, not "rejected") and performs zero canonical writes.
- **No "Approve selected" in v1.** Bulk approval is deferred (D-13) because a single click approving
  N items does not prove each item was reviewed. Each item has its own Approve/Decline.
- The high-impact `ApprovalCard` is **not** used. The proposal card is the human step (section 2.2).
- The meeting review renders its own per-item card. It is a **third UI surface** (the existing two
  bespoke cards are `ProjectIntelligencePanel` and `AtlasActivitySection`), not a second approval
  mechanism. Checklist wording is "no new approval mechanism", not "no new UI card".

---

## 4. Binding, classification and authority

### 4.1 Five-way project and meeting binding

Every one of the following must agree, or the apply refuses:

1. `proposal.projectId`;
2. the meeting's `project_id` re-read at apply;
3. `toolArgs.projectId` (Rust-injected at storage; re-checked at apply);
4. the `createSystemAuthority` project;
5. the created task's `project_id` (read back and written in the transaction).

A meeting with no project is not eligible for extraction. A stored meeting proposal with a null or
empty `projectId` is refused before claim; it never falls back to the active project. A project
frozen/closed/unknown after extraction expires the proposal with a lifecycle-specific reason.

The `create_task` handler independently re-resolves the project from the args and calls
`projectAuthorityRefusal` against the execution context (`toolExecutor.ts:3112-3141, 5125-5130`), so
a `toolArgs.projectId` that disagrees with the turn's authority is refused **inside the handler** as
well as by the one-shot authority. This second check is not weakened.

**Lifecycle ownership:** the authoritative lifecycle decision is the renderer's
`projectAuthority(project)` fresh read at pre-claim and post-claim, plus the executor's lifecycle
gate immediately before the handler. Rust does not re-implement the lifecycle vocabulary; the
transactional command verifies the project exists and that the proposal, meeting and task project
ids agree. The residual risk (a compromised renderer calling the Rust command directly) is the same
for every command and is not the B3 threat model; a structural guard keeps the command reachable
only from the review/executor path.

### 4.2 Explicit write classification

- `create_task` is a write by its `create_` prefix (`writePredicate.ts:78-136`). It is gated by the
  sandbox, the review-turn policy, the lifecycle gate and the mutation authority today.
- No `apply_*` tool exists in v1. If one is added, it must be classified as a write before it is
  exposed; `apply_` is not a prefix today.

### 4.3 Canonical write authority

```ts
const effectiveArgs = { ...frozenArgs, projectId: proposal.projectId };
const authority = createSystemAuthority({
  subsystem: 'approved-proposal',
  projectId: proposal.projectId,
  tools: [proposal.toolName],           // validated === 'create_task'
  oneShot: true,
  boundArgs: effectiveArgs,             // exactly what was approved and executed
});
// The internal application id travels in TRUSTED execution context, never in model args.
await toolExecutor.execute(proposal.toolName, effectiveArgs, {
  ...context,
  projectId: proposal.projectId,
  // MEETING PROPOSALS ONLY. Mission/communication keep their existing path.
  proposalApplicationId: proposal.sourceKind === 'meeting' ? proposal.id : undefined,
});
```

- Authority is one-shot and content-bound (`mutationAuthority.ts:296-316`).
- **The proposal application id is trusted execution context, not a tool argument.** A model cannot
  set it. The `create_task` handler ignores/rejects any `proposalId` or `_proposalId` supplied in
  the model's args; only `context.proposalApplicationId` from the apply can select the proposal
  branch. This prevents a model that guesses an approved id from applying it.
- **Only a meeting proposal sets `proposalApplicationId`.** A Mission or communication proposal
  keeps its existing apply path; it must not be routed into the meeting-only `task_create` branch.
- **Create it after the claim and the post-claim revalidation, immediately before dispatch.** Never
  create it for a proposal that has not been claimed; a claim that fails leaves no usable authority.
- The executor consumes it only for an applied write; a replay is refused.
- The proposal `claim()` is the exactly-once gate; the authority is the permission half.
- No direct `task:create` from the review UI. No new authority mechanism.
- The audit `sessionId` is `meeting-proposal` (or the neutral `approved-proposal`), never
  `mission-proposal` for a meeting row (A-7).

### 4.4 Allowlist re-check before apply

`approveAndApplyProposal` must, for `sourceKind === 'meeting'`:

1. require `proposal.toolName === 'create_task'` and `proposal.actionType === 'create_task'`;
2. require the frozen args to satisfy the v1 field whitelist and the project binding;
3. require `requiresHumanApproval(proposal.toolName, args) === false`;
4. otherwise **expire** the proposal with "this proposal names an operation this release does not
   permit", check the CAS result, and execute nothing.

Rust storage is authoritative; this is the second independent check. A parity test asserts both
allowlists equal `["create_task"]`.

### 4.5 Sandbox

The executor's sandbox gate blocks every write when `aiTrustLevel === 'sandbox'`
(`toolExecutor.ts:4488-4500`), before the handler and regardless of origin. A human approval does
not bypass it.

**PROPOSED:** check the sandbox **before claim**. If sandbox mode is active, return:
"Sandbox mode blocks AI writes; switch to Supervised. Nothing was changed." The proposal remains
`pending`; no claim, no dispatch, no write. Do not weaken the sandbox gate. A test forces this path.

---

## 5. The durable proposal->task link and the atomic receipt

### 5.1 Why the metadata marker is not proof

`tasks.metadata` is written by any `task:create` (`entities.rs:855-858`) and **replaced** by
`task:update` when the key is present (`entities.rs:1151`). `EditTaskDialog` sends a bare
`metadata: { attachments }` (`EditTaskDialog.tsx:235`), which wipes it. A forged/edited marker on an
unrelated task could consume an approval and be recorded as applied without creating anything.

**PROPOSED:** the durable link is a dedicated column:

```sql
ALTER TABLE tasks ADD COLUMN created_by_proposal_id TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_proposal_link
  ON tasks(created_by_proposal_id)
  WHERE created_by_proposal_id <> '';
```

- It is written **in the same INSERT** as the task; no ordinary task edit writes it.
- It survives restart, title/assignee/date edits and metadata replacement.
- It is a Rust-internal persistence link; v1 does not expose it in the `Task` binding or UI.
- `tasks.metadata.meetingProposalId` may still be written for human provenance, but it is **never**
  read as proof of application.

### 5.2 The atomic transaction (the critical requirement)

`task_create` gains an optional internal `proposalId`. The existing `create_task` handler passes it
only when the trusted execution context carries `proposalApplicationId` (set by the apply, never by
model args). The branch runs in **one** `BEGIN IMMEDIATE` transaction on the held connection:

```text
BEGIN IMMEDIATE
  1. load the proposal; require source_kind='meeting', tool_name='create_task',
     action_type='create_task'. If status='applied' and a task with
     created_by_proposal_id=proposal.id exists, return that task as `already_applied`
     (idempotent, no insert). If status='applied' without that link, return `conflict`.
     Otherwise require status='approved'.
  2. require proposal.project_id non-empty; require taskData.projectId == it;
     require the meeting exists and meeting.project_id == it
  3. re-read the meeting raw blob; resolve source_item_key;
     verify itemTextHash, quote at source_quote_offset, field_evidence,
     and (if dueDate supplied and source_meeting_date was non-empty) source_meeting_date
     -> stale: UPDATE proposal SET status='expired', failure_reason=...
        WHERE id=? AND status='approved'; COMMIT; return { status: 'stale' }
  4. if a task with created_by_proposal_id = proposal.id exists (proposal is approved):
        UPDATE proposal SET status='applied', applied_at=?, target_type='task', target_id=?,
          result_type='task', result_id=existing.id, result_summary=existing.title
        WHERE id=? AND status='approved';
        COMMIT; return existing (no second insert)
  5. verify the final taskData matches the frozen args:
        title exactly (trimmed); description/assignee exactly (trimmed) when supplied;
        dueDate calendar day when supplied
        (the internal `proposalId` command parameter and any model-supplied
         `proposalId`/`_proposalId` are excluded from the comparison and from the task fields)
     -> mismatch: ROLLBACK; return { status: 'field_mismatch' }
  6. INSERT the task with created_by_proposal_id = proposal.id
  7. UPDATE proposal SET status='applied', applied_at=?, target_type='task', target_id=?,
       result_type='task', result_id=?, result_summary=?
     WHERE id=? AND status='approved'
  8. if the UPDATE affected 0 rows: ROLLBACK; return { status: 'conflict' }
COMMIT
return the task + receipt
```

**Why this is atomic:** the task INSERT and the proposal receipt UPDATE are one SQLite transaction.
A crash before COMMIT leaves neither; a crash after COMMIT leaves both. `with_transaction`
(`database.rs:3008-3027`) already issues `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`; the command must
use the held `conn` and must **never** call `database::execute` again inside it (mutex deadlock).
The `UNIQUE` partial index on `created_by_proposal_id` is a second guard against a duplicate insert.

**Why the final revalidation is inside the transaction:** `BEGIN IMMEDIATE` takes SQLite's write
lock, so a concurrent `meeting_minutes_update` serialises before or after the transaction. The
source cannot change between the final check and the task INSERT. This is stronger than a
renderer-side revalidation alone.

**Implementation shape (PROPOSED):** extract the existing `task_create` INSERT and sort-order lookup
into a helper that takes `&Connection`; the non-proposal path keeps its current behaviour, and the
proposal-bound branch uses the same helper on the held connection. Do **not** call the existing
`database::execute` / `database::get_connection` helpers inside the transaction: they take the global
mutex and deadlock (the same class as the communications re-seen-message hang). The callback must
**never panic**; return `Err` so the explicit `ROLLBACK` runs. A panic that unwinds past the
transaction boundary is not a rollback guarantee the contract may rely on.

**Source freshness proof:** if a `dueDate` is supplied, `source_meeting_date` was non-empty, and the
meeting day differs, the command expires the proposal instead of creating the task. If the item hash,
quote, or a source field actually used by the frozen proposal changed — a supplied `assignee`
evidence from `actionBy`, or a supplied `dueDate` evidence from `dateRequired` — it expires with the
specific reason. A proposal with no due date, or an absolute due date, can survive a meeting-date
change; an unused `actionBy`/`dateRequired` change does not independently invalidate an unrelated
proposal. A changed value is never promoted into the frozen arguments.

**Failed persistence of the receipt:** if the proposal UPDATE fails, the whole transaction rolls
back, so the task is not created. A failed commit leaves neither. This is the answer to F-7: the
receipt is the same CAS as the status transition, not a second write.

### 5.3 What if the atomic branch is not implemented?

If the owner rejects **B3-O14** or the transactional command cannot be built in the existing
`task_create` command, the precise gap is:

- the task INSERT and the proposal receipt are two separate IPC/DB operations;
- a crash between them leaves a task with no receipt, or a receipt with no task;
- a writable metadata marker is not proof, so recovery cannot distinguish "written" from
  "not written";
- the only safe behaviour is an explicit **uncertain** state (`approved` + dispatched, no link) with
  **no automatic retry** and manual reconciliation.

That is a weaker guarantee, and this package does not claim it meets the no-duplicate/no-uncertain
standard. The owner must choose the atomic link or accept the weaker contract.

---

## 6. State model and recovery semantics

The stored vocabulary is unchanged: **`pending | approved | applied | denied | failed | expired`**
(`database.rs:2223`; `proposals.rs:71`). `superseded` and `needs_review` are outcomes, not statuses.

Two additive fields carry the recovery facts:

- `dispatch_started_at INTEGER` (nullable): set immediately before the executor call;
- the task link (`tasks.created_by_proposal_id`) and `result_type` / `result_id` / `result_summary`.

### 6.1 State table

| State | Durable evidence | Meaning | Safe to retry? | User-visible |
|---|---|---|---|---|
| **Not started** | `status='pending'`, no dispatch, no link | awaiting a human decision | n/a | Approve / Decline |
| **Claimed, not dispatched** | `status='approved'`, `dispatch_started_at IS NULL`, no link | a claim was taken, no execution started | Yes, after recovery marks it failed with a truthful reason; a **fresh** approval creates a new occurrence | "The approval was interrupted before anything was written. Retry?" |
| **Dispatched, no confirmed result** | `status='approved'`, `dispatch_started_at NOT NULL`, no link | the executor was invoked; the transaction did not commit | Yes **only** if the link is absent after a fresh read and the proposal is otherwise healthy; a fresh human approval is required. If the link is present, it is not this state | "The result was not confirmed. Check the project; a retry needs a fresh approval." |
| **Task created, receipt not recorded** | `status='approved'`, link exists | only possible from a non-atomic/legacy path; the task is proven by the link | **No re-execution.** Recovery marks applied from the link and records the receipt | "A task exists (id X); the receipt was reconstructed." |
| **Confirmed applied** | `status='applied'`, `result_type='task'`, `result_id`, link | the task was created and the receipt committed | No | "Created task X" (read back) |
| **Confirmed failed, no task** | `status='failed'`, `result_type=''`, no link | a proven not-applied failure (refusal, duplicate title, pre-dispatch cancellation) | Yes, if original and occurrence empty; a **fresh** approval creates a new occurrence | The executor's reason + "Nothing was changed." |
| **Already represented** | `status='failed'`, `result_type='existing'`, `result_id` names the existing task, no link | not created; an unrelated existing task blocks it | No | "Not created - already represented by task X" |
| **Unconfirmed** | `status='failed'`, `result_type='unconfirmed'`, no link | a non-atomic path cannot prove whether a write happened | **No automatic retry; no retry at all until a human proves no task exists** | "Uncertain - inspect the project. Do not retry automatically." |
| **Denied** | `status='denied'` | a human declined; nothing written | No (a new proposal needs a new anchor or a new owner decision) | "Declined" |
| **Expired** | `status='expired'`, reason | the source/project/target no longer permits it | Re-raise only with the expired row id, after the cause is fixed | The reason + "Re-extract after fixing it." |
| **Superseded (history)** | `status='expired'`, reason "superseded..." | a newer value for the same anchor replaced it | No; the new row is actionable | "Superseded by newer information." |

### 6.2 What is durable, reconstructable, safe

- **Durable:** status, timestamps, `dispatch_started_at`, `occurrence_id`, `result_*`, the task link,
  the frozen args, the evidence, the meeting/item snapshot.
- **Reconstructable:** the approved fields from `tool_args`; the task from `result_id`/link; the
  source quote from the stored evidence even if the meeting changed.
- **Safe to retry:** only a proven not-applied original failure with no link and no ambiguous
  dispatch, with a fresh human approval. Never an `applied`, `denied`, `unconfirmed`, retry row, or
  a row whose link proves a task.
- **Manual reconciliation:** link exists but status is approved/failed; the proposal row is missing
  while a linked task exists (orphan link); unreadable DB after a dispatch; a link whose task
  project/title no longer matches (the task is still the receipt; report "edited since").
- **User intervention:** ambiguous source, frozen project, conflicting structured fields, a retry
  that cannot prove no link, a terminal `unconfirmed` row, or a linked task that was later deleted
  (the proposal remains applied; the deletion is a later act, not a reason to re-create).

### 6.3 No title matching for proof

Recovery never uses "a task with this title in this project". The link is the proof. A task edited
after creation is still the task the proposal created; the card says "applied; the task has been
edited since" and shows the current title/assignee/date. A title match on an unrelated task is not a
receipt.

---

## 7. Apply algorithm (authoritative sequence)

`approveAndApplyProposal(proposalId, options?: { cancellation?: CancellationToken })`

1. Read the proposal. Missing -> `missing`. Status not `pending` -> return its actual status; no
   execution. If it is `approved` and a task with `created_by_proposal_id = proposal.id` exists,
   reconcile it to `applied` from the link (with the receipt) and return applied; do not claim,
   dispatch or execute.
2. For a meeting proposal: allowlist/field/project re-check (section 4.4); sandbox pre-check
   (section 4.5); cancellation pre-check.
3. **Pre-claim revalidation** (`revalidateProposal`, meeting branch):
   - project exists and `canApplyMutation`;
   - meeting exists; project matches;
   - the stored saved token/locator resolves to exactly one raw item; item hash matches; quote at
     offset; field evidence matches; meeting date snapshot if date-bearing;
   - a link for this proposal exists on a `pending` row -> refuse before claim ("a task already
     claims this proposal; inspect it"); on an `approved` row step 1 already reconciled it;
   - stale -> `expire` with the reason; **check the CAS**; no claim;
   - unreadable -> refuse before claim, leave `pending`; no state invented from a failed read.
4. If cancelled before claim -> return `cancelled`; status stays `pending`.
5. `claim()` (CAS `pending -> approved`). If false -> re-read and return the actual status
   (`approved`/`expired`/`denied`/`applied`); no execution. Never say "already approved" if the
   re-read says otherwise.
6. **Post-claim revalidation**, fresh. Stale -> `expire` (check CAS). Unreadable -> `markFailed`
   with `result_type=''` and "could not re-read the source; nothing was written" (check CAS); the
   user can retry with a fresh approval after fixing the read.
7. **Dispatch marker:** `UPDATE ... SET dispatch_started_at=? WHERE id=? AND status='approved' AND
   dispatch_started_at IS NULL`; if 0, re-read; do not execute.
8. Cancellation check immediately before execution. If cancelled -> `markFailed` with
   `result_type=''` and "cancelled before execution - nothing was changed"; check CAS.
9. Execute the frozen action through `toolExecutor.execute` with the one-shot authority, the
   `meeting-proposal` session id and the cancellation token. The handler:
   - resolves the project (second check);
   - applies its normal date/status normalisation and duplicate-title check;
   - if the proposal is `sourceKind='meeting'` and `context.proposalApplicationId` is set, calls
     `task:create` with `proposalId`; any model-supplied `proposalId`/`_proposalId` in the args is
     ignored and stripped. A Mission/communication proposal never sets the context id;
   - the Rust command runs the atomic transaction (section 5.2) and returns the task + receipt;
   - the handler returns `metadata.createdId` and `metadata.proposalReceipt`.
10. If the executor **throws** or the command returns an error -> `classifyAfterThrow(proposalId)`:
    - re-read the proposal and the task link;
    - `applied` + link -> report **applied** ("the write landed; confirmation was interrupted"); do
      not mark failed;
    - `approved` + link -> inconsistent; report **uncertain**; no retry; manual reconciliation;
    - `approved` + no link -> a proven non-commit (the link is the atomic evidence); `markFailed`
      with `result_type=''`; check CAS; report "not applied - nothing was changed"; offer a fresh
      retry;
    - `failed`/`expired`/`denied` -> report the actual status;
    - unreadable -> report **uncertain**; no retry; leave for reconciliation.
11. If `wasApplied(result)` is false:
    - if the handler's receipt/status says `stale`/`expired`, or a re-read shows `expired`, report
      the expiry reason. Do **not** call `markFailed` (the transaction already expired the row);
    - if metadata has `skipped`/`existingId` (title collision): `markFailed` with
      `result_type='existing'`, `result_id=existingId`, `result_summary=existing title`, reason
      "not created - already represented by task X"; check CAS; no link; no success line;
    - otherwise: `markFailed` with `result_type=''` and the executor's reason; check CAS; report
      "Nothing was changed."; no success line.
12. If `wasApplied` is true:
    - read the created row back by `metadata.createdId` (or the receipt's `result_id`);
    - verify id, project, link, and each field the proposal supplied (title always; assignee and
      due-date **day** where supplied);
    - the proposal is already `applied` from the transaction; a read-back mismatch is reported as
      **"applied; the created task differs from the approved values (field X); inspect it"** and the
      actual title is shown from the row. It is **not** changed to `failed`, because the task exists
      and the link/receipt are proven. `result_summary` holds the read-back title, so the difference
      is visible without a new status;
    - if the read-back fails (IPC/DB), report "a task was created (id X); it could not be read back"
      and keep `applied` (the transaction proved creation). The UI does not claim field confirmation.
13. Write one `atlas_activity` receipt event (applied / failed / already represented) with the
    proposal id and the result id. No decision text.
14. Return `{ ok, status, message, resultType, resultId, resultSummary }`.

**Read-back normalisation:** `create_task` may normalise a status to the register default, convert
an ISO date to end-of-day epoch ms, and default the priority. v1 supplies no status/priority; the
due-date comparison is on the **local calendar day** (`toIsoDate`), not raw ms; title and assignee
are compared trimmed and exactly.

---

## 8. CAS outcomes

Every transition result is checked. A false result is a state to re-read, never a state to report.

| Transition | SQL condition | False result handling |
|---|---|---|
| `expire` | `status = <expected>`: `pending` for a pre-claim stale/lifecycle expiry; `approved` for a post-claim one | Re-read; report the actual status. If `applied`, report applied; if `denied`, denied; if missing, missing. Never say "expired". **Do not expire an `approved` row from a pre-claim path.** |
| `claim` | `pending -> approved` | Re-read; report `approved` / `expired` / `denied` / `applied` as found. |
| `dispatch_started_at` | `status='approved' AND dispatch_started_at IS NULL` | Re-read; do not execute; report the actual state. |
| `markApplied` (generic path only) | `approved -> applied` | Re-read; if `applied` and the receipt matches, treat as applied; otherwise report uncertain and leave for reconciliation. |
| `markFailed` | `approved -> failed` | Re-read; if terminal, report it; if still `approved`, report "the failure was not recorded; the action is claimed but not confirmed" and leave for reconciliation. |
| Atomic `applied` update | `approved -> applied` in the task transaction | If 0 rows, **rollback the task insert**; return `conflict`; re-read and report. |

The existing `atlas_proposal_expire` command takes only an id; the implementation must add an
`expectedStatus` (or an equivalent expected-status CAS) so a pre-claim `pending` expiry cannot
expire another actor's `approved` claim. This is a P-7 extension, not a new status.

For the meeting path, the atomic command's `applied` update **is** the receipt; the TS does not call
`markApplied` again. For Mission/communication rows, P-7 applies the same result-checking discipline.

---

## 9. Failure, crash and retry

### 9.1 Executor throws before writing

- The task transaction did not commit; no link.
- `classifyAfterThrow` sees `approved` + no link -> marks `failed` with `result_type=''`.
- Retry is allowed as an original failed not-applied proposal, with a fresh approval.
- If `markFailed` fails, leave `approved`; reconciliation owns it; the UI says the failure was not
  recorded.

### 9.2 Executor writes and then throws

- The task transaction committed; the proposal is `applied` with the link and receipt.
- `classifyAfterThrow` re-reads and reports **applied**, not failed. The user sees the task.
- No retry.

### 9.3 Crash before dispatch

- `approved`, `dispatch_started_at` null, no link.
- On the next review load, reconciliation marks `failed` with `result_type=''` and "the approval was
  interrupted before execution; nothing was changed".
- The UI offers a fresh retry (new occurrence, new human approval). The old "re-extract" advice is
  removed: re-extraction would see the terminal row and say "already attempted".

**Crash after the dispatch marker, before the task transaction commits:** `approved`,
`dispatch_started_at` set, no link. Reconciliation first performs a fresh link read:
- link absent -> the atomic transaction did not commit; mark `failed` with `result_type=''` and
  "the transaction did not commit; no task exists"; a fresh retry is allowed;
- link present -> the transaction committed; reconcile to `applied` (section 9.4);
- the read is unreliable -> leave `approved` and report **uncertain**; no retry.
This is the one case where the dispatch marker and the link together distinguish "not committed"
from "committed"; the link, not a title, is the proof.

### 9.4 Crash after canonical write but before receipt

- **Atomic path:** impossible; the task and receipt committed together.
- **Non-atomic/legacy path:** `approved` + link + no `applied` receipt. Reconciliation marks applied
  from the link and records `result_type='task'`, `result_id`, `result_summary`; it does **not**
  re-execute. The UI says "a task exists; the receipt was reconstructed".
- If the link itself is missing and the path is non-atomic, the state is `unconfirmed`; no retry
  until a human proves no task exists.

### 9.5 Manual retry after an uncertain outcome

- Retry is a **new proposal**, never a status reversal.
- Allowed only when:
  1. the old proposal is `failed`;
  2. `occurrence_id` is empty (it is an original, not itself a retry);
  3. `result_type === ''` (a proven not-applied failure);
  4. **no task link exists** for the old proposal;
  5. the user gives a **fresh approval** to the new proposal.
- A `failed` row with `result_type='unconfirmed'` or `'existing'` or a link is **not retryable**.
- A retry row is **not itself retryable**. The chain is bounded at one retry per original.
- The Retry action creates the new pending row by **copying** the failed row's frozen args, evidence,
  certainty and source identity, with `occurrence_id = failed row id`. It does **not** re-run
  extraction and does not let the model rewrite the values; the user then approves the copy.
- A retry after `expired` is not a button: fix the cause and re-extract; the upsert re-raises only
  with the expired row id.
- No automatic retry exists anywhere: not in the loop, the watcher, recovery, JARVIS or a Playbook.

### 9.6 Edited task titles and metadata

- The link is immutable; editing the task title/assignee/date/metadata does not change it.
- The proposal remains `applied`; the receipt names the task id.
- The card compares the current row with the frozen values and says "applied; the task has been
  edited since" when they differ. It does not mark the proposal failed and does not re-apply.
- `tasks.metadata` may be replaced by an editor; that does not affect the link or the receipt.

### 9.7 Concurrent apply attempts

- `claim()` is the CAS: one wins; the other re-reads and reports the actual status.
- The atomic command re-checks `status='approved'` in the UPDATE; 0 rows -> rollback, no task.
- `UNIQUE(tasks.created_by_proposal_id)` refuses a second insert even if the status check were
  bypassed.
- An in-process `Set<proposalId>` of in-flight applies prevents the same window from issuing two
  applies; it is an optimisation, not the guarantee.

### 9.8 Cancellation

- Before claim -> `pending`; no write.
- After claim, before dispatch -> `failed` with `result_type=''`; "cancelled before execution -
  nothing was changed"; retryable with a new occurrence and fresh approval.
- After dispatch, before the handler's write -> the executor's cancellation check before the handler
  refuses; `failed` with `result_type=''`; no link.
- Once the task transaction has started, it is allowed to settle (a committed write is never
  interrupted); the apply reports the result.
- Applied items are not rolled back. Unattempted items stay `pending`.

### 9.9 Stale meeting source

The final revalidation runs inside the task transaction under `BEGIN IMMEDIATE` (section 5.2). A
concurrent meeting update serialises before or after; it cannot interleave between the check and the
INSERT. If the item/quote changed, or a source field actually used by the frozen proposal changed
(a supplied `assignee`/`dueDate` evidence mismatch), or a due date that depends on the meeting date
sees a changed meeting day, the command expires the proposal in the same transaction and creates no
task. A change to an unused `actionBy`/`dateRequired` does not independently invalidate the
proposal. This is stronger than a renderer-only check and is the answer to the stale-source race.

### 9.10 Failed persistence of result receipts

- Atomic path: the receipt UPDATE and the task INSERT are one transaction. A failure rolls back both.
  There is no "task without receipt".
- If the COMMIT itself fails, the transaction is **not** treated as applied. Roll back / reopen the
  connection, then re-read the proposal and the link: `applied` + link -> report applied;
  `approved` + no link -> report not applied; unreadable -> report uncertain. **Never auto-retry.**
  SQLite's atomic commit means the task and receipt are both-or-neither; the re-read proves which.
- Generic path: a failed `markApplied` after a real write is **not** silent; the row remains
  `approved` with no receipt, and reconciliation reports "written but unconfirmed" with the known
  row id if it can prove the write; otherwise `unconfirmed`, no retry.

---

## 10. Compatibility

**Existing vs proposed commands:**

| Command | Status |
|---|---|
| `atlas_proposal_create` / `list` / `claim` / `mark_applied` / `mark_failed` / `deny` / `expire` | **Existing**; used unchanged except the optional `result_*` parameters on `mark_applied`/`mark_failed`. |
| `task_create` / `task_get` | **Existing**; `task_create` gains an optional `proposalId` branch. |
| `atlas_meeting_proposal_upsert` | **PROPOSED** (ADR-02; not implemented). |
| `atlas_meeting_proposal_list` / a `sourceMeetingId` filter on `atlas_proposal_list` | **PROPOSED** (ADR-02 §12). |
| `atlas_proposal_mark_dispatched` (or the dispatch marker inside the apply command) | **PROPOSED**; the fact is `dispatch_started_at`. |
| `reconcileMeetingProposals` | **PROPOSED** renderer function; uses the existing list/mark commands. |

| Area | Change |
|---|---|
| `atlas_action_proposals` | Additive meeting/evidence/receipt columns; no status change. |
| `tasks` | Additive `created_by_proposal_id` + UNIQUE partial index; no existing column changes. |
| `task_create` | Optional `proposalId` branch: one transaction for the task insert + proposal receipt; existing callers unchanged. |
| `atlas_proposal_mark_applied` / `mark_failed` | Optional `resultType`/`resultId`/`resultSummary`; defaults preserve existing callers. The meeting path uses the atomic command, not a second mark. |
| `approveAndApplyProposal` | Meeting branch: allowlist, sandbox pre-check, pre/post revalidation, dispatch marker, CAS checks, atomic receipt, throw/crash classification, no bulk. |
| `revalidateProposal` | Meeting branch before the Mission default. |
| `describeProposal` | Meeting label branch. |
| `correlationId` | `meeting:<meetingId>` for meeting rows. |
| `create_task` | No global duplicate-rule change; the handler already returns `metadata.createdId`. |
| `humanApproval` | **No change**; the allowlist test relies on `create_task` not being gated. |
| `writePredicate` | No `apply_` in v1; add it only with a future apply tool (P-4). |
| `ProjectIntelligencePanel` | Unchanged; meeting surface separate. |
| `assistantSituation` | Unchanged; meeting proposals remain excluded in v1. |
| JARVIS / loop / Playbook / Telegram / API | No meeting apply tool, no whitelist entry, no writer; structural guard. |
| Hand-over | No decision section; task rows already appear. |
| Backup/restore | Additive columns/indexes; derived coverage; drill asserts the link and the proposal chain. |

---

## 11. Acceptance criteria

1. **Per-item:** each proposal has its own approve/decline; no "approve selected"; no batch endpoint,
   transaction or status.
2. **No pre-approval mutation:** extraction + review leaves canonical table counts unchanged against
   a real SQLite file.
3. **Authority:** every apply carries a one-shot `createSystemAuthority` bound to the frozen args; a
   wrong tool/args/project or a replay is refused.
4. **Allowlist:** a proposal naming anything other than `create_task` is refused at storage and
   expired before apply; no allowed tool is in `GATED_APPROVAL_TOOLS`; the test fails if one is.
5. **High-impact truth:** `originRequiresHumanApproval('approved-proposal') === false` is pinned;
   `requiresHumanApproval` is false for every allowlisted tool.
6. **Lifecycle:** frozen/closed/unknown, deleted meeting, moved meeting, changed item, missing quote,
   a changed source field actually used by the frozen proposal (supplied `assignee`/`dueDate`
   evidence), a meeting-date change where a supplied due date depends on that date -> expire, no
   write. An unused `actionBy`/`dateRequired` change does not independently expire the proposal.
7. **Atomic receipt:** a task INSERT and the proposal `applied` receipt commit together; a fault
   injected at the receipt write leaves no task; a crash after commit leaves both.
8. **Idempotency:** applying the same proposal twice yields one task; the second reports
   "already applied"; the link is found and matches; a thrown handler leaves `applied` if the write
   committed, or `failed` with no task if it did not; never a duplicate.
9. **Recovery:** a simulated crash before dispatch -> failed/no-write + safe retry; after commit ->
   applied from the link; concurrent apply -> one winner; no title matching.
10. **Edited task:** title/assignee/date/metadata edits do not change the link or the receipt; the
    card says "edited since"; no failure, no re-apply.
11. **Retry:** only an original failed `result_type=''` with no link can be re-raised once, with a
    fresh approval; a retry row is not retryable; an unconfirmed/existing/applied row is not.
12. **Cancellation:** before claim -> pending; after claim before dispatch -> failed/no-write;
    dispatched -> settles; no rollback of applied items.
13. **Sandbox:** a sandbox-mode apply refuses before claim, leaves the proposal pending and tells the
    user to switch to Supervised; the sandbox gate is not weakened.
14. **Receipts:** the success line shows the created id and read-back title; a refusal shows its
    message and `Nothing was changed.`; `approved` is never shown as success; an uncertain result is
    labelled uncertain.
15. **Project isolation:** the five project bindings agree; a mismatch never writes.
16. **Native:** a built binary creates one task from one meeting proposal, shows the receipt,
    survives a restart, refuses a frozen project, and shows no success for a refusal.
17. **Internal id:** a model-supplied `proposalId`/`_proposalId` in `create_task` args selects no
    proposal branch and reaches no task field; only `context.proposalApplicationId` set by
    `approveAndApplyProposal` can select it.

---

## 12. Owner decisions required

1. Confirm `create_task` only (no `update_task`) in v1.
2. Confirm no edit-before-approve and **no bulk approval** in v1.
3. Confirm the allowlist and the explicit statement that `approved-proposal` bypasses the
   high-impact card.
4. Confirm the durable `tasks.created_by_proposal_id` link and the atomic task+receipt transaction
   (B3-O14).
5. Confirm one manual retry per **original** failed not-applied proposal with no link, and that a
   retry row is not itself retryable (B3-O16).
6. Confirm the honest `create_task` title-collision behaviour and no global rule change.
7. Confirm the `result_*` receipt vocabulary: `''`, `'task'`, `'existing'`, `'unconfirmed'`.
8. Confirm the meeting-date expiry rule (B3-O15).
