# 01 - Proposed B3 v1 Scope Statement

> **STATUS: PROPOSED B3 ARCHITECTURE - AWAITING OWNER APPROVAL.**
> This document states the scope the owner is asked to approve. It does not authorise
> implementation.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. The outcome

> A user opens a **saved meeting-minutes record**, asks the app to extract what the meeting
> committed to, reviews **each proposed task** with the exact sentence it came from, and creates the
> canonical task only by approving that one item. A decision recorded in the meeting is shown as an
> **unapproved, report-only finding** and creates no project record in v1.

That is the whole of B3 v1. Everything else is explicitly deferred
([`06-DEFERRED-CAPABILITIES.md`](06-DEFERRED-CAPABILITIES.md)).

---

## 2. The one pipeline

```text
saved meeting_minutes row (project-bound)
  |
  |  app reads the RAW stored data blob; no coerceMeeting/coerceItem
  |  app computes one locator + one content anchor per candidate
  v
bounded extraction  ->  candidate findings (never canonical writes)
  |
  |  validate: quote present, project bound, consequential fields evidenced,
  |            duplicate text without distinct tokens refused, lifecycle permits proposals
  v
atlas_action_proposals  (source_kind = 'meeting'; durable; frozen tool args)
  |
  |  per-item review: quote, item, proposed task fields, certainty, consequence
  v
human approve (one item)  OR  human decline (one item)
  |
  |  the ONE executor: create_task
  |  one-shot, content-bound authority; lifecycle re-read; claim CAS
  v
tasks row  +  source marker in tasks.metadata  +  proposal receipt
  |
  v
read-back from the canonical store, then the receipt is written
```

No arrow in this diagram is a new subsystem. The proposal store, the claim, the executor, the
authority, `wasApplied()`, the lifecycle gate and the write predicate already exist. `entity_links`
also exists, but v1 writes no entity link (linking a task to its meeting is deferred).

---

## 3. Scope boundaries (proposed)

| Boundary | B3 v1 | Why |
|---|---|---|
| **Canonical apply target** | `tasks` only, and only `create_task` | The stated outcome is task creation. `update_task` adds existing-row identity, mutation idempotency and post-claim revalidation of a row the proposal does not own; it is deferred. |
| **Decisions** | Extracted and displayed as unapproved, report-only findings | The owner gets "what was decided" as information, without a decision register, a status lifecycle or a second writer. |
| **Decision persistence** | None in v1: no `project_decisions` table, no tracker write, no proposal row for a decision | A proposal row means "intent to change a row". A report-only finding has no apply path; storing it in the proposal store would give it a status it cannot earn. |
| **Legacy tracker** | Untrusted historical material; never imported automatically | Its only production writer is the unapproved deferred path (V-10); its `meetingId` is a note id; its supersede mutates the old text. |
| **Risk / RFI / submittal / CO applies** | None | `project_risks` and `rfis` have no metadata column and no duplicate detection, so the idempotency contract cannot be met without a schema change. |
| **Autonomous application** | None | No loop, JARVIS worker, Playbook, Telegram or timer creates a task from a meeting in v1. Extraction is a manual, user-invoked action. |
| **Approval infrastructure** | The existing proposal card and `createSystemAuthority`; **no new approval store, card or engine** | The high-impact `ApprovalCard` is for delete/filesystem/publication, not ordinary task creation. |
| **Executor** | The existing `toolExecutor`; **no second executor** | Every canonical write goes through it. |
| **Extraction trigger** | Manual button on a saved meeting, cloud-first | No extraction on save; no background extraction. Local mode is report-only or refused, not silently cloud. |
| **Proposal review** | Per-item; "approve selected" is N separate approvals | No batch endpoint, no batch transaction, no whole-meeting approval. |
| **Decisions UI** | A labelled findings section in the meeting review, clearly "Report only - not saved as a decision" | It must not imply a record that does not exist. |
| **Hand-over / backup** | No decision section in v1 | There is no decision record to hand over. The proposal table is already in the derived backup. |

---

## 4. Definitions that the rest of the package relies on

### 4.1 Evidence-grounded

A task proposal is evidence-grounded when all of the following hold:

1. `source_meeting_id` is a real `meeting_minutes.id` and the proposal's project equals the
   meeting's project.
2. `source_item_key` is an app-computed locator into the **raw stored** meeting blob, not a model
   id and not a `coerceItem` random id.
3. `source_item_text_hash` is the SHA-256 of the normalised item text at extraction.
4. `source_quote` is the canonical slice of the normalised item text at `source_quote_offset`, is at
   most 500 normalised characters, and occurs exactly once in the item. It is never the model's raw
   string re-stored.
5. `source_quote_offset` is the character offset of that quote in the normalised item text.
6. Every consequential task field (`dueDate`, `assignee`) carries its own `fieldEvidence` phrase that
   resolves to a unique span in the item text and is stored as the canonical slice of that span.
7. The app, not the model, resolves a due-date phrase against the **meeting date**; if the phrase
   cannot be resolved, no date is proposed.

### 4.2 Canonical task creation

A canonical task is created when, and only when:

1. one proposal was claimed (`pending -> approved`) exactly once;
2. the frozen `create_task` arguments were executed through `toolExecutor`;
3. `wasApplied()` is true; and
4. the created row was read back by id and matches the approved fields under the documented
   normalisation.

A success line composed from the request is never a canonical creation.

### 4.3 Report-only finding

A report-only finding is a decision or impact statement the extractor read from the meeting. In v1
it:

- has no status lifecycle, no owner record, no supersession and no proposal row;
- is shown with its quote and certainty in the meeting review;
- is explicitly labelled **"Report only - not saved as a decision"**;
- disappears when the review is closed, and can be produced again by re-extraction;
- may contribute a **count only** to one `atlas_activity` event, never the decision text.

### 4.4 The three write classes in v1

| Class | Example | Gate |
|---|---|---|
| Canonical write | `create_task` from an approved proposal | One executor, one-shot authority, project lifecycle, claim, `wasApplied`, read-back |
| Proposal write | inserting/refreshing a meeting proposal row | Rust storage boundary: source validation, allowlist, atomic upsert; not a canonical record |
| Report write | one counts-only `atlas_activity` event | Existing activity writer; no canonical row |

Extraction performs the last two. It performs **no canonical write**, and a test must prove the
canonical table counts are unchanged.

---

## 5. What "done" means for B3 v1

B3 v1 is done when a user can:

1. open a saved, project-bound meeting with at least one actionable item;
2. press Extract and receive durable proposals, or a truthful refusal with a reason;
3. see, for each proposal, the item, the verbatim quote, the proposed task fields and the certainty;
4. see decisions as report-only findings labelled "not saved";
5. approve or decline each proposal individually;
6. approve several as **N individual approvals**, with N receipts and honest partial failure;
7. see the canonical task id and title read back from the store after approval;
8. restart and see the same proposal states and the same created task;
9. edit the meeting, reorder items, save once, re-extract, or freeze the project and get truthful
   expiry/refresh behaviour, never a misapplied write;
10. get no duplicate task from a second extraction, a second click or a recovery;
11. get a truthful refusal when anything is stale, ambiguous, duplicate, frozen or failed.

Anything not in that list is scope.

---

## 6. Explicit non-goals for v1

- No canonical decision register, no decision status, no supersede/revoke, no decision hand-over
  section.
- No import or migration of `decisionActionTracker` contents.
- No `record_decision` or `create_decision` tool.
- No Risk, RFI, submittal, change-order or milestone apply.
- No `update_task` proposal.
- No automatic extraction on save, on a timer or in the autonomous loop.
- No JARVIS worker, Playbook, Telegram or background writer.
- No edit-before-approve.
- No new approval card, approval store, executor, agent, router or memory store.
- No change to `create_task`'s global title-duplicate rule.
- No schema change beyond the additive proposal columns described in ADR-02.
- No docs migration in this task; governance is defined, not executed.

---

## 7. Relationship to the approved B2 baseline

**APPROVED B2 BASELINE** is the committed source at `404f418`, schema 42. The installed production
release at this baseline is v3.79.36 (a binary built before this documentation revision); B3 v1 is
additive: it reads existing `meeting_minutes` rows, extends the existing
`atlas_action_proposals` table, and creates ordinary `tasks` rows. It removes no table, no column,
no tool and no existing behaviour except the two unguarded meeting->task shortcuts and the deferred
note writer (both prerequisites, not B3 features).

The B2 baseline remains authoritative until an approved implementation changes it. This package
does not.

---

## 8. Owner decision required

Confirm, change or reject:

1. Tasks only, `create_task` only.
2. Decisions report-only, not persisted as records.
3. No tracker import.
4. No Risk/RFI apply.
5. No autonomous application.
6. No new approval or executor infrastructure.
7. The prerequisite sequence in document 05.
