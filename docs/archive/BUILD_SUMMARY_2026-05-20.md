# Gunnars Notebook v3.2.0 — Production Build

**Date:** 2026-05-20
**Status:** ✅ **READY FOR DISTRIBUTION**

---

## What's New in v3.2.0

### Architecture Audit & Full System Hardening

A comprehensive end-to-end audit of the application followed by targeted fixes across every layer.

#### AI Layer

- **Tool injection fixed** — `agentController` now passes `tools: []` explicitly to all cloud `streamChat()` calls, preventing OpenRouter/Gemini from auto-injecting PM tool schemas into non-agent paths (email analysis, CatchUp, etc.)
- **`geminiService` + `openRouterService`** — both `chat()` and `streamChat()` now use `options?.tools !== undefined ? options.tools : createXxxTools()` — `tools: []` correctly opts out instead of being treated as truthy
- **`cloudProviderFactory` OpenAI-compatible adapter** — `streamChat()` now injects tools from options (was missing; only `chat()` had it)
- **`isHeavyTier` gated on cloud** — CatchUp local path no longer triggers XML message building meant for cloud models
- **Agent planning prompt** — uses `AUTONOMOUS_TOOL_WHITELIST_ARRAY` derived from the whitelist Set; prompt auto-stays in sync with any future whitelist change instead of having a manually-maintained duplicate list

#### Email Intelligence Fixes

- **`EMAIL_INTEL_TYPE` constant** — replaces bare string literal `'email_intel'` everywhere
- **`noteToEmailIntel()`** — defensive JSON parse handles metadata arriving as string, object, or null
- **`EmailRegister`** — DATA_CHANGED_EVENT listener added; bulk select + delete (checkbox per card, select-all, delete button)
- **`EmailCard`** — guards null `projectId` before executing task/RFI/risk actions
- **"Add to Calendar"** — opens `CreateEventDialog` with AI-prefilled title/description/date instead of silently creating an event at 9am

#### Agent Loop & Widgets

- **`PmBriefingWidget`** — DATA_CHANGED_EVENT listener debounced at 500ms (prevents multiple rapid refreshes)
- **`AutonomousAgent`** — session override capped at 2000 chars; memory extraction failures now logged (were silently swallowed)
- **`EnhancedChatPanel`** — TTF floor uses `MODELS.NOTEBOOK.ttfFloorMs` (300s) instead of hardcoded 120000

#### Rust Backend

- **Database migrations** — all `ALTER TABLE ADD COLUMN` statements wrapped with `"duplicate column"` error guards; migrations are now fully idempotent and safe to re-run
- **OCR timeout** — `ocr_pdf_via_vision()` wrapped in 300s `tokio::time::timeout`; hangs no longer freeze the ingest pipeline
- **Chunk embedding failures** — per-chunk `match` with `continue` on failure; one bad chunk no longer aborts the entire ingest job
- **`searchable` status** — moved to after question generation; assets are only visible to search once the full index is built

#### Structure & Navigation

- **`SubmittalRegister.tsx`** — deleted (was orphaned; Transmittal Register serves this purpose)
- **Header.tsx** — synced with Layout.tsx; added Risk Register (`Shield`) and Emails (`Mail`) nav items; Transmittals icon corrected to `Package`
- **Recurring events** — client-side expansion in Calendar view (up to 60 virtual instances per rule, 3-year window); virtual instances show recurrence badge; Edit/Delete hidden on virtual instances
- **Calendar loading spinner** — spinner shown while events load instead of empty grid flash

---

## What's New in v3.1.0

### Email Intelligence Register

A full end-to-end system for turning project emails into structured, actionable intelligence.

**How it works:**
1. Click "Import Email" (sidebar → Emails, or any project's Emails tab)
2. Paste raw email content — headers, body, anything you have
3. AI extracts: sender name/email/company, date, subject, urgency level, 2–3 sentence summary
4. AI reasons about required actions and pre-fills them: Create Task, Raise RFI, Flag Risk, Add to Calendar
5. Review the analysis preview, then "Save Email Record"
6. The email card persists in the register with conditional action buttons
7. Each button click executes the action with AI-inferred data pre-filled — you confirm in the dialog
8. After execution: action button disappears, a linked-item chip appears, status auto-advances

**Status workflow:** `new` → `noted` (no action needed) or `action_pending` (actions taken) → `resolved`

**Access points:**
- `/emails` — cross-project inbox with stats bar, search, urgency/status/project filters
- ProjectDetail → "Emails" tab — project-scoped view

**Storage:** Notes with `metadata.type = 'email_intel'` — zero database schema changes.

---

### Recurring Events

Calendar events can now repeat.

- **Repeat toggle** in both Create Event and Edit Event dialogs
- **Frequency:** Daily / Weekly / Monthly / Yearly
- **Ends:** Never (infinite) or On Date (date picker for end date)
- Recurring events expand client-side in the Calendar view with recurrence badges
- Virtual instances are read-only (no edit/delete on expanded occurrences)

---

## Build Summary

### ✅ All Checks Passed

- **TypeScript:** 0 errors
- **Frontend (Vite):** Clean build
- **Rust Backend:** Clean compilation
- **Database:** Schema v13, WAL mode
- **Installer:** NSIS bundle created

### Build Command

```powershell
powershell -ExecutionPolicy Bypass -File ./build.ps1
```

### Output Artifact

```
src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.2.0_x64-setup.exe
```

---

## Full Feature List — v3.2.0

### Core Project Management

- ✅ Projects, tasks, notes, events
- ✅ Calendar with recurring events (Daily/Weekly/Monthly/Yearly + ends-on date) + client-side expansion
- ✅ Time tracking and billing
- ✅ Task dependencies and Kanban
- ✅ PDF / document management
- ✅ Task group-by-phase view

### Construction / PM Registers

- ✅ RFI Register — full CRUD, CSV export, cost impact, overdue badges
- ✅ Transmittal Register — drawing register, cover sheet print, CSV export, click-to-view
- ✅ Risk Register — likelihood × impact matrix (1–25), `/risks` page, ProjectDetail tab, bulk delete, DATA_CHANGED_EVENT sync
- ✅ Change Order Register — full CRUD, `/change-orders` page, ProjectDetail tab
- ✅ Email Intelligence Register — paste → AI analyze → action buttons with pre-fill; bulk delete; DATA_CHANGED_EVENT sync

### AI-Powered Features

- ✅ Local AI chat (llama.cpp: qwen3:4b-instruct-2507-q4_K_M)
- ✅ Cloud AI (OpenRouter + Google Gemini 2.5 Flash Lite) — primary recommended mode
- ✅ Vision & OCR (qwen3-vl:4b via Ollama + LightOnOCR-2:1b, 300s timeout)
- ✅ RAG / semantic search (nomic-embed-text embeddings, schema v13 with access tracking)
- ✅ Meeting note processing with action item extraction and "Create Task" buttons
- ✅ Email intelligence — structured extraction + reasoning + pre-filled action creation
- ✅ Report generation and cost estimation
- ✅ Telegram bot integration (long-polling; text, photo, YES/NO replies)
- ✅ Web search (DuckDuckGo Instant Answer)
- ✅ CatchUp page — dump text/images, AI creates notes and tasks
- ✅ Memory Vault — Atlas stores and recalls learned patterns

### Atlas Autonomous Agent

- ✅ Project observation loop (tasks, RFIs, risks, finance)
- ✅ Urgency scoring with cross-project context and dynamic interval (15s–300s)
- ✅ Autonomous plan execution with approval gates
- ✅ Proactive Telegram push notifications
- ✅ Learning loop — `agent_feedback` prevents repeated mistakes
- ✅ Daily digest via Telegram
- ✅ AtlasTodayCard on Dashboard (action count, project breakdown, last 4 actions)
- ✅ AtlasBriefingCard on Dashboard (yesterday's actions + today's priorities)
- ✅ AtlasActivity page at `/activity` (stats + CSV export + real-time feed)
- ✅ Project Health Score — per-project 0–100, portfolio avg on Dashboard
- ✅ Atlas Asks Questions — YES/NO confirmation via Telegram or in-app
- ✅ Memory Vault — extracts and injects learned patterns per project
- ✅ Custom workflow rules — 5 construction templates + Rule Builder UI
- ✅ Token compression (TokenJuice) — base64 strip, path shortening, done-task collapsing
- ✅ Embedding access tracking (schema v13) — frequency + recency weighted hybrid search
- ✅ Planning prompt auto-derived from AUTONOMOUS_TOOL_WHITELIST (v3.2.0)

### Settings

- ✅ AI & Models configuration
- ✅ Infrastructure settings
- ✅ Display / appearance
- ✅ Integrations (Telegram, OpenRouter)
- ✅ Data management
- ✅ Performance Monitor — AI request stats, model health, response times (Settings → Performance tab)

### Database

- ✅ SQLite with WAL mode (concurrent readers)
- ✅ Schema v13, PRAGMA user_version = 13
- ✅ Idempotent ALTER TABLE migrations — safe to re-run (v3.2.0)
- ✅ Foreign key constraints
- ✅ Offline-first architecture

### Security & Privacy

- ✅ All data stored locally — no mandatory cloud sync
- ✅ Content Security Policy (CSP) enforced
- ✅ WebView2 sandbox isolation
- ✅ No telemetry or tracking

---

## System Requirements

| Requirement | Minimum | Recommended |
|-------------|---------|-------------|
| OS | Windows 10 64-bit | Windows 11 64-bit |
| RAM | 8 GB | 32 GB (for local AI models) |
| Disk Space | 500 MB free | 10 GB (for GGUF models) |
| Display | 1024×768 | 1920×1080 |
| WebView2 Runtime | Latest | Latest |

---

## Installation Notes

### Fresh Install

1. Download `Gunnars Notebook_3.2.0_x64-setup.exe`
2. Double-click to launch the installer
3. Follow the wizard (Next → Install → Finish)
4. Start menu shortcut created automatically
5. Database initializes in `%APPDATA%\com.gunnar.notebook\` on first launch

### Upgrade from Previous Version

Installing v3.2.0 over any existing installation is **in-place** — no uninstall required. All user data in `%APPDATA%\com.gunnar.notebook\` is preserved. Database schema migrates automatically on first launch.

### AI Setup (Optional)

- **Local inference:** llama.cpp server with `qwen3:4b-instruct-2507-q4_K_M`; Ollama for vision (`qwen3-vl:4b`), OCR (`maternion/LightOnOCR-2:1b`), embeddings (`nomic-embed-text`)
- **Cloud fallback:** add OpenRouter API key in Settings → AI & Models (recommended for best results)
- App is fully functional without AI — all AI features degrade gracefully

---

## Version Information

| Field | Value |
|-------|-------|
| Application | Gunnars Notebook v3.2.0 |
| Release Date | 2026-05-20 |
| Build Target | x86_64-pc-windows-gnu |
| Rust Toolchain | Stable GNU (MSYS2 MinGW64) |
| Frontend | React 18 + Vite |
| Database | SQLite 3 — schema v13, WAL mode |
| WebView2 | Offline bundled (downloadBootstrapper) |

---

**Build completed by:** Claude Code
**Build date:** 2026-05-20
**Status:** ✅ Ready for immediate distribution
