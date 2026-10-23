# Implementation Log - Gunnars Notebook

**Last Updated:** 2026-10-23

---

## 2026-10-23: v3.79.36 — Phase C M0 Playbook automatic-execution safety (INSTALLED — FIRST LAUNCH PASS)

**Status: M0 implemented, installed and first-launch accepted — FIRST LAUNCH PASS; not pushed.** The
quarantine stays `true`. One launch through the existing Start Menu shortcut kept schema 42, every
business register, Settings, autonomy permissions and monitoring state unchanged; the Automations
page listed `7 of 7` built-ins, all `Never run`, with no execution, no Playbook tool write and no
approval. Record: [`GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md).

Closed the confirmed Phase C / offline-audit P0s:

- `src/renderer/lib/playbooks/automaticExecutionGate.ts` (new) — ONE pure, fail-closed decision
  (trigger provenance, cancellation, quarantine, the shared `decideAutonomyStart` decision, runtime
  status). Missing trigger/provider denies.
- `PlaybookEngine` — the gate governs `startScheduler`, `runScheduledChecks`, `onEvent`,
  `onTimerEvent`, **`evaluateThresholds`** (the bypass), `executePlaybook`, `executeStep`,
  `executeToolCall` and `resumeExecution`. `executePlaybook` refuses before `startExecution`; the
  `context.trigger || 'manual'` default is gone. Threshold work is cancellation-aware; an in-flight
  set plus the 24 h cooldown prevents duplicates. A durable-approval step pauses the run and a
  verified completion continues AFTER it. Scaffold steps are refused before any write.
- `PlaybookContext.cancellation` carries the loop's cycle token; `AutonomousAgent` passes it and
  registers/clears the runtime-status provider. A cancellation inside a tool call settles as
  `cancelled`, not `failed`.
- `humanApproval.ts` — `'playbook'` added to `originRequiresHumanApproval()`; new
  `requiresBoundHumanApproval()` is shared by `ApprovalCard` and `executeApprovedAction`, so
  Playbook register cards are non-editable, argument-bound and one-shot.
  `requiresHumanApprovalForOrigin()` applies the imported loop list to Playbook creates.
- `playbooks/approvalBridge.ts` + `toolExecutor.goalId: playbook:<execId>` — verified continuation,
  per-step approval identity, cancel/reject withdrawal and restart discard.
- CatchUp now calls `approveStep`/`rejectStep`; it can no longer restart at step 0.
- Fixed a latent stale-store read in `PlaybookEngine` (`this.store.activeExecutions` was the
  constructor snapshot, not the live store).

The final independent adversarial review of the whole change set found and fixed four further
defects: a stale `playbook:` card could still execute its write (now refused at
`executeApprovedAction` unless `isPlaybookApprovalLive` proves the run is paused on that exact
step); a run stopped at the 50-step cap was reported as `completed` (now `failed`); automatic
`brief_update` was an unapproved indirect projection mutation (now refused automatically and
lifecycle-checked/awaited manually); and `rejectStep` could leave an approval on a terminal run
(now always removed). The candidate was rebuilt after these corrections.

Guards: `playbookQuarantine.test.ts` (31), `playbookApproval.test.ts` (7), `playbookResume.test.ts`
(16), updated `autonomySafety.test.ts` (17); `successClaimInvariant.test.ts` now supplies the
explicit `trigger: 'manual'`. tsc 0; full suite 7,294 passed / 22 skipped / 0 failed (421 files);
ESLint 0 errors. Native on the rebuilt binary: smoke, `atlas-autonomy-safety` 26/26,
`atlas-jarvis-phase-b` all checks, `atlas-playbook-approval` 17/17. The threshold route has no
native UI and is unit/source-proven only.
Release report: `ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`.

---

## 2026-05-27: v3.3.0 — Tilkynning + Print Fixes + Project Dates

### Project Start/End Dates (full end-to-end)

The `projects` table already had `start_date`/`end_date` columns and the Rust `project_create`/`project_update` commands already supported them — but neither dialog ever sent the values, so they were always null.

- **`src/renderer/components/project/CreateProjectDialog.tsx`** — `DatePicker` added for Start Date and End Date in a 2-column grid row (between Budget and Description). State reset to `undefined` on success. Both values sent as millisecond timestamps (or `null`) in `project:create` payload.
- **`src/renderer/components/project/EditProjectDialog.tsx`** — Same DatePicker row added. State initialized from `project.startDate`/`project.endDate` via `new Date(project.startDate as any)` (handles both Date objects and timestamp numbers). Both values sent in `project:update` payload.
- **`src-tauri/src/commands.rs`** — `project_update` `start_date`/`end_date` logic changed from `.or(current.start_date)` to an explicit `if data.get("startDate").is_some()` check. This allows sending explicit `null` to *clear* a date (previously the update silently fell back to the current value, making it impossible to remove a date).
- **`src/renderer/components/project/HandoverView.tsx`** — No changes needed; already reading `project.startDate`/`project.endDate` and showing 'TBD' when null.

### Tilkynning Print Fixes

- **`ChangeNotificationPrint.ts`** — Two improvements:
  1. `@page { margin: 0mm }` + `body { margin: 16mm }` — zeroes the browser-native print header/footer strip, removing the WebView2 app title ("Gunnars Notebook") from page margins. Body margin provides visual spacing per page.
  2. `.no-break` CSS class (`break-inside: avoid`) applied selectively: document header, Verkefnisupplýsingar table, Yfirlit table, Undirskrift Verkís, SVAR VERKKAUPA box, cost table `<tfoot>`. Long-text sections (Lýsing breytingar, Áhrif, Tilvísanir) deliberately omit this constraint and flow freely across pages. Individual cost `<tr>` rows also get `break-inside: avoid` inline to prevent mid-row splits.

## 2026-05-27: v3.3.0 — Tilkynning um breytingu í verkefni + Bug Fixes

### Tilkynning um breytingu í verkefni (Change Notification — Verkís format, ÍST 35:2018)

Full end-to-end implementation of the Verkís project change notification form, integrated into the Change Order Register.

- **`src/renderer/components/changeorder/changeNotificationTypes.ts`** (NEW) — Types (`CostLine`, `ChangeNotificationData`), `TILKYNNING_SUBTYPE = 'tilkynning'`, helpers: `computeTotals()`, `formatIsk()`, `isTilkynning()`, `parseTilkynning()`, `newEmptyData()`.
- **`src/renderer/components/changeorder/ChangeNotificationPrint.ts`** (NEW) — `buildChangeNotificationHtml(data)` generates full A4 HTML matching Verkís branding (navy #1e3a5f): document header with logo + metadata grid, 8 document sections, cost table with VSK calculation, signature block, client response section with checkboxes.
- **`src/renderer/assets/verkis-logo.png`** (NEW) — Verkís logo extracted from DOCX ZIP, embedded via Vite import.
- **`src/renderer/components/changeorder/ChangeNotificationDialog.tsx`** (NEW) — Two-step dialog: (1) Paste text + project selector + "Greina" AI analysis; (2) Full editable form with all ChangeNotificationData fields. AI extracts all fields via `callAiForTilkynning()` (cloud: `tools:[]` plain JSON, local: Tauri IPC). Language-aware via `detectLanguage()`. Interactive cost line table (add/remove rows, auto-computed totals + VSK). Save: `co:create` with `notes=JSON.stringify(data)`, top-level fields mapped. Print: `buildChangeNotificationHtml()` + `printHtmlReport()`.
- **`src/renderer/pages/ChangeOrderRegister.tsx`** — "Tilkynning" button (Sparkles icon) added next to "New Change Order". `subtypeFilter` state + "All Records / Manual COs / Tilkynningar" dropdown in filter bar. "Tilkynning" blue badge on rows where `isTilkynning(notes)`. Per-row print icon for tilkynning records. `ChangeNotificationDialog` integrated.
- **Storage:** `notes` JSON field in existing `change_orders` table — zero schema changes. `subtype: 'tilkynning'` marker distinguishes from manual COs.

### v3.2.1 Bug Fixes (included in v3.3.0)

- **`RiskRegister.tsx`**: `<SelectItem value="">` crashes Radix UI. Fixed: `useState(projectId || 'all')`, filter uses `=== 'all' ? undefined : selectedProject`, SelectItem `value="all"`, name fallback uses `|| ''`, projectId prop coerced via `(selectedProject === 'all' ? '' : selectedProject) || projectId || ''`.
- **`Settings.tsx`**: Removed expired Gemini preview models (`gemini-2.5-flash-preview-05-20`, `gemini-2.5-flash-lite-preview-06-17`). Added `gemini-2.5-flash-lite` as default. Migration in save handler maps old names to new.
- **`cloudProviderFactory.ts`**: Migration map updated — both expired model IDs replaced with `gemini-2.5-flash-lite`.
- **`EmailImportDialog.tsx`**: Language detection via `detectLanguage()` applied to pasted text; language injected into both user prompt (LANGUAGE RULE block) and system prompt. Ensures AI analysis output matches source document language.

### v3.3.0 Build

- **TypeScript:** 0 errors
- **Version:** 3.3.0

---

## 2026-05-20: v3.2.0 — Architecture Audit + Full System Hardening

### AI Layer

- **`agentController.ts`**: `tools: []` explicitly passed to all cloud `streamChat()` call sites — prevents PM tool schemas being auto-injected into non-agent paths (email analysis, CatchUp, etc.). `isHeavyTier` now gated on `useCloud` — local path no longer builds XML messages for Ollama models. File-level docstring updated with correct local model name.
- **`openRouterService.ts`**: `options?.tools !== undefined ? options.tools : createOpenRouterTools()` — `tools: []` correctly opts out (was using `||` which treated `[]` as falsy).
- **`geminiService.ts`**: Same fix in both `chat()` and `streamChat()` — consistent `!== undefined` guard; both methods now share identical tool resolution logic.
- **`cloudProviderFactory.ts`** (OpenAI-compatible adapter): `streamChat()` now injects `body.tools` + `body.tool_choice` from options — was missing (only `chat()` had it).
- **`planningLayer.ts`**: Imports and uses `AUTONOMOUS_TOOL_WHITELIST_ARRAY` from `types.ts` — planning prompt auto-derives tool list from the whitelist instead of a manually-maintained duplicate string.
- **`autonomousAgent/types.ts`**: Exports `AUTONOMOUS_TOOL_WHITELIST_ARRAY = Array.from(AUTONOMOUS_TOOL_WHITELIST).sort()`.

### Email System

- **`email/types.ts`**: `EMAIL_INTEL_TYPE = 'email_intel' as const` exported. `noteToEmailIntel()` defensively parses metadata (handles string/object/null). `parseSafe()` handles both parsed arrays and JSON strings.
- **`EmailImportDialog.tsx`**: Uses `EMAIL_INTEL_TYPE`; mode-aware timeout (30s cloud / 90s local); `tools: []` prevents function-calling interference.
- **`EmailCard.tsx`**: Uses `EMAIL_INTEL_TYPE`; guards null `projectId` before executing task/RFI/risk actions. "Add to Calendar" now opens `CreateEventDialog` with AI-prefilled data instead of silently creating at 9am.
- **`EmailRegister.tsx`**: DATA_CHANGED_EVENT listener; bulk select + delete (checkbox per card, select-all, delete button with confirmation).
- **`RiskRegister.tsx`**: DATA_CHANGED_EVENT listener; bulk select + delete.

### Agent Loop & Widgets

- **`PmBriefingWidget.tsx`**: DATA_CHANGED_EVENT debounced at 500ms.
- **`AutonomousAgent.ts`**: Session override capped at 2000 chars. Memory extraction failures logged (no longer silently swallowed).
- **`EnhancedChatPanel.tsx`**: TTF floor uses `MODELS.NOTEBOOK.ttfFloorMs` (300000ms) not hardcoded 120000.

### Rust Backend

- **`database.rs`**: Schema v7 and v13 multi-column `ALTER TABLE` batches split into per-statement `add_col` closures with "duplicate column" ignore — migrations are now fully idempotent and safe on clean DBs and re-runs alike.
- **`ingest_worker.rs`**: OCR wrapped in `tokio::time::timeout(300s)` — hangs no longer freeze the pipeline. `searchable` status moved to after question generation. Chunk embedding failures skip with `continue` instead of aborting the job.

### Structure & Navigation

- **`SubmittalRegister.tsx`**: Deleted (orphaned page — Transmittal Register serves this function).
- **`Header.tsx`**: Synced with Layout.tsx — added Risk Register (`Shield`) and Emails (`Mail`) nav items; Transmittals icon corrected to `Package`.
- **`Calendar.tsx`**: Loading spinner shown while events load. `expandRecurringEvents()` expands recurring rules client-side (60-instance cap, 3-year window). `filteredEvents` now filters expanded set.
- **`EventList.tsx`**: `getRecurrenceLabel()` helper; recurrence badge with `RefreshCw` icon on recurring events. Edit/Delete buttons hidden on virtual instances (`isVirtualRecurrence`).
- **`shared/types/index.ts`**: `CalendarEvent.isVirtualRecurrence?: boolean` added.

### Build

- **Version:** 3.2.0
- **TypeScript:** 0 errors
- **Installer:** `Gunnars Notebook_3.2.0_x64-setup.exe` (7.7 MB)

---

## 2026-05-20: v3.1.0 — Email Intelligence Register + Recurring Events + Settings Consolidation

### v3.1.0 Features Added

#### Email Intelligence Register (full end-to-end)

- **`src/renderer/components/email/types.ts`** — shared types (`EmailIntel`, `EmailSuggestedAction`, `EmailLinkedItem`, `EmailStatus`, `EmailUrgency`), `noteToEmailIntel()` converter, `updateEmailIntelMeta()` helper for persisting status/action changes via `note:update`.
- **Storage:** notes with `metadata.type = 'email_intel'` — zero schema changes; raw email text in `note.content`, all structured fields in `note.metadata`.
- **`EmailImportDialog.tsx`** — modal dialog (Option A pattern). Textarea for raw email paste, optional project selector. "Analyze Email" calls `ollamaService.executeChatRequest()` with a structured two-pass prompt (extract facts + reason about actions). Renders a preview card showing sender, company, date, urgency badge, summary, and suggested action previews before saving. "Re-analyze" and "Save Email Record" buttons.
- **`EmailCard.tsx`** — persistent card for each imported email. Shows urgency badge (routine/action_required/urgent), status chip (new/noted/action_pending/resolved), sender block (name/email/company), subject, summary. Conditional action buttons — only pending suggestions rendered. Each button carries AI pre-filled data: "Create Task" → `task:create` with inferred title/priority/dueDate; "Raise RFI" → auto-numbers `RFI-NNN` then `rfi:create`; "Flag Risk" → `risk:create`; "Add to Calendar" → `event_create`. After execution: action marked executed, linked-item chip appears, status auto-advances; all actions done → auto-resolves. "View email" toggle expands raw pasted text. Mark noted / Resolve / Reopen footer controls.
- **`EmailRegister.tsx`** — standalone register page and project-locked component. Stats bar (total/urgent/action required/needs attention), search bar, project + urgency + status filter dropdowns with dismissible chips, sorted card list. `lockedProjectId` prop hides header/stats/project filter and moves Import button inline (used in ProjectDetail).
- **`/emails` route** — lazy-loaded, added to App.tsx.
- **"Emails" nav item** — added to sidebar in Layout.tsx (between Memory and Catch-Up), `Mail` icon.
- **ProjectDetail "Emails" tab** — renders `<EmailRegister lockedProjectId={project.id} />` after the Risks tab.

#### Recurring Events

- **`expands_to()` (commands.rs)** — activated `until` timestamp support (was commented out). Recurring events now stop expanding when `current_start > until`. Safety cap raised from 365 to 730 iterations (covers 2 years of daily events).
- **`event_create` (commands.rs)** — now reads `recurrence` from the input payload (was hardcoded `None`).
- **`event_update` (commands.rs)** — now reads and persists `recurrence` from the update payload; SQL UPDATE extended to include `recurrence` column.
- **`CreateEventDialog.tsx`** — new "Repeat" section: toggle switch, frequency selector (Daily/Weekly/Monthly/Yearly), "Ends" pill buttons (Never / On date), date picker for end date.
- **`EditEventDialog.tsx`** — same Repeat UI, initialized from `event.recurrence` on open.

#### Settings: Performance Monitor Consolidated

- **Performance Monitor** moved from standalone `/performance` route into **Settings → Performance tab** (6th tab, `BarChart3` icon).
- Removed `/performance` route from App.tsx, removed lazy import, removed "Performance" nav item and `BarChart3` import from Layout.tsx.
- `PerformanceMonitor` component imported directly in Settings.tsx (eagerly loaded with Settings).

### v3.1.0 Files Modified / Created

| File | Change |
|------|--------|
| `src/renderer/components/email/types.ts` | NEW — shared types + helpers |
| `src/renderer/components/email/EmailImportDialog.tsx` | NEW — paste + analyze + save dialog |
| `src/renderer/components/email/EmailCard.tsx` | NEW — persistent email card with action buttons |
| `src/renderer/pages/EmailRegister.tsx` | NEW — register page + project-locked component |
| `src-tauri/src/commands.rs` | Recurring events: `until` support, `event_create` recurrence, `event_update` recurrence |
| `src/renderer/components/calendar/CreateEventDialog.tsx` | Repeat UI added |
| `src/renderer/components/calendar/EditEventDialog.tsx` | Repeat UI added, initialized from event.recurrence |
| `src/renderer/pages/Settings.tsx` | Performance tab added (BarChart3, PerformanceMonitor import) |
| `src/renderer/pages/ProjectDetail.tsx` | Emails tab added |
| `src/renderer/App.tsx` | /emails route added; /performance route removed |
| `src/renderer/components/layout/Layout.tsx` | Emails nav item added; Performance nav item removed |
| `src-tauri/tauri.conf.json` | Version bumped to 3.1.0 |
| `src-tauri/Cargo.toml` | Version bumped to 3.1.0 |

### v3.1.0 Build Verification

```powershell
npx tsc --noEmit  # 0 errors
powershell -ExecutionPolicy Bypass -File ./build.ps1
# Output: src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.1.0_x64-setup.exe
```

---

## 2026-05-16: v2.8.0 — Custom Workflow Rules

### v2.8.0 Features Added

- **workflow_rules SQLite table** (schema v12): id, name, description, enabled, project_id, condition_type, condition_threshold, action_type, action_args, last_triggered, trigger_count, created_at
- **Rust IPC commands**: `rule_create`, `rule_list`, `rule_update`, `rule_delete`, `rule_toggle`, `rule_record_trigger` — registered in main.rs
- **ruleEngine.ts**: evaluates all enabled rules against each observation cycle; 24h cooldown per rule+project; supports create_task, create_note, create_risk, send_telegram actions; template interpolation for {{projectName}} and {{variancePercent}}
- **5 built-in rule templates**: Chase overdue RFIs (14d), Escalate late submittals (7d), Flag budget overruns (15%), Critical risk alert (score ≥15), Stalled project check (21d)
- **Rule Builder UI** in Playbooks.tsx: "New Rule" form with condition/threshold/action dropdowns; rule list with enable/disable and delete; "Suggested Rules" template section with one-click Add
- **AutonomousAgent.ts**: `evaluateRules(allObs)` called after every observation cycle (lazy-loaded, non-blocking)
- **tauriAdapter.ts**: rule: namespace (6 commands) mapped to Rust snake_case commands

### v2.8.0 Files Modified

| File | Changes |
|------|---------|
| `src-tauri/src/database.rs` | Schema v12: CREATE TABLE workflow_rules |
| `src-tauri/src/commands.rs` | Added rule_create/list/update/delete/toggle/record_trigger commands + WorkflowRuleInput struct |
| `src-tauri/src/main.rs` | Registered 6 new rule commands in generate_handler! |
| `src/renderer/lib/tauriAdapter.ts` | rule: namespace mapped to Rust commands |
| `src/renderer/lib/autonomousAgent/ruleEngine.ts` | NEW — full rule evaluation engine |
| `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` | evaluateRules() wired after observation cycle |
| `src/renderer/pages/Playbooks.tsx` | Rule Builder UI, rule list, template section added |

### v2.8.0 Build Verification

```powershell
npx tsc --noEmit  # 0 errors
powershell -ExecutionPolicy Bypass -File ./build.ps1
# Output: src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_2.8.0_x64-setup.exe
```

---

## 2026-05-16: v2.7.1 — Atlas Activity Stream & Transparency

### v2.7.1 Features Added

- **AtlasActivityStream** (`src/renderer/components/Atlas/AtlasActivityStream.tsx`): real-time activity feed; filter by All/Today/Done/Approval/Failed; expandable reasoning; snooze buttons; polls every 5s + eventBus subscription
- **AtlasBriefingCard** (`src/renderer/components/dashboard/AtlasBriefingCard.tsx`): Dashboard card showing yesterday's actions + top 3, today's actions so far, link to /activity
- **AtlasActivity page** (`src/renderer/pages/AtlasActivity.tsx`): full-page view with stats bar (total/success/fail/approval), success rate, CSV export, embeds AtlasActivityStream
- **/activity route**: added to App.tsx + "Activity" nav item (Activity icon) in Layout.tsx
- **Per-project autopilot toggle**: project.metadata.autopilot boolean; AutonomousAgent checks flag before applying approval gates
- **Dashboard**: AtlasBriefingCard added above AtlasTodayCard

### v2.7.1 Files Modified

| File | Changes |
|------|---------|
| `src/renderer/components/Atlas/AtlasActivityStream.tsx` | NEW |
| `src/renderer/components/dashboard/AtlasBriefingCard.tsx` | NEW |
| `src/renderer/pages/AtlasActivity.tsx` | NEW |
| `src/renderer/App.tsx` | /activity route added |
| `src/renderer/components/layout/Layout.tsx` | Activity nav item added |
| `src/renderer/pages/Dashboard.tsx` | AtlasBriefingCard added |

---

## 2026-05-16: v2.7.0 — Atlas Intelligence Enhancement

### v2.7.0 Features Added

- **Multi-action planning**: urgency 9–12 → 2 actions/cycle; urgency >12 → 3 actions/cycle; plan.steps looped in AutonomousAgent.ts; each step reported separately
- **Reasoning field**: `reasoning TEXT DEFAULT ''` column in agent_action_log (schema v11 ALTER TABLE migration); persisted from AgentPlan.reasoning; shown collapsible in AgentActionLog.tsx
- **Portfolio pattern detection**: `detectPortfolioPatterns()` in observationLayer.ts; detects ≥2 projects with overdue RFIs, budget overruns, stalled tasks, critical risks, overdue submittals; injected into planning prompt
- **Strengthened planning prompts**: construction PM priority hierarchy (safety>permits>procurement>RFI chains>schedule>budget); pattern recognition rules; multi-action JSON array format in SYSTEM_PROMPT_CLOUD
- **Playbook threshold evaluation**: `evaluateThresholds(observations)` on PlaybookEngine called each cycle from AutonomousAgent.ts

### v2.7.0 Files Modified

| File | Changes |
|------|---------|
| `src/renderer/lib/autonomousAgent/planningLayer.ts` | Full prompt rewrite; multi-action support; parsePlanResponse handles JSON array |
| `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` | Multi-action loop; portfolio patterns; evaluateThresholds call |
| `src/renderer/lib/autonomousAgent/observationLayer.ts` | detectPortfolioPatterns() added |
| `src/renderer/lib/autonomousAgent/types.ts` | reasoning?: string added to AgentActionLogEntry |
| `src/renderer/lib/autonomousAgent/reportingLayer.ts` | reasoning field persisted |
| `src-tauri/src/database.rs` | Schema v11: ALTER TABLE agent_action_log ADD COLUMN reasoning |
| `src-tauri/src/commands.rs` | agent_log_add/list include reasoning |
| `src/renderer/components/dashboard/AgentActionLog.tsx` | Expandable reasoning toggle |

---

## 2026-05-16: v2.6.1 — Playbooks UI & Engine Wiring

### v2.6.1 Features Added

- **Playbooks page** (`src/renderer/pages/Playbooks.tsx`): playbook cards with enable/disable toggles; "Run Now" buttons; execution history; built-in automations reference; pending approvals section
- **PlaybookEngine threshold evaluation**: `evaluateThresholds(observations)` method; 24h cooldown per playbook+project; resolves dotted field paths on AgentObservation; compareThreshold with gt/lt/gte/lte/eq operators
- **Event trigger extension**: subscribeToEvents() now also listens for rfi:created and task:updated
- **/playbooks route**: added to App.tsx + "Automations" nav item (Workflow icon) in Layout.tsx
- **7 built-in playbooks registered**: weeklyDigest, newDocumentScaffold, projectHealthCheck, rfiWorkflow, overdueChase, meetingMinutes, submittalChase

### v2.6.1 Files Modified

| File | Changes |
|------|---------|
| `src/renderer/pages/Playbooks.tsx` | NEW |
| `src/renderer/lib/playbooks/PlaybookEngine.ts` | evaluateThresholds(), resolveObservationField(), compareThreshold(), extended event subscriptions |
| `src/renderer/lib/toolExecutor.ts` | eventBus.emit for rfi:created, project:created |
| `src/renderer/App.tsx` | /playbooks route, /activity route |
| `src/renderer/components/layout/Layout.tsx` | Automations + Activity nav items |

---

## 2026-05-16: v2.6.0 — Foundation Fix

### v2.6.0 Features Added

- **Context window expanded**: LOCAL_POLICY maxHistoryTurns 2→6, response trim 400→1200 chars; HYBRID_POLICY 3→6 turns; CLOUD_POLICY trim 800→2000 chars
- **PlaybookEngine wired at startup**: App.tsx dynamically imports and calls initializePlaybookEngine() after initializeAutonomousAgent()
- **Sliding window fix**: compressOldHistory() keeps last 6 messages (3 turns) in local mode
- **Local model prompting**: local_extensions.md rewritten with 3 concrete action block examples, explicit "ALWAYS use an action block" instruction, token-efficient format

### v2.6.0 Files Modified

| File | Changes |
|------|---------|
| `src/renderer/lib/models.ts` | Policy constants expanded |
| `src/renderer/lib/agentController.ts` | History trim limits and compression keep-count |
| `src/renderer/App.tsx` | PlaybookEngine dynamic import init |
| `src/renderer/directives/local_extensions.md` | Rewritten with concrete examples |

---

## 2026-05-15: v2.5.0 — CatchUp Image Paste + Smart Vision Routing

### Feature: Images in CatchUp (paste, drag/drop)

Users can now paste images directly from the clipboard (e.g. screenshots from emails) or drag image files onto the CatchUp input area. Images are shown as 72×72 thumbnails with a remove button.

**Smart routing by AI mode:**
- **Cloud mode** (OpenRouter / Gemini): images sent as native multimodal content — OpenRouter uses OpenAI `image_url` content parts; Gemini uses `inlineData` parts. The cloud model sees the images directly.
- **Local mode** (Ollama): each image runs through a qwen3-vl:4b vision pre-pass first. The vision model describes the image content (text, tables, diagrams, action items), and the description is appended to the main content before qwen3:4b does the CatchUp extraction.

### Files Modified

| File | Changes |
|------|---------|
| `src/renderer/lib/catchup/types.ts` | Added `AttachedImage` interface; extended `CatchUpInput.attachedImages` |
| `src/renderer/lib/cloudProviderFactory.ts` | Added `images?: string[]` to `CloudChatOptions` |
| `src/renderer/lib/openRouterService.ts` | `chat()` builds multimodal `image_url` content array when `options.images` present |
| `src/renderer/lib/geminiService.ts` | `chat()` adds `inlineData` parts when `options.images` present |
| `src/renderer/lib/catchup/LocalCatchUpHandler.ts` | Vision pre-pass per image via `ollamaService.analyzeImage()`; descriptions appended to content |
| `src/renderer/lib/catchup/CloudCatchUpHandler.ts` | Passes `attachedImages` as `images` data URLs to cloud service |
| `src/renderer/pages/CatchUp.tsx` | `onPaste` captures clipboard images; `handleDrop` captures image files; thumbnail strip; image count badge |

### v2.5.0 Build Verification

```powershell
npx tsc --noEmit  # 0 errors
powershell -ExecutionPolicy Bypass -File ./build.ps1
# src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_2.5.0_x64-setup.exe
```

---

## 2026-05-14: v2.4.0 — Export Sprint + Architecture Audit

### v2.4.0 Features Added

1. **Risk Register — CSV + Print**
   - `exportRisksToCSV()`: exports all columns including risk score and level.
   - `printRiskRegister()`: A4 landscape print report with 4 stat cards and color-coded table.
   - Buttons visible only when risks exist.

2. **Submittal Register — CSV + Print**
   - `exportSubmittalsToCSV()`: exports all columns.
   - `printSubmittalRegister()`: A4 landscape print report with 4 stat cards, overdue row highlighting.

3. **Meeting Intelligence — Export Minutes**
   - `exportMeetingMinutes()`: A4 portrait print with current situation, resolved/ongoing sections, action items table, questions for next meeting.
   - Button visible only when analysis has been run.

4. **Handover PDF — Risk & Submittal Sections**
   - `handoverService.ts` now fetches `risk:list` + `submittal:list` alongside existing data.
   - Two new full-page sections inserted after Transmittals: Risk Register table + Submittal Register table.
   - Second stats grid updated: Open Risks (red/amber) + Submittals (red/amber) replace the old transmittal/events slots.
   - Recommendations section extended: Critical Risks card + Overdue Submittals card.

5. **Finance Tracker — CSV Export**
   - `exportToCSV()` inside `FinanceTracker.tsx` exports: Name, Code, Division, Phase, BAC, AC, Progress%, EV, CPI, EAC, Variance, Risk Status.
   - `Download` icon button, outline variant, only shown when rows exist.

### v2.4.0 Architecture Audit Fixes

1. **PmBriefingWidget — Critical Risks + Overdue Submittals**
   - Dashboard status bar now fetches `risk:list` + `submittal:list` across all projects.
   - Red "critical risks" chip (score ≥15) navigates to `/risks`.
   - Amber "overdue submittals" chip navigates to `/submittals`.
   - `total` and `noProblems` calculations updated.

2. **send_telegram_message — approval gate analysis**
   - Correctly kept outside `APPROVAL_REQUIRED_TOOLS`. Telegram is the notification channel itself — requiring in-app approval before sending a push would break the "user is away from the computer" use case. Rate-limited by daily action cap (50/day) and model instructions ("critical escalations only").

3. **Stale model name corrected**
   - `initAgents.ts` header comment updated from `qwen3.5:9b` → `qwen3:4b-instruct-2507-q4_K_M`.

### v2.4.0 Files Modified

| File | Changes |
|------|---------|
| `src/renderer/pages/RiskRegister.tsx` | CSV export + print report |
| `src/renderer/pages/SubmittalRegister.tsx` | CSV export + print report |
| `src/renderer/components/project/MeetingIntelligence.tsx` | Export Minutes print button |
| `src/renderer/lib/handoverService.ts` | Risk + Submittal sections, stats grid, recommendations |
| `src/renderer/components/project/FinanceTracker.tsx` | CSV export button |
| `src/renderer/components/dashboard/PmBriefingWidget.tsx` | Critical risks + overdue submittals chips |
| `src/renderer/lib/autonomousAgent/types.ts` | send_telegram_message correctly NOT in approval gate |
| `src/renderer/lib/agents/initAgents.ts` | Corrected model name in comment |

### v2.4.0 Build Verification

```powershell
npx tsc --noEmit  # 0 errors
powershell -ExecutionPolicy Bypass -File ./build.ps1
# src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_2.4.0_x64-setup.exe
```

---

## 2026-05-14: v2.3.0 — Intelligence Sprint

### v2.3.0 Features Added

1. **Project Health Score**
   - `calculateHealthScore()` added to `observationLayer.ts` — scores each project 0–100.
   - Factors: overdue tasks, stalled items, overdue RFIs, critical risks, overdue submittals, finance overrun, missing brief.
   - Zustand `useProjectHealthStore` persists scores across cycles.
   - `ProjectHealthCard` on Dashboard shows portfolio average + per-project bars with color-coded rings:
     - Green ≥ 80, Yellow ≥ 60, Orange ≥ 40, Red < 40.
   - Scores populate after the first completed Atlas cycle.

2. **Atlas Asks Questions (full end-to-end)**
   - AI outputs `{"action":"ask","question":"...","tool":"...","args":{...}}` when >70% confident but wants confirmation before a significant action.
   - `agent_questions` SQLite table (schema v10): id, project_id, project_name, question, context, proposed_tool, proposed_args, asked_at, answer, answered_at, executed.
   - 5 new Rust IPC commands: `agent_question_save`, `agent_question_list_pending`, `agent_question_answer`, `agent_question_list_answered`, `agent_question_mark_executed`.
   - Telegram integration: question pushed as "Atlas needs your confirmation" message; user replies YES or NO; `telegram_bot.rs` detects the reply and writes answer to SQLite.
   - In-app UI: "Atlas Asks" section in `AutonomousAgentPanel` with Yes/No buttons + pulsing badge in collapsed header.
   - On next cycle: YES → `executePlan()` runs the proposed tool; NO → skipped. Both paths mark question executed.
   - `agentQuestionService.ts`: new TS service — `saveQuestion`, `getPendingQuestions`, `answerQuestion`, `getAnsweredQuestions`, `markQuestionExecuted`.

### v2.3.0 Files Modified

| File | Changes |
|------|---------|
| `src/renderer/lib/autonomousAgent/observationLayer.ts` | Added `calculateHealthScore()` |
| `src/renderer/store/useProjectHealthStore.ts` | New Zustand store — persists health scores |
| `src/renderer/components/dashboard/ProjectHealthCard.tsx` | New Dashboard card — portfolio avg + per-project bars |
| `src/renderer/components/AutonomousAgentPanel.tsx` | "Atlas Asks" section + pulsing badge |
| `src/renderer/lib/agentQuestionService.ts` | New TS service for question CRUD |
| `src-tauri/src/database.rs` | Schema v10 — `agent_questions` table |
| `src-tauri/src/commands.rs` | 5 new IPC commands for agent_questions |
| `src-tauri/src/telegram_bot.rs` | YES/NO reply detection; writes answer to SQLite |

### v2.3.0 Build Verification

```powershell
# TypeScript check (must pass — 0 errors)
npx tsc --noEmit --pretty

# Production build
powershell -ExecutionPolicy Bypass -File ./build.ps1

# Installer output
# src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_2.3.0_x64-setup.exe
```

---

## 2026-05-13: v2.2.0 — Prestige Sprint

### v2.2.0 Features Added

1. **Risk Register**
   - `project_risks` SQLite table (schema v9). Full CRUD via `risk:create`, `risk:list`, `risk:update`, `risk:delete`.
   - Standalone `/risks` page (`RiskRegister.tsx`) + "Risks" tab in `ProjectDetail`.
   - Likelihood × impact matrix scoring 1–25.
   - `create_risk` tool added to Atlas whitelist with approval gate.

2. **Submittal Register**
   - `project_submittals` SQLite table (schema v9). Full CRUD via `submittal:create`, `submittal:list`, `submittal:update`, `submittal:delete`.
   - Standalone `/submittals` page (`SubmittalRegister.tsx`) + "Submittals" tab in `ProjectDetail`.
   - `create_submittal` tool added to Atlas whitelist with approval gate.

3. **Meeting Intelligence Task Extraction**
   - AI prompt extended to extract `actionItems[]` (title, assignee, dueDate, priority) from meeting notes.
   - "Action Items" card added to `MeetingIntelligence.tsx` with per-item "Create Task" button.

4. **AtlasTodayCard**
   - New Dashboard card (`components/dashboard/AtlasTodayCard.tsx`) displayed above `AutonomousAgentPanel`.
   - Shows today's Atlas action count (success/fail), project breakdown, and last 4 actions.
   - Listens to `agent:autonomous_action` events for live updates.

5. **Atlas Observation Extended**
   - `riskSummary` and `submittalSummary` added to `AgentObservation`.
   - `observeProject()` now fetches `risk:list` and `submittal:list`.
   - Critical risks (×3 urgency weight) and overdue submittals (×1) factored into urgency score and planning prompts.

6. **Bug Fix — Duplicate observeAllProjects() Call**
   - Removed dead `resolveProjectIds()` method which caused `observeAllProjects()` to run twice per cycle.
   - Single call now made directly in `runLoopCycle`.

### v2.2.0 Files Modified

| File | Changes |
|------|---------|
| `src-tauri/src/database.rs` | Schema v9 — `project_risks` + `project_submittals` tables |
| `src-tauri/src/commands.rs` | CRUD IPC for risks + submittals |
| `src/renderer/pages/RiskRegister.tsx` | New Risk Register CRUD page |
| `src/renderer/pages/SubmittalRegister.tsx` | New Submittal Register CRUD page |
| `src/renderer/pages/ProjectDetail.tsx` | "Risks" + "Submittals" tabs |
| `src/renderer/components/MeetingIntelligence.tsx` | Action Items extraction card |
| `src/renderer/components/dashboard/AtlasTodayCard.tsx` | New Dashboard card |
| `src/renderer/lib/autonomousAgent/observationLayer.ts` | riskSummary + submittalSummary; removed duplicate call |
| `src/renderer/lib/autonomousAgent/planningLayer.ts` | RISK REGISTER + SUBMITTALS sections in prompts; whitelist additions |
| `src/renderer/lib/toolExecutor.ts` | `create_risk` + `create_submittal` tool handlers |

### v2.2.0 Build Verification

```powershell
# TypeScript check (must pass — 0 errors)
npx tsc --noEmit --pretty

# Production build
powershell -ExecutionPolicy Bypass -File ./build.ps1

# Installer output
# src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_2.2.0_x64-setup.exe
```

---

## 2026-03-23: Cloud Model & Processing Jobs Fix

### Issues Addressed

1. **Gemini 2.0 Cloud Models Not Working**
   - Root Cause: Expired model `gemini-2.0-flash-exp` used as fallback + wrong model ID
   - Fix: Changed default to `gemini-2.5-flash-lite-preview-06-17`, updated preset to `gemini-2.0-flash-001`

2. **Stuck "Processing Documents" Jobs**
   - Root Cause: Jobs left in "running" state when app closed - worker only polls queued jobs
   - Fix: ingest_worker.rs now resets all running → failed on startup

3. **Model Shortening on Repeat Analysis**
   - Root Cause: LLM behavior - previous response in conversation history causes abbreviated follow-up
   - Fix: Added "New Analysis" button (later removed as redundant - use "Clear Chat")

4. **Linker Error After Clean Build**
   - Symptom: `ld returned 53` after running `cargo clean`
   - Solution: Use `build_production.ps1` script instead of direct `npm run build:tauri`

### 2026-03-23 Files Modified

| File | Changes |
|------|---------|
| `src-tauri/src/ingest_worker.rs` | Added job reset on startup, debug logging |
| `src-tauri/src/commands.rs` | Added `get_job_diagnostics` command, settings logging |
| `src-tauri/src/openrouter_client.rs` | Added cloud API debugging |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | Removed redundant "New Analysis" button |
| `src/renderer/lib/geminiService.ts` | Updated default model to `gemini-2.5-flash-lite-preview-06-17` |
| `src/renderer/pages/Settings.tsx` | Updated model presets and migrations |

### 2026-03-23 Build Verification

```bash
# TypeScript check (must pass)
npx tsc --noEmit --pretty

# Rust check (must pass)
cd src-tauri && $env:PATH = "C:\Users\goe\msys64\mingw64\bin;$env:PATH"; cargo check

# Production build (use script, not direct npm)
powershell.exe -ExecutionPolicy Bypass -File "build_production.ps1"
```

### Testing Checklist

- [ ] Test stuck jobs cleared on startup (check `[IngestWorker]` logs)
- [ ] Test cloud models work (Gemini Direct and OpenRouter)
- [ ] Test job diagnostics: `window.electron?.invoke('get_job_diagnostics')`
- [ ] Test settings persistence (check `[Settings]` logs)

---

## Previous Entries

### 2026-02-23: Initial Build Setup
- First Tauri GNU build configured
- WebView2Loader.dll included in resources
- NSIS installer configured

### 2026-02-xx: Debug Cleanup
- Added debug instrumentation for chunk_search issues
- Implemented graceful fallback logic
- Added UX progress stages
