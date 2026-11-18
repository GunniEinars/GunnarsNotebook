# 07 - Minimal Implementation Sequencing

> **STATUS: PROPOSED B3 ARCHITECTURE - AWAITING OWNER APPROVAL.**
> This is a sequence, not an authorisation. No step may start until the owner signs the checklist.
> No step is a commitment to a date or a size estimate.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. The sequence at a glance

```text
S0  Owner approval (no code)
S1  Pre-B3 safety corrections        P-1, P-2, P-3, P-4, P-5
S2  Pure contract corrections        P-6
S3  Generic apply corrections        P-7
S4  Meeting proposal storage         P-8
S5  Extraction pipeline              P-10 (identity + proposals only)
S6  Meeting revalidation branch      P-12
S7  Task idempotency + receipts      P-9
S8  Review UI                        P-11
S9  Acceptance + evidence package
```

P-13 (docs guard + facts) runs in parallel from S1. P-14/P-15/P-16 are separate tracks and are not
part of this sequence. P-17 (metadata preservation) lands with S7 before the marker is relied on.

**Critical path:** S0 -> S1 -> S2 -> S3 -> S4 -> S5 -> S6 -> S7 -> S8 -> S9.

---

## 2. Step detail

### S0 - Owner approval

**Input:** this package.
**Output:** a signed checklist (document 08) with A (architecture), B (prerequisites) and, separately,
C (implementation start) and D (docs migration).
**Gate:** no code before A and B. C is a separate explicit authorisation.
**Stop if:** the owner has not chosen the scope, or wants decisions canonical in v1, or wants a
tracker import. Those change the package, not the sequence.

### S1 - Pre-B3 safety corrections

- **P-1** V-10 containment.
- **P-2** `assignedTo`/`assignee` (or its removal with P-3).
- **P-3** retire the two direct meeting->task paths.
- **P-4** `apply_` write classification.
- **P-5** D-07 report-only labelling.

**Proof:** the source guards and fake-timer tests in P-1; the native meeting page shows no direct
create; `apply_` classifies as a write; the analysis decision section says "not saved".
**Gate:** each correction has a test that fails against the old source. No B3 UI may ship before P-1.
**Stop if:** removing the direct paths would break a workflow the owner still needs. In that case the
owner must choose between a redirect (which creates a second path and is not recommended) and a
temporary fix (P-2) with a written removal date.

### S2 - Pure contract corrections

- **P-6** identity, field evidence, normalisation, duplicate-text refusal, legacy report-only.

**Proof:** the contract tests in P-6; the cross-meeting assertion inverted and failing against the old
key; the module still has no production importer.
**Gate:** the contract is green and no production code imports it yet.
**Stop if:** the anchor design is rejected. Then stop; do not fall back to the ordinal key, which the
review disproved.

### S3 - Generic proposal apply corrections

- **P-7** throw -> `markFailed`, bounded reconciliation, read-back, cancellation, result parameters.

**Proof:** fault injection at each point; the durable row is read; the Rust suite with
`--test-threads=1`; existing Mission/communication tests unchanged.
**Gate:** a thrown handler never leaves `approved`; a recovered row is terminal; no duplicate; no
automatic retry.
**Stop if:** the fix would require a new status or a second approval store. It should not; if it
does, stop and report.

### S4 - Meeting proposal storage

- **P-8** additive columns/indexes, `atlas_meeting_proposal_upsert`, validation, keys, atomic
  transaction, bindings, IPC wrapper.

**Proof:** the Rust on-disk tests in P-8; a two-thread upsert; the partial unique index; the
migration drill on a **copy**; backup/restore preserves the columns; Mission/communication tests
unchanged.
**Gate:** one actionable row per anchor; no caller-supplied key; no `approved` expiry; the migration
is additive and re-runnable.
**Stop if:** the migration cannot be additive, or the existing consumers cannot stay compatible
without a broad change. Report the conflict; do not rewrite a live table.

### S5 - Extraction pipeline

- **P-10** raw read, app identity, candidate mapping, date resolution, proposals only.

**Proof:** the real-SQLite no-write diff; duplicate-text/legacy/reorder/first-save/frozen cases; the
provider-failure path; the prompt contains no durable UUID.
**Gate:** extraction writes proposals and no canonical row; a second run is idempotent; a legacy item
is report-only until saved; no meeting write.
**Stop if:** the extractor needs to write the meeting to stabilise ids. It must not; the human save
is the reconciliation.

### S6 - Meeting revalidation branch

- **P-12** `revalidateProposal` meeting branch, `describeProposal`, correlation.

**Proof:** each stale condition expires; a meeting edit elsewhere does not; a meeting proposal is not
a Mission; the label is a meeting label.
**Gate:** no meeting proposal reaches the Mission branch.
**Stop if:** the branch would need to change the Mission/communication behaviour. It should be
additive; if not, stop and report.

### S7 - Task idempotency and receipts

- **P-17** preserve task metadata on an ordinary edit (the dialog merges, never replaces).
- **P-9** marker injection, lookup, read-back, `result_*`.

**Proof:** two applies -> one task; crash/throw recovery; marker survives an ordinary UI edit
(P-17); title collision -> one existing row + failed receipt; read-back mismatch -> failed.
**Gate:** no duplicate task from any retry/recovery; no success without a read-back.
**Stop if:** the only way to distinguish same-title meetings is to change the global `create_task`
rule. Do not change it in v1; accept the honest refusal and defer D-14.

### S8 - Review UI

- **P-11** per-item cards, bulk loop, receipts, report-only section, restart, stale messaging.

**Proof:** the native WebView2 journey in P-11; restart; frozen refusal; bulk partial failure; no
success for a refusal; no edit-before-approve.
**Gate:** the UI never shows `approved` as done; a refused item is not counted as applied; the
report-only label is visible before the user relies on it.
**Stop if:** the only way to show the outcome is to compose it from the request. It must read the
row back; if not, stop.

### S9 - Acceptance and evidence

Run and record:

1. `npx tsc --noEmit` -> 0.
2. Full renderer unit suite.
3. Rust suite with `-- --skip export_bindings --test-threads=1`.
4. `npm run gen:bindings` if the Rust types changed (never bare `cargo test`).
5. ESLint 0 errors; `lint:ps1` clean (if any `.ps1` changed; none is expected).
6. Real-database migration/backup drills on a **copy**, with a seeded meeting proposal and a created
   task.
7. Native WebView2 on the built binary, isolated data root, outbound neutralised
   (`.e2e-tauri/neutralise-outbound.mjs` if a real copy is used).
8. A live provider extraction only if quality is claimed; otherwise mark it **NOT VERIFIED**.
9. The docs guard from P-13.
10. An evidence package that distinguishes PROVEN / VERIFIED / NOT VERIFIED and never calls a mock
    "production proof".

**Gate:** every gate above is green or explicitly NOT VERIFIED with a reason.
**Stop if:** any gate is skipped, a mock is counted as production, or the installer/upgrade path is
claimed without evidence.

---

## 3. Parallel and separate tracks

| Track | Can run beside | Why |
|---|---|---|
| P-13 docs guard + facts | S1-S9 | No runtime dependency; prevents designing against stale facts. |
| P-14 D-01/D-01b | any | Independent conversation boundary. |
| P-15 V-04 dialog CAS | S5-S8 | Independent data-loss fix; apply revalidation limits B3 exposure. |
| P-16 D-05 Playbook | any | Quarantined; not B3. |
| D-02/D-03 store ownership docs | P-13 | Documentation only. |

Do not merge these into the B3 change series.

---

## 4. Gates and stop conditions

| Gate | Passes when | Stop if |
|---|---|---|
| **G0 Decision** | Scope + ADRs + deferred list signed; implementation authorisation recorded separately | Any ADR unanswered; the owner asks for canonical decisions in v1 |
| **G1 Safety** | P-1...P-5 green, each test failing on old code | V-10 remains live; a direct meeting->task path remains |
| **G2 Contract** | P-6 green; old key/validator/locator fail | The contract still uses an ordinal-only identity or a title |
| **G3 Apply infrastructure** | P-7 green; throw/recovery/read-back/cancellation proven | A thrown handler can leave `approved`; a recovery can duplicate |
| **G4 Storage** | P-8 green; migration additive; one actionable row per anchor | A destructive migration; a caller-supplied key; an `approved` expiry |
| **G5 Extraction** | P-10 green; proposals only; idempotent; duplicate/legacy rules | Any canonical row written; any meeting write |
| **G6 Revalidation** | P-12 green; every stale condition expires | A meeting proposal reaches the Mission branch |
| **G7 Idempotency** | P-9 green; marker + receipt; no duplicate | A second task from one proposal; success without read-back |
| **G8 Native** | P-11 green on the built binary; restart; frozen; bulk stop | Only unit mocks pass |
| **G9 Acceptance** | S9 complete; docs guard green; evidence honest | A gate skipped; a mock counted as production; an installer claim without evidence |

---

## 5. What not to do

- Do not implement extraction before P-6.
- Do not ship a meeting surface before P-1.
- Do not add a second meeting->task path.
- Do not rely on the high-impact card for an approved proposal.
- Do not expose an `apply_*` tool without P-4 and a scope decision.
- Do not change `create_task`'s global duplicate rule for B3.
- Do not add a decision table, a tracker import, a Risk/RFI apply, an autonomous trigger or a new
  approval/executor.
- Do not compose a confirmation from the request.
- Do not call a mock-based test production proof.
- Do not migrate, install, launch or push as part of this design task.

---

## 6. Relative shape (not a schedule)

| Work | Relative size | Main risk |
|---|---|---|
| P-1 V-10 containment | small | removing a timer without changing `create_note` |
| P-2/P-3 meeting->task cleanup | small | deleting a workflow the owner still uses |
| P-4 write classification | small | a future `apply_*` read is misclassified (asymmetry is safe) |
| P-5 report-only label | small | UI wording |
| P-6 contract | small | getting the anchor/normalisation right |
| P-7 generic apply | medium | changing shared Mission/communication behaviour |
| P-8 storage | medium | transaction/concurrency/migration |
| P-10 extraction | medium | provider quality and identity mapping |
| P-12 revalidation | small/medium | branch order |
| P-9 idempotency | medium | marker durability and read-back |
| P-11 review UI | medium | honest partial failure and receipts |
| S9 acceptance | large | native/live evidence |

The risk is concentrated in **P-8/P-9/P-11** (storage, idempotency, honest UI), not in the extraction
prompt.
