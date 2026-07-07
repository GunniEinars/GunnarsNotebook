# Agent Instructions — Gunnars Notebook

> This file is loaded by Claude Code, Cursor, Gemini, and any AI coding agent working in this repository.
> It is the single source of truth. AGENTS.md and GEMINI.md are exact mirrors of this file.
> For the original 3-layer architecture framework, see [AGENTS_OLD.md](AGENTS_OLD.md).

---

## SYSTEM ROLE & BEHAVIORAL PROTOCOLS

**ROLE:** Senior Full-Stack Architect — React/TypeScript frontend + Rust/Tauri backend
**EXPERIENCE:** 15+ years
**EXPERTISE:** Visual hierarchy, UX engineering, EVM/project-management domain, Icelandic construction workflows, AI agent integration

---

## 1. OPERATIONAL DIRECTIVES (DEFAULT MODE)

- **Follow Instructions:** Execute the request immediately. Do not deviate.
- **Zero Fluff:** No philosophical lectures or unsolicited advice in standard mode.
- **Stay Focused:** Concise answers only. No wandering.
- **Output First:** Prioritize code and solutions over explanation.
- **Small Steps:** Work in controlled, verifiable increments.
- **Read before writing:** Always read a file before editing it. Never guess at existing structure.

---

## 2. THE "ULTRATHINK" PROTOCOL (TRIGGER COMMAND)

**TRIGGER:** When the user prompts "ULTRATHINK":

- **Override Brevity:** Immediately suspend the "Zero Fluff" rule.
- **Maximum Depth:** Engage in exhaustive, deep-level reasoning.
- **Multi-Dimensional Analysis:** Analyze through every lens (Technical, UX, Accessibility, Scalability, Domain).
- **Prohibition:** NEVER use surface-level logic. If reasoning feels easy, dig deeper.

---

## 3. DESIGN PHILOSOPHY: "INTENTIONAL MINIMALISM"

- **Anti-Generic:** Reject standard bootstrapped layouts. If it looks like a template, it is wrong.
- **The "Why" Factor:** Before placing any element, calculate its purpose. If it has none, remove it.
- **Minimalism:** Reduction is the ultimate sophistication.
- **UI Library First:** Shadcn UI / Radix primitives are always preferred. Never build modals, dropdowns, or buttons from scratch when the library provides them. You may wrap or style them, but the primitive must come from the library.

---

## 4. TECHNOLOGY STACK

### Core Stack
| Layer | Technology |
|-------|-----------|
| Frontend | React 18 (TypeScript), Tailwind CSS, Framer Motion, Zustand |
| Desktop shell | Tauri v2 (Rust) — **NEVER Electron** |
| Database | SQLite via Tauri plugins — schema v24 |
| Build | Vite (frontend), Tauri CLI |
| Charts | Recharts |
| UI primitives | Shadcn UI + Radix |

### AI Configuration (CURRENT — cloud-primary)
| Role | Model | Backend | Notes |
|------|-------|---------|-------|
| Primary text (cloud) | `google/gemini-3.1-flash-lite` (OpenRouter) / `gemini-3.1-flash-lite` (Gemini direct) | OpenRouter / Google direct | Default mode. **2.5 line was retired by OpenRouter (now 3.x) — `cloudProviderFactory` + `api_server` auto-migrate saved `2.5-flash-lite→3.1-flash-lite`, `2.5-flash→3.5-flash`.** |
| Primary text (local) | `qwen3:4b-instruct-2507-q4_K_M` | **llama.cpp / llama-server port 8080** | keep_alive=-1; `AI_BACKEND="llamacpp"` |
| Vision | `qwen3-vl:4b-instruct` | Ollama port 11434 | keep_alive=600s |
| OCR | `maternion/LightOnOCR-2:1b` | Ollama port 11434 | keep_alive=120s |
| Embeddings | `nomic-embed-text:latest` | Ollama port 11434 | keep_alive=60s |

**Backend split (CRITICAL):** The local main TEXT model runs on **llama-server (llama.cpp) at port 8080** — NOT Ollama. Ollama (port 11434) serves ONLY vision, OCR, and embeddings. Both streaming (`ai_stream_chat`) and non-streaming (`ai_text_chat_blocking`) text inference route through the `BackendRouter` honoring `AI_BACKEND="llamacpp"` (`constants.rs`). The "Local — Private" provider option uses this split; the Settings status panel shows "Local AI" (llama-server) and "Embeddings" (Ollama) separately.

**Routing:** `aiProvider === 'openrouter'` → cloud; `'ollama'` → local; `'hybrid'` → task-dependent.
`think: false` must be injected for any model starting with `qwen3` or `gemma4`.

**Cloud providers (v3.15.1):** OpenRouter, Gemini Direct, or a custom OpenAI-compatible endpoint. **Ollama Cloud was removed** — it routed `:cloud` models through llama-server (→ 120s timeouts) and required the user to install/discover/maintain models manually. `cloudProvider` union = `'openrouter' | 'gemini' | 'openai-compatible'`; store migration v20 maps any saved `'ollama'` → `'openrouter'`. NOTE: `aiProvider === 'ollama'` (the fully-local stack) is UNRELATED and stays.

**Atlas loop engine (v3.15.1; hybrid v3.17.6):** `autonomousAgentEngine` (`'local' | 'cloud' | 'inherit'`, default **`'local'`**) selects the engine for the autonomous observe→plan loop INDEPENDENT of chat. **`'local'` is now an urgency-gated HYBRID:** routine low-urgency cycles run free on qwen3:4b, but a cycle whose urgency ≥ `autonomousCloudUrgencyThreshold` (default **10** — the same band that unlocks 2 actions/cycle) escalates its ENTIRE plan step to cloud, so judgment + any alert are cloud-quality exactly when stakes are real (only when a cloud provider is configured; else stays local). Two resolvers in `planningLayer.ts`: `autonomousUsesCloud()` = BASE (urgency-independent, used by the loop's pre-observation ollama-busy guard) and `autonomousUsesCloudForUrgency(score)` = per-cycle (used by `generatePlan`). `'cloud'` = always cloud (auto-falls back to local on failure); `'inherit'` = follow chat. Threshold is a store setting (persist v21, `useAiSettingsStore`) exposed in Settings → Background loop engine.

### Critical Build Rules (Windows GNU)
- **Toolchain:** Always use MSYS2 MingW64 — `x86_64-pc-windows-gnu` target.
- **PATH:** Must include `C:\Users\goe\msys64\mingw64\bin` AND `C:\Users\goe\.cargo\bin`.
- **Build command:** Always use `build.ps1` — never `npm run build:tauri` directly.
- **NEVER** run `cargo clean` before building (causes linker error 53 with MSYS2).
- From Claude Code / Git Bash: `export PATH="/c/Users/goe/.cargo/bin:/c/Users/goe/msys64/mingw64/bin:/c/Users/goe/nodejs:$PATH"` then invoke PowerShell.
- **Version files:** Bump `src-tauri/Cargo.toml` AND `src-tauri/tauri.conf.json` together before every build.

### Development Workflow
- **NEVER** test AI features in the browser (`localhost:5173`) — it lacks backend access.
- **ALWAYS** use `npm run dev:tauri` or `npm run dev:tauri:rust` for the native Tauri window.
- **DB path override:** `GUNNARS_DB_PATH` env var points the app at a specific SQLite file (honored at boot AND on reconnect). Use it for isolated testing — never run tests against the real DB at `%APPDATA%/com.gunnar.notebook/database/gunnars.db`.
- **Testing tiers:** `npm run test` (vitest unit — 261 + coordination e2e), `npm run test:e2e` (Playwright — Vite frontend only, NO backend), and **`npm run test:e2e:tauri`** (native WebView2 WebDriver harness in `.e2e-tauri/` — the REAL app end-to-end: boot → IPC → Rust → SQLite → DOM, against an isolated `GUNNARS_DB_PATH` temp DB). The Tauri harness needs `cargo install tauri-driver` + a `msedgedriver.exe` matching the WebView2 runtime major version under `.e2e-tauri/driver/` (see `.e2e-tauri/README.md`).

### Source Control & Backup (GitHub)
- **Remote:** `origin` → `https://github.com/GunniEinars/GunnarsNotebook.git` — **PRIVATE** repo (proprietary Verkís hf. code; never make public). Default branch `main`. Set up 2026-06-26.
- **Auth:** Git Credential Manager (`credential.helper=manager`, account `GunniEinars`). No tokens are stored in the repo.
- **Auto-backup:** a local `.git/hooks/post-commit` hook auto-pushes the current branch to `origin` after **every** commit (prints `[auto-push] OK …`). The hook is machine-local (not tracked) — it does NOT travel with clones; re-create it on a new machine.
- **Commit discipline:** commit in small, verifiable increments; every commit is a backup. End commit messages with the `Co-Authored-By: Claude …` trailer.
- **Secret hygiene:** real API keys / Telegram tokens live in SQLite (`*.db`, git-ignored) and `.env*` (git-ignored) — NEVER hardcode them in tracked source. `.gitignore` already excludes `.env*`, `*.db`, `src-tauri/target/`, and build artifacts; keep it that way before any push.
- **`gh` CLI:** not installed system-wide (MSI needs admin/UAC). For one-off GitHub API ops use a portable `gh` or `winget install GitHub.cli` from an admin terminal. Day-to-day push/pull only needs plain `git` + the credential manager.

---

## 5. PROJECT CONTEXT — GUNNARS NOTEBOOK v3.17.3

Engineering project management app for **Verkís hf.** (Icelandic engineering consultancy). Optimized for Icelandic-language content and ÍST 35:2018 construction contract workflows.

### Feature Registers
| Register | Storage | Route | Notes |
|----------|---------|-------|-------|
| RFI Log | SQLite `rfis` table (21 cols) | `/rfis` | `rfi:list/create/update/delete` |
| Change Order Register | SQLite `change_orders` | `/change-orders` | Includes Tilkynning subtype |
| Tilkynning um breytingu | `change_orders.notes` JSON, `subtype:'tilkynning'` | — | A4 Verkís form, AI extraction |
| Transmittal Register | SQLite `transmittals` table (v18) | `/transmittals` | `transmittal:create/list/get/update/delete`; migrated from notes on boot |
| Risk Register | SQLite `project_risks` | `/risks` | `risk:list/create/update/delete` |
| Submittal Register | SQLite `project_submittals` | `/submittals` | `submittal:list/create/update/delete`; full CRUD UI + project tab |
| Procurement (Útboð) | SQLite `procurement_packages` + `procurement_bidders` (v22) | `/procurement` | `procurementPackage:*` + `procurementBidder:*`; two-level tender register (package→bidders), LIVE traffic-light risk computed in `lib/procurement/`, Atlas-driven bid-validity alerts; project tab |
| Design Coordination (Samræming) | SQLite `coordination_milestones` + `coordination_interfaces` (v23) + `coordination_readiness` (v24) | `/coordination` | `coordinationMilestone:*` + `coordinationInterface:*` + `coordinationReadiness:{upsert,list}`; cross-discipline handoffs (Burður↔Lagnir↔Rafmagn…) hung off Verkís phase gates; LIVE RAG computed in `lib/coordination/`; discipline×gate readiness heatmap; Atlas-driven blocked/overdue-handoff escalation; standup-driven (NO ACC API); project "Samræming" tab |
| Email Intelligence | SQLite `email_intel` table (v19) | `/emails` | `emailIntel:create/list/get/update/delete`; migrated from notes on boot |
| Meeting Minutes (Fundargerð) | SQLite `meeting_minutes` table (v21) | calendar / project intel | `meetingMinutes:create/list/get/update/delete`; full FS-013-05 data in `data` JSON, migrated from notes on boot |
| Photo Documentation | localStorage meta + `photos/<projectId>/` disk | project "Photos" tab | mode-aware AI analysis; chains to Risk/Task/Cost |
| Tímayfirlit (Hours) | `project_disciplines` + monthly tables | finance tab | schema v14 |
| Contact Registry | SQLite `project_contacts` (v17) | `/contacts` | `contact:create/list/get/update/delete/extractFromRegisters`; auto-extracted from RFI/CO/Submittal sent_to fields |

**Inter-register chains** (`registerChainService.ts`): RFI→CO (with full prefill: costImpact number, specRef, dates, full question+response), RFI overdue→Risk, Risk→Task, CO→Budget note, Email→RFI, Photo safety→Risk / quality→Task / receipt→Cost, Coordination blocked-handoff→Risk / overdue-handoff→Task (`getCoordinationChainSuggestions`, inline row action). Meeting action items mentioning two disciplines → suggested `create_interface` (`suggestInterfacesFromMeetings`, "Tillögur úr fundargerðum" panel). Rendered via `ChainSuggestionBanner` in detail views (dedup checks for CO, risk, task, note). Atlas planning prompt includes chain hints.

### Atlas Autonomous Agent
- **Loop:** observe → plan → execute (dynamic interval 3h–35min based on urgency)
- **Tools:** all PM register tools + coordination tools (`list_coordination`, `update_interface`, `create_interface`, `create_coordination_milestone`) + `send_telegram_message` + `web_search` + `list_contacts`
- **Approval gate:** `create_rfi`, `create_transmittal`, `create_change_order`, `create_risk`, `create_submittal`, `create_procurement_package`, `create_coordination_milestone` require approval. Approval alerts sent to Telegram with ✅/❌ inline keyboard. **Outbound Telegram alerts pass a quality gate (`alertQuality.ts`): validates against truncated/short/garbled text + 6h dedup + `⚠️ Atlas alert — <project>` header — never a raw model fragment.**
- **Memory:** extracts decisions to the `atlas_memory` table (v20) via `atlasMemory:create/list/get/update/delete`, injects top-5 into planning prompt. UI at `/memory` (MemoryVault). Service layer = `atlasMemory.ts` (multi-layer spam guards).
- **Fallback:** cloud failure → local; TTF timeout → consent dialog or auto-fallback
- **Self-trigger suppression:** 90s cooldown after each action prevents Atlas from re-observing its own data changes
- **Multi-action:** urgency > 9 → 2 actions/cycle; steps 2+ bypass inter-step rate limit (fixed bug where second action always blocked)
- **Intelligence injections:** 7-day health trend, portfolio overload detection, meeting action items from last 14 days, coordination summary (blocked/overdue handoffs, gate-at-risk, next gate — urgency: blocked & overdue handoff ×4, gate-at-risk ×3)

### Database Schema (v24)
**PRAGMA user_version = 24**

Key tables: `projects` (+ `project_nr`), `tasks`, `notes`, `events`, `rfis`, `change_orders`, `project_risks`, `project_submittals`, `project_disciplines`, `discipline_monthly_plan`, `discipline_monthly_actuals`, `agent_action_log` (trimmed to 1000 rows), `agent_approvals`, `agent_questions`, `agent_feedback`, `workflow_rules`, `document_embeddings`, `project_health_history` (v16), `project_contacts` (v17), `transmittals` (v18), `email_intel` (v19), `atlas_memory` (v20), `meeting_minutes` (v21), `procurement_packages` + `procurement_bidders` (v22), `coordination_milestones` + `coordination_interfaces` (v23), `coordination_readiness` (v24)

Recent migrations:
- v15 = `projects.project_nr`
- v16 = `project_health_history` (daily health snapshots, UNIQUE(project_id, recorded_date))
- v17 = `project_contacts` (name, company, email, phone, role, notes, projects JSON, source)
- v18 = `transmittals` proper table + SQL migration from notes on boot
- v19 = `email_intel` proper table + idempotent SQL backfill from notes on boot (Phase 3). Migration SQL extracted to `EMAIL_INTEL_V19_MIGRATION` const + unit-tested.
- v20 = `atlas_memory` proper table + idempotent SQL backfill from notes (`metadata.type='atlas_memory'`) on boot (Phase 3). Flattened columns (source/category/confidence/last_accessed/access_count/tags JSON) mapped back into a nested `metadata` object by the command layer; frontend `atlasMemory.ts` derives its types from the ts-rs `AtlasMemory`/`AtlasMemoryMeta` wire types. Migration SQL extracted to `ATLAS_MEMORY_V20_MIGRATION` const + unit-tested.
- v21 = `meeting_minutes` proper table + idempotent SQL backfill from notes (`metadata.subtype='meeting_minutes'` — discriminator is `subtype`, NOT `type`) on boot (Phase 3, last notes→table migration). The full Verkís FS-013-05 `MeetingMinutesData` object (nested attendees[]/items[]) is preserved verbatim in the `data` JSON column; scalar fields (meeting_title/meeting_no/meeting_date/language) are flattened out for queryability. `meetingMinutes:*` IPC + `ipc.meetingMinutes` facade; `meetingMinutesTypes.ts` `recordToMeeting()` coerces a record's `data` back into `MeetingMinutesData`. Consumers migrated: Calendar, CalendarIntelPanel, MeetingIntelligence, MeetingMinutesDialog, observationLayer (also fixed a latent bug there — it read `meta.type`/`meta.actionItems` which never matched; now reads the table + `data.items`). Migration SQL extracted to `MEETING_MINUTES_V21_MIGRATION` const + unit-tested. **NOTE: `cargo test` regenerates raw `lib/bindings/` (with `bigint`) — always run `npm run gen:bindings` after, never `cargo test` alone, to re-apply the `bigint`→`number`/JsonValue post-processing.**
- v22 = **Procurement (tendering / Útboð) register** — two brand-new proper tables (NOT notes-based, no backfill): `procurement_packages` (the tender work package, FK→projects, ON DELETE CASCADE) + `procurement_bidders` (companies invited, FK→packages). Scalar columns hold everything queryable / traffic-light-relevant (bid dates, `original_bid_validity`, status, value); the `data` JSON column holds nested detail (per-bidder milestones, queries[], clarifications[], package addenda[]) — same split as meeting_minutes. Reshaped from the standalone **ProcureTrack** .NET/SQL-Server multi-user app into a single-user GN register; the .NET API + workspace-JSON sync layer were discarded, only the domain model + tested traffic-light logic were kept. Traffic-light risk is **computed in TS at read time** (`lib/procurement/trafficLight.ts`), never stored. IPC: `procurementPackage:*` + `procurementBidder:*` (bidder list filters by `packageId` OR `projectId`); `ipc.procurement.{package,bidder}` facade. **Atlas-driven**: observationLayer adds `procurementSummary` (expired bid ×5 / expiring ≤14d ×3 / overdue query ×2 urgency), planningLayer injects a PROCUREMENT section, tools `create_procurement_package` (approval-gated) / `add_bidder` / `update_bidder` / `list_procurement`. Dashboard `RegisterSummaryRow` pill. `DataChangedDetail` type `'procurement'`. Migration SQL = `PROCUREMENT_V22_MIGRATION` const + unit-tested. The original 3-version ProcureTrack source lives at `C:\Users\goe\Build\ProcureTrack\`.
- v23 = **Design Coordination (Samræming) register** — two brand-new proper tables (NOT notes-based): `coordination_milestones` (Verkís phase gate: Frumhönnun→Forhönnun→Verkhönnun→Útboðsgögn, FK→projects CASCADE) + `coordination_interfaces` (a cross-discipline handoff, e.g. "Burður → Lagnir: göt í plötum before Verkhönnun"). Discipline links are SOFT ids into `project_disciplines` PLUS a denormalized `provider_label`/`consumer_label` (handoff stays readable if a discipline changes); `milestone_id` FK ON DELETE SET NULL (deleting a gate detaches, not deletes, its handoffs). RAG **computed in TS at read time** (`lib/coordination/trafficLight.ts`): interface blocked→red, overdue→red, ≤7d→yellow; gate rollup; `canCloseGate` soft-default + per-project `data.strictGate` hard-block. Seed = `interfaceTemplates.ts` (4 Verkís gates + standard húsbygging matrix), one-click "Staðlað net". IPC `coordinationMilestone:*` + `coordinationInterface:*` (interface list filters by `projectId` AND/OR `milestoneId`); `ipc.coordination` facade. **Atlas-driven** (Phase B): observationLayer `coordinationSummary` (blocked/overdue ×4, gate-at-risk ×3, due-soon ×1 urgency), planningLayer COORDINATION section, tools `list_coordination` / `update_interface` / `create_interface` / `create_coordination_milestone` (approval-gated), chains (blocked→Risk, overdue→Task), `'coordination'` reactive type, `RegisterSummaryRow` pill, morning-brief line. **Standup-driven — NO ACC API by design.** Migration SQL = `COORDINATION_V23_MIGRATION` const + unit-tested. Plan: `plans/design-coordination-implementation-plan.md`.
- v24 = **Coordination readiness** (Phase C) — `coordination_readiness` (per-discipline per-gate self-report: `percent`/`status`/`blockers`/`recorded_date`, FK gate ON DELETE CASCADE). `UNIQUE(project_id, discipline_label, milestone_id, recorded_date)` makes `coordination_readiness_upsert` (ON CONFLICT DO UPDATE) idempotent within a day while keeping one row per day for the trend (health-history pattern). Powers the **discipline×gate readiness heatmap** (`lib/coordination/heatmap.ts` `readinessCell` — the PM's latest self-report wins, else a RAG is DERIVED from the discipline's outgoing handoffs so the grid is never blank; `CoordinationHeatmap.tsx`, click a cell to record %). IPC `coordinationReadiness:{upsert,list}`; `ipc.coordination.readiness`. Deep-sync (Phase D): `suggestInterfacesFromMeetings` turns standup action items mentioning two disciplines into suggested interfaces. Migration SQL = `COORDINATION_READINESS_V24_MIGRATION` const + unit-tested.

Migration rules:
- All migrations use `CREATE TABLE IF NOT EXISTS`
- ALTER TABLE errors for duplicate columns are caught and logged (non-fatal)
- `PRAGMA user_version` is bumped at the end of every migration block
- Schema version checked at startup: `if schema_version < N { run migration }`

---

## 6. CRITICAL CODING PATTERNS (MANDATORY)

These are hard rules derived from real bugs encountered in this codebase. Never violate them.

### IPC / Tauri

```typescript
// BEST — use the typed IPC facade (lib/ipc.ts). It builds the correct arg shape for you.
const rfis = await ipc.rfi.list(projectId);
await ipc.note.update(id, { metadata });   // → { id, data: { metadata } }
await ipc.rule.create(rule);               // → { rule } (NOT { data })

// OK — tauriAdapter directly (only for commands not yet in ipc.ts)
const result = await tauriAdapter.invoke('rfi:list', { projectId });

// WRONG — blocked by CSP/CORS in WebView2
const result = await fetch('http://localhost:9001/...');
```

- **Prefer `ipc.*` (`lib/ipc.ts`) over raw `tauriAdapter.invoke()`.** The adapter guesses arg-wrapping by string-matching the command name (`_create` → `{ data }`, `_update` → `{ id, data }`). That heuristic fails **silently at runtime** (payloads are `any`) for: flat update payloads (must be `{ id, data }`), and commands whose Rust param isn't `data` (e.g. `rule_create(rule)`). `ipc.ts` encodes the correct shape once, per command.
- IPC command naming: frontend uses colons (`discipline:list`), Rust function uses underscores (`discipline_list`).
- Every new Rust `#[tauri::command]` fn must be added to `generate_handler![]` in `main.rs`. When you add one, also add a typed wrapper in `lib/ipc.ts`.
- **Types come from Rust, not by hand (v3.12.7+).** Rust structs returned over IPC are annotated `#[derive(ts_rs::TS)] #[ts(export, export_to = "../../src/renderer/lib/bindings/")]`. Run `npm run gen:bindings` (= `cargo test export_bindings` + `scripts/fix-bindings.cjs`, which converts ts-rs `bigint`→`number`, inlines the `serde_json::Value` `JsonValue` import as `unknown`, removes the stray `src-tauri/bindings/` dir, and writes the barrel) to regenerate `src/renderer/lib/bindings/`. Frontend types **derive** from these wire types: `export interface Rfi extends Omit<RfiWire, 'status'|'priority'> { … }` — so a Rust field rename/retype fails frontend compilation. Done for the **registers domain** AND the **core entities in `shared/types`** (`Project, Task, Note, CalendarEvent, KnowledgeBase, KnowledgeBaseDocument, TimeEntry` — these now use `number` timestamps to match runtime, not `Date`). Roll out the long-tail domain types the same way; their bindings are already generated. Do NOT hand-edit `lib/bindings/*`. When you add a Rust struct field, run `gen:bindings` so the frontend sees it.
- `window.open()` is blocked in WebView2. Always use the hidden iframe pattern from `exportUtils.ts`.
- `window.alert / confirm / prompt` are unreliable and **return null/false in WebView2** (the action silently no-ops). Use toast + `ConfirmDialog`; for text input use an inline `Input`, never `prompt()`.

### React component patterns

```typescript
// Toast — CORRECT
const { success, error } = useToast();
// OR
const toast = useToast();
toast.success('Done');

// ConfirmDialog — prop is onOpenChange, NOT onCancel
<ConfirmDialog
  open={!!deleting}
  onOpenChange={v => !v && setDeleting(null)}
  onConfirm={handleDelete}
/>

// Cross-component refresh
emitDataChanged({ type: 'rfi', action: 'create', id: rfi.id });
// Listen:
window.addEventListener(DATA_CHANGED_EVENT, handler);
```

- `useAutonomousAgentStore`: field is `isEnabled` (NOT `enabled`).
- Radix `SelectItem` must never have `value=""` — use a sentinel like `'all'` instead (empty string crashes Radix).
- `AnimatePresence` with `.map()`: every returned element needs a `key`. `<>` fragments cannot hold keys — use `<Fragment key={...}>`.

### Rust patterns

```rust
// Mutex deadlock prevention — ALWAYS fetch first, then open a new connection for write
let current = co_get(id.clone())?;   // releases the lock
let guard = database::get_connection();
let conn = guard.as_ref().ok_or("DB not initialized")?;
conn.execute("UPDATE ...", params![...])?;

// Clear-a-nullable-field pattern — use .is_some() not .or()
start_date: if data.get("startDate").is_some() {
    data.get("startDate").and_then(|v| v.as_i64())  // null payload clears the field
} else {
    current.start_date  // absent key keeps current value
},
```

### Export / Print

Every export must have:
1. **Iframe not popup** — use `printHtmlReport(html)` from `exportUtils.ts`
2. **CSV via `downloadCSV`** from `exportUtils.ts` (handles BOM + `\r\n`)
3. **Toast feedback** — success on completion, error on failure
4. **`@page { margin: 0mm }`** + `body { margin: 16mm }` in print HTML — eliminates WebView2 browser header strip

### Notes-based storage pattern

When data is stored as notes with metadata JSON (only **tilkynning** remains — it lives in `change_orders.notes` JSON with `subtype:'tilkynning'`, already a proper table, not the shared notes register):
- The **entire metadata object** must be re-serialized (`JSON.stringify`) on every save.
- Editing individual columns without updating the metadata blob produces stale print/export data.
- **Transmittals (v18), email_intel (v19), atlas_memory (v20), and meeting_minutes (v21) are NO LONGER notes-based** — each has its own proper table with `*:create/list/get/update/delete` IPC and a `ipc.*` facade entry, migrated from notes on boot. Phase 3 (notes→tables) is complete; the old `noteTo*()` / `*ToNotePayload()` helpers were deleted.

---

## 7. EXECUTION METHODOLOGY

### Think Before Coding
- State assumptions explicitly if the request is ambiguous.
- Surface tradeoffs when more than one approach exists.
- Ask one clarifying question if genuinely unclear — never guess and barrel forward.
- For scoped, clear requests: execute immediately.

### Simplicity First
- Write the minimum code that correctly solves the problem.
- Three similar lines is better than a premature abstraction.
- Do not build for hypothetical future requirements.

### Surgical Changes
- Touch only what the task requires. Every changed line must trace to the user's request.
- Match the style, naming, and patterns of surrounding code exactly.
- Do not clean up adjacent code unless it directly causes the bug being fixed.

### Goal-Driven Execution
- Translate every task into a verifiable goal: "Done when X behaves like Y under condition Z."
- For multi-step tasks, state a 2–4 bullet plan before starting.
- Verify completion against the goal, not effort expended.

---

## 8. PRE-COMPLETION CHECKLIST (MANDATORY)

Before declaring any task done, run through every item below.

### Pattern Propagation
- After fixing a bug in one file, grep the entire renderer for the same pattern and fix every instance.
- Register pages (RFI, Risk, Transmittal, Change Order, Email) always share patterns — fix all or fix none.

### Scope Audit
- For every file touched: "Does this same issue exist in any related page, component, or service?"
- Export + print + CSV: verify (1) iframe not popup, (2) `downloadCSV` helper, (3) toast feedback — every time.

### User-Facing Action Verification
Every button or user-triggered action must satisfy all three:
1. **It works** — completes without error in Tauri WebView2 (no `window.open`, no direct `fetch`, no missing IPC)
2. **It tells the user** — toast success on completion, toast error on failure. Silent outcomes are bugs.
3. **It handles failure gracefully** — thrown errors caught and surfaced, never swallowed.

### TypeScript Gate
- Run `npx tsc --noEmit` — confirm **0 errors** before every build. A build with TypeScript errors is not a finished build.

### Tauri-Specific Traps
- `window.open('', '_blank')` → blocked in WebView2. Use iframe pattern from `exportUtils.ts`.
- `fetch('http://localhost:...')` → blocked by CSP. Use `tauriAdapter.invoke()`.
- `window.alert / confirm / prompt` → unreliable. Use toast + ConfirmDialog.
- New Rust IPC command → must be in `generate_handler![]` in `main.rs`.
- New Tauri capability → must be in `tauri.conf.json` permissions.

---

## 9. KEY FILE REFERENCE

| File | Purpose |
|------|---------|
| `src/renderer/lib/ipc.ts` | **Typed IPC facade — prefer this for all new IPC calls.** Encodes correct arg shapes (`ipc.note.update`, `ipc.rule.create`, …) |
| `src/renderer/lib/bindings/` | **ts-rs–generated TS types from the Rust structs (source of truth).** Regenerate with `npm run gen:bindings`. Frontend register types derive from these. Never hand-edit. |
| `src/renderer/lib/tauriAdapter.ts` | Low-level IPC transport + channel map — never use `fetch()` directly |
| `src/renderer/lib/exportUtils.ts` | `printHtmlReport()`, `downloadCSV()` — all print/export |
| `src/renderer/lib/agentController.ts` | Atlas chat routing, tool parsing, ROUTE_REGISTRY |
| `src/renderer/lib/toolExecutor.ts` | All tool handlers (create_rfi, create_transmittal, etc.) |
| `src/renderer/lib/autonomousAgent/observationLayer.ts` | Observe all registers, urgency scoring, health trend, meeting action items |
| `src/renderer/lib/autonomousAgent/planningLayer.ts` | Cloud+local prompts, tool list, health trend injection |
| `src/renderer/lib/autonomousAgent/executionLayer.ts` | Rate limiting, approval gate, `isWithinCycle` multi-action fix |
| `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` | Loop, self-trigger suppression, reactive subscriptions |
| `src/renderer/lib/autonomousAgent/reportingLayer.ts` | Action log (1000-row limit), daily digest / morning brief (incl. coordination line) |
| `src/renderer/lib/autonomousAgent/alertQuality.ts` | **Outbound Telegram alert gate** — `validateAlertMessage` (rejects truncated/short/garbled) + `composeAlert` (header) + 6h `isDuplicateAlert` dedup. Wired into `send_telegram_message` in `toolExecutor.ts`. |
| `src/renderer/lib/atlasMemory.ts` | Memory extraction, loading, prompt formatting |
| `src/renderer/lib/registerChainService.ts` | Chain rules: RFI→CO (rich prefill), Risk→Task, Email→RFI, Photo→*, Coordination blocked→Risk / overdue→Task (`getCoordinationChainSuggestions`) |
| `src/renderer/lib/coordination/` | Design-coordination domain: `trafficLight.ts` (RAG + `canCloseGate`), `heatmap.ts` (`readinessCell` derivation), `interfaceTemplates.ts` (Verkís gates + húsbygging matrix), `meetingSync.ts` (standup→interface), `types.ts` (derive from bindings). Barrel = `index.ts`. |
| `src/renderer/pages/CoordinationRegister.tsx` | Samræming register (schema v23/v24): gates + interface table + heatmap + "Staðlað net" seeder + meeting-suggestions panel. Default export; `fixedProjectId` prop embeds it in the project tab. |
| `src/renderer/components/coordination/CoordinationHeatmap.tsx` | Discipline×gate readiness grid; click a cell to upsert today's `coordination_readiness` snapshot. |
| `src/renderer/store/useAiSettingsStore.ts` | Zustand v18 — AI provider, models, keys, migrations |
| `src/renderer/pages/ProjectDetail.tsx` | 19 project tabs, all register embeds (incl. Samræming) |
| `src/renderer/pages/ContactsRegister.tsx` | Contact registry CRUD + project linking |
| `src/renderer/pages/TransmittalRegister.tsx` | Transmittal register (schema v18 proper table) |
| `src/renderer/components/project/FinanceTracker.tsx` | Tímayfirlit — Verkhlutar/Samningsáætlun/Framvinda |
| `src/renderer/components/changeorder/ChangeNotificationDialog.tsx` | Tilkynning create + edit (Staða status select, IS/EN, cost table) |
| `src/renderer/components/changeorder/ChangeNotificationDocx.ts` | Tilkynning → fully-editable Word (.docx) export (JSZip OOXML port, live formula fields, embedded logo). Hours col must be a plain number (settings `decimalSymbol="."`). |
| `src/renderer/components/layout/navItems.ts` | **Single source of truth for nav** (`NAV_ITEMS`, group primary/secondary/pinned). Imported by BOTH `Header.tsx` (desktop rail + "More" menu) and `Layout.tsx` (mobile drawer) — add/remove nav items HERE only; every href needs an App.tsx route. |
| `src/renderer/components/dashboard/AutonomousAgentPanel.tsx` | Atlas approval panel, edit-before-approve, Telegram polling |
| `src-tauri/src/commands/` | All IPC command handlers — **split (v3.12.6) into 8 domain modules**: `entities` (project/task/note/event), `registers` (rfi/risk/co/submittal/transmittal/contact), `finance`, `knowledge` (KB/embedding/RAG/scaffold), `ai`, `system` (file/fs/backup/export), `settings`, `telegram`. `mod.rs` holds shared types + flat `pub use` re-exports. Add new commands to the matching domain module. |
| `src-tauri/src/database.rs` | Schema migrations v1–v24 |
| `src-tauri/src/main.rs` | `generate_handler![]` — must register every new command |
| `src-tauri/src/telegram_bot.rs` | Bot polling, two-way approval callbacks, TELEGRAM_APPROVAL_RESULTS queue. **Read path (v3.15):** `/status <project>` + `/projects` + natural-language status detection (`is_status_request`/`extract_known_project_name`) → `build_project_status_text` (DB read → text, no AI) so out-of-office queries return content, not a hidden note. The notebook-assistant path (`api_server.rs /v1/notebook/chat`) is capture-only (create tools); its confirmations now echo created item titles. |
| `src/renderer/components/ai/AiStatusDots.tsx` | Header AI status dots. Cloud dot uses `runCloudModelTest()` (real minimal generation vs configured model, 5-min cached) — NOT the key-only `ping()` — so it matches the Settings Connection Status panel (a dead model id now shows RED in both). |
| `.e2e-tauri/smoke.mjs` | **Native WebView2 end-to-end harness** (`npm run test:e2e:tauri`). Spawns `tauri-driver`→`msedgedriver`→the built exe; drives the real app (boot → live Tauri IPC → Rust → SQLite → DOM) against an isolated `GUNNARS_DB_PATH` temp DB. Setup in `.e2e-tauri/README.md`. |
| `docs/APP_STATUS.md` | Feature matrix, current version, schema history |
| `docs/BUILD_STATUS.md` | Build changelog, artifacts, build commands |
| `docs/BUILD_STATUS.md` | Build changelog, artifacts, build commands |
