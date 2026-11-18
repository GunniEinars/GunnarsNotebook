# 12 - Owner Approval Checklist (Revision 3 + Revision 4 correction)

> **STATUS: A AND B3-O9...B3-O18 WERE APPROVED BY THE OWNER ON 2026-10-28.**
> The decision is recorded in [`../B3-V1-OWNER-SIGNOFF.md`](../B3-V1-OWNER-SIGNOFF.md). **B
> (prerequisites), C (implementation) and D (documentation migration) remain NOT granted.** This
> checklist is retained unchanged as the sign-off surface; the record, not the tick boxes, is the
> decision.
>
> This checklist is the sign-off surface. It deliberately separates four authorisations. Approving A
> or B does **not** authorise C (implementation) or D (documentation migration).
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.
>
> **Revision 4 correction (2026-10-28):** §C2 is aligned to
> [`../revision-4/CORRECTIVE-ADDENDUM.md`](../revision-4/CORRECTIVE-ADDENDUM.md) §6.1: **C requires
> P-3 and P-6**; **P-6 is the pre-C design artifact**; **P-7 is a separate residual reliability
> workstream, not a C gate and not a required B3 v1 dependency**. §C5 records the independent
> review's implementation acceptance requirements M-1...M-8 verbatim.

---

## How to sign

For each item write one of:

```text
APPROVE
REJECT
CHANGE: <what to change>
DEFER: <why and until when>
```

A decision that is not written down is not a decision. Use the record template at the end.

---

## A. B3 v1 architecture

### A1. Scope

- [ ] **A1.1** B3 v1 is **tasks only**; tasks are the only canonical apply target.
- [ ] **A1.2** The only permitted apply operation is **`create_task`**; `update_task` is deferred.
- [ ] **A1.3** Decisions are extracted and displayed as **unapproved, report-only findings**.
- [ ] **A1.4** No `project_decisions` table and no decision migration in v1.
- [ ] **A1.5** No import or migration of `decisionActionTracker` contents.
- [ ] **A1.6** No Risk / RFI / submittal / change-order / milestone canonical apply in v1.
- [ ] **A1.7** No autonomous, timer, JARVIS, Playbook, Telegram or API application in v1; extraction
  is manual.
- [ ] **A1.8** **No new approval mechanism, approval store or approval engine.** The meeting review
  renders its own per-item card, but it calls the one `approveAndApplyProposal` / `claim()` /
  executor path. (This wording replaces "no new approval card".)
- [ ] **A1.9** No edit-before-approve; **no bulk approval** in v1; each item has its own
  approve/decline.
- [ ] **A1.10** The legacy tracker is untrusted historical material and is never presented as a B3
  decision record.
- [ ] **A1.11** The one-meeting->task-path claim is **conditional on P-3**; until P-3 lands the claim
  is false and this package says so.
- [ ] **A1.12** A structural guard forbids the autonomous loop, JARVIS, Playbooks, the Telegram
  bridge, the Rust API server and the renderer bridge from calling the meeting upsert/apply.

### A2. ADR-01 (decision model)

- [ ] **A2.1** Adopt **Option A** (report-only) for v1; **Option B rejected**; **Option C deferred**
  to a separate owner decision.
- [ ] **A2.2** V-10 is a **separate security/authority P0**, blocking activation of a meeting review
  that claims decisions are report-only; it is not a technical dependency of task-only B3.
- [ ] **A2.3** Any future tracker import is a separate authorised, per-row, review-gated migration
  that never sets `source_meeting_id` from a note id.
- [ ] **A2.4** The future decision contract is a deferred sketch, not a schema reservation.
- [ ] **A2.5** The Icelandic keywords in the `create_note` gate are **valid UTF-8**; the old mojibake
  claim is withdrawn. P-1 remains required for the unapproved timer/authority reasons.

### A3. ADR-02 (identity, evidence, persistence)

- [ ] **A3.1** Identity is the **content anchor + stability token + value + occurrence**
  `(meeting, itemTextHash, quoteOffset, tool, field, token, value, occurrence)`, not the item
  locator.
- [ ] **A3.2** `itemText` is `topic + "\n" + content`; `actionBy` and `dateRequired` are separate
  evidence sources, not part of `itemText`.
- [ ] **A3.3** One normaliser (`normaliseItemText`) owns B3 identity/evidence; offsets and the
  500-value quote bound are **Unicode scalar values**; TS/Rust parity is required.
- [ ] **A3.4** The saved identity (`id:`, or a unique `no:` under the raw meeting persistence
  contract) is the stable token and, in v1, the locator; a persisted `id` outranks a unique `no:`.
  `ord:` and `legacy:` are never stored as actionable identities. A tokenless item is
  `needs_review` and has **no proposal row** until a durable saved identity exists. A pending
  proposal's identity is refreshed only under the **full promotion key**, and the only permitted
  completion is `no:` -> `id:`.
- [ ] **A3.5** Duplicate-text items without distinct stable tokens are **refused for apply** and
  marked `needs_review`; two distinct non-empty tokens are never merged.
- [ ] **A3.6** Legacy `decisions[]` / `actionItems[]` items are **displayed/report-only**; they
  require a human save + re-extraction and are never sent to the upsert.
- [ ] **A3.7** Keys are **constructed in Rust**, never supplied by the caller; `dedupe_key` is
  UNIQUE; one actionable row per anchor is enforced by a partial unique index.
- [ ] **A3.8** Supersede is atomic and **never expires an `approved` row**; promotion collision with
  `UNIQUE(dedupe_key)` returns a deterministic terminal/conflict.
- [ ] **A3.9** Pending proposals are reconciled on review load and after extraction; edit, delete,
  re-add, reorder, meeting-date and structured-field changes expire or refresh truthfully.
- [ ] **A3.10** Terminal/occurrence rules are status-specific: `applied`/`denied` never re-raise;
  `failed` only with its own id, `result_type=''`, no link; `expired` only with its own id; a retry
  row is not retryable.
- [ ] **A3.11** `certainty` and per-field `field_evidence` are stored, shown after restart and
  revalidated at apply.
- [ ] **A3.12** A meeting-date correction expires a date-bearing proposal; a non-date-bearing
  proposal survives.
- [ ] **A3.13** The additive columns and `result_*` receipt columns are accepted; the next free
  schema version is taken at implementation, not reserved now.
- [ ] **A3.14** Extending `atlas_action_proposals` and adding `tasks.created_by_proposal_id` is
  conditional on the consumer/downgrade/backup compatibility in document 05.

### A4. ADR-03 (review, apply, atomic receipt, recovery)

- [ ] **A4.1** Per-item approval only; bulk is deferred; no batch endpoint/transaction/status.
- [ ] **A4.2** `create_task` only; the allowlist is authoritative in Rust and re-checked before
  apply; no apply/extract model tool in v1.
- [ ] **A4.3** The ADR states the truth: **`approved-proposal` is exempt from the high-impact card**;
  the proposal card is the human step; no allowed tool is gated.
- [ ] **A4.4** Every consequential field (`dueDate`, `assignee`) carries its own verbatim evidence
  from `actionBy`/`dateRequired`/`itemText`; no priority/status/dependencies/tags/hours in v1.
- [ ] **A4.5** Five-way project + meeting binding; a mismatch never writes.
- [ ] **A4.6** `create_task` is a write; no `apply_` tool exists; any future `apply_*` must be
  classified as a write before exposure.
- [ ] **A4.7** `approved` is never shown as done; only `applied` + `result_type='task'` + `result_id`
  + the link is success.
- [ ] **A4.8** The **immutable `tasks.created_by_proposal_id` link** is the proof; metadata is
  provenance only; title matching is never proof.
- [ ] **A4.9** The task INSERT and the proposal `approved -> applied` receipt commit in **one SQLite
  transaction**; a failure rolls back both; a crash after COMMIT leaves both.
- [ ] **A4.10** Every CAS (`expire`, `claim`, dispatch marker, `markApplied`, `markFailed`, atomic
  applied) is checked; false -> re-read and report the actual status.
- [ ] **A4.11** Throw/crash: re-read the proposal + link; applied if committed, failed/no-link if
  not, uncertain only when unreadable; never a blind failure.
- [ ] **A4.12** Crash before dispatch -> failed/no-write + safe manual retry; crash after commit ->
  applied; no automatic retry.
- [ ] **A4.13** A manual retry is allowed only for an original `failed` with `result_type=''`, no
  link, no occurrence, and a **fresh** human approval; a retry row is not retryable.
- [ ] **A4.14** Sandbox mode refuses before claim, leaves the proposal pending and tells the user to
  switch to Supervised; the sandbox gate is not weakened.
- [ ] **A4.15** Cancellation before claim -> pending; after claim before dispatch -> failed/no-write;
  a committed write settles.
- [ ] **A4.16** The final source revalidation runs inside the task transaction under
  `BEGIN IMMEDIATE`; a concurrent meeting update serialises before or after.
- [ ] **A4.17** The honest `create_task` title-collision behaviour is accepted; no global duplicate
  rule change; `result_type='existing'` names the existing task.
- [ ] **A4.18** The stale-proposal table (ADR-02 §6, ADR-03 §9) is accepted.

### A5. Owner decisions still open

- [ ] **A5.1** **B3-O9 local extraction** - allow clearly-labelled local proposals, or refuse.
- [ ] **A5.2** **B3-O10 structured `actionBy`/`dateRequired`** - include as evidence, or record the
  loss.
- [ ] **A5.3** **B3-O14 atomic task link** - approve `tasks.created_by_proposal_id` + the
  transactional command, or accept the weaker uncertain-receipt contract.
- [ ] **A5.4** **B3-O15 meeting-date correction** - expire date-bearing proposals, or define a
  re-resolution flow with fresh approval.
- [ ] **A5.5** **B3-O16 retry after dispatch** - safe manual retry with link proof, or honest loss.
- [ ] **A5.6** **B3-O11 V-10 blocking** - block B3 activation, or run it as an independent P0 with
  the app-wide claim corrected.
- [ ] **A5.7** **B3-O12 documentation governance** - authorise the separate workstream now or later.
- [ ] **A5.8** **B3-O13 apply-tool write classification** - satisfied in v1 because no `apply_*` tool
  is exposed; acknowledge the standing rule for any future apply tool.
- [ ] **A5.9** **B3-O17 NFC dependency** - approve the `unicode-normalization` crate, or drop NFC
  explicitly and record that canonically equivalent NFD strings are treated as different identities.
- [ ] **A5.10** **B3-O18 v1 reduction** - acknowledge that tokenless items are refused until the
  minutes are saved once.

---

## B. Prerequisite sequence

A separate authorisation from A. Each item may be approved or deferred individually.

- [ ] **B1** **P-1** - Contain V-10; remove the deferred writer; source guard + fake-timer test;
  leave stored data untouched. **Separate security/authority P0.**
- [ ] **B2** **P-3** (+ **P-2** guard) - Retire the two direct meeting->task paths; no fourth path;
  preserve `actionBy`/`dateRequired` via P-10 or record the loss.
- [ ] **B3** **P-5** - Label the dialog's analysis decisions report-only.
- [ ] **B4** **P-4** (optional) - `apply_` write classification; no apply tool exposed.
- [ ] **B5** **P-6** - Pure B3 contract corrections (identity, evidence, normalisation, units,
  promotion/terminal).
- [ ] **B6** **P-7** (separate residual workstream; **not** a B3 v1 gate and not a C gate) - Generic
  apply: throw classification, CAS checks, bounded recovery, read-back, cancellation, result
  parameters, dispatch hook. It may be approved, deferred or run independently without blocking B3.
- [ ] **B7** **P-8** - Meeting storage: additive columns/indexes, Rust validation, atomic upsert,
  task link, proposal-bound `task_create`, bindings.
- [ ] **B8** **P-10** - Extraction: raw read, item text, app identity, structured fields, units,
  local/cloud, proposals only.
- [ ] **B9** **P-12** - Meeting revalidation branch, `describeProposal`, correlation, pending
  reconciliation.
- [ ] **B10** **P-17** - Repo-wide task metadata writer audit; merge or omit; provenance.
- [ ] **B11** **P-9** - Atomic task apply, link, receipt, recovery, retry.
- [ ] **B12** **P-11** - Review UI: per-item, no bulk, receipts, report-only, sandbox, stale, local
  badge, restart.
- [ ] **B13** **P-13** - Docs guard + current-facts document (separate; required before the
  acceptance report, not implementation).
- [ ] **B14** **P-14/P-15/P-16** - Separate tracks (conversation history, meeting CAS, Playbook);
  not B3.

For each approved item, the owner also confirms the acceptance gate in document 06. A prerequisite
is not "done" because the code exists; it is done when its independent verification passes.

---

## C. B3 implementation authorisation (SEPARATE - NOT GRANTED HERE)

> **This package does not request or grant C.** It states the gate so it cannot be assumed.

- [ ] **C1** A and B are signed.
- [ ] **C2** Every **C gate** item has passed independent verification: **P-3 and P-6** (and
  P-4 only if an apply tool is exposed). **P-6 is the pre-C design artifact** (a pure module with no
  production importer). **P-7 is a separate residual reliability workstream**, documented in this
  package but **not** a C gate and **not** a required B3 v1 implementation dependency. **P-1 and P-5
  are activation gates**, not C gates: P-1 before any meeting review that claims decisions are
  report-only is enabled, P-5 before the review UI ships. P-8/P-9/P-10/P-11/P-12/P-17 are B3
  implementation. Revision 4 §6.1 is the one authoritative dependency ordering.
- [ ] **C3** The implementation plan names the next free schema version, the files, the tests and
  the acceptance evidence.
- [ ] **C4** The owner explicitly authorises implementation start.

Until C4 is signed: **no B3 code, no schema change, no test change, no migration.**

### C5. Implementation acceptance requirements (M-1...M-8)

This **C5 section is the authoritative B3 implementation acceptance checklist** for M-1...M-8.
The requirements are reproduced verbatim from the independent Revision 4 review §9.3. They are
implementation acceptance requirements, not a new design and not an architecture choice; they do not
authorise implementation start. The implementation acceptance report must evidence each one.

- **M-1 — transaction outcome mapping.** Return typed outcomes from the `with_transaction` closure;
  commit via `Ok`, roll back via `Err`; never issue a literal `COMMIT`/`ROLLBACK` inside the closure
  for a committed expiry. Map committed non-applied outcomes to the command's `Err` for the renderer
  after the wrapper commits; the apply reads the outcome, not the text.
- **M-2 — recovery CAS predicate.** Bind the `approved -> failed` recovery CAS to the observed
  `claim_token`/`claim_owner` and `claim_lease_until < now`, so a lease renewal cannot be raced. This
  makes INV-C3 literal.
- **M-3 — explicit `pending`/`failed` outcome branches.** Add them to §4.3 so a pre-claim throw and an
  already-failed row report the actual state instead of falling through the “approved, no link”
  branch.
- **M-4 — duplicate-title check classification.** State that the exact/fuzzy title check is a
  pre-transaction, best-effort renderer read; the B3 exactly-once guarantee is the unique link + CAS.
  A concurrent duplicate from another source is outside B3's guarantee.
- **M-5 — `occurrence_id` writer.** Only the meeting upsert writes a non-empty `occurrence_id`;
  Mission/communication rows leave it `''`.
- **M-6 — raw-blob identity.** Admission/reconciliation/apply read the raw `meeting_minutes.data`
  JSON; never `coerceMeeting`/`coerceItem`'s fabricated `i-<random>` ids.
- **M-7 — date projection parity.** `resolveCommunicationDate` must return the same result as today
  for existing communication callers, including range phrases; the candidate scan must find all
  phrases (not just the first weekday), and a regression fixture must pin the projection.
- **M-8 (low) — basis validation.** Reject `basis='meeting_date'` with an empty
  `source_meeting_date`; do not treat `'' = ''` as a valid basis equality.

The contract's existing lifecycle revalidation (Revision 4 §2.1), strict frozen project binding
(Revision 4 §3), task-only authority (Revision 4 §5, §6.3) and cancellation/recovery/receipt
guarantees (Revision 4 §4.5-§4.8, ADR-03) remain in force. This list is additional to those
guarantees and does not replace them.

---

## D. Documentation governance (SEPARATE)

- [ ] **D1** Approve the target structure: `docs/PROJECT_DOCTRINE.md` (normative),
  `docs/ARCHITECTURE.md` (facts), `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` as generated adapters
  carrying the same mandatory block, `README.md` as release identity, `docs/releases/` for history.
- [ ] **D2** Approve the guard-first order: guard -> facts -> doctrine -> adapters -> release-note
  move -> nested-doc demotion.
- [ ] **D3** Approve that the root instruction files are **not** edited in this task.
- [ ] **D4** Authorise the documentation migration as a separate task (or defer it).

---

## E. Deferred-work acknowledgement

Confirm that the following are **not** in B3 v1 and will not be smuggled in:

- [ ] Canonical decision register, decision tools, decision hand-over.
- [ ] Tracker import.
- [ ] Risk/RFI/submittal/CO/milestone applies.
- [ ] `update_task` proposals.
- [ ] Automatic/autonomous extraction or application; JARVIS/Playbook/Telegram/API meeting writes.
- [ ] Edit-before-approve; **bulk approval**; whole-meeting/per-kind approval.
- [ ] Two-same-title meetings -> two tasks (the global `create_task` rule stays unchanged).
- [ ] D-01/D-01b, V-04, D-05, D-02/D-03 (separate tracks).
- [ ] Entity link from the created task to its meeting.
- [ ] Meeting proposals in the chat situation block.

Full list: document 09 §6.

---

## F. Final statements the owner is asked to make

- [ ] **F1** I understand that **no ADR in revision 2 or the earlier package is approved as
  written**, and this revision is the approval candidate.
- [ ] **F2** I understand that B3 v1 does **not** create a decision record; decisions are report-only
  and are lost when the review closes.
- [ ] **F3** I understand that the legacy tracker is **not** imported and its data is left in place.
- [ ] **F4** I understand that an approved proposal bypasses the high-impact card, and v1 is safe
  because `create_task` is not gated.
- [ ] **F5** I understand that a same-title existing task can refuse a meeting proposal, and that is
  the honest v1 behaviour.
- [ ] **F6** I understand that the atomic task link is the proof of application; `tasks.metadata`
  and a title match are not proof.
- [ ] **F7** I understand that a crash or throw is reconciled by the link; an uncertain result is
  never shown as success or confirmed failure, and no automatic retry exists.
- [ ] **F8** I understand that local extraction, if allowed, produces clearly unverified proposals
  and never canonical writes.
- [ ] **F9** I understand that implementation remains **NOT AUTHORISED** until C4 is signed.
- [ ] **F10** I understand that the documentation governance migration is a separate authorisation.

---

## Decision record template

```text
Package: B3 v1 owner-approval lock (revision 3 + revision 4 correction)
Baseline: 404f418f8ed1e599300df372f5ed923af403be94

A. Architecture:            APPROVE / REJECT / CHANGE / DEFER
   A1 scope:                ...
   A2 ADR-01:               ...
   A3 ADR-02:               ...
   A4 ADR-03:               ...
   A5 open decisions:       ...

B. Prerequisites:           APPROVE / REJECT / CHANGE / DEFER
   B1 ... B14:              ...

C. Implementation start:    NOT REQUESTED / AUTHORISED ON <date> (requires C1-C3)
D. Documentation migration: APPROVE / DEFER
E. Deferred list:           ACKNOWLEDGED
F. Final statements:        ACKNOWLEDGED

Reason:
Owner / date:
Affects (ADR/file/step):
```

---

## What approval does not mean

Approval of A and B does not mean:

- the implementation is started, complete, certified or production-ready;
- any schema migration has run;
- any test, build or native harness has passed;
- the documentation has been migrated;
- the installer/upgrade path is verified;
- an ADR finding is independently re-reviewed by this package.

Those are separate evidence and separate authorisations.
