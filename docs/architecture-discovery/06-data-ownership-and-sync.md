# 06 — Data Architecture and Synchronization

> Authoritative store: local **SQLite** `gunnars.db`, schema **42**, accessed through `rusqlite` in Rust.
> Renderer stores are caches/UI state; `app_state` is durable JSON; localStorage is a browser cache.
> PROVEN unless labelled.

---

## 1. Storage locations

| Store | Path / mechanism | Owner |
|---|---|---|
| Database | `{app_data_dir}/database/gunnars.db` (+ WAL/SHM) | Rust `database.rs` |
| WAL settings | `journal_mode=WAL`, `synchronous=NORMAL`, `busy_timeout=5000` | `database.rs:396-401` |
| Document library | `{app_data_dir}/library/{kbId}/` | Rust `knowledge.rs` |
| Source assets / photos / attachments | `{app_data_dir}/source_assets`, `photos/`, attachment dirs | Rust commands |
| Logs | app data dir / llama logs | Rust + renderer `useLogStore` |
| Durable JSON state | `app_state` table | `durableState.ts`, JARVIS, permissions, working memory, watermarks, sync cursor |
| Browser cache | localStorage (`gunnars-ai-settings`, conversation mirror, autopilot keys, UI prefs) | Zustand persist / pages |

Isolation: `GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` redirect the whole data root for harnesses; production keeps its historical path. `GUNNARS_DB_PATH` is honored at boot and reconnect. (PROVEN; docs and `acceptance.rs`.)

---

## 2. Schema timeline (condensed)

Schema 42 is current. Migrations advance only on success; `"already exists"`/`"duplicate column"` count as present; other failures retry and stop the run. Every migration is `IF NOT EXISTS` and is intended to be re-runnable.

| Version | Adds |
|---|---|
| 1–17 | core projects/tasks/notes/events, registers, knowledge base, contacts, notes/attachments |
| 18 | `transmittals` |
| 19 | `email_intel` + backfill from notes |
| 20 | `atlas_memory` (legacy Minni) + backfill |
| 21 | `meeting_minutes` + backfill from notes (`subtype`) |
| 22 | `procurement_packages`, `procurement_bidders` |
| 23 | `coordination_milestones`, `coordination_interfaces` |
| 24 | `coordination_readiness` |
| 25 | `scheduled_intents`, `entity_links` |
| 26 | `meeting_intelligence` (lazily-created table promoted into schema) |
| 27 | `site_photos` (records moved out of localStorage) |
| 28 | `app_state` |
| 29 | `project_contacts.is_internal` + project link backfill |
| 30 | `events.outlook_entry_id` |
| 31 | Routine fields on `scheduled_intents` |
| 32 | semantic event triggers |
| 33 | Mission fields on `scheduled_intents` |
| 34 | `atlas_activity` ledger |
| 35 | `atlas_action_proposals` |
| 36 | `communications` ledger + proposal source identity |
| 37 | DeepSeek Direct credentials / provider settings |
| 38 | project `lifecycle` + audit trio |
| 39 | `assistant_open_loops`, `assistant_alias` |
| 40 | `artifacts`, `artifact_revisions`, `artifact_publications` |
| 41 | `project_memory_assertions` |
| 42 | append-only `asset_vision_revisions` + backfill of legacy `asset_vision` |

**PROVEN:** `database.rs` migration markers and `PRAGMA user_version = 42`.

---

## 3. Authoritative source by entity

| Entity / concern | Authoritative source | Read/write path | Notes |
|---|---|---|---|
| Projects | `projects` | `project:*` (entities.rs) | `status` and `lifecycle` are separate axes |
| Tasks | `tasks` | `task:*` (entities.rs) | dependencies stored on the row; date helper distinguishes absent/null/value |
| Notes | `notes` | `note:*` | autosave via `noteDrafts.ts` |
| Events | `events` | `event:*` | `outlook_entry_id` for calendar dedupe |
| RFIs | `rfis` | `rfi:*` (registers.rs) | app-assigned per-project number |
| Change orders | `change_orders` | `co:*` | |
| Risks | `project_risks` | `risk:*` | |
| Submittals | `project_submittals` | `submittal:*` | |
| Transmittals | `transmittals` | `transmittal:*` | |
| Procurement | `procurement_packages`, `procurement_bidders` | `procurement*` | |
| Coordination | `coordination_milestones`, `coordination_interfaces`, `coordination_readiness` | `coordination*` | |
| Contacts | `project_contacts` | `contact:*` | `is_internal`; `projects` array |
| Deliverables | `project_deliverables` | deliverable commands | |
| Meeting minutes | `meeting_minutes` (`data` JSON) | `meetingMinutes:*` | items have stable ids; legacy `decisions`/`actionItems` read in place |
| Email register | `email_intel` | `emailIntel:*` | manual import / `log_email` / loop observation |
| Communications ledger | `communications` | `communication_*` | exactly-once `(provider, external_id)`; watchers + Atlas search |
| Knowledge base | `knowledge_bases`, `knowledge_base_documents`, `assets`, `asset_text`, `chunks`, `chunk_embeddings`, `chunk_questions` | `knowledgebase:*` | document text + embeddings |
| Photos | `site_photos` | photo commands | AI analysis JSON |
| Vision history | `asset_vision_revisions` | vision commands | append-only |
| Artifacts / Work Products | `artifacts`, `artifact_revisions`, `artifact_publications` | artifact commands | current document is a revision row |
| Proposals | `atlas_action_proposals` | `atlas_proposal_*` | `source_kind` = mission/communication |
| Activity ledger | `atlas_activity` | `atlas_activity_*` | event types, attention projection |
| Loop action log | `agent_action_log` | `agent_log_*` | executed actions, approvals, attestations |
| Approvals | `agent_approvals` | `agent_approval_*` | durable cards |
| Reminders/Routines/Missions | `scheduled_intents` | `scheduled_intent_*` | |
| Rules | `workflow_rules` | rule commands | |
| Assertions | `project_memory_assertions` | `assertion_*` | user-only origin |
| Legacy Minni | `atlas_memory` | read-only | not injected into chat/loop |
| JARVIS runs | `app_state` document | `appState:*` | untrusted on load; validated |
| Permissions | localStorage + `app_state` mirror | `autonomyPermissions.ts` | DB wins on read |
| Working memory | `app_state` `assistant_focus_v1:<conversation>` | `workingMemory.ts` | TTL 12 h |
| Briefing/review watermarks | `app_state` | `briefingWatermark.ts`, `reviewWatermark.ts` | advance on delivery |
| Settings | `settings` (provider, keys, models, theme, language, backup) | `settings:*` | encrypted keys in Rust |
| AI behaviour settings | localStorage `gunnars-ai-settings` | Zustand persist | permissions mirrored durably |
| Conversations | `ai_conversations` | `ai:saveConversation` / `ai:getConversation` / `ai:listConversations` / `ai:clearConversation` | **history_summary defect** |

---

## 4. Rust command modules

373 registered handler entries (375 `#[command]`/`#[tauri::command]` attributes across `src-tauri/src`). Command concentration (attribute count):

| Module | Commands | Owns |
|---|---|---|
| `knowledge.rs` | 82 | KB, documents, embeddings, scaffold, conversation persistence, project briefs |
| `registers.rs` | 68 | RFI/CO/risk/submittal/transmittal/contact/coordination/procurement |
| `entities.rs` | 35 | projects/tasks/notes/events |
| `finance.rs` | 30 | disciplines, monthly plans/actuals, EVM, cost estimates |
| `system.rs` | 28 | files, backup, export, diagnostics |
| `operator.rs` | 20 | operator/API helpers |
| `settings.rs` | 17 | settings and preferences |
| `ai.rs` | 17 | inference/backends |
| `artifacts.rs` | 13 | artifacts, revisions, publications |
| `proposals.rs` | 9 | action proposals |
| `reminders.rs` (root) | 9 | reminder IPC |
| `telegram.rs` | 8 | bot IPC |
| `communications.rs` | 7 | ledger, analysis persistence |
| `assistant_memory.rs` | 6 | open loops, aliases |
| `activity.rs` | 6 | Activity ledger |
| `assertions.rs` | 5 | durable user assertions |
| `renderer_bridge.rs` (root) | 4 | Rust ↔ renderer bridge |
| `jarvis_local.rs` | 3 | offline local worker transport |
| `attachment.rs` | 3 | attachment storage |
| `main.rs` (root) | 2 | app lifecycle commands |
| `test_provider.rs` (root) | 2 | provider test hooks |
| `acceptance.rs` (root) | 1 | acceptance diagnostics |

Other large modules: `api_server.rs` (4,208 lines), `database.rs` (3,859), `telegram_bot.rs` (2,818), `ingest_worker.rs` (2,970), `main.rs` (1,092).

---

## 5. Renderer state ownership

- **No React Query/SWR.** Pages fetch on mount and subscribe to `DATA_CHANGED_EVENT` for soft refresh.
- **Zustand** owns UI state and preferences; it is not the canonical record store, except for `useAiSettingsStore` (AI behaviour) and a few audit/display stores.
- **Stores:** `useProjectStore`, `useAiSettingsStore`, `useAiConversationStore` (mirror), `useAtlasContextStore` (session surface context), `useAtlasProactiveStore`, `useAiAuditStore`, `useLogStore`, `useProjectVisibilityStore`, `useJarvisStore`, `usePlaybookStore`, `useAutonomousAgentStore`, `useNotebookResultStore`, `useAgentNotifications`.
- **Component state** owns dialogs, filters, selected rows, drafts. Route `:id` is canonical for the open project; `useAtlasContextStore.surfaceProjectId` is a session-only hint for standalone register pages.

---

## 6. Synchronization mechanisms

| Mechanism | Scope | Behaviour |
|---|---|---|
| `DATA_CHANGED_EVENT` | window custom event | tool handlers and UI actions emit `{type, action, id, projectId}`; pages soft-reload |
| `eventBus` | renderer typed events | timers (`timer:minute`), navigation, presence, AI monitor, scaffold, brief, etc. |
| Tauri events | Rust ↔ renderer | `atlas:tool-request`, `atlas:turn-request`, `ai-stream-*`, `ai:cloud_consent_required`, tool result |
| Zustand subscriptions | in-process | settings used by the loop/UI; presence; approvals |
| Durable state (`durableState.ts`) | SQLite `app_state` + localStorage cache | DB wins on read; cache pushed down when DB is empty |
| Startup hydration | boot effects | `initCloudServicesFromDB`, durable permissions, goals, JARVIS runs, working memory |

**Not present:** a global invalidation graph, server push, or multi-window coordination. Single-user desktop assumption.

---

## 7. Representative workflows

### 7.1 Create task from the Tasks page

`CreateTaskDialog` → `task:create` → Rust `task_create` (`entities.rs:728`) → insert `tasks` → dialog calls `onTaskCreated` → `Tasks.loadAllTasks(false)`.

**PROVEN gap:** `CreateTaskDialog` does **not** emit `DATA_CHANGED_EVENT`. A different mounted surface that shows task counts will not refresh until remount or its own reload. With the current router only one page is mounted at a time, so the practical impact is limited; the global chat panel does not subscribe to task counts.

### 7.2 Create task from Atlas

`create_task` handler (toolExecutor 5107) → resolve project/authority → duplicate detection → `task:create` → `emitDataChanged({type:'task',action:'create'})` → every subscribed page soft-reloads. Result content reads back the created row.

### 7.3 Update task from the Gantt

Gantt drag sends `task:update` with `dueDate` as `YYYY-MM-DD` → Rust `update_date_field` distinguishes absent (`keep`), `null`/empty (`clear`), and number/ISO (`set`); an unparseable date is refused. UI toasts a failure instead of swallowing it.

### 7.4 Delete via Atlas

`runDelete` → `deleteTargetSpec` registry (e.g. `delete_task` 1887) → resolve exactly one row → bind immutable target → re-read at execution → lifecycle check → delete → affected-row count → read-back/absence verification → `emitDataChanged`.

### 7.5 Reload

Page mount fetch (initial spinner) or `DATA_CHANGED_EVENT` (soft refresh). `Projects.tsx` uses `loadedOnceRef` so a refresh never replaces the list with a spinner and unmounts open dialogs; `ProjectDetail` uses a `currentIdRef` stale guard so a slow reply for project A cannot overwrite project B.

### 7.6 Project identity across surfaces

`turnProjectScope.ts` resolves operation → named → route → surface, fails closed on an invalid higher-precedence value, and refuses a named project in a different project's conversation. The Atlas context store is non-durable and cleared on close/unmount.

---

## 8. Staleness, optimistic state and async completion

| Concern | Finding |
|---|---|
| Same record on multiple pages | Each page fetches independently; consistency relies on `DATA_CHANGED_EVENT` and remount. No shared cache. |
| Optimistic UI | `ProjectDetail` removes a deleted task optimistically then reloads; `Team` assignment is optimistic then reloads. Both reconcile. |
| Unmount/remount | B2 fixed Notebook Clear/remount races; `useAtlasContextStore.clearKind` clears a surface's published object on close/unmount. |
| Async completion | `ProjectDetail` has a stale-project guard; `Projects` has a first-paint gate. Notebook page has no obvious request-sequence guard; a late KB load after switching notebooks is a **speculative** risk (not reproduced). |
| Route vs selected project | B2 `turnProjectScope` is authoritative for a chat turn; route `:id` is authoritative for the page. They are deliberately reconciled, not assumed equal. |
| Cross-project isolation | `toolScope` classifies before execution; `b2ProjectIsolation` proves `whats_next`/`list_contacts` no longer leak; egress text backstop checks results. |

---

## 9. Demonstrated data defects (details in doc #10)

1. **D-01 — `history_summary` is never persisted/read by Rust.** `ai_conversations.history_summary` exists; `conversation_save`/`conversation_load` omit it; the B2 test mocks it. Conversation continuity loses its rolling summary and pre-window messages after restart. **D-01b:** the localStorage mirror written on a failed save is only read when `ai:getConversation` *throws*; a successful `null` (no row) bypasses it.
2. **D-02 — Two correspondence stores.** `email_intel` and `communications` overlap; the loop's `emailSummary` reads `email_intel`, while chat `list_communications` reads the ledger. A message can be visible to one surface and not the other.
3. **D-03 — Two activity logs.** `/activity` shows `agent_action_log`; `list_atlas_activity` reads `atlas_activity`.
4. **D-04 — Meeting-minute action assignee dropped.** `MeetingMinutesDialog` sends `assignedTo`; Rust `task_create` reads `assignee`.
5. **D-08 — `project_briefs` exists and is used** while `ATLAS_RUNTIME_CURRENT_STATE.md` says it does not.
6. **D-09 — Dead handlers/tables/commands** (14 unadvertised handlers with no caller; `doc_notes` commands with no renderer consumer).

### Speculative (not reproduced)

- Notebook KB-switch async race.
- `CreateTaskDialog` not emitting `DATA_CHANGED_EVENT` could matter if a second task-count surface becomes always-mounted.
- localStorage AI settings vs SQLite settings divergence after a failed DB save (Settings saves DB first, then store; a crash between the two leaves them different until the next load).
