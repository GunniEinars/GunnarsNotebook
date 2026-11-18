# 09 - Minimal Implementation Sequence and Explicit Deferrals

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This is a sequence, not an authorisation. No step may start until the owner signs the checklist and
> C is separately granted.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. The sequence at a glance

```text
S0  Owner approval (A architecture, B prerequisites; C/D separate)
S1  Pre-B3 safety: P-1, P-3 (+P-2 guard), P-5; P-4 optional
S2  B3 design: P-6 pure contract correction (the pre-C design gate)
S3  Separate reliability workstream (not B3): P-7
S4  Proposal + task-link storage: P-8
S5  Extraction: P-10 (proposals only)
S6  Revalidation + pending reconciliation: P-12
S7  Metadata provenance audit: P-17
S8  Atomic task apply + recovery: P-9
S9  Review UI: P-11
S10 Acceptance + evidence
```

P-13 (docs guard/facts) runs in parallel and is a separate workstream. P-14/P-15/P-16 are separate
tracks. Do not merge them into the B3 change series.

**Critical path:** S0 -> S1 -> S2 -> S4 -> S5 -> S6 -> S7 -> S8 -> S9 -> S10. S3 is a separate
reliability workstream and is **not** on the B3 critical path.

**C gate correction:** C (implementation start) requires the **C gates**: **P-3 and P-6** (and P-4
only if an apply tool is exposed). **P-6 is the pre-C design artifact**, a pure module with no
production importer, not a runtime code gate. **P-7 is a separate residual reliability workstream**:
it remains documented, but it is not a C gate and not a required B3 v1 implementation dependency.
**P-1 and P-5 are activation gates**, not code-start gates: P-1 before any meeting review that claims
decisions are report-only is enabled, P-5 before the review UI ships. The package recommends P-1
first. P-8/P-9/P-10/P-11/P-12/P-17 are B3 implementation. Revision 4 §6.1 is the one authoritative
dependency ordering.

---

## 2. Step detail

### S0 - Owner approval

**Input:** this revision.
**Output:** a signed checklist (document 12) with A (architecture), B (prerequisites), and separately
C (implementation start) and D (documentation migration).
**Gate:** no code before A and B. C is a separate explicit authorisation.
**Stop if:** the owner has not chosen the scope, wants decisions canonical in v1, wants a tracker
import, or rejects the atomic task link without accepting the weaker uncertain-receipt contract.

### S1 - Pre-B3 safety

- **P-1** V-10 containment (separate P0).
- **P-3** retire the two direct meeting->task paths.
- **P-2** source guard (subsumed by P-3).
- **P-5** D-07 report-only labelling (parallel).
- **P-4** `apply_` classification (optional; not a v1 blocker).

**Proof:** source guards; fake-timer test; native meeting page has no direct create; the analysis
decision section says "not saved"; `apply_` classifies as a write if added.
**Gate:** each correction has a test that fails against the old source. No meeting review that claims
decisions are report-only ships before P-1.
**Stop if:** removing the direct paths breaks a workflow the owner still needs. The owner must choose
between a temporary fix (P-2) with a written removal date and stopping; do not redirect through the
executor (that is a second path).

### S2 - B3 design (pure contract)

- **P-6** identity, `itemText`, one normaliser, scalar offsets, field evidence, duplicate-text
  refusal, legacy report-only, promotion/supersede/terminal rules.

**Proof:** the contract tests in P-6; the cross-meeting assertion inverted and failing against the
old key; a tokenless item refused with `needs_review` and no row; a title change on a `no:`-token
row superseding rather than promoting; an astral + Icelandic parity fixture; the module still has no
production importer.
**Gate:** the contract is green and no production code imports it yet.
**Stop if:** the anchor design is rejected. Do not fall back to the ordinal-only key.

### S3 - Separate generic proposal apply reliability (not a B3 gate)

> **SEPARATE WORKSTREAM — NOT A B3 GATE.** This step is documented so P-7 is not silently dropped. It
> does not block C, B3 v1 implementation or B3 acceptance, and it may run independently or later.

- **P-7** throw classification, bounded reconciliation, CAS checks, read-back, cancellation, result
  parameters, dispatch marker hook.

**Proof:** fault injection at each point; the durable row is read; the Rust suite with
`--test-threads=1`; existing Mission/communication tests unchanged.
**Gate:** a thrown handler never leaves `approved`; a recovered row is terminal or applied from
proof; no duplicate; no automatic retry; a failed CAS is reported truthfully.
**Stop if:** the fix would require a new status or a second approval store. It should not.

### S4 - Proposal + task-link storage

- **P-8** additive columns/indexes (document 05), `atlas_meeting_proposal_upsert`, Rust validation,
  keys, atomic upsert, `tasks.created_by_proposal_id`, the proposal-bound `task_create` branch,
  bindings, IPC wrappers.

**Proof:** Rust on-disk tests; two-thread upsert; partial unique indexes; promotion collision;
occurrence validation; atomic task+receipt fault injection; migration drill on a **copy**;
backup/restore preserves the columns/link/chain; Mission/communication tests unchanged.
**Gate:** one actionable row per anchor; no caller-supplied key; no `approved` expiry; the task and
receipt commit together; the migration is additive, re-runnable and downgrade-compatible.
**Stop if:** the migration cannot be additive, the transaction would deadlock, the bundled SQLite
cannot create the partial index, or the existing consumers need a broad rewrite. Report the conflict;
do not rewrite a live table.

### S5 - Extraction

- **P-10** raw read, `itemText`, app identity, candidate mapping, structured fields, date resolution,
  local/cloud engine, proposals only.

**Proof:** real-SQLite no-write diff; duplicate-text/legacy/reorder/first-save/frozen cases;
`actionBy`/`dateRequired` cases; astral/offset case; provider failure; local no-cloud/no-canonical
case; prompt contains no durable UUID.
**Gate:** extraction writes proposals and no canonical row; a second run is idempotent; a legacy item
is report-only until saved; no meeting write; a local proposal is labelled.
**Stop if:** the extractor needs to write the meeting to stabilise ids. It must not; the human save
is the reconciliation.

### S6 - Revalidation and pending reconciliation

- **P-12** `revalidateProposal` meeting branch, `describeProposal`, correlation, pending-row
  reconciliation.

**Proof:** each stale condition expires; a meeting edit elsewhere does not; a meeting-date change
expires a date-bearing proposal; edit/delete/re-add/reorder reconcile; a meeting proposal is not a
Mission; the label is a meeting label.
**Gate:** no meeting proposal reaches the Mission branch; no stranded pending card; the correlation
id names the meeting.
**Stop if:** the branch would need to change Mission/communication behaviour. It should be additive.

### S7 - Metadata provenance audit

- **P-17** every `task:update` metadata writer merges or omits; `EditTaskDialog` merges.

**Proof:** seed a task with metadata; edit through the real dialog; read back; repo-wide source
guard; the link survives.
**Gate:** no bare metadata replacement; the provenance keys survive ordinary edits. The atomic link,
not metadata, is the proof.
**Stop if:** a caller cannot be changed without a broad task-editor rewrite. Report; the link still
protects correctness, but provenance may be lost.

### S8 - Atomic task apply + recovery

- **P-9** proposal-bound `task_create`, transaction, link, receipt, `classifyAfterThrow`,
  reconciliation, retry rules.

**Proof:** two applies -> one task; crash before dispatch -> failed/no-write + safe retry; crash after
commit -> applied; throw before/after commit; concurrent apply; title collision; read-back mismatch;
edited task; sandbox; cancellation; stale source inside the transaction.
**Gate:** no duplicate task from any retry/recovery; no success without link+receipt; uncertain is
labelled uncertain; no automatic retry.
**Stop if:** the only way to distinguish same-title meetings is to change the global `create_task`
rule. Do not change it in v1; accept the honest refusal and defer D-14.

### S9 - Review UI

- **P-11** per-item cards, receipts, report-only section, restart, stale messaging, sandbox message,
  local badge, no bulk, no edit-before-approve.

**Proof:** the native WebView2 journey in P-11; restart; frozen refusal; stale cards; no success for
a refusal; no bulk control; no direct `task:create`.
**Gate:** the UI never shows `approved` as done; a refused item is not counted as applied; the
report-only label is visible; a local proposal is labelled; an uncertain result is uncertain.
**Stop if:** the only way to show the outcome is to compose it from the request. It must read the row
back; if not, stop.

### S10 - Acceptance and evidence

Run and record:

1. `npx tsc --noEmit` -> 0.
2. Full renderer unit suite.
3. Rust suite with `-- --skip export_bindings --test-threads=1`.
4. `npm run gen:bindings` if Rust types changed (never bare `cargo test`).
5. ESLint 0 errors; `lint:ps1` clean (if any `.ps1` changed; none is expected).
6. Real-database migration/backup drills on a **copy**, with a seeded meeting proposal, a created
   task, the link and the receipt.
7. Native WebView2 on the built binary, isolated data root, outbound neutralised
   (`.e2e-tauri/neutralise-outbound.mjs` if a real copy is used).
8. A live provider extraction only if quality is claimed; otherwise mark it **NOT VERIFIED**.
9. The docs guard from P-13, or mark it a separate outstanding workstream.
10. An evidence package that distinguishes PROVEN / VERIFIED / NOT VERIFIED and never calls a mock
    "production proof".

**Gate:** every gate above is green or explicitly NOT VERIFIED with a reason.
**Stop if:** any gate is skipped, a mock is counted as production, or the installer/upgrade path is
claimed without evidence.

---

## 3. Parallel and separate tracks

| Track | Can run beside | Why |
|---|---|---|
| P-13 docs guard + facts | S1-S10 | No runtime dependency; prevents designing against stale facts. |
| P-14 D-01/D-01b | any | Independent conversation boundary. |
| P-15 V-04 dialog CAS | S5-S9 | Independent data-loss fix; the atomic task command already re-reads the meeting under `BEGIN IMMEDIATE`. |
| P-16 D-05 Playbook | any | Quarantined; not B3. |
| D-02/D-03 store ownership docs | P-13 | Documentation only. |

Do not merge these into the B3 change series.

---

## 4. Gates and stop conditions

| Gate | Passes when | Stop if |
|---|---|---|
| **G0 Decision** | Scope + ADRs + deferred list signed; implementation authorisation recorded separately | Any ADR unanswered; the owner asks for canonical decisions in v1 |
| **G1 Safety** | P-1 and P-3 green, each test failing on old code; P-2 guard; P-5 parallel before the review UI; P-4 optional | V-10 remains live; a direct meeting->task path remains; a meeting review claims report-only decisions before P-5/P-1 |
| **G2 Contract** | P-6 green; old key/validator/locator fail; a title change on a `no:`-token row supersedes rather than promotes; a tokenless item is refused (no row) | The contract still uses an ordinal/position or a title as identity |
| **G3 Separate generic apply (not a B3 gate)** | P-7 green; throw/CAS/recovery/read-back/cancellation proven | A thrown handler can leave `approved`; a recovery can duplicate; a false CAS is reported as the intended state. This gate does not block B3 v1. |
| **G4 Storage** | P-8 green; migration additive/downgrade-compatible; one actionable row per anchor; task+receipt atomic | A destructive migration; a caller-supplied key; an `approved` expiry; a task without receipt on the atomic path |
| **G5 Extraction** | P-10 green; proposals only; idempotent; duplicate/legacy/structured/offset rules | Any canonical row written; any meeting write; a local run claims canonical |
| **G6 Revalidation** | P-12 green; every stale condition expires; pending rows reconcile | A meeting proposal reaches the Mission branch; a stranded pending card |
| **G7 Idempotency** | P-9 green; link + receipt; no duplicate; title edit survives | A second task from one proposal; success without link+receipt; an uncertain result shown as success |
| **G8 Native** | P-11 green on the built binary; restart; frozen; stale; local badge; no bulk | Only unit mocks pass; a refusal shown as success |
| **G9 Acceptance** | S10 complete; docs guard green or explicitly separate; evidence honest | A gate skipped; a mock counted as production; an installer claim without evidence |

---

## 5. What not to do

- Do not implement extraction before P-6.
- Do not ship a meeting surface before P-1 if it claims decisions are report-only.
- Do not add a second meeting->task path.
- Do not rely on the high-impact card for an approved proposal.
- Do not expose an `apply_*` tool without P-4 and a scope decision.
- Do not change `create_task`'s global duplicate rule for B3.
- Do not add a decision table, a tracker import, a Risk/RFI apply, an autonomous trigger or a new
  approval/executor.
- Do not treat `tasks.metadata` or a title match as proof of application.
- Do not compose a confirmation from the request.
- Do not call a mock-based test production proof.
- Do not migrate, install, launch or push as part of this design task.

---

## 6. Explicitly deferred features (v1)

Reuse the revision-2 D-1...D-18 list, with these confirmations and changes:

| # | Deferred | Note |
|---:|---|---|
| D-1 | Canonical `project_decisions` register | No table/status/hand-over in v1. |
| D-2 | Legacy tracker import | Never automatic; separate authorised migration only. |
| D-3 | Decision supersede/revoke/archive | Follows D-1. |
| D-4 | `create_decision`/`list_decisions` tools | No decision tool in v1. |
| D-5 | Risk/RFI/submittal/CO/milestone apply | No marker/link/dedupe contract. |
| D-6 | `update_task` meeting proposals | Needs existing-row identity, receipt and `diffUpdate`. |
| D-7 | Milestone impacts | Least evidenced; no canonical target. |
| D-8 | Automatic extraction on save | Cost/consent/review queue. |
| D-9 | Autonomous/timer extraction | A new proactive surface. |
| D-10 | JARVIS worker extraction | Workers stay read-only; no proposal step in v1. |
| D-11 | Telegram/Playbook/API meeting->task | Structural guard forbids it. |
| D-12 | Edit a proposal before approval | Frozen args are the safety property. |
| D-13 | Whole-meeting / per-kind / **bulk approval** | **Bulk is explicitly deferred in v1**; no batch transaction. |
| D-14 | Two same-title meetings -> two tasks | Global rule unchanged; honest refusal. |
| D-15 | Link a refused duplicate to an existing task | Provenance decision deferred. |
| D-16 | Priority/status/tags/dependencies/hours from minutes | Not evidence-grounded; `task_create` hardcodes `[]`. |
| D-17 | Automatic item-id stabilisation | Extraction never writes the meeting; a save is the human step. |
| D-18 | Durable report-only findings | Would be a decision/report store; deferred with D-1. |
| D-19 | Entity link from the created task to its meeting | `entity_links` exists, but v1 writes no link; deferred. |
| D-20 | Meeting proposals in the chat situation block | The meeting review is the surface in v1. |
| D-21 | P-13 docs migration | Separate workstream. |
| D-22 | P-14/P-15/P-16 | Separate reliability tracks. |

**Not deferred, but not v1 blockers:** P-4 (`apply_` prefix) is required only before an apply tool is
exposed. P-1 is a separate P0 for activation, not a technical dependency of task-only B3.

---

## 7. Relative shape (not a schedule)

| Work | Relative size | Main risk |
|---|---|---|
| P-1 V-10 containment | small | removing a timer without changing `create_note` |
| P-3 meeting->task cleanup | small | deleting a workflow the owner still uses |
| P-5 report-only label | small | UI wording |
| P-4 write classification | small | a future `apply_*` read is misclassified |
| P-6 contract | small/medium | getting the identity/normalisation/offset right |
| P-7 generic apply (separate; not B3) | medium | changing shared Mission/communication behaviour |
| P-8 storage | medium/large | transaction/concurrency/migration/downgrade |
| P-10 extraction | medium | provider quality, identity mapping, local mode |
| P-12 revalidation | small/medium | branch order, pending reconciliation |
| P-17 metadata audit | small | repo-wide callers |
| P-9 atomic apply | medium/large | transaction correctness, throw/crash, retry |
| P-11 review UI | medium | honest partial failure, receipts, stale, no bulk |
| S10 acceptance | large | native/live evidence |

The risk is concentrated in **P-8/P-9/P-11** (storage, atomic receipt, honest UI), not in the
extraction prompt.
