# B3 v1 - Owner-Approval Architecture Lock (Revision 3; Revision 4 correction applies)

> **OWNER DECISION (2026-10-28): A AND B3-O9...B3-O18 WERE APPROVED.**
> The record is [`../B3-V1-OWNER-SIGNOFF.md`](../B3-V1-OWNER-SIGNOFF.md). **B (prerequisites), C
> (implementation) and D (documentation migration) are NOT granted.** The package text below is
> retained unchanged as the reviewed evidence trail; it describes the state before that decision.
> **Nothing in it is an implementation authorisation.**
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`
> (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`), schema **42**.
>
> **Prepared:** 2026-10-27.
>
> **Supersedes for decision purposes:** `../README.md` and documents 01-11 of revision 2
> (`docs/architecture-decisions/b3-v1/`). Revision 2 and every independent review are
> **retained unchanged** as the evidence trail. Nothing here is approved by being written.
>
> **Independent verdict being answered:**
> `CONDITIONAL - CORRECTIONS REQUIRED BEFORE OWNER APPROVAL`
> ([`../reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md`](../reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md)).
>
> **This pass changed documentation only.** No application source, test, schema, migration,
> database, setting, build, installer, native harness, provider call, production file, root IDE
> instruction, stage, commit or push was performed. No migration was executed. Every behaviour
> described below is **PROPOSED** until an authorised implementation proves it.
>
> **Revision 4 correction (2026-10-28):** the current targeted correction is
> [`../revision-4/CORRECTIVE-ADDENDUM.md`](../revision-4/CORRECTIVE-ADDENDUM.md). Its §6.1 is the one
> authoritative dependency ordering and its §1.4 is the authoritative supplied-field rule. This
> README §1 and the §3 prerequisites row are aligned to that addendum. **P-7 remains documented as a
> separate residual reliability workstream; it is not a C gate and not a required B3 v1 dependency.
> P-6 is the pre-C design artifact.**

---

## 0. Status vocabulary

| Token | Meaning |
|---|---|
| **PROPOSED** | A contract or behaviour the owner has not approved. It may not be implemented or cited as settled. |
| **SOURCE FACT** | Read directly in the source at the baseline. See [`11-SOURCE-LEDGER.md`](11-SOURCE-LEDGER.md). |
| **REQUIRED PREREQUISITE** | A correction that must pass its own gate before the capability it protects is activated. Not automatically part of B3. |
| **DEFERRED** | Explicitly outside B3 v1, with a revisit trigger. |
| **NOT VERIFIED** | Requires a built binary, native harness, live provider, migration drill or runtime test this pass did not run. |

A statement with no label is either a source fact (ledger) or an open question.

**Unless a statement is labelled SOURCE FACT, every behaviour described in documents 01-12 is
PROPOSED.** The package's status line governs the whole revision; an individual section does not
need to repeat the word on every sentence.

---

## 1. What the owner is asked to decide

Four separable authorisations, never merged:

1. **A. The B3 v1 architecture lock** - the corrected scope, ADR-01, ADR-02 and ADR-03 in this
   revision.
2. **B. The prerequisite sequence** - the corrected P-0...P-17 matrix, each with its own measurable
   gate.
3. **C. Whether to start implementation** - **not requested here and not granted.** A separate
   explicit C authorisation is required after A and B, and after the **C gates** (P-3 and P-6;
   P-4 only if an apply tool is exposed) pass independent verification. **P-6 is the pre-C design
   artifact** (a pure module with no production importer). **P-7 is a separate residual reliability
   workstream**: it is documented in this package, but it is **not** a C gate and **not** a required
   B3 v1 implementation dependency. **P-1 and P-5 are activation gates**: P-1 before any meeting
   review that claims decisions are report-only is enabled, P-5 before the review UI ships. The
   package recommends P-1 first. Revision 4 §6.1 is the one authoritative dependency ordering; this
   item is aligned to it.
4. **D. Documentation governance** - a separate workstream. It is not a B3 runtime dependency and
   must not be bundled into the B3 change series.

The sign-off surface is [`12-OWNER-APPROVAL-CHECKLIST.md`](12-OWNER-APPROVAL-CHECKLIST.md).
Approving A or B does not approve C or D.

---

## 2. The proposed v1 in one paragraph

**PROPOSED.** B3 v1 turns a **saved meeting-minutes record** into **evidence-grounded task
proposals**, shows each proposal for **per-item human approval**, and creates the canonical `tasks`
row through the **existing one executor**. `create_task` is the only canonical apply operation.
Decisions are extracted and displayed as **unapproved, report-only findings** and are never written
to a decision register. There is no `project_decisions` table, no import of `decisionActionTracker`,
no Risk/RFI/`update_task` apply, no autonomous application and no second executor, approval engine or
proposal store.

The pipeline:

```text
saved meeting_minutes row (project-bound)
  -> raw stored item identity + app-computed evidence
  -> bounded extraction (cloud or clearly-labelled local; candidates only)
  -> durable proposal rows in atlas_action_proposals (source_kind = 'meeting')
  -> per-item human approve / decline
  -> the one toolExecutor: create_task
  -> ONE SQLite transaction:
       insert tasks row + immutable proposal->task link
       CAS proposal approved -> applied with the result receipt
  -> read-back for display verification
```

The transaction is the exactly-once guarantee; the UI disabling a button is not.

---

## 3. What revision 3 changes

| Area | Revision 2 | Revision 3 |
|---|---|---|
| Identity | Anchor + locator + token, but "item text" undefined; reconciliation scoped to the content anchor; terminal/occurrence rule contradictory; pending rows not reconciled | One canonical `itemText` (`topic + "\n" + content`), one normalizer, Unicode-scalar offsets, a saved `id:`/unique `no:` token and locator (never `ord:`), a **full promotion key** (content + value + occurrence), pending-row reconciliation, and a status-specific terminal/occurrence rule |
| Evidence persistence | `certainty` and `fieldEvidence` required by the card but with no storage | Additive `certainty`, `field_evidence`, `source_meeting_date`, `extraction_engine`, `dispatch_started_at`; exact per-field evidence with source + scalar offset |
| Structured owner/date | `actionBy`/`dateRequired` not part of the contract; P-3 would silently lose them | `actionBy` and `dateRequired` are first-class evidence sources; conflicts are `needs_review`; the owner may reject this and accept the recorded loss |
| Apply truth | `tasks.metadata.meetingProposalId` treated as proof; CAS results ignored; throw-after-write unreconciled; crash-before-dispatch advice wrong | A dedicated immutable `tasks.created_by_proposal_id` link (UNIQUE partial index) written in the same SQLite transaction as the task, plus a checked receipt; metadata is provenance only, never authority |
| Recovery | Marker + title matching; recovery scans only `approved`; no dispatch distinction | Six stored statuses + `dispatch_started_at` + link + `result_*`; explicit not-started / claimed-not-dispatched / dispatched-no-result / applied / failed-no-task / terminal / uncertain states; no title matching for proof |
| Bulk approval | "Approve selected" as a client-side loop | **Deferred.** Per-item approval only in v1 |
| Local extraction | "report-only or refused" | **PROPOSED:** local extraction may create clearly-labelled, app-validated proposals; it never writes canonical rows and never auto-applies. If the owner rejects this, local extraction refuses |
| V-10 | A blocking pre-B3 prerequisite mixed into the B3 matrix | A separate, genuine **P0 authority/security issue**; blocking activation of any meeting review that claims decisions are report-only, not a technical dependency of task-only B3 |
| Prerequisites | P-4/P-5/P-6/P-7/P-13/P-17 classifications blurred; P-2 duplicated P-3 | Corrected: P-4 optional/future gate, P-5 honesty/parallel, P-6 pre-C design artifact (a C gate, not a runtime code gate), P-7 separate residual reliability workstream (documented; not a B3 v1 gate), P-13 separate, P-17 expanded to every task metadata writer, P-2 subsumed by P-3 |
| Factual claim | Icelandic keywords in the `create_note` gate called mojibake | **Corrected:** the keywords are valid UTF-8 (`mötun`, `viðtök`, `atkvaði`, `aðgerð`); the P-1 authority reason stands, the encoding claim is withdrawn |

---

## 4. The seven guarantees this package must make checkable

A later independent reviewer should be able to determine, from this package and the named source:

1. **Normal meeting edits cannot silently misattribute proposals.** Pending-row reconciliation and
   apply-time revalidation expire or refresh; they never change frozen values.
2. **Identical source items cannot be incorrectly merged.** Distinct saved tokens produce distinct
   anchors; a tokenless item (including a tokenless duplicate) is `needs_review` with no proposal row;
   two distinct non-empty tokens are never merged.
3. **Approval cannot authorise an unexpected tool or project.** Rust storage allowlist + pre-apply
   allowlist + one-shot, project-bound, content-bound authority + five-way project binding.
4. **A crash or thrown executor cannot silently create a duplicate task during retry.** Claim CAS +
   a UNIQUE immutable task link + one transaction + no automatic retry; a retry needs a proven no-link
   failure and a fresh human approval.
5. **An uncertain result is never presented as confirmed success or confirmed failure.** The state
   table distinguishes applied (link + receipt) from unconfirmed (no proof) and the UI says so.
6. **Source evidence remains durable and auditable.** Canonical quote, scalar offset, item hash,
   token, certainty, per-field evidence, meeting date snapshot, extraction engine/version and the
   task link are all stored.
7. **Implementation reuses the existing executor, proposal store and authority stack.** One
   `atlas_action_proposals`, one `toolExecutor`, one `claim()`, one `createSystemAuthority`, one
   lifecycle gate; the task-link column and the transactional command are storage, not a second
   engine.

If any of these cannot be achieved, the package must say so rather than assume it. The remaining
unresolved owner decisions are listed in [`10-TRACEABILITY.md`](10-TRACEABILITY.md) §5.

---

## 5. Package index

| # | Document | What it decides or supplies |
|---|---|---|
| 0 | This README | Status, changes, guarantees, reading order |
| 1 | [`01-SCOPE-AND-OWNER-DECISIONS.md`](01-SCOPE-AND-OWNER-DECISIONS.md) | Scope, definitions, proposed owner decisions, non-goals |
| 2 | [`02-ADR-01-DECISION-MODEL.md`](02-ADR-01-DECISION-MODEL.md) | Decisions report-only; no table; no import; V-10 as separate P0; corrected fact |
| 3 | [`03-ADR-02-IDENTITY-AND-PERSISTENCE.md`](03-ADR-02-IDENTITY-AND-PERSISTENCE.md) | Corrected identity, evidence, reconciliation, occurrence, concurrency, persistence |
| 4 | [`04-ADR-03-APPLY-AND-RECEIPT.md`](04-ADR-03-APPLY-AND-RECEIPT.md) | Authority, atomic task receipt, CAS, throw/crash recovery, retry, cancellation |
| 5 | [`05-SCHEMA-ADDITIVE-REQUIREMENTS.md`](05-SCHEMA-ADDITIVE-REQUIREMENTS.md) | Exact proposed additive columns/indexes; no migration executed |
| 6 | [`06-PREREQUISITE-MATRIX.md`](06-PREREQUISITE-MATRIX.md) | Corrected P-0...P-17 with dependencies and measurable gates |
| 7 | [`07-AUTHORITY-AND-DATA-INTEGRITY-INVARIANTS.md`](07-AUTHORITY-AND-DATA-INTEGRITY-INVARIANTS.md) | The numbered invariants of the lock |
| 8 | [`08-FAILURE-AND-CONCURRENCY-MATRIX.md`](08-FAILURE-AND-CONCURRENCY-MATRIX.md) | Every failure/concurrency scenario and its truthful outcome |
| 9 | [`09-IMPLEMENTATION-SEQUENCE.md`](09-IMPLEMENTATION-SEQUENCE.md) | Minimal sequence, gates, stop conditions, deferred list |
| 10 | [`10-TRACEABILITY.md`](10-TRACEABILITY.md) | Every independent finding -> resolution; corrections; unresolved owner decisions |
| 11 | [`11-SOURCE-LEDGER.md`](11-SOURCE-LEDGER.md) | Source facts re-read at the baseline; what was not run |
| 12 | [`12-OWNER-APPROVAL-CHECKLIST.md`](12-OWNER-APPROVAL-CHECKLIST.md) | The sign-off surface, separated A/B/C/D/E |

Revision pointer: [`../REVISION-3.md`](../REVISION-3.md) and
[`../revision-4/CORRECTIVE-ADDENDUM.md`](../revision-4/CORRECTIVE-ADDENDUM.md). Revision record:
[`../../REVISION-RECORD.md`](../../REVISION-RECORD.md).

---

## 6. Recommended reading order

1. This README.
2. [`01-SCOPE-AND-OWNER-DECISIONS.md`](01-SCOPE-AND-OWNER-DECISIONS.md) - decide the scope and the
   proposed decisions.
3. [`03-ADR-02-IDENTITY-AND-PERSISTENCE.md`](03-ADR-02-IDENTITY-AND-PERSISTENCE.md) - the identity
   contract; this is where a normal edit would otherwise misattribute a proposal.
4. [`04-ADR-03-APPLY-AND-RECEIPT.md`](04-ADR-03-APPLY-AND-RECEIPT.md) - the apply contract; this is
   where a crash or a throw would otherwise create a duplicate or an uncertain result.
5. [`05-SCHEMA-ADDITIVE-REQUIREMENTS.md`](05-SCHEMA-ADDITIVE-REQUIREMENTS.md) - exactly what would
   be added, and what is not touched.
6. [`06-PREREQUISITE-MATRIX.md`](06-PREREQUISITE-MATRIX.md) - what must be fixed first.
7. [`10-TRACEABILITY.md`](10-TRACEABILITY.md) - proof that every review finding has a disposition.
8. [`12-OWNER-APPROVAL-CHECKLIST.md`](12-OWNER-APPROVAL-CHECKLIST.md) - the sign-off.

---

## 7. What this package does not do

- It does not implement extraction, a tool, a UI, a Rust command, a migration, a test change or a
  root documentation change.
- It does not approve its own recommendations.
- It does not claim runtime verification. No test suite, build, native harness, live provider,
  installer, migration drill or production database was run.
- It does not declare B3 implementation authorised.
- It does not edit the project root `README.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` or any
  nested instruction file.
- It does not reserve a schema version. The next free additive version is expected to be 43 at this
  baseline; the implementation must take the next free number when it starts.
- It does not delete, rewrite or silently reinterpret revision 2 or either independent review.

---

## 8. Current status

**B3 v1 ARCHITECTURE (A) AND B3-O9...B3-O18 - APPROVED 2026-10-28**
([`../B3-V1-OWNER-SIGNOFF.md`](../B3-V1-OWNER-SIGNOFF.md)).

**B PREREQUISITES - NOT SIGNED. NONE IMPLEMENTED.**

**B3 IMPLEMENTATION - NOT AUTHORISED.**

The owner can approve a narrowly scoped v1 and its prerequisite sequence from this package without
an unresolved identity, authority, receipt or recovery contradiction. That is the package's
completion condition, not a claim that implementation is ready.
