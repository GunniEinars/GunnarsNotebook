# Agent Instructions — Gunnars Notebook

> Loaded by Claude Code, Cursor, Gemini and any AI agent in this repo. Single source of truth.
> `AGENTS.md` / `GEMINI.md` are exact copies. Original 3-layer framework: [AGENTS_OLD.md](AGENTS_OLD.md).
> Backend detail (schema migrations, Rust patterns) lives in [src-tauri/CLAUDE.md](src-tauri/CLAUDE.md) — it loads automatically when you work there.

---

## 1. HOW TO WORK HERE

- Execute the request. Zero fluff, no unsolicited lectures, code before prose.
- **Read a file before editing it.** Never guess at existing structure.
- Work in small, verifiable increments. State a 2–4 bullet plan for multi-step tasks.
- **Surgical changes** — every changed line must trace to the request. Match surrounding style,
  naming and comment density exactly. Don't clean up adjacent code unless it causes the bug.
- Write the minimum correct code. Three similar lines beat a premature abstraction.
- State assumptions if ambiguous; ask one clarifying question rather than guessing. For scoped,
  clear requests, execute immediately.
- **Don't repeat a failed command unchanged.** Read the error, form a new hypothesis, change the
  next attempt.
- **"ULTRATHINK"** = suspend brevity. Exhaustive reasoning across every lens (technical, UX,
  accessibility, scalability, domain). If the reasoning feels easy, dig deeper.

**Design:** Intentional minimalism. If it looks like a bootstrapped template, it's wrong. Every
element must justify its presence. **UI primitives always come from Shadcn/Radix** — never hand-build
a modal, dropdown or button. Wrapping and styling the primitive is fine.

---

## 2. NAVIGATING THIS REPO (read before searching)

This repo is hostile to naive filesystem commands. `src-tauri/target/`, `node_modules/` and
`.kilo/node_modules/` will hang a recursive Bash command for minutes.

- **Use the Grep/Glob tools** — they respect `.gitignore`. Bash `grep -r` / `find` / `du` do **not**.
- If you must use Bash, **scope the path** (`grep -rn x src/renderer/lib`), never the repo root.
- **Files over 1,500 lines: never read whole.** Grep for the symbol, then read that range.
  The 17 offenders — regenerate this list with
  `find src src-tauri/src -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.rs' \) | xargs wc -l | awk '$1>1500'`:
  `agentController.ts` (4402), `toolExecutor.ts` (3943), `knowledge.rs` (3379), `telegram_bot.rs` (2420),
  `registers.rs` (2369), `Settings.tsx` (2320), `database.rs` (2297), `finance.rs` (2184),
  `api_server.rs` (2100), `CatchUp.tsx` (2035), `entities.rs` (1958), `EnhancedChatPanel.tsx` (1948),
  `settings.rs` (1843), `ollamaService.ts` (1769), `ai.rs` (1647), `ingest_worker.rs` (1639),
  `Notebook.tsx` (1533).
- `docs/BUILD_STATUS.md` is **134 KB** and `docs/APP_STATUS.md` is **41 KB** — grep them, never `cat`.
  Both lag the code; trust the source and this file over them.
- Start narrow, widen only if needed. But when correctness requires the whole file, read the whole
  file — never trade understanding for tokens.

---

## 3. STACK

| Layer | Technology |
|---|---|
| Frontend | React 18 (TypeScript), Tailwind, Framer Motion, Zustand |
| Desktop shell | Tauri v2 (Rust) — **NEVER Electron** |
| Database | SQLite via Tauri plugins — **schema v24** |
| Build | Vite (frontend), Tauri CLI |
| Charts / UI | Recharts, Shadcn UI + Radix |

### AI configuration (cloud-primary)

| Role | Model | Backend |
|---|---|---|
| Primary text (cloud) | `google/gemini-3.1-flash-lite` (OpenRouter) / `gemini-3.1-flash-lite` (Gemini direct) | OpenRouter / Google |
| Primary text (local) | `qwen3.5:4b` (Qwen3.5-4B Q4_K_M GGUF) | **llama.cpp / llama-server :8080** |
| Vision | `qwen3-vl:4b-instruct` | Ollama :11434 (keep_alive 600s) |
| OCR | `maternion/LightOnOCR-2:1b` | Ollama :11434 (keep_alive 120s) |
| Embeddings | `nomic-embed-text:latest` | Ollama :11434 (keep_alive 60s) |

- **Backend split (CRITICAL):** the local main TEXT model runs on **llama-server :8080**, NOT Ollama.
  Ollama :11434 serves *only* vision, OCR and embeddings. Both `ai_stream_chat` and
  `ai_text_chat_blocking` route through `BackendRouter` honoring `AI_BACKEND="llamacpp"`
  (`constants.rs`). `top_p`/`top_k`/`stop` are ignored on llama.cpp — only temp + max_tokens + tools.
- **Routing:** `aiProvider === 'openrouter'` → cloud; `'ollama'` → local; `'hybrid'` → task-dependent.
- `think: false` must be injected for any model starting with `qwen3` or `gemma4`.
- **Local reasoning mode:** Qwen3.5 enables thinking in its own chat template. llama-server launches
  with `--reasoning off` (`constants::reasoning_mode()`; override `GNN_REASONING=on`) — a think block
  is unaffordable at CPU generation speeds. Settings → AI → Performance exposes a per-request toggle
  (`AiSettings.localThinking`, default off) that sends `chat_template_kwargs: {enable_thinking: true}`
  — no restart, **interactive chat only**. Enforced by `streamChatResponse(..., allowThinking=false)`:
  only `agentController`'s chat path passes `true`, so digest/summaries stay non-thinking and the
  Atlas loop (`executeChatRequest`) never sees it.
- **A think block must be capped or it will not terminate.** `--reasoning-budget 512`
  (`constants::reasoning_budget()`, override `GNN_REASONING_BUDGET`) is the only thing that bounds
  it — the per-request `reasoning_budget` JSON field is silently ignored. Uncapped, one RFI date
  question ran 2,600+ reasoning tokens / 5 min without answering. Capped it takes ~67s and gets the
  answer *right* where the fast path got it wrong. Reasoning streams on `delta.reasoning_content`
  (never `delta.content`) → re-emitted as the `ai-stream-reasoning` event to keep the stall watchdog
  alive.
- **`--threads` is tuned, not `get_physical()`.** On this 2P+8E+2LP-E CPU, all 12 cores measured 13%
  slower prefill / 17% slower generation than 8. `optimal_thread_count()` uses ⅔ of physical cores;
  re-run `llama-bench -t 4,6,8,10,12` before changing it. Override: `GNN_LLAMA_THREADS`.
- **Never pass `--chat-template` to llama-server.** `--jinja` (on by default) uses the GGUF's own
  template, which is what drives Qwen3.5 tool-call formatting; forcing `chatml` silently breaks tool
  calling. Launch args have one source of truth: `build_server_command()` in `llama_server_manager.rs`.
- **Cloud providers:** `cloudProvider` union = `'openrouter' | 'gemini' | 'openai-compatible'`.
  Ollama Cloud was removed; store migration v20 maps saved `'ollama'` → `'openrouter'`. Note
  `aiProvider === 'ollama'` (the fully-local stack) is unrelated and stays. Gemini 2.5 was retired
  upstream — `cloudProviderFactory` + `api_server` auto-migrate `2.5-flash-lite`→`3.1-flash-lite`
  and `2.5-flash`→`3.5-flash`.
- **Atlas loop engine:** `autonomousAgentEngine` (`'local' | 'cloud' | 'inherit'`, default `'local'`)
  picks the engine for the autonomous loop independently of chat. `'local'` is an **urgency-gated
  hybrid** — routine cycles run free on qwen3.5:4b, but a cycle with urgency ≥
  `autonomousCloudUrgencyThreshold` (default 10) escalates its whole plan step to cloud. Two
  resolvers in `planningLayer.ts`: `autonomousUsesCloud()` (base, urgency-independent) and
  `autonomousUsesCloudForUrgency(score)` (per-cycle).

### Swapping the local model — checklist

The qwen3:4b→qwen3.5:4b swap broke four things at once and the whole test suite stayed green,
because "which backend serves this model" was hand-derived in each place. Ask
[`aiRouting.ts`](src/renderer/lib/aiRouting.ts) instead of re-deriving it, and work this list:

1. `MODELS.foreground` in `models.ts` + `default_foreground_model()` in `constants.rs`, and add
   the new GGUF to `default_gguf_model_path()` **above** the legacy fallbacks.
2. `grep -rn "<old-model-id>" src src-tauri/src` — every string match. Watch for prefix matching
   (`startsWith('qwen3.5')` matched the unrelated Ollama tag `qwen3.5:397b-cloud`).
3. Bump the `useAiSettingsStore` persist `version` + add a migration; `foregroundModel` is fixed,
   so overwrite any stored value.
4. `tokenManager.ts` context/output limits — keep the legacy ids so stale state still resolves.
5. **Re-measure, don't assume.** `llama-bench -m <gguf> -t 4,6,8,10,12 -p 512 -n 128` for the
   thread default, and `-p 512,2048,4096` for depth. Update `TTF.prefillTokPerSec` and the perf
   comments with measured numbers — the previous ones were invented and all wrong.
6. Verify against a live llama-server before trusting the app: non-thinking reply, thinking reply
   (capped), and a native tool call under `--jinja`.
7. `npm run test` + `npx tsc --noEmit` + **`npm run test:e2e:tauri`** — only the last one exercises
   boot → IPC → Rust → SQLite, which is where all four of those bugs lived.

### Build rules (Windows GNU) — non-negotiable

- Toolchain: **MSYS2 MingW64**, target `x86_64-pc-windows-gnu`.
- PATH must include `C:\Users\goe\msys64\mingw64\bin` **and** `C:\Users\goe\.cargo\bin`.
  From Git Bash: `export PATH="/c/Users/goe/.cargo/bin:/c/Users/goe/msys64/mingw64/bin:/c/Users/goe/nodejs:$PATH"`.
- **Always build via `build.ps1`** — never `npm run build:tauri` directly.
- **NEVER `cargo clean` before building** — causes linker error 53 with MSYS2.
- Bump `src-tauri/Cargo.toml` **and** `src-tauri/tauri.conf.json` together before every build.
- **Keep every `.ps1` pure ASCII.** PowerShell 5.1 reads a BOM-less script as ANSI, so a
  UTF-8 em-dash decodes to a CP1252 smart quote — inside a quoted string that terminates it
  early and the file stops parsing. This silently broke `build.ps1` for several commits.
  `npm run lint:ps1` gates both syntax and encoding; run it after touching any script.

### Development workflow

- **NEVER test AI features in the browser** (`localhost:5173`) — no backend access.
  Use `npm run dev:tauri` (or `dev:tauri:rust`) for the native window.
- `GUNNARS_DB_PATH` overrides the SQLite path (honored at boot *and* reconnect). Use it for isolated
  testing — never test against the real DB at `%APPDATA%/com.gunnar.notebook/database/gunnars.db`.
- **Tests:** `npm run test` (vitest unit, 261), `npm run test:e2e` (Playwright — Vite frontend only,
  NO backend), `npm run test:e2e:tauri` (native WebView2 WebDriver harness in `.e2e-tauri/` — the
  real app: boot → IPC → Rust → SQLite → DOM). The Tauri harness needs `cargo install tauri-driver`
  plus an `msedgedriver.exe` matching the WebView2 major version — see `.e2e-tauri/README.md`.
- Other commands: `npm run lint`, `npm run type-check`, `npm run gen:bindings`.

### Source control

- `origin` → `https://github.com/GunniEinars/GunnarsNotebook.git` — **PRIVATE** (proprietary Verkís hf.
  code; never make public). Default branch `main`. Auth via Git Credential Manager.
- A machine-local `.git/hooks/post-commit` hook **auto-pushes every commit to GitHub**. Commits are
  therefore outward-facing — commit in small verifiable increments, and end messages with the
  `Co-Authored-By: Claude …` trailer.
- **Secret hygiene:** real API keys / Telegram tokens live in SQLite (`*.db`) and `.env*`, both
  git-ignored. Never hardcode them in tracked source.

---

## 4. CRITICAL CODING PATTERNS (MANDATORY)

Hard rules derived from real bugs in this codebase. Never violate them.

### IPC / Tauri

```typescript
// BEST — the typed facade (lib/ipc.ts) builds the correct arg shape for you.
const rfis = await ipc.rfi.list(projectId);
await ipc.note.update(id, { metadata });   // → { id, data: { metadata } }
await ipc.rule.create(rule);               // → { rule }  (NOT { data })

// OK — only for commands not yet in ipc.ts
const result = await tauriAdapter.invoke('rfi:list', { projectId });

// WRONG — blocked by CSP/CORS in WebView2
const result = await fetch('http://localhost:9001/...');
```

- **Prefer `ipc.*` over raw `tauriAdapter.invoke()`.** The adapter guesses arg-wrapping by
  string-matching the command name (`_create` → `{ data }`, `_update` → `{ id, data }`). That
  heuristic **fails silently at runtime** (payloads are `any`) for flat update payloads and for
  commands whose Rust param isn't `data` (e.g. `rule_create(rule)`). `ipc.ts` encodes it once.
- IPC naming: frontend colons (`discipline:list`), Rust underscores (`discipline_list`).
- Every new Rust `#[tauri::command]` must be in `generate_handler![]` in `main.rs` **and** get a
  typed wrapper in `lib/ipc.ts`.
- **Types come from Rust, not by hand.** `lib/bindings/` is ts-rs-generated; frontend types derive
  from it (`export interface Rfi extends Omit<RfiWire, 'status'|'priority'> { … }`) so a Rust rename
  fails frontend compilation. Regenerate with **`npm run gen:bindings`** — never bare `cargo test`,
  never hand-edit `lib/bindings/*`. Core entities in `shared/types` use `number` timestamps.
- `window.open()` is blocked in WebView2 — use the hidden-iframe pattern in `exportUtils.ts`.
- `window.alert / confirm / prompt` **return null/false in WebView2** (the action silently no-ops).
  Use toast + `ConfirmDialog`; for text input use an inline `Input`, never `prompt()`.

### React

```typescript
const { success, error } = useToast();     // or: const toast = useToast(); toast.error(title, msg?)

<ConfirmDialog open={!!deleting} onOpenChange={v => !v && setDeleting(null)} onConfirm={handleDelete} />
//                               ^^^^^^^^^^^^ the prop is onOpenChange, NOT onCancel

emitDataChanged({ type: 'rfi', action: 'create', id: rfi.id });  // cross-component refresh
window.addEventListener(DATA_CHANGED_EVENT, handler);            // listen
```

- `useAutonomousAgentStore`: the field is **`isEnabled`**, not `enabled`.
- Radix `SelectItem` must never have `value=""` — use a sentinel like `'all'` (empty string crashes Radix).
- `AnimatePresence` + `.map()`: every element needs a `key`. `<>` can't hold one — use `<Fragment key={…}>`.
- **Legacy field names:** runtime data is camelCase (`dueDate`/`createdAt`/`assignee`) but some legacy
  types (`agentContext.Task/Note`) *declare* snake_case. RFI uses `responseDue` (not dueDate),
  `rfiNo` (not rfiNumber), `subject` (not title). Transmittals use `title`, not `subject`. Status enum
  is `'in-progress'` (hyphen); Rust deliverable/phase SQL uses `in_progress` internally. Task
  "completed this week" = `completedAt`, not `updatedAt`. In legacy agent code read the real field
  via `??` fallback, not the declared type.

### Export / print

Every export must have: **(1)** `printHtmlReport(html)` from `exportUtils.ts` — iframe, not popup;
**(2)** CSV via `downloadCSV` (handles BOM + `\r\n`); **(3)** toast on success *and* failure;
**(4)** `@page { margin: 0mm }` + `body { margin: 16mm }` to kill the WebView2 header strip.
**`<tfoot>` trap:** WebView2 repeats `<thead>`/`<tfoot>` on every printed page — move totals out of
the table into a `no-break` div.

---

## 5. PROJECT CONTEXT

Engineering PM app for **Verkís hf.** (Icelandic engineering consultancy). Icelandic-language content,
ÍST 35:2018 construction contract workflows. Schema **v24** (history: `src-tauri/CLAUDE.md`).

### Registers

| Register | Storage | Route | IPC |
|---|---|---|---|
| RFI Log | `rfis` (21 cols) | `/rfis` | `rfi:*` |
| Change Orders | `change_orders` | `/change-orders` | `co:*` — includes Tilkynning subtype |
| Tilkynning um breytingu | `change_orders.notes` JSON, `subtype:'tilkynning'` | — | A4 Verkís form, AI extraction, .docx export |
| Transmittals | `transmittals` (v18) | `/transmittals` | `transmittal:*` |
| Risks | `project_risks` | `/risks` | `risk:*` |
| Submittals | `project_submittals` | `/submittals` | `submittal:*` |
| Procurement (Útboð) | `procurement_packages` + `procurement_bidders` (v22) | `/procurement` | `procurementPackage:*`, `procurementBidder:*` |
| Design Coordination (Samræming) | `coordination_milestones` + `coordination_interfaces` (v23) + `coordination_readiness` (v24) | `/coordination` | `coordinationMilestone:*`, `coordinationInterface:*`, `coordinationReadiness:{upsert,list}` |
| Email Intelligence | `email_intel` (v19) | `/emails` | `emailIntel:*` |
| Meeting Minutes (Fundargerð) | `meeting_minutes` (v21) | calendar / project intel | `meetingMinutes:*` — FS-013-05 data in `data` JSON |
| Photo Documentation | localStorage meta + `photos/<projectId>/` | project tab | mode-aware AI analysis |
| Tímayfirlit (Hours) | `project_disciplines` + monthly tables | finance tab | schema v14 |
| Contacts | `project_contacts` (v17) | `/contacts` | `contact:*` + `extractFromRegisters` |

Procurement traffic-light and coordination RAG are **computed in TS at read time**
(`lib/procurement/`, `lib/coordination/`), never stored. Coordination is **standup-driven — no ACC
API by design.**

**Inter-register chains** (`registerChainService.ts`) → rendered via `ChainSuggestionBanner`:
RFI→CO (rich prefill), RFI overdue→Risk, Risk→Task, CO→Budget note, Email→RFI,
Photo safety→Risk / quality→Task / receipt→Cost, Coordination blocked→Risk / overdue→Task.
Meeting action items naming two disciplines → suggested `create_interface`.

### Atlas autonomous agent

- **Loop:** observe → plan → execute, dynamic interval 3h–35min by urgency. Zero-urgency skip,
  14-day dedup, note-spam guard.
- **Approval gate:** all `create_*` register tools require approval; alerts go to Telegram with ✅/❌
  inline keyboard. Outbound alerts pass `alertQuality.ts` (rejects truncated/short/garbled/repetitive
  text, 6h dedup, `⚠️ Atlas alert — <project>` header) — never a raw model fragment.
- **Memory:** decisions extracted to `atlas_memory` (v20), top-5 injected into the planning prompt.
  UI at `/memory`. `atlasMemory.ts` has 4 spam guards (tool gate, keyword gate, dedup, 5/day cap).
- **Self-trigger suppression:** 90s cooldown after each action so Atlas doesn't re-observe its own writes.
- **Multi-action:** urgency > 9 → 2 actions/cycle; steps 2+ bypass the inter-step rate limit.
- **Fallback:** cloud failure → local; TTF timeout → consent dialog or auto-fallback.

---

## 6. DEFINITION OF DONE (run every item)

1. **`npx tsc --noEmit` → 0 errors.** A build with TypeScript errors is not a finished build.
2. **Pattern propagation** — after fixing a bug in one file, grep the renderer for the same pattern
   and fix every instance. The register pages (RFI, Risk, Transmittal, CO, Email, Submittal,
   Procurement, Coordination) share patterns: fix all or fix none.
3. **Scope audit** — for every file touched, ask whether the same issue exists in a related page,
   component or service.
4. **Every user-facing action** must satisfy all three: it works in WebView2 (no `window.open`, no
   direct `fetch`, no missing IPC registration); it tells the user (toast on success *and* failure —
   silent outcomes are bugs); it handles failure gracefully (errors surfaced, never swallowed).
5. **Exports** — verify iframe (not popup), `downloadCSV` helper, toast feedback. Every time.
6. New Rust command in `generate_handler![]`; new Tauri capability in `tauri.conf.json`.

---

## 7. KEY FILES

| File | Purpose |
|---|---|
| `src/renderer/lib/ipc.ts` | **Typed IPC facade — prefer for all new IPC.** Encodes correct arg shapes |
| `src/renderer/lib/bindings/` | ts-rs-generated types from Rust (source of truth). `npm run gen:bindings`. Never hand-edit |
| `src/renderer/lib/tauriAdapter.ts` | Low-level IPC transport + channel map |
| `src/renderer/lib/exportUtils.ts` | `printHtmlReport()`, `downloadCSV()` |
| `src/renderer/lib/agentController.ts` | Atlas chat routing, tool parsing, ROUTE_REGISTRY (4402 lines) |
| `src/renderer/lib/toolExecutor.ts` | All tool handlers (3943 lines) |
| `src/renderer/lib/toolSchemas.ts` | Live tool catalog. Invariant: advertised ⊆ `isValidToolName` gate ⊆ implemented |
| `src/renderer/lib/autonomousAgent/observationLayer.ts` | Observe all registers, urgency scoring, health trend |
| `src/renderer/lib/autonomousAgent/planningLayer.ts` | Cloud+local prompts, tool list, cloud-escalation resolvers |
| `src/renderer/lib/autonomousAgent/executionLayer.ts` | Rate limiting, approval gate, `isWithinCycle` |
| `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` | Loop, self-trigger suppression, reactive subscriptions |
| `src/renderer/lib/autonomousAgent/reportingLayer.ts` | Action log (1000-row cap), daily digest / morning brief |
| `src/renderer/lib/autonomousAgent/alertQuality.ts` | Outbound Telegram alert gate |
| `src/renderer/lib/atlasMemory.ts` | Memory extraction, loading, prompt formatting |
| `src/renderer/lib/registerChainService.ts` | Inter-register chain rules |
| `src/renderer/lib/coordination/` | RAG (`trafficLight.ts`), `heatmap.ts`, `interfaceTemplates.ts`, `meetingSync.ts` |
| `src/renderer/lib/procurement/trafficLight.ts` | Bid-validity traffic light |
| `src/renderer/store/useAiSettingsStore.ts` | Zustand — AI provider, models, keys, migrations |
| `src/renderer/components/layout/navItems.ts` | **Single source of truth for nav** (`NAV_ITEMS`) — imported by BOTH `Header.tsx` and `Layout.tsx`. Add nav items HERE only; every href needs an App.tsx route |
| `src/renderer/pages/ProjectDetail.tsx` | 19 project tabs, all register embeds |
| `src/renderer/components/dashboard/AutonomousAgentPanel.tsx` | Approval panel, edit-before-approve, Telegram polling |
| `src/renderer/components/changeorder/ChangeNotificationDocx.ts` | Tilkynning → editable .docx (hours col must be a plain number) |
| `src-tauri/src/commands/` | 8 domain modules — see `src-tauri/CLAUDE.md` |
| `src-tauri/src/database.rs` | Schema migrations v1–v24 |
| `src-tauri/src/main.rs` | `generate_handler![]` — must register every new command |
| `src-tauri/src/telegram_bot.rs` | Bot polling, two-way approval callbacks, `/status` + `/projects` read path |
| `.e2e-tauri/smoke.mjs` | Native WebView2 end-to-end harness (`npm run test:e2e:tauri`) |
| `docs/APP_STATUS.md`, `docs/BUILD_STATUS.md` | Feature matrix / build changelog. **Large + lag the code — grep, don't cat** |
