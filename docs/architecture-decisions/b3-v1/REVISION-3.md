# Revision 3 notice - B3 v1 contract lock

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL. NOT AN IMPLEMENTATION AUTHORISATION.**

The current owner-approval candidate is **revision 3 plus the revision 4 targeted correction**:

- **[`revision-3/README.md`](revision-3/README.md)** — the base package.
- **[`revision-4/CORRECTIVE-ADDENDUM.md`](revision-4/CORRECTIVE-ADDENDUM.md)** — the targeted
  documentation correction that closes the independent Revision 4 review's C-1 (C gate) and C-2
  (supplied-field rule). Its §6.1 is the one authoritative dependency ordering and its §1.4 is the
  authoritative supplied-field rule. It is read with revision 3, not instead of it.

It answers the independent verdict
`CONDITIONAL - CORRECTIONS REQUIRED BEFORE OWNER APPROVAL`
([`reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md`](reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md)) and
the later `CONDITIONAL` verdict in
[`reviews/INDEPENDENT-B3-V1-REVISION-4-FINAL-VERIFICATION.md`](reviews/INDEPENDENT-B3-V1-REVISION-4-FINAL-VERIFICATION.md).

## What is retained unchanged

- The original 11 documents in this directory (`README.md`, `01`-`11`) are the **revision-2**
  proposed package and remain as written.
- Both independent reviews remain as written.
- Nothing here rewrites history or claims that the earlier package was approved.

## What is superseded for decision purposes

- The scope and the three ADRs in **revision 3** supersede revision 2 **for decision purposes
  only**.
- Revision 2's false mojibake claim, its metadata-marker proof, its terminal/occurrence rule, its
  missing evidence storage and its bulk-approval wording are corrected in revision 3. The correction
  record is [`revision-3/10-TRACEABILITY.md`](revision-3/10-TRACEABILITY.md) §10.
- The revision 4 addendum supersedes **only** the revision 3 clauses named in its §0.2. It closes
  C-1 (C requires P-3 and P-6; P-7 is a separate residual workstream, not a B3 v1 gate; V-10
  containment remains an activation requirement) and C-2 (only a source field used by the frozen
  proposal invalidates it), and it closes every tokenless `ord:` actionable-identity clause in §0.2
  and §12.1. Its saved-identity rule (`id:`, or unique `no:`; never `ord:`/`legacy:`) is
  authoritative for B3 v1. Everything else in revision 3 stands.

## Where to start

- Owner: [`revision-3/README.md`](revision-3/README.md), then
  [`revision-4/CORRECTIVE-ADDENDUM.md`](revision-4/CORRECTIVE-ADDENDUM.md), then
  [`revision-3/12-OWNER-APPROVAL-CHECKLIST.md`](revision-3/12-OWNER-APPROVAL-CHECKLIST.md).
- Reviewer: [`revision-3/10-TRACEABILITY.md`](revision-3/10-TRACEABILITY.md), then
  [`revision-3/11-SOURCE-LEDGER.md`](revision-3/11-SOURCE-LEDGER.md).
- Implementer (after C is signed): [`revision-3/09-IMPLEMENTATION-SEQUENCE.md`](revision-3/09-IMPLEMENTATION-SEQUENCE.md)
  and [`revision-3/06-PREREQUISITE-MATRIX.md`](revision-3/06-PREREQUISITE-MATRIX.md).

## Safety state

No application source, test, schema, migration, database, setting, build, installer, native harness,
provider call, production file, root IDE instruction, stage, commit or push was performed by this
revision. **No migration was executed.** B3 implementation remains **not authorised**.
