---
paths:
  - "src/renderer/lib/rfiStatus.ts"
  - "src/renderer/lib/riskStatus.ts"
  - "src/renderer/lib/taskStatus.ts"
  - "src/renderer/lib/registerStatus.ts"
  - "src/renderer/lib/handoverService.ts"
  - "src/renderer/lib/bulkRegisterUpdate.ts"
  - "src/renderer/lib/scheduling.ts"
  - "src/renderer/lib/teamRollup.ts"
  - "src/renderer/lib/noteDrafts.ts"
  - "src/renderer/lib/eventRecurrence.ts"
  - "src/renderer/lib/registerChainService.ts"
  - "src/renderer/lib/costEstimate/**"
  - "src/renderer/lib/procurement/**"
  - "src/renderer/lib/coordination/**"
  - "src/renderer/components/registers/**"
  - "src/renderer/components/cost-estimate/**"
  - "src/renderer/components/kanban/**"
  - "src/renderer/components/team/**"
  - "src/renderer/components/task/**"
  - "src/renderer/pages/*Register.tsx"
  - "src/renderer/pages/RfiLog.tsx"
  - "src/renderer/pages/Tasks.tsx"
  - "src/renderer/pages/Team.tsx"
  - "src/renderer/pages/Notes.tsx"
  - "src-tauri/src/commands/entities.rs"
  - "src-tauri/src/commands/registers.rs"
---

# Registers and records

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

Under `src/renderer/lib/`: `taskStatus.ts`, `riskStatus.ts`, `rfiStatus.ts`, `registerStatus.ts` (status owners), `scheduling.ts` (pure), `teamRollup.ts`, `handoverService.ts`, `costEstimate/` (`priceIndex.ts`, `diff.ts`, `reconcile.ts`; pure, never the model), `bulkRegisterUpdate.ts` with `components/registers/BulkActionBar.tsx`, `registerChainService.ts` (`ChainSuggestionBanner`), `coordination/` + `procurement/` (`trafficLight.ts`, `heatmap.ts`, `interfaceTemplates.ts`, `meetingSync.ts`), `noteDrafts.ts`, `eventRecurrence.ts`. Also `components/changeorder/ChangeNotificationDocx.ts` (hours column a plain number) and Rust `commands/entities.rs` (`update_date_field`), `registers.rs`.

## Rules

### Registers and chains

- Tilkynning um breytingu is a change-order subtype (`change_orders.notes` JSON, `subtype:'tilkynning'`, A4 Verkís form, AI extraction, .docx). Procurement (Útboð) = `procurement_packages` + `procurement_bidders`; Coordination (Samræming) = `coordination_milestones` + `coordination_interfaces` + `coordination_readiness`; Meeting Minutes (Fundargerð) = `meeting_minutes` (FS-013-05 data in `data` JSON). Team (`/team`) has no table: derived from `project_contacts.is_internal` + `task.assignee`.
- Procurement traffic light and coordination RAG are computed in TypeScript at read time, never stored. Coordination is standup-driven; no ACC API by design.
- Chains (`registerChainService.ts`): RFI to CO (rich prefill), RFI overdue to Risk, Risk to Task, CO to Budget note, Email to RFI, Photo safety to Risk / quality to Task / receipt to Cost, Coordination blocked to Risk / overdue to Task. Meeting action items naming two disciplines suggest `create_interface`. (§ Registers)

### Status predicates: ask the module, never the string

- Never write `status === 'x'`, `status !== 'done'` or a hand-rolled terminal array outside the owning module. Guards fail on literal comparisons and array-literal terminal sets. (§ Never ask "is it done"; § A predicate nobody calls is not a fix)
- Tasks (`TASK_STATUSES` incl. `blocked`, `archived`): use `isOpenTask` / `isCompletedTask` / `isOverdueTask` / `isTerminalStatus`. `archived` is terminal but NOT completed (not the inverse of open); counting it as done corrupts completion metrics. Unknown/empty counts as open; `normalizeTaskStatus` maps unknown words to `todo` (never terminal) and shelving words (shelved/cancelled/dropped) to `archived`. Never use `isCompletedTask` as a skip-guard (`if (... isCompletedTask(...)) return false|continue`); the rule is "still owed" (`isOpenTask`); `taskStatus.test.ts` fails on it.
- Risks (`RISK_STATUSES` incl. `mitigating`, `occurred`): terminal is exactly `mitigated | accepted | closed`; `mitigating` and `occurred` are NOT terminal. Use `isOpenRisk` / `isClosedRisk` / `isCriticalOpenRisk` / `isHighOpenRisk`; unknown counts as open. Score via `riskScoreOf(r)` (`riskScore ?? risk_score`); bands (`riskLevel`, `RISK_LEVEL_LABEL`, `RISK_LEVEL_COLOR`) live only there. No page or service declares its own risk enum. Guard: `riskStatus.test.ts`.
- RFIs (`RFI_STATUSES` = draft, submitted, under_review, answered, closed, rejected; never `open`): use `isAwaitingResponse` (draft/submitted/under_review, legacy open/pending), `isOpenRfi` (not closed/rejected/cancelled), `isOverdueRfi`, `normalizeRfiStatus`. The deadline field is `responseDue`, not `dueDate`. Rejected/cancelled RFIs are never overdue or outstanding; never hand-roll `!['answered','closed'].includes(status)`. `open` normalises to `submitted`, never `draft`. Compare an RFI status only to a value that exists (`=== 'open'` is the silent-zero bug). Guard: `rfiStatus.test.ts`.
- Submittals: `isOpenSubmittal`/`isOverdueSubmittal` (terminal `approved | approved_as_noted | rejected`; field `dueDate`). Deliverables: `isOpenDeliverable`/`isOverdueDeliverable` (terminal `delivered | approved | cancelled`; field `plannedDue`; `issued` is not a status). Change orders: `isPendingChangeOrder` (decided = `approved | rejected | withdrawn`). Unknown status counts as open/pending on every register.
- Shared unions must not under-describe the database: `ProjectStatus` carries `on_hold` (underscore is the truth on disk; `run_migrations` rewrites `on-hold` every boot; hyphen kept only as legacy spelling) and `cancelled`; `TaskStatus` carries `archived`.

### Status vocabularies

- A vocabulary lives in `lib`, never only in a `.tsx` page. Homes: `registerStatus.ts`, `rfiStatus.ts`, `riskStatus.ts`, `taskStatus.ts`, `coordination/types.ts`, `procurement/types.ts`, `shared/types` (deliverable). Traps: Submittal is `revise_resubmit`, not `resubmit`; Change order is `withdrawn`, not `cancelled`; Transmittal has `superseded` and `cancelled`.
- Never retype an enum: tool `status` enums spread the vocabulary (`enum: [...TRANSMITTAL_STATUSES]`). `registerStatusParity.test.ts` asserts each tool enum equals its vocabulary, no enum is a literal, every terminal-set value is a real member, the hand-over has a badge for every writable status, and the same for priority enums and read tools. A new register tool with a status enum and no vocabulary fails the suite.
- Priorities: `TASK_PRIORITIES` (`urgent | critical | high | medium | low`), `RFI_PRIORITIES` and `DELIVERABLE_PRIORITIES` (`low | medium | high | critical`); never advertise `urgent` for RFIs/deliverables.
- An unrecognised status is REFUSED, never coerced: `resolveStatus` returns `null`; the executor refuses with the valid values and the `wasApplied()` sentence. Never fall back to the first vocabulary entry (rewrites a live row, e.g. `sent` to `draft`).
- Fixtures use real statuses and row shapes; an invented value proves nothing.

### Read-tool grounding

- Every register read tool states the date its register tracks, flags `OVERDUE` through the shared predicate (never leave epoch comparison to the model), says `no response date` rather than omitting a field, and anchors with today. Fields: `list_rfis` `responseDue`, `list_risks` `dueDate`, `list_change_orders` `dateRequired`, `list_transmittals` `sentDate` (no deadline column, so no OVERDUE), `list_tasks` `dueDate`. Money (`costImpact`) via `formatCurrency`. Guards: `registerListGrounding.test.ts`, `listTasksGrounding.test.ts`.
- Before adding a read tool, ask what question it will be asked and whether its output can answer it; a model given no dates invents them.

### Scheduling, dates, recurrence

- `reschedule_project` (`scheduling.ts`, pure): a task starts after all predecessors finish; duration preserved, never invented; never starts on a weekend; `done` and `archived` tasks do not move but their finish still gates successors; a dependency cycle is REFUSED, never broken; `preview: true` writes nothing. Guards: `scheduling.test.ts`, `rescheduleProject.test.ts`. `check_schedule` is read-only: violations, past-dated tasks, and the count of tasks with no predecessor (zero dependencies means a re-baseline is guesswork; say so).
- Date writes share `update_date_field` (`entities.rs`): absent keeps, explicit `null`/empty clears, a number or ISO `YYYY-MM-DD` sets, an unparseable date is refused loudly. Used by `task_update`, `rfi_update` and the Gantt drag; `task_create` accepts `YYYY-MM-DD`. Never `.or(current)` (clearing a date would keep the old one). `ProjectDetail`'s `onTaskUpdate` toasts failure. Guard: `task_date_update_tests`. `responseDue` is writable by Atlas.
- Recurrence: canonical shape in `eventRecurrence.ts`; `readRecurrence` accepts both `{freq, until}` and `{frequency, ...}`, `recurrenceForWrite` emits the `shared/types` `RecurrenceRule`, `expandRecurringEvents` lives there. Writer and reader use it, never retyped field names over `any` IPC. Guard: `eventRecurrence.test.ts`.

### Tasks, board, team, contacts

- Kanban has a `blocked` column; unmapped statuses are never dropped from the board; `archived` has a real label and filter option. Date filters (`overdue`, `due_today`) use `isOpenTask`/`isOverdueTask`. Kanban drops and the list checkbox emit `DATA_CHANGED_EVENT`.
- Team rollup (`teamRollup.ts`): `task.assignee` is free text; match is trimmed, case-insensitive, never accent-stripped ("Jón" differs from "jon"). Do not add fuzzier matching; if drift loses real assignments, build `assigneeContactId` (a real foreign key). Drag-and-drop reuses the Kanban `react-dnd` `'TASK'` type (drop target needs only `item.id`). `project_contacts.is_internal` (v29) marks Verkís staff for the roster.
- `create_task` recovers a user-stated owner/due date via `atlasRuntime/taskRequestedFields.ts` or refuses before writing.
- `extract_and_link_contacts_impl()` selects `project_id` per source row and backfills it onto an existing contact's `projects` array; never hardcode `projects:'[]'` (orphaned contacts vanish from project tabs and Team). Guard: `commands::registers::contact_extraction_tests`.
- Never `JSON.stringify` a field Rust treats as a generic `serde_json::Value` (`projects` on contacts): send the structured array (a string is stored double-encoded).
- `rfi_create` stores the answer given at creation and stamps `answered_at` like `rfi_update` (guard `rfi_create_tests`). A risk added from the All-projects view refuses an empty `projectId`. `deliverable_not_issued` reads the row by id (`deliverable_list {}` requires `projectId` and throws).
- Notes: `noteDrafts.ts` is the ONE write path (manual Save, 2 s autosave, flush on note switch, flush on unmount and `beforeunload` all call `persistNoteDraft`); writes are serialised (one create per draft). A new note becomes a row via `note_create` (fallback title "(ónefnt)"); records go in the database, never a browser draft. `mergeNoteMetadata` preserves other metadata keys (`dismissed`) because `note_update` replaces metadata wholesale; never send `metadata: {}`. Guard: `noteDrafts.test.ts`.

### Failure is not an empty state

- A failed read never renders as the empty state: `RfiLog` shows a failure banner with Retry (`loadError`), not "No RFIs yet"; Settings shows the error with Retry; `AtlasMonitoringSetup` shows a failure row, never `state!` on the failure path; never set a loaded flag inside `if (result)`.
- A `catch` that only reaches `console.error` is a silent outcome. For a load re-run on `DATA_CHANGED_EVENT` use `appError`, not a toast.
- The Inbox queries the attention projection itself (`loadAtlasActivity({ onlyAttention: true, includeResolved: false })`); never split a newest-N feed client-side.
- Restore reports what it refused (`import:backup` `failed`/`failures[]`, `credentialsNeedReentry`), never green on partial restore. `scheduled_backup::start()` runs regardless of `AI_BACKEND`. Test Model uses the on-screen provider (`createCloudServiceFor`).
- Catch-Up "Accept All" keeps what did not land (check `wasApplied`). A mapped `AnimatePresence` child is never wrapped in a bare `<>`. `uiDiscipline.test.ts` enforces these.

### Bulk actions

- One `BulkActionBar` serves RFI, Transmittal, Change Order and Risk registers ("set status on the selection"); a new multi-select uses it; the old hand-written delete-only banner stays gone.
- The vocabulary is passed IN from `rfiStatus.ts` / `riskStatus.ts` / `registerStatus.ts`, never a literal list in the page. Risks pass `RISK_STATUSES`, not the page's `STATUSES` filter array (it omits `occurred`, which users must be able to SET). Known drift: `pages/TransmittalRegister.tsx` still declares its own `TransmittalStatus` union (and `STATUS_CONFIG` / hard-coded arrays keyed off it); it agrees with `registerStatus.ts` only by coincidence — read `TRANSMITTAL_STATUSES` from `registerStatus.ts` when you touch it.
- `bulkRegisterUpdate.ts` owns reporting: attempt every row, failures never abort the rest, rows that did not land stay selected for one-click retry. Guard: `bulkRegisterUpdate.test.ts`.

### Hand-over document

- A register added to the app is added to `handoverService.ts`; `handoverCoverage.test.ts` (hand-maintained list) fails otherwise. Cost estimates are included: register, total and vísitala.
- Every section renders even when empty, saying so; the cover has a contents index with counts. The hand-over dialog's contents list stays in step with the sections the document actually renders.
- Verify field names against live IPC output, never hand-written mocks: change order `coNumber`, `costImpact`, `dateRaised`/`dateApproved` (no `coNo`, `value`, `dateSubmitted`); task `assignee` (not `assignedTo`).
- Identifier fallbacks use `||` via `rowRef()` (first non-blank), never `??` (live rows carry `coNumber: ''`). Recipient fields hold a name or a JSON array: render via `peopleList()`.
- Use `isOpenTask` / `isOpenRisk` and the RFI/submittal/deliverable predicates; `archived` is excluded from the completion denominator. Everything is HTML-escaped with `esc`. Priority-action cards render only when a row earns them. The toast says "Print dialog opened", not "PDF downloaded".

### Kostnaðaráætlun (cost estimates)

- Arithmetic is TypeScript in `lib/costEstimate/`, never the model; Atlas reads and explains results, never produces them.
- `priceIndex.ts` (vísitala): stamp stored inside the existing `data_json` (no migration); `applyPriceIndex` re-derives `lineTotal` from `quantity × unitPrice`, never touches quantities, and REFUSES on no base index, a non-positive target, or a factor outside 0.33–3 (`MIN_UPLIFT_FACTOR = 1/3`, `MAX_UPLIFT_FACTOR = 3`; `1295` for `129,5` is 10x). Vísitala is set in `PriceLevelCard` (the parser cannot extract it from free-text skýringar).
- `diff.ts`: identity is `sheet + normalised code` with a separate keyspace for uncoded rows (never one map keyed by `row.code`; Rafkerfi's two sheets share codes). A rename (same Númer, new Lýsing) is its own outcome. Money is attributed to index vs scope/rate; without a vísitala on either side it says it cannot attribute. Panel and tools share `diffEstimates`.
- `reconcile.ts` only COMPARES estimate, budget and change orders; never "correct" one to match another. `isPendingChangeOrder` owns "awaiting a decision".
- Tools: `list_cost_estimates`, `summarize_cost_estimate`, `compare_cost_estimates`, `reconcile_estimate`, `update_estimate_index`, `save_cost_estimate_to_notebook`. Do NOT advertise `save_cost_estimate` (raw `dataJson`; invites fabricated take-offs) or `delete_cost_estimate`. No estimate tool in `AUTONOMOUS_TOOL_WHITELIST`. `update_estimate_index` saves a NEW version, never overwrites.
- `hydrateStoredEstimate` (in `priceIndex.ts`) is the one parser of a `cost_estimates` row's `dataJson` STRING; never hand the raw row to the store. Guards: `costEstimate.test.ts`, `costEstimateTools.test.ts`, `handoverCoverage.test.ts`.

## Known limitations

- Team rollup is a free-text name match; coordination has no ACC API (by design).
