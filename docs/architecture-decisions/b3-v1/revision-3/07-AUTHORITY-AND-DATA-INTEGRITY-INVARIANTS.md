# 07 - Authority and Data-Integrity Invariants of the B3 v1 Lock

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> These are the invariants a future implementation must preserve. Each is testable; each names the
> source it depends on. **None is implemented by this pass.**

---

## 1. Identity and evidence

**INV-01 - One canonical item text.**
For every B3 proposal, `itemText` is `join("\n", [normaliseItemText(topic), normaliseItemText(content)]
.filter(nonEmpty))`. `actionBy` and `dateRequired` are not part of it. A fixture with all four fields
pins it.

**INV-02 - One normaliser.**
`normaliseItemText` in `meetingMinutesEdit.ts` is the sole owner of B3 identity/evidence
normalisation (NFC, dash folding, curly-quote folding, whitespace collapse, trim, lowercase).
`normaliseMinutesText` remains the title-matching helper and is not used by the evidence path. TS
and Rust implement the same seven steps; a parity fixture pins them.

**INV-03 - Scalar offsets.**
`source_quote_offset` and every `field_evidence[*].offset` count **Unicode scalar values**, not
UTF-16 units and not bytes. The 500-value quote bound is scalar values. A fixture with an astral
character and Icelandic accents passes.

**INV-04 - Canonical quote.**
`source_quote` is the canonical slice of `itemText` at the offset, occurs exactly once, and is never
the model's raw string. A quote absent, duplicated, or longer than 500 values is refused.

**INV-05 - Identity is content + value + occurrence, not a locator.**
The identity uses a content anchor (meeting + `itemTextHash` + quote offset + tool + field), a
stability token, a `valueKey` and an `occurrenceId`. The stable token is a durable saved identifier:
`id:`, or a unique `no:` under the raw meeting persistence contract. The locator (`id:` / unique
`no:`) is stored separately and resolved at apply; in v1 it equals the token. Position (`ord:`) is
never stored, never resolved and never identity. A tokenless item is `needs_review` and has no
proposal row; the locator is never parsed for identity.

**INV-06 - Identical items are not merged.**
Two items with the same `itemText` are two proposals only if they have distinct non-empty tokens. A
tokenless duplicate is `needs_review`; no proposal. Two rows with distinct non-empty tokens are
never merged. A re-add with a new id is handled by the terminal token rule; it does not produce a
duplicate task.

**INV-07 - Promotion is not a value change.**
A pending row is promoted only by the single token completion `no:<itemNo>` -> `id:<id>` on the same
raw item, when its full promotion key (content anchor + `valueKey` + `occurrenceId`) matches and no
other pending row with a distinct non-empty token is being merged. No `ord:` or content-only
promotion exists. A different value supersedes; it never promotes. An `approved` or terminal row is
never promoted.

**INV-08 - Terminal rows are historical and immutable.**
A terminal row is never edited in place. A retry or re-raise is a new row with a validated
occurrence. `applied`/`denied` never create a new occurrence; `failed` retries only with its own id,
`result_type=''` and no task link; `expired` re-raises only with its own id; a retry row is not
retryable.

**INV-09 - Pending rows are reconciled, not stranded.**
Review load and re-extraction reconcile pending rows against the raw meeting: a changed item
expires, a removed item expires, a reordered item keeps its identity because position is never
consulted, and a token that no longer resolves expires with a "no longer uniquely identifiable"
reason. There is no content-only relocation. A stale card is never silently hidden. A tokenless item
has no pending row.

**INV-10 - Source fields cannot change under a frozen value.**
Only a source field actually used by the frozen proposal invalidates it: if the proposal supplies
`assignee` evidence from `actionBy`, or `dueDate` evidence from `dateRequired`, a change to that
supplied field expires the pending proposal or a new value supersedes it; it is never promoted. An
unused `actionBy`/`dateRequired` change does not independently invalidate an unrelated proposal. If
the meeting date changes and the proposal depends on that date for resolution (a supplied due date
with `basis='meeting_date'`), it expires; a proposal with no due date, or an absolute due date, may
survive. A changed value is never promoted into already-approved frozen arguments.

**INV-11 - Where identity cannot be guaranteed, refuse.**
Legacy arrays, a tokenless item (including a tokenless duplicate), split/merge and a rewritten item
are not given a false stable identity. The outcome is report-only, `needs_review`, expiry or a new
anchor. Human save + re-extract is the reconciliation for legacy arrays and for a tokenless item.

---

## 2. Proposal persistence and concurrency

**INV-12 - One proposal store.**
Meeting proposals ride `atlas_action_proposals`. No second proposal table, source-mapping table,
decision table or evidence store. The task link is a column on `tasks`, not a second proposal
system.

**INV-13 - Keys are constructed in Rust.**
`dedupeKey`, `supersedeKey`, `itemTextHash`, `sourceItemToken` and `valueKey` are computed by Rust
from the canonical item. A caller-supplied key/hash/token/project/metadata is refused. The TS
`proposalDedupeKey` is a preview/contract helper, never the storage key.

**INV-14 - One actionable row per anchor.**
The partial unique index `(source_meeting_id, supersede_key) WHERE source_meeting_id <> '' AND
source_item_token <> '' AND status IN ('pending','approved')` is the structural guarantee. A
tokenless row is excluded because it is not a valid actionable identity. A second actionable row is
a `conflict`, not a silent duplicate. The `UNIQUE(dedupe_key)` is the exact-value/occurrence guard.

**INV-15 - One transaction per upsert.**
The upsert runs `BEGIN IMMEDIATE`, uses the held connection, performs the reconciliation, terminal
check, supersede and checked insert, and commits once. It never calls `database::execute` inside the
transaction. A constraint failure returns a deterministic disposition, never a raw SQLite error.

**INV-16 - No expiry of an approved row by supersede.**
A supersede expires only a `pending` row. An `approved` row returns `conflict`; it may be
mid-execution. The apply's own stale post-claim expiry is a different operation and happens before
the task transaction.

**INV-17 - Meeting-scoped listing is complete.**
The review loads proposals for **one meeting** through a meeting-scoped filter/query, not the
project-wide 200-row cap. A project with many meeting proposals cannot silently truncate the review.

**INV-18 - Migration is additive and downgrade-compatible.**
New columns have defaults; the old binary's explicit INSERTs and named-column mapper still work; the
partial indexes ignore old rows; the old `map_task_row` ignores the appended link column. A real-copy
drill proves it.

**INV-19 - Backup covers the chain.**
Both tables and their new columns are derived-covered by `sqlite_master`. The restore drill asserts
the proposal columns, the `created_by_proposal_id` link and the proposal chain survive, with zero
rejected rows.

---

## 3. Authority

**INV-20 - One executor.**
Every canonical write goes through `toolExecutor`. The transactional task command is a storage
operation called by the existing `create_task` handler; it is not a second executor.

**INV-21 - One approval mechanism.**
The meeting review renders its own per-item card, but it calls the one `approveAndApplyProposal` /
`claim()` / executor path. No second approval store, engine or status.

**INV-22 - `create_task` only.**
Rust storage and the renderer pre-apply check both enforce `MEETING_V1_TOOL_ALLOWLIST =
["create_task"]`. A non-allowlisted tool is refused before claim and expired with a truthful reason.

**INV-23 - The high-impact exemption is stated, not hidden.**
`originRequiresHumanApproval('approved-proposal') === false` is a constant test.
`requiresHumanApproval` is false for every allowlisted tool. Adding a gated tool to the allowlist
fails the test and needs a new owner decision.

**INV-24 - Authority is one-shot, project-bound and content-bound.**
`createSystemAuthority({subsystem:'approved-proposal', projectId, tools:[tool], oneShot:true,
boundArgs: args})`. A different tool, project or argument set is refused; a replay is refused. The
authority is the permission half; `claim()` is the exactly-once half.

**INV-25 - Five-way project binding.**
Proposal project, meeting project, frozen `toolArgs.projectId`, authority project and the created
task project must all agree. A mismatch never writes. A null/empty proposal project is refused; it
never falls back to the active project.

**INV-26 - Lifecycle is read fresh.**
`canCreateProposal` at extraction; `canApplyMutation` at pre-claim and post-claim; the executor's
lifecycle gate immediately before the handler. Frozen/Closed/unknown refuses with its own reason. A
stale approval never applies.

**INV-27 - Sandbox is not bypassed.**
Sandbox mode refuses the apply before claim, leaves the proposal pending and tells the user to
switch to Supervised. A human approval does not bypass the sandbox. The sandbox gate is not
weakened.

**INV-28 - No autonomous apply.**
No file under `autonomousAgent`, `jarvis`, `playbooks`, the Telegram bridge, the Rust API server or
the renderer bridge may import or call the meeting upsert, the proposal-bound task command or the
meeting apply. Only the meeting review surface may. A source guard fails on a forbidden import.
`create_task` remains available to the loop for ordinary task creation, which is a different action.

**INV-29 - No edit-before-approve and no bulk approval.**
Frozen args are the safety property. v1 has per-item approve/decline only; no batch endpoint,
transaction or status.

**INV-30 - Apply-tool classification is a precondition.**
No `apply_*` tool is exposed or executed until `writePredicate` classifies it as a write and every
gate sees it. v1 has no apply tool.

---

## 4. Apply, receipt and recovery

**INV-31 - The link is proof, not metadata.**
`tasks.created_by_proposal_id` is written in the same INSERT as the task, is immutable through
`task_update`, and has a UNIQUE partial index. `tasks.metadata.meetingProposalId` is provenance only
and is never read as an applied/failed decision.

**INV-32 - Task + receipt are one transaction.**
The task INSERT, the link and the proposal `approved -> applied` receipt commit in one SQLite
transaction. A failure at any step rolls back all of them. A crash after COMMIT leaves all of them.
No "task without receipt" on the atomic path.

**INV-33 - The final source check is inside the transaction.**
The command re-reads the meeting and validates the item hash, quote, field evidence and meeting-date
snapshot under `BEGIN IMMEDIATE` before the INSERT. A concurrent meeting update serialises before or
after; it cannot interleave. A stale source expires the proposal and creates no task.

**INV-34 - Every CAS result is checked.**
`expire`, `claim`, the dispatch marker, `markApplied`, `markFailed` and the atomic `applied` update
are checked. A false result is re-read and reported as the **actual** status; it is never reported
as the state the transition failed to reach.

**INV-35 - `approved` is never success.**
Only `applied` with a `result_type='task'`, a `result_id` and the link is success. A claimed row is
"applying"; a thrown/crashed claim is reconciled. A model's prose is never a confirmation.

**INV-36 - A throw is classified, not blindly failed.**
After a throw, re-read the proposal and link. Applied + link -> report applied; approved + no link ->
proven non-commit, mark failed `result_type=''`; approved + link -> uncertain, no retry; unreadable
-> uncertain, no retry.

**INV-37 - An uncertain result is labelled uncertain.**
`unconfirmed` is never shown as success or as a confirmed failure. The UI says "inspect the project;
do not retry automatically" and offers no automatic retry.

**INV-38 - Retry is manual, bounded and fresh.**
Only an original `failed` with `result_type=''`, no link, no occurrence and a fresh human approval
may be re-raised once. A retry row is not retryable. No automatic retry exists in the loop, watcher,
recovery, JARVIS or a Playbook.

**INV-39 - Crash before dispatch is recoverable, not lost.**
`approved` + no dispatch + no link is reconciled to `failed` with `result_type=''` and "nothing was
changed"; a fresh retry is offered. The old "re-extract" advice is removed.

**INV-40 - Crash after commit is applied.**
The link and receipt exist; reconciliation reports applied from the link and does not re-execute.

**INV-41 - Edited tasks keep their receipt.**
A title/assignee/date/metadata edit does not change the link. The proposal stays applied; the card
says "applied; the task has been edited since" and shows the current row. It is never failed or
re-applied because a title no longer matches.

**INV-42 - Concurrent apply is serialised.**
`claim()` is the CAS; the atomic `applied` update is a second CAS; the UNIQUE link is a third guard.
A loser re-reads and reports the actual status; no second task.

**INV-43 - Cancellation is truthful.**
Before claim -> pending; after claim before dispatch -> failed/no-write; after dispatch before the
handler's write -> failed/no-write; once the task transaction starts, it settles. Applied items are
never rolled back.

**INV-44 - A refusal is never announced as success.**
`wasApplied()` is checked before any confirmation; a refusal uses the executor's message and ends
with `Nothing was changed.`; a title collision is `failed/existing`, not a success.

**INV-45 - The receipt is not a second write.**
The atomic path writes `result_type/result_id/result_summary` in the same `approved -> applied` CAS.
It never flips the status and then writes the receipt in a second call. The generic path's
`mark_applied` gains optional result parameters and the same ordering rule.

---

## 5. Decisions, scope and honesty

**INV-46 - No decision persistence.**
No `project_decisions` table, no decision proposal row, no tracker write, no import. Decisions are
report-only and lost when the review closes; the UI says so.

**INV-47 - The legacy tracker is untrusted and untouched.**
No import; no `source_meeting_id` from a note id; no new reader presents tracker rows as B3 findings.
Existing data is preserved.

**INV-48 - V-10 is a separate P0.**
The deferred `create_note` writer is removed before any meeting review claims decisions are
report-only. The Icelandic keywords are valid UTF-8; the P-1 reason is authority, not encoding.

**INV-49 - Local extraction is clearly unverified.**
A local run records `source_extraction_engine='local'`, uses the same deterministic validation,
writes proposals only, never calls cloud and never auto-applies. The card carries the local badge. If
the owner rejects it, local extraction refuses.

**INV-50 - The one-path claim is conditional.**
B3 is the only meeting->task path only after P-3 retires the two direct paths. Until then the
package says so.

**INV-51 - Documentation governance is separate.**
It is not a B3 runtime dependency and is not bundled into the B3 change series. The root files are
not edited by this package.

---

## 6. How each invariant is proven

| Group | Proof obligation |
|---|---|
| Identity/evidence | Pure contract tests with a real item fixture, an astral + Icelandic offset fixture, duplicate-text cases, reorder/tokenless-refusal/first-save/re-add cases, a title-change-on-a-`no:`-token case, TS/Rust parity |
| Persistence/concurrency | Rust on-disk tests, two-thread upsert, checked insert/constraint collision, migration re-run, real-copy drill, backup/restore chain |
| Authority | Source tests for the allowlist and high-impact constant, a real executor apply, a forged/replayed authority refusal, a five-way mismatch refusal |
| Apply/recovery | Fault injection at claim/dispatch/execute/receipt/throw/crash, concurrent apply, edited task, stale source, sandbox, cancellation, read-back |
| Decisions/scope | Schema inspection, source guard, fake-timer note test, local badge/no-cloud test, one-path guard, background-apply guard |

A test that asserts a hand-written literal is not evidence. A mock that disagrees with its command is
not evidence. The built app is required for the native claims; the rest is marked NOT VERIFIED until
run.
