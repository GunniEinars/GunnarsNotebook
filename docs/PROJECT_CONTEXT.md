# PROJECT CONTEXT

> **HISTORICAL / SUPERSEDED (last updated 2026-05-20, pre-Atlas / Ollama era).** This snapshot
> predates Atlas and does **not** describe the current runtime. For the current release see
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) (Gunnars Notebook / Atlas
> **v3.79.20**, certified runtime `71e1b77`, schema v41, tag `v3.79.20`). Kept for history.

This document contains factual, up-to-date information about the project.
It is the shared memory for all contributors and AI agents.

**Last Updated:** 2026-05-20

---

## 1. PROJECT OVERVIEW

- **Project name:** Gunnars Notebook
- **High-level purpose:** A comprehensive, fully offline project and knowledge management system with integrated local AI capabilities using Ollama.
- **Primary users:** Project managers, team leads, and knowledge workers.
- **Problem being solved:** Fragmented project tracking, document analysis, and the need for private, fully local AI assistance that works without internet connectivity.

---

## 2. CURRENT STATE

- **Development stage:** Production v3.1.0.
- **Major completed features:**
  - Dashboard with project overview, AtlasTodayCard, AtlasBriefingCard, and ProjectHealthCard.
  - Kanban board for task management.
  - Calendar integration with recurring events (Daily/Weekly/Monthly/Yearly + ends-on date).
  - Notebook with Knowledge Base management.
  - Profile customization.
  - Full Tauri backend with SQLite persistence (schema v13, PRAGMA user_version=13).
  - IPC bridge between React frontend and Rust backend.
  - Multi-model tiered AI architecture (local via Ollama, cloud via OpenRouter + Gemini).
  - Auto-start AI on app launch.
  - Heavy-gate logic for efficient model usage.
  - Qwen3 Vision integration for OCR and image analysis.
  - RFI Register with full CRUD and CSV export.
  - Transmittal Register with drawing register and print/CSV export.
  - Risk Register with likelihood × impact matrix (1–25).
  - Submittal Register with full CRUD.
  - **Email Intelligence Register** (`/emails` + ProjectDetail tab): paste raw email → AI extracts sender/subject/summary/urgency → conditional action buttons (Create Task, Raise RFI, Flag Risk, Add to Calendar) with AI pre-filled data; persistent cards with status workflow (new/noted/action_pending/resolved); stored as notes with `metadata.type='email_intel'`.
  - Atlas autonomous agent: project observation, urgency scoring, plan execution, approval gates, Telegram push, daily digest, learning loop, cross-project context, proactive questions (YES/NO via Telegram or in-app).
  - Project Health Score: per-project 0–100 score with portfolio average on Dashboard.
  - Meeting Intelligence task extraction: `actionItems[]` with per-item "Create Task" button.
  - Context window fix: LOCAL_POLICY 6 turns / 1200 chars, CLOUD_POLICY 2000 chars; sliding window compression.
  - PlaybookEngine wired at startup; local model prompting strengthened with construction PM patterns.
  - Playbooks UI page (/playbooks route) with 7 built-in playbooks: weeklyDigest, newDocumentScaffold, projectHealthCheck, rfiWorkflow, overdueChase, meetingMinutes, submittalChase.
  - PlaybookEngine threshold evaluation against observations; event triggers for rfi:created and task:updated.
  - Multi-action planning: urgency 9–12 → 2 actions/cycle; urgency >12 → 3 actions/cycle.
  - Reasoning field persisted to agent_action_log (schema v11); collapsible reasoning in AgentActionLog.
  - Portfolio pattern detection across projects (≥2 projects with shared issues).
  - Strengthened construction PM planning prompts with priority hierarchy and pattern recognition.
  - AtlasActivityStream: real-time activity feed with filters (All/Today/Done/Approval/Failed).
  - AtlasBriefingCard on Dashboard; AtlasActivity full-page at /activity route.
  - Per-project autopilot toggle (project.metadata.autopilot).
  - Custom workflow rules system: workflow_rules SQLite table (schema v12); 5 built-in construction rule templates; Rule Builder UI in Playbooks.tsx; ruleEngine.ts evaluates rules every observation cycle with 24h cooldown.
  - Performance Monitor consolidated into Settings → Performance tab (no longer a standalone page).

---

## 3. TECH STACK

- **Language(s):** TypeScript (Strict Mode), Rust.
- **Framework(s):** React 18, Vite, Tailwind CSS, Radix UI, Lucide React, Tauri 2.x.
- **Runtime / platform:** Native Desktop Application (Windows via Tauri).
- **Database(s):** SQLite via `rusqlite` (bundled, native Rust).
- **AI Integration:** Multi-model tiered architecture:
  - **Local inference backend:** llama.cpp (NOT raw Ollama)
  - **Primary/Worker:** qwen3:4b — all text generation (80% of tasks)
  - **Vision:** qwen3-vl:4b — image Q&A and OCR
  - **OCR (ingest):** maternion/LightOnOCR-2:1b
  - **Embeddings:** nomic-embed-text — semantic search / RAG
  - **Cloud fallback:** OpenRouter + Google Gemini 2.5 Flash Lite
- **Build Toolchain:** GNU only (`x86_64-pc-windows-gnu`), MinGW-w64 via MSYS2.

---

## 4. ARCHITECTURE SUMMARY

### High-level Structure

```text
Gunnars Notebook
├── src/renderer/          # React frontend (TypeScript)
│   ├── components/        # UI components
│   ├── pages/             # Page components
│   ├── lib/               # Services and utilities
│   │   ├── agentController.ts   # AI agent orchestration
│   │   ├── ollamaService.ts     # Ollama communication
│   │   ├── visionAgent.ts       # Vision/OCR logic
│   │   └── tauriAdapter.ts      # IPC bridge
│   └── types/             # TypeScript types
├── src/shared/            # Shared types
├── src-tauri/             # Rust backend
│   ├── src/
│   │   ├── main.rs        # App entry, AI auto-start
│   │   ├── commands.rs    # 50+ IPC handlers
│   │   ├── database.rs    # SQLite with migrations
│   │   └── ollama_client.rs # Ollama AI client
│   └── resources/         # App resources
└── docs/                  # Documentation
```

### AI Architecture (Multi-Model Tiered System)

```text
┌─────────────────────────────────────────────────────┐
│  Frontend (React)                                   │
│    └── agentController.ts                           │
│         ├── Worker (4B)   → llama.cpp (local)       │
│         ├── Vision (4B)   → llama.cpp (local)       │
│         └── Cloud         → OpenRouter / Gemini     │
└─────────────────────────────────────────────────────┘
                    │ IPC / HTTP
                    ▼
┌─────────────────────────────────────────────────────┐
│  Backend / AI Service                               │
│    ├── Rust Backend (Tauri)                         │
│    │    └── commands.rs (IPC handlers)              │
│    │                                                │
│    └── llama.cpp (Local Inference)                  │
│         ├── qwen3:4b (Worker — default)             │
│         ├── qwen3-vl:4b (Vision)                    │
│         ├── LightOnOCR-2:1b (OCR ingest)            │
│         └── nomic-embed-text (Embeddings)           │
└─────────────────────────────────────────────────────┘
```

### Data Flow

1. **User Action** → React Component
2. **Intent Analysis** → Router Model (1.5B)
3. **Execution** → Worker/Heavy Model or Tool (SQLite/FS)
4. **Response** → UI Update

---

## 5. DATABASE SCHEMA HISTORY

| Version | Tables Added |
| ------- | ------------ |
| v1–v5 | Core tables (projects, tasks, notes, events, settings, knowledge bases, time entries, etc.) |
| v6 | `notes.metadata` column |
| v7 | `agent_action_log`, `agent_approvals` |
| v8 | `agent_feedback` |
| v9 | `project_risks`, `project_submittals` |
| v10 | `agent_questions` |
| v11 | `agent_action_log.reasoning` column (ALTER TABLE) |
| v12 | `workflow_rules` |

---

## 6. RECENT CHANGES

### 2026-05-20 — v3.1.0 Email Intelligence Register + Recurring Events + Settings Consolidation

- **Email Intelligence Register**: full end-to-end feature. `EmailImportDialog` (paste + AI analysis), `EmailCard` (persistent card with conditional action buttons), `EmailRegister` (standalone `/emails` page + ProjectDetail "Emails" tab). AI extracts sender/subject/summary/urgency and suggests Create Task / Raise RFI / Flag Risk / Add to Calendar actions with pre-filled data. Storage: notes with `metadata.type='email_intel'`, zero schema changes. Status workflow: new → noted / action_pending → resolved.
- **Recurring events**: `expands_to()` in commands.rs now supports `until` timestamp (ends-on date). `event_create` and `event_update` read and persist `recurrence` JSON. `CreateEventDialog` and `EditEventDialog` both have a Repeat section: toggle, frequency selector, Never/On-date ends picker.
- **Settings consolidation**: Performance Monitor moved from standalone `/performance` route into Settings → Performance tab. Nav item and route removed.

### 2026-05-16 — v2.8.0 Custom Workflow Rules

- `workflow_rules` SQLite table (schema v12): full CRUD via `rule:create/list/update/delete/toggle/record_trigger` Rust IPC.
- `ruleEngine.ts`: evaluates all enabled rules against each observation cycle with 24h cooldown per rule+project.
- 5 built-in construction rule templates: Chase overdue RFIs (14d), Escalate late submittals (7d), Flag budget overruns (15%), Critical risk alert (score ≥15), Stalled project check (21d).
- Rule Builder UI in Playbooks.tsx: condition/threshold/action form + template one-click add; rule list with enable/disable and delete.

### 2026-05-16 — v2.7.1 Atlas Activity Stream & Transparency

- AtlasActivityStream: real-time activity feed; filter by All/Today/Done/Approval/Failed; expandable reasoning; polls every 5s + eventBus.
- AtlasBriefingCard on Dashboard; AtlasActivity full-page at /activity route with stats bar and CSV export.
- Per-project autopilot toggle (project.metadata.autopilot).

### 2026-05-16 — v2.7.0 Atlas Intelligence Enhancement

- Multi-action planning: urgency 9–12 → 2 actions/cycle; urgency >12 → 3 actions/cycle.
- `reasoning TEXT DEFAULT ''` column in `agent_action_log` (schema v11); collapsible in AgentActionLog.
- `detectPortfolioPatterns()` in observationLayer.ts; injected into planning prompt.
- Strengthened planning prompts with construction PM priority hierarchy and pattern recognition.

### 2026-05-16 — v2.6.1 Playbooks UI & Engine Wiring

- Playbooks page (/playbooks route); PlaybookEngine threshold evaluation against observations; event triggers for rfi:created and task:updated.
- 7 built-in playbooks registered: weeklyDigest, newDocumentScaffold, projectHealthCheck, rfiWorkflow, overdueChase, meetingMinutes, submittalChase.

### 2026-05-16 — v2.6.0 Foundation Fix

- LOCAL_POLICY maxHistoryTurns 2→6, response trim 400→1200 chars; CLOUD_POLICY trim 800→2000 chars.
- PlaybookEngine wired at startup in App.tsx.
- Local model prompting rewritten with concrete construction PM action block examples.

### 2026-05-14 — v2.3.0 Intelligence Sprint

- Project Health Score (`calculateHealthScore()` in `observationLayer.ts`; `ProjectHealthCard` on Dashboard).
- Atlas Asks Questions: `agent_questions` table (schema v10); Telegram YES/NO flow; in-app Yes/No buttons with pulsing badge; `agentQuestionService.ts`.

### 2026-05-13 — v2.2.0 Prestige Sprint

- Risk Register (`project_risks`, schema v9; `/risks` page; ProjectDetail tab).
- Submittal Register (`project_submittals`, schema v9; `/submittals` page; ProjectDetail tab).
- Meeting Intelligence task extraction (`actionItems[]`; "Action Items" card with "Create Task" button).
- AtlasTodayCard on Dashboard.
- Atlas observation extended: riskSummary + submittalSummary in AgentObservation.

### Feb 2026 — Initial Setup

- Renamed database to `gunnars.db`.
- Removed all legacy "Verkis" branding.
- Removed ComfyUI integration in favour of Qwen3 Vision.
- Switched local inference backend from raw Ollama to llama.cpp.
