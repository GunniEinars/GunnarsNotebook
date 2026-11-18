# 08 - Owner Approval Checklist

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This checklist is the sign-off surface. It deliberately separates four authorisations. Approving
> A or B does **not** authorise C (implementation) or D (documentation migration).
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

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
- [ ] **A1.7** No autonomous, timer, JARVIS, Playbook or Telegram application in v1; extraction is
  manual.
- [ ] **A1.8** No new approval store, approval card, executor, agent, router or memory store.
- [ ] **A1.9** No edit-before-approve; no batch endpoint/transaction; bulk is N individual approvals.
- [ ] **A1.10** The legacy tracker is untrusted historical material and is never presented as a B3
  decision record.

### A2. ADR-01 (decision model)

- [ ] **A2.1** Adopt **Option A** (report-only) for v1; **Option B rejected**; **Option C deferred**
  to a separate owner decision.
- [ ] **A2.2** V-10 containment is a **pre-B3, blocking** prerequisite.
- [ ] **A2.3** Any future tracker import is a separate authorised, per-row, review-gated migration
  that never sets `source_meeting_id` from a note id.
- [ ] **A2.4** The future decision contract (document 02 section 6.2) is a deferred sketch, not a
  schema reservation.

### A3. ADR-02 (meeting proposal identity)

- [ ] **A3.1** Identity is the **anchor** `(meeting_id, item_text_hash, quote_offset, tool, field,
  value, occurrence)`, not the item locator.
- [ ] **A3.2** The locator (`id:` / `no:` / `ord:` / `legacy:`) is stored separately and resolved at
  apply; a pending proposal's locator is refreshed on re-extraction.
- [ ] **A3.3** Duplicate-text items without stable identities are **refused for apply** and marked
  `needs_review`.
- [ ] **A3.4** Legacy `decisions[]` / `actionItems[]` items require a human save + re-extraction;
  extraction never writes the meeting.
- [ ] **A3.5** Keys are **constructed in Rust**, never supplied by the caller; `dedupe_key` is
  UNIQUE; one actionable row per anchor is enforced by a partial unique index.
- [ ] **A3.6** Supersede is atomic and **never expires an `approved` row**.
- [ ] **A3.7** The additive columns and `result_*` receipt columns are accepted; the next free schema
  version is taken at implementation, not reserved now.
- [ ] **A3.8** Extending `atlas_action_proposals` is conditional on the consumer compatibility table
  (document 03 section 10).

### A4. ADR-03 (review/apply contract)

- [ ] **A4.1** Per-item approval; optional multi-selection is repeated individual approvals.
- [ ] **A4.2** `create_task` only; the allowlist is authoritative in Rust and re-checked before
  apply; no apply/extract model tool in v1.
- [ ] **A4.3** The ADR states the truth: **`approved-proposal` is exempt from the high-impact card**;
  the proposal card is the human step; no allowed tool is gated.
- [ ] **A4.4** Every consequential field (`dueDate`, `assignee`) carries its own verbatim evidence;
  no priority/status/dependencies/tags/hours in v1.
- [ ] **A4.5** Exact project + meeting binding (five-way agreement).
- [ ] **A4.6** `create_task` is a write; `apply_` becomes a write prefix for the future; no new
  status.
- [ ] **A4.7** Claim/apply/failure states are as in document 04 section 6; `approved` is never shown
  as done.
- [ ] **A4.8** A thrown handler marks failed; bounded recovery by task marker; no automatic retry;
  no duplicate.
- [ ] **A4.9** A durable result receipt (`result_type/id/summary`) and read-back by id; the source
  marker survives an ordinary task edit (P-17).
- [ ] **A4.10** Safe retry: one manual re-raise with `occurrence_id` for an **original** failed
  proven-not-applied proposal (`result_type=''`, no marker); a retry row is not itself retryable; no
  status reversal.
- [ ] **A4.11** Cancellation is optional, checked between items and at the executor boundary; a
  committed write settles.
- [ ] **A4.12** The honest `create_task` title-collision behaviour is accepted; no global duplicate
  rule change.
- [ ] **A4.13** The stale-proposal table (document 04 section 12.2) is accepted.

---

## B. Prerequisite sequence

A separate authorisation from A. Each item may be approved or deferred individually.

- [ ] **B1** **P-1** - Contain V-10; remove the deferred writer; source guard + fake-timer test;
  leave stored data untouched.
- [ ] **B2** **P-2/P-3** - Fix `assignedTo`/`assignee`; retire the two direct meeting->task paths;
  no fourth path.
- [ ] **B3** **P-4** - `apply_` write classification; no apply tool exposed.
- [ ] **B4** **P-5** - Label the dialog's analysis decisions report-only.
- [ ] **B5** **P-6** - Pure contract corrections (identity, evidence, normalisation).
- [ ] **B6** **P-7** - Generic apply: throw -> failed, bounded recovery, read-back, cancellation,
  result parameters.
- [ ] **B7** **P-8** - Meeting storage: additive columns, Rust validation, atomic upsert, bindings.
- [ ] **B8** **P-9** - Task marker, marker lookup, read-back receipt.
- [ ] **B9** **P-10** - Extraction: raw read, app identity, proposals only, no canonical writes.
- [ ] **B10** **P-11** - Review UI: per-item, bulk loop, receipts, report-only label.
- [ ] **B11** **P-12** - Meeting revalidation branch, `describeProposal`, correlation.
- [ ] **B12** **P-13** - Docs guard + current-facts document (can run in parallel; required before
  the B3 acceptance report).
- [ ] **B13** **P-17** - Preserve task metadata on an ordinary edit, so the source marker survives
  (part of P-9's durability).

For each approved item, the owner also confirms the acceptance gate in document 05. A prerequisite
is not "done" because the code exists; it is done when its independent verification passes.

---

## C. B3 implementation authorisation (SEPARATE - NOT GRANTED HERE)

> **This package does not request or grant C.** It states the gate so it cannot be assumed.

- [ ] **C1** A and B are signed.
- [ ] **C2** Every pre-B3 prerequisite (P-1...P-7) has passed independent verification.
- [ ] **C3** The implementation plan names the next free schema version, the files, the tests and the
  acceptance evidence.
- [ ] **C4** The owner explicitly authorises implementation start.

Until C4 is signed: **no B3 code, no schema change, no test change, no migration.**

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
- [ ] Automatic/autonomous extraction or application.
- [ ] JARVIS/Playbook/Telegram meeting writes.
- [ ] Edit-before-approve; whole-meeting/per-kind approval.
- [ ] Two-same-title meetings -> two tasks (the global `create_task` rule stays unchanged).
- [ ] D-01/D-01b, V-04, D-05, D-02/D-03 (separate tracks).

Full list: [`06-DEFERRED-CAPABILITIES.md`](06-DEFERRED-CAPABILITIES.md).

---

## F. Separate workstreams

- [ ] **F1** D-01/D-01b conversation history is a separate track; B3 v1 does not depend on it.
- [ ] **F2** V-04 dialog CAS is a separate track; B3 apply revalidation limits its exposure.
- [ ] **F3** D-05 Playbook is separate; B3 does not use it.
- [ ] **F4** D-02/D-03 store ownership is a documentation/product decision, not B3.

---

## G. Final statements the owner is asked to make

- [ ] **G1** I understand that **no ADR in the reviewed package is approved as written**, and this
  revision is the approval candidate.
- [ ] **G2** I understand that B3 v1 does **not** create a decision record; decisions are report-only
  and are lost when the review closes.
- [ ] **G3** I understand that the legacy tracker is **not** imported and its data is left in place.
- [ ] **G4** I understand that an approved proposal bypasses the high-impact card, and v1 is safe
  because `create_task` is not gated.
- [ ] **G5** I understand that a same-title existing task can refuse a meeting proposal, and that is
  the honest v1 behaviour.
- [ ] **G6** I understand that implementation remains **NOT AUTHORISED** until C4 is signed.

---

## Decision record template

```text
Package: B3 v1 owner-approval package (revision 2)
Baseline: 404f418f8ed1e599300df372f5ed923af403be94

A. Architecture:            APPROVE / REJECT / CHANGE / DEFER
   A1 scope:                ...
   A2 ADR-01:               ...
   A3 ADR-02:               ...
   A4 ADR-03:               ...

B. Prerequisites:           APPROVE / REJECT / CHANGE / DEFER
   B1 ... B12:              ...

C. Implementation start:    NOT REQUESTED / AUTHORISED ON <date> (requires C1-C3)
D. Documentation migration: APPROVE / DEFER
E. Deferred list:           ACKNOWLEDGED
F. Separate tracks:         ACKNOWLEDGED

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
