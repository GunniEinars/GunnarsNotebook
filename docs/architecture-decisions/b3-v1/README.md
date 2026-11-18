# B3 v1 - Owner-Approval Architecture Package (Revision 2)

> **HISTORICAL — REVISION 2. NOT THE CURRENT APPROVAL CANDIDATE.** The current candidate is
> revision 3 plus the revision 4 targeted correction:
> [`revision-3/README.md`](revision-3/README.md) and
> [`revision-4/CORRECTIVE-ADDENDUM.md`](revision-4/CORRECTIVE-ADDENDUM.md). This file and documents
> 01-11 are retained unchanged as the reviewed evidence trail; where they differ from revision 3 or
> revision 4, they are superseded **for decision purposes only**. In particular, the C gate and the
> supplied-field rule in this revision are not current.
>
> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This package is a decision aid and an architecture contract correction. It is **not** an
> implementation authorisation, a release note, or a certification.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`
> (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`)
>
> **Branch:** `feat/atlas-b2-project-intelligence`
> **Prepared:** 2026-10-27
> **Supersedes for decision purposes:** the *proposals* in `docs/architecture-decisions/`
> (11 documents, independently reviewed in
> [`reviews/INDEPENDENT-B3-ARCHITECTURE-REVIEW.md`](../reviews/INDEPENDENT-B3-ARCHITECTURE-REVIEW.md)).
> That reviewed package is **retained unchanged** as the evidence record and is not approved by this
> one.
>
> **Independent review verdict being answered:** `IMPLEMENTATION GATES NOT PASSED - B3 IS NOT READY
> TO IMPLEMENT AS DECIDED` (review, line 1160).
>
> **No implementation, product source, test, migration, schema, root IDE instruction, staging,
> commit, push, installation, provider call or production write was performed by this pass.** The
> only files written are inside this directory, plus `../REVISION-RECORD.md` and a revision pointer
> in `../README.md`. The reviewed ADRs are untouched.

---

## 0. Status vocabulary used everywhere in this package

| Token | Meaning | Authority |
|---|---|---|
| **APPROVED B2 BASELINE** | Proven behaviour of the accepted B2 source at `404f418`. It is the ground truth this package builds on. | The committed source. |
| **PROPOSED B3 ARCHITECTURE** | A decision the owner has **not** approved. Nothing in this class may be implemented or cited as settled. | Awaiting owner approval (this package). |
| **REQUIRED PREREQUISITES** | Corrections that must land and be independently verified **before** the corresponding B3 capability is activated. They are not B3 features. | Proposed; each needs owner authorisation. |
| **DEFERRED WORK** | Explicitly outside B3 v1. Not rejected forever; out of this scope, with a stated revisit trigger. | Deferred by this package. |

A statement without one of these labels is either a source fact (verified, see
[`11-SOURCE-VERIFICATION.md`](11-SOURCE-VERIFICATION.md)) or an open question.

---

## 1. What the owner is asked to approve

The owner is asked to decide **three separable things**, and this package deliberately does not
merge them:

1. **A. The B3 v1 architecture** - the scope statement and the three revised ADRs.
2. **B. The prerequisite sequence** - the corrections in
   [`05-PREREQUISITE-ACCEPTANCE-MATRIX.md`](05-PREREQUISITE-ACCEPTANCE-MATRIX.md), each with its
   own acceptance gate.
3. **C. Whether to start B3 implementation** - **not requested here, and not granted by this
   package.** A separate explicit implementation authorisation is required after A and B.

A fourth, separate authorisation is the documentation migration in
[`10-DOCUMENTATION-GOVERNANCE.md`](10-DOCUMENTATION-GOVERNANCE.md). It is defined here and **not
executed**; the root instruction files are untouched.

---

## 2. The proposed v1 in one paragraph

**PROPOSED B3 ARCHITECTURE:** B3 v1 turns a **saved meeting-minutes record** into
**evidence-grounded task proposals**, shows each proposal for **per-item human approval**, and
creates the canonical `tasks` row through the **existing one executor**. Tasks are the only
canonical apply target. Decisions may be extracted and displayed as **unapproved, report-only
findings**; they are never written to a decision register in v1. There is no `project_decisions`
migration, no import of the legacy `decisionActionTracker`, no Risk/RFI apply, no autonomous
background application, and **no new approval or executor infrastructure**.

The pipeline is:

```text
saved meeting_minutes row
  -> app-computed item identity + verbatim evidence
  -> bounded extraction (candidate findings only)
  -> durable proposal rows in atlas_action_proposals (source_kind = 'meeting')
  -> per-item human approve / decline (the existing proposal card)
  -> the one toolExecutor: create_task
  -> read-back + durable receipt + task source marker
```

Nothing canonical is written before the human approval. A refusal, an expiry, a failure or a
cancellation never becomes a success line.

---

## 3. Why this revision exists

The independent review reproduced the package's evidence and confirmed its direction, then found
five material contract problems that this revision must answer:

| Review finding | What this revision does |
|---|---|
| Legacy tracker import is unsafe and would launder V-10 output; its `meetingId` is a **note** id. | Removes the import entirely. The tracker is **untrusted historical material**; no import in B3, ever, without a separate authorised per-row migration. |
| Ordinal + text hash is not unique for duplicate statements, and the first save that materialises ids changes the item key. | Separates **identity** (meeting + item text hash + quote offset + stability token) from **locator** (persisted id / itemNo / ordinal); duplicate text needs distinct tokens or is refused; the stored locator resolves first; a pending row is promoted/refreshed across a token transition; a create is final per anchor. |
| `approved-proposal` is **exempt** from the high-impact approval card. | States the truth. Constrains v1 to `create_task`, which is not in `GATED_APPROVAL_TOOLS`, and validates the tool name against an authoritative allowlist at storage **and** again before apply. |
| A thrown executor leaves a proposal in `approved`; there is no recovery. | Defines `markFailed` on throw, bounded reconciliation by task marker, no automatic retry, and a manual occurrence-scoped retry. |
| The documentation canonical file should be tool-neutral. | Proposes `docs/PROJECT_DOCTRINE.md` as the one hand-edited normative source, with `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` as generated adapters carrying the same mandatory block, and the drift guard **before** any migration. |

The full disposition of every material review finding is in
[`09-REVIEW-FINDING-DISPOSITION.md`](09-REVIEW-FINDING-DISPOSITION.md).

---

## 4. What changed from the reviewed package

| Area | Reviewed package (v1) | This revision (v2) |
|---|---|---|
| B3 scope | Tasks + decisions + milestone impacts, owner decides | **Tasks only**, `create_task` only; decisions report-only findings |
| Decision model | Option C recommended, with a one-time tracker import | **Option A for v1**; Option C deferred to a separate owner decision; **no import** |
| ADR-02 identity | `id > no > ord` + text hash; ordinal key includes item | Identity = **meeting + item text hash + quote offset + stability token**; locator separate; duplicate text without distinct tokens is refused; a pending row is promoted/refreshed across a token transition |
| ADR-02 uniqueness | Caller-supplied `dedupeKey`; client-side supersede | Rust constructs the keys; atomic upsert; partial unique index on actionable rows |
| ADR-03 tools | `create_task`, `update_task`, `create_decision`; risk/RFI applies | **`create_task` only**; no apply/extract model tool; `apply_` classified as a write for the future |
| ADR-03 high-impact gate | Claimed the gate "still applies" | Corrected: `approved-proposal` is exempt; v1 tools must be non-gated; the proposal card is the human step |
| ADR-03 recovery | Process-death only | Covers the **thrown handler**, read-back, cancellation, receipts and safe retry |
| ADR-03 idempotency | Title check + marker | Marker injected by Rust into frozen args; claim CAS + marker lookup; honest title collision; no global `create_task` rule change |
| Prerequisites | 10 loose items | Ordered P-0...P-17 matrix with tests, independent verification and pre-B3/B3/separate classification |
| Tool counts | 127 / 104 / 23 | **128 / 105 / 23** (measured at HEAD) |
| Documentation canon | `CLAUDE.md` as authority | **`docs/PROJECT_DOCTRINE.md`** as the tool-neutral canon; adapters carry a generated mandatory block |

---

## 5. Package index

| # | Document | What it decides or supplies |
|---|---|---|
| 1 | [`01-B3-V1-SCOPE.md`](01-B3-V1-SCOPE.md) | The proposed v1 scope, definitions and non-goals |
| 2 | [`02-ADR-01-DECISION-MODEL.md`](02-ADR-01-DECISION-MODEL.md) | Decisions: report-only in v1; legacy tracker untrusted; V-10 containment; future canonical phase |
| 3 | [`03-ADR-02-MEETING-PROPOSAL-IDENTITY.md`](03-ADR-02-MEETING-PROPOSAL-IDENTITY.md) | Source identity, duplicate text, reorder, materialised ids, retries, concurrency, schema |
| 4 | [`04-ADR-03-REVIEW-APPLY-CONTRACT.md`](04-ADR-03-REVIEW-APPLY-CONTRACT.md) | Per-item approval, authority, states, recovery, idempotency, receipts, retry, cancellation |
| 5 | [`05-PREREQUISITE-ACCEPTANCE-MATRIX.md`](05-PREREQUISITE-ACCEPTANCE-MATRIX.md) | Ordered prerequisites, exact sources, tests, independent verification |
| 6 | [`06-DEFERRED-CAPABILITIES.md`](06-DEFERRED-CAPABILITIES.md) | What v1 does not do, and the trigger to revisit each |
| 7 | [`07-IMPLEMENTATION-SEQUENCING.md`](07-IMPLEMENTATION-SEQUENCING.md) | The minimal ordered sequence and stop conditions |
| 8 | [`08-OWNER-APPROVAL-CHECKLIST.md`](08-OWNER-APPROVAL-CHECKLIST.md) | The exact decisions to sign, separated into A/B/C/D |
| 9 | [`09-REVIEW-FINDING-DISPOSITION.md`](09-REVIEW-FINDING-DISPOSITION.md) | Every material review finding mapped to its disposition |
| 10 | [`10-DOCUMENTATION-GOVERNANCE.md`](10-DOCUMENTATION-GOVERNANCE.md) | Tool-neutral canon, adapters, facts/rules split, guard-first migration |
| 11 | [`11-SOURCE-VERIFICATION.md`](11-SOURCE-VERIFICATION.md) | Verified citations, corrections, evidence classes and method |

Parent revision record: [`../REVISION-RECORD.md`](../REVISION-RECORD.md).

---

## 6. Recommended reading order for the owner

1. This README.
2. [`01-B3-V1-SCOPE.md`](01-B3-V1-SCOPE.md) - decide whether the narrow scope is the one wanted.
3. [`02-ADR-01-DECISION-MODEL.md`](02-ADR-01-DECISION-MODEL.md) - decisions report-only; no import;
   V-10 must be contained before activation.
4. [`03-ADR-02-MEETING-PROPOSAL-IDENTITY.md`](03-ADR-02-MEETING-PROPOSAL-IDENTITY.md) - the identity
   contract; this is where a reorder or a first save would otherwise misapply.
5. [`04-ADR-03-REVIEW-APPLY-CONTRACT.md`](04-ADR-03-REVIEW-APPLY-CONTRACT.md) - the apply contract;
   this is where an approval could otherwise be announced without a write.
6. [`05-PREREQUISITE-ACCEPTANCE-MATRIX.md`](05-PREREQUISITE-ACCEPTANCE-MATRIX.md) - what must be
   fixed first, and how an independent reviewer proves it.
7. [`08-OWNER-APPROVAL-CHECKLIST.md`](08-OWNER-APPROVAL-CHECKLIST.md) - the sign-off, split into
   A/B/C/D.

---

## 7. What this package does not do

- It does not implement extraction, a tool, a UI, a Rust command, a migration, a test change or a
  root documentation change.
- It does not approve its own recommendations.
- It does not claim runtime verification. No test suite, build, native harness, live provider,
  installer, migration drill or production database was run.
- It does not declare B3 implementation authorised. A separate authorisation is required after the
  owner signs the checklist.
- It does not edit the project root `README.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` or any nested
  instruction file. The governance document defines the target and the guard; the migration is a
  separate task.
- It adds only a revision pointer to the parent package index
  ([`../README.md`](../README.md)); the reviewed ADRs, matrices and the independent review are
  retained unchanged.
- It does not reserve a schema version number. The next free additive version is expected to be 43
  at this baseline; the implementation must take the next free number when it starts.

---

## 8. Current status

**PROPOSED B3 ARCHITECTURE - AWAITING OWNER APPROVAL.**

**REQUIRED PREREQUISITES - NONE IMPLEMENTED.** The matrix is a proposal, not a work log.

**B3 IMPLEMENTATION - NOT AUTHORISED.**

The owner can approve a narrowly scoped v1 and its prerequisite sequence from this package without
any unresolved contradiction about proposal identity, authorization, dedupe, persistence or
executor recovery. That is the package's completion condition, not a claim that the implementation
is ready.
