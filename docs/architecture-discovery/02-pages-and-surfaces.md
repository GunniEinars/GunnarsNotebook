# 02 — Page and Surface Inventory

> Evidence labels: **PROVEN** (read in source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).

> 23 routes, 23 page files. Purposes and capabilities are derived from routes, components and IPC calls in source.
> "Tests" means automated coverage that actually exercises the surface; most page UI is covered by native harnesses, not component tests.

Routes: `src/renderer/App.tsx:463-493`. Nav: `src/renderer/components/layout/navItems.ts`. Shell: `Layout.tsx`, `Header.tsx`.

---

## 1. Route inventory

| # | Route | Page file | Purpose / user-facing capability (source-visible) | Primary data & IPC | Key components | Atlas / automation | Tests (representative) |
|---|---|---|---|---|---|---|---|
| 1 | `/` | `Dashboard.tsx` | Portfolio dashboard: briefs, project health, upcoming tasks, RFIs, finance/deliverables overview, autonomous panel, project intelligence | `project:list`, `task:list`, `rfi:list`; links into all registers | `MorningBriefBanner`, `MorningBriefingCard`, `PmBriefingWidget`, `ProjectHealthCard`, `RegisterSummaryRow`, `AutonomousAgentPanel`, `ProjectIntelligencePanel` | Morning brief, autonomous status/approvals, B2 project overview panel | No page unit test; `smoke.mjs`, `atlas-b2-*` native |
| 2 | `/projects` | `Projects.tsx` | Project list, search/filter by status+lifecycle, create/edit/delete, lifecycle menu, open project | `project:list`, `task:list`; lifecycle commands via `ProjectLifecycleActions` | `ProjectCard`, `CreateProjectDialog`, `ProjectLifecycleActions` | Lifecycle gates Atlas; frozen/closed set aside | `projectLifecycleControls.test.tsx`, `claimProjectScope`, `projectScoping` |
| 3 | `/projects/:id` | `ProjectDetail.tsx` | Project workspace with **23 tabs**: brief, tasks, gantt, RFI, transmittals, photos, folder, time, notes, events, knowledge, finance, deliverables, meetings, handover, costs, change orders, risks, submittals, contacts, procurement, coordination, emails | `project:get`, `task:list`, `event:list`, `note:list`, `knowledgebase:list` + each embedded register's commands | Embedded register pages/components, `ProjectBrief`, Gantt, `MeetingIntelligence`, `ProjectPulseCard`, `AtlasReviews`, `HandoverDialog`, cost-estimate panels, artifact context | Surface context for Atlas (open project/row); lifecycle banner; pulses/reviews | Page itself untested directly; tab components have lib tests; native `lifecycle-ui.mjs`, `day-in-the-life.mjs` |
| 4 | `/tasks` | `Tasks.tsx` | Task list/board, filters, create/edit/delete, bulk operations, Atlas panel | `task:create`, `task:list`, `task:update`, `task:delete` | `CreateTaskDialog`, `EditTaskDialog`, `KanbanBoard`/task list, `AtlasContextPanel` | `list_tasks`/`create_task`/`update_task`/`update_tasks`; working set | `taskStatus`, `batchTaskUpdate`, `listTasksGrounding`, `updateTaskTargeting` |
| 5 | `/calendar` | `Calendar.tsx` | Day picker + event list, task deadlines, meeting-minute markers, create/edit events | `event:list`, `task:list`, `project:list`; `ipc.meetingMinutes` | Day picker, `EventList`, `TodayStrip`, `CalendarIntelPanel`, event dialogs | `create_event`/`update_event`; calendar sense tools | `calendarSense`, `calendarMeetingControls`, `calendarMinutesMarkers` |
| 6 | `/notes` | `Notes.tsx` | Note list/editor with autosave, attachments, project linkage | `note:list`, `note:update`, `note:delete`, `project:list` | Notes editor, draft persistence (`noteDrafts.ts`) | `create_note`/`update_note`; note tools | `noSelfRecursiveHelpers`; `noteDrafts` (lib) |
| 7 | `/notebook` | `Notebook.tsx` | NotebookLM-style workspace: sources/KB, RAG chat, studio/templates, project library, Work Product artifact workspace | `knowledgebase:*`, `dialog:*`, `extract:file_content_base64` | `SourcesPanel`, `EnhancedChatPanel`, `StudioPanel`, `BusinessTemplates`, `ArtifactWorkspace`, `ProjectLibraryPanel` | Notebook Atlas (`processMessageStream`), RAG, artifact create/edit/publish, scaffold | `artifact*`, `b2Notebook*`, `notebookTemplates`, native `artifact-journey.mjs` |
| 8 | `/catchup` | `CatchUp.tsx` | Paste/upload text or files → classify → local/cloud extract tasks/events/notes → preview → create | `dialog:openFile`, `dialog:parseAndUploadFile`, `job:create`, `knowledgebase:*`, `project:create`, `note:list` | `CloudCatchUpHandler`, `LocalCatchUpHandler`, `PlaybookActionSection`, `ScaffoldReviewModal` | Extraction pipeline; creates through `toolExecutor` with a 3-tool system authority | `catchup`, `catchupBridgeRefusal` |
| 9 | `/transmittals` | `TransmittalRegister.tsx` | Transmittal register: create/edit/delete, status, bulk status, CSV/print | `transmittal:*`, `project:list`, `rfi:list` | `BulkActionBar`, register table/form | `create_transmittal`/`update_transmittal`; status vocabulary from `registerStatus.ts` | `registerStatusParity`, `bulkRegisterUpdate`, `registerTargeting` |
| 10 | `/rfis` | `RfiLog.tsx` | RFI register: create/edit/delete, status, overdue, bulk, CSV/print, number backfill dialog | `rfi:*`, `project:list`, `ipc.scheduledIntent` | `BulkActionBar`, RFI detail/dialog, `RfiNumberBackfillDialog` | `create_rfi`/`update_rfi`; reminders | `rfiStatus`, `registerTargeting`, `uiDiscipline` |
| 11 | `/change-orders` | `ChangeOrderRegister.tsx` | Change-order register incl. Tilkynning subtype, RFI link, cost impact | `co:*`, `project:list`, `rfi:list` | Register table/form, change-order document export | `create_change_order`/`update_change_order`; provenance guards | `mutationProvenance`, `registerStatusParity`, `crudAcceptanceMatrix` |
| 12 | `/risks` | `RiskRegister.tsx` | Risk register: create/edit/delete, score/level, status, bulk, CSV/print | `risk:*`, `project:list` | Register table/form, heat display | `create_risk`/`update_risk`; risk→task chain | `riskStatus`, `registerTargeting`, `handoverCoverage` |
| 13 | `/submittals` | `SubmittalRegister.tsx` | Submittal register with `revise_resubmit` vocabulary | `submittal:*`, `project:list` | Register table/form, bulk | `create_submittal`/`update_submittal` | `registerStatusParity`, `bulkRegisterUpdate` |
| 14 | `/procurement` | `ProcurementRegister.tsx` | Procurement packages and bidders; bid-validity traffic light | `ipc.procurement`, `ipc.contact`, `ipc.project` | Package/bidder panels | `create_procurement_package`, `add_bidder`, `update_bidder`, `list_procurement` | `procurement` lib tests, `registerStatusParity` |
| 15 | `/coordination` | `CoordinationRegister.tsx` | Design coordination: milestones, interfaces, readiness heatmap, meeting sync | `ipc.coordination`, `ipc.meetingMinutes`, `ipc.project` | Milestone/interface panels, heatmap, readiness | `create/update_coordination_milestone`, `create/update_interface`, readiness tools | `coordinationHeatmap`, `coordinationChains`, `coordinationMeetingSync` |
| 16 | `/playbooks` | `Playbooks.tsx` | Playbook catalogue, run now, execution history, approval cards; **automatic execution quarantined** | `ipc.rule`, playbook store | Playbook cards, run detail, approval card | Manual runs through executor; every write needs a bound card | `playbookQuarantine` (31), `playbookApproval` (7), `playbookResume` (16) |
| 17 | `/activity` | `AtlasActivity.tsx` | Full action log with filters, stats, CSV | `getActionLog()` (SQLite `agent_action_log` via `reportingLayer`) | `AtlasActivityStream`, stat cards | Reads the loop action log, not the `atlas_activity` event ledger | No page test; `reportingLayer`/`loopInvariants` lib tests |
| 18 | `/memory` | `MemoryVault.tsx` | Durable user assertions (`project_memory_assertions`) + read-only legacy `atlas_memory` | `ipc.assertion`, `atlasMemory` | Assertion list/dialog, legacy tab | `list_memories`/`promote_memory`/`retract_memory` | `stage6MemoryVaultAssertions`, `stage6MemoryVaultUi` |
| 19 | `/emails` | `EmailRegister.tsx` | Email register (`email_intel`): import, edit, status/urgency, link, CSV/print | `emailIntel:*`, `project:list` | `EmailCard`, `EmailImportDialog`, bulk bar | `log_email`, `list_emails`, `update_email` (executor reads `email_intel`) | `emailStatus` lib; no page test |
| 20 | `/contacts` | `ContactsRegister.tsx` | Contacts, internal/external flag, project links, extraction from registers | `contact:*`, `project:list` | Contact table/form, extraction button | `list_contacts`/`create_contact`/`update_contact`; extraction backfills projects | `contactExtraction` Rust tests; `registerTargeting` |
| 21 | `/team` | `Team.tsx` | Team roster from internal contacts + `task.assignee` name match; reassign tasks | `contact:list`, `task:list`, `task:update`, `project:list` | Roster cards, drag-and-drop assignment | `update_task`; name matching only | `teamRollup` |
| 22 | `/capacity` | `CapacityView.tsx` | Workload/capacity view over projects and tasks | `project:list`, `task:list` | Capacity charts/cards | Read-only | No page test; capacity lib logic |
| 23 | `/settings` | `Settings.tsx` | Six tabs: AI & models, infrastructure, display, integrations, data/backup, performance | `settings:get/update`, `ai:*`, `backup:*`, `export:backup`, `import:backup`, `dialog:openFolder` | Model picker, `SettingsToggleRow`, consent/provider tests, backup cards, logs | Configures autonomy/watchers/providers/consent surfaces | `settingsCoverage`, `settingsToggleRow`, `i18nDiscipline` |

---

## 2. Cross-cutting UI surfaces (not routes)

| Surface | Source | Role | Connection |
|---|---|---|---|
| Global Atlas chat | `components/ai/ChatInterface.tsx` | Always-mounted chat panel | `processMessageStream`; consent bar; approval cards; source links; tool summaries |
| Notebook Atlas | `components/notebook/EnhancedChatPanel.tsx` | KB-grounded chat + artifact surface | same controller with project/KB context |
| JARVIS panel | `components/jarvis/*` | Run progress, pause/resume/cancel, actions, approvals | `lib/jarvis/engine.ts` |
| Approval card | `components/ai/ApprovalCard.tsx` | Bound one-shot approval for a resolved target | `humanApproval.ts`, `agent_approvals` |
| Cloud consent bar | `components/ai/CloudConsentBar.tsx` | One-request / conversation cloud authorization | `cloudConsent.ts` |
| AI Actions panel | `components/ai/AiActionsPanel.tsx` | Recent AI operations + undo + created-row audit | `ai_operations_log`, `useAiAuditStore` |
| Presence toggle | `components/ai/PresenceToggle.tsx` | `atDesk` / `away` / auto | delivery ladder in `atlasMessenger.ts` |
| Morning brief | `components/ai/MorningBriefBanner.tsx`, `dashboard/MorningBriefingCard.tsx` | Proactive brief delivery | `aiMonitor`/`reportingLayer` |
| Project intelligence panel | `components/communications/ProjectIntelligencePanel.tsx` | B2 deterministic project roll-up | `projectIntelligence/gather.ts` + `get_project_overview` |
| Artifact workspace | `components/artifacts/ArtifactWorkspace.tsx` | Structured Work Product editor, revisions, publish | artifact tables + `edit_artifact`/`publish_artifact` |
| Source links | `components/ai/AtlasSourceLinks.tsx` | Opens a cited communication from `[id:…]` | `communication_get` |
| Parked projects notice | `components/project/ParkedProjectsNotice.tsx` | Says rows were set aside; "show them" | `projectVisibility.ts` |

**PROVEN:** these components exist and are mounted where stated. **NOT VERIFIED:** visual/behavioural acceptance of every surface in the current build; native harnesses cover a subset.

### 2.1 State ownership by page

Most pages own their data in local component state and re-fetch on mount / `DATA_CHANGED_EVENT`. Only a few read a global store.

| Page | Stores actually imported | Notes |
|---|---|---|
| Dashboard | `useProjectHealthStore`, `useProjectVisibilityStore` | health index + parked-project switch; data fetched locally |
| Projects | — | local list + lifecycle refresh |
| ProjectDetail | — | local per-project load with a stale-project guard |
| Tasks | `useAtlasContextStore`, `useProjectVisibilityStore` | selected-task surface context |
| Calendar | `useProjectVisibilityStore` | local events/tasks |
| Notes | `useLogStore`, `useProjectVisibilityStore` | local drafts via `noteDrafts` |
| Notebook | `useLogStore`, `useNotebookResultStore` | local sources/chat; shared result panel |
| Catch-Up | `useAiSettingsStore`, `useCatchUpStore`, `useLogStore` | job pipeline store |
| Playbooks | `usePlaybookStore` | definitions/executions |
| Activity | — | reads the action log directly |
| Memory | — | local list; repository functions |
| Emails | `useProjectVisibilityStore` | local register |
| Registers (RFI/CO/risk/submittal/transmittal/procurement/coordination) | `useProjectVisibilityStore`; RFI/risk also `useAtlasContextStore` | local rows; shared status vocabularies |
| Contacts / Team / Capacity | `useProjectVisibilityStore` (Team, Capacity) | local projections |
| Settings | `useAiSettingsStore`, `useLocaleStore`, `useLogStore`, `useSettingsStore` | the one page with substantial store ownership |

**PROVEN** from imports. The absence of a global data cache is deliberate (no React Query/SWR) and is why every page must subscribe to change events.

### 2.2 Cross-page relationships

- **ProjectDetail is the hub.** Its 23 tabs embed the standalone registers (RFI, CO, risk, submittal, transmittal, procurement, coordination, emails, contacts, deliverables, meetings, finance, photos, knowledge, notes, events, tasks, Gantt, handover, costs, folder, brief).
- **Dashboard aggregates** the same rows for counts/health and links into the registers; it owns no rows.
- **Calendar** overlays task deadlines and meeting-minute markers; it does not own tasks or minutes.
- **Team** is derived: internal contacts + `task.assignee` name matching; editing a task there is a normal `task:update`.
- **Notebook** links to a project through `project_knowledge_bases`; the same KB is visible from ProjectDetail's knowledge tab.
- **Atlas-side pages** (`Activity`, `Memory`, `Playbooks`) are not register views: they expose the loop's action log, durable assertions, and manual automations.
- **Settings** configures providers, autonomy, watchers, backup and consent surfaces used by every other page.

A row shown on two pages is two independent fetches of the same SQLite row, not a shared cache. `DATA_CHANGED_EVENT` is the only cross-page invalidation signal.

---

## 3. Page-level completion notes

### Implemented and visibly wired

Dashboard, Projects, ProjectDetail, Tasks, Calendar, Notes, Notebook, Catch-Up, all registers, Contacts, Team, Capacity, Settings, Playbooks, Activity, Memory, Emails, Coordination.

### Partially connected / conditional

- **Dashboard** shows the autonomous panel and approvals, but the loop is **OFF by default** and requires explicit Settings permission.
- **Playbooks** is reachable and runnable manually; **automatic** execution is quarantined and the page says so.
- **JARVIS** has no dedicated route; it is a panel on the global Atlas surface plus a tool.
- **Activity** displays `agent_action_log`; the `atlas_activity` ledger (used by `list_atlas_activity`) is a different table and has no dedicated page.
- **Emails** displays `email_intel`; the Atlas `communications` ledger is not shown there.
- **Project intelligence** panel is deterministic and read-only; it is not the same as the artifact Workspace.

### Disconnected / legacy

- `MeetingIntelligence` creates tasks with direct `task:create` (bypasses executor dedupe/authority).
- `MeetingMinutesDialog` "Create Task" also uses direct `task:create`, and sends `assignedTo` where Rust reads `assignee` — the assignee is dropped.
- Eight unadvertised tool handlers have no non-executor caller (see doc #05 §5).
- `doc_notes` table and commands have no renderer consumer (documented in root docs).

---

## 4. ProjectDetail tab inventory (23 tabs)

`brief · tasks · gantt · rfi · transmittals · photos · folder · time · notes · events · knowledge · finance · deliverables · meetings · handover · costs · change-orders · risks · submittals · contacts · procurement · coordination · emails`

Source: `ProjectDetail.tsx` `TabsTrigger value=` list. Root docs still say "19 project tabs"; the source has **23**.

---

## 5. Page-level test coverage observation

**PROVEN:** page-named component tests are sparse. Many operational pages — including Dashboard, ProjectDetail, TransmittalRegister, RfiLog, ChangeOrderRegister, RiskRegister, SubmittalRegister, ProcurementRegister, EmailRegister, ContactsRegister, Playbooks, Activity, Capacity and Notes — have no test file named after the page. Their logic is largely covered indirectly by lib/register tests, and their DOM behaviour by native WebView2 harnesses (`smoke.mjs`, register acceptance, lifecycle UI, day-in-the-life).

This is a coverage-shape observation, not a claim that the pages are untested. The native harnesses are not part of `npm test` and require a built binary.