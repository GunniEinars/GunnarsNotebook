# 05 — Tool Catalogue and Side-Effect Classification

> Evidence labels: **PROVEN** (read in source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).

> **Authoritative scope source:** `src/renderer/lib/atlasRuntime/toolScope.ts` (every advertised tool is classified; `toolScopeCoverage.test.ts` enforces completeness).
> **Handler source:** `src/renderer/lib/toolExecutor.ts` case lines.
> **Truth predicate:** `src/renderer/lib/writePredicate.ts` and `toolOutcome.ts`.

Counts (measured at HEAD): **128 advertised** tools = **105 local** + **23 cloud-only**. The capability baseline's 127/104 predates B2's `get_project_overview` and is stale by one, not wrong at the time it was written.

Legend:

- **L/C** — available to Local (`L`) or cloud-only (`C`).
- **Scope/effect** — `P` project, `T` target row, `PORT` portfolio, `G` global; `R` read, `W` write. Derived from `toolScope.ts`.
- **Auth** — `std` = full executor stack (turn authority, lifecycle, target resolution, sandbox, cancellation, `wasApplied`). `approval` = additionally needs the bound human-approval card. `—` = read-only.
- Every write also passes the project write authority where project-scoped; a read never creates a row.
- `runDelete` is the shared delete contract (resolve → bind target → re-read → affected-row check).

---

## 1. Project, task, calendar, note, search (34)

| Tool | L/C | Scope/effect | Handler | Actual data → effect | Auth | Notes / tests |
|---|---|---|---|---|---|---|
| `create_project` | L | PORT/W | 4998 | inserts `projects` | std (+approval in loop) | portfolio-scoped; provenance guards |
| `update_project` | L | T/W | 6023 | updates `projects` | std | resolves by id or current name; `targetName` available |
| `update_project_profile` | L | T/W | 6160 | merges `projects.metadata.profile` | std | never writes the profile from the autonomous loop |
| `list_projects` | L | PORT/R | 5247 | reads `projects`; lifecycle filter | — | ids included |
| `delete_project` | C | T/W | 1866 registry; `runDelete` | deletes project + cascade | **approval** + std | destructive; verification |
| `link_notebook_to_project` | C | PORT/W | 5044 | inserts `project_knowledge_bases` | std | resolves project identity explicitly |
| `create_task` | L | P/W | 5107 | inserts `tasks`; duplicate detection | std | provenance for dates/assignee/priority; emits data change |
| `update_task` | L | P/W | 5803 | updates `tasks` | std | `updateDiff` no-op refusal; target resolution |
| `update_tasks` | L | P/W | 6457 | batch update resolved rows | std | one snapshot; refuses unmatched by name |
| `reschedule_project` | L | P/W | 6315 | rewrites task dates from dependencies | std | refuses dependency cycle; preview supported |
| `list_tasks` | L | P/R | 4745 | reads `tasks` | — | states due dates/OVERDUE/ids |
| `delete_task` | L | T/W | 1887 registry; `runDelete` | deletes `tasks` | **approval** + std | target bound |
| `create_event` | L | P/W | 5537 | inserts `events` | std | recurrence shape |
| `update_event` | L | T/W | 8087 | updates `events` | std | |
| `list_events` | L | P/R | 6273 | reads `events` | — | |
| `delete_event` | L | T/W | 1927 registry; `runDelete` | deletes `events` | **approval** + std | |
| `check_calendar` | L | PORT/R | 10930 | Outlook calendar read + calendar ledger | — | provider read is ingested exactly-once |
| `sync_calendar` | L | P/W | 10963 | preview: diff; apply: creates missing events | **approval only when `preview:false`** | re-checks identity before each write; read-back |
| `create_note` | L | P/W | 5388 | inserts `notes` | std | note spam guard in loop |
| `update_note` | L | T/W | 5341 | updates `notes` | std | refuses ambiguous title (fixed in v3.53.0) |
| `list_notes` | L | P/R | 5324 | reads `notes` | — | |
| `search_notes` | L | P/R | 6263 | searches `notes` | — | |
| `delete_note` | L | T/W | 1901 registry; `runDelete` | deletes `notes` | **approval** + std | |
| `global_search` | L | PORT/R | 8158 | Rust `search_global` across projects/tasks/notes/events | — | returns `{id,name,type}`; UI must not expect `title` |
| `web_search` | C | G/R | 7735 | external web search | — | no project truth; untrusted content |
| `get_dashboard_insights` | C | PORT/R | 8442 | aggregates dashboard data | — | read-only |
| `summarize_project` | L | P/R | 7581 | model summary over project data | — | model narrative, not canonical truth |
| `get_project_context` | L | P/R | 8180 | project task/note/event snapshot | — | ids included |
| `get_project_overview` | L | P/R | 8205 | deterministic B2 roll-up over project + registers | — | app-computed; explicit unknowns; review mark |
| `check_schedule` | L | P/R | 6316 | reads task dependencies/dates; reports violations and undated work | — | read-only counterpart to reschedule |
| `whats_next` | L | PORT/R | 13052 | deterministic next-work view over live projects | — | excludes parked projects |
| `list_photos` | L | P/R | 10105 | reads `site_photos` records | — | image files on disk |
| `propose_canonical_records` | L | P/R (side-effect read) | 9002 | builds and persists a conversation-scoped proposal set in `app_state`; creates no canonical row | — | `workflowProposals`; no register write |
| `apply_workflow_proposals` | L | P/W | 9067 | applies a proposed set through the executor with content hash/CAS | std | conversation-scoped; app_state-persisted (TTL); content hash/CAS |

---

## 2. Folders, documents, reports (13)

| Tool | L/C | Scope/effect | Handler | Actual data → effect | Auth | Notes |
|---|---|---|---|---|---|---|
| `folder_list` | L | P/R | 13317 | filesystem listing under attached folder | — | root is mandatory |
| `folder_read_file` | L | P/R | 13359 | reads a file under the attached folder | — | path-validated |
| `folder_file_exists` | C | P/R | 13504 | filesystem stat | — | |
| `folder_write_file` | C | P/W | 13412 | writes a file under the attached folder | **approval** | durable filesystem effect |
| `folder_create_directory` | C | P/W | 13439 | creates a directory | **approval** | |
| `folder_delete` | C | P/W | 13463 | deletes a path under the attached folder | **approval** | recursive delete; root validated |
| `create_project_from_documents` | L | PORT/W | special (13537) | creates project + notebook, links KB | std | must not create a second notebook |
| `generate_document` | L | G/W | 7677 | Save dialog + caller-supplied bytes | std | cancelled dialog is not an error |
| `create_document` | L | G/W | 8920 | renders real PDF/DOCX/XLSX/MD into library + KB row | std | bytes generated in renderer |
| `generate_stakeholder_report` | C | P/W | 7608 | renders report to a user-chosen file | std | native Save dialog is the human step |
| `export_project_document` | C | P/W | 7598 | exports project document | std | |
| `update_document_classification` | C | P/W | 8839 | updates KB document classification | std | |
| `reanalyze_image` | C | P/W | 8048 | re-runs vision analysis on a stored asset | std | cloud vision |

---

## 3. Cost estimates, knowledge, RAG, vision assets, artifacts (16)

| Tool | L/C | Scope/effect | Handler | Actual data → effect | Auth | Notes |
|---|---|---|---|---|---|---|
| `list_cost_estimates` | L | P/R | 7265 | reads `cost_estimates` | — | versions |
| `summarize_cost_estimate` | L | P/R | 7311 | deterministic summary + index | — | app arithmetic |
| `compare_cost_estimates` | L | P/R | 7346 | version diff | — | sheet+code identity |
| `reconcile_estimate` | L | P/R | 7439 | estimate vs budget vs COs | — | compares only |
| `update_estimate_index` | C | P/W | 7509 | saves a NEW re-indexed version | std | never overwrites |
| `save_cost_estimate_to_notebook` | C | T/W | 7569 | writes estimate as a library document | std | |
| `search_knowledge_base` | L | P/R | 7770 | Rust semantic/keyword search over KB | — | project-scoped by default |
| `list_knowledge_bases` | L | PORT/R | 8000 | reads `knowledge_bases` | — | |
| `list_vision_assets` | C | P/R | 8020 | reads vision asset/revision rows | — | |
| `list_artifacts` | L | P/R | 6640 | reads `artifacts` | — | |
| `read_artifact` | L | P/R | 6678 | reads current revision + manifest | — | ids for edit |
| `create_artifact` | C | P/W | 6727 | creates artifact + revision | std | normalizes model shape; grounding manifest |
| `edit_artifact` | C | P/W | 6879 | bounded patch → new revision | std | whole-patch refusal; large edit preview |
| `publish_artifact` | C | P/W | 7078 | renders DOCX + library + publication row | **approval** + std | quality gate; refuses duplicate publication |
| `extract_artifact_actions` | L | P/R | 7116 | deterministic action derivation from a work product | — | report-only; nothing created |
| `create_artifact_tasks` | L | P/W | 7134 | creates tasks from derived actions; dedupe; `entity_links` provenance | std | returns `notApplied` if nothing new |

---

## 4. Registers and register-adjacent rows (42)

| Tool | L/C | Scope/effect | Handler | Actual data → effect | Auth | Notes |
|---|---|---|---|---|---|---|
| `create_transmittal` | L | P/W | 13125 | inserts `transmittals` | std | status vocabulary |
| `update_transmittal` | L | T/W | 13170 | updates `transmittals` | std | resolves by ref/title |
| `list_transmittals` | L | P/R | 10362 | reads `transmittals` | — | dates/overdue |
| `create_rfi` | L | P/W | 10392 | inserts `rfis`; app-assigned number | std | response field stored on create |
| `update_rfi` | L | T/W | 10437 | updates `rfis` | std | `resolveStatus` against RFI vocabulary |
| `list_rfis` | L | P/R | 10286 | reads `rfis` | — | responseDue/OVERDUE |
| `create_risk` | L | P/W | 10709 | inserts `project_risks` | std | |
| `update_risk` | L | T/W | 10744 | updates `project_risks` | std | `resolveStatus` incl. mitigating/occurred |
| `list_risks` | L | P/R | 10318 | reads `project_risks` | — | due date/score |
| `create_submittal` | L | P/W | 10814 | inserts `project_submittals` | std | `revise_resubmit` |
| `update_submittal` | L | T/W | 12344 | updates `project_submittals` | std | |
| `list_submittals` | L | P/R | 10349 | reads `project_submittals` | — | |
| `create_procurement_package` | L | P/W | 12393 | inserts `procurement_packages` | std | provenance |
| `update_procurement_package` | L | P/W | 10193 | updates package | std | target |
| `add_bidder` | L | T/W | 12442 | inserts `procurement_bidders` | std | |
| `update_bidder` | L | T/W | 12493 | updates bidder | std | |
| `list_procurement` | L | P/R | 12534 | reads packages + bidders | — | traffic light computed in TS |
| `create_coordination_milestone` | L | P/W | 12548 | inserts `coordination_milestones` | std | |
| `update_coordination_milestone` | L | P/W | 10233 | updates milestone | std | |
| `create_interface` | L | P/W | 12572 | inserts `coordination_interfaces` | std | |
| `update_interface` | L | T/W | 12603 | updates interface | std | |
| `list_coordination` | L | P/R | 12956 | reads milestones + interfaces | — | |
| `list_coordination_readiness` | L | P/R | 12645 | reads `coordination_readiness` | — | names the gate |
| `upsert_coordination_readiness` | L | P/W | 12732 | merges same-day self-report | std | validates status/percent/project; read-back |
| `list_contacts` | L | PORT/R | 10264 | reads `project_contacts` | — | **portfolio-wide**; B2 added project boundary on the caller |
| `create_contact` | L | P/W | 9258 | inserts contact | std | `projects` sent as array |
| `update_contact` | L | T/W | 9304 | updates contact | std | |
| `create_meeting_minutes` | L | P/W | 9328 | inserts `meeting_minutes` | std | provenance for meeting date |
| `update_meeting_minutes` | L | P/W | 9612 | deterministic patch of `data` blob | std | never drops unknown keys; preview/read-back |
| `list_meeting_minutes` | L | P/R | 9435 | reads meeting rows | — | |
| `read_meeting_minutes` | L | P/R | 9509 | reads one minutes `data` | — | items have ids |
| `attach_meeting_minutes` | L | P/W | 9887 | attaches minutes to a calendar meeting | std | |
| `create_deliverable` | L | P/W | 9993 | inserts `project_deliverables` | std | |
| `update_deliverable` | L | P/W | 10035 | updates deliverable | std | validates status |
| `list_deliverables` | L | P/R | 10084 | reads deliverables | — | |
| `create_change_order` | L | P/W | 10573 | inserts `change_orders` | std | provenance for money/dates |
| `update_change_order` | L | T/W | 10643 | updates CO | std | provenance incl. `scheduleImpactDays` |
| `list_change_orders` | L | P/R | 10541 | reads COs | — | money formatted |
| `list_finance_rows` | L | P/R | 10172 | reads `project_finance_rows` | — | read-only |
| `list_emails` | L | P/R | 10152 | reads `email_intel` | — | legacy register |
| `link_entities` | L | P/W | 12037 | inserts `entity_links` | std | idempotent edge |
| `list_links` | L | P/R | 12057 | reads edges both directions | — | |

> Register deletes (`delete_rfi`, `delete_risk`, `delete_submittal`, `delete_change_order`) are implemented but **not advertised**; they are reachable only through the legacy route registry and require approval. See §6.

---

## 5. Correspondence, memory, reminders, activity (23)

| Tool | L/C | Scope/effect | Handler | Actual data → effect | Auth | Notes |
|---|---|---|---|---|---|---|
| `fetch_inbox` | L | PORT/R | 10858 | Outlook read → `communications` ingest | — | read-only provider; exactly-once |
| `log_email` | L | P/W | 11824 | inserts `email_intel` | std | **not** the communications ledger |
| `update_email` | L | T/W | 12293 | updates `email_intel` | std | status/urgency |
| `list_communications` | L | P/R | 11111 | reads `communications` | — | ledger |
| `read_communication` | L | T/R | 11190 | reads one communication body | — | |
| `search_communications` | L | P/R | 11316 | ledger search + bounded provider walk | — | does not advance cursor; coverage reported |
| `review_communications` | L | PORT/R | 11045 | runs the existing analysis pipeline now | — | cloud-only analysis; Local leaves queue |
| `read_attachment` | L | P/R | 11268 | extracts a stored attachment | — | bounded |
| `list_open_loops` | L | P/R | 11495 | reads `assistant_open_loops` | — | |
| `resolve_open_loop` | L | T/W | 11543 | resolves a loop | std | lifecycle-gated |
| `add_project_alias` | L | P/W | 11590 | writes `assistant_alias` | std | user-confirmed mapping |
| `list_memories` | L | P/R | 11652 | reads `project_memory_assertions` | — | explicit read; not ambient |
| `promote_memory` | C | P/W | 11713 | creates a user-promoted assertion | std | resolves a real source |
| `retract_memory` | C | T/W | 11794 | marks assertion retracted | std | never deletes |
| `schedule_reminder` | L | P/W | 11857 | inserts `scheduled_intents` | std | conditional, durable |
| `list_reminders` | L | P/R | 12007 | reads `scheduled_intents` | — | |
| `create_mission` | L | P/W | 12074 | creates a goal/mission | std | lives only via approval/planning |
| `watch_for_event` | L | P/W | 12158 | creates a watch/rule | std | side-effect read classification |
| `run_skill` | C | P/R | 12234 | runs a built-in skill (read-only) | — | cloud only; local restriction |
| `list_atlas_activity` | L | P/R | 11077 | reads `atlas_activity` | — | not the action log |
| `start_jarvis_workflow` | C | P/W | 6718 | starts a JARVIS run (planning read at call time) | std | actions later are separate writes |
| `autonomous_list_goals` | C | PORT/R | special | reads goals | — | model cannot manage autonomy |
| `show_result` | L | G/R | 9179 | presents structured result blocks | — | presentation only |

---

## 6. Implemented but **not advertised** (model cannot choose them)

These exist in `toolExecutor.ts` and are reachable only through legacy route/UI/loop code, or are dead. They are **not** in `toolSchemas.ts`, so the model cannot call them. Counts are non-executor references at HEAD.

| Handler | References outside executor/tests | Status |
|---|---|---|
| `analyze_and_create_tasks` | agentController, claim/authority/write predicates | legacy route-only; writes tasks |
| `analyze_file` | agentController, reasoningLoop | legacy |
| `create_finance_row` / `update_finance_row` / `delete_finance_row` / `get_finance_summary` | 0 | **dead handlers** |
| `create_notebook` | agentController | legacy |
| `rename_notebook` / `delete_notebook` / `list_notebook_documents` | 0 | **dead handlers** |
| `create_time_entry` / `update_time_entry` / `delete_time_entry` / `list_time_entries` | 0 | **dead handlers** |
| `delete_change_order` / `delete_rfi` / `delete_risk` / `delete_submittal` | agentController/authority | legacy delete + approval |
| `delete_cost_estimate` / `delete_deliverable` | agentController/authority | legacy delete |
| `get_deliverable_summary` | 0 | **dead handler** |
| `get_knowledge_base` | agentController/reporting | legacy alias |
| `get_project` / `get_project_tasks` | agentController / 0 | alias / dead |
| `link_knowledge_base_to_project` / `unlink_knowledge_base_from_project` | agentController | legacy |
| `list_rfi` | reporting/intent tables | alias |
| `read_section` | reasoningLoop | legacy |
| `resolve_entity` | 0 | **dead handler** |
| `save_cost_estimate` | agentController | legacy; raw `dataJson` (deliberately not advertised) |
| `search_knowledge` | agentController/reporting | legacy alias |
| `send_telegram_message` | loop/reporting/ruleEngine | loop-only outbound channel |
| `undo_last` / `undo_operation` | write/authority tables | audit/undo path |
| `what_did_i_do` | reasoningLoop | legacy |

**PROVEN:** `store_meeting_data` is referenced by a Playbook step but implemented nowhere; the Playbook is quarantined, so it never runs automatically.

---

## 7. Authorization classes (applies to every row)

| Class | Tools |
|---|---|
| No approval, read-only | every `list_*`, `read_*`, `search_*`, `get_*`, `check_*`, `compare_*`, `summarize_*`, `reconcile_*`, `show_result`, `global_search`, `web_search`, `run_skill`, `fetch_inbox`, `review_communications` |
| Standard write stack | every other `create_*`, `update_*`, `upsert_*`, `apply_*`, `link_*`, `resolve_*`, `schedule_*`, `watch_*`, `log_*`, `generate_*`, `create_document`, `export_*`, `save_*`, `edit_*`, `create_artifact`, `start_jarvis_workflow` |
| Human approval | every `delete_*`, `folder_delete`, `folder_write_file`, `folder_create_directory`, `publish_artifact`, `sync_calendar` only when `preview:false` |
| Playbook origin | **every** write, regardless of the table above |

"Standard write stack" still means: turn write envelope + project write authority + mutation provenance + lifecycle + target resolution + sandbox + cancellation. A tool being classified as a write is not sufficient; authority is checked independently.

`propose_canonical_records` is the one deliberate side-effect read: it persists a conversation-scoped proposal set in `app_state` but creates no canonical register row. `apply_workflow_proposals` is the write that applies it.

---

## 8. Coverage caveat

The scope/effect column is **code-derived** from `toolScope.ts`, which is the classification registry the runtime itself uses. It is not a guess from tool names.

For the high-risk tools — deletes, folder operations, artifact publish, calendar sync, communications apply, meeting-minute updates — the handler bodies were read in this discovery. For the long tail, the handler location is given so the data/effect claim can be audited at that line. This is deliberately stated rather than claiming a line-by-line review of all 128 handlers.