# B3 v1 - Owner Sign-Off Record

> **STATUS: OWNER APPROVAL RECORDED - 2026-10-28.**
>
> This document records the owner's explicit decision on the B3 v1 **architecture lock** (checklist
> A1-A4) and on owner decisions **B3-O9 through B3-O18** (checklist A5).
>
> It does **not** authorise implementation (C), the documentation migration (D), any schema
> migration, any build, any installation, any deployment or any production write. Those remain
> separate authorisations, as the checklist requires.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`
> (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`), schema **42**.
> The source tree at this commit is unmodified (verified `git status --short src src-tauri` empty).
>
> **Approval candidate approved here:** revision 3 (`revision-3/README.md` + documents 01-12) **as
> corrected by** revision 4 (`revision-4/CORRECTIVE-ADDENDUM.md`).
>
> **This pass wrote documentation only.** It did not edit any ADR, any independent review, any
> product source, any test, any migration or any root instruction file. It added this record and one
> companion V-10 readiness document, and added a status pointer in the checklist, the revision-3
> README and `REVISION-RECORD.md` so the package index agrees with the decision; nothing else.

---

## 1. What the owner approved

### 1.1 A1-A4 - the architecture lock

| Item | Decision |
|---|---|
| **A1 scope** | **APPROVED** - the task-only B3 v1 scope in section 2 below |
| **A2 ADR-01 (decision model)** | **APPROVED** - Option A (decisions report-only); Option B rejected; Option C deferred |
| **A3 ADR-02 (identity, evidence, persistence)** | **APPROVED** - as corrected by Revision 4 §1 (saved-identity rule; position is never identity) |
| **A4 ADR-03 (review, apply, atomic receipt, recovery)** | **APPROVED** - as corrected by Revision 4 §2-§5 |

Approval is of the **contract**, not of an implementation. Every behaviour in those documents is
**PROPOSED until an authorised implementation proves it**.

### 1.2 A5 - owner decisions B3-O9 through B3-O18

Each decision below is recorded in the owner's own terms, followed by what it binds.

- **B3-O9 - Local extraction is permitted with clearly labelled unverified outputs.**
  A local extraction run may create proposals only; it never writes a canonical row and never
  applies. Every local proposal carries the engine label and the app-validated quote/field evidence.
  Local model quality remains **NOT VERIFIED**; the human per-item approval remains the semantic
  check. A local run that produces no valid candidate fails honestly with a reason.

- **B3-O10 - Preserve `actionBy` and `dateRequired` with field-level source evidence.**
  Both structured fields are first-class evidence sources with their own canonical value, quote and
  Unicode-scalar offset. A conflict or an unresolvable phrase is `needs_review`; it is never guessed
  and never silently promoted into frozen arguments.

- **B3-O11 - V-10 containment is a separate security correction and a required B3 activation gate.**
  No meeting review that claims decisions are report-only may be enabled before the V-10
  unauthorised decision/action writer is contained. V-10 is **not** a technical dependency of
  task-only B3, and P-1 remains classified as an activation gate, not a C gate.

- **B3-O12 - Documentation governance is deferred to a separate workstream.**
  It is not a B3 runtime gate and must not be bundled into the B3 change series. The root
  instruction files are not edited by B3.

- **B3-O13 - Verify write classification before any apply entry point is exposed.**
  No `apply_*` tool exists in v1, so the gate is satisfied by construction; the standing rule is
  that any future apply tool must be classified as a write by the one predicate and seen by the
  sandbox, review-turn policy, lifecycle gate, mutation authority and claim check **before** it is
  advertised or executed.

- **B3-O14 - Approve `tasks.created_by_proposal_id` and one atomic SQLite transaction for task
  creation, proposal link and receipt.**
  The immutable task->proposal link is the proof of application. `tasks.metadata` and a title match
  are provenance only. The task INSERT, the immutable link and the proposal receipt commit in one
  transaction; a failure rolls back all three, and a crash after COMMIT leaves all three. If that
  transaction cannot be built inside the existing `task_create` without changing existing callers,
  the correct outcome is to stop and report (the honest fallback is `unconfirmed`, no retry) - not
  a second task API.

- **B3-O15 - Invalidate only date-dependent proposals when the source meeting date changes.**
  The supplied-field rule (Revision 4 §1.4) governs: only a source field actually used by the frozen
  proposal invalidates it. A relative due date carries its resolution basis; a meeting-date change
  expires exactly the proposals that depend on that basis. An unused `actionBy`/`dateRequired`
  change does not invalidate an unrelated proposal, and no changed value is ever promoted into
  frozen arguments.

- **B3-O16 - No automatic retry; manual retry only after authoritative outcome verification.**
  Automatic retry never exists. A manual retry is allowed only for an original `failed` row with
  `result_type=''`, no task link, no occurrence, and a fresh human approval. A retry row is not
  retryable. An unresolved outcome is `UNKNOWN`, is never reported as success or as "nothing was
  changed", and is never retried automatically.

- **B3-O17 - Approve a pinned `unicode-normalization` dependency.**
  NFC normalisation is approved as a pinned crate dependency, applied identically in TypeScript and
  Rust, with a parity fixture. Approval of the dependency is **not** authorisation to change
  `src-tauri/Cargo.toml`: the pin, the version and the lockfile change happen in the separately
  authorised implementation.

- **B3-O18 - Refuse actionable proposals for tokenless meeting items until a durable saved `id:` or
  validated unique `no:` exists.**
  A tokenless item is `needs_review` and has no proposal row. Position (`ord:`) and `legacy:` are
  display/discovery only - never stored as `source_item_key`, never resolved at apply, never
  actionable. The only permitted completion is `no:` -> `id:` on the same content item. A
  `coerceItem`-generated random id is not source identity.

---

## 2. The approved B3 v1 scope

Meeting minutes -> evidence-backed task proposals -> individual human approval -> canonical
`create_task`.

```text
saved meeting_minutes row (project-bound, raw stored blob)
  -> app-computed item identity + verbatim evidence
  -> bounded extraction (cloud, or clearly-labelled local candidate findings)
  -> durable proposal rows (atlas_action_proposals; source_kind = 'meeting')
  -> per-item human approve / decline
  -> the one toolExecutor: create_task
  -> ONE SQLite transaction: task row + immutable link + proposal receipt
  -> read-back for display verification
```

Decisions may be extracted and displayed as **unapproved, report-only findings**. They create no
record, no proposal row and no status.

---

## 3. Explicit exclusions (acknowledged and binding)

The following are **outside B3 v1** and must not be added to it:

1. Canonical decision writes of any kind - no `project_decisions` table, no decision register, no
   decision status/supersede/revoke, no decision hand-over section, no decision tools.
2. Tracker import - no import or migration of `decisionActionTracker` contents. Its data stays in
   place, untouched, and the legacy tracker is untrusted historical material.
3. Risk / RFI / submittal / change-order / milestone apply.
4. `update_task` proposals (v1 apply is `create_task` only).
5. Bulk approval, whole-meeting approval and per-kind approval. No edit-before-approve.
6. Autonomous application of any kind - no autonomous loop, timer, JARVIS worker, Playbook,
   Telegram, API-server or renderer-bridge creation of a task from a meeting. Extraction is a
   manual, user-invoked action.
7. A second executor, approval engine, approval store, proposal store, router, agent or memory
   store. The existing one of each is retained.
8. A change to the global `create_task` title-duplicate rule. A same-title collision is refused
   honestly and is `result_type='existing'`, not a second row.
9. Entity links from the created task to its meeting; meeting proposals in the chat situation block.
10. Any documentation migration (B3-O12) and any schema change beyond the additive proposal /
    task-link columns in document 05.

---

## 4. Binding implementation criteria (not optional)

### 4.1 Revision 4 corrections are binding

The active Revision 4 corrective addendum is a **binding implementation criterion**, not advice:

- **§1.1-§1.10** - saved-token identity (`id:` or validated unique `no:`), the single `no:` -> `id:`
  completion, no position identity, supplied-field invalidation, date-candidate detection,
  due-date evidence as presence + offset + valid ISO + basis, and the occurrence/tip rule.
- **§2** - the authoritative `BEGIN IMMEDIATE` transaction and the lifecycle CAS inside it.
- **§3** - the P1-P7 project equality set with no overwrite-to-make-valid.
- **§4** - the outcome read before any failure classification, claim owner/token/lease, every CAS
  checked, and no automatic retry.
- **§5** - the existing executor and the existing `task_create` command are retained.
- **§6.1** - the one dependency ordering: **C requires P-3 and P-6**; P-6 is the pre-C design
  artifact; P-7 is a separate residual reliability workstream, not a C gate and not a required B3
  v1 dependency; P-1 (V-10) remains an activation gate.
- **§12.1** - the saved-identity rule is authoritative; no older clause may be read as allowing a
  tokenless actionable proposal.

### 4.2 M-1 through M-8 (verbatim, from the owner checklist §C5)

The implementation acceptance report must evidence each item. They are acceptance requirements, not
a new design and not an architecture choice.

- **M-1 - transaction outcome mapping.** Return typed outcomes from the `with_transaction` closure;
  commit via `Ok`, roll back via `Err`; never issue a literal `COMMIT`/`ROLLBACK` inside the closure
  for a committed expiry. Map committed non-applied outcomes to the command's `Err` for the renderer
  after the wrapper commits; the apply reads the outcome, not the text.
- **M-2 - recovery CAS predicate.** Bind the `approved -> failed` recovery CAS to the observed
  `claim_token`/`claim_owner` and `claim_lease_until < now`, so a lease renewal cannot be raced. This
  makes INV-C3 literal.
- **M-3 - explicit `pending`/`failed` outcome branches.** Add them to §4.3 so a pre-claim throw and an
  already-failed row report the actual state instead of falling through the "approved, no link"
  branch.
- **M-4 - duplicate-title check classification.** State that the exact/fuzzy title check is a
  pre-transaction, best-effort renderer read; the B3 exactly-once guarantee is the unique link + CAS.
  A concurrent duplicate from another source is outside B3's guarantee.
- **M-5 - `occurrence_id` writer.** Only the meeting upsert writes a non-empty `occurrence_id`;
  Mission/communication rows leave it `''`.
- **M-6 - raw-blob identity.** Admission/reconciliation/apply read the raw `meeting_minutes.data`
  JSON; never `coerceMeeting`/`coerceItem`'s fabricated `i-<random>` ids.
- **M-7 - date projection parity.** `resolveCommunicationDate` must return the same result as today
  for existing communication callers, including range phrases; the candidate scan must find all
  phrases (not just the first weekday), and a regression fixture must pin the projection.
- **M-8 (low) - basis validation.** Reject `basis='meeting_date'` with an empty
  `source_meeting_date`; do not treat `'' = ''` as a valid basis equality.

The contract's existing lifecycle revalidation (Revision 4 §2.1), strict frozen project binding
(§3), task-only authority (§5, §6.3) and cancellation/recovery/receipt guarantees (§4.5-§4.8,
ADR-03) remain in force. M-1 to M-8 are additional to those guarantees and do not replace them.

### 4.3 Evidence rules that still apply

- **Design-verifiable now** is inspection/fixtures only; it is not implementation.
- **Runtime is NOT VERIFIED** until an authorised implementation runs the tests in Revision 4 §6.4
  (T1-T15) against a real on-disk SQLite database, and the built app where a UI claim is made.
- A test that asserts a hand-written literal is not evidence; a mock that disagrees with its command
  is not evidence.

---

## 5. Independent architecture basis for this approval

| Evidence | Status relied on |
|---|---|
| `reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md` | `CONDITIONAL - CORRECTIONS REQUIRED` (answered by Revision 3) |
| `reviews/INDEPENDENT-B3-V1-REVISION-3-FINAL-VERIFICATION.md` | `CONDITIONAL`; R-1/R-2 blocked GO (answered by Revision 4) |
| `reviews/INDEPENDENT-B3-V1-REVISION-4-FINAL-VERIFICATION.md` | `CONDITIONAL`; §10.2: **"Once step 1 is done, the contract verdict is ARCHITECTURE GO for the task-only B3 v1 scope"** |
| `revision-4/CORRECTIVE-ADDENDUM.md` §0.2, §12, §12.1 | Step 1 of §10.2: C-1 (C gate), C-2 (supplied-field rule) and every retained tokenless-`ord:` clause closed by documentation |
| `revision-3/12-OWNER-APPROVAL-CHECKLIST.md` §C5 | Step 2 of §10.2: M-1 to M-8 recorded verbatim |
| This document | Step 3 of §10.2: the owner's A and B3-O9...O18 decisions |

**The architecture is therefore accepted as ARCHITECTURE GO for the task-only B3 v1 scope, on the
independent review's own stated condition.** This record does **not** claim that a new independent
review was performed, does not edit the retained reviews, and does not convert the review's
non-implementation statements into authorisation. The three independent review files are unchanged.

---

## 6. What this approval is NOT

Approval of A and B3-O9...O18 does **not** mean, and must not be read as:

1. **Implementation authorisation (C)** - C1-C4 are not signed. No B3 code, no schema change, no
   migration and no test change may start on the strength of this document.
2. **Prerequisite authorisation (B)** - the P-sequence is not signed here; it remains the separate
   checklist §B surface, and P-3/P-6 remain the C gates.
3. **Documentation migration (D)** - B3-O12 defers it to a separate workstream.
4. **Schema approval** - the additive columns/indexes and the task-link column are an approved
   design; the next free schema version is taken at implementation, and no migration has run.
5. **Dependency change** - B3-O17 approves NFC as a pinned dependency in the design; it does not
   change `Cargo.toml`, `Cargo.lock` or any build output.
6. **Release, deployment or installation approval** - no build, installer, install, upgrade,
   launch or production access is authorised.
7. **Runtime verification** - no test suite, Rust suite, native harness, live provider, migration
   drill or production database was run by this pass. Every runtime claim stays NOT VERIFIED.
8. **A certification** - this is the owner's decision record, not an independent review.

The installed application remains **v3.79.36**, the schema remains **42**, and the working tree's
unrelated documentation changes are untouched.

---

## 7. Standing conditions created by this approval

1. **V-10 (B3-O11) is a gate.** Before any meeting review that claims decisions are report-only is
   enabled, the V-10 unauthorised writer must be contained and independently verified. The
   readiness report is
   [`V-10-IMPLEMENTATION-READINESS.md`](V-10-IMPLEMENTATION-READINESS.md); it is a plan, not a
   correction.
2. **Task-only remains task-only.** Any widening (decisions, tracker import, Risk/RFI apply,
   `update_task`, bulk approval, autonomous apply) requires a new ADR and a new owner decision.
3. **The one executor remains the only writer.** No parallel task-creation API, approval engine or
   proposal store may be introduced to satisfy a B3 step.
4. **A refused write is never announced as applied.** The `wasApplied()` contract sentence and the
   app-generated verified confirmation remain the only success evidence.
5. **A tokenless meeting item has no proposal row.** This is not a temporary limitation to be
   worked around in UI or prompt text.

---

## 8. Decision record

```text
Package:            B3 v1 owner-approval lock (revision 3 + revision 4 correction)
Baseline:           404f418f8ed1e599300df372f5ed923af403be94, schema 42
Recorded:           2026-10-28
Owner:              goe (repository owner)

A. Architecture:             APPROVE
   A1 scope:                 APPROVED (task-only; create_task only; decisions report-only)
   A2 ADR-01:                APPROVED (Option A; B rejected; C deferred; no tracker import)
   A3 ADR-02:                APPROVED as corrected by Revision 4 §1 / §12.1
   A4 ADR-03:                APPROVED as corrected by Revision 4 §2-§5
   A5 B3-O9...O18:           APPROVED (each decision recorded in section 1.2)

B. Prerequisites:            NOT DECIDED HERE (separate authorisation; P-3 and P-6 are the C gates)
C. Implementation start:     NOT GRANTED
D. Documentation migration:  DEFERRED to a separate workstream (B3-O12)
E. Deferred list:            ACKNOWLEDGED (section 3)
F. Final statements:         ACKNOWLEDGED (sections 5 and 6)

M-1...M-8:                  BINDING acceptance criteria, preserved verbatim (section 4.2)
Revision 4 corrections:     BINDING implementation criteria (section 4.1)
Retained ADRs/reviews:      UNCHANGED
```

**Owner decision: the B3 v1 task-only architecture is APPROVED.** Implementation is **NOT**
authorised.

---

## 9. Files this pass added or changed

| File | Change |
|---|---|
| `docs/architecture-decisions/b3-v1/B3-V1-OWNER-SIGNOFF.md` | **Added** - this record |
| `docs/architecture-decisions/b3-v1/V-10-IMPLEMENTATION-READINESS.md` | **Added** - the companion readiness report (Part B/C of the assignment) |
| `docs/architecture-decisions/b3-v1/revision-3/12-OWNER-APPROVAL-CHECKLIST.md` | Header status pointer only - A/A5 approved; B, C, D not granted. No checklist item or requirement text changed. |
| `docs/architecture-decisions/b3-v1/revision-3/README.md` | Header status pointer and the §8 status lines only. No contract, scope, prerequisite or reading-order text changed. |
| `docs/architecture-decisions/REVISION-RECORD.md` | Added the "Owner sign-off (2026-10-28)" section pointing at this record. No revision table row changed. |

No ADR, independent review, revision-3 document 01-11, revision-4 addendum, root instruction file,
product source, test, migration, configuration or release artefact was modified.
