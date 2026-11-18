# Gunnars Notebook — Post-Discovery Architecture Decisions

> **STATUS: PROPOSED — NOT APPROVED.**
> This package is a decision aid, not an implementation authorisation. Nothing here has been
> installed, migrated, built, committed or executed. The B2 baseline and installed v3.79.36 are
> unchanged.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`
> (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`)
>
> Author: architecture verification pass, 2026-10-27.
> Inputs: the 13 documents under [`../architecture-discovery/`](../architecture-discovery/) plus an
> independent read of the source locations those documents cite.
>
> **Recommendations in this package are PROPOSED. No ADR is APPROVED.**

> **REVISION NOTICE (updated 2026-10-28):** this v1 package was independently reviewed and its
> verdict was `IMPLEMENTATION GATES NOT PASSED - B3 IS NOT READY TO IMPLEMENT AS DECIDED`
> ([review](reviews/INDEPENDENT-B3-ARCHITECTURE-REVIEW.md)). The **current owner-approval candidate
> is revision 3 plus the revision 4 targeted correction**:
> [`b3-v1/revision-3/README.md`](b3-v1/revision-3/README.md) and
> [`b3-v1/revision-4/CORRECTIVE-ADDENDUM.md`](b3-v1/revision-4/CORRECTIVE-ADDENDUM.md). Revision 2
> ([`b3-v1/README.md`](b3-v1/README.md)) is retained as history. The documents below are **retained
> unchanged as the reviewed evidence record** and are superseded **for decision purposes only**. See
> [`REVISION-RECORD.md`](REVISION-RECORD.md). Nothing in any revision is approved, and no
> implementation is authorised.

---

## 1. What this package answers

The Architecture Discovery established that B3 (meeting minutes → tasks/decisions) is **not
greenfield** but is **not ready to implement**. It left three decisions open (Discovery doc 11 §6):

1. **What is a decision?** (report-only, an existing entity, or a new canonical store)
2. **How is a meeting-originated proposal identified durably?**
3. **What is the review/apply granularity?**

This package resolves those three as **proposals**, validates the discovery's demonstrated defects,
separates the pre-B3 reliability work, and recommends a documentation-governance model.

It does **not**:

- modify application source, tests, schema, databases, settings or production data;
- implement B3, extraction, tools, UI, migrations or installers;
- approve or certify its own recommendations;
- claim runtime verification that was not performed.

---

## 2. Evidence rules

Every claim is labelled:

- **PROVEN** — read directly in source at the baseline.
- **INFERRED** — reasoned from multiple proved facts; not executed end-to-end.
- **NOT VERIFIED** — requires a built binary, native harness, live provider, real mailbox, installer,
  or a destructive/mutating action this pass was forbidden to perform.

Line numbers are from the baseline working tree. The working tree already contained seven tracked
documentation edits described by the discovery; this pass read the root files and the relevant docs
for the architecture claims and did not change any of them.

The discovery's own D-numbers are retained. New findings from this pass are numbered **V-01 … V-11**
and are listed in [`D-01-D-07-validation-matrix.md`](D-01-D-07-validation-matrix.md).

The `docs/architecture-discovery/` documents are **untracked working-tree files**, not part of the
baseline commit; they are cited as inputs, not as committed architecture. This package is likewise
new and untracked.

---

## 3. Safety state preserved

| Item | State |
|---|---|
| Git baseline | `404f418f8ed1e599300df372f5ed923af403be94` (verified) |
| Working tree | Pre-existing 7 tracked doc edits and 36 untracked discovery/evidence/archive paths, plus this new package; **not staged or committed** |
| Installed production | v3.79.36 — not launched, not changed |
| Frozen v3.79.37 installer | Not executed |
| Database / schema | Not opened, not migrated, not written |
| Build / installer | Not run |
| Cloud / local inference | Not called |
| New writes | Only this documentation directory |

No source, test, schema, IDE instruction or production file was edited.

---

## 4. Executive recommendation

### 4.1 The three ADRs (PROPOSED)

| ADR | Question | Recommendation | Status |
|---|---|---|---|
| [ADR-01](ADR-01-decision-model.md) | What is a decision? | **Option C — one new canonical `project_decisions` table** (schema v43), with the existing `decisionActionTracker` data imported once and the tracker retired to a legacy read-only adapter. Conditional on decisions being in B3 scope; if B3 is tasks-only, **Option A** (decisions remain report-only) and no decision store is built. | **PROPOSED** |
| [ADR-02](ADR-02-meeting-proposal-identity.md) | How is a meeting proposal identified? | **Extend `atlas_action_proposals`** with a meeting source identity (meeting id, app-computed item key, item reference, quote hash, item-text hash, meeting updated-at, extraction version). **No separate source-mapping table.** Correct the dedupe key so it is meeting- and item-scoped. | **PROPOSED** |
| [ADR-03](ADR-03-review-apply-contract.md) | What is the review/apply granularity? | **Option C — per-item approval with optional bulk selection**, using the existing durable proposal `claim()`/apply path, the one executor, `createSystemAuthority`, and `wasApplied()`. No whole-meeting batch and no per-kind batch. | **PROPOSED** |

### 4.2 Why this is the smallest coherent architecture

- **One executor stays one executor.** Every applicable proposal executes through
  `toolExecutor.execute()`; no second write path is introduced.
- **One proposal subsystem stays one.** Meeting proposals ride `atlas_action_proposals`; no second
  proposal store.
- **One source of truth for decisions.** The new table replaces an app_state cache-backed tracker
  rather than sitting beside it; the tracker's data is imported once.
- **No new agent, router, memory system or approval UI.** The review surface reuses the existing
  proposal-card pattern; the high-impact `ApprovalCard` remains reserved for deletes, filesystem
  writes and publication.
- **The evidence model is already written.** `b3Proposals.ts` already defines evidence validation,
  certainty, report-only kinds and structural dedupe; it is corrected, not replaced.

### 4.3 What must be true before implementation

1. The owner decides **B3 scope** (tasks only vs tasks + decisions + milestone impacts).
2. The owner approves or rejects **ADR-01, ADR-02 and ADR-03**.
3. The B3 contract defects **V-01** (dedupe key not meeting-scoped), **V-02** (create-field evidence
   not enforced) and **G-04/V-03** (legacy item ids not durable) are corrected in the contract and
   tests **before** extraction is built.
4. The pre-B3 authority/reliability issues **D-04, V-11, D-06 and D-07** are scheduled; they are
   directly on the meeting→task/decision surface.
5. The documentation current-state contradictions (schema, tool count, workers, Telegram claim
   verification) are corrected before the design is treated as current architecture.

### 4.4 What is explicitly not decided here

- Whether decisions are in B3 scope at all.
- Whether the owner accepts a schema migration (v43) for decisions and proposal source columns.
- Whether extraction is manual or automatic; cloud-only or local-capable.
- Whether two meetings with the same action title should create two tasks or link to one.
- Whether a proposal may be edited before approval.
- Whether historical decisions in the legacy tracker are imported or left as legacy.

See [`open-questions.md`](open-questions.md).

---

## 5. Headline validation results

### 5.1 Discovery findings that hold

- **D-01 / D-01b** — `historySummary` is passed by the renderer but neither written nor read by the
  Rust conversation commands; the localStorage mirror is read only on a thrown error, while the
  command returns `Ok(null)` for "no row". **PROVEN.**
- **D-02 / D-03** — `email_intel` and `communications` are read by different surfaces; `agent_action_log`
  and `atlas_activity` are different logs with different readers. **PROVEN.**
- **D-04** — `MeetingMinutesDialog.createTaskFromAtlas` sends `assignedTo`; Rust `task_create` reads
  `assignee`. **PROVEN.**
- **D-05** — the `meetingMinutes` Playbook calls `store_meeting_data`, which is implemented nowhere;
  it uses only the first action; automatic execution is quarantined. **PROVEN.**
- **D-06** — `MeetingIntelligence.createTaskFromActionItem` and `MeetingMinutesDialog.createItemTask`
  call `task:create` directly, bypassing executor dedupe/authority/provenance. **PROVEN.**
- **D-07** — the dialog's Atlas analysis decisions are not merged into the saved minutes; they are
  ephemeral. **PROVEN.**
- **G-04** — legacy meeting items without ids receive `i-${Math.random()}` at read time; the read
  tool does not print item ids. **PROVEN.**

### 5.2 Discovery findings that need correction

- **D-11's documentation correction is itself correct**: `api_server.rs:842` now calls
  `renderer_bridge::verify_execution_claim`; the root docs still say Telegram never runs a claim
  check. **PROVEN source; docs stale.**
- The discovery's proposal-status vocabulary says `rejected`; the actual stored status is
  **`denied`** (`proposals.rs:329-336`, `AtlasActionProposal` binding). Correction recorded in
  ADR-03.
- The discovery's B3 §2.1 says legacy `decisions`/`actionItems` are read in place; this is true, but
  `coerceMeeting` also **synthesizes** item ids (`i-d0`, `i-a0`) for those arrays, which are stable
  only while the array order is unchanged and are not persisted until a save. The proposal contract
  must treat them as legacy locators, not durable ids.

### 5.3 New findings (V-numbers)

| ID | Finding | Severity | Source |
|---|---|---|---|
| **V-01** | `b3Proposals.proposalDedupeKey` is **not meeting- or item-scoped**. The contract's own test asserts that proposals from `meeting-1` and `meeting-2` with the same title are duplicates. | **High** — wrong identity before B3 starts | `b3Proposals.ts:145-171`; `projectIntelligenceB3.test.ts:138-146` |
| **V-02** | `validateMeetingProposal` enforces `fieldEvidence` only for `update_task`; a `create_task` carrying a date or owner can pass with no evidence. | **High** — evidence contract weaker than documented | `b3Proposals.ts:222-237` |
| **V-03** | `read_meeting_minutes` formats items without ids; `formatMinutesForModel` uses `recordToMeeting`, whose `coerceItem` invents random ids. A model cannot cite a durable item. | **High** — blocks a model-driven item reference | `meetingMinutesService.ts:522-593`; `meetingMinutesTypes.ts:396-405` |
| **V-04** | `MeetingMinutesDialog.handleSave` writes the whole `data` blob with no `baseUpdatedAt`; `update_meeting_minutes` has CAS/re-read, the dialog does not. A concurrent patch can be overwritten. | Medium | `MeetingMinutesDialog.tsx:476-492`; `toolExecutor.ts:9718-9809` |
| **V-05** | `approveAndApplyProposal` can leave a row stuck in `approved` if the process dies after `claim()` and before `markApplied`; nothing reconciles it. | **High** for durable apply | `actionProposals.ts:279-353`; `proposals.rs:296-304` |
| **V-06** | `atlas_action_proposals.source_kind` validation accepts only `mission` or `communication`; the table has no meeting/item columns. | High — ADR-02 gap, as discovery said | `proposals.rs:137-151`; `database.rs:2211-2236, 2326-2330` |
| **V-07** | `INSERT OR IGNORE` returns the existing row for a duplicate key; a terminal (denied/applied/expired) row can swallow a new decision point unless the caller occurrence-scopes the key. | Medium — the communications producer already handles this; B3 must too | `proposals.rs:198-214`; `communications/proposals.ts:189-200` |
| **V-08** | `evidence_text` is truncated to 500 chars. A proposal quote longer than 500 chars is silently shortened for display and cannot be the revalidation source. | Medium | `proposals.rs:182-186` |
| **V-09** | A durable decision entity **does exist**: `decisionActionTracker` (app_state, project-bound, text/date/owner/status/meetingId). The discovery did not list it. | **High** for ADR-01 | `decisionActionTracker.ts:15-39, 74-99, 444-470` |
| **V-10** | The same tracker is written autonomously: `create_note` defers `processMeetingNoteWithAI` 45–60 s, which calls `addDecision`/`addAction` with no approval, evidence validation, lifecycle gate, cancellation or read-back. | **High** — authority violation on the decision surface | `toolExecutor.ts:5472-5528`; `aiIntegration.ts:76-117` |
| **V-11** | `apply_meeting_proposals` would be classified as a **read** by `writePredicate` (only `apply_workflow_proposals` is named; `apply_` is not a prefix). A new B3 apply tool must be named/classified deliberately. | **High** — silent gate bypass | `writePredicate.ts:46-76, 78-136` |

> V-10 and V-11 are the two most consequential findings this pass adds. V-10 means the existing
> decision store is not merely cache-backed; it is **already written outside the one executor's
> approval boundary**. V-11 means a carelessly named B3 apply tool would be invisible to the
> sandbox, review-turn veto, lifecycle gate and claim check.

---

## 6. Package index

| # | File | Contents |
|---|---|---|
| 1 | [`README.md`](README.md) | Executive recommendation, headline validation, index |
| 2 | [`ADR-01-decision-model.md`](ADR-01-decision-model.md) | Decisions: report-only vs existing entity vs new table |
| 3 | [`ADR-02-meeting-proposal-identity.md`](ADR-02-meeting-proposal-identity.md) | Durable meeting/item proposal identity and versioning |
| 4 | [`ADR-03-review-apply-contract.md`](ADR-03-review-apply-contract.md) | Whole-meeting vs per-kind vs per-item review/apply |
| 5 | [`D-01-D-07-validation-matrix.md`](D-01-D-07-validation-matrix.md) | Per-finding validation, V-findings, classifications |
| 6 | [`B3-dependency-graph.md`](B3-dependency-graph.md) | Minimal dependency graph and critical path |
| 7 | [`reuse-map.md`](reuse-map.md) | Existing infrastructure to reuse, with source references |
| 8 | [`reliability-remediation.md`](reliability-remediation.md) | Separate corrections, verification, non-bundling rules |
| 9 | [`documentation-governance.md`](documentation-governance.md) | Root-file comparison, canonical source, migration, guard |
| 10 | [`implementation-sequencing.md`](implementation-sequencing.md) | Recommended order, gates, scope boundaries |
| 11 | [`open-questions.md`](open-questions.md) | Owner decisions required before implementation |

---

## 7. Recommended reading order for the owner

1. This README.
2. [`ADR-01`](ADR-01-decision-model.md) — decide whether decisions are in scope and where they live.
3. [`ADR-02`](ADR-02-meeting-proposal-identity.md) — decide the durable meeting/item identity.
4. [`ADR-03`](ADR-03-review-apply-contract.md) — decide the review/apply granularity.
5. [`D-01-D-07-validation-matrix.md`](D-01-D-07-validation-matrix.md) — accept the prerequisite risk
   classification.
6. [`open-questions.md`](open-questions.md) — answer the questions that source cannot answer.
7. [`implementation-sequencing.md`](implementation-sequencing.md) — authorise a narrow plan, if any.

---

## 8. Bottom line

**B3 is a pipeline problem, not an architecture-greenfield problem.** The durable proposal
subsystem, the one executor, the authority/lifecycle stack, `wasApplied()`, `entity_links` and the
evidence-validation contract already exist. What is missing is:

- a **decision owner** that is canonical, reviewable and auditable (ADR-01);
- a **meeting/item source identity** that survives legacy coercion and meeting edits (ADR-02);
- a **per-item review/apply contract** that reuses the proposal subsystem instead of adding a fifth
  meeting→task path (ADR-03);
- three **contract corrections** before extraction (V-01, V-02, G-04/V-03);
- one **authority correction** on the existing decision writer (V-10).

The recommendations are **PROPOSED**. The owner can reject any of them; the evidence and the
alternatives are recorded so the rejection is informed.
