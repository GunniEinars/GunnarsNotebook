# GunnarsNotebook — Build Guide (GNU Toolchain)

This app builds with **MSYS2 MingW64** (no MSVC/Admin required).

---

## Prerequisites

| Tool | Location | Install |
| --- | --- | --- |
| MSYS2 | `C:\Users\goe\msys64\` | [msys2.org](https://www.msys2.org/) |
| MingW64 GCC | `C:\Users\goe\msys64\mingw64\bin\gcc.exe` | `pacman -S mingw-w64-x86_64-toolchain` |
| Rust (GNU) | `rustup default stable-x86_64-pc-windows-gnu` | [rustup.rs](https://rustup.rs/) |
| Node.js | User-installed | [nodejs.org](https://nodejs.org/) |
| Tauri CLI | `@tauri-apps/cli` in devDependencies | `npm install` |

---

## Quick Build

```powershell
powershell -ExecutionPolicy Bypass -File ./build.ps1
```

This sets PATH, builds the Vite frontend, compiles Rust, and produces the NSIS installer.

---

## Manual Build Steps

```powershell
# 1. Set MSYS2 in PATH (required for windres.exe)
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;$env:PATH"

# 2. TypeScript check (must be 0 errors before building)
npx tsc --noEmit

# 3. Build frontend (Vite)
npm run build

# 4. Build Tauri (Rust + NSIS bundle)
npx tauri build --target x86_64-pc-windows-gnu
```

---

## Dev Mode

```powershell
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;$env:PATH"
npm run dev:tauri
```

**Never use `localhost:5173` for AI features.** The browser has no Tauri IPC bridge — all AI calls, SQLite queries, and file operations require the native Tauri window.

---

## Output Locations

| Output | Path |
| --- | --- |
| Binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| NSIS Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.0.0_x64-setup.exe` |

---

## Upgrading (Installing Over Previous Version)

No uninstall required. The NSIS installer replaces app binaries only. The SQLite database at `%APPDATA%\com.gunnar.notebook\db.sqlite` is never touched. Schema migrations run automatically on first launch — they are incremental and gated by `PRAGMA user_version`, so only new migrations execute.

**Current schema version: 13**

---

## Troubleshooting

| Error | Fix |
| --- | --- |
| `gcc not found` | Ensure `C:\Users\goe\msys64\mingw64\bin` is in PATH |
| `cannot find -lwindows` | Run `pacman -S mingw-w64-x86_64-crt-git` in MSYS2 |
| `linker 'link.exe' not found` | Run `rustup default stable-x86_64-pc-windows-gnu` |
| `windres.exe not found` | `$env:PATH = "C:\Users\goe\msys64\mingw64\bin;$env:PATH"` |
| `No matching HTML proxy module` | Move inline CSS out of index.html to external .css file |
| TypeScript errors | Fix all before building — Rust build will succeed but frontend may be broken |

---

## Technology Stack

- **Frontend:** React 18, TypeScript (strict), Vite, Tailwind CSS, Radix UI, Zustand, Framer Motion
- **Desktop:** Tauri v2 (Rust)
- **Database:** SQLite via rusqlite (bundled), schema v12
- **AI (local):** Ollama — qwen3:4b (worker), qwen3-vl:4b (vision), maternion/LightOnOCR-2:1b (OCR), nomic-embed-text (embeddings)
- **AI (cloud):** OpenRouter → google/gemini-2.5-flash-lite
- **Build toolchain:** MSYS2 MingW64, x86_64-pc-windows-gnu

---

## Changelog

### v3.0.3 — 2026-05-19

- Fixed "Popup blocked" error on all print/PDF export functions — replaced `window.open('', '_blank')` with hidden iframe approach throughout: `handoverService.ts`, `exportService.ts`, `MeetingIntelligence.tsx`
- All export buttons now show toast feedback (success/error) so users know immediately if the action worked
- TypeScript: 0 errors

### v3.0.2 — 2026-05-19

- Export buttons on all 5 register pages (Transmittal, RFI, Change Order, Risk, Submittal) now use shared `exportUtils.ts` — proper UTF-8 BOM CSV with `\r\n` line endings, iframe-based print, toast success/error on every action
- `src/renderer/lib/exportUtils.ts`: `printHtmlReport()` + `downloadCSV()` — single source of truth for all export operations

### v3.0.1 — 2026-05-19

- AI assistant renamed from Hermes to **Atlas** — system prompts, UI labels, Telegram messages, file names, directives, and documentation fully updated. `assistant_core.md`: "You are Atlas". Memory type: `atlas_memory`. Exception: `nousresearch/hermes-3-llama-3.1-405b` (third-party model name, unchanged).
- CLAUDE.md: Section 8 "Execution Methodology" added — Think Before Coding, Simplicity First, Surgical Changes, Goal-Driven Execution
- TypeScript: 0 errors

### v3.0.0 — 2026-05-19

- TokenJuice context compression: live context pre-processed before LLM injection — done tasks hidden, long descriptions truncated, file paths shortened, base64 blobs stripped. Target 30-50% reduction in local-mode tokens. `src/renderer/lib/tokenJuice.ts`
- Memory ranking: RAG scoring updated to 55% cosine + 20% BM25 + 15% recency (30-day half-life) + 10% access frequency. Schema v13 adds `access_count` and `last_accessed` to `document_embeddings`. Access tracked fire-and-forget after each successful search.
- Dynamic loop interval: autonomous agent replaced fixed 60s `setInterval` with urgency-driven `setTimeout` — idle→5min, low→90s, normal→60s, elevated→30s, critical→15s. Panel shows "checks every Xs" live.
- Memory Vault: Atlas automatically extracts memories from autonomous decisions (filtered by decision keywords). Stored as notes with `metadata.type = 'atlas_memory'`. Injected into future prompts as `[Atlas Memory]` block. `/memory` page — 2-column card grid with category badges, confidence bars, search/filter, edit, delete, manual add.
- AI assistant renamed from Hermes to **Atlas** — all UI labels, system prompts, Telegram messages, log output, and file names updated throughout.
- TypeScript: 0 errors

### v2.9.8 — 2026-05-19

- RFI Log: "Report" button generates A4 landscape print report — 5 stat cards (Total / Open / Answered+Closed / Overdue / Cost Impact), colour-coded register table with overdue rows flagged in red, page 2 shows full question + response for every RFI that has content
- Change Order Register: "Report" button generates A4 landscape print report — 5 stat cards (Total / Approved / Pending / Total Cost Impact / Schedule Days), register table with totals row, page 2 shows description + notes for each CO
- Both: CSV export fixed with UTF-8 BOM (Icelandic characters now render correctly in Excel)
- TypeScript: 0 errors

### v2.9.7 — 2026-05-19

- TransmittalRegister: new "Report" button generates a professional A4 landscape print report — summary stats (Total / In Transit / Approved / With Drawings / Total Drawings), full register table with colour-coded status badges, and per-transmittal drawing register sections on page 2
- TransmittalRegister: CSV export now includes UTF-8 BOM so Icelandic and special characters render correctly in Excel
- TypeScript: 0 errors

### v2.9.6 — 2026-05-19

- Fix: AI assistant no longer asks user to paste task/RFI/risk/submittal/change order lists — `list_tasks`, `list_events`, `list_notes`, `list_projects`, `list_rfis`, `list_risks`, `list_submittals`, `list_change_orders` added to LOCAL_TOOL_NAMES so local mode can fetch data directly
- Fix: `update_transmittal`, `update_rfi`, `update_risk`, `update_submittal`, `update_change_order`, `search_notes` also added to LOCAL_TOOL_NAMES
- Directive rule added to both `cloud_extensions.md` and `local_extensions.md`: "NEVER ask the user to provide data you can fetch yourself — call the relevant list tool first"
- TypeScript: 0 errors

### v2.9.5 — 2026-05-18

- Click-to-view added to TransmittalRegister: clicking any row now opens a read-only `TransmittalDetailDialog` showing all fields + full drawing register table. Print and Edit buttons inside the dialog. Replaces previous inline drawing-expand behavior.
- Fix: TransmittalRegister search crash (AnimatePresence) — keyless `<>` fragments inside `<AnimatePresence>` caused React reconciliation error when list order changed on search/filter. Fixed by wrapping each row in `<Fragment key={t.id}>`.
- Fix: TransmittalRegister search crash (non-string sentTo) — `sentTo` stored as a non-string type in some older records caused `.toLowerCase()` to throw even after `|| ''` guard. Fixed by coercing all three search fields with `String(val ?? '')` and coercing `sentTo` to string at parse time in `noteToTransmittal()`.
- TypeScript: 0 errors

### v2.9.4 — 2026-05-18

- Read-only detail view on all register pages: clicking any row/card in RFI Log, Change Order Register, Risk Register, and Submittal Register now opens a full detail dialog showing all fields. Edit button inside the dialog opens the edit form. Replaces the previous inline expand behavior.
- TypeScript: 0 errors

### v2.9.3 — 2026-05-18

- Fix: `co:update` deadlock — Rust mutex re-entrant lock caused app freeze on every change order save. Root cause: `co_update` acquired `DB` mutex for SELECT, then called `database::execute()` which tried to re-acquire the same mutex → permanent freeze. Fix: fetch current record via `co_get()` (which releases the lock), then acquire a single fresh connection for the UPDATE + final read.
- TypeScript: 0 errors

### v2.9.2 — 2026-05-18

- Multi-select + bulk delete added to TransmittalRegister, RfiLog, ChangeOrderRegister, and Notes pages (matching Tasks page pattern)
- Language matching: AI assistant now creates content in the same language as the user's input (Icelandic in → Icelandic out)
- TypeScript: 0 errors

### v2.9.1 — 2026-05-18

- `create_change_order`: costImpact and scheduleImpactDays coerced to number at runtime — AI passing strings like "TBD" no longer crashes the backend
- `update_change_order`: same numeric coercion applied
- Local mode tool-call gate: `create_change_order`, `create_rfi`, `create_risk`, `create_submittal`, `create_transmittal` now share the same 8-call allowance as `create_task`
- Directives: explicit multi-item rule (multiple COs = multiple calls), numeric field rules, change order example added
- TypeScript: 0 errors

### v2.9.0 — 2026-05-16

- Custom OpenAI-compatible endpoint: any server speaking `/v1/chat/completions` (OpenAI, Groq, Azure, LM Studio, vLLM, llama.cpp)
- `OpenAICompatibleAdapter`: full `chat()` + SSE `streamChat()` + `ping()` via `/models`
- Settings UI: Endpoint URL, API Key, Model Name, Test Endpoint button
- `useAiSettingsStore` v18: `customEndpointUrl`, `customEndpointApiKey`, `customEndpointModel` fields
- CSP updated: `https:` wildcard in `connect-src` allows arbitrary HTTPS APIs
- Autopilot default fixed: `autopilot !== false` → `=== true` (gates now default to ACTIVE)
- TypeScript: 0 errors

### v2.8.0 — 2026-05-16

- Custom workflow rules system: `workflow_rules` SQLite table (schema v12)
- Rust IPC: `rule_create/list/update/delete/toggle/record_trigger`
- `ruleEngine.ts`: evaluates rules every observation cycle, 24h cooldown per rule+project
- 5 built-in construction rule templates in Playbooks UI
- Rule Builder form in Automations page (condition/threshold/action dropdowns)
- TypeScript: 0 errors

### v2.7.1 — 2026-05-16

- `AtlasActivityStream` component: real-time activity feed with filters (All/Today/Done/Approval/Failed)
- `AtlasBriefingCard`: Dashboard card with yesterday's actions + today's priorities
- `AtlasActivity` page at `/activity` with stats bar and CSV export
- Per-project autopilot toggle (`project.metadata.autopilot`)
- Activity nav item added to Layout
- TypeScript: 0 errors

### v2.7.0 — 2026-05-16

- Multi-action planning: urgency 9–12 → 2 actions/cycle, urgency >12 → 3 actions/cycle
- `reasoning TEXT` column added to `agent_action_log` (schema v11)
- Reasoning shown collapsible in AgentActionLog.tsx
- `detectPortfolioPatterns()` in observationLayer — cross-project pattern detection
- Construction PM priority hierarchy in SYSTEM_PROMPT_CLOUD and LOCAL
- `parsePlanResponse()` handles JSON array for multi-action responses
- TypeScript: 0 errors

### v2.6.1 — 2026-05-16

- Playbooks page at `/playbooks`: enable/disable toggles, Run Now, execution history
- `PlaybookEngine.evaluateThresholds()`: evaluates threshold playbooks against observations, 24h cooldown
- Event subscriptions extended: `rfi:created`, `task:updated`
- `eventBus.emit('rfi:created')` wired in toolExecutor after RFI creation
- Automations + Activity nav items in Layout
- TypeScript: 0 errors

### v2.6.0 — 2026-05-16

- Context window expanded: LOCAL 2→6 turns / 400→1200 char trim; CLOUD 800→2000 char trim
- `initializePlaybookEngine()` called at App startup (dynamic import, non-blocking)
- `compressOldHistory()` keeps last 6 messages in local mode
- `local_extensions.md` rewritten with 3 concrete action block examples
- TypeScript: 0 errors

### v2.5.6 — 2026-05-15

- Universal tool hallucination fix: `[Tool executed: X]` history prefix prevents model reproducing text without calling function on 2nd+ requests
- Generic recovery block in agentController for all creation tools
- `cloud_extensions.md`: explicit instruction — every create/update/delete requires a function call
- TypeScript: 0 errors

### v2.5.4 — 2026-05-15

- Fuzzy project lookup in all 5 register tools (trim + exact → partial include fallback)
- Transmittals tab added to ProjectDetail
- TransmittalRegister accepts `projectId` prop for locked mode
- TypeScript: 0 errors

### v2.5.3 — 2026-05-15

- `isValidToolName()` extended to include all PM register tools
- `toolSchemas.ts`: full schemas for all PM register tools in CHAT_TOOLS and LOCAL_TOOL_NAMES
- `cloud_extensions.md`: all PM register tools + behaviour rules
- TypeScript: 0 errors

### v2.5.0–v2.5.2 — 2026-05-15

- CatchUp: paste/drop images from clipboard; vision pre-pass for local mode; multimodal for cloud
- Notes: image attachments stored as dataUrl in notes.metadata.images
- Paste bug fix: removed e.preventDefault() from handlePaste so text clipboard still works

### v2.4.0 — 2026-05-14

- Risk Register: CSV + print report (A4 landscape, 4 stat cards, colour-coded table)
- Submittal Register: CSV + print report
- Meeting Intelligence: Export Minutes button (A4 portrait)
- Handover PDF: Risk and Submittal sections added
- Finance Tracker: CSV export button

### v2.3.0 — 2026-05-14

- Project Health Score: 0–100 per project, portfolio average on Dashboard
- Atlas Asks: AI outputs YES/NO questions; Telegram push; in-app buttons; executes on next cycle
- `agent_questions` table (schema v10)

### v2.2.0 — 2026-05-13

- Risk Register: `project_risks` table (schema v9), full CRUD, `/risks` page + ProjectDetail tab
- Submittal Register: `project_submittals` table (schema v9), full CRUD, `/submittals` page
- Meeting Intelligence task extraction: `actionItems[]` with per-item Create Task button
- `AtlasTodayCard`: Dashboard card with today's Atlas action count

### v2.1.0 — 2026-05-13

- Proactive Telegram push from autonomous agent
- RFI/transmittal/change order tools in Atlas whitelist + approval gates
- Finance observation: budget overrun > 15% adds +4 urgency
- Learning loop: `agent_feedback` table (schema v8); feedback injected as DO NOT REPEAT section
- Daily digest: `generateAgentDailyDigest()` pushes via Telegram

### v1.x — Prior versions

See git history for details.

---

_Build target: `x86_64-pc-windows-gnu` — MSYS2 MingW64 only. Do not use MSVC._
