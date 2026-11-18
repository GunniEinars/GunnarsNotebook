# 11 — B3 Readiness and Dependency Assessment

> Evidence labels: **PROVEN** (read in source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).

> Scope: a **meeting-minutes → tasks / decisions** workflow.
> This is an assessment only. No B3 code, tool, schema change or UI is proposed here as an instruction.

---

## 1. What B3 would require

At minimum:

1. read a canonical meeting-minutes record;
2. extract candidate **action items** (→ tasks) and **decisions**;
3. bind each candidate to the correct project and source item;
4. validate the evidence (quote present, no invented ids);
5. present a reviewable proposal set;
6. let a human approve (per item or batch);
7. apply approved actions through the one executor;
8. verify the write and record provenance;
9. be idempotent across re-runs;
10. define what a **decision** is, where it lives, and how it is read later.

Today, items 1, 3–8 and 10 have partial or complete infrastructure. Items 2, 9 and the decision entity are the real gaps.

---

## 2. Existing pieces that B3 can reuse

### 2.1 Canonical meeting source — **ready**

- Table `meeting_minutes`, `data` JSON, flattened title/no/date/language (`database.rs` v21).
- Types: `MeetingMinutesData` with `items[]` (`id`, `itemNo`, `topic`, `content`, `actionBy`, `dateRequired`) and attendees (`src/renderer/components/meetings/meetingMinutesTypes.ts`).
- Atlas reads: `list_meeting_minutes` and `read_meeting_minutes` (`toolExecutor.ts:9435, 9509`).
- Ambiguity resolution: `meetingMinutesEdit.ts` (`resolveMinutesTarget`) resolves by id/title/date and refuses ambiguity; it is already used by `update_meeting_minutes`.
- Write path for corrections: `update_meeting_minutes` is a deterministic patch/read-back, not a whole-blob replacement.

**Limitation:** legacy records may lack item ids, and `coerceItem` assigns a **random** id (`i-${Math.random()}`) at load time. An item id is therefore not stable across reloads for such a record. `meetingMinutesEdit` tolerates legacy `decisions`/`actionItems`, but a proposal must not treat a synthesized item id as durable identity; it needs `itemNo` + quote (or a one-time normalisation) as its source locator.

### 2.2 Extraction contract — **contract only**

`src/renderer/lib/projectIntelligence/b3Proposals.ts` defines:

- `MeetingProposalKind = create_task | update_task | create_risk | create_rfi | record_decision | milestone_impact`
- proposal fields: app id, project id, source `{meetingId, itemId, quote}`, optional resolved target, canonical payload, per-field verbatim evidence, certainty, `requiresApproval: true`, `applyPath` (`toolExecutor` or `none`), `mayAutoApply: false`, `status: proposed`
- validation: quote must be present in the item; same project; date/owner/status/priority/date fields need their own quote; hedged statements cannot become applicable; `record_decision`/`milestone_impact` are report-only; creates need title/subject; updates need a resolved target and at least one field
- dedupe: `kind|target|field|value`; same value = one proposal; different value supersedes pending

**PROVEN:** tested by `projectIntelligenceB3.test.ts`; **no extractor, tool, UI or apply path exists**. The test even asserts the module is not imported by the executor and no proposal tool is advertised.

### 2.3 Proposal persistence — **partial**

`atlas_action_proposals` (`proposals.rs`, schema v35/v36) already provides:

- durable rows, `status` (`pending|approved|rejected|expired|applied|failed`), `dedupe_key`, `tool_name`, frozen `tool_args`, `evidence_text`, timestamps
- `source_kind` validation: **only `mission` or `communication`**
- CAS transitions (`claim`, `resolve`, `expire`), idempotent create, listing by source kind
- approval card path and applied-action activity

**Gap:** no `meeting` source kind and no `source_meeting_id` field. A B3 proposal cannot be represented without either extending this contract or creating a second proposal store (which would violate the one-proposal-subsystem pattern).

### 2.4 Task creation and duplicate detection — **ready**

- `create_task` (`toolExecutor.ts:5107`) resolves the project, applies provenance, and performs duplicate detection.
- `create_artifact_tasks` (`toolExecutor.ts:7134`) is an existing "derive tasks from a document" path: it uses deterministic lexical matching to skip existing tasks, creates tasks through the executor, writes `entity_links` provenance, and returns `notApplied` if nothing was created.
- `update_tasks` provides a batch intent with one snapshot and honest split reporting.

**Limitation:** `create_artifact_tasks` is artifact-specific; its dedupe vocabulary may need a meeting-source parallel, but the pattern is directly reusable.

### 2.5 Approval, authority and lifecycle — **ready**

- `humanApproval.ts` bound one-shot card + `ApprovalCard`.
- `projectWriteAuthority` + `turnProjectScope` + `projectLifecycle` + `blockMutationForProjectId`.
- `wasApplied()` and read-back.
- `apply_workflow_proposals` is an existing conversation-scoped proposal-set apply with a content hash and CAS. It is persisted in `app_state` for the conversation (TTL), but it is **not a durable per-item approval/status subsystem**; that path is `atlas_action_proposals`.

### 2.6 Provenance — **ready**

- `entity_links` (v25) is a generic edge table; `create_artifact_tasks` already uses it to link a created task to its source.
- Every actionable row in the project overview carries an id; meeting items have ids.
- `atlas_activity` can record proposal/application events.

### 2.7 The closest existing extraction precedents

| Precedent | What it does | Reusable? | Why not directly |
|---|---|---|---|
| `MeetingMinutesDialog` Atlas analysis | model returns `decisions`, `risks`, `actionItems`, `questionsForNext`; tasks created per click | prompt/parse shape | ephemeral; direct `task:create`; no evidence validation; assignee bug D-04 |
| `CatchUp` (local/cloud handlers) | classifies pasted text → extracts tasks/events/notes → preview → executor | full extraction→executor pipeline, bounded policies | page-specific; no proposal persistence; decisions become notes |
| `artifacts/actionExtraction.ts` + `create_artifact_tasks` | deterministic action derivation from a work product + dedupe + `entity_links` | the task-application half | artifact document, not meeting minutes |
| `communications/pipeline.ts` | bounded cloud analysis → findings validation → proposals → approval | the validated-proposal architecture | message source, not a meeting record |
| `meetingMinutes` Playbook | abandoned prototype | **not reusable** | references `store_meeting_data` (does not exist); only first action; quarantined |

### 2.8 Existing tests

| Test | Covers |
|---|---|
| `projectIntelligenceB3.test.ts` | contract validation, dedupe, report-only kinds, absence of extractor/tool |
| `artifactActionExtraction.test.ts` | deterministic action extraction |
| `meetingMinutesRead.test.ts`, `meetingMinutesPasteAnalysis.test.ts`, `meetingMinutesCreateAuthority.test.ts`, `meetingMinutesMultipart.test.ts`, `meetingMinutesAttachment.test.ts` | meeting record read/create/analysis/authority |
| `workflowProposals.test.ts`, `atlasStage3ProposalRouting.test.ts`, `delivery9Proposals.test.ts` | proposal storage/approval/routing |
| `batchTaskUpdate.test.ts`, `createTaskRepro.test.ts`, `registerTargeting.test.ts` | task creation/resolution/dedupe |
| `atlasMasterPhase01.test.ts` | `update_meeting_minutes` patch/authority/read-back |
| `communicationIntelligence.e2e.test.ts` | the full proposal→approval→executor pattern for another source |

There is **no** test that runs meeting minutes → proposals → approval → tasks end-to-end, because no such pipeline exists.

---

## 3. The decision entity problem

This is the decisive gap.

| Candidate | Current reality | Why it is not a decision record |
|---|---|---|
| `meeting_minutes.data.items[].content` | prose | a decision can be mentioned but has no owner, status, date or identity |
| `projectIntelligence` `DecisionItem` | derived “decision needed” items (`rfi_awaiting`, `change_order`, `coordination_interface`, `meeting_action`) | computed at read time; not persisted; not a decision made |
| `project_memory_assertions` (v41) | durable user-promoted/manual claims | origin is user memory, not a project decision; no meeting source identity; explicitly not a decision register |
| Artifacts / Work Products | durable authored documents | a document is not a decision record; it can contain decisions but does not index them |
| `atlas_action_proposals` | proposal to change a canonical row | a decision is a record, not necessarily a change |
| `notes` | free text | no identity, owner, status or provenance |

`b3Proposals.ts` itself classifies `record_decision` as `applyPath: 'none'` and report-only. That is a deliberate admission that no decision store exists.

**B3 cannot implement “decisions” as durable objects without a product decision**:

- **Option A — no decision entity.** Render decisions as read-only text with source quotes; never track status. Lowest risk, least value.
- **Option B — decisions as assertions.** Reuse `project_memory_assertions` with new origin/provenance. Semantically wrong today (user memory, not project truth); extending it risks turning a user-memory store into a shadow register.
- **Option C — decisions as artifacts.** A "decision log" Work Product with revisions. Reuses the artifact domain, but decisions are not individually addressable/queryable by status.
- **Option D — a new canonical decisions table.** Correct for tracking, but requires schema, backup, handover, UI and authority work. It is the largest option and should be justified by a real tracking need.

No option is selected here. This is a product/architecture decision, not a discovery conclusion.

---

## 4. Gap register

| ID | Gap | Severity | Reuse available | Decision needed |
|---|---|---|---|---|
| G-01 | No meeting-minutes extractor | High | `b3Proposals` validation; CatchUp/communications patterns | model, budget, local vs cloud, trigger |
| G-02 | No `meeting` source kind in `atlas_action_proposals` | High | durable proposal table, CAS, approval | extend source identity vs separate table |
| G-03 | No canonical decision entity | High | none semantically correct | choose A/B/C/D (§3) |
| G-04 | Legacy meeting items may lack stable ids (coercion generates random ids) | High | `meetingMinutesEdit` tolerance; `itemNo` + quote | stable source locator vs one-time normalisation |
| G-05 | No durable meeting-proposal apply path | High | `apply_workflow_proposals` pattern, `create_task`, `create_artifact_tasks` | batch apply semantics, per-item approval |
| G-06 | No meeting→task provenance edge by default | Medium | `entity_links` | always write source edge? |
| G-07 | Existing meeting task creation bypasses executor | Medium | `create_task` | retire/redirect the two UI paths |
| G-08 | Existing analysis is ephemeral | Medium | `MeetingMinutesData`, artifact revisions | persist analysis or regenerate on demand |
| G-09 | No review UI for meeting proposals | High | `ApprovalCard`, proposal cards | per-item vs batch approval |
| G-10 | Duplicate detection across repeated extraction | Medium | `b3Proposals` dedupe, `create_task` dedupe, `create_artifact_tasks` | occurrence identity (meeting + item + field + value) |
| G-11 | Projects/handover do not report decisions | Low–Medium | `projectOverview`, `handoverService` | only if decisions become canonical |
| G-12 | Model capability/eligibility | Medium | cloud-only analysis precedent | should local 4B extract? |
| G-13 | Meeting-minutes Playbook is broken | Low (quarantined) | none | repair or retire |
| G-14 | B3 contract not in root docs | Low | docs | document after decision |

---

## 5. Readiness classification

| Area | Status |
|---|---|
| Meeting source and read path | **Implemented and integrated** |
| Meeting correction path | **Implemented and independently tested** (`update_meeting_minutes`) |
| Proposal contract | **Implemented and independently tested**, not integrated |
| Durable proposal persistence | **Implemented and integrated** for Mission/communication; **not available** for meetings |
| Task creation + dedupe | **Implemented and integrated** |
| Approval + authority + lifecycle | **Implemented and integrated** |
| Provenance edges | **Implemented and integrated** |
| Decision entity | **Missing** |
| End-to-end meeting→tasks pipeline | **Missing** |
| Meeting→decisions pipeline | **Missing** |
| UI review/approval for meeting proposals | **Missing** |
| Tests for the end-to-end B3 flow | **Missing** (only contract/adjacent tests) |

---

## 6. Verdict

**B3 is not greenfield.** Roughly two thirds of the required infrastructure already exists and should be reused: the canonical minutes record, deterministic proposal validation, durable proposals (for other sources), task creation/dedupe, bound approval, authority/lifecycle, and `entity_links` provenance.

**B3 is not ready to implement.** Three decisions must be made first:

1. **What is a decision?** (no entity / assertion / artifact / new table)
2. **How is a meeting-originated proposal identified durably?** (extend `atlas_action_proposals` with a meeting source, or a designed alternative)
3. **What is the review/apply granularity?** (per item, per kind, or whole meeting)

Once those are settled, the remaining work is an extraction pipeline, a durable apply path, provenance writes, and a review surface — built on the existing executor and approval boundary, not beside them.

**B3 readiness: CONDITIONAL — reusable core proven, decision model and proposal source identity unresolved.**