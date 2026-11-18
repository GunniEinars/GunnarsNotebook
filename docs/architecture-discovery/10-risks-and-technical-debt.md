# 10 — Demonstrated Risks and Technical Debt Register

> **Demonstrated** = proved from source, schema, tests or git, but not necessarily reproduced at runtime in this read-only pass.
> **Speculative** = plausible from architecture but not proved; explicitly separated.
> No fix is implemented here.

---

## A. Demonstrated defects (source-proven)

### D-01 — Durable conversation summary is written and read by nobody

**Severity: High (AI continuity).** Not a canonical-record loss.

Evidence:

- Schema has `ai_conversations.history_summary` (migration `database.rs:854`).
- Renderer `saveContext` passes `historySummary` to `ai:saveConversation` (`agentController.ts:7332-7345`).
- Rust `conversation_save` (`commands/knowledge.rs:1746`) inserts only `id, project_id, title, messages, created_at, updated_at`.
- Rust `conversation_load` (1774) selects the same six columns; it never returns `historySummary`.
- `getContext` reads `saved?.historySummary`, which is therefore always undefined after a reload.
- `compressOldHistory` slices `context.history` before `saveContext` (`agentController.ts:7135-7138, 7291-7292`), so older messages are removed from the durable row too.
- `b2ProjectHistory.test.ts` builds a mock that **preserves** `historySummary`, so the suite cannot see the defect.

Impact: after a restart, a long conversation loses its rolling summary and all pre-window verbs. A follow-up can still use working memory/working set, but not the conversation's earlier prose.

Status: PROVEN by source. Runtime reproduction not performed (would require mutating a test copy and running the app).

Recommended decision owner: Atlas runtime / conversation persistence. Fix at the Rust command boundary or stop pretending the renderer owns a durable summary.

---

### D-01b — The localStorage conversation mirror is written but effectively unreadable in its intended case

**Severity: Medium (recovery path).**

Evidence:

- `saveContext` writes `localStorage[\`conversation_${storageId}\`]` only in the `catch` of a failed `ai:saveConversation` (`agentController.ts:7356-7365`).
- `getContext` reads that mirror only in the `catch` of a failed `ai:getConversation` (`agentController.ts:6933-6954`).
- Rust `conversation_load` returns `Ok(null)` for "no row" (`knowledge.rs:1795-1798`), which is **not** an exception.
- Therefore, when a save failed and no row exists, the next load succeeds with `null` and never consults the mirror.

Impact: the fallback exists for exactly the case in which it does not run. A failed save can still lose the turn after a restart. This compounds D-01.

Status: PROVEN by source. Not reproduced at runtime.

Recommended decision owner: same as D-01.

---

### D-02 — Two correspondence stores with different readers

**Severity: High (truth divergence).**

Evidence:

- `email_intel` (schema v19) is the Email Register (`EmailRegister.tsx`, `emailIntel:*`), `log_email` (toolExecutor 11824), `observationLayer.emailSummary` (393), watchers/calendarSense, and `progressiveSearch` sender observation.
- `communications` (schema v36) is the Live Communications ledger, `search_communications`/`list_communications`/`read_communication`, `fetch_inbox`, `review_communications`, proposals.
- `log_email` writes `email_intel`; `fetch_inbox` ingests `communications`.
- `communications/pipeline.ts` reads `email_intel` for association, but the Email page does not show ledger rows.

Impact: "the mailbox" is two different answers depending on the surface. The autonomous loop can miss mail the chat analysed (and vice versa). A future B3 decision that reads "correspondence" must choose one.

Status: PROVEN. Not a crash; a truth/UX divergence.

---

### D-03 — Two activity logs with different readers

**Severity: Medium.**

Evidence:

- `agent_action_log` is written by `reportingLayer` (`agent_log_add`) and displayed by `/activity` (`getActionLog`).
- `atlas_activity` is written by `recordAtlasActivity` and read by `list_atlas_activity` (toolExecutor 11077) and the Inbox/attention projection.

Impact: "what did Atlas do today?" via chat and via the Activity page can differ. Both are durable, but they record different things (executed actions vs semantic events).

Status: PROVEN. Intentional in part; the duplication is not documented as a user-facing distinction.

---

### D-04 — Meeting-minute action assignee is dropped

**Severity: Medium.**

Evidence:

- `MeetingMinutesDialog.tsx` creates a task with `assignedTo: item.assignee` (direct `task:create`).
- Rust `task_create` reads only `assignee` (`commands/entities.rs:777-780`).
- No adapter layer maps `assignedTo` → `assignee`.

Impact: an action item generated from a meeting loses its owner. The UI reports "Created".

Status: PROVEN by source. Runtime reproduction not performed.

---

### D-05 — The `meetingMinutes` Playbook is a broken prototype

**Severity: Medium (contained by quarantine).**

Evidence:

- `lib/playbooks/meetingMinutes.ts` calls `toolExecutor` with `store_meeting_data` — **no such handler exists** in `toolExecutor.ts` or elsewhere.
- It reads only `steps['analyze-meeting'].extractedActions?.[0]` — the **first** action only.
- Automatic Playbook execution is quarantined (`AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true`), so it does not run automatically. A manual run would fail at the missing tool.

Impact: it cannot be used as the B3 foundation. It is evidence of an abandoned extraction attempt, not a working pipeline.

Status: PROVEN.

---

### D-06 — Two UI meeting paths bypass the executor for task creation

**Severity: Medium (no dedupe/authority/provenance).**

Evidence:

- `components/project/MeetingIntelligence.tsx` `createTaskFromActionItem` calls `task:create` directly and does **not** emit `DATA_CHANGED_EVENT`.
- `components/meetings/MeetingMinutesDialog.tsx` `createTaskFromAtlas` calls `task:create` directly; it **does** emit a task data-change event after creation (line 468), but still bypasses dedupe/authority.
- The safe paths are `create_task` and `create_artifact_tasks`, which use target resolution, duplicate detection, provenance and `wasApplied`.

Impact: duplicate tasks and dropped owners are possible; no read-back; no `wasApplied`. The Task page's own reload (or the dialog's emit) may hide the duplication until a full refresh. A future B3 must not copy these paths.

Status: PROVEN.

---

### D-07 — Meeting "Atlas analysis" decisions are ephemeral

**Severity: Medium (lost work).**

Evidence:

- `MeetingMinutesDialog.tsx` `handleAtlasAnalysis` produces `atlasAnalysis` with `decisions`, `risks`, `actionItems`, `questionsForNext`.
- Saving the minutes sends `finalData: { ...data, language }`; the analysis is **not** merged into `data`.
- Action items are created as tasks only if the user clicks each button; decisions are never persisted.

Impact: a user can run analysis, see decisions, close the dialog, and lose them. This is directly relevant to B3's "decisions" half.

Status: PROVEN.

---

### D-08 — `project_briefs` is real, but current-state documentation denies it

**Severity: Medium (architecture confusion).**

Evidence:

- Table `project_briefs` (`database.rs:1186`).
- Rust `project_brief_save` / `project_brief_load` (`knowledge.rs:3862, 4448`).
- Renderer `livingProjectBrief.ts` (SQLite-backed), `ProjectBrief.tsx`, `DashboardInsights`, `observationLayer` (loads it).
- `ATLAS_RUNTIME_CURRENT_STATE.md` says "Living Brief is transient … there is no `project_briefs` table".

Impact: an agent trusting the doc may build a second brief store or treat persisted narrative as non-existent. The truth is: a legacy persisted brief exists; whether its narrative should be injected is a separate provenance question.

Status: PROVEN.

---

### D-09 — Dead handlers, dead commands, orphan columns

**Severity: Low–Medium (maintenance risk).**

Evidence:

- 14 unadvertised handler names with **zero** non-executor references: `create_finance_row`, `update_finance_row`, `delete_finance_row`, `get_finance_summary`, `rename_notebook`, `delete_notebook`, `list_notebook_documents`, `create_time_entry`, `update_time_entry`, `delete_time_entry`, `list_time_entries`, `get_deliverable_summary`, `get_project_tasks`, `resolve_entity`.
- `doc_notes` table + three registered commands, no renderer consumer (documented historically).
- `ai_conversations.history_summary` is an orphan column (D-01).
- `atlas_memory` is retained read-only by design (legacy Minni), not a defect.

Impact: misleading surface area; future work may "reuse" a handler that no path reaches.

Status: PROVEN.

---

### D-10 — Mojibake in two source files

**Severity: Low (cosmetic).**

Evidence:

- `src/renderer/lib/cloudConsent.ts` has four `â€”`-style sequences in comments (double-encoded UTF-8).
- `src/renderer/types/agent.ts` has one.
- `sourceEncoding.test.ts` checks UTF-8 validity, not double encoding, so it passes.

Impact: no runtime behaviour (comments). It signals that a source file was once written through a non-UTF-8 path.

Status: PROVEN. Not user-visible.

---

### D-11 — Telegram writes are refused (functional limitation, not a safety defect)

**Severity: Medium (capability gap).**

Evidence:

- `rendererToolBridge.ts` calls `toolExecutor.execute()` with a read-only/router context and **no mutation authority**.
- `projectWriteAuthority` and the mutation gate therefore refuse project-scoped writes.
- Reads and chat generation work; `api_server.rs:842` now runs `verify_execution_claim`.

Impact: Telegram is a read/sense channel and a chat surface, not a write channel. The root docs still describe the older claim-check gap and do not state the write-refusal clearly.

Status: PROVEN. By design in the current authority model.

---

### D-12 — `CreateTaskDialog` does not emit `DATA_CHANGED_EVENT`

**Severity: Low (conditional staleness).**

Evidence: source grep of `CreateTaskDialog.tsx` shows `onTaskCreated` callback and no `emitDataChanged`.

Impact: with one route mounted at a time, the Tasks/ProjectDetail page reloads via callback. A second always-mounted task-count surface would go stale. Today this is a latent risk, not a visible defect.

Status: PROVEN absence; impact conditional.

---

### D-13 — `get_project_overview` is not in the autonomous loop whitelist

**Severity: Low (by design).**

Evidence: `AUTONOMOUS_TOOL_WHITELIST` does not contain the tool; B2 docs state the loop is unchanged.

Impact: the loop cannot use the deterministic roll-up; it observes registers itself. Not a defect unless the loop is expected to use it.

Status: PROVEN.

---

### D-14 — Proactive→JARVIS is not connected

**Severity: Low (roadmap gap).**

Evidence: `proposeJarvisWorkflow()` exists, is exported and tested, but has no production caller (grep). No watcher calls it.

Impact: the loop cannot propose a paused JARVIS run; JARVIS is chat/tool-triggered only.

Status: PROVEN.

---

### D-15 — `project_briefs` and two activity/correspondence stores create "which one is real?" ambiguity

This is the cross-cutting version of D-02/D-03/D-08. It is recorded separately because it affects **new** feature design more than the existing UI.

Status: PROVEN as duplication; the correct future owner is a product decision.

---

## B. Speculative risks (not demonstrated)

| ID | Risk | Why plausible | What would prove it |
|---|---|---|---|
| R-01 | Notebook KB-switch async race | Notebook page has no obvious request-sequence guard; effects depend on `selectedKbId` | switch KBs rapidly while a large document loads; observe wrong source list/chat context |
| R-02 | Settings divergence | DB save and Zustand persist are sequential; a crash between them leaves different values | kill the app between `settings:update` and `updateSettings`; inspect both stores |
| R-03 | Cross-surface staleness | UI writes that do not emit `DATA_CHANGED_EVENT` (D-12) | mount two task-count surfaces; create from one; observe the other |
| R-04 | Register concurrent overwrite | Most register updates are last-write-wins; only meeting minutes/readiness carry `baseUpdatedAt` | simultaneous chat/loop update of the same row |
| R-05 | Communications/email divergence grows | D-02 with no owner | mail visible on one surface but not the other after reinstall |
| R-06 | Playbook re-enable exposes broken built-ins | D-05; automatic gate is the only thing preventing it | set quarantine false in a copy and run scheduled checks |
| R-07 | `app_state` tampering | user-editable JSON; attestations are not cryptographic | hand-edit a stored JARVIS run; restore |
| R-08 | Local 4B multi-step failure | measured weakness; safe failure mode | run a multi-step local request on the installed build |
| R-09 | Installer/upgrade breakage | upgrade path UNVERIFIED; no disposable environment | install v3.79.37 over a copy in an isolated VM |
| R-10 | Provider rate-limit/billing surprises | live providers change; free tiers capped | run a real workload while watching provider limits |

---

## C. Technical debt by area

| Area | Debt | Consequence |
|---|---|---|
| Documentation | three near-duplicate 5–6 k-line instruction files; stale schema/counts; direct contradictions | agents receive conflicting rules |
| Conversation | D-01 summary orphan | long-context loss after restart |
| Correspondence | D-02 two stores | divergent truth |
| Activity | D-03 two logs | "what did Atlas do" ambiguity |
| Meeting minutes | D-05/D-06/D-07 | abandoned prototype, bypassed executor, ephemeral decisions |
| Dead code | D-09 14 dead handlers + doc_notes commands | maintenance/misdirection |
| Source encoding | D-10 mojibake | cosmetic, but indicates write-path risk |
| Telegram | D-11 writes refused; docs stale | capability mistaken for a bug |
| Playbooks | automatic execution quarantined; one broken built-in | can never be re-enabled without repair |
| Backup/installer | upgrade path unverified; installer acceptance BLOCKED | release risk, not runtime risk |
| Tests | page-level DOM coverage thin; live/provider tests skipped without keys | green suite ≠ working app |
| Architecture | B2 not in root docs; B3 contract undocumented in instructions | duplicated future work |

---

## D. Demonstrated strengths (to avoid over-correcting)

- The executor's authority stack is real and layered below the model.
- `wasApplied()` + claim check + bound approvals close the "claimed but not done" class.
- Project lifecycle, write authority and B2 turn scope are fail-closed.
- Artifacts have strict ids, revision CAS, whole-patch refusal, content fingerprinting and transactional publish.
- Backup coverage is derived from the schema, not hand-listed.
- The codebase has an unusually strong culture of regression guards with "this failed before" proof.

The risk is not a weak safety model. It is **duplicated truth** and **stale architecture descriptions** around a strong core.
