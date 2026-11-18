# Architecture Decision Package - Revision Record

> This file records which decision package is current for owner review. It does not approve
> anything.

| Revision | Path | Status | Relationship |
|---|---|---|---|
| **v1** | `docs/architecture-decisions/` (11 documents) + `reviews/INDEPENDENT-B3-ARCHITECTURE-REVIEW.md` | **REVIEWED - NOT APPROVED** | The evidence record. The independent review's verdict applies to these proposals. |
| **v2** | `docs/architecture-decisions/b3-v1/` (11 documents + this record) | **REVIEWED - CONDITIONAL; NOT APPROVED** | The first owner-approval revision. It answers the v1 review and narrows B3 to a task-only v1. The independent v2 review found contract contradictions; it is retained unchanged as history. |
| **v3** | `docs/architecture-decisions/b3-v1/revision-3/` (README + 12 documents) + `b3-v1/REVISION-3.md` | **PROPOSED - AWAITING OWNER APPROVAL** | The owner-approval lock. It answers `reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md` and supersedes v2 **for decision purposes only**. |
| **v4** | `docs/architecture-decisions/b3-v1/revision-4/CORRECTIVE-ADDENDUM.md` | **PROPOSED - AWAITING OWNER APPROVAL** | Targeted documentation correction to v3, answering `reviews/INDEPENDENT-B3-V1-REVISION-4-FINAL-VERIFICATION.md`. It closes C-1 and C-2 by supersession, records M-1...M-8 in the checklist, and closes every remaining tokenless-`ord:` identity contradiction (§0.2, §12.1). Its saved-identity rule is authoritative for B3 v1. It is read with v3, not instead of it; it is not a new architecture revision and no Revision 5 exists. |

## Rules

1. **v1 is retained unchanged.** Its ADRs, matrices and review are the evidence trail. Do not edit
   them to match a later revision; that would erase what was reviewed.
2. **v2 is retained unchanged.** It was the first owner-approval candidate and was independently
   reviewed as **CONDITIONAL**. A statement in v2 that contradicts v3 is historical, not current.
3. **v3 + v4 is the current approval candidate.** v3 is the base package; v4 is the targeted
   correction that closes C-1 (the C gate), C-2 (the supplied-field rule) and every historical clause
   that admitted a tokenless `ord:` actionable proposal. v3 supersedes v1 and v2 **for decision
   purposes only**; v4 supersedes only the clauses named in its §0.2. **The v4 saved-identity rule is
   authoritative for B3 v1: an actionable meeting proposal requires a durable saved `id:` or unique
   `no:` token; `ord:`/`legacy:` are never actionable identities and a tokenless item has no
   proposal row.** Nothing here can be read as allowing a tokenless actionable proposal. Neither
   earlier revision is approved.
4. **No revision is approved** until the owner signs
   [`b3-v1/revision-3/12-OWNER-APPROVAL-CHECKLIST.md`](b3-v1/revision-3/12-OWNER-APPROVAL-CHECKLIST.md).
5. **No implementation is authorised** by any revision. v3 separates architecture approval (A),
   prerequisite approval (B), implementation start (C) and documentation migration (D).
6. **The source baseline is `404f418f8ed1e599300df372f5ed923af403be94`.** Documentation in this
   directory is uncommitted; source facts are labelled at HEAD in
   [`b3-v1/revision-3/11-SOURCE-LEDGER.md`](b3-v1/revision-3/11-SOURCE-LEDGER.md).

## Owner sign-off (2026-10-28)

**A (the architecture lock) and B3-O9...B3-O18 are APPROVED**, recorded in
[`b3-v1/B3-V1-OWNER-SIGNOFF.md`](b3-v1/B3-V1-OWNER-SIGNOFF.md). The owner signed a dedicated record
rather than the checklist's tick boxes, so the boxes are unchanged and the record is the decision.

**B (the prerequisite sequence), C (implementation start) and D (documentation migration) are NOT
granted.** Rule 4 above is satisfied for A and A5 only by that record; it still applies in full to B,
C and D. V-10 readiness (B3-O11's activation gate) is planned in
[`b3-v1/V-10-IMPLEMENTATION-READINESS.md`](b3-v1/V-10-IMPLEMENTATION-READINESS.md) and is **not**
implemented.

## Where to start

- Owner: [`b3-v1/revision-3/README.md`](b3-v1/revision-3/README.md), then
  [`b3-v1/revision-4/CORRECTIVE-ADDENDUM.md`](b3-v1/revision-4/CORRECTIVE-ADDENDUM.md), then
  [`b3-v1/revision-3/12-OWNER-APPROVAL-CHECKLIST.md`](b3-v1/revision-3/12-OWNER-APPROVAL-CHECKLIST.md).
- Reviewer: [`b3-v1/revision-3/10-TRACEABILITY.md`](b3-v1/revision-3/10-TRACEABILITY.md), then
  [`b3-v1/revision-3/11-SOURCE-LEDGER.md`](b3-v1/revision-3/11-SOURCE-LEDGER.md).
- Implementer (after C is signed): [`b3-v1/revision-3/09-IMPLEMENTATION-SEQUENCE.md`](b3-v1/revision-3/09-IMPLEMENTATION-SEQUENCE.md)
  and [`b3-v1/revision-3/06-PREREQUISITE-MATRIX.md`](b3-v1/revision-3/06-PREREQUISITE-MATRIX.md).
- History: [`b3-v1/README.md`](b3-v1/README.md) (v2), [`b3-v1/REVISION-3.md`](b3-v1/REVISION-3.md)
  (the v3 notice), [`b3-v1/revision-4/CORRECTIVE-ADDENDUM.md`](b3-v1/revision-4/CORRECTIVE-ADDENDUM.md)
  (the v4 correction), and the independent reviews.
