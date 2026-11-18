# ADR-03 — Review and Apply Contract

> **STATUS: PROPOSED — NOT APPROVED.**
> This ADR defines how a meeting proposal is reviewed, approved, applied, refused and retried. It
> does not implement the UI, the tool, or the state changes.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`
> Related: [`ADR-01`](ADR-01-decision-model.md), [`ADR-02`](ADR-02-meeting-proposal-identity.md),
> [`D-01-D-07-validation-matrix.md`](D-01-D-07-validation-matrix.md).

---

## 1. Context

B3 must not repeat the repository's most expensive failure: **a model-authored action that is
announced as applied when nothing was written** (the Ölgerðin and RFI-1024 incidents), or the
second-writer problem where a parallel path bypasses the one executor.

The existing infrastructure already answers most of the questions:

- durable proposals with frozen arguments (`atlas_action_proposals`);
- a compare-and-swap `claim()` (`pending → approved`);
- a one-shot, content-bound `createSystemAuthority`;
- the one `toolExecutor` for every canonical write;
- `wasApplied()` to distinguish a refused write from an applied one;
- `entity_links` for provenance;
- `create_artifact_tasks` and `apply_workflow_proposals` for per-item results and partial failure;
- `humanApproval` for high-impact operations (delete, filesystem, publish, non-preview sync).

What is missing is a **meeting-specific decision** about review granularity and a contract for the
states, receipts, stale handling and recovery. This ADR chooses:

- **A. Whole-meeting approval** — one approve button for every proposal from the meeting.
- **B. Per-kind approval** — approve all tasks, then all risks, etc.
- **C. Per-item approval with optional bulk selection** — each proposal is its own decision;
  "approve selected"/"approve all safe" is a convenience loop over the same per-item path.

The recommendation is **C**.

---

## 2. Evidence

### 2.1 The durable proposal lifecycle is per-row

`atlas_action_proposals` stores one row per proposed action, with `tool_args` frozen at creation
(`database.rs:2211-2236`). The lifecycle commands are per-id CAS transitions:

| Transition | SQL guard | Source |
|---|---|---|
| pending → approved | `WHERE id=? AND status='pending'` | `proposals.rs:296-304` |
| approved → applied | `WHERE id=? AND status='approved'` | `proposals.rs:307-315` |
| approved → failed | `WHERE id=? AND status='approved'` | `proposals.rs:318-326` |
| pending → denied | `WHERE id=? AND status='pending'` | `proposals.rs:329-336` |
| pending/approved → expired | `WHERE id=? AND status IN ('pending','approved')` | `proposals.rs:359-367` |

There is **no batch transition**. A whole-meeting or per-kind approval would have to invent one, and
would have to decide what "approved" means when one of twelve actions is stale, one is a duplicate,
and one fails at the executor.

### 2.2 The apply path is already exactly-once per proposal

`approveAndApplyProposal` (`actionProposals.ts:265-385`):

1. revalidates the proposal (`revalidateProposal`);
2. `claim()` — the CAS that makes a double-click/reload/retry unable to execute twice;
3. parses the frozen `toolArgs`;
4. calls `toolExecutor.execute()` with `createSystemAuthority({ subsystem: 'mission-proposal',
   projectId, tools: [toolName], oneShot: true, boundArgs: args })`;
5. checks `wasApplied(result)`;
6. `markApplied` or `markFailed`;
7. records an Activity line.

The authority is non-forgeable and bound to the exact arguments
(`mutationAuthority.ts:296-316`). This is the model to reuse, not a new approval system.

### 2.3 `humanApproval` is a different gate

`humanApproval.ts` gates **high-impact** operations by name: `delete_*`, `folder_delete`,
`folder_write_file`, `folder_create_directory`, `publish_artifact`, and `sync_calendar` only when
`preview: false` (`humanApproval.ts:65-78, 118-127, 180-209`). It produces an `ApprovalCard`, a
durable `agent_approvals` row, and a one-shot grant.

A `create_task` is **not** in that set. Using the high-impact card for every meeting task would:

- train the user to click through a security card for ordinary work;
- require a second durable approval record beside the proposal;
- not change the fact that the proposal itself needs a review decision.

**Decision:** meeting proposals use the **proposal review** decision point
(`pending → approved/denied`), not the high-impact `ApprovalCard`. If a future B3 kind maps to a
gated tool, the executor's existing high-impact gate still applies as a second, legitimate step; it
must not be bypassed.

### 2.4 Existing per-item result patterns

- `create_artifact_tasks` (`toolExecutor.ts:7134-7262`) returns `created`, `alreadyExists`,
  `failed`, `notApplied`; it writes `entity_links` from the source action to the created row and
  reads the created row back.
- `apply_workflow_proposals` (`toolExecutor.ts:9067-9335`) applies per item, reports
  `applied/already_applied/failed`, and returns `notApplied` when nothing was applied.
- `ProjectIntelligencePanel` (`components/communications/ProjectIntelligencePanel.tsx`) renders one
  card per communication proposal with `approveAndApplyProposal` / `denyProposal`; the per-item
  pattern is already the user-facing precedent.

### 2.5 Existing defects that the contract must not inherit

- **V-05 (stuck `approved`)**: if the process dies after `claim()` and before `markApplied`, the row
  stays `approved` forever. No boot/reload reconciliation exists (`actionProposals.ts:279-353`;
  `proposals.rs:296-304`). A B3 apply contract that claims "exactly once" must also handle "claimed
  but never confirmed".
- **V-07 (terminal duplicate)**: `INSERT OR IGNORE` returns an existing row for the same dedupe key;
  a terminal row can make a new decision point look like a pending proposal. The apply path must
  compare status and key, not just take the returned id.
- **V-11 (tool classification)**: `apply_meeting_proposals` is not classified as a write by
  `writePredicate` unless it is named in `PREFIXLESS_WRITES`; only `apply_workflow_proposals` is
  listed (`writePredicate.ts:46-76`). A new apply tool must be deliberately classified, and
  `extract_meeting_proposals` must be a named read.
- **D-06 (direct task:create)**: `MeetingIntelligence.createTaskFromActionItem`
  (`MeetingIntelligence.tsx:295-307`) and `MeetingMinutesDialog.createItemTask`
  (`MeetingMinutesDialog.tsx:453-470`) call `task:create` directly. B3 must not become a fourth
  path; these are redirected or retired.
- **D-04 (`assignedTo` vs `assignee`)**: the dialog's `createTaskFromAtlas` sends `assignedTo`
  (`MeetingMinutesDialog.tsx:439-445`); Rust reads `assignee` (`entities.rs:777-780`). The owner is
  silently dropped.

---

## 3. Options

### Option A — Whole-meeting approval

One "Approve all" for every proposal from the meeting.

**Pros:** one click; simple.

**Cons:**

- no batch transition exists; a new transaction or a loop would be required;
- one approval would cover actions with different kinds, targets, evidence and risk;
- partial failure is the normal case (one stale, one duplicate, one transport error); reporting it
  as "approved" is dishonest;
- a user cannot decline one bad action and keep the rest without editing the approval;
- a stale item would block or contaminate the whole set;
- it violates the existing one-proposal/one-claim/one-apply invariant.

**Verdict:** rejected.

### Option B — Per-kind approval

Approve all tasks, then all risks, etc.

**Pros:** fewer clicks than per-item; a kind is a coherent unit.

**Cons:**

- still needs a new grouping identity and a batch claim/apply;
- one kind can contain both safe and unsafe items (a create task and a task re-date), so the user
  approves consequences they did not see;
- partial failure inside a kind has the same reporting problem as A;
- the proposal table has no kind-level approval row, so the group decision is not durable;
- "approve all tasks" is not a decision the user actually made about each task.

**Verdict:** rejected.

### Option C — Per-item approval with optional bulk selection

Each proposal is approved/declined individually. The UI may offer "Approve selected" / "Approve all
safe" as a **client-side loop** over the same per-item call.

**Pros:**

- matches the existing per-row CAS/claim/apply exactly;
- each item has its own authority, evidence, target and receipt;
- partial failure is reported per item; applied items are not rolled back;
- stale/duplicate/failed items are isolated;
- the user can see and decline one item;
- bulk selection is a convenience, not a second transaction;
- reuses `approveAndApplyProposal`, `createSystemAuthority`, `wasApplied`, `entity_links` and the
  existing card pattern.

**Cons:** more clicks; the UI must make the bulk option honest (it is N decisions, not one).

**Verdict:** recommended.

### 3.1 Tradeoffs

| Axis | Whole-meeting (A) | Per-kind (B) | Per-item + bulk (C) |
|---|---|---|---|
| Decision granularity | one decision for N actions | one per kind | one per action |
| Durable state | needs a new batch record | needs a new group record | existing per-row status |
| Partial failure | hidden in one approval | hidden inside a kind | reported per item |
| Stale/duplicate item | contaminates the whole set | contaminates the kind | isolated |
| User sees each consequence | no | partly | yes |
| Clicks | lowest | medium | highest (bulk reduces) |
| Reuse of `claim()`/apply | requires a new batch CAS | requires a new group CAS | exact reuse |
| Honesty | poor | medium | high |

Bulk selection is a **UI convenience over C**, not a fourth option: it issues N per-item decisions
and shows N receipts.

---

## 4. Recommended decision (PROPOSED)

> **Adopt Option C: per-item approval, with optional bulk selection implemented as a loop over the
> same per-item path. Use the durable proposal lifecycle and the one executor. Do not add a batch
> approval, a batch transaction, or a second write-authority mechanism.**

### 4.1 State model

The proposal vocabulary actually stored is
`pending | approved | applied | denied | failed | expired` (`database.rs:2223`;
`AtlasActionProposal` binding). The discovery document's `rejected` is a naming error; the stored
value is **`denied`**.

| Mission state | Durable state | Exists today? | Notes |
|---|---|---|---|
| **Extracted** | none (transient candidate) | No | The extractor returns candidates; only validated proposals are persisted. A separate `extracted` row would be a second store. |
| **Proposed** | `pending` | Yes | Created by `atlas_proposal_create`. |
| **Reviewed** | none (UI-only) | No | "Reviewed" is the human act of approving or declining; it is not a durable state. Persisting it would add a status with no consequence and a second place to drift. |
| **Approved** | `approved` | Yes | Set by `claim()`; immediately followed by execution. |
| **Rejected** | `denied` | Yes | `atlas_proposal_deny`. |
| **Applied** | `applied` | Yes | Only after `wasApplied()` and a read-back; never from the request. |
| **Failed** | `failed` + `failure_reason` | Yes | Terminal in the current schema. A retry is a new proposal, not a status reversal. |
| **Expired** | `expired` + reason | Yes | Stale source, project frozen, target gone, already true. |
| **Applying / claimed-but-unconfirmed** | `approved` with `approved_at` and no `applied_at`/`failed_at` | **No recovery** | V-05. Add a reconciliation rule (below) or a `claimed_at`/`applying` state. |

**Recommended new state:** none. Use `approved_at` as the claim timestamp and add a **recovery
reconciliation** for an `approved` row that is older than a bounded window and has no
`applied_at`/`failed_at`. If a new explicit `applying` state is preferred, it must be added to the
SQL CAS and the binding; that is a schema-visible change and should be decided with V-05.

### 4.2 Transitions

```
extracted (transient)
   │ validate + dedupe
   ▼
pending ──claim──► approved ──execute + wasApplied──► applied
   │                  │
   │                  ├── error / refused ──► failed
   │                  └── revalidation fails ──► expired
   ├── user declines ──► denied
   └── stale/frozen/meeting changed ──► expired
```

- `claim()` is the only `pending → approved` transition; a second click/reload gets `false` and
  reports "already approved".
- `applied` is written only after the executor returns and `wasApplied(result)` is true and the
  created/updated row is read back.
- `failed` carries the executor's reason; it is not a silent `applied`.
- `expired` carries a truthful reason (`the source meeting changed`, `the project is frozen`,
  `the target no longer exists`, `already true`).
- `denied` is a human decision; it is not "failed".

### 4.3 Per-proposal authority

For each item:

```ts
const authority = createSystemAuthority({
  subsystem: 'approved-proposal',       // the existing one
  projectId: proposal.projectId,
  tools: [proposal.toolName],
  oneShot: true,
  boundArgs: args,                       // the frozen tool_args
});
```

This is the same object used by `approveAndApplyProposal` (`actionProposals.ts:294-319`). The
executor checks:

- the project lifecycle fresh (`projectAuthority` / `blockMutationForProjectId`);
- the mutation authority (tool + project + bound args);
- the sandbox / review-turn policy (the apply is an app-owned approved action, not a model turn);
- the high-impact gate if the tool is in the gated set (none of the B3 kinds should be);
- cancellation, immediately before the write;
- the handler's own target resolution / duplicate detection / read-back.

**No new authority mechanism.** No direct `task:create` / `decision:create` from the apply UI.

### 4.4 Project isolation

For every item, all of the following must agree:

1. `proposal.projectId`;
2. the meeting's `projectId` (re-read at apply);
3. the target row's project (for update kinds);
4. the `createSystemAuthority` project.

A mismatch is `expired`, never applied. A meeting with an empty project is not eligible for
extraction (no project-bound proposal). A project that became frozen/closed after extraction is
`expired` with its own reason.

### 4.5 Idempotent apply

The exactly-once guarantee has two layers:

1. **Proposal claim** — `pending → approved` CAS; one execution per proposal.
2. **Created-row identity** — for a `create_task`/`create_risk`/`create_rfi`/`create_decision`, the
   apply path writes a source marker into the created row:
   - task: `metadata.meetingProposalId` + `metadata.meetingItemKey` (the existing `metadata` JSON;
     `task_create` already stores it, `entities.rs:855-862`);
   - decision: `proposal_id` (the new table's unique key);
   - risk/RFI: the closest existing metadata field, or an `entity_links` edge if no metadata column
     is appropriate.

   On a retry/recovery, the apply path first looks for a row carrying the same
   `meetingProposalId`. If it exists and matches the frozen args, the proposal is `applied` with
   that row id; it does **not** create a second row. If it does not exist, the action may execute.

3. **Entity link** — after the created row is read back, write
   `meeting_minutes:<meetingId>` (or `meeting_item:<meetingId>:<itemKey>`) → `task:<id>` /
   `decision:<id>` with `relation='action_item'|'decision'`, `note=proposalId`. `entity_link_create`
   is idempotent (`operator.rs:579-613`), but it does **not** validate existence or project
   (`operator.rs:596-609`); the app must validate before writing.

A source marker on the created row is required because `create_task`'s duplicate detection is
title-based and can block a legitimate second task with the same title from another meeting
(`toolExecutor.ts:5165-5222`). The marker is the identity; the title is not.

### 4.6 Duplicate and already-represented behavior

- **Same proposal** (same meeting/item/field/value): one row; re-extraction skips.
- **Same title, different meeting/item**: two distinct proposals; the created rows are distinct
  **provided** the source marker is used. If `create_task` duplicate detection refuses the second,
  the result is "already represented by task X" — and the apply path must not claim it created a new
  row. It may write an entity link to the existing row **only if** the extractor already classified
  it as "represented"; otherwise it is a refusal/expiry, not a silent link.
- **Same title, same meeting, two items**: two proposals; two tasks if the source markers differ.
  The `create_task` title duplicate rule would otherwise collapse them, so the apply path must pass
  the source identity and the handler must treat a different source id as not a duplicate. This is
  a **change to the `create_task` duplicate rule** (or a dedicated create path); it must be decided
  explicitly. Recommended: extend `create_task`'s duplicate check to ignore a title match whose
  `metadata.meetingProposalId` is a different proposal, and keep the existing refusal for an
  unrelated duplicate. Do not bypass the handler.
- **Existing task from the artifact extraction** (`create_artifact_tasks`): the source markers are
  different (`artifact` vs `meeting`); the same title is a different action unless the extractor
  finds a real representation. The `create_artifact_tasks` `findRepresentation` lexical check is a
  useful precedent, not an authority.

### 4.7 Partial failure and retry

- Every item is attempted; one failure never aborts the rest.
- The result is a list of per-item outcomes: `applied`, `already_applied`, `expired`, `denied`,
  `failed`, `skipped`.
- Applied items stay applied; there is **no rollback** of earlier writes. A later failure does not
  undo a task.
- A `failed` item stays `failed` with its reason. Because it is terminal, a retry is a **new
  proposal** raised by re-extraction after revalidation; the UI says so. Do not flip `failed` back
  to `pending` (that would make the status history lie).
- A transient failure that is provably unconfirmed (transport/IPC) may be retried only after the
  source-marker lookup proves no row was created; otherwise it is `failed` with "unconfirmed; check
  the row before retrying".
- **V-05 recovery:** on proposal-list load/boot, reconcile `approved` rows older than a bounded
  window (e.g. 10 minutes) with no `applied_at`/`failed_at`:
  1. revalidate the source;
  2. look for the source marker row;
  3. if found and matching → `applied`;
  4. if not found → `expired` with "the application was interrupted; raise a new proposal";
  5. if found but different → `failed` with a conflict reason.
  This is a **required** part of the B3 apply contract; without it, "exactly once" is only "at most
  once, and possibly stuck".

### 4.8 User-visible execution receipts

For each item:

- a row in the review panel with the proposed action, target, current → proposed value, evidence
  quote, certainty, source meeting/item, and status;
- on apply: a toast and a receipt line with the **created/updated row id and title read back from the
  canonical store**, not from the request;
- `wasApplied(result)` decides success; a refused result is shown with its own message and the
  `Nothing was changed.` contract sentence;
- an Activity entry (`atlas_activity`) for the proposal lifecycle, and an `agent_action_log` entry
  only if the apply is an autonomous loop action;
- a summary at the end: N applied, N already existed, N expired, N failed, N skipped; no "all done"
  when any failed.

### 4.9 Stop / cancellation

- A bulk loop checks a `CancellationToken` between items.
- The executor checks the token at the tool boundary and immediately before a write
  (`autonomousAgent/cancellation.ts`; `toolExecutor` write-boundary check).
- Stopping finishes the current item, does not start the next, and reports the partial result.
- A committed write is allowed to settle; it is never interrupted mid-transaction.
- A cancelled bulk operation does **not** roll back applied items.

### 4.10 Concurrency and stale proposals

- `claim()` is the CAS; two windows cannot both apply the same proposal.
- Revalidation runs immediately before claim and again after claim (fresh project/meeting/target).
- A meeting edited after extraction but before apply: revalidate the quote and item key; expired if
  gone (`ADR-02 §4.5`).
- A project frozen after extraction: expire, no write.
- A target row deleted: expire.
- A target row changed so the update is already true: expire "already true" (use `diffUpdate`).
- A duplicate created by another path: report "already exists"; do not create a second row and do
  not silently claim the existing row unless the source marker matches.
- A second approval click: `claim()` returns false; report "already approved" and do not execute.

### 4.11 No canonical mutation before approval

- Extraction writes proposals only (`ADR-02 §4.8`).
- Review renders data only.
- Apply is the first canonical write.
- A test must assert that extraction + review leaves task/decision/RFI/risk/link counts unchanged
  and that a refused/expired proposal leaves them unchanged.

### 4.12 Tool naming and classification (V-11)

Recommended names:

- `extract_meeting_proposals` — persists proposals; **named read** in `toolScope`/`KNOWN_READS`,
  like `propose_canonical_records` (`toolScope.ts:80, 330`). It is not a canonical register write,
  but it does write proposal rows; the read classification is the existing convention for a
  side-effect proposal producer.
- `apply_meeting_proposals` — **write**. Add it to `PREFIXLESS_WRITES`
  (`writePredicate.ts:46-76`) and `PROJECT_WRITE` (`toolScope.ts:109-139`). Without this, the
  sandbox, review-turn veto, lifecycle gate and claim check would all read it as a read.
- If the apply is not exposed as a single tool but as per-item `apply_proposal`, the same naming
  rule applies.

### 4.13 Which parts already exist vs require implementation

| Part | State |
|---|---|
| Durable proposal row + frozen args | Exists |
| CAS `claim` / `markApplied` / `markFailed` / `deny` / `expire` | Exists |
| One-shot bound authority (`createSystemAuthority`) | Exists |
| One executor + `wasApplied` | Exists |
| `create_artifact_tasks` per-item pattern | Exists (artifacts) |
| `apply_workflow_proposals` per-item pattern | Exists (Stage 3) |
| Communication proposal review UI | Exists |
| Meeting source columns + validation | **New** (ADR-02) |
| Meeting revalidation branch | **New** (ADR-02 §4.5) |
| Per-item meeting review surface | **New** (can reuse the communication card pattern) |
| Source marker on created rows | **New** (apply contract) |
| Stuck-`approved` reconciliation | **New** (V-05) |
| `apply_meeting_proposals` classification | **New** (V-11) |
| Decision apply tool | **New only if ADR-01 C** |

---

## 5. Compatibility impact

| Area | Impact |
|---|---|
| `atlas_action_proposals` | No new status; meeting source columns from ADR-02. |
| `approveAndApplyProposal` | Gains a meeting revalidation branch; the claim/execute half is unchanged. |
| `create_task` duplicate rule | Must distinguish a different source marker from an unrelated duplicate; existing behavior for ordinary tasks unchanged. |
| `create_decision` | New tool handler (ADR-01 C) or tracker adapter (ADR-01 B); not advertised in B3 v1. |
| UI | New meeting proposal review surface; reuse `ApprovalCard`? No — use proposal cards. The high-impact card remains for delete/file/publish. |
| Activity | Proposal lifecycle events to `atlas_activity`; per-apply execution to `agent_action_log` only for loop actions. |
| JARVIS | Parent-only apply; workers remain read-only. |
| Autonomous loop | No `apply_meeting_proposals` in the whitelist; a proposal is human-reviewed. |
| Sandbox/review-turn | `apply_meeting_proposals` is a write; `extract_meeting_proposals` is a named read. |
| Documentation | Root docs must describe the proposal review, not a second approval system. |

---

## 6. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A bulk button is perceived as one approval for many consequences | High | High | Label it "Approve selected (N)" and show a per-item receipt; retain per-item decline. |
| A crash after claim leaves a stuck row | Medium | High | V-05 reconciliation; source marker; bounded window. |
| A retry creates a second task with the same title | Medium | High | Source marker on the created row; lookup before execution; `create_task` duplicate rule distinguishes source. |
| A stale meeting quote is applied | Medium | High | Apply-time revalidation; expire on missing quote/item. |
| A second window applies the same proposal | Low | High | CAS claim; `claimed` false → report, no execute. |
| A failed item is retried as if applied | Medium | High | `failed` is terminal; a new proposal is required; source marker lookup. |
| A refusal is announced as success | Medium | High | `wasApplied` check; read-back; contract sentence; test. |
| The apply tool is classified as a read | Medium | High | V-11 explicit classification + `sandboxEnforcement` guard. |
| A direct `task:create` path remains beside the apply | High if D-06 not fixed | High | Redirect/retire both UI paths; one path test. |
| `humanApproval` is bypassed for a future gated kind | Low | High | The executor gate is unconditional; no handler-level bypass. |

---

## 7. Acceptance criteria

1. **Per-item**: each proposal has its own approve/decline; "approve selected" calls the same
   per-item path N times; no batch endpoint/transaction.
2. **No pre-approval mutation**: extraction + review leaves canonical table counts unchanged; a test
   proves it against a real SQLite file.
3. **Authority**: every apply carries a one-shot `createSystemAuthority` bound to the frozen args;
   a wrong tool/args/project is refused; a replay is refused.
4. **Lifecycle**: a frozen/closed/unknown project expires the proposal; a deleted target expires;
   a changed meeting quote expires; none writes.
5. **Idempotency**: applying the same proposal twice yields one created row; the second reports
   "already applied"; the source marker is found and matches.
6. **Partial failure**: one failed item does not stop the rest; applied items stay; the summary
   lists each outcome; no rollback.
7. **Receipts**: the success line shows the created/updated row id and title read back from the
   store; a refusal shows its message and the `Nothing was changed.` sentence.
8. **Cancellation**: a bulk apply stops between items, reports the partial result, and does not roll
   back.
9. **V-05**: a simulated crash after `claim()` is reconciled on the next load: applied if the source
   row exists and matches; expired/failed otherwise; never duplicated.
10. **V-11**: `apply_meeting_proposals` is a write in `writePredicate`, `toolScope` and
    `sandboxEnforcement`; `extract_meeting_proposals` is a named read; the guard fails on either
    omission.
11. **D-04/D-06/D-07**: the existing meeting→task paths are redirected or retired; no path sends
    `assignedTo` to `task_create`; the ephemeral decisions are either persisted through the new
    model or removed from the analysis.
12. **Native**: a built binary creates one task and one decision from a meeting proposal, shows the
    receipts, survives a restart, and a refused/frozen project writes nothing.

---

## 8. Owner decisions required

1. **Per-item vs bulk**: recommended per-item with a bulk convenience; does the owner accept more
   clicks in exchange for honest partial failure?
2. **May a proposal be edited before approval?** Recommended no; the frozen arguments are the
   safety property. Correct the meeting or decline and re-extract.
3. **What happens to a `failed` item?** Recommended terminal + a new proposal; no status reversal.
4. **Should an already-existing task with the same title be linked or refused?** Recommended:
   link only when the extractor classified it as represented; otherwise refuse and show the row.
5. **Should a bulk apply be cancellable mid-list?** Recommended yes, between items.
6. **Is `create_decision` advertised to Atlas in B3 v1?** Recommended no; only `list_decisions`.
