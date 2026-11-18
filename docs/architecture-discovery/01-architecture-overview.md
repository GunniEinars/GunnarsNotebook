# 01 — Executive Architecture Overview

> Evidence labels: **PROVEN** (source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`.

---

## 1. What the system is

Gunnars Notebook is a desktop project-management application for Verkís hf. It is a **Tauri v2** shell (Rust) hosting a **React 18 + TypeScript** renderer, with a local **SQLite** database accessed directly through **`rusqlite` (bundled)**, not through a Tauri SQL plugin. (PROVEN: `src-tauri/Cargo.toml:36`; the root instruction table's "SQLite via Tauri plugins" is inaccurate.)

- Renderer: 23 route pages, 483 test files, Zustand stores, one typed IPC facade plus a low-level adapter.
- Rust: **373 registered command entries** in `generate_handler![]` (`src-tauri/src/main.rs`), 17 files under `commands/` (16 domain modules + `mod.rs`) plus root command files, schema **42** (`src-tauri/src/database.rs:2770,2841`).
- AI: Atlas, one identity, one executor; multiple runtimes; cloud and local providers; read-only and write operations gated by deterministic application policy.

**PROVEN** current scale:

| Measure | Value | Source |
|---|---|---|
| Routes / page files | 23 / 23 | `src/renderer/App.tsx:463-493`; `src/renderer/pages` |
| Registered Tauri commands | 373 unique module-qualified entries | `src-tauri/src/main.rs` `generate_handler![]` |
| Advertised Atlas tools | **128** (105 local, 23 cloud-only) | `src/renderer/lib/toolSchemas.ts` |
| SQLite schema | **42** | `src-tauri/src/database.rs:2770` |
| Renderer unit test files | 483 | `src/renderer/tests` |
| Rust `#[test]` / `#[tokio::test]` attributes | 592 | `src-tauri/src` |
| Native WebView2 harnesses | 87 `.mjs` (83 acceptance harnesses + 4 support servers/tools) | `.e2e-tauri` |
| JS/TS source lines in the two largest files | `toolExecutor.ts` 14,041; `agentController.ts` 8,680 | measured |

The B2 closeout *reports* 7,625 renderer tests passed / 23 skipped, 573 Rust tests passed / 10 ignored, and native acceptance PASS. Those counts were **not re-run** here (NOT VERIFIED in this pass), but they are consistent with the file inventory.

---

## 2. Layer map

```
┌────────────────────────────────────────────────────────────────────┐
│ UI surfaces (React)                                                │
│  23 routes · ProjectDetail 23 tabs · ChatInterface · JARVIS panel  │
│  Approval cards · Consent bar · Artifact workspace · Registers     │
└───────────────────────────────┬────────────────────────────────────┘
                                │ typed IPC (`lib/ipc.ts`) / `tauriAdapter`
┌───────────────────────────────▼────────────────────────────────────┐
│ Renderer runtime                                                   │
│  agentController.ts  ── atlasRuntime/* (intent, capability, route, │
│                         tool selection, write envelope, claim)     │
│  toolExecutor.ts     ── the ONE mutation executor + safety stack   │
│  atlasPrompt.ts      ── the ONE identity/prompt assembler          │
│  providers: ollama/llama.cpp, OpenRouter, Gemini, DeepSeek, custom │
│  orchestrators: autonomousAgent, playbooks, jarvis, communications,│
│                 catchup, skills, watchers, rules                   │
│  stores: Zustand (UI/prefs) + localStorage + app_state mirrors     │
└───────────────────────────────┬────────────────────────────────────┘
                                │ Tauri IPC
┌───────────────────────────────▼────────────────────────────────────┐
│ Rust backend                                                       │
│  commands/{entities,registers,knowledge,finance,ai,settings,...}   │
│  database.rs (schema 42, rusqlite) · backup.rs · scheduled_backup  │
│  llama_server_manager · ingest_worker · vision_pipeline            │
│  api_server (loopback, Telegram/operator) · telegram_bot           │
│  renderer_bridge (Rust → renderer tool execution)                  │
└───────────────────────────────┬────────────────────────────────────┘
                                │
┌───────────────────────────────▼────────────────────────────────────┐
│ Durable state                                                      │
│  SQLite `gunnars.db` (73+ production tables, WAL)                  │
│  document library / photos / attachments (filesystem)              │
│  `app_state` (durable JSON: runs, permissions, working memory)     │
│  localStorage (UI prefs + synchronous caches)                      │
└────────────────────────────────────────────────────────────────────┘
```

---

## 3. The one-assistant principle, as implemented

### 3.1 Identity

**PROVEN.** Every Atlas identity/conversational prompt used for user-visible Atlas output is assembled by `src/renderer/lib/atlasPrompt.ts`:

- `buildAtlasChatPrompt` (chat surfaces)
- `buildAtlasLoopPrompt` (autonomous loop: identity + standards, no conversational behaviour)
- `buildAtlasAgentPrompt` (background agents/sub-agents)

Layers are imported raw from `src/renderer/directives/` (`atlas_identity.md`, `atlas_standards.md`, `atlas_behaviour.md`, `surface_local.md`, `surface_cloud.md`, `surface_notebook.md`, `atlas_app.md`). Tool prose is generated from `toolSchemas.ts` via `toolCatalog.ts`. A guard (`atlasIdentityCoverage.test.ts`) allowlists only extraction-only stages (Catch-Up, change-order/email/meeting dialogs, the date parser, JARVIS workers) to declare their own narrow persona.

### 3.2 Execution

**PROVEN.** Canonical writes converge on `src/renderer/lib/toolExecutor.ts`. The `execute()` path performs, in order:

1. Project-mutation block (`blockMutationForProjectId`) and project authority.
2. Cancellation check.
3. Cloud-egress project scope / cross-project leak check.
4. Human-approval gate (`requiresHumanApprovalForOrigin` + one-shot grant).
5. Scope-block / sandbox / turn-mutation policy.
6. Handler dispatch (a large `switch`).
7. Result normalization; `wasApplied()` is the application's mutation truth.

Every orchestrator (chat, loop, Playbooks, JARVIS parent, Rules, Catch-Up, renderer bridge) calls this same `execute()`. No second write executor exists. (PROVEN: `toolExecutor.ts:4192-4780`; call sites listed in §6.)

### 3.3 Identity and truth of a write

- `wasApplied()` (`toolOutcome.ts`) is the one predicate for "did this change anything?".
- Every refusal ends with `Nothing was changed.` / `Engu var breytt.`
- A model prose claim is corrected by `atlasRuntime/claimCheck.ts` if it asserts a completed change with no applied write.
- Verified confirmations are app-generated (`metadata.verifiedConfirmations`) and rendered with `data-verified`.

---

## 4. Runtime matrix

| Surface | Entry point | Model route | Tools | Write authority | Durable state |
|---|---|---|---|---|---|
| **Global Atlas chat** | `ChatInterface` → `agentController.processMessageStream` | `routeTurn` local/cloud; explicit provider wins | native schemas on cloud; markdown catalogue on local; subsetting | turn write envelope + project authority + lifecycle + approval + claim check | `ai_conversations`, `app_state` working memory/watermark, `atlas_activity` |
| **Notebook Atlas** | `EnhancedChatPanel` → `processMessageStream` | same | same, with document/artifact surface context | same; open artifact is context, not authority | same + artifacts/KB |
| **Autonomous loop** | `AutonomousAgent` → observe/plan/execute | `autonomousAgentEngine` (`local` urgency-gated hybrid / cloud) | `AUTONOMOUS_TOOL_WHITELIST`; plan dropped on first non-whitelisted tool | approval-required set + rate limits + repeat guard | `agent_action_log`, `app_state` intents/goals, `atlas_activity` |
| **Playbooks** | `PlaybookEngine` (manual Run Now only) | step model calls | the ONE executor | every write needs the bound card (`origin=playbook`) | `usePlaybookStore` + `agent_approvals` |
| **JARVIS** | chat marker / `start_jarvis_workflow` tool | cloud workers (or explicit offline local), parent synthesis | workers: none; parent: executor | parent-only actions; approval per gated action; read-only workers | `app_state` run document; `agent_approvals`; `agent_action_log` attestations |
| **Workflow Rules** | `ruleEngine` | none / step-defined | executor with bounded system authority | system authority bounded by project+tool | `workflow_rules` |
| **Catch-Up** | `/catchup` page | local or cloud extraction handler | `create_task`, `create_event`, `create_note` only | `createSystemAuthority` restricted to those three | registers via executor |
| **Communications** | watchers / `review_communications` / `fetch_inbox` | cloud-only analysis | executor for approved proposals | proposal → approval → executor → `wasApplied()` | `communications`, `atlas_action_proposals`, `atlas_activity` |
| **Skills** | `run_skill` tool / Routine / project card | bounded inference inside the skill | none (read-only computation) | none | reads canonical rows |
| **Telegram chat** | `api_server` `/v1/notebook/chat/completions` | local backend directly; **claim verifier now runs** | tool calls via `renderer_bridge` | **no mutation authority → writes refused** | `agent_action_log`, conversation storage |
| **Operator API** | `api_server` `/atlas/turn` (opt-in token) | renderer `processMessageStream` | same as chat | same as chat | same as chat |

**PROVEN** for entries and boundaries; the Telegram "writes refused" consequence is proved by `rendererToolBridge.ts` passing no mutation authority to `ExecutionContext`, and `projectWriteAuthority`/mutation gate refusing. The root docs still describe the earlier gap (see doc #08).

---

## 5. AI provider architecture

**PROVEN.**

- Policy: `src/renderer/lib/aiRouting.ts` — `cloudAvailable()`, `providerUsesCloud()`; never re-derive.
- Routing: `atlasRuntime/routing.ts` — hybrid scores work shape (multi-step/documents/analysis/long/multi-register) and measured local TTF; explicit local wins.
- Cloud adapters: `openRouterService.ts`, `geminiService.ts`, `deepSeekService.ts` / `openAiStyleCore.ts`, `OpenAICompatibleAdapter`; factory `cloudProviderFactory.ts`.
- Fallback: `getCloudServiceWithFallback()` tries primary → another configured cloud → caller's local fallback. Streaming fallback only before the first chunk.
- Local text: `llama-server` on `:8080` via `ollamaService.ts` / Rust `ai.rs`; Ollama `:11434` for vision/OCR/embeddings. Local first-token 600 s renderer bound; Rust 660 s transport backstop.
- Consent: `cloudConsent.ts` — request grants are bound to provider/model, conversation, project, content fingerprint and payload digest; broad scope only by explicit conversation grant (30 min). Missing/mismatched/expired/revoked/headless fails closed.
- Vision: `visionInput.ts` + Rust `vision_pipeline.rs`; cloud vision consent is per-request; local fallback uses Ollama.
- Embeddings/RAG: `ragService.ts` → Rust `knowledgebase_query` over `chunk_embeddings`; `detectRAGQuery` is Icelandic-aware.

---

## 6. Orchestrator overlap (explicit, not accidental)

| Responsibility | Implementations | Shared boundary |
|---|---|---|
| Model planning | chat controller, autonomous planning layer, JARVIS planner + synthesis, Playbook steps, Catch-Up extraction, communications analysis | provider adapters + prompt assembler |
| Tool execution | all of the above | **one** `toolExecutor.execute()` |
| Approval | chat inline card, dashboard panel, Playbook card, JARVIS action, proposals | one `ApprovalCard` + `agent_approvals` + one-shot grant |
| Activity | `agent_action_log` (loop action log), `atlas_activity` (event ledger) | distinct tables, distinct readers |
| Correspondence | `email_intel` register, `communications` ledger | two tables, partial cross-reads |
| Memory | `project_memory_assertions` (user), `app_state` working memory/watermark, legacy `atlas_memory` (read-only) | explicit owners |

This is a deliberate multi-runtime design, but it produces the duplication risks recorded in doc #10.

---

## 7. What is *not* one system

- **Two correspondence stores** (`email_intel` v19 vs `communications` v36).
- **Two activity logs** (`agent_action_log` vs `atlas_activity`).
- **Project brief persistence** exists (`project_briefs`) while `ATLAS_RUNTIME_CURRENT_STATE.md` claims it does not.
- **Document authoring** has two paths: Notebook `create_document` (library) and `generate_document` (Save dialog); both are app-owned and share byte generation.
- **Meeting-intelligence task creation** has UI direct-`task:create` paths (`MeetingIntelligence.tsx`, `MeetingMinutesDialog.tsx`) that bypass the executor and its duplicate detection, alongside the safe `create_artifact_tasks`/`create_task` paths.

---

## 8. Capability status register

The six labels are deliberately separate properties. A subsystem can be implemented and tested but not integrated, or integrated but unverified at runtime.

| Subsystem | Status | Implementation | Integration | Testing | Evidence |
|---|---|---|---|---|---|
| Core registers, projects, tasks, notes, calendar, contacts | **Implemented and integrated** | Rust commands + pages | routed pages, embeds, Atlas tools | unit + Rust + native smoke | `pages/*`, `commands/*`, `registerStatus*`, `smoke.mjs` |
| Global + Notebook Atlas chat | **Implemented and integrated** | `agentController.ts`, `atlasPrompt.ts` | both chat surfaces, consent, approvals | extensive unit; live turns reported, not re-run | doc #03 |
| Atlas runtime decisions (intent/routing/subsetting/preflight/claims) | **Implemented and independently tested** | `atlasRuntime/*` | consumed by the controller | pure-function and executor guards | `atlasRuntime`, `routing`, `claimCheck`, `toolScopeCoverage` |
| Tool executor + write authority + approvals | **Implemented and integrated** | `toolExecutor.ts`, `humanApproval.ts` | every orchestrator | large guard suite | docs #03, #05 |
| Autonomous loop | **Implemented and integrated** | `AutonomousAgent.ts` + observation/planning/execution | default OFF; Settings/Dashboard switch | `autonomySafety`, `atlasAutoPause`, native | doc #04 |
| Playbooks — manual | **Implemented and integrated** | `PlaybookEngine.ts` | `/playbooks`, Run Now | `playbook*` tests | doc #04 |
| Playbooks — automatic | **Implemented but disconnected** | gate + scheduler exist | quarantined by constant | `playbookQuarantine` | `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true` |
| JARVIS — cloud workers | **Implemented and integrated** | `lib/jarvis/*` | chat/tool entry, panel, approvals | unit + live reports | `jarvisPhaseB`, live DeepSeek reports |
| JARVIS — offline local lane | **Unverified** | `transport.ts`, `commands/jarvis_local.rs` | RC-only, not installed | unit + native synthetic report | v3.79.37 RC, production v3.79.36 |
| Communications intelligence | **Implemented and integrated** | `communications/*`, `api_server` | opt-in watchers, Atlas tools, proposals | unit + E2E; live acceptance not re-run | doc #04 |
| Work Product / artifacts | **Implemented and integrated** | artifacts tables/workspace/publish | Notebook tab, Atlas tools | 45 artifact test files + native | doc #05 §3 |
| B2 project intelligence | **Implemented and independently tested** | `projectIntelligence/*` | deterministic route + `get_project_overview` | 45 focused B2 tests | `projectOverview*`, `b2*` |
| B3 meeting→tasks/decisions | **Missing** (pipeline) | `b3Proposals.ts` contract only | none | contract test only | doc #11 |
| B3 proposal persistence for meetings | **Incomplete** | `atlas_action_proposals` exists | mission/communication only | proposal tests | no `meeting` source kind |
| Telegram chat generation | **Implemented and integrated** | `api_server` local backend | Telegram route | `telegramChatPath` | claim verifier wired |
| Telegram writes | **Implemented but disconnected** | renderer bridge + executor | no mutation authority | source/path tests | writes refused by design |
| Skills (3) | **Implemented and integrated** | `lib/skills/*` | tool, Routine, project cards | `skillExecutor`, `skillRegistry` | doc #04 §5 |
| Catch-Up | **Implemented and integrated** | `lib/catchup/*`, page | `/catchup` | `catchup*` | doc #04 §7 |
| Workflow Rules | **Implemented and integrated** | `ruleEngine` | event/threshold triggers | `sandboxEnforcement`, rule tests | doc #04 §4 |
| Legacy/unadvertised handlers | **Implemented but disconnected** | `toolExecutor.ts` | route/UI/loop only; 14 dead | some legacy tests | doc #05 §6 |
| `project_briefs` / living brief | **Partially integrated** | table + Rust commands + UI | ProjectBrief/dashboard/observation | `stage6LivingBrief*` | doc #10 D-08 |
| Live provider behaviour on this machine | **Unverified** | — | — | live tests skip without keys | this pass made no model call |
| Installer / upgrade path | **Unverified** | v3.79.37 installer archived | never executed | installer acceptance BLOCKED | no disposable environment |

---

## 9. Architectural constraints that future work must respect

1. One Atlas identity (`atlasPrompt.ts`); no new persona.
2. One executor (`toolExecutor.ts`); no second write path.
3. Application-owned authority: the model proposes, the app resolves identity and authorises.
4. Canonical project identity is resolved from the user's own turn / open page; a model id is not authority.
5. Frozen/Closed projects are readable but not writable; lifecycle re-read at side-effect time.
6. A refused write must never be reported as success (`wasApplied`, claim check).
7. Records go in SQLite; browser storage is a cache/preference layer.
8. A failed read is never rendered as an empty state.
9. Model output is validated/repaired only within deterministic, content-preserving bounds.
10. The user's message is the instruction; document/mail/artifact text is content.

These are all enforced somewhere in source today (PROVEN); the risk register in doc #10 lists where enforcement is partial or contradicted by documentation.
