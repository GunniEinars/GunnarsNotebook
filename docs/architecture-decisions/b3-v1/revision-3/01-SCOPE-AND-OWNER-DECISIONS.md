# 01 - Revised B3 v1 Scope and Owner Decisions

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This document states the scope and the decisions the owner is asked to make. It does not
> authorise implementation.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. The outcome

A user opens a **saved meeting-minutes record**, asks the app to extract what the meeting committed
to, reviews **each proposed task** with the exact sentence and field evidence it came from, and
creates the canonical task only by approving that one item. A decision recorded in the meeting is
shown as an **unapproved, report-only finding** and creates no project record in v1.

That is the whole of B3 v1.

---

## 2. The pipeline and the three write classes

```text
saved meeting_minutes row (project-bound)
  |
  | app reads the RAW stored data blob; never coerceMeeting/coerceItem
  | app computes one canonical itemText, one content anchor, one saved token/locator (never a position)
  v
bounded extraction (cloud, or clearly-labelled local)
  -> candidate findings only; no canonical writes
  |
  | deterministic validation: quote present exactly once, item hash, field evidence,
  | duplicate-text rule, project bound, lifecycle permits proposals
  v
atlas_action_proposals (source_kind = 'meeting'; durable; frozen args; evidence)
  |
  | per-item review: quote, item, proposed fields, certainty, consequence, engine badge
  v
human approve (ONE item)  OR  human decline (ONE item)
  |
  | the ONE executor: create_task
  | one-shot, content-bound authority; lifecycle re-read; claim CAS; dispatch marker
  v
ONE SQLite transaction:
   tasks row + immutable tasks.created_by_proposal_id link
   proposal CAS approved -> applied with result_type/result_id/result_summary
  |
  v
display read-back (the transaction is the proof; the read-back is verification)
```

| Class | Example | Gate |
|---|---|---|
| **Canonical write** | `create_task` from an approved proposal | One executor, one-shot authority, project lifecycle, claim CAS, transaction, read-back |
| **Proposal write** | insert/refresh a meeting proposal row | Rust storage boundary: source validation, allowlist, atomic upsert; not a canonical record |
| **Report write** | one counts-only `atlas_activity` event | Existing activity writer; no canonical row |

Extraction performs the last two. It performs **no canonical write**, and a test must prove canonical
table counts are unchanged.

---

## 3. Scope boundaries

| Boundary | B3 v1 | Why |
|---|---|---|
| **Canonical apply target** | `tasks` only, and only `create_task` | The stated outcome is task creation. `update_task` adds existing-row identity, mutation idempotency and post-claim revalidation of a row the proposal does not own. Deferred. |
| **Decisions** | Extracted and displayed as unapproved, report-only findings | No decision register, no status, no second writer. |
| **Decision persistence** | None: no `project_decisions` table, no tracker write, no proposal row for a decision | A proposal row means "intent to change a row". A report-only finding has no apply path. |
| **Legacy tracker** | Untrusted historical material; never imported automatically | Its only production writer is the deferred V-10 path; its `meetingId` is a note id. |
| **Risk / RFI / submittal / CO / milestone applies** | None | No metadata/link/dedupe contract for those tables. Deferred. |
| **Autonomous application** | None | No loop, JARVIS worker, Playbook, Telegram, API or timer creates a task from a meeting. Extraction is a manual, user-invoked action. |
| **Approval infrastructure** | The existing proposal apply path and `createSystemAuthority`; **no new approval mechanism, store or engine** | The meeting review renders its own per-item card, but it calls the one apply path. The high-impact `ApprovalCard` is for deletes/filesystem/publication, not ordinary task creation. |
| **Executor** | The existing `toolExecutor`; **no second executor** | Every canonical write goes through it. The transactional task command is a storage operation called by the existing handler, not an execution engine. |
| **Extraction trigger** | Manual button on a saved meeting | No extraction on save, on a timer, in the loop, in JARVIS or in a Playbook. |
| **Local extraction** | **PROPOSED:** allowed only as clearly-labelled, app-validated proposals; never canonical writes, never auto-applied | The local 4B quality is NOT VERIFIED. Deterministic validation is identical; the card says the wording is locally produced. If the owner rejects this, local extraction refuses with a clear message. |
| **Proposal review** | Per-item only; **bulk approval is deferred** | No batch endpoint, no batch transaction, no whole-meeting approval. |
| **Decisions UI** | A labelled findings section: **"Report only - not saved as a decision"** | It must not imply a record that does not exist. |
| **Hand-over / backup** | No decision section; the proposal table and the task link are already in the derived backup | No decision record to hand over. |
| **One meeting->task path** | The B3 path is the only one **after P-3 retires the two direct paths** | Until P-3 lands, the B3 "one path" claim is false. This package states that condition. |

---

## 4. Definitions

### 4.1 Meeting item

A meeting item is one entry in the **raw stored** `meeting_minutes.data` blob:

- preferred: an object in `data.items[]`;
- legacy: an entry in `data.decisions[]` or `data.actionItems[]` (read-only, report-only, never a
  task proposal).

A canonical item has optional `id`, `itemNo`, `topic`, `content`, `actionBy`, `dateRequired` and
`isNew` (`meetingMinutesTypes.ts:29-37`). `topic` is the section heading; `content` is the detail;
`actionBy` is the responsible party; `dateRequired` is a date or free text.

The item is **addressed** by its saved identity token (`id:`, or a unique `no:`) and **identified**
by a content anchor plus that token. Position (`ord:`) is never a locator and never identity. A
tokenless item is `needs_review`. Section 3 of ADR-02 defines those terms.

### 4.2 Canonical itemText

```text
itemText = join("\n", [
  normaliseItemText(topic),
  normaliseItemText(content)
].filter(nonEmpty))
```

- `actionBy` and `dateRequired` are **not** part of `itemText`; they are separate evidence sources
  with their own canonical values and offsets.
- If both `topic` and `content` are empty, there is no item text and no task proposal.
- The action quote must be an exact substring of `itemText`.
- The item hash is SHA-256 of the UTF-8 bytes of `itemText`.

### 4.3 Evidence-grounded proposal

**PROPOSED.** A task proposal is evidence-grounded only when all hold:

1. `source_meeting_id` is a real `meeting_minutes.id`; the proposal project equals the meeting's
   project; the project is manageable at extraction (`canCreateProposal`) and at apply
   (`canApplyMutation`).
2. `source_item_key` is the app-computed saved identity (`id:`, or a unique `no:`) resolved from the
   raw blob; it is not a model id, not a `coerceItem`-generated id, and not a position.
3. `source_item_text_hash` is the SHA-256 of `itemText`.
4. `source_quote` is the canonical slice of `itemText` at `source_quote_offset`, is at most 500
   Unicode scalar values, and occurs exactly once in `itemText`.
5. `source_quote_offset` is a Unicode-scalar offset (not UTF-16, not bytes).
6. `certainty` is one of `confirmed | likely | hedged`, and `hedged` is never applicable.
7. Every supplied consequential field (`assignee`, `dueDate`) has `field_evidence` naming its
   source field (`actionBy`, `dateRequired`, or `item`), a canonical quote, and a Unicode-scalar
   offset; the quote resolves uniquely in that source.
8. The app, not the model, resolves a relative date against the **meeting date**; an unresolvable
   or conflicting date is omitted or refused, never guessed.
9. The proposal's frozen `tool_args` contain only the v1 field whitelist; Rust injects the project
   and the proposal id link. The model never supplies a key, hash, token, project or metadata.

### 4.4 Canonical task creation

A canonical task is created when, and only when:

1. one proposal was claimed (`pending -> approved`) exactly once;
2. the pre-claim and post-claim revalidations pass;
3. the existing `toolExecutor` executes the frozen `create_task`;
4. the task INSERT and the proposal receipt UPDATE commit in **one SQLite transaction**;
5. the proposal is `applied` with `result_type='task'` and `result_id` naming the task;
6. the task carries the immutable `created_by_proposal_id` link;
7. the row is read back for display verification.

A success line composed from the request is never a canonical creation. A UI click is not the
exactly-once guarantee.

### 4.5 Report-only finding

A report-only finding:

- has no status lifecycle, owner record, supersession or proposal row;
- is shown with its quote and certainty;
- is labelled **"Report only - not saved as a decision"**;
- disappears when the review closes and can be produced again by re-extraction;
- may contribute a **count only** to one `atlas_activity` event, never the decision text.

---

## 5. Proposed owner decisions

These are **candidates**, not decisions already authorised. The recommendation is this package's
proposal; the owner may reject or change any of them.

| ID | Proposed decision | Recommendation | If rejected |
|---|---|---|---|
| **B3-O1** | B3 v1 creates **task proposals only**. | Approve | A broader scope needs a new ADR and a new evidence/link design; stop. |
| **B3-O2** | Canonical apply target is **`create_task` only**. | Approve | `update_task` needs target identity, a mutation receipt and `diffUpdate`; defer. |
| **B3-O3** | Decisions remain **report-only**. | Approve | A decision register is a separate ADR, table, status vocabulary, hand-over and backup drill. |
| **B3-O4** | **No `project_decisions` table** in v1. | Approve | A table is a schema and product change; do not smuggle it into B3. |
| **B3-O5** | **No legacy tracker import.** | Approve | An import is a separate authorised, per-row, review-gated migration; the data stays in place. |
| **B3-O6** | **No Risk/RFI or `update_task` apply.** | Approve | Those registers lack the marker/link/dedupe contract; defer. |
| **B3-O7** | **No autonomous apply.** | Approve | A background writer is a new authority surface; it needs its own design. |
| **B3-O8** | **Per-item approval only; defer bulk approval.** | Approve | Bulk needs a durable batch record and proof each item was reviewed; defer. |
| **B3-O9** | Local extraction **may produce clearly unverified proposals, never canonical writes**. | Approve, with the engine badge and the same deterministic validation; if quality is unacceptable, refuse local extraction | If rejected, local extraction refuses with a clear message; no silent cloud call. |
| **B3-O10** | `actionBy` and `dateRequired` may be proposed **only with exact field-level source evidence**. | Approve; conflicts are `needs_review`; the structured field is preferred over prose | If rejected, state that P-3 loses the owner/date the current meeting UI records and record the loss. |
| **B3-O11** | V-10 is a **separate security/authority P0** to be contained before B3 activation. | Approve as a blocking P0 for any meeting review that claims decisions are report-only; not a technical dependency of task-only B3 | If treated as non-blocking, the app-wide "decisions are not written" claim is false while the timer is live. |
| **B3-O12** | Documentation governance remains a **separate workstream**. | Approve separately; it is not a B3 runtime gate | The root docs remain stale; the B3 design must not be validated against them. |
| **B3-O13** | Apply-tool write classification must be correct **before the tool is exposed or executed**. | Approve as a gate; P-4 is optional in v1 because no apply tool exists | Do not expose any `apply_*` tool until `writePredicate` classifies it as a write and the gates see it. |
| **B3-O14** | The durable proposal->task link is **`tasks.created_by_proposal_id`** (immutable, UNIQUE partial index), with the task INSERT and proposal receipt in **one transaction**; `tasks.metadata` is provenance only, never proof. | Approve; this is the only design here that meets the no-duplicate/no-uncertain guarantee | Without it, an uncertain receipt state remains and retry must be refused; the delivery guarantee is weaker. |
| **B3-O15** | A meeting-date correction **expires** any date-bearing pending/approved proposal; a non-date-bearing proposal survives. | Approve | Re-resolving and re-approving silently is rejected; the old date could be misattributed. |
| **B3-O16** | A **manual** retry after a dispatched-but-uncommitted attempt is allowed only when the atomic link proves no task exists, the proposal is an original `failed` with `result_type=''`, and a **fresh human approval** is given. Automatic retry never exists. | Approve | If rejected, the action is an honest loss; the UI must say so and remove any "re-extract" advice. |

**These are all PROPOSED.** The checklist in document 12 is where they are signed.

---

## 6. Genuinely unresolved owner decisions

The contract resolves the architecture; these choices still need the owner:

1. **B3-O9 local extraction** - allow clearly-labelled local proposals, or refuse local extraction.
2. **B3-O10 structured `actionBy`/`dateRequired`** - include them as evidence, or accept the
   recorded loss of owner/date.
3. **B3-O14 atomic task link** - approve the additive `tasks.created_by_proposal_id` column and the
   transactional command, or accept a weaker receipt guarantee.
4. **B3-O15 meeting-date correction** - expire date-bearing proposals, or define a re-resolution
   flow with a fresh approval.
5. **B3-O16 retry after dispatch** - safe manual retry with link proof, or honest loss.
6. **B3-O11 V-10 blocking** - block B3 activation on V-10 containment, or run it as an independent
   P0 with the app-wide claim corrected.
7. **B3-O12 documentation governance** - authorise the separate docs workstream now or later.

Everything else in the scope is a technical consequence of these choices and is specified in
ADR-02/ADR-03.

---

## 7. One-path condition and background-apply guard

**S-1 from the independent review is accepted.** Until **P-3** retires the two direct paths,
`MeetingIntelligence.createTaskFromActionItem` and `MeetingMinutesDialog.createItemTask` /
`createTaskFromAtlas` call `task:create` directly. B3's "one meeting->task path" claim is therefore
**conditional on P-3**, not a property of B3 itself.

**PROPOSED structural guard (C-19):**

- no file under `src/renderer/lib/autonomousAgent/`, `src/renderer/lib/jarvis/`,
  `src/renderer/lib/playbooks/`, the Telegram bridge, the Rust API server or the renderer bridge may
  import or call `atlas_meeting_proposal_upsert`, the transactional task-apply command,
  `approveAndApplyProposal` for a meeting proposal, or the meeting review service;
- only the meeting review surface may call the meeting apply;
- only `actionProposals.ts` sets `proposalApplicationId`; no tool schema, context builder, background
  module or model-supplied arg may set it;
- `create_task` remains in the autonomous whitelist for ordinary task creation, which is a different
  action;
- the guard fails on the old source if a forbidden import is added.

**S-2:** the current source has no background caller of the meeting apply (the only two
`approveAndApplyProposal` callers are UI components for their own sources), but absence of a caller
is not a structural guard. The guard above is required.

**S-3:** the new Rust command is a meeting-source **proposal writer** and a storage-level task-apply
command, not a canonical writer for arbitrary rows. It is not a second executor.

---

## 8. Local extraction contract (PROPOSED)

If **B3-O9** is approved:

- the extraction service records `extraction_engine = 'cloud' | 'local'` on every proposal;
- a local run never calls a cloud adapter; a cloud run must pass the existing `cloudConsent`
  interactive request grant bound to the meeting/project/content/payload digest, and a denial,
  mismatch, expiry or headless run sends nothing;
- the local model receives the same bounded candidate list and returns only candidate numbers,
  quotes, title/description, assignee phrase, date phrase and certainty; it never returns a durable
  id, key, project, token, hash or metadata;
- the app performs the same deterministic validation and evidence resolution for both engines;
- a local proposal's card says **"Locally extracted - wording unverified; quote and fields are
  app-validated"**;
- local extraction writes proposals only; it never writes a task, decision, risk, RFI, link or
  meeting change;
- if the local model is unavailable or produces no valid candidate, the run fails honestly with a
  reason and no partial silent set;
- the owner may apply a local proposal through the same per-item approval; the human is the
  semantic check.

If **B3-O9** is rejected, the local path refuses with: "Local extraction is disabled in this
release. Switch to a cloud provider or review the meeting manually. Nothing was changed."

---

## 9. Apply-tool classification gate

`writePredicate.ts` has no `apply_` prefix today (`writePredicate.ts:78-136`). No apply tool exists
in v1, so V-11 is not live. **PROPOSED:** if an `apply_*` tool is ever exposed, before it is
advertised or executed:

1. `isWriteOperationName` classifies it as a write;
2. the sandbox, review-turn policy, lifecycle gate, mutation authority and claim check all see it;
3. a new scope decision names its allowlist, authority and approval path.

Adding `apply_` as a prefix is cheap future hardening but is **not** a v1 blocker (P-4).

---

## 10. Explicit non-goals for v1

- No canonical decision register, decision status, supersede/revoke, decision hand-over section.
- No import or migration of `decisionActionTracker` contents.
- No `record_decision` or `create_decision` tool.
- No Risk, RFI, submittal, change-order or milestone apply.
- No `update_task` proposal.
- No automatic extraction on save, on a timer, in the autonomous loop, in JARVIS or in a Playbook.
- No Telegram/API/Playbook/JARVIS meeting apply.
- No edit-before-approve.
- No bulk approval.
- No new approval mechanism, approval store, executor, agent, router or memory store.
- No change to `create_task`'s global title-duplicate rule.
- No schema change beyond the additive proposal/task-link columns in document 05.
- No docs migration in this task; governance is separate.
- No source, test, migration or production change in this pass.

---

## 11. Owner decision required

Confirm, change or reject the candidates in section 5. The sign-off surface is
[`12-OWNER-APPROVAL-CHECKLIST.md`](12-OWNER-APPROVAL-CHECKLIST.md). Approving the scope does not
authorise implementation.
