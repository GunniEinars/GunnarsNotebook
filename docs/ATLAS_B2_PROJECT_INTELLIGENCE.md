# ATLAS B2 — PROJECT INTELLIGENCE FOUNDATION

> **2026-11-12 — mailbox → project evidence (3.79.51-rc.1).** The communications side of this
> foundation is project-scoped: `fetch_inbox` and `review_communications` are PROJECT reads,
> `search_communications` derives provider criteria from the resolved project's number/code/name
> words and project-derived participants, and existing `project_id = NULL` messages are discoverable
> as evidence (“association pending”) without automatic assignment. A project review completes its
> relevant queue in bounded batches; distinct proposals coexist; a mailbox-review turn is
> proposal-only; and one Project Intelligence approval step applies the reviewed set through the
> existing proposal → human approval → the ONE `toolExecutor` → `wasApplied` → read-back path. See
> [`ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md) and
> [`acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md).
> The B2 project roll-up and review bookmark are unchanged.

**Status:** development branch, not installed, not released, not independently reviewed.
**B2 reliability closeout (2026-10-25): PASS — 25/25 native checks.** See
[`ATLAS_B2_RELIABILITY_CLOSEOUT.md`](ATLAS_B2_RELIABILITY_CLOSEOUT.md). The deterministic
project-status route, grounded answer, Stop/recovery and completed-and-persisted bookmark are now
implemented and verified on the real Qwen3.5-4B. The original pass below remains as written.
**Final acceptance status (2026-10-26):** the independent final B2 review returned **FAIL** on
three reproduced defects (F1 unreachable model-driven grounding replacement; F2 over-broad
deterministic routing; F3 pre-dispatch cancellation race). The correction, before/after evidence,
full gates and native delta are in
[`ATLAS_B2_FINAL_ACCEPTANCE_REMEDIATION.md`](ATLAS_B2_FINAL_ACCEPTANCE_REMEDIATION.md).
Independent re-review is **pending**; the closeout PASS above is a builder report, not independent
acceptance.
**Branch:** `feat/atlas-b2-project-intelligence` (from frozen RC `0f01fe0`, v3.79.37).
**Installed production:** v3.79.49-rc.1 (2026-11-12); the completed 3.79.51-rc.1 email-workflow
candidate is packaged and **not installed**. The B2 project roll-up is unchanged.
**Frozen release candidate:** v3.79.37 — unchanged.
**Authority:** this pass adds a READ-ONLY roll-up and one read tool. It adds no autonomous write
authority, no schema, no migration, no model, and no second executor.

---

## 1. Phase 1 — the real project-domain model

### 1.1 What the database actually stores

All of this is **schema 42**, already present. No table was added, altered or migrated for B2.

| Surface | Table | The fields the roll-up uses |
|---|---|---|
| Project | `projects` | `id`, `name`, `project_nr`, `status`, `lifecycle`, `start_date`, `end_date`, `budget`, `metadata.profile`, `created_at`, `updated_at` |
| Tasks | `tasks` | `id`, `project_id`, `title`, `status`, `priority`, `assignee`, `due_date`, `start_date`, `dependencies`, `tags`, `completed_at` |
| Deliverables (Afurðir) | `project_deliverables` | `id`, `project_id`, `code`, `title`, `type`, `division`, **`phase` (free text)**, `status`, `priority`, `planned_start`, `planned_due`, `actual_completed_at`, `owner_user_id` |
| Risks | `project_risks` | `id`, `project_id`, `title`, `status`, `likelihood`, `impact`, `risk_score`, `owner`, `due_date` |
| RFIs | `rfis` | `id`, `project_id`, `rfi_no`, `subject`, `status`, `priority`, `assigned_to`, `date_raised`, `response_due`, `answered_at`, `response` |
| Change orders | `change_orders` | `id`, `project_id`, `co_number`, `title`, `status`, `date_required`, `date_approved`, `cost_impact` |
| Meeting minutes | `meeting_minutes` | `id`, `project_id`, `meeting_no`, `meeting_date`, `data.items[]` (`id`, `itemNo`, `topic`, `content`, `actionBy`, `dateRequired`) |
| Design coordination | `coordination_milestones`, `coordination_interfaces` | the design phase gates (`name`, `sequence`, `target_date`, `status`) and the cross-discipline handoffs (`provider_label`, `consumer_label`, `title`, `status`, `needed_by`, `data.linkedRfiId/linkedRiskId/linkedTaskId`) |
| Generic edges | `entity_links` | `from_type/from_id → to_type/to_id`, `relation`, optional `project_id` |
| Review bookmark | `app_state` | one JSON document under `project_overview_review_state` (B2 adds this key, not a table) |

### 1.2 The modules that already own a rule

The roll-up **imports** these owners rather than restating their vocabulary:

- `taskStatus.ts` — `isOpenTask`, `isCompletedTask`, `isOverdueTask`, `isTerminalStatus`, `TASK_STATUSES`.
- `riskStatus.ts` — `isOpenRisk`, `riskScoreOf`, `riskLevel`, `RISK_STATUSES`.
- `rfiStatus.ts` — `isAwaitingResponse`, `isOpenRfi`, `isOverdueRfi`, `RFI_STATUSES`.
- `registerStatus.ts` — `isOpenDeliverable`, `isOverdueDeliverable`, `isPendingChangeOrder`, `PROJECT_STATUSES`, `CHANGE_ORDER_STATUSES`.
- `coordination/types.ts` — `MILESTONE_STATUSES`, `INTERFACE_STATUSES`.
- `projectLifecycle.ts` — `lifecycleOf`, `hasUnknownLifecycle`, `isTerminalProjectStatus`.
- `projectProfile.ts` — `getProjectProfile`.
- `scheduling.ts` — `topologicalOrder` for dependency-cycle detection.
- `calendarSense.ts` — the ONE strict `parseIsoDay` for meeting dates.
- `dateFormat.ts` / `currencyFormat.ts` — the ONE date and money renderers.

### 1.3 What existed, what was partial, what was missing

**Existed and is canonical**
- Every register, its lifecycle, and its status predicates.
- Project resolution (`resolveProjectReferenceStrict`) and the controller's project preflight
  (`preflightProject`).
- Task dependency storage and a pure scheduler.
- `get_project_context` (a summary of tasks/notes/events) and `summarize_project` (an LLM-generated
  summary). Neither is a project-wide deterministic roll-up.

**Partial**
- **Phases** exist only as free-text on deliverables and as `phase:` task tags. There is no phase
  table, no ordering, no start/end date per phase. `livingProjectBrief` derived task-only phase
  progress in the renderer; it did not cover deliverables, overdue counts or blockers.
- **Milestones** exist in two unrelated forms: coordination gates (`coordination_milestones`) and
  deliverables with a planned due date. There is no project milestone register.
- **Decisions** exist only as unstructured meeting-minutes item text; there is no decision record
  with a status.
- **"What changed"** had no per-project review baseline. The communications briefing watermark is
  for mail, not for a project review.
- **Blocked work**: task dependencies and the explicit `blocked` task status exist, and
  `entity_links` can express a block, but nothing derived a project-wide blocked list or named the
  blocker.

**Missing (deliberately not invented in B2)**
- A first-class phase/milestone table with sequence, dates and a canonical completion state.
- A decision register.
- A persisted project-completion measure. **No percentage is computed anywhere.**
- Automatic "blocked by decision" linking. A link is only reported when `entity_links` already
  records a blocking relation.

**Conclusion:** a deterministic read over the existing rows is sufficient and no duplicate register
or schema change is justified. The missing pieces are a future data-model decision (see §7), not a
reason to add a parallel project-management schema.

---

## 2. Phase 2 — the deterministic roll-up

### 2.1 Where it lives

`src/renderer/lib/projectIntelligence/`

| File | Responsibility |
|---|---|
| `types.ts` | the input/output contract, including every explicit unknown |
| `overview.ts` | the PURE builder (`buildProjectOverview`) — no IPC, no model, no clock |
| `gather.ts` | the ONE read-only gather over existing commands |
| `render.ts` | the model-facing text, bounded lists, dates/money through the shared formatters |
| `reviewWatermark.ts` | the durable per-project review mark in `app_state` |
| `b3Proposals.ts` | the Phase-5 contract only (no extractor, no tool, no write) |
| `index.ts` | the barrel |

### 2.2 The rules the builder enforces

- **Every status is derived from persisted rows.** The only inputs are the project and its
  registers; `now` and the review baseline are supplied.
- **The roll-up is deterministic.** Rows are sorted with explicit comparators; reversing every
  input array produces a deep-equal overview (tested).
- **Unknown is explicit.** Missing due dates, missing owners, failed reads, unparsed meeting dates
  and unrecognised statuses are counted and named — never zeroed into "nothing outstanding".
- **No completion percentage exists.** The result has no percentage key; the renderer states why.
  Phase roll-ups are COUNTS (done/open/overdue/missing date) and a state
  (`complete | in_progress | not_started | closed | unknown`).
- **An unrecognised status is not silently coerced.** It is counted as open where its module does
  that (tasks/risks/COs/deliverables), marked `unknown` at phase level, and surfaced as a conflict.
- **Nothing is read across projects.** Every project-scoped row is checked against the resolved
  project id. A foreign row is dropped and counted; its id and label never enter the output.
- **Meeting minutes do not track completion.** A required date in the past is reported as
  `meeting_action` with the explicit sentence that the minutes do not say whether it was done.
- **Facts and priorities are separate.** `nextLook` is labelled "application rule — suggestions, not
  facts and not changes".

### 2.3 What it computes

- **Current status:** project status, lifecycle, dates, budget, user-authored operating profile.
- **Phases:** the union of `phase:` task tags and deliverable `phase`, with counts, overdue counts,
  missing dates, next due date and state.
- **Milestones:** coordination gates, outstanding and overdue; deliverables separately.
- **Outstanding deliverables:** every open deliverable with due date, phase and status.
- **Overdue:** tasks, deliverables, risks, RFIs, change orders, coordination gates/handoffs.
- **Blocked:** open tasks with an unfinished dependency, an explicit `blocked` status, or a linked
  open decision via a blocking `entity_links` relation. Missing dependencies are UNKNOWN blockers.
  A dependency cycle is a conflict and refuses the schedule arithmetic.
- **At risk:** open risks, banded by the shared score rules, critical/high first.
- **Decisions/RFIs:** awaiting RFIs, answered-not-closed RFIs, pending change orders, blocked or
  overdue coordination handoffs, and past-date meeting actions.
- **What changed since the previous review:** the durable `(at, id)` review mark, or an explicit
  `since`. A partial read does **not** advance the mark.
- **What to look at next:** a deterministic, ranked list of computed priorities.
- **Data conflicts:** completed-without-date, date-without-completion, start-after-due, duplicate
  references/codes, unrecognised statuses, dependency cycles/missing dependencies, phase-name
  variants, profile phase not present in records, updated-before-created, terminal project with open
  work.
- **Coverage:** sources read, sources failed, foreign rows ignored.

### 2.4 Review semantics

`project_overview_review_state` stores one monotonic `(at, id)` mark per project. It is advanced by
`commitDeliveredProjectReview` **from the interactive controller only, after the answer reached the
user** — the same rule as the communications briefing. A background read cannot swallow a change the
user never saw. Ties break on the row id, so rows updated in the same millisecond are neither
repeated nor lost. Deletions are not detectable from a current-row read and are stated as such.

---

## 3. Phase 3 — Atlas integration

### 3.1 The tool

`get_project_overview` is advertised in `toolSchemas.ts` on **both** chat surfaces (it is in
`LOCAL_TOOL_NAMES`) and implemented in the ONE `toolExecutor`. It has no other executor.

- Input: `projectId` (id or exact name, optional when the turn names/opens a project) and optional
  `since` (ISO date/datetime or epoch milliseconds).
- Output: the rendered roll-up; metadata carries `projectId`, `projectName`, `generatedAt`,
  `readOnly`, `partial`, `reviewMark` (only on a complete read), source failures and conflict counts.
- It returns no confirmation and calls no write command. `wasApplied()` is irrelevant because
  nothing can be applied.

### 3.2 Canonical project binding

`resolveOverviewProjectBinding` in `toolExecutor.ts`:

1. An ambiguous project in the user's own message **refuses**, even if the model also supplied an id.
2. An explicitly unresolved project name **refuses**.
3. An explicit model reference that resolves to a different project from the one the user named
   **refuses before any register read** (`CROSS_PROJECT_REFUSED`).
4. With no reference, the active project is used, but it is re-read through
   `resolveProjectReferenceStrict` — never trusted as a bare id.
5. With no reference and no active project, it asks which project and lists the candidates.

The gather then reads `project:get`, `task:list`, `deliverable_list`, `risk:list`, `rfi:list`,
`co:list`, `meetingMinutes:list`, `coordinationMilestone:list`, `coordinationInterface:list` and
`entity_link_list`. **No new Rust command was needed.**

### 3.3 Evidence and honesty

Every actionable item carries its canonical id (rendered as `(ID: …)`) and its source table. The
answer can cite a row without inventing one. The text distinguishes:

- factual counts and record blocks (derived);
- computed priorities (application rule, explicitly a suggestion);
- data conflicts (records that disagree);
- UNKNOWN / NOT COMPUTED (including a failed source).

The model may explain, prioritise and interpret beyond the computed list; it may not claim a status
the application did not derive. No tool here changes dates, owners or task states.

### 3.4 Read-only proof

The integration test records every IPC command and asserts that only the read allowlist is reached;
`appState:set` is the only write, and it is app-internal delivery metadata, not a project record.
`writePredicate`/`sandboxEnforcement` classify the tool as a named read.

---

## 4. Phase 4 — synthetic acceptance

### 4.1 Fixture

`src/renderer/tests/fixtures/projectOverviewFixture.ts` — a **schema-42 shape**, no real data:

- Project **Alpha — Menningarhús**: 14 tasks (10 open, 3 done, 1 archived), 10 deliverables,
  4 risks, 5 RFIs, 4 change orders, 3 meeting-minutes records, 4 coordination gates, 3 interfaces,
  6 entity links.
- Phases **Hönnun** and **Framkvæmdir**, with deliverables and tasks in both.
- **Overdue**: 2 tasks, 1 deliverable, 1 risk, 1 RFI, 1 change order, 2 coordination items.
- **Completed**: 3 tasks, 2 delivered + 1 approved deliverable.
- **Missing dates**: 2 open tasks, 1 open deliverable, 1 open risk due date, 1 RFI response date,
  1 change-order decision date, 1 gate target date, 1 interface needed-by date.
- **Unresolved**: 3 open risks (1 critical, 2 high), 3 RFIs awaiting a response, 3 pending COs.
- **Conflicting/outdated**: done task with no completion date; approved deliverable with no
  completion date; start-after-due on a task and a deliverable; duplicate deliverable code, RFI
  number and CO number; unrecognised task/deliverable/risk statuses; a dependency cycle; a missing
  dependency; a meeting-minutes record with no date; a row updated before it was created.
- **Unrelated project Beta**, whose rows (and a Beta-only title) are returned by the mocked reads,
  proving the filter and that no Beta label is printed.

### 4.2 Ground truth

`src/renderer/tests/projectOverview.test.ts` states the expected counts, phase roll-ups, overdue
sets, blocked-with-blocker mapping, decision kinds, risk ordering, warning codes, unknowns, review
mark and deterministic priority head **by hand** from the fixture. It asserts:

- the phase roll-up has counts and **no percentage key anywhere**;
- cross-project rows are dropped (`tasks=1`, `entity_links=1`) and the other project's label never
  appears in the rendered text;
- reversing every input array produces a deep-equal overview;
- an explicit and a recorded review baseline work, including the same-instant `(at, id)` tie;
- a failed risk read renders `Risks: UNKNOWN` and never "No open risk is recorded".

### 4.3 Actual Atlas binding and tool results

`src/renderer/tests/projectOverviewTool.test.ts` drives the REAL `preflightProject` and the REAL
`toolExecutor.execute` with the REAL handler, gather and builder; only IPC is mocked. It proves:

- the project the user NAMED wins over the page the user is on;
- every scoped read is issued for the named project, and the other project's rows/titles are absent;
- an ambiguous project refuses (no `task:list` call);
- a model id that disagrees with the named project refuses before any register read;
- an unknown project name refuses instead of widening to the portfolio;
- with no name and no active project it asks which project and lists candidates;
- an unparseable/seconds `since` refuses before any register read;
- a recorded review baseline is used and the delivery mark is returned;
- a failed register is `partial` and its section is UNKNOWN, with **no review mark**;
- a failed task read fails the whole overview — never "an empty project";
- no IPC outside the read allowlist is reached in any test.

`src/renderer/tests/projectIntelligenceB3.test.ts` covers the Phase-5 contract (below) and asserts
the module is not imported by the executor and no proposal tool is advertised.

---

## 5. Phase 5 — the B3 interface (contract only)

`src/renderer/lib/projectIntelligence/b3Proposals.ts` defines, and does not execute:

`MeetingProposalKind` = `create_task | update_task | create_risk | create_rfi |
record_decision | milestone_impact`.

A proposal carries: the app-assigned id; canonical `projectId`; `source { meetingId, itemId,
quote }`; an optional app-resolved `target`; canonical `payload`; per-field verbatim
`fieldEvidence`; a certainty; `requiresApproval: true`; `applyPath` (`toolExecutor` or `none`);
`mayAutoApply: false`; and `status: proposed`.

Validation:
- the quote must be PRESENT in the supplied meeting item;
- the proposal must be bound to the same project the app resolved;
- a due date, owner, status, priority or date field must carry its own verbatim quote;
- a **hedged** statement may be information but cannot become an applicable proposal;
- `record_decision` and `milestone_impact` are report-only (`applyPath: none`) — no decision store
  and no automatic milestone-date change exists in B3;
- creates need the canonical title/subject; updates need a resolved target and at least one field.

Deduplication is structural (`kind|target|field|value`): the same value twice is one proposal; a
different value for the same target/field supersedes the earlier pending proposal. The future path
is fixed: **bounded extraction → durable proposal → explicit human approval → the ONE `toolExecutor`
→ authority/envelope/lifecycle gates → `wasApplied()` → read-back.** No automatic extraction,
publishing or application exists in B2.

---

## 6. Verification (exact observed results)

| Gate | Command | Observed |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **0 errors** |
| ESLint | `npm run lint` | **0 errors**, 4,356 warnings (standing `no-explicit-any`) |
| PowerShell encoding | `npm run lint:ps1` | **19 scripts clean** |
| Full renderer unit suite | `npm run test` | **445 files passed / 16 skipped** (461 total), **7,625 tests passed / 23 skipped / 0 failed** (7,648 total) |
| Focused B2 suites | `npx vitest run projectOverview projectOverviewTool projectIntelligenceB3` | **45/45 passed** (20 pure + 13 tool/controller + 12 B3) |
| Affected guards | `toolInvariant`, `assistantCoverage`, `atlasRuntime`, `sandboxEnforcement`, `aiStackAudit`, `sourceEncoding` | **180/180 passed** |
| Rust regression | `cargo test --manifest-path src-tauri/Cargo.toml -- --skip export_bindings --test-threads=1` | **573 passed / 0 failed / 10 ignored** (583 collected, 59 filtered) |

Deliberately **NOT RUN**, because they require a built native binary and/or live providers:
- native WebView2 acceptance of the new tool in the built app;
- a live cloud/local model turn that chooses `get_project_overview` from a real prompt;
- installer build/installation (production v3.79.36 and frozen v3.79.37 untouched).

No production database, Settings, credentials, model, llama.cpp runtime, installer or Git remote was
modified.

---

## 7. Remaining data-model gaps

1. **No phase entity.** Phase is free text on deliverables and a `phase:` tag on tasks; there is no
   ordering, start/end date, owner or explicit state. Two spellings are detected, not merged.
2. **No project milestone entity.** Coordination gates and due-dated deliverables are the closest
   records; they are different things and are reported separately.
3. **No decision register.** Meeting decisions are prose. A decision with an owner and a status
   cannot be tracked, only surfaced.
4. **No completion measure.** Project completion cannot be stated without inventing one. B2 reports
   counts and refuses a percentage.
5. **No milestone→task link** other than `phase:` tags and generic `entity_links`. A deliverable's
   contributing tasks are not recorded.
6. **No per-record owner on projects.** Ownership is `task.assignee` free text, contacts and
   `owner` fields on some registers; it is not a project-level field.
7. **No review snapshot.** The review mark is a bookmark, not a diff base: deletions and
   field-level before/after values cannot be shown.
8. **Meeting action items have no completion status.** The roll-up says "past its required date",
   never "overdue task".

## 8. Limitations of this pass

- The roll-up is a renderer-side composition of existing commands. It is not a Rust query, so a
  very large project costs several IPC reads. This is acceptable for a single-user desktop app and
  is the reason no schema/command was added.
- A failed optional register degrades to an explicit UNKNOWN section; a failed project or task read
  fails the overview. Consumers must consult `coverage.failed` before trusting a zero count.
- The review baseline advances on delivery from the **interactive** controller. Telegram's chat turn
  (which resolves its own backend) and the autonomous loop do not deliver an interactive answer, so
  they do not advance it.
- `get_project_overview` is not in `AUTONOMOUS_TOOL_WHITELIST`: the unattended loop is unchanged by
  this pass.
- B3 is a contract, not an extractor. It has no UI, no tool and no write path.

## 9. Verdict

The deterministic roll-up, the read-only Atlas tool, the canonical binding and the synthetic ground
truth are implemented and pass every gate listed above. Native WebView2 acceptance and a live model
turn are **NOT VERIFIED** in this pass, and no independent review has been performed.

`ATLAS B2 — PROJECT INTELLIGENCE FOUNDATION — CONDITIONAL`

---


## 10. Reliability closeout (2026-10-25) — supersedes the delivery wording above

The independent B2 verification returned CONDITIONAL on three operational failures. The closeout
record is [`ATLAS_B2_RELIABILITY_CLOSEOUT.md`](ATLAS_B2_RELIABILITY_CLOSEOUT.md); it is authoritative
where it differs from the earlier text:

- **Routing:** the six ordinary project-status shapes (Icelandic and English) are settled in
  `atlasRuntime/projectOverviewRoute.ts` and executed through the ONE read-only executor. No model
  is called on those turns. `get_project_overview` takes precedence over the project-page
  `project_pulse` Skill, which chat never executes.
- **Answer:** the deterministic block is the answer (FACTS / PRIORITIES / RECOMMENDATIONS / UNKNOWN).
  Unchecked model commentary is withheld rather than corrected after the fact.
- **Bookmark:** §3.3/§8 "advances on delivery" meant **completed and persisted**, not read. The
  function is now `commitCompletedProjectReview`; a cancelled turn, a partial/failed read and a turn
  with no persisted answer never advance it.
- **Cancellation:** `ai_stream_cancel` terminates the provider stream; Stop now settles the surface
  and the next local request dispatches and answers in the same process.
- **Native:** the built, unbundled release binary passed 25/25 checks against the real Qwen3.5-4B;
  the earlier "native NOT VERIFIED" statement is historical.

## 11. Mission chat-creation authority (2026-11-02, adjacent increment)

B2's project-intelligence surface is read-only. The next bounded increment reused the same
project-scoped authority model to authorise **creation** of one Mission through chat - the missing
piece that made `create_mission` advertised but unreachable. It is committed locally as
`fix(atlas): authorize project-bound mission creation from chat`, and documented in
[`ATLAS_MISSION_CHAT_AUTHORITY.md`](ATLAS_MISSION_CHAT_AUTHORITY.md) and
[`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) §32.

The boundary relevant to B2: a Mission creation grant is CREATE-ONLY, project-bound, single-use and
target-bound where the app can resolve the target. It cannot read, update or execute anything, and
it does not change the B2 read-only `get_project_overview` path.

## 12. New-project workflow (2026-11-05)

B2's read-only overview remains the read side. The new-project pass added the missing **write
entry point** a new project needs: a bounded project CREATE grant from chat (the project noun must
be the OBJECT of a create verb; one per turn), the artifact family for `create_document`, and the
clause-level write family that lets "register the risk … mitigation: complete …" and "record the
decision …" authorise their records. It also closed the mixed-notebook retrieval hole so one PDF no
longer hides every Markdown source. Native: 62/62 assertions on the review-corrected binary, including tasks, risk, decision note,
profile, a real searchable report, isolation, Watch/Mission saved with monitoring OFF, and a
restart. Details:
[`ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md`](ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md) and
[`ONE_ATLAS_CAPABILITY_MATRIX.md`](ONE_ATLAS_CAPABILITY_MATRIX.md). Committed locally; no
installer, installation or push.

## 2026-11-06 — batch task planning (closed locally)

The new-project workflow's three separate task turns are replaced by one bounded batch. A user
who names the tasks in one message gets `create_tasks` (one atomic transaction, one capped batch
grant); a user who asks for a plan gets a reviewable proposal and one approval applies exactly the
reviewed items. Validation covers title/owner/date provenance, impossible dates, vocabulary,
ambiguous owners, duplicates, Frozen/Closed and cross-project substitution; a replay is idempotent
per project, refuses a reused id whose titles differ, and replays in the batch's own item order.
The approval turn is now a durable conversation turn: "Create them." and the verified result
survive a restart once, and a replay creates nothing while recording its own truthful answer.
Native **76/76** on unbundled `C4FC0635…478C6`; Rust batch tests **12/12** (including concurrency,
project scope and LIKE escaping); focused renderer batch suites **48/48**.
See `docs/acceptance-evidence/2026-11-06-one-atlas-batch-task-planning/REPORT.md`.

---

## 2026-11-06 — unified text semantic retrieval (development tree, uncommitted)

Markdown, TXT, DOCX, XLSX and the other already-supported text formats now enter the same RAG
pipeline as a PDF. The upload extracts the text (unchanged); schema v45 adds a `document` asset
type; the ingest worker reads the stored text, chunks it with the existing rules, embeds it with
the existing local `nomic-embed-text`, and builds the same synthetic-question index. No second
parser and no second vector store. A failed DOCX/XLSX extraction stays keyword-only because no
placeholder is indexed. Deletion uses the same ownership/cascade/tombstone contract: the text
chunk store re-checks a live document inside the purge's `BEGIN IMMEDIATE` transaction, and every
vector write re-checks the source. Native acceptance on the unbundled build (SHA-256
`FA26BA4B…CABB`) proved 5 formats each with a 768-d vector, a cross-format contradiction, a
spreadsheet numeric answer, real paraphrase scores (0.417–0.586), cross-notebook isolation,
deletion of chunks/vectors/jobs, an evidence-grounded task plan (one proposed task, written once on approval), and no restart resurrection: **111/111 assertions**. The historical
2026-11-05 deletion evidence is preserved; the new evidence is in
`docs/acceptance-evidence/2026-11-06-text-semantic-retrieval/`.

---

## 2026-11-06 — live DeepSeek project acceptance (development tree, uncommitted)

Real OpenRouter `deepseek/deepseek-v4.1-flash-1017` drove the existing agent, tools and executor
through a synthetic five-format project: **34/35 live checks**, 16/16 provider requests, $0.0315,
isolated root, production untouched. It named both conflicting tender dates, proposed a grounded
8-task plan (0 rows), created exactly those 8 after approval, registered a risk, stored the project
profile, produced a 21-block status artifact, and refused an unknown RFI, a frozen-project write and
a consent-denied write. Restart preserved 8 tasks. Two application defects were fixed: the Icelandic
task-plan route (was `create_artifact`) and proposal-set continuity swallowing unrelated writes.
The one failed check is the decision step — there is no decision register and the model truthfully
refused to call a note a formal decision. Evidence:
`docs/acceptance-evidence/2026-11-06-live-deepseek-project/`. The decision-as-note increment is
committed locally in the decision-integration closeout.
---

## 2026-11-06 — decision capability connected; open-issue continuity rechecked (committed locally)

Part A (routing/continuity) is committed at `6c1c095`. The decision-as-note increment (Part B/C)
is committed locally in the decision-integration closeout; the later durable project-intelligence
layer — notes in the briefing and evidence bundle — remains uncommitted for architectural review.

- **A decision has a supported representation: a project NOTE.** The live DeepSeek turn was
  classified as a note create, held a `create:note` grant and was offered `create_note`, but the
  model refused because no layer said a note IS the record. `CapabilityDecision.decisionAsNote` now
  tells it to call `create_note`, file the decision to the project, state only the decider/date the
  user supplied, and never claim formal approval. `create_note`/`list_notes`/`search_notes`
  descriptions say the same.
- **Retrieval was the other half.** `list_notes`/`search_notes` returned only a title. They now
  return a bounded, encoded content excerpt; `search_notes` applies its advertised project filter
  (it was ignored, a cross-project disclosure path) and defaults to the conversation project;
  `list_notes` resolves a project name and defaults the same way.
- **No first-class decision register was added.** No schema, table, tool, agent or executor. A
  `decisions` register remains the ADR-01 proposal; a note has no decision status/approval field.
- **Open-issue continuity.** The final live answer DID name the piling decision, both tender dates
  and the BREEAM gap; the earlier “omitted” note is not reproduced. The durable piling record was a
  task, not an open loop (correctly: loops are only for obligations no register covers).
  `list_open_loops` now says outright that an empty loop list is not an all-clear and points to
  tasks/RFIs/risks/deliverables.
- Evidence: `docs/acceptance-evidence/2026-11-06-decision-open-issues/REPORT.md`.

---

## 2026-11-06 — durable project intelligence: notes as durable decision evidence

**Status: development tree, uncommitted for architectural review. No decision register, schema
migration, agent, memory store or report engine was added.**

A fresh project conversation must be able to answer "summarise the status, the important decisions,
the unresolved questions and what we should do next" from DURABLE RECORDS. The decision-as-note
increment made the note retrievable with a tool call; it did not put the note into the deterministic
briefing or the artifact evidence bundle, so a deterministic briefing and a report had no decisions
section. This increment connects the EXISTING note record to both.

### Existing evidence/briefing architecture inventory (source-verified)

| Surface | Existing source | Project scope | Query implementation | Decision representation | Provenance | Current tests | Gap before this increment |
|---|---|---|---|---|---|---|---|
| **Project notes** | `notes` table; `note:list/search/get/create/update` | `project_id` column; Rust `note_list` filters it | `note_list` (SQL project filter); `note_search` (now SQL project filter + title/content/plain_text LIKE) | Free text; a decision note is a note whose title starts with the documented marker | Note id, title, content, `project_id` | `noteDrafts`, `atlasDecisionCapability`, lifecycle tests | Retrievable, but absent from briefing/evidence |
| **Deterministic project briefing** | `gatherProjectBriefing()` → `projectIntelligence/briefing.ts` | `projectId`, row-level checks on commitments/communications | `scheduled_intent_list`, `communication_list`, `appState:get` | **None** (commitments + correspondence only) | `BriefingEvidenceRef` | `projectBriefing`, `projectBriefingTool`, `projectOverviewController` | No decisions-made section |
| **Evidence bundle** | `lib/evidence/collect.ts` + `selection.ts` + `profiles.ts` | `projectId` passed to every command; row checks | `task_list`, `risk_list`, `rfi_list`, `deliverable_list`, `meeting_minutes_list`, `communication_list`, `assistant_open_loop_list`, `event_list` | Meeting `decisions[]` and open loops only; **notes absent** | `EvidenceCandidate` → source manifest | `evidenceContract`, `evidenceSelection`, artifact suites | Notes unreachable as report evidence |
| **Artifact / report generation** | `artifacts/contextBuilder.ts` → `buildEvidenceBundle(profileForArtifactType(...))` | Artifact's project | Same evidence bundle | `decision_summary` profile existed but had no note source | Revision source manifest | artifact suites | A decision summary could not cite a decision note |
| **Weekly status** | `weeklyStatusService.ts` (model prompt) | Project | Tasks/risks/RFIs/COs/meetings/etc. | "Decisions Needed" (open decisions), not decisions made | Model prose | weekly status tests | No recorded-decision input |
| **Hand-over** | `handoverService.ts` | Project | `note:list` | "Key notes & decisions" section | Rendered note rows | `handoverCoverage` | Already includes notes; reused, not duplicated |
| **Open loops** | `assistant_open_loops` | `project_id` | `assistant_open_loop_list` | Unresolved obligation no register covers | Source id + verbatim excerpt | `assistantOpenLoops`, E2E | Not a decision record; correctly separate |
| **Project overview "decisions"** | `projectIntelligence/overview.ts` `DecisionItem` | Project | Derived from RFIs/COs/interfaces/meeting actions | A decision still NEEDED | `EvidenceRef` | project intelligence suites | Not a decision made |
| **Meeting minutes** | `meeting_minutes.data` | Project | `meeting_minutes_list` | Prose/legacy `decisions[]` | Meeting id + item | `meetingMinutes*` | Meeting outcome, not a project note |
| **Pre-inference state** | `assistantSituation.ts` | Project (or portfolio) | `appState:get`, `communication_*`, `event:*`, `atlas_activity` | None | Recorded fact lines | `assistantSituation` | No visible decision note before inference |

### What changed

- **`lib/projectNotes.ts`** is the ONE conservative classifier. `isDecisionNote()` is true only for
  a title beginning with `Ákvörðun:` / `Decision:` (colon or dash). Nothing else is a decision, and
  the module never claims an approval, decider or date that the note does not state.
- **Briefing.** `readNotes(projectId)` reads `note:list`, filters the `project_id` again, sorts
  decision notes first, bounds to 20, and returns counts. `briefingNotesSection()` renders
  `RECORDED DECISIONS — PROJECT NOTES`, each decision note with its own title, excerpt, date and
  `[id:…]`, then states plainly that a decision here is a saved note, not a formal approval. A
  successful empty read says the note record is empty and is not a claim that no decision was made;
  a failed read is UNKNOWN and names the failure. Ordinary notes are counted and explicitly not
  presented as decisions. Note text is encoded so it cannot forge a briefing section.
- **Evidence.** `note` is a first-class `EvidenceSourceType`; it is collected with
  `note:list { projectId }`, a row-level project check, decision-first ordering and
  `COLLECT_CAPS.notes = 40`. It is in the profiles for `project_brief`, `decision_summary`,
  `weekly_report`, `freeform_professional` and `focused_question`. Candidates carry
  `epistemic: observed`, `sourceClass: project_evidence`, `evidenceBasis: reported_information`,
  `manifestEligible: true` and a `decision note` / `project note` qualifier. The renderer emits
  `[decision note]` or `[project note]`, never "approved". A recorded decision is PRIMARY evidence,
  not a recency-ranked note: the candidate carries materiality 20 and `rankEvidence` adds a named
  `recorded project decision` signal (weight 90). Without that signal a 120-day-old decision lost its
  place in a weekly report to an ordinary note updated the same day — reproduced by
  `projectNoteEvidence.test.ts` and corrected before closeout.
- **Pre-inference state.** `assistantSituation` reads the project's decision notes (at most three)
  and renders them in the prompt's volatile tail. `decisionNotesState` distinguishes `read`,
  `failed` and `not_scoped`, so a failed read can never read as "none". This is the existing note
  record, not a new store; `claimCheck` remains the final correction layer.

### Project isolation and lifecycle

- `note_search` now takes `project_id` and filters in SQL; the renderer keeps a second row-level
  lock. `list_notes`/`search_notes` use strict project resolution and refuse an unknown/ambiguous
  reference instead of widening. A turn whose own named project is trusted cannot read a different
  project's notes. An empty search is refused.
- Frozen/Closed projects remain READABLE (briefing and evidence read notes). Note CREATION is
  blocked by the existing central lifecycle gate; a failed note write is a failure, never a
  successful note.
- No deleted note can appear as current evidence: the read is the live table, no cache is added.

### Tests and limitations

- Focused: `projectNoteEvidence` (classification, id/provenance, ordinary-note non-promotion,
  failed read, project isolation), `projectBriefing` (decision section, empty/failed/forged text),
  `projectOverviewController` (fresh deterministic briefing turn), `assistantSituation`
  (pre-inference truth, failed read, portfolio), plus the Part A authority tests.
- **Not built, deliberately:** a decision register/approval workflow (ADR-01), a new memory system,
  background autonomous reasoning, a new report engine. A note is not a formal approval.
- **Limits:** classification is title-based and conservative. The artifact `weekly_report` profile,
  the deterministic briefing and (Part B, below) the weekly status report carry the note evidence.
  The model can still make a quality mistake; the application's claim verifier corrects a false
  absence claim.
- **Verification (development tree):** `tsc` 0; full renderer **9,378 passed / 1 pre-existing
  `markdownIntegrity` failure** (U+000C in the 2026-11-04 audit evidence file, not touched) / 25
  skipped; Rust focused **1/1**; native `one-atlas-briefing-acceptance.mjs` **39/39** on binary
  `DFD7CC93…54C2` — two projects with a decision note, an ordinary note and a decoy; EN/IS briefing;
  project isolation; zero provider requests; zero note/register writes; a process restart and a
  cleared fresh conversation. No live model run for this increment (the path makes no model call).

### Part B — the weekly status report and the durable report artifact (2026-11-06, uncommitted)

The inventory row above ("Weekly status — no recorded-decision input") was the confirmed gap. Part B
is a `CONNECT` inside the existing generator, not a second one:

- `weeklyStatusService.generateWeeklyStatus` reads the project's notes through `ipc.note.list` and
  applies `projectNotes.isDecisionNote`, then adds `recordedDecisions` to the existing
  `WeeklyStatusReport`. It does not classify, re-parse or store anything new.
- Only a marked decision note is included. Ordinary notes, a proposal-shaped note and another
  project's note are excluded. A failed read is `decisionsState:'failed'` and the prompt forbids an
  absence claim; an empty read says the record is empty.
- The prompt says recorded decisions are already made, NOT formal approvals, and forbids inventing an
  approver or a date. `WeeklyStatusDialog` renders an app-owned Recorded Decisions section from the
  report object in the screen, Copy and Print — the model cannot add or replace one.
- **Closeout correction:** Copy used to emit the model's raw markdown, and Print's paragraph filter
  dropped every paragraph. Both now come from `weeklyReportPresentation.ts`, built from the displayed
  sections plus the live note read. A failed register read is a named `sourceReadFailures` entry
  disclosed in the prompt and the report, never presented as an empty register. Guards:
  `weeklyReportPresentation.test.ts`, `weeklyStatusDialog.test.tsx`.
- The artifact path needed no change: Part A's `note` evidence source already reaches the
  `weekly_report` profile. The native run proved the revision manifest cites the decision note id.
- Native: `.e2e-tauri/one-atlas-weekly-decision-report.mjs` **22/22** on binary `DFD7CC93…54C2`
  (fresh briefing with zero provider requests; the REAL Status Update dialog; restart; a cloud-fixture
  `weekly_report` artifact with a real consent prompt answered before dispatch; manifest + body carry
  the decision; restart re-open; production byte-identical). Evidence:
  `docs/acceptance-evidence/2026-11-06-unified-project-reporting/`.
- Limits: fixture evidence, not live-model quality. The weekly status report is a rendered report
  (Print/Copy); the durable file path is the work-product artifact. Classification remains
  title-marker based.

### Part B2 — the durable save connection (2026-11-06, uncommitted)

The reviewed report could already be printed/copied, and a `weekly_report` artifact could already be
created by a separate chat turn. The missing connection was between the TWO: no action saved the
report the user was looking at into the existing work-product library.

- **REUSE + CONNECT, no new engine.** `lib/weeklyReportArtifact.ts` builds artifact blocks from the
  reviewed `WeeklyStatusReport`, maps its `sources` to the existing revision source manifest, and
  writes through `artifactService.create` / `revise`. The existing block validator, lifecycle
  authority and workspace are unchanged. See `docs/DURABLE_WEEKLY_REPORT_WORKFLOW.md`.
- **The snapshot, not a new generation.** The report object reviewed in the dialog is mapped
  directly. No model call, no second report, no new facts. `WeeklyStatusReport` gained `projectId`
  and `sources` (the exact rows the snapshot put in front of the model; captured during the same
  read, never re-read at save time).
- **Save is not publish.** The artifact is created as `draft`; this path never calls
  `publish_artifact` and never writes an `artifact_publications` row. The dialog says so.
- **One series per project + reporting period** via the stored `templateKey`
  (`weekly_status_v1:<projectId>:<start>:<end>`). A first save creates; a later save for the same
  period revises the same artifact with `baseRevisionId`; an identical retry is `unchanged`.
- **Previous revisions are immutable.** Editing a task or a decision note does not move a saved
  revision; the next explicit save appends revision N+1 and cites the updated evidence.
- **Truthful refusals.** A mismatch between the dialog project and `report.projectId`, a
  frozen/closed/finished/unrecognised project, an archived series, an ambiguous duplicate series and
  a failed read-back are all refused with nothing written (or, for a read-back failure, an explicit
  unverified warning and no publication).
- **Limits.** No automatic save/publication and no multi-version merge. A project with NO linked
  notebook is fully supported: the artifact is reachable from the owning project's own **Work
  Products** tab (as well as Notebook → Work Products), because ownership is the project id. The
  series check is database-authoritative inside `artifact_create`; a concurrent stale revision is
  refused and retried explicitly.
- **Native:** `.e2e-tauri/one-atlas-durable-weekly-report.mjs` **30/30** on binary
  `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE` (save → reopen in the real
  project Work Products tab and the Notebook workspace → restart → revise → idempotent retry → no
  publication → decoy isolated → production byte-identical). Evidence:
  `docs/acceptance-evidence/2026-11-06-durable-weekly-report/REPORT.md`.

---

## 2026-11-07 — real DeepSeek project-manager acceptance (builder, uncommitted)

The configured DeepSeek Direct route was exercised live on six synthetic engineering
documents through the real app: **170 assertions / 0 application failures / 2 model-quality
misses**. The weekly-report path passed end to end — the REAL Status Update dialog generated,
the app-owned Recorded Decisions section carried the decision note, Save produced a draft
Work Product with the decision in its source manifest, revision 2 appended after a task and a
second decision changed, and **revision 1 remained byte-identical**. The project's Work
Products tab reopened the artifact from its own project (no Notebook requirement).

The run also proved a 9-task plan proposed with zero rows before approval, applied exactly
once after approval; risk, decision-as-note and profile writes; and the cost estimate saved
by Atlas to the project cost Notebook with the exact estimate id in the document metadata.
Four application integration defects were fixed (cost-estimate chat authority, proposal
follow-up obligation/tool narrowing, `framkvæmdu það ekki` no-write fence, and the continuity
"show" hijack caused by `list_cost_estimates`). Remaining model-quality gap: the generated
plan carried dates but no owners or stored task dependencies. Evidence:
`docs/acceptance-evidence/2026-11-07-real-deepseek-project-manager/REPORT.md`.

**Latest clean rerun (same source).** The authoritative DB after the run holds **9 tasks
with 9 owners, 9 dates and 0 dependencies**, and a replay creates nothing (9→9). The model
proposed on the **first approval turn** rather than the plan turn, so a second approval
applied the set; the first approval did not apply. The earlier run (preserved as
`real-deepseek-project-manager.pre-cleanup-run.json`) had 0 application failures but no
owners. The workload is correct and exactly-once; the verdict remains **PARTIAL** for the
two-approval flow and the dependency gap. Next: pin the proposal schema with `tool_choice`
on a prose proposal follow-up, and resolve proposal dependencies by item title/index.

### 2026-11-07 closeout (uncommitted; Part A committed at `f78ba2f`)

The four integration corrections are committed. The three remaining gaps were investigated and
addressed at the application layer:

- **One-proposal/one-approval:** routing is correct; the live provider is the limit. A named
  `tool_choice` is rejected by DeepSeek in thinking mode (HTTP 400), so the proposal follow-up
  now disables reasoning for that ONE request, offers only the proposal schema, requires a tool
  call and retries once. If the model still answers prose, the app says the plan was NOT
  produced and changes nothing — search text is never accepted as a plan. Live, DeepSeek
  proposed on the next turn and 7 tasks applied exactly once (0 → 7; replay 7 → 7).
- **Dependencies:** `insert_task_row` hard-coded `"[]"` for `dependencies`/`tags`; it now
  writes them. Batch create accepts same-project existing ids and batch-local
  `dependencyIndexes` resolved inside the same transaction, refusing cycles, self, missing and
  cross-project references. Live, the model wrote dependencies in prose but emitted no
  `dependsOn` (0/7).
- **Source grounding:** the provenance question now enters RAG, and retrieval renders the
  owning document's name (`**Document: …**`). Live, retrieval results show the document name;
  the fresh-conversation turn did not retrieve and was corrected.

Verdicts remain **PARTIAL** for all three, with the application capability proven by tests and
the limits attributed to the live model/harness rather than data corruption.

### 2026-11-07 final increment — provider-independent structured planning (supersedes the verdicts)

The application no longer depends on `tool_choice` compliance. `atlasRuntime/proposalIntake.ts`
accepts ONE `atlas-plan-json` fenced block that is the WHOLE reply and normalises it into the
existing `propose_canonical_records` handler (same review card, one approval, batch apply,
idempotency, lifecycle, consent). A native call still wins; one bounded corrective request is
allowed; after it the app says the plan was NOT produced and writes nothing.

Reviewed dependencies bind to canonical proposal item ids once, against the full plan;
`planProposalTaskApply` resolves subset approvals to a batch sibling, an already-created id, or
blocks the dependent truthfully. `task_update` now persists `dependencies`/`tags`, and
create/update/batch validate existence, same project and self at the persistence boundary. A NEW
proposal request can no longer be answered with an older exhausted set, and `detectRAGQuery`
recognises "this project's documents".

Evidence: native fixture **90/90** on the final binary (`23FAC998…0430BD`); live DeepSeek Direct
**25/25** (first-turn plan grounded in `requirements.md` REQ-01/02/03, zero pre-approval writes,
one approval created exactly the reviewed 3, replay zero, explicit dependency
proposed/reviewed/persisted, fresh-conversation citation, denial sent nothing), 7 requests /
94,745 input / 2,684 output / $0.00857; two dependency-omitting live runs preserved as model
variance. Full renderer 9,476 passed / 1 pre-existing U+000C evidence failure / 25 skipped; Rust
833/0/13; tsc 0; changed-file ESLint 0 errors. Verdicts: **ONE-PROPOSAL / ONE-APPROVAL
ACCEPTED**, **TASK DEPENDENCIES ACCEPTED**, **FRESH-CONVERSATION GROUNDING ACCEPTED**. Report:
`docs/acceptance-evidence/2026-11-07-structured-planning-live/REPORT.md`.
