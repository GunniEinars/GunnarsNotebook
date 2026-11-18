# B3 — Reuse Map

> **STATUS: PROPOSED — NOT APPROVED.**
> What B3 should reuse, where it lives, and what it must not rebuild.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`

---

## 1. Principle

B3 is a **composition** of existing primitives:

```
meeting minutes (source)
   → app-computed item identity
   → bounded extraction (candidate, not authority)
   → durable proposal (atlas_action_proposals)
   → human review (per item)
   → one executor (toolExecutor)
   → canonical write (task / decision / risk / RFI)
   → read-back + source link + receipt
```

Every arrow already has an owner. The new work is the **meeting source identity**, the **decision
owner** (ADR-01), the **review surface**, and the **meeting revalidation branch** — not a new
pipeline.

---

## 2. Reuse table

| Need | Existing owner | Source | Reuse decision | Gap / caution |
|---|---|---|---|---|
| Durable proposal row | `atlas_action_proposals` | `database.rs:2211-2236`; `proposals.rs` | **Extend** with meeting source columns | `source_kind` validation must learn `meeting`; no meeting/item columns today |
| Frozen arguments | `tool_args` at create | `database.rs:2219`; `proposals.rs:166-176` | **Reuse** | Approval must never regenerate args |
| Proposal status | `pending/approved/applied/denied/failed/expired` | `database.rs:2223`; `proposals.rs:296-367` | **Reuse** | Actual word is `denied`, not `rejected`; failed is terminal |
| Exactly-once claim | `atlas_proposal_claim` CAS | `proposals.rs:296-304` | **Reuse** | No recovery for a crash after claim (V-05) |
| Per-item apply | `approveAndApplyProposal` | `actionProposals.ts:265-385` | **Reuse**; add a meeting revalidation branch | `revalidateProposal` knows Mission/communication only (`:190-249`) |
| Bound authority | `createSystemAuthority` | `actionProposals.ts:294-319`; `mutationAuthority.ts:296-316` | **Reuse verbatim** | One-shot, args-bound; no new authority |
| One executor | `toolExecutor.execute` | `toolExecutor.ts` | **Reuse** | No direct Rust writes from the apply UI |
| Apply truth | `wasApplied` | `toolOutcome.ts` | **Reuse** | A refusal must never be announced as success |
| Duplicate task check | `create_task` title check | `toolExecutor.ts:5165-5222` | **Reuse with a source-marker exception** | Title-only; two meetings can legitimately share a title |
| Task metadata | `task.metadata` JSON | `entities.rs:855-862` | **Reuse** for `meetingProposalId` | Do not add a column for this |
| Target resolution | `resolveRegisterTarget` / `resolveWriteTarget` | `toolExecutor.ts`; `targetResolution.ts` | **Reuse** for update kinds | Never accept a model id on faith |
| Project lifecycle | `projectAuthority` / `blockMutationForProjectId` | `projectAuthority.ts:78-110`; `projectLifecycle.ts:223-287` | **Reuse** at extraction and apply | Re-read fresh; unknown fails closed |
| Entity links | `entity_links` + `entity_link_create` | `database.rs:362-376`; `operator.rs:579-650` | **Reuse** for provenance | Does not validate existence/project; app must |
| Evidence validation | `b3Proposals.validateMeetingProposal` | `b3Proposals.ts:204-278` | **Correct**, not replace | V-01/V-02 defects; item locator missing |
| Extracted action logic | `create_artifact_tasks` / `extractActionCandidates` | `toolExecutor.ts:7134-7262`; `artifacts/actionExtraction.ts` | **Reuse the per-item pattern** | Artifact-specific block ids; do not copy the extraction rules blindly |
| Workflow proposals | `apply_workflow_proposals` | `toolExecutor.ts:9067-9335` | **Reuse the report shape** | Conversation-scoped ephemeral state; not durable enough for B3 |
| High-impact approval | `humanApproval` | `humanApproval.ts:65-78, 118-127, 180-209` | **Do not use for ordinary task creates** | Reserved for delete/file/publish/non-preview sync |
| Proposal card UI | `ProjectIntelligencePanel` communication cards | `components/communications/ProjectIntelligencePanel.tsx` | **Reuse the pattern**; new meeting section | Do not duplicate the approval card |
| Meeting read | `read_meeting_minutes` / `formatMinutesForModel` | `toolExecutor.ts:9435-9550`; `meetingMinutesService.ts:522-593` | **Reuse for display**; add an item locator for extraction | No item ids in the model-facing text (V-03) |
| Meeting patch selectors | `applyMinutesPatch` (id/itemNo/index) | `meetingMinutesEdit.ts:152-168, 323-340` | **Reuse the selector idea** for item keys | Do not use random coerced ids |
| Meeting update CAS | `update_meeting_minutes` `baseUpdatedAt` + re-read + read-back | `toolExecutor.ts:9718-9809` | **Reuse for Atlas edits** | The dialog does not use it (V-04) |
| Decision shape | `decisionActionTracker` | `decisionActionTracker.ts:15-39` | **Reuse the field model**; replace the store (ADR-01 C) | Not canonical: cache, random ids, mutating supersede, unapproved writer |
| Status predicates | `taskStatus.ts`, `riskStatus.ts`, `rfiStatus.ts`, `registerStatus.ts` | `src/renderer/lib/*Status.ts` | **Follow the pattern** for `decisionStatus.ts` | Never compare status strings in a page |
| Date/money/HTML safety | `dateFormat.ts`, `currencyFormat.ts`, `esc`/`printHtmlReport` | those modules | **Reuse** | No `Intl`/`toLocaleDateString`; no unescaped HTML |
| Backup | `backup.rs` derived coverage | `src-tauri/src/backup.rs` | **Automatic** for a new table/columns | Add drill assertions; no hand-list |
| Handover | `handoverService.ts` | `handoverService.ts`; `handoverCoverage.test.ts` | **Add a Decisions section** | The guard fails otherwise |
| Activity | `atlas_activity` semantic events | `list_atlas_activity`; event bus | **Reuse for proposal lifecycle** | Do not conflate with `agent_action_log` |
| Tool classification | `writePredicate.ts` / `toolScope.ts` | both | **Reuse and extend** | V-11: `apply_*` is not a prefix |
| Prompt/tool catalogue | `toolSchemas.ts` + `toolCatalog.ts` | those modules | **Add only what is advertised** | A hidden tool is not a capability |
| Native harness | `.e2e-tauri/` | smoke/lifecycle/atlas harnesses | **Extend** | Use an isolated DB copy; neutralise outbound |

---

## 3. Explicit “do not build” list

| Do not build | Why | Use instead |
|---|---|---|
| A second proposal table | Two identities drift; the existing table owns status/claim/apply | Extend `atlas_action_proposals` |
| A second executor | The repo spent releases removing the second one | `toolExecutor.execute` |
| A second approval system | `atlas_action_proposals` + `createSystemAuthority` already own it | `approveAndApplyProposal` with a meeting branch |
| A batch approval transaction | No batch status exists; partial failure would be hidden | Per-item loop + honest receipts |
| A new agent/router/memory | Frozen Atlas foundation; B3 is a pipeline | Existing proposal + executor |
| An action-item store beside tasks | Duplicates work tracking; the tracker's `TrackedAction` is the precedent to avoid | `tasks` + `entity_links` |
| A decision store in `meeting_minutes.data` | The dialog replaces the blob; no query/status/history | ADR-01 table (or A) |
| A decision store in `meeting_intelligence` | Analysis cache keyed by notebook, not meeting | ADR-01 |
| A model-authored decision tool (B3 v1) | Decisions are records; a human approves | `create_decision` only via approved proposal; UI manual |
| A Playbook handler as the B3 path | The built-in is broken and quarantined | B3 meeting flow; separate Playbook correction |
| A direct `task:create` from the meeting UI | Bypasses dedupe/authority/provenance | `toolExecutor` apply |
| A title-only identity | Two meetings/items can share a title | Meeting + item key |
| A random/coerced item id | Changes every read | Raw `id:`/`no:`/`ord:` + text hash |
| A quote from the model's memory | No evidence | Verbatim `source_quote` + hash |
| A new status vocabulary in a page | Drift | `decisionStatus.ts` / existing status modules |
| A second “activity” log | Two histories already exist | Use the appropriate existing one |

---

## 4. What is genuinely new (minimal)

1. **Meeting source columns + validation** on `atlas_action_proposals`.
2. **App-computed item identity** over the raw meeting blob.
3. **Decision owner** if decisions are in scope: `project_decisions` (ADR-01 C) or the hardened
   tracker (ADR-01 B); either way, `decisionStatus.ts`, `list_decisions`, and a UI.
4. **Meeting revalidation branch** in `revalidateProposal`.
5. **Per-item meeting review surface** (reuse the card pattern).
6. **Source marker** on created rows + `entity_links` after read-back.
7. **Stuck-`approved` reconciliation** (V-05).
8. **Tool classification** for extract/apply (V-11).
9. **Contract corrections** V-01/V-02/G-04.
10. **One-path cleanup** D-04/D-06/D-07/V-10.

Everything else is reuse.

---

## 5. Reuse risk notes

- **`create_task` title dedupe is not identity.** It is a safety net for repeats, not a proposal
  identity. B3 must pass a source marker and must not treat a title match as "already applied"
  unless the marker matches.
- **`entity_link_create` is permissive.** It accepts any strings and does not check the project.
  Write links only after the row is read back and the project is verified.
- **`meeting_minutes.data` is replaced whole.** Any extraction must read the raw blob and must not
  write back to stabilise ids.
- **`decisionActionTracker` writes whole documents.** It is not a table, it has no CAS, and it is
  already written without approval. If reused (Option B), all of ADR-01 §5.1–§5.6 must be
  implemented inside it.
- **`approveAndApplyProposal`'s claim is at-most-once, not exactly-once after a crash.** V-05 must
  be fixed before the B3 apply is certified.
- **`humanApproval` is not the proposal review.** Using it for tasks would create two decision
  records and train click-through.
