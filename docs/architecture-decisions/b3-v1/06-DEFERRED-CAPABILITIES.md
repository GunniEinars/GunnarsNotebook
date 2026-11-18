# 06 - Explicitly Deferred Capabilities

> **STATUS: DEFERRED WORK.** None of these is in B3 v1. None is rejected forever; each has a
> revisit trigger and a stated cost so it is not rediscovered as if it were new.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.
> **PROPOSED B3 ARCHITECTURE:** task-only v1, `create_task` only, decisions report-only.

---

## 1. Deferred by scope

| # | Capability | Why deferred | Revisit trigger | What it would require |
|---:|---|---|---|---|
| **D-1** | Canonical `project_decisions` register | A decision record needs a status lifecycle, evidence, supersession, hand-over and a backup drill; V-10 is still an unapproved writer; the owner's v1 outcome does not need it. | The owner wants "what did this project decide?" as a durable, queryable record; V-10 contained; a new owner decision. | A separate ADR revision, an additive migration, `lib/decisionStatus.ts`, Rust commands, UI, hand-over section, backup-drill assertions. |
| **D-2** | Legacy `decisionActionTracker` import | Its output is unapproved model text, its `meetingId` is a note id, it mutates superseded text, it has no enumeration API or dedupe. | The owner explicitly wants the old history and accepts per-row review. | A separate authorised migration with `legacy_unverified`, `origin='legacy_tracker'`, `legacy_key`, no `source_meeting_id` from a note id, per-row promotion. |
| **D-3** | Decision supersede / revoke / archive | Follows D-1; there is no decision row to transition. | D-1 approved. | Append-only chain; no text mutation; status owner; UI; hand-over. |
| **D-4** | `create_decision` / `list_decisions` tools | No decision register; a decision must not be model-authored in v1. | D-1 approved and a write-authority design exists. | A `create_` tool classified as a write, not advertised in v1, manual UI path, read-back. |
| **D-5** | Risk / RFI canonical apply | `project_risks` and `rfis` have no metadata column and no duplicate detection; the idempotency contract cannot be met without a schema change. | A durable marker/dedupe design is approved for those tables. | Schema change (marker or link table), create handlers with dedupe, evidence rules, apply contract. |
| **D-6** | `update_task` meeting proposals | Existing-row identity, mutation idempotency, no marker on the target, post-claim revalidation of a row the proposal does not own. | A v1 create-only pipeline is proven in use and the owner wants meeting-driven re-dating/re-assignment. | Target resolution, a durable mutation receipt, `diffUpdate`, a marker on the target, a new ADR revision. |
| **D-7** | Milestone impacts | Least evidenced and most consequential date change; no canonical target in v1. | The task pipeline is proven; a milestone evidence rule exists. | Target resolution, evidence, apply contract. |
| **D-8** | Automatic extraction on meeting save | Cost, consent and review-queue decisions; a save must not silently spend a provider call. | The manual path is proven and the owner accepts a visible, bounded automatic run. | A consent/quota design, a queue, a stop control, a provider-failure policy. |
| **D-9** | Autonomous / timer extraction | A new proactive surface; the loop's repeat/approval history argues against it. | A later proactive design with a budget, cancellation and a proposal-only output. | A whitelist entry, repeat guard identity, cost cap, cancellation token. |
| **D-10** | JARVIS worker extraction | Workers are read-only by contract; only the parent writes. | A parent-only proposal step is designed; workers still produce no writes. | A JARVIS step that raises proposals, not canonical rows. |
| **D-11** | Telegram / Playbook meeting->task | Same second-path problem; Playbooks are quarantined and the built-in handler is missing. | A one-path design routes them through the same proposal flow. | Tool bridge, approval, repeat guard, Playbook repair. |
| **D-12** | Edit a proposal before approval | The frozen arguments are the safety property; editing needs a new evidence/authority design. | The reviewer wants corrections in place rather than editing the meeting. | Re-evidence every edited field, re-freeze, re-bind authority, a new approval. |
| **D-13** | Whole-meeting / per-kind batch approval | No batch status exists; partial failure would be hidden. | Never as a shortcut; only if a durable batch record is designed. | A new batch record/transaction, per-item receipts, rollback semantics (which B3 deliberately lacks). |
| **D-14** | Two same-title meetings -> two tasks | `create_task`'s title rule is global and its blast radius is every caller. v1 refuses honestly. | Real use shows legitimate same-title tasks from different meetings being blocked. | A scoped source-marker exception in `create_task`, with a full caller inventory and tests. |
| **D-15** | Link a refused duplicate to an existing task | Linking is a provenance decision the extractor must earn; v1 refuses rather than silently links. | The extractor classifies "already represented" with evidence. | An explicit link action, `entity_links` validation, a new decision. |
| **D-16** | Task priority / status / tags / dependencies / hours from minutes | Not evidence-grounded for v1; `task_create` hardcodes `[]` for tags/dependencies in its INSERT, so supplied values would not persist. | A meeting source explicitly carries and evidences them, and the create handler is corrected. | Field evidence, handler correction, tests. |
| **D-17** | Meeting item id stabilisation as an automatic migration | Extraction must not write the meeting; a save is the human step. | The owner wants old meetings made stable without a save. | A separate authorised migration with a preview, a hash check and a rollback. |
| **D-18** | Durable extraction report / decision findings across restarts | Would be a store for report-only content; no canonical decision register in v1. | D-1 approved. | A decision register or a dedicated report record (decide which; do not add a third). |

---

## 2. Separate reliability workstreams (not B3)

| # | Work | Why separate | Trigger |
|---:|---|---|---|
| **S-1** | D-01 / D-01b conversation history round-trip | Independent of B3; B3 reads durable proposals and the meeting page, not chat history. | A long-conversation restart loses the summary; or a dedicated reliability pass. |
| **S-2** | V-04 meeting dialog CAS | The apply-time revalidation protects the proposal, not the minutes; a two-window test is needed first. | The editor and extraction are used concurrently; a user reports a lost edit. |
| **S-3** | D-05 Playbook handler/retirement | Quarantined; not on the B3 path. | A user tries Run Now on the meeting Playbook. |
| **S-4** | D-02 / D-03 store ownership | Product/ownership documentation; do not merge two histories blindly. | A surface claims one truth while reading the other. |
| **S-5** | D-08 `project_briefs` legacy labelling | Documentation accuracy; no B3 read. | A surface presents legacy prose as current. |
| **S-6** | D-10 mojibake cleanup | Unrelated user-visible text. | A dedicated cleanup pass. |
| **S-7** | D-12 `CreateTaskDialog` data-changed | UI refresh; outside B3. | Observed stale counts. |
| **S-8** | Documentation migration (P-13) | A separate authorised task; this package defines the target and guard only. | Owner authorises the docs task. |

---

## 3. Explicitly not deferred because they are prerequisites

The following are sometimes mistaken for "nice to have". They are **required** and are in
[`05-PREREQUISITE-ACCEPTANCE-MATRIX.md`](05-PREREQUISITE-ACCEPTANCE-MATRIX.md):

- V-10 containment (P-1).
- `assignedTo`/`assignee` and the direct meeting->task paths (P-2/P-3).
- `apply_` write classification (P-4).
- D-07 report-only labelling (P-5).
- The identity/evidence contract (P-6).
- The generic apply throw/recovery/read-back/cancellation (P-7).
- The Rust meeting storage validation and atomic upsert (P-8).
- The task marker and receipt (P-9).

---

## 4. What "never" means here

These are not deferred; they are **not to be built** for B3 v1 under any interpretation:

- A second executor, assistant, agent pool, router or memory store.
- A second proposal table or a source-mapping table.
- A second approval store, card or engine.
- A decision store in `meeting_minutes.data`, `meeting_intelligence` or `project_memory_assertions`.
- An import that treats a note id as a meeting id.
- A canonical write from extraction.
- A model-authored decision.
- A success line composed from the request.
- A batch approval transaction without per-item receipts.
- A weakening of `writePredicate`, mutation authority, lifecycle, `wasApplied` or the high-impact
  gate to make a workflow complete.
