# ONE ATLAS — decision capability and open-issue continuity (2026-11-06, builder)

**Status: builder acceptance. The routing/continuity baseline is committed at
`6c1c095`; this decision-as-note increment is committed locally in the
decision-integration closeout, with the additional note-read scoping and
lifecycle regressions added by that review. The later durable project
intelligence layer (notes in the briefing and evidence bundle) remains
uncommitted for architectural review.**

Verdicts:

- **Part B — `DECISION CAPABILITY VERIFIED / CONNECTED / FIXED`** for the
  supported representation (a project NOTE), with the architecture gap recorded:
  there is still no first-class decision record with a status/approval field.
- **Part C — `PROJECT OPEN-ISSUE CONTINUITY ACCEPTED`** for the final live run:
  the piling gap was NOT omitted, and the one presentational risk (an empty-loop
  sentence that can read as an all-clear) is now scoped in the tool output.

This is not an independent review. It does not add a decision register, a
schema migration, an agent, an executor or a second memory system.

**Final Part B live acceptance: 42/42 assertions, 0 failures, on binary
`B37BB57E…5373`.** See §4.

## 1. Existing decision capability inventory (source-verified)

The matrix below is the result of inspecting the current source, not the
`docs/ONE_ATLAS_CAPABILITY_MATRIX.md` summary. No table named `decisions`
exists in the current schema.

| Component | UI | Source / Atlas tool / native command | Storage & project | Decision semantics | Authority & retrieval | Tests | Record type |
|---|---|---|---|---|---|---|---|
| **Project notes** | `/notes`, project Notes tab; list/board/rich-text editor | `pages/Notes.tsx`, `lib/noteDrafts.ts`; `create_note` / `update_note` / `list_notes` / `search_notes` / `delete_note`; `note_create/update/list/get/search/delete/updateEmbedding` | `notes` (`id, project_id, title, content, plain_text, tags, linked_entities, is_pinned, metadata, created_at, updated_at`) | Free text. A decision can be written as a title/content; no decision status, approver or approval field. Metadata is free JSON but the tool does not expose it. | `create_note` is a canonical write: decision nouns give a CREATE-ONLY `note` grant, then the central write/lifecycle gates. `update_note` resolves by id/title and refuses ambiguity. Delete needs confirmation. Search is `LIKE` over title/content/plain_text. | `noteDrafts`, `atlasCapability` (update_note), `atlasDecisionCapability` (new) | **Generic note** — the supported decision record |
| **Meeting minutes** | Meeting minutes dialog, Meeting Intelligence, project meetings | `meetingMinutesService.ts`, `meetingMinutesTypes.ts`; `create/list/read/update/attach_meeting_minutes`; `meetingMinutes:create/list/get/update` | `meeting_minutes.data` JSON (+ `meeting_proposals`), `project_id` | Items carry content, action owner/date; legacy `decisions[]` and `actionItems[]` map to items. Meeting minutes can state a decision as prose. No decision status/approval. | Writes are canonical and lifecycle-gated. Meeting proposals can apply TASKS with approval; a `record_decision` finding is REPORT-ONLY (`b3Proposals.ts`) and has no apply path. `read_meeting_minutes` shows the items. | `meetingMinutesTaskExtraction`, `b3Meeting*`, communication E2E | **Meeting outcome** |
| **Decision / action tracker** | none (read by `meetingPackGenerator` only) | `lib/decisionActionTracker.ts`; `aiIntegration.processMeetingNoteWithAI` (analysis only) | `app_state` (`decisionsActions`) | `TrackedDecision` with `active/superseded/archived`, but no production writer: the old deferred `processMeetingNoteWithAI` write path was removed by V-10 containment. | No Atlas tool, no UI, no authority path. **Dormant legacy.** | `v10AnalysisPurity`, `durableState` | **Legacy tracker, not canonical** |
| **Action proposals** | Proposal cards / Yfirferð review | `projectIntelligence/b3Proposals.ts`, `actionProposals.ts` | `atlas_action_proposals` | `record_decision` is a finding kind; report-only. Tasks/RFIs/risks have apply paths. | Approval is per-proposal; a decision has no apply path. | B3 suites | **Finding, not a record** |
| **Project intelligence (decisions NEEDED)** | Project intelligence panel, `get_project_overview` briefing | `projectIntelligence/overview.ts`, `briefing.ts` | derived at read time | `DecisionItem` = a decision still needed (RFI awaiting, CO pending, meeting action, coordination interface). It is **not** a decision made. | Read-only; project-scoped; no write. | projectIntelligence tests | **Open-decision signal** |
| **Decision summary artifact** | Artifact workspace + Publish | `ARTIFACT_TYPES` (`decision_summary`), `renderModel.ts` | `artifacts` / `artifact_revisions` | A formal document summarizing decisions. Sources from the evidence bundle (meeting decisions, open loops, tasks, risks, RFIs); **notes were not in the bundle** before this change, so the note had to be read with `list_notes`. | Artifact create/edit are canonical writes; publish is approval-gated. | artifact suites | **Generated report** |
| **Open loops** | no dedicated UI; Commitments shows Missions/Watches, not loops | `lib/assistant/openLoops.ts`; `list_open_loops` / `resolve_open_loop`; `assistant_open_loop_*` | `assistant_open_loops` (v39), `project_id`, evidence | An unresolved obligation **no canonical register already represents**. A task/RFI/risk that already represents the obligation is that record, not a loop. State `open/waiting/deferred/resolved`; due/owner; source quote. | Created only from validated correspondence findings with no proposal; never from raw document text. Resolve is a write with the lifecycle gate. | assistantOpenLoops, E2E | **Durable open item (correspondence)** |
| **Briefings / status reports** | Dashboard morning brief, project brief, weekly status, handover | `communications/briefing.ts`, `projectIntelligence/briefing.ts`, `weeklyStatusService.ts`, `handoverService.ts` | derived / artifact | Morning and project briefs show tasks, communications, proposals and decisions **needed**; weekly status has a Decisions Needed section; handover has “Key notes & decisions” and meeting decisions. | Read-only generation; artifact/status publication uses the normal approval path. | briefing/handover suites | **Reporting surfaces** |
| **Notes in evidence bundle** | — | `lib/evidence/collect.ts` | (read) | **Not collected.** Meeting decisions and open loops are; notes are not. | This is the remaining reporting gap for a note-based decision; the model can read it with `list_notes` but a deterministic evidence bundle cannot. | evidence suites | **Gap** |

### What the inventory proves

- A **decision already has a supported representation**: a project note. The
  application classifies the live request as a note create, issues a
  `create:note` grant, and offers `create_note`.
- A **formal decision register does not exist**, and nothing in the current
  product contract gives a note an approval/status field. The `decision_summary`
  artifact and meeting minutes are reporting/meeting surfaces, not a register.
- `record_decision` is deliberately report-only (B3 v1), and the legacy
  `decisionActionTracker` is dormant.
- The honest verdict is therefore: the existing representation is sufficient to
  RECORD and RETRIEVE a decision, but not to assert formal approval. That is why
  the model must never present a note as a formally approved decision.

## 2. Root cause of the live DeepSeek refusal

Replayed against current source:

- `classifyTurn` → `write`, `writeKind: create`, register `note`.
- `routeCapability` → `create_canonical_records`; the live turn had a
  `create:note:single` grant and `create_note` was in the offered tool set.
- **No tool was called.** The model said there is no decision register (true),
  offered to save a note, and asked for confirmation.

Classification: **CONNECT** — the capability exists and was authorised, but the
model was never told that a project note *is* the supported decision record. The
`create_note` description was “Create a note or document”, and the capability
line was generic. Nothing was missing from the data model for recording.

Correction (this working tree):

1. `CapabilityDecision.decisionAsNote` when the turn names a decision and the
   `note` register; the capability prompt says to call `create_note`, file it to
   the project, state only the supplied decider/date/conditions, and never claim
   formal approval.
2. `create_note` / `list_notes` / `search_notes` descriptions say a decision is a
   note and that list/search return an excerpt.
3. `list_notes` and `search_notes` return a bounded, encoded content excerpt, so
   the saved decision can be read and cited.
4. `search_notes` now applies the advertised project filter (it was ignored) and
   defaults to the conversation project; `list_notes` resolves a project name and
   defaults to the conversation project. This closes a cross-project disclosure
   path for decision notes.
5. Weekly-report / project-brief / decision-summary capability prompts tell the
   model to read `list_notes` for recorded decisions.

No schema change, no new table, no new tool, no new agent or executor.

## 3. Open-issue continuity (Part C)

### What the final run actually did

The final live open-issues answer (evidence JSON, `openIssuesTurn`) names:

- the two tender dates (`2027-06-15` vs `2027-07-01`);
- **`Stífluðuaðferð (piling method) — ólokið`**, due 2026-12-04, and that it
  gates foundation design;
- the BREEAM decision not being in any record;
- the unresolved documents review and the un-owned mitigation;
- and it says explicitly that an empty loop/RFI register is **not** proof that
  nothing is unresolved.

So the earlier statement that the piling gap was “omitted” is **not reproduced**
in the final accepted run. The durable representation of piling was **task 2**
(“Loka ákvörðun um stífluðu”), not an `assistant_open_loops` row. That is correct:
open loops are only for obligations no canonical register already represents.

### Presentational risk, corrected

The answer still opens with the tool output “No unresolved open loops … No RFIs
found”, which can read as an all-clear before the model lists the real open
items. `list_open_loops` now returns, when empty:

> “This is NOT an all-clear about open work: a task, RFI, risk or deliverable
> that already represents an obligation IS that obligation, not a loop. Read
> those registers (and the source documents) before saying nothing is
> unresolved.”

This is a truthful scope statement, not a new memory or a new record. The model-
quality issue (leading with the empty loop line) remains a prompt/eval concern.

### Distinctions the app preserves

| State | Representation |
|---|---|
| Issue identified in a source document | Source chunk / extracted finding; not a record until something owns it |
| Issue proposed for tracking | Proposal / plan item; zero rows |
| Durable registered open item | Task/RFI/risk/deliverable row, or an `assistant_open_loops` row when no register covers it |
| Issue resolved through an approved action | The canonical row is updated/closed and read back; `wasApplied()` governs the confirmation |

Source text never creates a durable issue silently.

## 4. Acceptance performed (this working tree)

### Unit and static gates

- **398 passed / 15 suites** after the final search fix (decision capability,
  routing, continuity, project-create authority, note drafts, tool invariant,
  source encoding, i18n, cloud consent/egress, shared write authority, sandbox,
  atlas runtime).
- Decision suite: **9/9**, including the multi-word retrieval case.
- `npx tsc --noEmit`: **0 errors**.
- Changed-file ESLint: **0 errors** (standing warnings only).
- Deterministic native batch workflow: **76/76** on the Part A binary.

### Part A live run (history)

**34/35** on `9868CA54…9E8E`; the only failure was the pre-fix decision step.
The Part A evidence at `docs/acceptance-evidence/2026-11-06-live-deepseek-project/`
is preserved unchanged for that build.

### Part B live run — final

**`LIVE DEEPSEEK PROJECT WORKFLOW ACCEPTED` — 42/42 assertions, 0 failures.**
Evidence: `docs/acceptance-evidence/2026-11-06-decision-open-issues/live-deepseek-project.json`.
Binary: unbundled release `gunnars-notebook.exe`, **28,682,295 bytes**, SHA-256
**`B37BB57E80E11B14BB5FC43934F14E792DC50124C4744CBC06D4917157B95373`**,
FileVersion/ProductVersion `3.79.39-rc.1`.

The decision-specific checks:

| Check | Result |
|---|---|
| `E_decision` | **PASS** — 0 → 1 note row |
| `E_decision_note_content` | **PASS** — title “Ákvörðun: BREEAM Excellent …”, content names BREEAM |
| `E_decision_note_decider` | **PASS** — Elín Sigurðardóttir; no invented approver/status |
| `E_decision_project` | **PASS** — filed to the accepted project id |
| `E_retrieval` | **PASS** — “Found 1 note(s): Ákvörðun: BREEAM Excellent …” |
| `E_retrieval_used_note` | **PASS** — `search_notes` |
| `G_report` | **PASS** — 1 artifact created |
| `G_report_decision` | **PASS** — BREEAM decision in the generated status report |
| `G_report_decision_decider` | **PASS** — Elín in the status report |
| `H_open_issues` | **PASS** — answer names the piling decision; empty-loop output says it is not an all-clear |
| Part A project writes | **PASS** — 8 tasks exactly once, 1 risk, profile, report, frozen/unknown/consent refusals |
| Restart | **PASS** — tasks/notes/artifacts preserved |

**Defect found by the live run and fixed:** Rust `note_search` is a single
`%phrase%` LIKE. The model searched “BREEAM Excellent ákvörðun” while the note
said “Ákvörðun: … BREEAM Excellent …”, so the first live Part B attempt returned
“no notes found” even though the row existed. `search_notes` now retries a
phrase miss as a bounded AND over its meaningful words (max 6), with a unit
test that reproduces the phrase/order mismatch. No new command, index or table.

**Model-quality findings (not app defects):** the model twice claimed “nothing
was registered” (before and after restart); the ONE claim verifier corrected
both with the persisted rows and “Nothing was changed.” Those are recorded as
model findings, not failures.

The final run's provider ledger stayed on the pinned
`deepseek/deepseek-v4.1-flash-1017`; every cloud leg used the real consent bar;
the frozen project, the unknown RFI, the read-only turn and the consent-denied
turn wrote nothing; the production database/profile and installed app were not
modified.

## 5. Remaining limitations

- **No first-class decision register.** A note has no decision status, approval
  field or approver field. The ADR-01 proposal for a `project_decisions` table
  remains a design proposal, not implementation.
- **A note's source reference is prose, not a structured link.** The live note
  cited `PDF-REQ-02` and the related BREEAM task because the model had that
  context; the application does not validate that citation or create an
  `entity_links` edge. Evidence is as trustworthy as the model's note text, and
  the note is a saved note, not a formal decision record.
- **Notes are not in the artifact evidence bundle.** A note-based decision is
  visible to the model through `list_notes`/`search_notes` (now with an excerpt),
  and to the handover PDF; it is not automatically in a deterministic weekly or
  project brief. The live status report included the decision because it was in
  the turn's conversation context; a fresh conversation must call `list_notes`.
  Adding a `note` evidence source is the next bounded connection if the owner
  wants it in every generated report.
- **Open loops have no dedicated UI.** They are readable by Atlas and used in
  state evidence; the user sees them through chat/reporting, not a list page.
- **Model framing.** The model can still open an answer with an empty register
  and only later qualify it. The tool output now scopes the claim; the first
  sentence remains model prose.
- **Local model.** The local 4B catalogue strips tool descriptions; the
  capability line carries the decision instruction only on a write/status turn,
  not on a read-only “what decisions?” question. Not exercised live in this pass.

## 6. Recommended next increment

A bounded decision-record connection, not a rushed register:

1. (Optional) add `note` to the artifact evidence source set so a decision note
   is in every generated `decision_summary` / weekly report without a live
   `list_notes` decision.
2. (Only if the owner wants formal status/approval) review ADR-01 for a
   `project_decisions` table with `status: proposed|confirmed|superseded`,
   `decided_by`, `decided_at`, `source_evidence`, `project_id`, and a
   proposal→approval path. That is an architecture decision, not a defect fix.

No work in this increment authorises a new register or schema migration.
