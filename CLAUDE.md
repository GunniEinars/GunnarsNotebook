# Agent Instructions — Gunnars Notebook

> Loaded by Claude Code, Cursor, Gemini and any AI agent in this repo. Single source of truth.
> `AGENTS.md` / `GEMINI.md` mirror this file (their §0 is a shorter summary that defers to
> CLAUDE.md §0); release notes are kept identical in all three. Original 3-layer framework: [AGENTS_OLD.md](AGENTS_OLD.md).
> Backend detail (schema migrations, Rust patterns) lives in [src-tauri/CLAUDE.md](src-tauri/CLAUDE.md) — it loads automatically when you work there.

---

## 0. ATLAS AGENTIC FOUNDATION v1 — FROZEN

**Status:** certified and closed, 2026-09-21, app version `3.58.5`, tag
`atlas-agentic-foundation-v1-2026-09-21`. High-level baseline:
[ATLAS_FOUNDATION_V1.md](ATLAS_FOUNDATION_V1.md). Delivery history:
[ATLAS_EVOLUTION_PLAN.md](ATLAS_EVOLUTION_PLAN.md). Live backlog: [POST_READY_BACKLOG.md](POST_READY_BACKLOG.md).

**Do not reopen the architecture.** No new router, no new assistant, no new executor, no
intelligence tiers, no workers, no Mission engine rewrite. The next phase is **PM workflow /
product work** on a new branch (`feature/atlas-pm-workflows`) built *on* these primitives.

### The invariants. Do not accidentally undo one.

1. **One Atlas identity.** Every surface composes from `src/renderer/directives/` via
   `buildAtlasChatPrompt` / `buildAtlasLoopPrompt` / `buildAtlasAgentPrompt`. Never write a new
   `You are a …` system prompt; new tools come from `toolSchemas.ts`, never prose.
2. **One tool executor** — `toolExecutor.ts`. Every mutation, from every surface (chat, autonomous
   loop, Telegram/API bridge, Routines, approved Mission actions), goes through it. A second
   executor is how the guards drift apart.
3. **One Skill executor** — `runSkill()`. One registry, one validator, one renderer. A Skill
   declares its own `routingHints`; the prompt's routing guidance is rendered from the registry.
4. **One Mission evaluator**, and **one Activity writer**.
5. **Canonical project/entity identity.** The application resolves the target; the model never
   supplies the authoritative id. `ProjectScopeState` is the turn's message-derived scope:
   `trusted` · `ambiguous` · `explicit_unresolved` · `none`.
6. **An explicit ambiguous or unresolved project reference vetoes project-scoped writes** for the
   whole turn. The active project is a legitimate scope **only** when the message carries no
   conflicting explicit reference. This veto sits *below* the model, in `toolExecutor`, and the
   deterministic regex fast paths carry the same scope and permission the LLM path does.
7. **A review/analysis turn cannot mutate the project.** `TurnMutationPolicy` is derived from the
   user's own message and enforced below the model; project-write tools are not even offered. An
   explicit write request always wins — do **not** invert this to "no write verb means no writes":
   Icelandic reports a state change without an imperative (`RFI-ASH er enn í vinnslu`), and that
   inversion was caught refusing legitimate updates by the native E2E.
8. **No provider-owned authority.** The provider is a transport. Cloud, Hybrid and Local execute
   through the same executor with the same guards; routing never changes what a write may touch.
9. **`wasApplied()` is mutation truth.** A refused write must never be announced as a success, and
   the refusal sentence "Nothing was changed." is a contract read by `toolExecutor`, `claimCheck`,
   the action log and the Telegram bridge.
10. **No model-derived Mission completion.** Completion is deterministic from domain state.
11. **ONE ATLAS is cloud-first with a pinned default, not a closed model list.** A fresh profile
    resolves to the OpenRouter snapshot `deepseek/deepseek-v4.1-flash-1017` (DeepSeek V4.1 Flash
    1017); DeepSeek Direct (`deepseek-flash`) is the same model on the vendor API. An explicit
    stored selection — another OpenRouter model, Gemini Direct, DeepSeek Direct or a custom
    endpoint — always wins and is never rewritten. Explicit Local (`aiProvider='ollama'`) is
    always honoured. Routing never changes what a write may touch; cloud consent
    (`cloudConsent.ts`) and bounded retry only *before* output begins are unchanged. Native
    provider tools are capability-gated (`nativeToolCapabilityForRequest`) and fall back to the
    textual action protocol when the provider states no support.
12. **Local `run_skill` is deliberately not advertised.** The deterministic "Atlas Reviews" surface
    reaches the same executor with no model call.
13. **No workers. No blanket Mission permissions.** The only Mission write is an approval-gated
    `create_follow_up_task`, executed verbatim through `toolExecutor`; approval is per action and
    never persistent.
14. **Semantic events are intentionally ephemeral.** An event while the app is closed does not fire
    later; the Routine/Mission fallback sweep recovers from current database state.
15. **Authority chain, in order:**
    `model proposes → application resolves → application authorizes → toolExecutor executes →
    wasApplied verifies → Activity records truth.`

**Added in 3.69.0 (the project workspace) — the same standing as 1-15:**

16. **The user describes outcomes; Atlas routes capabilities.** `atlasRuntime/capability.ts` decides
    which product capability a request needs before inference. Destination selection is the
    application's job.
17. **No destination question when the intent is clear.** Asking "would you like this in the
    Notebook?" when a durable work product is obviously wanted destroys the assistant experience. Ask
    only on real ambiguity (two candidate targets, no trusted project, an authority expansion).
18. **The current UI surface is CONTEXT, not authority.** An open artifact resolves "edit this"; it
    never authorises a write to a different document, and it is ignored when the call names something
    else or belongs to another project.
19. **Artifact content is NOT canonical project truth.** A sentence in a plan creates nothing. Entity
    links store `(type, id)` and display labels resolve from the live register, so an artifact cannot
    become a stale shadow register.
20. **Canonical project changes still go through the existing authority** — `targetResolution`,
    the write envelope, project lifecycle, `wasApplied`. The artifact layer adds no second writer.
21. **Artifact edits are writes.** `writePredicate` classifies `edit_` and `publish_` as writes, so
    the sandbox, the review-turn veto and the lifecycle gate see them. A publish files a document and
    records a publication: two durable rows.
22. **Model prose is never a verified confirmation.** A model writing "✓ Task created" produces plain
    prose — and a correction, because that is a claim.
23. **Verified confirmations are app-generated only.** The line is built from a tool result that
    passed `wasApplied()` and rendered from `metadata.verifiedConfirmations` with `data-verified`;
    the channel is one a model cannot write to.
24. **False-claim detection is RESPONSE-claim based, not command-intent based.** Every answer is
    inspected for material change claims regardless of how the user's turn was classified. Evidence —
    this turn's applied writes, earlier verified writes in the same conversation, the Activity ledger
    — is what clears a claim.
25. **A single-item request may not silently fan out.** One named target authorises its register and
    its kind, and nothing else (`writeEnvelope.ts`); a compound or unclassifiable request widens.
26. **A correction is visible but is not model prose.** `claim_correction` entries are shown,
    persisted and auditable, and excluded from every model-history build.
27. **Artifact revisions are recoverable.** Restore APPENDS a revision reproducing the older one;
    history is never destroyed. Autosave updates the current revision — typing is not a revision.
28. **The human and Atlas edit the same artifact.** One document, one revision model — never an "AI
    draft" beside a "manual draft".
29. **Yfirferð remains intake, not shadow truth.** Review output feeds artifact material and
    SUGGESTS canonical changes; the text of a document authorises nothing.
30. **The professional document format is app-owned.** The model supplies content; the renderer
    supplies the Verkís livery, the layout, the pagination and the escaping. A missing value renders
    as `Óstaðfest`, never as a blank.
31. **One Atlas identity and one executor (1 and 2 above) cover the artifacts too.** There is no
    Notebook assistant, no document agent and no second memory system.
32. **Frozen / Closed / unreadable project policy applies to artifact writes.** Read a frozen
    project's artifact; create, edit and publish are refused through the same gate as `create_rfi`.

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
  The 18 offenders (measured at 3.43.0) — regenerate this list with
  `find src src-tauri/src -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.rs' \) | xargs wc -l | awk '$1>1500'`:
  `toolExecutor.ts` (5286), `agentController.ts` (4399), `knowledge.rs` (3507), `Settings.tsx` (2995),
  `database.rs` (2630), `registers.rs` (2490), `telegram_bot.rs` (2447), `api_server.rs` (2298),
  `finance.rs` (2184), `CatchUp.tsx` (2074), `toolSchemas.ts` (2022), `entities.rs` (2007),
  `ingest_worker.rs` (1954), `EnhancedChatPanel.tsx` (1942), `system.rs` (1889), `settings.rs` (1843),
  `ai.rs` (1691), `Notebook.tsx` (1677). The previous list had drifted by up to 1,000 lines and was
  missing `toolSchemas.ts` and `system.rs` entirely — regenerate it, do not trust it.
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
| Database | SQLite via Tauri plugins — **schema v28** |
| Build | Vite (frontend), Tauri CLI |
| Charts / UI | Recharts, Shadcn UI + Radix |

### AI configuration (cloud-primary)

| Role | Model | Backend |
|---|---|---|
| Primary text (cloud) | `deepseek/deepseek-v4.1-flash-1017` (OpenRouter, intended default) / `deepseek-flash` (DeepSeek Direct) | OpenRouter / DeepSeek |
| Primary text (local) | `qwen3.5:4b` (Qwen3.5-4B Q4_K_M GGUF) | **llama.cpp / llama-server :8080** |
| Vision | `qwen3-vl:4b-instruct` | Ollama :11434 (keep_alive 600s) |
| OCR | `maternion/LightOnOCR-2:1b` | Ollama :11434 (keep_alive 120s) |
| Embeddings | `nomic-embed-text:latest` | Ollama :11434 (keep_alive 60s) |

- **Backend split (CRITICAL):** the local main TEXT model runs on **llama-server :8080**, NOT Ollama.
  Ollama :11434 serves *only* vision, OCR and embeddings. Both `ai_stream_chat` and
  `ai_text_chat_blocking` route through `BackendRouter` honoring `AI_BACKEND="llamacpp"`
  (`constants.rs`). `top_p`/`top_k`/`stop` are ignored on llama.cpp — only temp + max_tokens + tools.
- **Routing:** `aiProvider === 'openrouter'` → cloud; `'ollama'` → local; `'hybrid'` → task-dependent.
  A cloud selection with no usable credential routes local under this policy and prepends an
  app-authored notice; explicit Local never falls back to cloud.
- **Cloud-first default (ONE ATLAS).** A fresh profile stores `aiProvider='openrouter'`,
  `cloudProvider='openrouter'`; Rust `default_settings()` and the `settings.ai_provider` column
  default are `openrouter` (`commands/settings.rs`, `database.rs`). Only an OpenRouter selection
  with **no stored model** resolves to the pinned `deepseek/deepseek-v4.1-flash-1017` snapshot
  (`lib/defaultCloudRoute.ts`). An explicit stored model, Gemini Direct, DeepSeek Direct
  (`deepseek-flash`) or a custom endpoint always wins and is never rewritten; other OpenRouter
  models remain manually selectable. `resolveCloudSelection` is the documented precedence.
- **Cloud content is permissioned (B2 final closure).** Every Atlas cloud dispatch — Hybrid's
  automatic route, the TTF/error fallback, the follow-up tool loop, history compression and the
  vision pre-pass — asks `lib/cloudConsent.ts` before it constructs a provider request. A provider
  selection is **not** consent. A one-request grant is bound to the provider/model, conversation,
  project, content fingerprint and prepared-payload digest; the only broad scope is the user's
  explicit “Allow for this conversation (30 min)”. Missing, mismatched, expired, revoked or
  headless authorization fails closed with a notice that says nothing was sent. A follow-up is a
  new provider request and re-checks the live grant. Never call a cloud adapter on a chat path
  without this gate.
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
- **Cloud providers:** `cloudProvider` union = `'openrouter' | 'gemini' | 'deepseek' | 'openai-compatible'`.
  Ollama Cloud was removed; store migration v20 maps saved `'ollama'` → `'openrouter'`. Note
  `aiProvider === 'ollama'` (the fully-local stack) is unrelated and stays. DeepSeek Direct is a
  first-class provider (`deepseek-flash`, encrypted `deepseek_api_key`/`deepseek_model`, schema
  v37) and is never appended as another primary's fallback. Gemini 2.5 was retired upstream —
  `cloudProviderFactory` + `api_server` auto-migrate `2.5-flash-lite`→`3.1-flash-lite` and
  `2.5-flash`→`3.5-flash`.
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

### Application branding (ONE ATLAS) - non-negotiable

- The owner-approved artwork is preserved at `src-tauri/icons/source/one-atlas-logo-master.png`;
  `one-atlas-icon-square.png` is the transparent icon input. Never regenerate, recolour or
  substitute the logo.
- `node scripts/resize-icon.js` writes the real Windows ICO (16/24/32/48/64/128/256), the Tauri PNG
  set, `public/icon.ico` and the UI/splash derivatives. `src-tauri/build.rs` declares the icon
  inputs, because Cargo otherwise does not rerun the resource step and the EXE keeps the old icon.
- The app has **no system tray**; do not add one for branding.
- The future installer icon is explicit: `bundle.windows.nsis.installerIcon = "icons/icon.ico"`.
  Desktop and Start Menu shortcuts take their icon from the installed EXE.
- Record and limits: `docs/ONE_ATLAS_BRANDING.md`.

### Development workflow

- **NEVER test AI features in the browser** (`localhost:5173`) — no backend access.
  Use `npm run dev:tauri` (or `dev:tauri:rust`) for the native window.
- `GUNNARS_DB_PATH` overrides the SQLite path (honored at boot *and* reconnect). Use it for isolated
  testing — never test against the real DB at `%APPDATA%/com.gunnar.notebook/database/gunnars.db`.
- **Tests:** `npm run test` (vitest unit, 320), `npm run test:e2e` (Playwright — Vite frontend only,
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

### Dates

**Every user-facing date goes through [`dateFormat.ts`](src/renderer/lib/dateFormat.ts)** —
`formatDate` / `formatDateTime` / `formatDateShort` / `formatTime`. It renders `15.10.2026`
by **assembling the string from the date's own fields — it does NOT ask Intl for a locale.**
That is not fussiness: **WebView2 can ship trimmed ICU data**, and a missing locale does not
throw — `toLocaleDateString('is-IS')` silently falls back to the machine locale, which on an
en-US install renders exactly `10/15/2026`. The unit tests passed the whole time because Node
has full ICU. A test that green-lights a bug the user is staring at is worse than no test, so
`dateFormat.test.ts` now asserts the **literal** output, never the shape. The app had 85 bare `toLocaleDateString()` calls, which follow the **machine** locale:
on this en-US Windows install a task due 15 February rendered `2/15/2026`. Plus 65 `en-GB`, 6
`en-US` and 3 `is-IS`. Dates here are contractual — IST 35 deadlines, RFI response dates, bid
validity — so an ambiguous one is a hazard, and `3/4/2026` is simply unreadable. Use `toIsoDate()`
(**never** a display format) for `<input type="date">`, filenames and sort keys. Guard:
`dateFormat.test.ts`. The sweep also removed the last per-file copies — a local `formatDate`
that wrapped `toLocaleDateString` became self-recursive when the body was rewritten, so
`DeliverablesTracker` recursed until the stack blew. If a file needs a date, import it.

### Money — [`currencyFormat.ts`](src/renderer/lib/currencyFormat.ts)

The date rule, applied to money, and for the same reason. **Every user-facing amount goes
through `formatCurrency` / `formatNumber`** — they assemble the digits (`486.500.000 kr.`)
and never ask Intl for a locale. `Intl.NumberFormat('is-IS', { currency: 'ISK' })` does not
throw on a WebView2 with trimmed ICU data; it silently renders the machine locale's format.
Guard: `currencyFormat.test.ts` asserts the **literal** output, and `localeDiscipline.test.ts`
fails on any `Intl.NumberFormat` outside the module.

- **Project money is ISK.** The hand-over PDF formatted `en-US`/`USD`, printing a 486.500.000 kr.
  budget as `$486,500,000` on a Verkís contract document. `costTrackingService.formatCurrency`
  and `timeTrackingService.formatCost` both defaulted to USD as well — those are project budget
  and labour cost, not billing. **`pricingConfig.ts` is the one place USD is correct** (AI API
  pricing is quoted in dollars by the provider) and is allowlisted in the guard.
- **The date sweep damaged money.** It was a codemod over `toLocaleString()`, which caught
  `Number.prototype.toLocaleString` alongside `Date.prototype.toLocaleString`. Ten places ended
  up rendering money and counts through `formatDateTime`: project budgets on `ProjectCard`,
  `ProjectDetail`, `HandoverView` and the exported report all showed a **date in 1985**, and
  `atlasRiskNarrativeService` handed Atlas `"07.01.1970 03:47"` as a project's pending cost
  impact to reason about. `tsc` cannot see this — both sides are `number`. `localeDiscipline.test.ts`
  has a rule for it specifically.
- **Times were never swept at all.** 21 `toLocaleTimeString([], …)` calls followed the machine
  locale, so every timestamp read `2:30 PM` on an en-US install instead of `14:30`. Use
  `formatTime`. `formatDateLong` exists for the two client-facing places that want
  `15. október 2026`, and `MONTHS_IS_SHORT` is exported for callers building their own label.

### Export / print

Every export must have: **(1)** `printHtmlReport(html)` from `exportUtils.ts` — iframe, not popup;
**(2)** CSV via `downloadCSV` (handles BOM + `\r\n`); **(3)** toast on success *and* failure;
**(4)** `@page { margin: 0mm }` + `body { margin: 16mm }` to kill the WebView2 header strip.
**`<tfoot>` trap:** WebView2 repeats `<thead>`/`<tfoot>` on every printed page — move totals out of
the table into a `no-break` div.

---

## 5. PROJECT CONTEXT

Engineering PM app for **Verkís hf.** (Icelandic engineering consultancy). Icelandic-language content,
ÍST 35:2018 construction contract workflows. Schema **v30** (history: `src-tauri/CLAUDE.md`).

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
| Generated documents | `{app_data_dir}/library/<kbId>/` + a `knowledge_base_documents` row | notebook Sources | `create_document` tool / Results panel Export |
| Tímayfirlit (Hours) | `project_disciplines` + monthly tables | finance tab | schema v14 |
| Contacts | `project_contacts` (v17, `is_internal` v29) | `/contacts` | `contact:*` + `extractFromRegisters` |
| Team (roster view) | derived from `project_contacts.is_internal` + `task.assignee` — no table of its own | `/team` | reuses `contact:list` / `task:*` |

Procurement traffic-light and coordination RAG are **computed in TS at read time**
(`lib/procurement/`, `lib/coordination/`), never stored. Coordination is **standup-driven — no ACC
API by design.**

**Inter-register chains** (`registerChainService.ts`) → rendered via `ChainSuggestionBanner`:
RFI→CO (rich prefill), RFI overdue→Risk, Risk→Task, CO→Budget note, Email→RFI,
Photo safety→Risk / quality→Task / receipt→Cost, Coordination blocked→Risk / overdue→Task.
Meeting action items naming two disciplines → suggested `create_interface`.

### Contacts extraction was orphaning every row it created

`contact_extract_from_registers()` pulled names out of RFI/CO/submittal columns but never
selected `project_id` alongside them, and hardcoded `projects:'[]'` on every insert. Every
auto-extracted contact — which is most of them, since that's the whole point of the button —
belonged to **no project**, so it silently vanished from every project-scoped Contacts tab and
from anything (like the Team page) that filters contacts by project. `extract_and_link_contacts_impl()`
now selects `project_id` per source row and, for a contact that already exists, backfills the
project onto its `projects` array instead of skipping it — so re-running extraction (or booting
past schema v29, which runs it once automatically) self-heals every previously orphaned row from
the register data that's still there. Guard: `commands::registers::contact_extraction_tests` in
`registers.rs`, which replays the exact bug against a real on-disk SQLite DB.

A second, compounding bug lived entirely in the renderer: `ContactsRegister.tsx`'s manual
"linked projects" picker sent `projects: JSON.stringify(linkedProjectIds)` — a pre-stringified
JSON string — while the Rust side does `data.get("projects").map(|v| v.to_string())`, which is
correct for a `Value::Array` (produces the array's own JSON text) but **re-encodes a `Value::String`
with an extra layer of quoting**. So every project link made by hand through the Contacts UI was
stored double-encoded, and `JSON.parse()` on read got back a string, not an array — `Array.isArray()`
then silently dropped it. Atlas's `create_contact` tool path was never affected; it already sent
`projects` as a raw array. Fixed by sending the array, not `JSON.stringify(array)`, matching what
Atlas's path did all along. **The lesson generalizes: never call `JSON.stringify` on a field the
Rust side treats as a generic `serde_json::Value` and re-serializes itself — send the structured
value, let one layer own the encoding.**

**`project_contacts.is_internal`** (schema v29) distinguishes Verkís staff from external
client/contractor/consultant contacts, so the Team page (`/team`) can show a roster instead of
everyone who's ever emailed the project. "Who's working on what" is a **name match** against
`task.assignee` (`lib/teamRollup.ts`) — option A from the plan, not a new `assigneeContactId`
schema column (option B). This is deliberately the cheap version: `assignee` is free text typed
into `EditTaskDialog`, matched trimmed + case-insensitive, **never accent-stripped** ("Jón" and
"jon" are different people until proven otherwise). If name drift turns out to lose real
assignments in practice, that's the signal to build option B — a real foreign key — not a reason
to add fuzzier matching to option A. Drag-and-drop between the unassigned pool and a member's
card (or between two members) reuses the Kanban board's `react-dnd` `'TASK'` drag type, so a drop
target only ever needs `item.id`.

### Images and ingest

- **Chat**: pasted/attached images already route to cloud vision when the provider is cloud
  (`visionInput.ts` → Gemini or OpenRouter, which accept images natively); local falls back to
  Ollama `qwen3-vl:4b`. That path was fine.
- **Notebook upload** goes through Rust `ingest_worker`. Upload writes a **placeholder** onto the
  `knowledge_base_documents` row and leaves extraction to the worker. The worker stored its result
  in `asset_text`/chunks/embeddings and **never wrote back**, so an ingested image kept its
  ~180-char placeholder: 0 KB in the Sources panel, and document analysis handed Atlas the
  placeholder instead of what the vision model read. `sync_document_content()` closes that loop for
  images and OCR'd PDFs; its SQL is a const (`DOCUMENT_CONTENT_SYNC_SQL`) with Rust unit tests,
  because a silent failure there is invisible.
- **Cloud vision in ingest was unreachable.** It called `openrouter_client::get_api_key()`, which
  reads the `OPENROUTER_API_KEY` **env var** — real keys live in SQLite. So every upload used local
  CPU vision regardless of provider, and Gemini users had no cloud path at all.
  `resolve_cloud_vision()` now reads `settings_get()` and honours `ai_provider` (cloud first when
  cloud is selected, local first on the fully-local stack, each falling back to the other). Those
  two env-var helpers were deleted rather than left to mislead again.
- Every vision backend shares `VISION_SYSTEM_PROMPT` and `parse_vision_json()` so they return the
  same `VisionResult` shape.

### Writes must resolve positively — never guess the row

`update_task` / `update_project` / `update_event` used to end their lookup with "use the most
recently updated row as a reasonable default". It is not. Sixteen title-only `update_task` calls
wrote every change to a single row — each write made that row the most recent — while reporting
success under the requested names. One task was renamed and re-dated sixteen times, fifteen were
untouched, and the log showed the same id on all sixteen lines.

- **Resolution lives in [`targetResolution.ts`](src/renderer/lib/targetResolution.ts)**:
  `resolveWriteTarget()` returns `resolved | ambiguous | not-found` and never picks a fallback.
  Pure (no IPC) so the matching rules are unit-testable.
- **`title` is a rename, not a selector.** `pickUpdateReference()` prefers `id`, then
  `targetName`, then `title` — and flags the last case so the caller **deletes `title` from the
  update payload**. Applying a lookup title as a rename is what corrupted the row.
- **Scope by project** when `projectId`/`_projectName` is present — two projects routinely hold a
  task with the same name.
- **Confirmations read back the row that was written** (`result.title`, `result.dueDate`), never
  the request. Dates render as dates; `formatTimestampAsDate()` exists because confirmations used
  to echo raw epoch ms.
- **A refused write must not be announced as a success — check
  [`wasApplied()`](src/renderer/lib/toolOutcome.ts) before composing any confirmation.**
  `toolExecutor` refusing correctly is only half the job: `agentController.buildNaturalConfirmation`
  builds its opening sentence purely from the REQUEST parameters and appends the tool result. During
  a live Ölgerðin re-baseline that rendered twelve lines of `"task" updated (status → todo, due →
  2026-09-10).` immediately in front of twelve `Nothing was changed.` refusals — the dates were the
  ones *asked for*, and the row was the literal word `"task"`, the fallback when a call carries only
  an id. Every write that refuses returns `metadata: { notApplied: true }`; `wasApplied()` also
  honours the older `Error:` / `Nothing was changed.` text conventions, and treats unknown shapes as
  applied (a missing confirmation on a real write is worse than a redundant one).
  **Both surfaces share this one predicate.** The autonomous action log had the same bug from the
  other direction: `executionLayer.isErrorContent` was prefix-only (`error`, `failed`, `could not`
  …) and every resolver refusal starts with an ordinary word — "No task matching …" — so a refused
  write was recorded in the log as a *successful action*. It now delegates to `wasApplied()`.
- **Every refusal in `targetResolution.ts` ends with the sentence "Nothing was changed."** That is a
  contract, not decoration — `wasApplied()` reads it, and it is the only signal for handlers that
  predate the metadata flag. Keep it on any refusal branch added there.
- **A truncated candidate list invites a fabricated id.** `MAX_LISTED` is 25, not 8: at 8 a
  thirteen-task project showed eight ids and the model invented UUIDs for the rest. When the list
  *is* truncated the message says how to get the remainder and "Do NOT guess an id".
- **The workspace snapshot must carry task ids, not just titles.** `getContextSnapshot()` /
  `_getMinimalContext()` inject every open task title, status, priority and due date into live
  context. That is enough for Atlas to ANSWER "why are these dates outdated" without calling
  `list_tasks` — and then it has no id to act with. Asked to re-baseline, it derived one from the
  only id in sight, the project's: `64517cf7-…-1`, `-2`, `-3`. Every write refused. **Data that
  supports reasoning but not action is a trap** — if a snapshot names a row Atlas can change, it
  carries the row's id. Cloud lists ids for all projects; local only for the project in focus,
  because 36 chars × every task does not fit the budget.
- **A batch intent gets a batch tool — `update_tasks`.** A re-baseline is ONE intent; issuing it as
  twelve `update_task` calls gave the model twelve independent chances to guess an id with no
  shared listing between them. `update_tasks` resolves every row against one snapshot, writes what
  matched, refuses the rest **by name**, and reports the split honestly (a batch where nothing
  matched returns `notApplied`). Guard: `batchTaskUpdate.test.ts`.
- **Ids must survive to the next turn — [`workingSet.ts`](src/renderer/lib/workingSet.ts).**
  Conversation history stores only `user` and `assistant` *prose*; tool results are never kept as
  messages. So turn 1 "analyse the Ölgerðin tasks" runs `list_tasks` and gets 65 rows with ids, and
  turn 2 "yes, re-baseline them" sees only the model's own prose — no ids at all. With a schema that
  asks for an id and no id in context, the model invents a scheme: `task_olgerdin_008`, then
  `Ölgerðin-1 … Ölgerðin-6`. Every write refused correctly and nothing happened, which is safe and
  useless. Every `list_*` handler now calls `recordListing()`, and the ids render into the
  **`# Live context` tail** (`AtlasLiveContext.workingSet`), capped per mode
  (`WORKING_SET_CAP` — local 12, cloud 60) because the local directive reserve leaves ~2 KB of
  slack. It is a **recall aid, not an authority**: writes still resolve through
  `targetResolution.ts`. Cleared whenever the conversation id changes — one conversation's task ids
  must never be offered in another. Guard: `workingSet.test.ts`.
- **The candidate list prints once per burst.** A model that guesses one id guesses six in one
  parallel batch; six refusals rendered the same 25-row wall six times, burying the reason and
  eating the local budget. `describe()` repeats the full list at most once per 30s per identical
  candidate set and points back at it after that.
- **A tool must return the field the question is about — withholding it forces the invention
  grounding is meant to prevent.** Asked why Ölgerðin's task dates were outdated, Atlas produced a
  confident baseline-and-dependency analysis with specific months. It had no dates: `list_tasks`
  returned `[status] title (ID: id)` and `get_project_context` returned `[status] title`. Neither
  carried one. `list_tasks` now states each due date, flags `OVERDUE` against today rather than
  leaving the model to compare epochs, says `no due date` instead of omitting the field, and anchors
  the list with today's date. Guard: `listTasksGrounding.test.ts`. **Before adding a read tool, ask
  what question it will be asked and whether its output can answer it.**
- A non-UUID in an `id` field is deliberately treated as a name — models put titles there.
- **This applies to the registers too, via `resolveRegisterTarget()` in `toolExecutor.ts`.**
  All seven register updates (`update_rfi`, `update_change_order`, `update_risk`,
  `update_submittal`, `update_transmittal`, `update_bidder`, `update_interface`) once demanded a
  literal UUID. Nothing was corrupted — every Rust update guards existence and returns `Err`, and
  `tauriInvoke` re-throws — but a PM says "RFI-004", never a UUID, and on a 4B CPU model a failed
  tool call costs a whole re-plan cycle; in the autonomous loop the work then simply does not
  happen. Registers carry **two** identifying strings (a reference number *and* a subject/title),
  so `registerLabel()` builds a composite `"REF — Title"` label and `resolveWriteTarget`'s
  substring tier matches either half. Resolution stays strict: exactly one row, or refuse with the
  candidate list. An exact match deliberately beats a superset.
- Guards: `targetResolution.test.ts` (rules), `updateTaskTargeting.test.ts` (the incident,
  replayed through the real executor with a mocked adapter) and `registerTargeting.test.ts`
  (the same wiring across the registers, both halves: resolves by reference, refuses when
  ambiguous/unknown) and `confirmationHonesty.test.ts` (a refusal is never announced as applied,
  and a truncated list never reads as the whole set).

### Starting a project from documents

The scaffold pipeline is **project-first**: `createAndExtractSession(projectId, …)` cannot run
without a project. The UI used to mirror that literally — the Scaffold button only rendered when
the notebook already had a linked project — which made the new-project case a dead end and showed
the button mainly where it was least needed.

- **New Project with AI → "Set up from documents"** now creates the project **and** its notebook,
  links them, sets `useNotebookResultStore.selectedKbId`, and lands on the Notebook page ready for
  uploads. It must never navigate to `/notebook` without creating those first.
- **Notebook scaffold button** renders whenever the notebook has documents. Linked project →
  "Scaffold into project"; no project → "Create project from these documents", which runs
  `create_project_from_documents` through `toolExecutor` (one code path for button and Atlas).
- `create_project_from_documents` **links** an existing `knowledgeBaseId` instead of creating a
  second notebook and copying the files into it.
- Guard: `scaffoldEntryPoints.test.ts`.

### Notebook documents — templates and real files

- **Templates have ONE home:** [`lib/notebookTemplates.ts`](src/renderer/lib/notebookTemplates.ts).
  `TEMPLATE_FRAME` carries the rules that must never vary — grounding ("Not stated", never
  infer, never invent an identifier), source language, status icons, and the `show_result`
  route — and `withTemplateFrame()` prepends it to every body. `BusinessTemplates.tsx` and
  `StudioPanel.tsx` are pure renderers. **Never inline a prompt in a template component.**
- Two templates used to instruct fabrication ("generate a realistic register scaffold" when no
  drawings were found; "create a logical sequence" when no dates were found). In construction an
  invented drawings register or programme is indistinguishable from a real one and gets acted on.
  `notebookTemplates.test.ts` fails on any affirmative fabrication phrasing, and requires every
  register template to say what to do when the sources are empty.
- **Real files:** `create_document` (tool) → [`browserDocGenerator.ts`](src/renderer/lib/browserDocGenerator.ts)
  `renderDocumentBytes()` produces genuine PDF / DOCX / XLSX / MD from Markdown (tables, headings
  and bullets survive) → `knowledgebase:writeLibraryFile` writes it to
  `{app_data_dir}/library/{kbId}/` → `knowledgebase:addDocument` files the Markdown as a
  searchable source. `generate_document` does the same but through a save dialog, for documents
  going out to a client.
- `doc.save()` and `<a download>` do NOT work in WebView2. That is why the generator has to
  return bytes; it sat unreachable behind the dev-only browser mock for exactly this reason.
- The Rust `knowledgebase_generate_document` now saves **caller-supplied bytes**. It used to take
  Markdown and "convert" it — `format:'pdf'` wrote an HTML file with a print script and
  `'docx'` wrote Markdown, while reporting success for the requested format.
- **`generate_document` existed as a tool but had no UI path to it.** A user looking at an Atlas
  result in [`ResultPanel.tsx`](src/renderer/components/notebook/ResultPanel.tsx) had exactly one
  "Export" button, and it only ever called `create_document` — a real PDF/DOCX/XLSX, but filed
  into the notebook library, never handed to the user. There was no button anywhere that reached
  `generate_document`'s save dialog; getting a file onto disk meant typing a chat request and
  hoping Atlas picked the right tool. The Export dropdown now has two sections — "Save to
  notebook library" (`create_document`, unchanged) and "Save as file" (`generate_document`,
  native Save As dialog) — same four formats, same generated bytes, different destination. A
  cancelled save dialog is not an error (`generate_document` returns a "cancelled by user"
  string, not an `Error:`/`Failed` prefix); the handler checks for that explicitly rather than
  toasting a failure the user caused on purpose.

### Atlas identity — how the prompt is built (MANDATORY reading before touching any prompt)

Atlas is the assistant. There is **one** identity and it has **one** definition. Every surface —
global chat, notebook chat, the autonomous loop, background agents, playbooks, and the Telegram/API
endpoint in Rust — composes from the same layered directives in `src/renderer/directives/`:

| Layer | File | Who gets it |
|---|---|---|
| WHO | `atlas_identity.md` | **Everything**, including the loop and `api_server.rs` (via `include_str!`) |
| HOW WELL | `atlas_standards.md` | Chat, the autonomous loop, background agents |
| HOW | `atlas_behaviour.md` | Chat surfaces only — **never** the loop (it answers strict JSON) |
| WHAT NOW | `surface_local.md` / `surface_cloud.md` / `surface_notebook.md` | Per transport / per mode |
| WHERE | `atlas_app.md` | Cloud always; local only when the message looks like an app-help question |
| Tools | *generated* by `toolCatalog.ts` from `toolSchemas.ts` | Per surface |

- **Assembly lives in [`atlasPrompt.ts`](src/renderer/lib/atlasPrompt.ts)** — `buildAtlasChatPrompt`
  (chat), `buildAtlasLoopPrompt` (identity + standards, no behaviour), `buildAtlasAgentPrompt`
  (identity + a one-line role). **Never write a new `You are a …` system prompt.** Anything that
  produces user-visible output goes through `buildAtlasAgentPrompt`; only pure extraction stages
  (JSON extractors, OCR, the date parser) may declare their own narrow persona, and they are
  allowlisted in `atlasIdentityCoverage.test.ts`.
- **The directive files carry no `{{placeholders}}`.** Volatile values (date, live workspace data,
  memories, cross-context) are appended by the assembler as a real `# Live context` section.
- **Ordering is load-bearing.** Static layers first, volatile tail last, so llama.cpp reuses the KV
  cache for the whole directive across turns in a session. Do not interleave live data.
- **Never hand-write a tool list in prose.** `renderToolCatalog(surface)` generates it from
  `toolSchemas.ts`, grouped by a name-derived key. Add a tool to `toolSchemas.ts` (and to
  `LOCAL_TOOL_NAMES` if local needs it) and the directive updates itself. On local **no native tool
  schemas are sent** — the generated markdown IS the model's whole tool knowledge, so an omission
  there makes a register invisible, not merely slower.
- **Local budget:** the assembled local directive is ~23.5 KB (measured 23,520 chars). `LOCAL_DIRECTIVE_RESERVE_CHARS` (24000) reserves it, `DEFAULT_LOCAL_CONTEXT_CHARS` (26000) is the total budget, and
  `getLocalPolicy()` derives RAG/summary budgets from the **slack above the reserve**, not the
  total. `atlasPrompt.test.ts` fails if the directive outgrows the reserve.
- **Budget overflow is loud, never silent.** `promptBudget.ts` guarantees the user's message always
  survives with at least `USER_FLOOR_CHARS`; a system prompt that alone exceeds the budget logs
  `DIRECTIVE TOO LARGE`. (The previous inline version went negative and replaced every local user
  message with the literal string `"..."`.)
- Guard tests: `atlasPrompt.test.ts`, `atlasIdentityCoverage.test.ts`, `promptBudget.test.ts`,
  `toolInvariant.test.ts`.

### Atlas must be able to WORK every surface, not just read it

Gunnars Notebook could already create a contact, log a fundargerð and move a
deliverable — every backend command was implemented and registered. **Atlas
could not**, because the tool layer stopped at `list_contacts`. It could
describe the address book and not write to it. Coverage is now:

| Surface | Read | Change |
|---|---|---|
| Projects / Tasks / Calendar / Notes | `list_*` | `create_*`, `update_*`, `update_tasks` |
| RFI, CO, Risk, Submittal, Transmittal | `list_*` | `create_*`, `update_*` |
| Procurement (Útboð) | `list_procurement` | `create_procurement_package`, `update_procurement_package`, `add_bidder`, `update_bidder` |
| Coordination (Samræming) | `list_coordination` | `create_coordination_milestone`, `update_coordination_milestone`, `create_interface`, `update_interface` |
| Contacts | `list_contacts` | `create_contact`, `update_contact` |
| Deliverables (Afurðir) | `list_deliverables` | `create_deliverable`, `update_deliverable` |
| Meeting minutes (Fundargerð) | `list_meeting_minutes` | `create_meeting_minutes` |
| Emails / Finance / Site photos | `list_emails`, `list_finance_rows`, `list_photos` | read-only for now |
| Schedule | `check_schedule` | `reschedule_project` (computed from dependencies) |

- **Guard: `assistantCoverage.test.ts`** — asserts every surface has its read AND
  change tools advertised, gated and implemented, and that each new `update_*`
  resolves through `resolveRegisterTarget` rather than trusting an id.
- **Photos are a renderer-side store** (localStorage via `photoDocumentationService`), not a Rust table — `list_photos` reads the same service the Photo Documentation tab does, so Atlas sees exactly what the user sees.
- **Watch for a legacy unadvertised handler before adding a case.** `toolExecutor`
  already carried `create_deliverable` / `update_deliverable` / `list_deliverables`
  / `list_finance_rows` cases that nothing advertised — they took the id on faith,
  reported `result?.title` without checking, and emitted no data-changed event, so
  the UI never refreshed. A duplicate `case` is not an error in JS: the FIRST wins,
  which would have silently kept the broken one. `grep -oE "case '[a-z_]+':" | sort | uniq -d`.
- **Task dependencies are writable.** The column has existed since v1 and a row
  round-tripped it, but `task_create` hardcoded `vec![]` and `task_update` dropped
  any incoming value — so no task had ever had a predecessor and Atlas
  "re-sequencing the critical path" was inventing the sequence. Both now read
  `data.dependencies`, and `create_task`/`update_task` expose it.
- **The local catalogue is capability, not prose** — `renderToolCatalog('local')`
  emits signatures only, no descriptions. When it outgrows
  `LOCAL_DIRECTIVE_RESERVE_CHARS`, raise that **with**
  `DEFAULT_LOCAL_CONTEXT_CHARS` so the slack above the reserve stays constant;
  that slack is the RAG/summary budget, and eating it to fit more tool signatures
  trades the user's documents for the catalogue. Long-tail tools (emails, finance,
  package/gate updates) are cloud-only for the same reason.

### Scheduling is computed, not chosen

`reschedule_project` runs a forward pass over the real predecessor graph
([`scheduling.ts`](src/renderer/lib/scheduling.ts), pure/no-IPC). Rules, each
load-bearing:

- A task starts after everything it waits on has finished.
- **Duration is preserved, never invented** — a 45-day tender stays 45 days when it slides.
- Work never starts on a weekend.
- `done` **and `archived`** tasks do not move, but their finish date still gates successors.
- **A dependency cycle is REFUSED**, never broken to make the arithmetic close. A schedule that
  looks authoritative and is wrong is worse than no schedule.
- `preview: true` returns the chain and writes nothing.

`check_schedule` is the read-only counterpart: violations (a task starting before its
predecessor ends), tasks still dated in the past, and **how many tasks have no predecessor set** —
it says outright that a re-baseline with zero dependencies is guesswork. Guards:
`scheduling.test.ts` (rules), `rescheduleProject.test.ts` (wiring).

### Never ask "is it done" — ask [`taskStatus.ts`](src/renderer/lib/taskStatus.ts)

`task.status !== 'done'` was written out **51 times** across the renderer — overdue counts,
health scores, the Atlas snapshot, every widget. That duplication is why the app had no way to
shelve a task: any second terminal status would have counted archived work as OPEN in all 51
places at once. So when Atlas was asked to clear a stale backlog it marked legacy tasks **`done`
that were never done**, quietly corrupting completion metrics and health history.

- `isOpenTask(t)` / `isCompletedTask(t)` / `isOverdueTask(t)` / `isTerminalStatus(s)`.
- **`archived` is terminal but NOT completed** — deliberately not the inverse of open. Counting
  it as done is the exact corruption this module exists to stop.
- An unknown or empty status counts as **open**: losing a task off the board is worse than showing
  one too many. An unrecognised status normalises to `todo`, never to a terminal state.
- `normalizeTaskStatus` lives here now, not in `toolExecutor`, and maps the shelving words a
  model actually uses (archived/shelved/cancelled/dropped).
- Guard: `taskStatus.test.ts`.

### A risk being mitigated is still a risk — ask [`riskStatus.ts`](src/renderer/lib/riskStatus.ts)

`taskStatus.ts`'s lesson, repeated on a register that had no guard. `risk.status === 'open'`
was written out ~15 times — the register's own counters, the dashboard summary row, the PM
briefing, the task intel panel, the weekly client report, the daily digest, Atlas's urgency
scoring, the risk→task chain rule and the hand-over PDF.

Rust stores `status` as free text, and **two different enums were declared for it**:
`RiskRegister.tsx` said `'open' | 'mitigated' | 'closed' | 'accepted'`, while
`scheduleRiskService.ts` said `'open' | 'mitigating' | 'closed' | 'occurred'`. So `mitigating`
— reachable, and written by Atlas through `update_risk` — matched **none** of those fifteen
checks. On the live Menningarhúsið í Skagafirði register that hid the highest-scoring risk in
the project (score 25, *"Mikil vexti á fjárfærslum vegna frammáttu á samningi"*): counted as
neither open nor critical, absent from Atlas's urgency score, the weekly report and the
hand-over. The register read `7 total · 0 open · 0 critical` on a project with a live 25.

- `isOpenRisk(r)` / `isClosedRisk(r)` / `isCriticalOpenRisk(r)` / `isHighOpenRisk(r)`.
- **`mitigating` is NOT terminal** — mitigation in progress is unfinished work with an owner.
  Nor is `occurred`: a risk that materialised needs more attention, not less. Terminal is
  exactly `mitigated | accepted | closed`.
- An unknown status counts as **open**, same asymmetry as tasks: losing a risk off the
  register is worse than showing one too many.
- `riskScoreOf(r)` reads `riskScore ?? risk_score` — six of the fifteen call sites hand-wrote
  that fallback and the rest did not, so a legacy row scored 0 in some widgets only.
- Score bands (`riskLevel`, `RISK_LEVEL_LABEL`, `RISK_LEVEL_COLOR`) live here too, so the
  register, the PDF and Atlas cannot drift apart.
- Guard: `riskStatus.test.ts`, which replays the seven real Menningarhúsið rows.

### A failure must name its own cause

Reported live: Gemini began failing with *"check your API key and model"* — the
generic fallback. The user switched to OpenRouter, picked a free model with $18
of credit, and got *"Not responding — check API key / model ID"* from the model
test and *"rate limit reached"* from chat. Two messages, one cause, neither of
them true: **OpenRouter `:free` models are capped per minute and per day
regardless of balance**, and one Atlas turn makes several calls.

- The model test in Settings was a bare `catch {}` — a 429, a 402, a 404 and a
  dead network all rendered identically. It now shows the reason.
- [`cloudErrors.ts`](src/renderer/lib/cloudErrors.ts) classifies once
  (`classifyCloudFailure` / `explainCloudFailure`) and both the Settings test and
  the chat path use it. **Unknown errors show what was actually thrown** rather
  than a confident wrong diagnosis. Guard: `cloudErrors.test.ts`.
- Cloud failures now go to the **app log viewer** via `appError`, not only the
  browser console the user never opens.
- The free-model list filtered on `prompt === 0 || completion === 0`, so a model
  with free input and **paid output** was listed as free. It is `&&` now, and
  selecting a `:free` model shows the rate-limit warning.

**When Atlas suddenly stops working on cloud, check the rate limit before the
key.** Free-tier caps are per-minute; the autonomous loop plus a chat turn will
trip them while every credential is perfectly valid.

### Telegram auto-start retries — a boot-time network blip is not a bad token

`auto_start_if_configured` calls `start()`, which validates the token against
api.telegram.org. At app launch the network stack is often not ready yet, so a
transient DNS/connect failure disabled Telegram for the **whole session** while
printing "check token in Settings" — blaming the one thing that was fine. It now
retries 4 times with backoff, stops immediately on a 401 (a rejected token will
be rejected every time), and says which of the two actually happened.

### The model picker must offer every model, and Test must test what is on screen

Three separate traps kept a user with valid credentials stuck:

- **The OpenRouter list was free-only.** A user holding credit had no way to pick
  a paid model from the app — while the free tier is the one thing that cannot
  sustain Atlas (per-minute cap, several calls per turn). `fetchOpenRouterModels`
  now returns everything with pricing; a `:free` row is labelled rate-limited.
- **The Gemini list was HARDCODED**, and still offered retired 2.5 ids.
  `fetchGeminiModels` asks `generativelanguage.googleapis.com/v1beta/models` what
  the key can actually reach and keeps only `generateContent` models.
- **"Test Model" tested the SAVED model and key, not the form.** Typing an id and
  pressing Test silently exercised the previous one, so there was no way to try a
  model before committing it. It now passes the on-screen model and applies the
  on-screen key first.

Related: saving a retired Gemini id **silently** rewrote it (2.5→3.x), so
"test gemini-2.5-flash-lite" never tested that id and the resulting 404 read as a
broken key. The substitution now says so and updates the field.

### Settings are a draft — keep the draft and the store in step

`aiProvider`, `cloudProvider` and the three `customEndpoint*` fields live in their
own React state but ARE compared by the dirty check, so after saving, the store
held the new value while `aiDraft` still held the old one: **"Unsaved changes"
stayed on screen forever, however many times you pressed Save.** `handleSave`
folds them back into the draft. Any field added to `AI_SETTINGS_DEFAULTS` must be
either in `aiDraft` or written back to it on save.

### There is ONE assistant, and now ONE executor

The app shipped **two**. In-app chat ran through `toolExecutor` with every guard the incident
log produced. The Telegram bot chats through `POST /v1/notebook/chat/completions` in
`api_server.rs`, which parsed its own action blocks and ran them through
`execute_crud_action` — a second implementation that took `args.id` **on faith** (the Ölgerðin
shape, still live), knew **seven** verb families and **none of the nine registers**, and had no
notion of a refusal. Telegram is how a PM works from site: every safety fix had landed on the
surface they were not using.

- **The objection to routing into the renderer was false.** `api_server` runs **in-process**,
  so Telegram already requires the app to be running. There is no headless mode to preserve.
  Porting the guards to Rust meant ~1,000 lines duplicating `targetResolution.ts`, and two
  copies of a safety rule drift — the exact failure being fixed.
- **[`renderer_bridge.rs`](src-tauri/src/renderer_bridge.rs) ⇄
  [`rendererToolBridge.ts`](src/renderer/lib/rendererToolBridge.ts).** Rust emits
  `atlas:tool-request`; the renderer runs the ONE executor and replies via
  `renderer_tool_result`. All three Rust call sites are routed: the action loop, the follow-up
  loop, and **Catch-Up**, which creates rows from pasted text and is where a fabricated id does
  most damage.
- **The `ToolResult` travels whole.** `metadata.notApplied` is how the Rust side tells "done"
  from "declined" — strip it and every refusal is narrated as a success again.
- **A timeout fails loudly and is never retried against the old executor.** A write that
  skipped target resolution is precisely what must not happen.
- **The tool catalogue is published UP by the renderer** from `toolSchemas.ts`, never
  hand-written in Rust. A hand-maintained second list is how Rust came to know seven verbs
  while the renderer knew 86.
- **Still local-only, and it now says so.** This endpoint ignores `aiProvider` by design (no
  cost, works offline), but reported `Ollama error: connection refused` to users who had never
  chosen Ollama. `describe_local_backend_failure()` names the real cause and which server to
  start. Routing the chat **turn** through the renderer is the remaining half — Rust has no
  cloud text backend, only vision.
- Guards: `oneAssistant.test.ts` (metadata survives, no live `execute_crud_action` on that
  path, both channels registered, bridge started at boot) + Rust `renderer_bridge::tests`.

### There was a second agent system too, silently, since before Atlas existed (removed v3.36.1)

The "one assistant" work above closed the Rust-side gap. A full-app audit (2026-09-01) found a
second one on the renderer side: `agentPool.ts` + 11 agents in `lib/agents/*` (TaskAgent,
ScheduleAgent, RiskAgent, DocumentAgent, InsightAgent, VisionAgent, PortfolioAgent,
MorningBriefAgent, ResourceGuardAgent, RFIWatchdogAgent, SelfAnnealAgent), wired live from
`App.tsx` on every boot via `initAgents.ts`, gated only by a 2-minute idle check. It predates or
is contemporaneous with Atlas and was never mentioned anywhere in this file — superseded but
never removed.

- **Called Ollama directly**, bypassing `BackendRouter`/`aiRouting.ts` — contending for the same
  CPU-bound local model as Atlas and interactive chat, which the idle-gate was specifically
  trying to avoid and only partly did.
- **3 of 11 agents wrote to the database via `toolExecutor.execute()` directly**, outside
  `AutonomousAgent`/`executionLayer.ts` — skipping the approval gate, `repeatGuard.ts` dedup and
  rate limiting that this file documents as mandatory for every autonomous write.
  `scheduleAgent.ts` had **no dedup at all**: every hourly cycle where the model returned
  `delayRisk: 'high'` it fired `create_note` again, because `toolExecutor`'s `create_note` case
  has no built-in dedup of its own — that guard lives in the planning layer around
  `AutonomousAgent`, which this path never went through. The exact bug class `repeatGuard.ts`
  was built to kill (see the Atlas repeat-guard section above), reintroduced through a second,
  unmonitored code path.
- **8 of 11 agents' output had no UI consumer at all.** Real LLM calls ran, `AgentResult` objects
  were built, and sat in a capped in-memory array nothing ever read — confirmed by grepping every
  `.tsx` for `agentPool.onResult`/`getResultHistory`/`getUnreadResults`: zero matches.
- Its data layer, `agentContext.ts`, had its own drift: `getRFIs()` filtered `note:list` for
  `metadata?.type === 'rfi'`, which is not how RFIs are stored (the dedicated `rfis` table) —
  likely always empty — while `getCrossProjectRisks()` two functions below correctly used
  `rfi:list` IPC. Same file, same bug class the rest of this document exists to prevent, just
  never caught because nothing consumed the output to notice it was wrong.

**Removed whole**, not disabled: `agentPool.ts`, `agentContext.ts`, `agentScheduler.ts`,
`contextCache.ts`, `aiNotificationService.ts`, `userPreferences.ts` (the old
notify-on-task-due/schedule-risk/budget-risk preferences service — superseded by
`useAiSettingsStore`) and all of `lib/agents/*` — a self-contained island; nothing outside it
imported from any of these files except `App.tsx`'s `initializeAgents()`/`shutdownAgents()` calls,
verified by grepping every import site before deleting anything. `eventBus.ts` and `aiActivity.ts`
looked related but are genuinely shared (Atlas, `PlaybookEngine.ts` and `ollamaService.ts`
depend on them) and were kept untouched. Atlas's own `observationLayer.ts`/`reportingLayer.ts`
already cover the same ground — risk scanning, portfolio checks, a daily brief — correctly, with
guards. If a background insight agent is wanted again, it should be a planning-layer step inside
`AutonomousAgent`, not a parallel pool with its own executor call.

### The backup must contain the thing you are backing up

`export_backup` was labelled *"Export a full backup of your data"* and saved projects, tasks,
notes, events, settings, time entries, knowledge bases and document **metadata**. It omitted
**every register the app exists to keep**. `import_backup` restored five collections, so it was
not even the inverse. This is the `handoverService` lesson where the consequence is not a poor
document but **permanent loss of the contractual record**.

- **Coverage is derived, never listed.** [`backup.rs`](src-tauri/src/backup.rs) asks
  `sqlite_master` what tables exist and dumps all of them generically. A table added in a future migration is
  in the backup the day it is created. Only **exclusions** are named — derived vectors and two
  transient caches — and each carries a reason that ships inside the file.
  `coverage_is_derived_from_the_schema` fails if a table is neither dumped nor excused.
- **Restore is additive and idempotent** (`INSERT OR IGNORE`): safe against a live database,
  safe to run twice. Foreign keys are suspended because a generic dump has no dependency order;
  `foreign_key_check` reports anything dangling.
- The file is written to `.part` and renamed, and the envelope is built **before** the save
  dialog opens so a failure is reported before the user picks a destination.
- The legacy v1.1 importer is kept and dispatched to by shape — a backup already on disk must
  not be stranded by a format improvement.

### A failed migration must not mark itself as applied

Fourteen of twenty-four migration blocks stamped `PRAGMA user_version = N` in their **failure**
arm; v7 said so in a comment. A migration that failed for a transient reason was recorded as
complete and never retried, and every later query against the missing table failed forever on
that one database.

- `advance_or_retry()` owns the decision. `"already exists"` / `"duplicate column"` mean the
  change **is** present, so the version advances — that is what the original tolerance was for.
  Anything else leaves the version put, logs that it will be retried, and **stops the run** so a
  later migration cannot build on a missing table.
- Every migration is `IF NOT EXISTS`, so the retry is safe and finishes what the failed run left
  half-done. **Running every migration twice is now a load-bearing property**, with a test.
- Deliberately **not** wrapped in an outer transaction: several migrations carry their own
  `BEGIN/COMMIT` in the SQL and SQLite has no nested transactions.

### Icelandic text must never be cut at a byte offset

Every one of `á é í ó ú ý þ æ ö ð` is **two bytes** in UTF-8, so `&text[..60]` lands
mid-character about as often as not and panics with *byte index N is not a char boundary*. Eight
sites did it, two on paths every message crosses: a preview of **every inbound Telegram message**
and of **every model reply** on the endpoint the bot chats through. Note embedding cut at 2000
and 300 bytes, so long Icelandic notes silently stopped being indexed for RAG.

- The blast radius is wider than one request: a panic while a `std::sync::Mutex` guard is held
  **poisons that mutex**, and all 30 `.lock().unwrap()` sites then panic too.
- [`text.rs`](src-tauri/src/text.rs) owns it: `truncate_chars`, `truncate_ellipsis`,
  `capitalize_first`. Cutting at a `find()` or `char_indices()` offset is already safe.
- `capitalize_first` also fixes a quieter one: `get_mut(0..1)` returns `None` for a multi-byte
  first letter, so exactly the Icelandic titles needing capitalisation were skipped.
- The tests assert the **old** byte slice really panics on the same input, so they cannot go
  vacuous — and the chunker got its first Icelandic fixture, ASCII having hidden the class
  entirely.

### RFI status — the third register to need one predicate

`riskStatus.ts`'s lesson on the register the whole ÍST 35 workflow turns on, and this time the
vocabularies had **no value in common**: the register writes
`draft|submitted|under_review|answered|closed|rejected`, `agentContext` declared
`open|answered|closed`, and `toolSchemas` advertised `draft|open|answered|closed|cancelled`.

- The register **never** writes `open`, so five reads filtered on a value no RFI has ever held
  and reported **zero open RFIs on every real project** — Atlas's own context, the insight
  agent, the risk agent and two caches.
- `toolSchemas` offered Atlas `open` and `cancelled`, which `RfiLog` cannot render (the RFI
  fell out of every filter tab), while hiding the three the register uses.
- [`rfiStatus.ts`](src/renderer/lib/rfiStatus.ts): `isAwaitingResponse` (the replacement for
  `=== 'open'`), `isOpenRfi`, `isOverdueRfi` (the field is **`responseDue`**, not `dueDate`),
  `normalizeRfiStatus`. `open` normalises to `submitted`, never `draft` — `draft` asserts the
  RFI was never sent, which would tell a PM to issue one the consultant already has.
- **The guard states the invariant, not a ban:** an RFI status may only be compared against a
  value that exists. `=== 'answered'` is fine; `=== 'open'` is the silent-zero bug.

### A status vocabulary belongs in `lib`, never in a page

Propagated from the RFI fix, and the pattern is exact: **the registers whose
vocabulary lived in a `lib` const were correct; the ones whose vocabulary lived only in a
`.tsx` page had drifted.** `toolSchemas.ts` cannot import a page without pulling React into
the tool layer, so those lists were retyped by hand — and hand-retyped lists drift.

| Register | UI renders | Schema advertised |
|---|---|---|
| Transmittal | `superseded`, `cancelled` | neither — Atlas could not supersede or cancel |
| Submittal | `revise_resubmit` | `resubmit` — unrenderable, fell out of every filter tab |
| Change order | `withdrawn` | `cancelled` — one unreachable, one unrenderable |
| Risk | `mitigating`, `occurred` | neither — the two `riskStatus.ts` exists for |
| Project | `archived`, `cancelled` | neither — Atlas could not shelve a project |

- **Never retype an enum.** Every `status` enum now spreads its vocabulary
  (`enum: [...TRANSMITTAL_STATUSES]`). Guard: `registerStatusParity.test.ts` asserts each
  tool's enum equals its vocabulary **and** that no enum is a literal. A new register tool
  with a status enum and no vocabulary to check against fails the suite.
- Vocabularies live in [`registerStatus.ts`](src/renderer/lib/registerStatus.ts) (transmittal,
  submittal, change order, project), `rfiStatus.ts`, `riskStatus.ts`, `taskStatus.ts`,
  `coordination/types.ts`, `procurement/types.ts`, `shared/types` (deliverable).
- **An unrecognised status is REFUSED, never coerced.** The first version of `resolveStatus`
  fell back to the vocabulary's first entry, which reads as safe and is not: on an update it
  silently rewrites a live row — a `sent` transmittal quietly back to `draft`. It returns
  `null`, and the executor refuses with the valid values and the `wasApplied()` sentence.
  Downgrading a real row because a model produced an unknown word is worse than the drift.
- **`on_hold` with an underscore is the truth on disk.** `run_migrations` ends with an
  unconditional `UPDATE projects SET status='on_hold' WHERE status='on-hold'` that runs every
  boot, so `ProjectStatus` declaring only the hyphen described a value no row keeps.
- `registerTargeting.test.ts` was writing `status: 'acknowledged'` to a transmittal — a status
  that has never existed — and passed, because nothing validated it. Same trap as the
  hand-over's hand-written mocks. **A fixture that uses an invented value proves nothing.**

### The restore drill — run it against real data, or it proves nothing

Round-tripping synthetic rows proves the mechanism. It does not prove that a real database
survives, and the old backup passed every test it had while omitting every register. A drill
against a **copy** of the live 40 MB database found two ways to lose data that fixtures could
not:

- **A live table no migration creates.** `meeting_intelligence` was created *lazily*, inside
  the command that writes to it. Real data, invisible to the schema, therefore invisible to
  recovery: a restore onto a fresh install dropped it, because the table did not exist until
  somebody opened that panel. Schema **v26** creates it. `user_preferences` was the only other
  lazily-created table and `database.rs` already had it. **A table created outside
  `run_migrations` does not exist as far as backup, restore or any fresh install is concerned.**
- **1,444 rows rejected and reported as "already present."** Tables come out of
  `sqlite_master` alphabetically, so a child is inserted long before its parent —
  `ai_conversations` before `projects`. With foreign keys on, every child failed, and
  `restore` counted an `Err` the same as a no-op `INSERT OR IGNORE`. On the real database
  that was 12 change orders, 41 notes, 51 documents, 18 email-intel rows. **A rejection is never
  "already there"** — `RestoreSummary` separates `failed`, keeps one example error per table,
  and `restore` retries deferred rows once so ordering is its own problem, not the caller's.

```bash
# ALWAYS a copy. It opens read-only, but never point it at the original.
GNN_DRILL_DB=/path/to/copy.db cargo test restore_drill -- --ignored --nocapture
```

### The AI stack's invariants

- **Ask `aiRouting`, never re-derive.** The provider half of the cloud policy had been written
  out by hand in **thirteen** places. Four were exactly `cloudAvailable()`; the rest paired it
  with a different configured-check, which is legitimate — but the provider test is one rule.
  Use `cloudAvailable()` or `providerUsesCloud(aiProvider)`. Guard: `aiStackAudit.test.ts`.
- **Four causes must give four answers.** A 429, a 402, a 404 and a dead network rendering
  identically is what cost a working day. And a rate limit must never mention the API key.
- **The slack above `LOCAL_DIRECTIVE_RESERVE_CHARS` is the RAG budget.** Raising the reserve
  means raising `DEFAULT_LOCAL_CONTEXT_CHARS` by the same amount, or the catalogue is bought
  with the user's documents.
- **Local stays a strict subset of cloud and keeps every register write** — offline is a
  fallback, not a downgrade.

### The loop's orderings are load-bearing

`loopInvariants.test.ts` exists because the behaviour is correct and nothing stopped it being
silently reversed — which is how the loop reached 191 actions in ten weeks with one task
"updated" fifteen times. Due reminders and the inbox poll run **before** the rate-limit gate,
because a commitment the user asked Atlas to keep costs no model call and must not be dropped
for a budget it does not spend. The 90s self-trigger cooldown stops Atlas re-observing its own
writes. Repeat windows differ per verb family and the Telegram one keys on the **project**, not
the prose, because `alertQuality` fingerprints the text and the model rewords it every cycle.

### Every export leaves the app readable

`uiDiscipline.test.ts` enforces the Definition of Done mechanically. Four defects it found:

- **A CSV without a UTF-8 BOM opens in Excel as mojibake** — for an Icelandic register that is
  every project name. Two exports wrote one without it. `AtlasActivity` also used LF, left
  quotes unescaped, reported nothing either way, and **destroyed commas** with
  `.replace(/,/g, ';')` rather than quoting, silently altering the action log it exists to
  preserve. Use `downloadCSV`.
- **Catch-Up "Accept All" cleared its queue whether or not the items were created**, and counted
  a refused write as a success because nothing asked `wasApplied`. It now keeps what did not
  land so it can be retried.
- **A bare `<>` cannot hold a key**, so a mapped `AnimatePresence` child wrapped in one is an
  unkeyed list. `RfiLog` had a redundant one; the same line hand-rolled the overdue test as
  `!['answered','closed'].includes(status)`, which counts a **rejected** RFI as overdue.
- **A `catch` that only reaches `console.error` is a silent outcome.** For a load that re-runs
  on `DATA_CHANGED_EVENT`, use `appError` (the in-app log viewer) rather than a toast, which
  would spam.

### The native harness proves what static tests cannot

`npm run test:e2e:tauri` writes a row in five registers **at a status that used to be
unreachable or unrenderable** and asserts the label appears on screen — `under_review`,
`withdrawn`, `superseded`, `mitigating`, `revise_resubmit` — and that the status survived the
write verbatim. `registerStatusParity` asserts the vocabularies agree; only WebView2 can show
the chip renders with a label instead of a raw grey value. Both halves are needed.

### Records go in the database; preferences may stay in the browser

Three services kept real user data in **localStorage alone**, which is per-install browser
storage: in no backup, surviving no reinstall, invisible to every Rust-side reader.

- **Site photos** (v27, `site_photos`) — the images were on disk and the RECORDS were not
  anywhere durable: category, status, caption, tags, GPS and the entire AI analysis with its
  safety concerns. A user could restore a "full backup" and find every safety finding Atlas had
  made on a photo gone, with the images still sitting there and nothing to say what they were.
- **The decision/action tracker and the project state manager** (v28, `app_state`) — written by
  `aiIntegration.processMeetingNotes`, which Atlas reaches through `toolExecutor`, so they are
  agent-authored records of what a meeting decided and who owes what.

[`durableState.ts`](src/renderer/lib/durableState.ts) mirrors a key to `app_state` while keeping
localStorage as the synchronous cache the callers were written against. **The database wins on
read** — that is what makes a restore work; when it has nothing and the cache does, the cache is
pushed down, so older records are adopted rather than stranded. Hydrated at boot, before anything
reads the cache.

**A collapsed group, a view mode, a dismissed hint stay in localStorage.** Losing them costs
nothing and backing them up would carry one machine's habits onto another.
`durableState.test.ts` enumerates every localStorage key and fails on any that is neither a
known preference nor a known cache, so the next one has to justify itself when it is added.

### A backup carries the files, and runs on its own

- **Photos and documents ride beside the JSON**, in a `<name>-files/` folder — deliberately not
  base64 inside it, which would mean holding an entire backup in memory to read or write it.
  A missing companion folder on import is **reported**, never passed over.
- **`REPLACE_ON_RESTORE`** exists because `run_migrations` seeds a default `settings` row, so
  `INSERT OR IGNORE` silently discarded the backup's real one: theme, language, provider, models
  and the encrypted keys all stayed at defaults while the restore reported success. Config is
  replaced; **records stay additive**, and the guard asserts no register ever joins that list.
- **[`scheduled_backup.rs`](src-tauri/src/scheduled_backup.rs)** finally reads
  `backup_enabled`/`backup_frequency`/`backup_location`, which had been in the schema since v1
  with nothing reading them — so the app said it was backing up weekly and never did. A missed
  window runs at the next opportunity (the test is "is the newest backup older than the
  interval", not a wall-clock alarm); retention is bounded at five and only prunes files it
  wrote; an unknown frequency falls back to weekly rather than meaning *never*; and a failure is
  recorded and shown, because a backup system that fails quietly turns "I have no backups" into
  "I believe I have backups".

### The drill is the test — everything before it is a rehearsal

```bash
GNN_DRILL_DB=/path/to/copy.db     cargo test restore_drill -- --ignored --nocapture
GNN_DRILL_JSON=/path/to/backup.json cargo test restore_drill -- --ignored --nocapture
```

Every backup test passed against synthetic rows while the real thing was broken three separate
ways. Only a run against real data found: **1,444 rows rejected and reported as "already
present"** (alphabetical table order inserts children before parents); a **live table no
migration creates** (`meeting_intelligence`); and a restore that **silently kept the default
settings**. The JSON drill also asserts the envelope header agrees with its own body — a count
written from a different variable than the data is how a backup reassures you while holding less
than it says.

### Recovery is a contract, and it is now guarded (2026-11-05)

`docs/BACKUP_RESTORE_RECOVERY.md` is the ONE description of what a backup carries, what a restore
guarantees, and what it deliberately excludes. The rules a change must not undo:

- **Foreign keys are restored on EVERY exit path.** `restore_with_foreign_keys` sets the pragma
  BEFORE `BEGIN` (it is a no-op inside a transaction), holds a Drop guard that ROLLBACKs first, and
  reads the value back afterwards. The old caller-side order re-enabled it only after a successful
  COMMIT, so a failed BEGIN or COMMIT left the app's SHARED connection enforcing nothing for the
  rest of the session. Guard: `backup::tests` replays the failing BEGIN and the old sequence.
- **`success` is not `complete`.** The command reports `partial`, rejected rows, unknown tables,
  ignored columns, schema mismatch, dangling references, file errors, manifest verification and
  credentials needing re-entry. The UI shows the most severe outcome first; a rejected row is never
  "already present": a record is inserted only after its primary key is proven absent, so a
  NOT NULL / CHECK / UNIQUE violation is a reported failure.
- **Completeness is checkable.** `export_files` writes `files-manifest.json` (relative path,
  bytes, SHA-256, and whether the copy itself was complete) beside the managed directories;
  `import_files` verifies it against the SOURCE before copying, so a corrupt companion cannot
  overwrite a good live file. A missing or altered managed file is reported, never silently
  accepted. An older backup without a manifest restores as "not verified", not as verified.
- **A keyword fallback is never called semantic.** A backup excludes derived vectors, so
  `SemanticSearchResult.matchType` and `knowledgebase_query.info` must describe what actually ran.
- **The encryption salt is not portable.** Every provider key in `SECRET_COLUMNS` — DeepSeek
  included — is named in `credentialsNeedReentry`; a missing entry is a silent lie.
- **Restore is retention, not erasure.** An older backup may intentionally bring a deleted
  document back; its derived vectors do not return with it.

Drill (a COPY of the real database and a disposable root; never the live root):

```bash
GNN_RECOVERY_ROOT=<disposable> GNN_RECOVERY_SOURCE_DB=<consistent copy> \
GNN_RECOVERY_SOURCE_DATA=<production data root, read-only> \
  cargo test backup::tests::recovery_drill_from_env -- --ignored --nocapture --test-threads=1
node .e2e-tauri/backup-restore-recovery.mjs
node .e2e-tauri/restore-deletion-semantics.mjs
```

### One assistant means one ROUTER too — except the Telegram chat turn (see the limitation)

The tool bridge routed Telegram's **writes**; the endpoint still resolved its own model and
always called the local backend, so a cloud-primary user gets the local 4B for every message from
site. `chat_via_renderer` was written to send the chat **turn** to the renderer — *Rust composes
the prompt, the renderer picks the backend* — but that call site lived **only** in the retired
AOG handler. **Telegram never used it**: `handle_notebook_chat_completions` has called
`backend.chat_completion` directly since v3.12.7 (`api_server.rs`), so after the ZeroClaw/AOG
removal `chat_via_renderer` is dormant. Telegram chat generation is therefore **local-backend
routed and does not pass through renderer `claimCheck`** — a pre-existing gap, recorded and
deferred to Stage 4 (see "ZeroClaw / AOG removed"), not fixed in a removal release.

[`routedChat.ts`](src/renderer/lib/routedChat.ts) owns "cloud if configured, else local, fall
back on failure", which had been hand-written in five services — each swallowing or rethrowing
differently, none reporting which backend answered or why cloud failed. It returns `usedCloud`
and an explained `cloudError`. Its only production caller was the retired AOG endpoint's chat
bridge, so it is dormant too; the chat-router plumbing is retained as deferred technical debt.

### The hand-over document must show everything, and lie about nothing

[`handoverService.ts`](src/renderer/lib/handoverService.ts) is the ONE artefact a departing PM
hands to whoever takes over, and it had no test at all — so it drifted badly. It rendered six
registers while the app maintained fourteen, and an absent section is indistinguishable from an
empty one, so it *looked* complete. **When a register is added to the app, it is added here**;
`handoverCoverage.test.ts` fails otherwise.

- **Every section renders even when empty**, saying so. A reader must be able to tell "nothing
  recorded" from "left out of the document". The cover carries a contents index with counts.
- **Hand-written mock data validated nothing.** The tests used the *declared* type names and
  passed while the document was broken against every real row. Field names verified against live
  IPC output: a change order carries **`coNumber`, `costImpact`, `dateRaised`/`dateApproved`** —
  there is no `coNo`, no `value`, no `dateSubmitted`. A task carries **`assignee`**, not
  `assignedTo`. Reading the wrong ones printed a UUID fragment, a `—` date, and a
  change-order total of **`0 kr.`** — a lie about money on a contract document.
- **`||`, not `??`, for identifier fallbacks.** Eight live change orders carry `coNumber: ''`,
  and `??` passes an empty string through, so those rows printed a blank reference cell.
  `rowRef()` takes the first non-blank candidate.
- **Recipient fields hold either a name or a JSON array** — two live transmittals store
  `["Teiknistofan ehf.-Jón Jónsson", …]`. `peopleList()` renders names, never raw brackets.
- Use `isOpenTask` / `isOpenRisk`, never a string compare: the old `status !== 'done'` listed
  shelved work to the incoming owner, and `archived` is excluded from the completion denominator.
- Everything is HTML-escaped (`esc`). An unescaped `&` in a project name silently truncated the
  rest of the document.
- Priority-action cards are earned by a row — a card that fires at zero ("0 Blocked tasks —
  unblock immediately") teaches the reader to skip the section.
- The confirmation toast says **"Print dialog opened"**, not "PDF downloaded": nothing is saved
  until the user picks a destination, and the dialog's contents list is kept in step with the
  sections it actually renders.

### Atlas must escalate, not repeat — [`repeatGuard.ts`](src/renderer/lib/autonomousAgent/repeatGuard.ts)

Replayed from the live Menningarhúsið action log: **191 actions over ten weeks, 156 of them
(82%) `update_task`.** One task was "updated" **fifteen times** with an identical result
summary; others 14×, 13×, 9×, 8×, 7×, 5×. On 18 June the same task was re-updated **eight times
in one day at exactly 35-minute intervals** — the loop's own minimum cycle — each time
re-asserting a status the row already had. Only **five** actions in the whole period created
anything new, and 16 near-identical Telegram alerts went out, 10 of them inside `alertQuality`'s
own 6h window (it fingerprints the message TEXT, and the model rewords it every cycle).

The only thing standing in the way was a line of prompt text: `AGENT HISTORY — RECENT ACTIONS
(do NOT repeat these)`. That is a request, not a rule. The `create_note` path had already learned
this and been given a hard guard — the comment on it literally reads *"AI sometimes ignores the
advisory text"* — but the lesson was never generalised to writes.

- **`checkRepeat()` is a hard filter at execution time**, not a hint. Windows per family:
  `update_*` 24h, `create_*` 72h, `send_telegram_message` 12h keyed on the PROJECT, not the prose.
- **Suppression is logged as `skipped` with its reason.** A silently dropped action would hide
  exactly the behaviour the guard exists to expose.
- **`getStuckActions()` / `renderStuckActionsForPrompt()` escalate.** After `STUCK_THRESHOLD` (3)
  attempts the planner is told what it already tried and instructed to do something different —
  raise a risk, raise an RFI, ask the user. Going quiet is not the goal; changing approach is.
- Only **successful** actions count. A failed write changed nothing, so retrying it is legitimate.
- Guard: `repeatGuard.test.ts`, which replays the eight-in-one-day run.

**Compounding fix: [`updateDiff.ts`](src/renderer/lib/updateDiff.ts).** An update that changes
nothing is not an action. `diffUpdate()` compares the patch against the current row and refuses
with `notApplied` when every supplied field already matches — killing the write, the data-changed
event that woke the loop again, and the false "success" in the action log. Deliberately
conservative: it only reports a no-op when EVERY field provably matches, ignores `kanbanColumn`
(derived from status), compares an ISO date against its epoch equivalent, and compares tag arrays
by content. Its refusal message ends with the `wasApplied()` contract sentence.

### Atlas can act in the future — [`intentRunner.ts`](src/renderer/lib/autonomousAgent/intentRunner.ts)

Nothing in the app could act later. The one future-facing mechanism was `snoozeService`, which is
the **inverse** — it hides a task from the agent. So "chase this Friday if it is still open" had
nowhere to live, which is part of why Atlas kept re-nudging *now*.

`scheduled_intents` (schema **v25**, extended **v31** — see Routines below) stores a deferred,
**conditional** commitment. The condition is evaluated in TypeScript, never SQL, because what
"still open" means lives in `taskStatus.ts` and the database must not grow a second opinion about
it.

- Conditions: `always`, `task_open`, `rfi_unanswered`, `deliverable_not_issued`, `event_upcoming`
  (v31 — see below; latent in the schema since v25, unevaluated until then).
- **An intent whose reason has cleared expires with a recorded reason — it never fires.** A
  reminder that nags about finished work teaches the user to ignore reminders.
- An **unrecognised** condition fires rather than being dropped: losing a commitment the user
  asked for is worse than one redundant reminder.
- Runs **before** the rate-limit check in `tickInterval` — a promise the user asked Atlas to keep
  must not be skipped because the planning budget ran out. It costs no model call.
- `renderPendingIntentsForPrompt()` tells the planner what it has already promised, so it neither
  double-promises nor acts now on something it deliberately deferred.
- Tools: `schedule_reminder`, `list_reminders`. Guard: `intentRunner.test.ts`.

### Atlas Routines — recurring commitments, same primitive, same executor (v3.58.0 / schema v31)

ATLAS_EVOLUTION_PLAN.md Delivery 2. `scheduled_intents` above was strictly one-shot: it fires once,
reaches a terminal status, and is done. "Every Monday, review unanswered RFIs" had nowhere to
live — the architectural decision was to **extend this one primitive**, not build a second
automation engine: no new scheduler, no duplicate project-scope resolution, no duplicate approval
logic. One authoritative implementation, the same lesson `rfiStatus.ts`/`riskStatus.ts`/
`taskStatus.ts` each had to relearn separately.

- **Schema v31, additive:** `commitment_kind TEXT NOT NULL DEFAULT 'deferred'` (`deferred | routine`)
  + `recurrence_rule TEXT` (nullable JSON, opaque to Rust — [`routineRecurrence.ts`](src/renderer/lib/autonomousAgent/routineRecurrence.ts)
  owns the shape). Every existing row defaults to `deferred` with a null rule — no migration ever
  reinterprets a one-shot intent as recurring.
- **A Routine never reaches a terminal state on a normal cycle.** Firing a one-shot intent calls
  `scheduled_intent_resolve` (terminal: `fired`/`expired`/`cancelled`). A Routine calls the new
  **`scheduled_intent_reschedule(id, nextFireAt, resultSummary)`** instead — same row, `status`
  back to `pending`, `fire_at` advanced to the next occurrence. One logical commitment, not an
  endless chain of clones — the Commitments UI stays legible and the history stays on one row.
- **Deterministic recurrence, never the model's arithmetic.** `routineRecurrence.ts`'s
  `nextOccurrence(rule, afterMs)` is the ONE place "when does this run next" is computed — pure,
  no IPC, no ambient clock, matching `scheduling.ts`'s own contract for the identical reason. Four
  bounded rule shapes (`daily | weekdays | weekly | interval`) — deliberately not a generic cron
  editor; a recurrence measured in months is a Mission, not a Routine. The model emits structured
  fields (`recurrenceType`/`recurrenceHour`/`recurrenceWeekday`/…) on the EXTENDED `schedule_reminder`
  tool (no second tool); the app validates ranges and refuses an invalid one outright — never
  clamped into something unrequested.
- **Timezone contract: local machine time, because there is no other kind here.** This is a
  desktop app with no stored per-user/per-project timezone — "every Monday at 08:00" means Monday
  morning on the machine it runs on, computed via `Date`'s LOCAL getters/setters
  (`getDay`/`setHours`), never the UTC ones. The persisted `fire_at` is a plain epoch-ms number,
  exactly like every other timestamp in this schema — there is no separate UTC-vs-local storage
  split, because there is no second timezone to split from. Do not build one without a real,
  evidenced need (multi-machine sync, a server component) — there is none today.
- **Missed occurrences self-heal.** `nextOccurrence` is computed from `Date.now()` (or the
  runner's own `now` parameter in tests), never from the stale `fire_at` already on the row — a
  daily routine unattended for two weeks lands on the very next future slot, never a
  fourteen-occurrence backlog. This is what makes "the app was closed for a while" safe by
  construction rather than needing a separate catch-up policy.
- **Notification is gated by the SAME binary condition every one-shot intent already uses —
  deliberately not a new "is this interesting" layer.** "Alert me only if something matters"
  falls out for free: the condition holding IS the "matters" signal. Holds → notify (through the
  existing `alertQuality`-gated `deliverAtlasMessage`) → reschedule. Does not hold → reschedule
  **silently**, no message, so a routine watching a slow-moving condition does not nag every cycle
  the way an unconditional one-shot reminder already taught this codebase to avoid.
- **Project scope is decided once, at Routine creation, exactly like every other write in this
  file's project-scope sections.** `checkScopeBlocksWrite()` — the same guard R-1 introduced —
  runs first in `schedule_reminder`'s handler: AMBIGUOUS/EXPLICIT_UNRESOLVED scope refuses to
  create the commitment at all, one-shot or recurring, rather than degrading to unscoped the way
  `resolveProjectRef`'s OTHER two callers (`log_email`, `link_entities`) still correctly do for
  their own, lower-stakes uncertainty. If the Routine's own project is later deleted, the runner
  expires it (terminal) rather than falling back to another project or looping forever on one that
  no longer exists.
- **Exactly-once at the database layer, proven against real SQLite, not a mock.**
  `scheduled_intent_reschedule`'s guard is `WHERE id = ? AND status = 'claimed'` — the identical
  shape `scheduled_intent_release` already used, extended to the new non-terminal path. Two
  callers racing to reschedule the same row: exactly one wins (`routine_tests::
  only_one_of_two_racing_reschedules_succeeds` in `operator.rs`, and its own non-vacuous sibling
  proving a row that was never claimed, or was already cancelled, cannot be resurrected).
- **Pause / Resume / Cancel are user-initiated, and deliberately NOT the runner's own bookkeeping.**
  New `scheduled_intent_set_status(id, status)` — restricted server-side to exactly `pending |
  paused | cancelled`, so a UI action can never reach a runner-owned outcome status
  (`fired`/`claimed`) through the management path. `paused` is a genuinely new status (not a
  "large workflow state machine" — it is the one state Pause/Resume actually needs): a paused
  routine is excluded from `scheduled_intent_due`'s existing `WHERE status = 'pending'` with zero
  SQL changes, and resuming is the same one-column write back.
- **`event_upcoming` implemented** (latent in the schema since v25): holds once the linked
  calendar event is within `thresholdHours` of starting (default 24h, carried in the intent's own
  `action_payload` — that column has been opaque JSON since it was added and nothing else reads
  it). A missing/deleted event or one already past does not hold.
- **Atlas Commitments UI** ([`AtlasCommitmentsSection.tsx`](src/renderer/components/dashboard/AtlasCommitmentsSection.tsx))
  gained a three-way split — Routines / Deferred / Resolved — via
  [`commitmentsDisplay.ts`](src/renderer/lib/autonomousAgent/commitmentsDisplay.ts)'s
  `splitCommitments()`, plus the humanised recurrence label and the three management buttons. Still
  the same surface Delivery 1 added (a section inside the existing `AutonomousAgentPanel` dashboard
  widget) — no new page, no new nav item, no "create Routine" or "run now" UI: creation stays
  chat-only, through the one canonical tool.
- **Found, not fixed:** `alertQuality`'s dedup is TEXT-based (a 6h fingerprint/near-duplicate
  window), which was designed for "the model reworded the same alert" — a Routine now means two
  DIFFERENT routines that happen to produce similar notification text can suppress each other.
  Pre-existing behaviour, newly exercised by this feature; not a regression, not fixed here — a
  richer, identity-aware dedup would be scope creep past what this delivery asked for.
- Guards: `routineRecurrence.test.ts` (recurrence math, pure), `intentRunner.test.ts`'s
  `routines`/`event_upcoming` sections, `operator.rs`'s `routine_tests` module (real SQLite),
  `commitmentsDisplay.test.ts`, `projectNameAmbiguity.test.ts` section V (scope-blocking +
  Routine creation through the real executor), and one native E2E scenario in `smoke.mjs`
  (creation → renders under Routines with the right recurrence → Pause/Resume/Cancel each
  verified by reading the real row back through IPC, not just the React state that rendered the
  click's effect).

### Atlas Skills — a code-defined procedure, one executor (Delivery 3)

ATLAS_EVOLUTION_PLAN.md Delivery 3. A **Skill** is a code-defined, controlled professional
procedure with explicit inputs, outputs, scope and execution mode — *not* another Atlas identity,
*not* a prompt stored in the database, and *not* a bypass around `toolExecutor`. "Every Monday,
review unanswered RFIs for impact" needed something real and bounded to DO; a Skill is that thing.

The whole point is the **contract**, not the two Skills that happen to exist today. Both chat
(`run_skill`) and a Routine (`action: run_skill`) invoke a Skill through the ONE executor in
[`executor.ts`](src/renderer/lib/skills/executor.ts) — **neither is allowed a second path in**.
This is the "one executor" rule (`toolExecutor`, `rendererToolBridge`) applied to procedures.

- **The contract** ([`types.ts`](src/renderer/lib/skills/types.ts)): `id`, `version`, `scope`
  (`project | global`), `execution` (`deterministic | bounded_inference`), zod
  `inputSchema`/`outputSchema`, and `execute(input, context)`. `inputSchema`/`outputSchema` are
  **zod**, not hand-rolled validators — the executor validates both generically, the same two
  lines, for every Skill that will ever exist. (This revives the `zod` dependency that shipped
  unused after `shared/utils/validation.ts` was deleted as dead code.)
- **Project scope is never discovered by a Skill.** `SkillExecutionContext.projectId` is a plain,
  already-resolved string the CALLER hands down; a Skill's function signature has **no parameter a
  raw user message could occupy**. Interactive chat resolves it the way every project-scoped tool
  does; a Routine passes its own row's `projectId`.
- **`now` is the caller's clock, not `Date.now()` inside the Skill.** A Routine threads its own
  cycle time so the Skill's deadline arithmetic is reproducible and agrees with the condition that
  triggered it — the same one-clock rule Delivery 2 had to relearn on `event_upcoming`.
- **`SkillSource` has no `autonomous`.** The loop reaches work through tools, never Skills; adding
  the member would imply a second execution path that does not exist.
- **The registry** ([`registry.ts`](src/renderer/lib/skills/registry.ts)) is code-defined, not a
  table: no plugin loader, no runtime install. A duplicate `id+version` **throws** rather than
  silently replacing a contract. A Routine records the version it was created with and passes it
  explicitly, so an old commitment never runs against a materially different Skill.
- **`runSkill()` fails truthfully:** `skill_not_found`, `version_mismatch`, `missing_scope`,
  `invalid_input`, `invalid_output`, `execution_failed`. A project-scoped Skill with no project
  fails `missing_scope` **before** input is parsed.
- **Skill 1 — `deadline_review` is deterministic: no model call at all.** Overdue and near-term
  tasks/RFIs/deliverables, computed in TypeScript — `scheduling.ts`'s "computed, never chosen"
  applied to due dates. It asks the shared predicates (`isOpenTask`/`isOverdueTask`,
  `isAwaitingResponse`/`isOverdueRfi`, `isOpenDeliverable`/`isOverdueDeliverable`), never a
  hand-rolled terminal set.
- **Skill 2 — `rfi_impact_review` is bounded inference with ZERO tools.** Deterministic retrieval →
  a small pre-resolved dataset → strict JSON → schema validation → **reference validation**: the
  model may only reference RFI/task ids from its own input, and one invented id rejects the WHOLE
  result rather than dropping the offending finding. Routing reuses `aiRouting.cloudAvailable()`,
  never a hand-derived provider test. Its system prompt is a pure extraction stage, allowlisted in
  `atlasIdentityCoverage.test.ts`.
- **One schema for the model, another for the result.** The model emits `{rfiId, impact, reasons,
  affectedTaskIds, recommendedNextStep}`; the Skill DERIVES `label` (from the RFI row, never a raw
  UUID), `materialCount` (recomputed, never the model's self-report), `reviewSummary` and
  `truncated`. Requiring the derived fields from the model would reject every real reply — see the
  audit note below.
- **Surfaces.** `run_skill(skillId, lookaheadDays?, projectId?, _projectName?)`, advertised on
  **both cloud and local**; `skillId`'s enum is **derived from the registry**
  (`SKILL_IDS = listSkills().map(...)`), so a new Skill is reachable the day it is registered and a
  removed one cannot leave a stale value. `schedule_reminder` gained `action` (`notify | run_skill`),
  `skillId`, `skillLookaheadDays`; its input is validated at CREATION time against the same
  `inputSchema` the executor uses at FIRE time, so a Routine cannot be created with input
  guaranteed to fail on its first cycle.
- **`rfi_impact_review` requires FULL coverage.** The prompt contract is exactly one finding per
  RFI supplied, and the app now verifies it: an invented id, a duplicate finding, or an OMITTED RFI
  each rejects the whole result as `invalid_output`. An omitted RFI is not evidence of "no impact",
  so treating a partial reply as complete would convert a model failure into a substantive
  professional judgement. `materialCount` is **derived** from the validated findings and is not even
  asked of the model — counting is the app's arithmetic, so a model summary field can never
  contradict it. The only path that renders "No unresolved RFIs found…" is genuinely zero
  unresolved RFIs retrieved (which short-circuits before any model call).
- **Absent ≠ failed project reference.** For both `run_skill` and a skill-backed Routine, a project
  reference the CALL supplied but that did not resolve — ambiguous, unknown, or a lone bad id —
  **refuses**; only "the call named no project at all" may inherit the active route. `run_skill`
  uses the canonical `resolveTargetProject` and its own `source` (`'explicit'` vs a fallback tier)
  to make that distinction, so no second resolver was created and `resolveProjectRef`'s
  degrade-to-unscoped contract for its read callers is untouched. This closes the F-1 class hole
  where a 4B's slightly-wrong `_projectName` silently retargeted a Skill — and, worse, was
  **persisted** as a Routine's project and reused on every recurrence.
- **A Routine tells the user only when the Skill found something.** A deadline review with nothing
  overdue, or an RFI review with nothing material, reschedules **silently** (§19/§22). A failed
  Skill on a Routine reschedules (transient, not a reason to stop watching); on a one-shot it
  resolves **`expired`**, never a phantom `fired`. An unknown/legacy action is REJECTED, never
  downgraded to a notify.
- **`escalate_task`/`create_task` were removed, not implemented.** They were declared in the intent
  schema, the Rust doc comment and `commitmentsDisplay`, but `schedule_reminder` never exposed an
  `action` parameter, so nothing could create either one, and the runner never implemented them
  (anything other than `notify` fell through and was reported as fired). Confirmed unused repo-wide
  and deleted.
- **Audit findings (all fixed before commit).** A first pass had made the DERIVED fields required
  from the model's own reply (rejecting every real response; the tests hid it by putting them in
  the mock); `truncated` fired at exactly `MAX_RFIS` though nothing was dropped; a Routine did not
  thread its cycle clock into the Skill; and `run_skill` refused with "requires a project" when
  typed on a project page.
- **Independent review blockers (all fixed).** The review that gated this delivery found four
  defects, each now fixed with a non-vacuous witness: (1) an incomplete/empty model reply was
  accepted as a clean "nothing found" review — now `invalid_output`; (2) `run_skill` could
  substitute the active project after a failed call-level `_projectName` — now refuses; (3) the same
  on Routine creation, where the wrong project would be **persisted** — now creates nothing; (4)
  `linkedOnly` lacked `isOpenTask`, so a completed/archived task linked to an RFI reached the model
  as near-term work — now excluded like `nearTerm`. Each was proven by reverting the fix and
  watching the new test fail.
- **Known non-blocking debt (deferred, recorded).** The review's non-blocking findings are tracked
  for a Delivery 3 follow-up, not fixed here: the N+1 `entityLink.list` calls in `rfi_impact_review`,
  unbounded `deadline_review` output, the duplicated `skillId → renderer` dispatch, the
  bounded-model routing duplication vs `routedChat`, the unused `turnId` context field, the unread
  `reviewSummary`/`dueAt` output fields, `telegram_failed` being counted as `fired`, and model
  free-text rendered into alerts.
- **Capability-aware invocation — `run_skill` is CLOUD-ONLY as a model-selected tool.** Gate B
  measured the real local `qwen3.5:4b` against the production prompt: **0/16** ordinary requests
  selected `run_skill`, and interactive turns took 105–338 s. The local catalogue therefore **does
  not advertise `run_skill`** (cloud still does; the guard in `atlasRuntime.test.ts` pins the
  deliberate difference and is proved non-vacuous). This is not a removal of Skills — it is an
  honest capability boundary. **Do not "fix" it by adding `run_skill` back to `LOCAL_TOOL_NAMES`,
  loosening the RFI coverage validator, or widening the production TTF.**
- **Skills have a deterministic application-owned entry point, in EVERY provider mode.** The
  **Atlas Reviews** card on the project Brief tab (`components/project/AtlasReviews.tsx`) derives one
  action per project-scoped Skill from the registry (`listSkills()`) — never a retyped list — and
  calls the SAME `runSkill()` executor with the route's project id. Both v1 Skills appear; the
  application chooses, not the model. It posts the rendered result through the existing Atlas
  messaging pipe (`useAtlasProactiveStore` + `recordAssistantNotice`) and renders it inline.
  `renderSkillResult` is **exported** from `intentRunner.ts` and shared, so there is one render
  dispatch rather than a third copy. There is deliberately **no** Skills page, editor, marketplace or
  version UI.
- **Bounded local inference is `CLOUD_PREFERRED`, from direct evidence.** With the application
  handling identity, retrieval, selection and validation, `rfi_impact_review` on the local 4B was
  structurally valid in **11/14** direct runs with **complete coverage** and zero reference
  violations, at a **median ~26 s** and a 1.4–3.2 KB bounded prompt (vs ~10.5 KB full Atlas) — but
  its **judgement varies**: it called a clearly blocking concrete RFI `none` in 2 of 3 material-case
  runs and a trivial fencing query `material` in 2 of 3 simple-case runs. So cloud/hybrid **prefer
  cloud** (already true via `aiRouting.cloudAvailable()`), an explicit local-only choice is **not**
  overridden, and `deadline_review` — deterministic, no model — stays fully local in every mode.
  Skills do not all have the same model requirements.
- **The production local-chat TTF is UNCHANGED** (30 tok/s, 15 s buffer, EMA floor). Gate B's
  widening was measurement-only, reverted, never committed. The measured local first-token on the
  full interactive prompt is ~100–140 s against a ~90–150 s budget, so most local *interactive
  Atlas* turns abort before the first token. That is a **local-performance item, separate from
  Delivery 3** — never solved by normalising a multi-minute wait.
- Guards: `skillExecutor.test.ts` (the executor contract against two fake Skills),
  `skillRegistry.test.ts`, `deadlineReview.test.ts`, `rfiImpactReview.test.ts` (model-vs-derived
  split, full-coverage contract, truncation boundary, open-work-only linkage),
  `intentRunner.test.ts`'s `run_skill` section, `projectNameAmbiguity.test.ts` section W (the real
  executor end-to-end, including absent-vs-failed for both `run_skill` and Routine creation),
  `atlasRuntime.test.ts` (both runtimes + the derived enum), and `atlas-e2e.mjs` Part 16 (real chat
  turn → action parse → executor → real SQLite → rendered review). **Both gates are closed:** the
  native Part 16 run passed, and the local-4B worker benchmark is recorded separately in
  `ATLAS_LOCAL_WORKER_BENCHMARK.md` (the bounded-worker hypothesis was rejected on evidence).

### Atlas semantic event triggers — one commitment primitive, two activations (Delivery 5)

A semantic event is a **deterministic fact emitted by application code**, not a model interpretation
and not a second Atlas identity. It exists so Atlas does not have to rescan a project to rediscover
what changed — the mutating code already knows.

- **One origin.** `emitDataChanged()` is still the ONE write boundary; it gained an OPTIONAL `change`
  argument (`previous`/`current`/`origin`/`correlationId`). Handlers that already hold real
  before/after pass it and one semantic event is derived. A handler that cannot emits nothing — **a
  precise event is never guessed from an id alone.** `DATA_CHANGED_EVENT` keeps its ~155 emit sites
  and its broad-refresh role; this layer sits beside it.
- **One vocabulary.** `lib/autonomousAgent/domainEvents.ts` owns the 10 event types and their
  labels. Ten, deliberately: `task.created|completed|due_date_changed|updated`, `rfi.created|
  status_changed|updated`, `risk.created|status_changed`, `deliverable.status_changed`. There is no
  `risk.updated`/`deliverable.updated` — a non-status edit of either has no trigger anyone asked for.
- **Exactly ONE event per logical mutation, most specific wins.** A task completed *and* re-dated in
  one edit is `task.completed`, not two events. `*.updated` means "some other edit". Do not start
  emitting both, or one user action fires two Routines.
- **One evaluation owner.** `lib/autonomousAgent/eventTriggers.ts` matches; `intentRunner.ts`
  evaluates. `evaluateEventTriggeredCommitment` reuses the SAME claim CAS, `conditionStillHolds`,
  `performIntentAction` and project-lifecycle rule as a scheduled Routine. **Never add a second
  action executor** for events.
- **Armed, not scheduled.** An event watch is `commitment_kind='routine'` + `trigger_kind='event'`
  and has NO cadence: a firing stamps `fired_at`/`result_summary` and **stays pending** with its
  `fire_at` unchanged. Listed in the Commitments UI under **Watching**, never as "recurring/next".
- **`scheduled_intent_due()` filters `trigger_kind='schedule'`.** That filter is as load-bearing as
  the schema columns — without it the scheduled path picks up every event watch and releases it.
- **Absent ≠ wildcard.** Every event carries the canonical `projectId` and `entityId` the mutation
  owner resolved. A commitment with no `projectId` matches nothing. The model may only propose an
  event type and a record NAME; `watch_for_event` resolves the name to a canonical id and **stores
  only the id** — an ambiguous or unmatched name is refused, never guessed.
- **Idempotency = `(commitmentId, eventId)`**, in memory, once per session. Ephemeral by design
  (documented): no durable queue, and an event that happens while the app is closed does not fire
  later — the scheduled/autonomous cycle is the safety net.
- **Loop prevention is correlation, not hope.** An event caused by a commitment's own action carries
  `correlationId = <that commitment>` and the dispatcher refuses to fire that same commitment on it.
  `origin: 'atlas'` alone is deliberately NOT enough — Atlas completing a task *should* be able to
  trigger a *different* watch.
- **Lifecycle.** `startEventTriggers()`/`stopEventTriggers()` are owned by
  `AutonomousAgent.start()`/`stop()`, so a disabled agent really is disabled.
- Guards: `delivery5Events.test.ts` (derivation, matching, wrong-project, idempotency, loop
  prevention — both directions), `commitmentsDisplay.test.ts`, and `atlas-e2e.mjs` **Part 18** (real
  tool call → real mutation → one occurrence → sibling project untouched).
- **Chat authority (2026-11-03).** A chat turn can now CREATE a watch through the ONE executor: a
  bounded `watch` register, a CREATE-ONLY target/event-bound grant, and `action: notify` only
  (`run_skill` is refused there). The target must be exactly ONE app-resolved row in the project the
  app established — by register reference or full stored title — and the event concept the user
  named must be one that entity can emit (a risk "completed" is refused, never broadened). The grant
  is single-use; the handler refuses a duplicate `(eventType, canonical entityId, action)` as
  "Already watching …". **Duplicate DEFINITIONS are prevented; a watch still FIRES on every later
  distinct event while armed** — delivery idempotency is per event id, not per watch. Cancel/pause
  use the existing status; re-arm is a fresh request that creates exactly one new pending observer;
  both survive a restart. No model, worker, task, Playbook, Mission or proposal is started by
  creation, and the watch only fires while the existing opt-in proactive runtime is enabled.
  Evidence: Part 18 **10/10**, `.e2e-tauri/event-watch-authority.mjs` **38/38** on the built binary
  with a scripted localhost provider. **Live-model quality and the full legacy suite are not
  verified** (Parts 12/13 HTTP bridge; stale Part 23).

### External chat authority — HTTP / Telegram (2026-11-03 assessment)

**One executor and one claim verifier, but not one chat runtime.** Global/Notebook Atlas and the
authenticated operator endpoint `POST /atlas/turn` run `agentController.processMessageStream`.
Telegram and `POST /v1/notebook/chat/completions` run a **Rust `NOTEBOOK_SYSTEM_PROMPT` + local
backend**; only their tool calls reach `toolExecutor`.

- **Telegram writes fail closed by construction.** `rendererToolBridge.handleRequest` supplies no
  `mutationAuthority`, `isolateWorkingSet: true`, `cloudConsentSurface: 'headless'` and a synthetic
  `bridge:<source>` conversation. Every write refuses with `NO_MATCHING_GRANT`; reads work. Do not
  “fix” this by deriving an authority from message text — there is no conversation/project binding,
  no proof of originating user and no approval channel.
- **Telegram reply claims ARE verified.** Stage 4 added `verify_execution_claim`
  (`renderer_bridge.rs`) with a fail-closed rebuild from application truth; `telegramChatPath.test.ts`
  pins it. Generation remains local and never uses `routedChat`/`chat_via_renderer` (dormant).
- **Telegram identity.** `telegram_bot.rs:is_sender_allowed` denies by default and matches an
  `@username` or chat id; a numeric group id admits the whole group. It is an access gate, not an
  app-user mapping. The inline ✅/❌ keyboard belongs to the autonomous loop
  (`executionLayer.ts`), not chat writes.
- **Operator `/atlas/turn`** is the one existing external surface with full renderer authority:
  mandatory `GUNNARS_OPERATOR_TOKEN`, loopback `Host`, constant-time compare; the caller's `message`
  becomes `userMessage`. It is a **single shared machine credential**; a high-impact tool’s
  `ApprovalCard` renders in the app window, so a purely headless caller cannot approve it. No
  idempotency key or cancellation channel.
- **Direct integration routes** (`/v1/tasks|notes|transmittals|email-register`) write through Rust
  commands with **no** Atlas authority, approval or claim check; the API key is optional (env/DB
  preference, no UI) and empty by default.
- **Parts 12/13 are not regressions.** Their positive cases expect a Notebook-API action block to
  write, which the one-executor bridge deliberately refuses; the negative cases pass. **Part 23 is a
  stale state-report fixture** (`AF-303 er í vinnslu`), correctly refused by the status authority;
  the exact test-only correction is in ADR-04 §7.
- **Minimum safe contract (proposed, NOT implemented)**: per-client identity, validated
  project/conversation binding, trusted `userMessage`, existing one-shot grants, headless approval
  or refusal of high-impact tools, cloud consent fail-closed, idempotency, `wasApplied`/outcome
  read-back, the ONE claim verifier, audit logging, cancellation and read-only fallback — then adopt
  Telegram onto the operator contract. External chat stays read-only for writes until then. Full
  evidence and matrix:
  [`docs/architecture-decisions/ADR-04-external-chat-authority-boundary.md`](docs/architecture-decisions/ADR-04-external-chat-authority-boundary.md),
  current-state §35.

### Telegram approval identity — bound to the operator, not the chat (2026-11-04, P1-01)

The 2026-11-04 full-system audit found the approval channel unbound: the push target was persisted
**before** the allowlist check, a numeric group id admitted every participant, and
`handle_callback_query` queued `(approval_id, approved)` with no sender check. **Closed locally; not installed or pushed.**

- **Inbound is one allowlisted operation.** `register_inbound_identity` writes
  `telegramChatId`/`telegramChatType` only after the allowlist accepts the message; a blocked
  sender changes nothing. `telegramActorId`/`telegramActorUsername` are written only for an
  individually authorized sender.
- **Chat authorization is not individual approval authority.** An `@username` matches the sender; a
  numeric entry matches the CHAT id for messages, but only `from.id` for approvals. A group id
  admits the group and never its participants.
- **Delivery binds approval + actor + chat + project.** `send_approval_request` records a binding
  under `telegramApprovalBindings` in the existing `user_preferences` main JSON (no migration),
  TTL 24 h, pruned at 7 days, capped at 100. No individually authorized actor, an actor removed
  from the allowlist, an existing different binding, or a consumed/expired binding means nothing is
  sent. A failed send releases only the binding **it created**, so a failed resend can never unbind
  a card that was already delivered. The in-app card remains the authority.
- **Callback persists a durable decision.** `take_callback_action` refuses unbound,
  already-resolved, expired, wrong-sender, wrong-chat, de-authorized, missing-approval and
  project-mismatch callbacks. Only a valid callback writes `consumedAt` **and the decision** into
  the binding. A refusal changes no approval and consumes nothing.
- **The drain is durable and claimed once.** `drain_approval_results` reads persisted decisions (not
  a process-memory queue) and writes `drainedAt` before returning them, so an approve/reject pressed
  just before shutdown is delivered after the restart and a decision is never delivered twice. A
  decision older than the 24 h TTL is not applied; an unknown value in a corrupted binding is
  dropped, never guessed.
- **Renderer re-checks the project.** `telegramApprovalMatchesRequest` requires the id and a
  non-empty exact project match; a legacy/malformed drain result fails closed.
- **Legacy approvals fail closed.** A pending approval with no binding cannot be resolved from
  Telegram; a new properly bound approval is required.
- **No expansion of Telegram authority.** Chat writes still fail closed through the renderer bridge
  (`NO_MATCHING_GRANT`); the ONE approval executor and claim verifier are unchanged.
- **Independent review (2026-11-04).** A separate adversarial pass reproduced two durability defects
  and corrected them: a consumed decision lived only in memory (lost on restart), and a failed
  resend deleted the binding of an already-delivered card. Concurrent duplicate callbacks are
  accepted exactly once; two approvals for one actor stay project-isolated; corrupted bindings fail
  closed. Both regressions have tests that fail against the pre-review code.
- **Evidence:** `docs/acceptance-evidence/2026-11-04-p1-01-telegram-approval-identity/REPORT.md`;
  `docs/architecture-decisions/ADR-05-telegram-approval-identity.md`; Rust focused 32/32, full
  **739 passed / 0 failed / 11 ignored**, focused TS **103 + 198** across 15 files, tsc 0,
  changed-file lint 0 errors. The default full renderer run completes in 244 s (9,052 passed /
  42 failed / 25 skipped) with the pre-existing `toolExecutor` dynamic-import flake under parallel
  load; the 7 affected files pass 102/102 together, so the full suite is **not** claimed green. No
  live Telegram run and no WebView2 UI claim: this is Rust/native integration through the real
  handler functions.

### Atlas Missions — persistent outcome ownership (Delivery 6)


A Routine owns a **cadence**; a Mission owns a **result**. One Mission type ships: `rfi_resolution`
(monitor one canonical RFI until answered/closed). No Mission DSL, no success expression, no custom
prompt, no tool allowlist, no worker.

- **Same commitment substrate.** `commitment_kind='mission'` + `trigger_kind='mission'` in
  `scheduled_intents`; schema **v33** adds `mission_kind/status/objective/target_type/target_id/
  deadline_at/last_status/last_impact/monitor_impact`, all defaulting to ''/0 so no Routine or watch
  is reinterpreted. **Never a separate Missions execution engine.**
- **`mission_status` is NOT `status`.** `status` stays the lifecycle (pending/paused/cancelled/
  expired) so Pause/Resume/Cancel work unchanged; the OUTCOME is
  `active | needs_attention | completed | blocked`. Terminal = completed|blocked.
- **Completion is a fact, not a judgement.** `answered`/`closed` completes; `rejected`/`cancelled`
  **BLOCKS** (the objective became unreachable — never call that "done"). No model is asked whether
  the RFI is closed. Impact analysis may move a Mission to `needs_attention`; it can never decide
  completion, target identity, or a destructive action.
- **ONE evaluator, three activations.** `evaluateMission()` is the only completion rule, reached by a
  semantic event, the `runDueMissions()` fallback sweep (autonomous tick), and startup recovery
  through that same sweep. All share the claim CAS.
- **A claim-guarded Mission update MUST re-arm `status='pending'`.** The first cut did not, and a
  Mission fired exactly once before becoming invisible to both activation paths. Guard:
  `update_mission_rearms_the_row_so_it_can_be_evaluated_again` in `operator.rs` — and the native
  Part 19, which is what caught it. **Stub the boundary and the boundary's own contract goes
  unproven.**
- **Notifications only on meaningful transitions** — escalating to `needs_attention`, or a terminal
  state. A neutral status edit is evaluated and stored but says nothing. The decision uses STRUCTURED
  previous state (`mission_last_status`/`mission_last_impact`), never a fingerprint of generated
  text, so it does not inherit `alertQuality`'s text-dedup limitation.
- **A failed analytical substep never fails the Mission.** `rfi_impact_review` runs through the one
  Skill executor under the existing `CLOUD_PREFERRED` routing; if it is unavailable or local-only-
  unreliable, it is logged truthfully and the deterministic monitoring continues — the responsibility
  does not depend on a 4B's judgement.
- **Canonical scope only.** `projectId` + `rfiId` resolved at creation, ids persisted, ambiguous or
  unknown names refused. Matching is `(projectId, canonical targetId)`: a same-reference RFI in
  another project, or a sibling RFI in the same project, cannot wake it. A deleted target BLOCKS; it
  never retargets a lookalike.
- **No writes.** Missions monitor, evaluate, notify and analyse; they inherit approval policy for any
  future action rather than proving themselves with powerful writes. No Mission-specific approval
  bypass, ever.
- **Chat creation authority is ONE bounded grant.** `create_mission` is a write with family `mission`;
  a `mission` register and `isMissionCommand()` recognise the user's own command ("Fylgdu X eftir",
  "keep on X until …") and `REGISTER_GRANTS.mission` is **CREATE-ONLY**, single-cardinality and
  project-bound. The target row the app can resolve (RFI by reference/title) is bound by canonical id
  plus reference/label aliases, and the mission kind follows that target; a reference-coded
  deliverable is bound by name. Two targets or references is ambiguity and yields no grant. A
  read-only Mission question yields none. The handler resolves the target strictly inside the bound
  project and **reads the persisted row back** before reporting success. The grant authorises the
  commitment row only - never a worker, Playbook, message, task, register write or execution.
- **Commitments UI:** a **Missions** group showing the OUTCOME word (Monitoring / Needs your
  attention / Completed / Blocked), not the lifecycle "Watching". Terminal Missions land under
  Resolved. Objective/target editing is deliberately out of scope.
- Guards: `delivery6Missions.test.ts` (completion, blocked-not-completed, terminal guard, deleted
  target/project, activation matching incl. cross-project and sibling-RFI, escalation and silent
  recovery, failed-substep isolation, deadline warning, fallback/restart recovery), the Rust
  Mission tests, and `atlas-e2e.mjs` **Part 19** (real `create_mission` → event evaluation →
  deterministic completion → one notification → terminal guard → sibling project untouched).

### Atlas Activity / Inbox — one ledger, three surfaces (Delivery 7)

```text
COMMITMENTS  what Atlas is responsible for   scheduled_intents
ACTIVITY     what Atlas did or noticed       atlas_activity   (schema v34)
INBOX        what needs the user             a QUERY: requiresAttention && resolvedAt IS NULL
```

- **Activity is structured application state, not assistant prose.** Every row is written from a
  VERIFIED structural outcome — a Mission transition that committed, a validated material result, an
  execution that failed. Never "the model said it did something".
- **One writer:** `recordAtlasActivity()` in `lib/atlasActivity.ts`. Nothing inserts rows itself, and
  the writer **cannot throw** — a recording side-effect must never break the execution that produced
  it (the first cut did exactly that, synchronously, and broke Mission evaluation wherever the IPC
  surface was incomplete).
- **One label/classification owner:** `ATLAS_ACTIVITY_REGISTRY`. It owns category, severity, label
  and `requiresAttention`. **Whether something needs attention is a property of the event type** —
  never inferred from wording, never from a model, never from message text. An unknown event type is
  REFUSED.
- **Idempotency is structural and database-enforced:** `dedupeKey = eventType|sourceId|occurrenceId`
  with a UNIQUE index. Never a fingerprint of generated text. Two rows with the same key and
  completely different wording collapse to one.
- **The Inbox is a projection**, never a copied table: `requiresAttention && resolvedAt IS NULL`.
  Historical rows are never rewritten — `resolved_at` is a separate column from `acknowledged_at`,
  which is separate again from `seen_at`. There is no single `read` boolean.
- **Acknowledgement changes NO project state.** It does not resolve an RFI, complete a Mission or
  close a task, and the row stays in history.
- **Resolution is deterministic auto-resolution**, restricted to the source (and optionally the event
  type) that raised it, so it can never clear unrelated attention.
- **Noise is the failure mode that kills this feature.** Record NOTHING for: a Mission reevaluation
  with no state change, a Routine cycle with no material finding, an unmatched semantic event, any
  `DATA_CHANGED`, a Skill's internal start/success under a parent that already records the outcome,
  or an ordinary chat answer. Covered by tests — keep it that way.
- **The parent execution owns the user-facing record.** Routine → Skill → material finding is ONE
  row, not one per step.
- **Activity outlives delivery.** The row is written independently of any channel; a failed Telegram
  push leaves something durable to come back to. This is not a notification framework — do not grow
  it into one.
- Guards: `delivery7Activity.test.ts` (recording, four noise cases, registry classification,
  structural idempotency, ack-vs-resolve, auto-resolution scoping) and `atlas-e2e.mjs` **Part 20**
  (deterministic escalation → one attention row → UI render → ack leaves no project trace → RFI
  resolves → auto-resolved Inbox → both transitions in history → sibling project separate).

### Mission types are registry entries, not branches (Delivery 8)

Two types ship: `rfi_resolution` and `deliverable_issuance`. **Adding the second required no schema
change, no new engine, no new event dispatcher and no new Activity pipeline** — that is the proof the
abstraction holds.

- **One type registry** in `missions.ts`: `kind`, `label`, `targetType`, `activationEvents`,
  `supportsImpactMonitoring`, an optional `impactReview` declaration, and
  `evaluateTarget(target, intent, now)`.
- **`evaluateTarget` is the ONLY type-specific code, and it must stay reporting-only.** It may NOT
  write Mission state, record Activity, notify or claim. The shared `evaluateMission` owns claim/
  idempotency, project + target existence, deadline resolution, the transition decision, Activity,
  notification, persistence and the fallback sweep. **Never branch on Mission kind inside the shared
  evaluator** — add a registry entry instead.
- **The registry owns the activation set.** Matching uses `entry.activationEvents` and
  `entry.targetType`, so one type's events cannot wake another (an RFI event must not wake a
  deliverable Mission).
- **Target lookup is registry-driven AND project-scoped:** `fetchMissionTargets(targetType,
  intent.projectId)`. `deliverable_list` REQUIRES a `projectId`; omitting it made every Deliverable
  Mission block on a target it could never find. The unit mock now mirrors the command (throws without
  it) — a mock more permissive than its command certifies bugs.
- **A deliverable carries TWO identifying strings**, like a register row: label it
  `code — title` (via `registerLabel`), never title alone, or the reference a PM actually types
  (`AF-102`) will not resolve.
- **Deliverable vocabulary is classified, exhaustively and disjointly:** success
  `{delivered, approved}`, impossible `{cancelled}`, asserted to equal
  `DELIVERABLE_TERMINAL_STATUSES` — so a new terminal status fails the suite until it is classified.
  Never retype it; a deliverable's deadline field is `plannedDue`.
- **A passed deadline is `needs_attention`, NOT `blocked`** — lateness does not make issuance
  impossible. An explicit Mission deadline overrides the type's derived one.
- **`deliverable_issuance` makes ZERO model calls.** Keep it that way: it is the deliberate contrast
  that proves the Mission engine is not a model feature.
- **No new event type was needed.** `deliverable.status_changed` already existed and the fallback
  sweep covers a `plannedDue` change; adding `deliverable.due_date_changed` would be vocabulary
  growth without a proven need.
- Guards: `delivery8MissionTypes.test.ts` (registry consistency, vocabulary exhaustiveness,
  `evaluateTarget` truth, the second type through the SHARED evaluator, matching isolation, zero model
  calls) and `atlas-e2e.mjs` **Part 21** (real tool call → canonical id → derived-deadline attention →
  real status change → completion → auto-resolved Inbox → terminal guard → sibling project separate).

### Missions may PROPOSE, never act (Delivery 9 — COMPLETE)

**A Mission does not take action.** It produces a proposal; the application decides whether it may
execute: `Mission → proposal → USER APPROVES THE EXACT ACTION → revalidate → toolExecutor →
wasApplied() → applied`.

- **First capability is `create_follow_up_task` → `create_task` only.** No status mutation: marking a
  deliverable `delivered` or an RFI `closed` asserts a fact about the project, and Atlas's wish for
  the Mission to succeed is not evidence the fact became true.
- **Capability is code-owned.** A Mission type declares a SEMANTIC capability
  (`suggestedActions`) and `MISSION_ACTION_CAPABILITIES` is the only mapping to a tool. A model never
  chooses the tool, and the task fields are deterministic (title `Follow up <label>`, due the day
  before the deadline else tomorrow, priority `high`). Zero model calls.
- **Proposing creates NOTHING.** Asserted in both the unit suite and the native scenario.
- **Approval binds the FROZEN args** stored at proposal time and executed verbatim — nothing re-asks a
  model what it meant, so approval cannot drift. Scope comes from `proposal.projectId`, never the open
  page.
- **Durable by necessity:** the interactive `pendingApprovals` array is in-memory, so a proposal raised
  while the user is away needs schema **v35 `atlas_action_proposals`** (UNIQUE `dedupe_key` =
  `actionType|commitmentId|occurrence`). The interactive approval path is deliberately UNTOUCHED.
- **Revalidate before executing**, every time: project, Mission (live, `needs_attention`, non-terminal),
  target existence, and the type's OWN evaluator says the outcome was not reached. A stale approval
  EXPIRES, never applies. Expiry is state-based, never a timer.
- **Exactly-once via `claim()` CAS** (`pending → approved`); application is only recorded after
  **`wasApplied()`** proves the write. A success-shaped message is not proof.
- **Applying an action does NOT complete a Mission** — the objective is a real-world fact. Asserted
  natively.
- **Acknowledgement ≠ approval.** "Mark reviewed" and "Approve the action" are separate controls and
  separate states. Never merge them.

**RESOLVED (was the open blocker):** the approved action failed inside `create_task` with
`"Failed to create task: t.includes is not a function"`. Root cause: **`parseNaturalLanguageDate` in
`toolExecutor.ts` opened with `dateStr.includes('T')` on a string-only parameter**, and a Mission
proposal freezes `dueDate` as **epoch ms** — the shape the Task column stores, and therefore valid. A
number receiver has no `.includes`, so the create aborted. The proposal's args were never the defect;
they exposed a latent intolerance in a shared date helper the interactive path never hit because the
model sends natural-language strings.

Fixed at the authoritative boundary, not by coercion: **`parseNaturalLanguageDate` now accepts
`string | number | null | undefined`** — a finite positive number is already resolved and returned
unchanged, a non-empty string parses as before, and anything else (object, array, boolean, 0, NaN) is
treated as "no date". Deliberately NOT `String(value)`, which would store `[object Object]` as a due
date. **Any future caller that already holds an epoch needs no stringify.**

Regression: `createTaskRepro.test.ts` runs the **REAL** `toolExecutor.execute('create_task')` (real
target resolution, normalization and duplicate scan) with the exact frozen proposal args across five
data cases — all five failed before the fix and pass after. **Lesson: a Mission-proposal test mocks
the executor on purpose, so it can never catch a defect in the tool it reaches — that needs a
boundary test against the real executor.**





### The graph needs edges — `entity_links` (v25)

The only cross-register links in the schema were `change_orders.linked_rfi_id` and
`transmittals.linked_rfi_id`. **There was no RFI→task link at all**, so "this RFI answer affects
Monday's pour" could only ever be inferred from prose, never derived. `entity_links` is one
generic edge table (`from_type/from_id → to_type/to_id`, `relation`) serving that and the
conversation→entity links. `entity_link_list` matches in BOTH directions — an RFI asks what it
affects, a task asks what is blocking it, and neither should have to ask twice. Re-asserting the
same edge is idempotent (`INSERT OR IGNORE`), because refusing would make the caller handle a
non-problem. Tools: `link_entities`, `list_links`.

### Atlas has one inbound sense — `outlook_fetch_inbox`

Until this existed the ONLY way information entered the app was a human typing or pasting it.
Atlas could reason across nine registers and learn nothing on its own. `scripts/outlook_inbox.ps1`
reads classic Outlook over COM and emits JSON; `outlook_fetch_inbox` (in `system.rs`) runs it.

- **Classic Outlook only.** `Outlook.Application` resolves to `OUTLOOK.EXE`; new Outlook
  (`olk.exe`) is a web wrapper with **no COM/MAPI surface**, so having it open does not help.
- **Format filter dates with `InvariantCulture`.** This machine is is-IS, where `MM/dd/yyyy`
  renders with dots and Outlook silently reads the date back wrong.
- **`Restrict()` is not trustworthy on this mailbox** — it returns items outside the window. The
  list is sorted newest-first and the scan stops at the first item past the cutoff instead.
- **Resolve PowerShell by ABSOLUTE path.** The packaged app inherits no shell PATH; a bare
  `powershell.exe` failed with "program not found" — found by testing through the built app, not
  the script. The script itself is embedded with `include_str!` so it behaves identically in dev
  and packaged and cannot go missing from an install.
- **Strictly read-only**: never sends, moves, deletes or marks read. Reading is safe to retry;
  everything else needs a human decision. Bounded at 90s so a wedged COM call cannot hang the app.
- Tools: `fetch_inbox`, then `log_email` to file it into the Email Register.

### One Outlook session at a time, and it never starts Outlook (2026-11-15)

A live incident produced repeated "Outlook has exhausted all shared resources" dialogs: three
parallel Atlas reads each spawned a PowerShell process and opened its own MAPI session, and a
90-second timeout returned an error but left its child running. The contract now:

- **`commands/outlook_session.rs` is the ONE entry point** for `outlook_fetch_inbox`,
  `outlook_fetch_calendar` and `outlook_read_attachment`. A process-wide gate allows one COM read
  at a time; a second caller waits, it does not open a second session.
- **A timeout KILLS its own child.** `child.kill()` is applied only to the helper this call
  spawned; the staged script is removed on every exit path. Never reintroduce
  `recv_timeout` + `wait_with_output`: that shape leaks the PowerShell process and its MAPI session.
- **A timeout arms a 60-second cool-down**, so a model turn or watcher cannot retry into a wedged
  Outlook and produce another dialog. The refusal names the action to take.
- **The readers never start Outlook.** All three scripts check for ONE running classic Outlook and
  use `GetActiveObject` (falling back to `New-Object` only after that check). With Outlook closed
  they return `ok:false` / `outlook_unavailable` and launch nothing.
- **A dialog is not a read.** `MainWindowTitle` containing `Outlook Data File` or starting with
  `Opening - ` is refused before COM. A COM call that still hangs is caught by the timeout + kill.
- **This does not change the read-only, paging or project-scoping contracts.** It only controls
  how many Outlook sessions exist and what happens to a helper that stops responding.
- Guard: `outlookSessionSafety.test.ts` plus the Rust `outlook_session::tests`.

### The inbound sense runs on a timer — [`inboxWatcher.ts`](src/renderer/lib/inboxWatcher.ts)

`fetch_inbox` lets Atlas read mail when it decides to. That still leaves the interesting case
impossible: a consultant answers an RFI at 16:40 and nobody finds out until someone thinks to ask.
The watcher polls (opt-in, default OFF — `inboxWatchEnabled` / `inboxWatchMinutes`) and hands
anything relevant to the planning cycle.

- **It never files mail by itself.** The Email Register is a user-visible project record, and
  auto-filing every message would flood it. The watcher only decides "this concerns project X" and
  lets the planning cycle choose `log_email` / `create_rfi` / `create_task` / ignore.
- **Relevance is matched, not guessed** — project number, full name, a distinctive token, an
  abbreviation, or a sender already on that project's correspondence. No model call, so it is cheap
  enough to run often.
- **The abbreviation rule reads FROM the message, not from the project name.** Real mail says
  "RE: M-hús, loftræsing í varðveisluhúsi", never "Menningarhúsið í Skagafirði". Generating a guess
  from the token fails, because the abbreviation takes a syllable from the MIDDLE of the compound
  ("menningar-HÚS-ið"). And `norm()` must strip **commas**: with only `-_.` stripped, "m hús," is
  followed by a comma and the match silently fails. Both bugs were caught by
  `inboxWatcher.test.ts` using the real subject lines — and a watcher that matches nothing looks
  exactly like one that works, which is why the tests use live mail rather than invented examples.
- Seen messages are remembered by Outlook **EntryID**, so nothing is raised twice.
- A match queues a reactive trigger for that project, so mail that just landed is reasoned about in
  THIS cycle rather than next hour's.

**A digest-style sender defeated both halves of the watcher at once.** An hourly Autodesk Forma
summary (open coordination clashes, who's overdue, who it's assigned to) matched nothing, because
the matching window only searched the first 600 characters of the plain-text body and the digest's
project header sat past it. Fixed the project name (renamed to match), but that alone would not
have fixed the bug: even a matched digest handed Atlas only the first **300** characters in the
planning prompt — entirely consumed by the header/greeting, never reaching the actual issues. Both
windows are wider now (1600 / 1000 — see `projectTextMatch.ts` / `inboxWatcher.ts`), sized off a
real captured digest, not guessed. A second problem this surfaced: a digest sender re-mails the
SAME open issue every cycle, so without dedup Atlas would re-file it hourly for the life of the
project. `extractTicketRefs()`/`dedupeTicketRefs()` extract `#134`-style refs deterministically —
**never left to the model**, because `log_email`'s `body` is model-summarised and can drop the
number it paraphrased away — and suppress a message whose issues are all already logged, while
still surfacing one with a genuinely new issue (flagged `NEW:` in the prompt).

**Impact links are read back, not only written.** `observationLayer` resolves `entity_links` into
labelled edges (`RFI-007 --affects--> task "Steypuvinna"`) and the planner is instructed to reason
about consequence from them. Writing edges that nobody reads would leave downstream impact exactly
as inferable-from-prose as it was before the table existed.

### The forward-looking half — [`calendarWatcher.ts`](src/renderer/lib/calendarWatcher.ts)

`inboxWatcher.ts` looks backward at mail already arrived. This looks forward at meetings already on
the Outlook calendar, so a project meeting can land on Dagatal before it happens rather than only
being reconstructed afterward from the minutes. Same opt-in-off-by-default shape
(`calendarWatchEnabled` / `calendarWatchMinutes`), and the identical five-tier matching engine —
extracted out of `inboxWatcher.ts` into [`projectTextMatch.ts`](src/renderer/lib/projectTextMatch.ts)
once a second watcher needed it, rather than risk the two copies drifting the way `taskStatus.ts`
exists to prevent for register vocabularies.

- **Dedup is a real column, not a guess.** `events.outlook_entry_id` (schema v30) is checked
  before a matched meeting is even surfaced to the planner, so a still-open recurring meeting
  cannot be proposed for `create_event` twice across polls. The planning-prompt block hands Atlas
  the exact Outlook entry id to set — omitted or invented, dedup breaks.
- **A meeting marked Private or Confidential never reaches this process at all** — filtered inside
  `outlook_calendar.ps1` itself, before the JSON is even written, not downstream.
- **No approval gate.** `create_event` stays out of `APPROVAL_REQUIRED_TOOLS` — same risk tier as
  `create_task` / `log_email`, not the register `create_*` tier. Safety is the dedup key plus
  `repeatGuard`'s existing 72h same-title window as a backstop.
- **Reschedule detection is deliberately not built.** If a synced meeting moves in Outlook, the
  Dagatal copy does not follow — v1 is "create once and dedupe," not "keep in sync." A natural v2
  once creation is proven in practice, not built ahead of that evidence.
- Recurring meetings need `IncludeRecurrences = $true` and a `Sort('[Start]')` **before** anything
  else runs, or the Items collection returns only the series master with no real occurrence dates —
  the calendar analogue of the inbox script's `Restrict()` distrust. This script has not yet been
  verified against a live mailbox the way `outlook_inbox.ps1` was; treat its `Restrict()` usage as
  unproven until it has been.

### Ambient Atlas — the inbox became project evidence (v3.63.0)

The last capability gap was that nothing in the app OBSERVED. The inbox watcher matched mail to a
project and put its text in front of one planning cycle; nothing turned "the consultant just
answered RFI-031" into a proposed register change with its evidence attached, and nothing survived
the turn that read it. Live Communications Intelligence is that layer. It is a **product layer, not
a Mission workflow** — and it composes the frozen primitives exactly as the four PM workflows do:
bounded inference → a durable proposal → human approval → `toolExecutor` → `wasApplied()` →
Activity. `ATLAS_PM_WORKFLOWS.md` §5 is the catalogue entry; this is what an agent must not break.

- **`communications` (schema v36) is the exactly-once boundary.** UNIQUE on
  `(provider, external_id)` — canonical provider identity (Outlook EntryID), never subject/body
  text. Ten reads of one message are one row; a restart, an overlapping window and a week-long
  catch-up all collapse onto it. The sync cursor (`app_state.communication_sync_state`) is an
  optimisation, not the guarantee: losing it costs a wider re-read and duplicates nothing.
- **`src/renderer/lib/communications/`** owns the pipeline: `sync.ts` (ingest + cursor),
  `association.ts` (which project), `entityCandidates.ts` (which rows, and which project holds a
  named reference), `dates.ts` (relative dates), `findings.ts` (validation), `analysis.ts` (the one
  bounded cloud call), `proposals.ts` (dedupe/supersede/revalidation), `pipeline.ts`, `briefing.ts`.
- **The model never names a tool, writes arguments, or computes a date.** It returns a finding kind,
  a candidate id, a verbatim excerpt, a verbatim date phrase and a certainty.
  `capabilities.ts` maps the semantic finding to the canonical tool (the
  `MISSION_ACTION_CAPABILITIES` rule); `dates.ts` resolves the phrase **against the
  communication's own timestamp**; `findings.ts` drops anything whose evidence is not actually in
  the message and degrades anything that cannot be pinned to a row to information.
- **No analysis before a `trusted` project.** One cloud call per message, five per cycle, three
  attempts, cloud-only (the 4B is never asked to reason about a mailbox), and never a re-analysis of
  an unchanged message (`analysisVersion`).
- **One proposal subsystem, two producers.** `atlas_action_proposals` gained `source_kind`,
  `source_communication_id` and `evidence_text`; a Mission proposal is still identified by its
  Mission and a communication proposal by its source MESSAGE. `atlas_proposal_create` validates the
  two shapes separately — demanding a Mission id for the communication half is how a fabricated
  commitment would get invented. `loadProposals()` is Mission-only; the communication half is
  `loadCommunicationProposals()`.
- **Dedupe is structural**: `communication|tool|row|field|value`. The same value said twice raises
  one proposal; a different value **supersedes** the pending one; a value that returns after its
  predecessor was applied raises a NEW decision point (occurrence-scoped key) instead of being
  swallowed by `INSERT OR IGNORE`.
- **Approval revalidates before it writes** and expires with a truthful reason rather than applying
  a regression: an RFI that is no longer awaiting a response (`isAwaitingResponse({ status })` — a
  ROW, not a bare string) or a task already terminal is refused, then `claim()` → the ONE executor →
  `wasApplied()` exactly as a Mission proposal does.
- **`list_communications` covers every prompt via `observationLayer`, so a tool the loop names must
  be whitelisted** — the v3.44.0 lesson. It IS in `AUTONOMOUS_TOOL_WHITELIST`, in `isValidToolName`,
  in the local catalogue, and claimed by the `email` register in `intent.ts` (group key
  `communication`) so subsetting can never starve it.
- **Raw mail stops being re-read once it has been interpreted.** `renderInboxMatchesForPrompt` takes
  the provider ids of messages whose meaning is now carried by a validated analysis and shows a
  one-line pointer instead of the text: one email must not be interpreted twice by two paths, and
  the second interpretation has no evidence trail. A message that has NOT been interpreted
  (analysis pending, provider down, no cloud configured) is still shown in full — the loop never
  loses the only reading of it that exists.

**Four live defects surfaced while building it, all of the "looks like it works" family:**

- **`normalizeRef('RFI-031')` strips leading zeros (`RFI-31`) while the extractor PADS
  (`RFI-4` → `RFI-004`)** — so comparing a padded reference to a stripped one matched nothing, and
  reference-based association silently resolved to "no signal". `entityCandidates.ts` now compares
  both sides through one `squash()` (separators collapsed, leading zeros dropped).
- **A project number and a register reference on ANOTHER project are not a contradiction.**
  Per-project RFI numbering restarts at 001 on every job, so two live projects holding an `RFI-031`
  is the ordinary case. Treating it as ambiguity asks the PM a question about nearly every project
  email. The mail's OWN identification (thread/number/name) decides; with **no** project named, two
  projects holding the reference IS ambiguous — which is where the isolation guarantee lives
  (`communicationIntelligence.e2e.test.ts` E2E-9).
- **`normalizeDate` in `toolExecutor` called `.toLowerCase()` on whatever it was handed**, so
  `update_deliverable` crashed with "dateStr.toLowerCase is not a function" on an **epoch-ms date —
  the app's own stored form, and what `update_task` has always accepted**. A date the application
  itself produced could not be written back. Fixed at the helper, not at the caller.
- **`database::execute()` takes a non-reentrant `Mutex`**, so calling it while already holding the
  connection guard deadlocks the whole app — it hung `cargo test` on the first re-seen message.
  Inside a held guard, use the guard's own `conn.execute`. (`proposals.rs` already did this by
  ordering; the new module had to be told.)

Two status contracts were also finished on the same axis the feature depends on: `update_rfi`
now **resolves or refuses** a status (`resolveStatus` against `rfiStatus.ts`'s own vocabulary and
alias table — the tolerant `normalizeRfiStatus` maps anything unknown to `submitted`, so its
refusal branch could never fire and a live RFI could be moved backwards), and `update_deliverable`
validates its status at all (it passed the raw model value into a table `isOpenDeliverable` reads).
`resolveStatus` accepts aliases keyed either way now, so a vocabulary module does not have to guess
which spelling the resolver prefers.

Guard: `communicationIntelligence.e2e.test.ts` — eleven scenarios through the real pipeline and the
real executor (ingestion/exactly-once across a restart, ambiguous project + thread memory, approval,
stale proposal, contradiction/supersede, meeting, morning briefing, noise, outage, decline, and
project isolation), plus `communicationDates` / `communicationAssociation` / `communicationFindings`
/ `communicationProposals` for the pure rules.

### The reader cap could skip mail; now it cannot (v3.63.1)

v3.63.0 shipped the pipeline with a hole underneath it: `outlook_inbox.ps1` returned the
**newest 40** messages of the window and `ingestInboxMessages` then set `lastInboxSyncAt = now`
regardless. An app closed long enough to accumulate more than 40 messages therefore read the
newest 40 and **silently skipped the rest for ever** — no error, no gap, and no way for the user
to find out. Exactly-once persistence was doing its job; the rows were never fetched.

- **The cursor is a coverage boundary, not a clock.** `lastInboxSyncAt` now means: every message
  in the window at or before it that the source promised to expose is ingested. It advances only
  when a batch reports `complete: true`, and then only to the window's fixed upper bound — never
  to `Date.now()`, because mail that arrived while the chain ran belongs to the next window
  (which overlaps it by `CURSOR_OVERLAP_MS`). The invariant is written in `sync.ts`'s header and
  guarded by `communicationCatchUp.test.ts`.
- **The reader is paged, and its order is total**: `(ReceivedTime desc, EntryID desc)`. A page
  boundary on the timestamp alone loses the rest of a tie group, and a mailbox replay or a digest
  hour can put >40 messages on one instant — so each run of equal timestamps is buffered whole and
  sorted by EntryID before the page is cut. The calendar does the same on `(Start asc, EntryID asc)`.
- **The reader reports its own limits and the client never guesses past them.** `truncated` = a
  continuation exists; `incomplete` = the per-call enumeration bound (`MaxScan`) cut the walk;
  `complete` = the window floor was reached with no remainder. Only `complete` may advance the
  cursor, and a cap is never silent.
- **The per-cycle ceiling defers, never truncates**: 4 batches / 240 records, then
  `catch_up_incomplete` is written durably with its reason, the cursor stays put, and the next
  35-minute cycle resumes from the persisted continuation. A provider failure, a failed row
  write, a stalled continuation and the scan bound all take that same path.
- **There is no seven-day horizon any more.** The window floor is the safe cursor (minus the
  overlap) however far back it is, so a gap is a backlog to cover across bounded cycles rather
  than something to skip at a week. Only a first-ever sync (no cursor at all) reads a bounded
  recent window and starts the cursor there.
- **The calendar needed the same paging for a different reason.** It re-reads a forward window on
  every poll, so a truncated read is retried rather than lost — but with more than 50 meetings in
  a fortnight a timestamp-only page would return the same page for ever. It now pages the whole
  window within one poll, and Private/Confidential meetings are filtered before a page slot is
  consumed, so they can never shift the boundary.
- **Proven live and read-only**: the real mailbox paged 5 messages with `MaxItems 2` as 2/2/1
  across three separate processes, `complete` only on the last; a 120-day calendar window paged
  3 of 4 meetings with a valid continuation. No mailbox state was written by any of it.
- Outlook remains the only live source: **Graph/OAuth is still not implemented**, and the feature
  verdict stays `READY WITH CONNECTION LIMITATION`.

Guard: `outlookReader.test.ts` drives the REAL scripts through their `-FixturePath` seam (100
messages through a 40-item cap, 100 at one timestamp, cross-process continuation, an enumeration
bound that must not report complete), and `communicationCatchUp.test.ts` /
`communicationSync.test.ts` pin the cursor policy above it — including that only the state machine
may write the cursor.

### Atlas now sees the whole board


The loop observed nine registers and read **none** of: the inbox, the meeting record, the
deliverables board, or the calendar. So "what will burn me this week?" was answered without
looking at any of them — on the live project that hid 18 email-intel rows and 34 notes while the
agent re-nudged one task fifteen times. `observationLayer` now also produces `emailSummary`,
`meetingSummary`, `deliverableSummary` and `calendarSummary`, and **every actionable row carries
`[id:…]`** (the `planningPromptIds.test.ts` rule) so the signal is reachable, not just visible.
`update_email` was added at the same time — an email that could be flagged but never closed out
gets re-flagged every cycle forever.

### A setting you cannot change is not a setting

`NumericField` in `Settings.tsx` was a controlled input that propagated a keystroke only when
the value was ALREADY in range:

```ts
const n = parseInt(e.target.value, 10);
if (!isNaN(n) && n >= min && n <= max) onChange(n);   // the ONLY commit path
```

To type any multi-digit number you must pass through a shorter prefix, and that prefix is below
the minimum — so it is rejected and the box snaps back before you finish. **Seven of the ten
numeric AI settings could not be edited at all**: chat max output (min 128), deep analysis output
(min 256), tool output (min 64) and actions-per-day (min 10) were entirely un-typeable; only the
fields with min ≤ 1 worked, which is why actions-per-HOUR seemed fine and actions-per-DAY did not.

The field now keeps its raw text locally, commits live only when the text is already valid, and
**clamps on blur/Enter**. An empty or nonsense box reverts to the last good value rather than
writing NaN into settings. Guards: `numericField.test.ts` (which also asserts the OLD rule blocked
each case, so the test cannot go vacuous) and `settingsCoverage.test.ts`.

**`settingsCoverage.test.ts` is the end-to-end guard**: every key in `AI_SETTINGS_DEFAULTS` must be
referenced somewhere in `Settings.tsx`, the save path must spread `...aiDraft` rather than listing
fields by hand, and the dirty check must derive from the settings keys. Adding a setting with no
way to change it is otherwise invisible until a user reports it.

**Checking is not acting.** `inboxWatchMinutes` controls how often Atlas LOOKS at Outlook (no AI
call, no writes). `autonomousActionsPerHour` caps what it may CHANGE — it becomes a minimum
interval between writes (`3_600_000 / actionsPerHour`), so 2/hour means one write every 30 min.
Two numbers next to each other invite the reading that they are the same budget; the Settings copy
now says outright that they are not.

### No function may call itself with no way out

Twice a mechanical sweep rewrote the BODY of a local helper into a call to the
shared helper of the **same name**:

    function formatDate(ms: number): string {
      return formatDate(ms);   // ← stack overflow on first render
    }

First `DeliverablesTracker`; then, after I had "fixed" it, `MemoryVault` and
`CatchUp` — where it took the whole page down with *Maximum call stack size
exceeded*. **`tsc` cannot see it** (the types are perfect), eslint cannot see it,
and no unit test covered those components. Guard:
`noSelfRecursiveHelpers.test.ts`, which also fails when a file both **imports**
a date helper and **declares its own**, since that shadowing is what produced the
crash. Verified by reintroducing the bug and watching it fail.

**When running any codemod over this repo, re-run the whole suite afterwards —
including after a SECOND sweep.** The second sweep is the one that shipped.

### Can the local model run all of this?

> **Measured again 2026-10-25 (source of truth):** `toolSchemas.ts` advertises **127** chat tools,
> **104** of them local (`LOCAL_TOOL_NAMES`), leaving **23** cloud-only. The v3.53.0 figures below
> are historical and are not the current catalogue. See
> [`docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md`](docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md) §1.

Measured on **3.44.0** (regenerate these, do not trust them — the previous set was measured at
3.32.0 and had drifted by 3 cloud tools, 3 local, 242 chars and 9 cloud-only entries):
**95 cloud tools, 79 local** (v3.53.0 — local gained correspondence, reminders, links, project analysis and estimate comparison; see the v3.53.0 section). The generated local tool catalogue is **6,478 chars**, inside a
`LOCAL_DIRECTIVE_RESERVE_CHARS` of 14,500 and a `DEFAULT_LOCAL_CONTEXT_CHARS` of 16,500 — so
~2,000 chars of slack remain above the reserve, and that slack IS the RAG/summary budget. It fits,
and every register Atlas is responsible for is reachable offline. Re-measure rather than assuming:
`aiStackAudit.test.ts` fails if the catalogue outgrows the reserve or the slack drops below 2,000.

What is deliberately **cloud-only** (26): `delete_project`, `link_notebook_to_project`,
`list_photos`, `list_emails`, `list_finance_rows`, `web_search`, `get_dashboard_insights`,
`get_project_context`, `summarize_project`, `generate_stakeholder_report`,
`export_project_document`, the four `folder_*` writes, the four `autonomous_*` goal tools, and the
correspondence/reminder/link long tail (`fetch_inbox`, `log_email`, `update_email`,
`schedule_reminder`, `list_reminders`, `link_entities`, `list_links`). Local keeps every
**create/update** verb for projects, tasks, and all nine registers, plus `search_knowledge_base`
and `list_knowledge_bases`.

**The autonomous loop is not bound by either catalogue.** Its tool list is
`AUTONOMOUS_TOOL_WHITELIST_ARRAY` joined into `AVAILABLE_TOOLS_STR`, so a cloud-only chat tool
(`log_email`, `update_email`, `link_entities`) is still callable by a **local** autonomous cycle.
Two different lists, two different budgets — do not reason about one from the other.

**Honest limits.** 63 tools is a lot to choose between for a 4B model, and on local **no native
tool schemas are sent** — the markdown catalogue is its whole world and it must emit well-formed
JSON itself. Single-step work (log a task, update an RFI, record minutes, answer from the
snapshot) is realistic. Multi-step chains — list → resolve → batch update → verify — are where a
4B on CPU degrades. That is survivable **because the failure mode is safe**: `resolveWriteTarget`
refuses rather than guesses, `wasApplied` stops a refusal being reported as done, and
`reschedule_project` refuses a cycle. A struggling local model produces *nothing*, not silent
corruption. Hybrid remains the right default; local-only is a genuine offline fallback, not a
downgrade in safety.

### Needle 3 was evaluated for local bounded automation and rejected (benchmark-only, 2026-09-22)

The idea was a reflex layer in front of Qwen: `deterministic Atlas → Needle 3 → proposal → existing
validation`, so routine local writes would not cost a 4B reasoning turn. It was measured against the
real local tool surface and it does not work. Full evidence: `ATLAS_NEEDLE3_BENCHMARK.md`;
reproducible harness under `scripts/needle/` (nothing in `src/` imports it except its own corpus
guard). **Do not re-litigate this without new evidence — specifically, a platform fine-tune.**

- **It is not a better bounded worker, it is a faster weaker one.** On 203 cases built from the real
  `getLocalChatTools()` schemas (71% Icelandic), stock Needle 3 (20 layers) passes **11.8%** with the
  production schemas and **16.0%** in its best configuration, against **31.0%** for the existing
  Qwen3.5-4B local path. The ladder is worse: 8L 7.4%, 4L 11.3%.
- **Icelandic does not work at all**: 4–8% across every depth. `RFI-031 er svarað.` produces
  `create_rfi(subject="RFI-031", rfiNo="svarað", sentTo="svarað")` — the v3.50.0 duplicate-row shape,
  at 0.5–0.9 confidence.
- **The safety class is the blocker, not the speed.** It calls a tool on ~80–95% of unsupported
  requests (email, ordering, delete), and invents arguments in 56 cases even when the correct tool is
  the *only* one offered. Its confidence is anti-calibrated on this workload: 47 mistakes at ≥0.90.
  Qwen has the same false-call weakness (16/20) but is far more accurate overall.
- **Speed is real but bounded by the accuracy.** 296–1,006 ms median versus Qwen's 9.1 s on the same
  bounded prompts (and 115 s median for a real production local turn), and it coexists with
  llama-server (1.8× degradation while Qwen generates). But it can safely take only ~1 in 8 of these
  requests, seven of which still need Qwen — that adds a hop, it does not remove one.
- **No fine-tune was run, and the gate for one is not met** (Phase 23: the failure is broad, not
  "promising but systematic"). Two facts also weigh against it: locally fine-tuned weights lose the
  calibrated confidence head, and the tuned-weights worker **crashed the engine process** on this
  machine in 2/203 cases at 8L and 8/203 at 4L.
- **Toolchain facts worth keeping**: `cactus-needle` 3.0.4, Windows x64 supported, engine 1.2 MB +
  `needle3.cact` 33.7 MB, telemetry disabled with `NEEDLE_TELEMETRY=0`/`DO_NOT_TRACK=1`, inference
  fully offline, ladder rungs buildable locally with `needle build --layers N` (it drops a 230 MB
  `checkpoints/` download — git-ignored, never commit it).

Production Local remains `deterministic → Qwen3.5-4B on llama.cpp`, unchanged by this pass.
### Atlas autonomous agent

- **Loop:** observe → plan → execute, dynamic interval 3h–35min by urgency. Zero-urgency skip,
  14-day dedup, note-spam guard.
- **Every actionable row in the planning prompt MUST carry `[id:…]`.** The loop observes nine
  registers and `urgencyScore` spans all of them, but for a long time only tasks, RFIs and
  transmittals rendered ids. Risks and submittals were reduced to counts; change orders and
  procurement signals carried ids in the observation and **dropped them at the prompt boundary**;
  coordination signals were plain strings. Atlas therefore detected the problem, escalated urgency
  correctly, and had nothing to call `update_risk` / `update_submittal` / `update_change_order` /
  `update_interface` / `update_bidder` with — the only reachable actions were a duplicate row or a
  Telegram message. Worse, the risk section literally said *"consider create_risk to log
  mitigations"* for risks already open. If you add a register to the observation, render its ids.
  Guard: `planningPromptIds.test.ts` (and it asserts no section carries an affirmative
  `create_*` instruction for rows that already exist).
- **Approval gate:** all `create_*` register tools require approval; the request renders as an
  inline chat card at the desk or Telegram's ✅/❌ inline keyboard otherwise (v3.39.0 — see "Atlas
  talks back," above) — both resolve the same `pendingApprovals` entry. Outbound alerts pass
  `alertQuality.ts` (rejects truncated/short/garbled/repetitive text, 6h dedup) via
  `atlasMessenger.ts`, which adds the `⚠️ Atlas alert — <project>` header only for the Telegram
  channel — never a raw model fragment on any channel.
- **The alert repetition gate must not eat enumerations.** `hasExcessiveRepetition` rejected any
  repeated 3-word sequence, but *any* alert listing two items in parallel repeats the stock phrase —
  and Icelandic repeats more of it than English because the qualifier trails the noun. Three of six
  realistic Icelandic alerts were silently dropped as "word-salad" while the English equivalents
  passed. N-grams alone cannot separate the two: a legitimate 3-item Icelandic alert measures *more*
  repetitive (3 repeated trigrams / 0.30) than the real junk (2 / 0.29). The discriminator is
  semantic — **enumeration re-states a phrase around different concrete values, looping repeats them
  unchanged** — so the gate needs 2+ repeated trigrams and exempts text carrying distinct
  digit-bearing anchors, with a diversity floor so junk looping the *same* values stays rejected.
  Re-measure before touching these thresholds; do not reason about them from intuition.
- **Memory:** `atlas_memory` ("Minni") is **LEGACY and read-only** since Stage 6 — the model writer
  and every prompt injection were removed. Durable user memory is `project_memory_assertions`
  (`lib/assertions/`), read explicitly through `list_memories`; it is not an ambient chat/loop
  injection. UI at `/memory`. See
  [`docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md`](docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md) §3.8.
- **Self-trigger suppression:** 90s cooldown after each action so Atlas doesn't re-observe its own writes.
- **Multi-action:** urgency > 9 → 2 actions/cycle; steps 2+ bypass the inter-step rate limit.
- **Fallback:** cloud failure → the OTHER configured cloud provider → local (v3.39.0, see "Cloud
  backs up cloud," below); TTF timeout → consent dialog or auto-fallback.

### Atlas defaults to live (v3.38.0) — SUPERSEDED by v3.79.33

> **HISTORICAL — do not implement from this section.** v3.79.33 restored the fail-closed
> defaults: autonomousAgentEnabled, inboxWatchEnabled and calendarWatchEnabled are
> false on a fresh install and after any missing/corrupt permission value. The text below
> records what the 3.38.0 line did and why; it is not the current behaviour. The v3.79.33
> corrective section at the end of this file is authoritative.

The autonomous loop and both Outlook watchers were opt-in since they were built, each behind its
own switch in Settings. That made Atlas capable of being a live, watching PM and dormant by
default on every fresh install — the exact gap between "the app can do this" and "this is what the
app does." `autonomousAgentEnabled`, `inboxWatchEnabled` and `calendarWatchEnabled` in
`AI_SETTINGS_DEFAULTS` (`useAiSettingsStore.ts`) now default `true`. A v27 migration flips an
existing install's stored `false` to `true` once — the same one-time-nudge pattern as other forced
migrations in this file (e.g. v13's foreground-model override) — and is honest about its own
blind spot: it cannot tell "never touched the toggle" from "deliberately turned it off," and
accepts that ambiguity only on this one upgrade path, never as ongoing enforcement. All existing
safety rails (approval gate on `create_*`, rate limits, `repeatGuard`, `wasApplied`) are unchanged
by this — this flip only decides whether the loop runs at all, not what it's allowed to do once
running.

**Turning the loop on exposed a real bug in its own cadence.** `pollInboxIfDue`/`pollCalendarIfDue`
only ever run at the top of `tickInterval` — so a "check every 30 min" setting was silently
overridden by the urgency ladder the moment a project went quiet: zero urgency schedules the next
tick 3h out, during which Outlook is never even looked at. That defeats the watchers on exactly the
projects where an unexpected message would matter most — the quiet ones. `scheduleNextTick()` now
calls `clampToWatcherIntervals()`, which floors the computed delay to the shortest *enabled*
watcher interval, so the promised cadence actually holds; each watcher's own `isPollDue`/
`isCalendarPollDue` still gates the real Outlook read against its configured floor.

**The loop's priority hierarchy never mentioned Outlook.** `observationLayer` injects matched mail
and meetings into the prompt as data blocks with their own ACTION instructions (`inboxWatcher.ts` /
`calendarWatcher.ts`), but the fixed CONSTRUCTION PRIORITY ORDER list in `planningLayer.ts`'s
`SYSTEM_PROMPT_LOCAL`/`SYSTEM_PROMPT_CLOUD` was written before either watcher existed and never
updated — so when multiple signals competed for the cycle's 1-3 action budget, a fresh RFI answer
by email had no ranked place next to overdue tasks and stale risks. Both prompts now carry an
explicit tier 2 ("NEW MAIL or an UPCOMING MEETING found this cycle... the freshest ground truth")
right after safety/permit blockers.

**The calendar watcher's `Restrict()` distrust was verified live, not just inherited from the mail
script's reasoning.** Run against the real mailbox on 2026-09-02 (14-day window): `Restrict()`
returned ~200 candidate items for a window that genuinely held 10 real meetings — the same
over-return failure mode `outlook_inbox.ps1` found on this mailbox — and the existing post-Restrict
re-check (every returned item's own `Start` re-validated against the window) correctly narrowed 200
down to the true 10. Recurring meetings expanded onto their real occurrence dates, not just the
series master. `scripts/outlook_calendar.ps1`'s header now records this as verified rather than
"not yet proven" — do not remove the re-check on the theory that `Restrict()` can be trusted here.

### The Dashboard shows ONE JARVIS morning briefing (development tree, 2026-11-03)

The Dashboard used to render **two overlapping briefings**: `MorningBriefBanner`, which
printed the AI-Monitor's Markdown (`## Morning Brief`, `**Active Projects:**`) as
`whitespace-pre-line` text, and `MorningBriefingCard` ("Good morning"), which counted real
rows. They are now one card — `components/dashboard/MorningBriefingCard`.

- **One owner, one read.** `MorningBriefBanner.tsx` and `aiMonitor.generateMorningBrief()`
  are deleted. `buildMorningBriefing()` (`lib/communications/briefing.ts`) also returns a
  `portfolio` snapshot — active projects (`manageableProjects`), open tasks (`isOpenTask`),
  overdue tasks and in-progress tasks (status `in-progress`) — from the SAME `task:list`
  read, plus a `degraded[]` list naming any source whose read failed. A failed read is
  never rendered as a zero or an all-clear.
- **Metric honesty.** "Open tasks" uses `isOpenTask`, the Dashboard KPI's predicate, so the
  two numbers agree by construction; "In progress" is a separate status count and is
  labelled as such. The old banner's *In Progress: 0* next to *Active Tasks: 5* was two
  different definitions, not a defect — the unified card makes the distinction visible.
- **Density (measured on the built app).** Quiet day: greeting, date, one non-zero status
  line, one compact emerald status row ("Nothing needs your attention right now." + hint)
  with **no section heading and no bordered empty box**, then one collapsed secondary line
  when today and correspondence are both genuinely empty. Measured **237 px at 960, 245 px
  at 1280/1600** (336/344 px before the 2026-11-03 polish). A meeting or correspondence keeps
  the full labelled Today / Since-yesterday block. Busy day keeps the full hierarchy — overdue
  tasks, Atlas responsibilities (Missions), proposed updates, messages to classify — above
  today's meetings and the portfolio line, measured **542 px at 960, 550 px at 1280/1600**
  (566/574 px before; rows tightened, nothing hidden). Zero-valued chips are omitted; an
  empty portfolio says so in one line.
- **Greeting/date.** `greetingSlotForHour` (05–11 morning, 12–17 afternoon, else evening)
  and `formatDate`/`formatTime` — never `toLocale*`, never English-only copy. Greeting keys
  exist in both `briefing.json` locales.
- **Monitoring is stated, never implied.** The pill reads `useAutonomousAgentStore`
  (`isEnabled`, `loopState`, `pauseReason`): "Proactive monitoring is off" when disabled,
  auto/manual pause wording when paused. The watch/Mission engine is unchanged.
- **Dismissal is session-local**, like the deleted banner: the card returns on reload.
  `morningBriefEnabled` still governs whether it renders; `morningBriefAiSynthesis` still
  feeds the opt-in local `aiMonitor.generateBriefingFocus()` paragraph, now rendered as
  plain text (no Markdown).
- **Preserved:** stored Pulse headlines ("Latest project reviews") still render; links to
  Tasks (overdue filter), Calendar, Projects and Activity work; no data is written and no
  model is called merely to render the dashboard. Frozen/Closed projects are set aside
  through `rowsOnLiveProjects`.
- **Evidence:** `docs/acceptance-evidence/2026-11-03-unified-morning-briefing/` and
  `src/renderer/tests/morningBriefingCard.test.tsx` (16 cases). Native 42/42 on the built
  changed-source binary (SHA-256
  `291CBBB0FCF0868828F1537BDF1065EDC52F4B82E877C8E07F39F4E8B1826959`): quiet EN 960/1280/1600,
  quiet IS 1280, busy EN 960/1280/1600, busy IS 1280, and the loading skeleton. Pre-polish
  screenshots and measurements are preserved under `before-visual-polish/`.

### Atlas talks back — presence-aware delivery (v3.39.0)

Atlas's only proactive channel was Telegram, built for "away from the desk." Sitting at the
computer, Atlas never spoke — a task got created, a toast flashed for three seconds, and that
was the entire communication. `userPresence` (`'auto' | 'atDesk' | 'away'`, Settings → AI, plus
a header quick-toggle `PresenceToggle.tsx`) now drives a delivery ladder for every message Atlas
would otherwise blindly send to Telegram: an in-app chat bubble **at the desk**, a native
Windows toast when **nearby** (active on the machine, app just unfocused — auto-resolved only,
not a user-facing option), or **Telegram** when **away**. `'away'` deliberately gets no toast —
one popping mid-meeting onto a possibly screen-shared desktop is a privacy risk, not just noise.

- **One new chokepoint, five old ones.** `src/renderer/lib/autonomousAgent/atlasMessenger.ts`'s
  `deliverAtlasMessage()` is now the only place that composes/gates/sends an alert-class
  message. Before this, only the `send_telegram_message` tool handler in `toolExecutor.ts` ran
  text through `alertQuality.ts`'s quality/dedup gate — `AutonomousAgent.ts`'s "ask" flow,
  `intentRunner.ts`, `reportingLayer.ts`'s daily digest and `ruleEngine.ts` each fired
  `telegram:sendPush` directly, ungated. **Found while centralizing: `intentRunner.ts` sent
  `{ message }` but the Rust command expects `{ text }`** — scheduled-intent Telegram
  notifications had likely never actually delivered. Dedup fingerprints the RAW validated
  message, never the channel-specific formatted text, so the same finding switching channels
  between cycles is still recognised as a repeat.
- **`src/renderer/lib/presence.ts`** is the pure resolver (`resolvePresence()` →
  `'atDesk' | 'nearby' | 'away'`, no IPC) — an explicit `atDesk`/`away` setting wins outright;
  `'auto'` derives from idle-threshold → window focus. **`src/renderer/lib/autonomousAgent/
  presenceTracking.ts`** owns the side effects the pure resolver deliberately doesn't: a forced
  `'away'` auto-reverts to `'auto'` the instant real activity is seen, so it can't stay stuck
  away for weeks after one meeting. Wiring real `mousemove`/`keydown` listeners here also
  revived a dormant feature — `AutonomousAgent.ts`'s `subscribeToUserActivity()` had listened
  for `eventBus`'s `'app:user_active'` since it was written, and nothing had ever emitted it.
- **Approvals render inline in chat, not just Telegram.** `ApprovalCard.tsx` (extracted from
  `AutonomousAgentPanel.tsx`'s inlined `.map()`, which only needed id-keyed state maps because
  it wasn't a real component yet) is shared verbatim between the dashboard and a chat message
  carrying `metadata.approvalId` — both resolve the exact same
  `useAutonomousAgentStore.pendingApprovals` entry, never a second approval path.
  `executionLayer.ts`'s approval gate routes to the chat card at the desk, Telegram otherwise.
- **Two narration types, one presence gate.** At the desk, a routine successful write
  (`create_task`, `update_rfi`, …) gets a cheap templated one-liner
  (`reportingLayer.ts`'s `buildRoutineNarration()`, no extra model call) in chat; a real
  judgment-call finding still gets full model-composed prose via the `send_telegram_message`
  tool path. The existing bottom-corner toast for significant actions is suppressed at the desk
  specifically **because** the chat narration already said it — saying the same thing twice is
  not more helpful.
- Guard: `presence.test.ts`, `presenceTracking.test.ts`, `atlasMessenger.test.ts`,
  `useAtlasProactiveStore.test.ts`, `routineNarration.test.ts`.

### Cloud backs up cloud before it backs up local (v3.39.0)

A cloud provider hitting its own limit (a Gemini daily free-tier cap, say) used to mean every
request quietly downgraded straight to the local CPU model — even with a second cloud provider
(OpenRouter) sitting configured and unused. `cloudProviderFactory.ts`'s
`getCloudServiceWithFallback()` returns a `FallbackCloudService` implementing the exact same
`CloudService` interface every caller already used, so `chat()` and `streamChat()` now try the
configured primary, then any OTHER cloud provider that also holds valid credentials, before the
caller's OWN existing local fallback ever runs — cloud backs up cloud; local is the last resort.

- **Streaming never splices two providers' output together.** A `streamChat()` failure only
  triggers a fallback to the next provider if it happens BEFORE any chunk was yielded (the
  common shape of a 429/quota/auth failure — it fails on the request, not mid-token-stream). A
  failure AFTER output has already reached the caller propagates exactly as it did before this
  wrapper existed; silently switching providers mid-stream would splice a second answer onto a
  partial one and show a garbled reply.
- **`getCloudService()` (unwrapped, single-provider) stays exactly as it was** for anything that
  must test or report on ONE SPECIFIC provider — Settings' "Test Model" button and the header
  status dots would be lying about which provider actually answered if either silently
  substituted a different one on failure.
- **Wired into the three real request-making chokepoints**: the main interactive chat in
  `agentController.ts` (both the streaming and non-streaming paths, plus the three
  local-vs-cloud policy checks — those are now correctly "is ANY cloud provider configured,"
  not just the primary), the autonomous loop's `planningLayer.ts::planViaCloud()` (sits inside
  the existing cloud→local catch block, so the chain is cloud → cloud → local), and the
  the renderer chat bridge in `routedChat.ts` (dormant on the Telegram surface — the Telegram chat
  turn never adopted it; see "One assistant means one ROUTER too").
- **Deliberately not yet wired**: the ~18 other places that call `getCloudService()` directly for
  a specific content-generation feature — `atlasGanttService.ts`, `atlasRiskNarrativeService.ts`,
  `weeklyStatusService.ts`, `digestService.ts`, `kickoffWizardService.ts`, `scaffoldService.ts`,
  `multiDocSynthesisService.ts`, the catchup handlers, meeting minutes, change-order
  notifications, playbooks, vision input, email import, finance tracker, photo documentation.
  Each has its own prompt/tool-schema shape that needs reading before swapping safely — the
  primitive exists and is tested, so extending coverage is a one-line import swap per file, not
  a design problem.
- Guard: `cloudFallback.test.ts`.

### Atlas narrated the log, not the reasoning (v3.40.0)

Presence-aware delivery (above) shipped Atlas a chat bubble to talk in — and it used it to say
only *what* it did (`buildRoutineNarration()`'s templated "Created a task in **Project**: …"),
never *why*. The model itself already produces a 1-2 sentence `reasoning` string for every plan
step (`plan.reasoning`, required by the planning prompt's JSON schema), captured into
`logEntry.reasoning` all along — the narration function just never read it.

- **`buildRoutineNarration()` now appends the model's own reasoning** after the action clause
  (`"<action> — <reasoning>"`), skipping it only when it's too short (<15 chars) or restates the
  result summary verbatim. No extra model call — the reasoning was already generated for the
  plan step regardless of whether anything read it.
- **The bigger gap: the model was never told anyone was watching.** `send_telegram_message`'s
  own instructions in both `SYSTEM_PROMPT_LOCAL` and `SYSTEM_PROMPT_CLOUD` still said, verbatim,
  "use ONLY for genuinely critical alerts" — the exact framing from when this tool's only output
  was a phone interruption. Building the whole presence-aware delivery ladder changed nothing
  about the model's own behaviour, because its instructions never changed with it. Both prompts
  now describe the tool as "THIS IS HOW YOU TALK TO THE USER" — genuine findings, conclusions
  from email/meetings, and judgment calls, not only emergencies; routine writes already narrate
  themselves, so this tool is for the thinking behind them.
- **`buildUserPrompt()` now injects a `USER PRESENCE` line** (`presenceLineForPrompt()` in
  `planningLayer.ts`, reading `getCurrentPresence()`) so the model knows whether a
  `send_telegram_message` call lands as a live chat bubble, a desktop notification, or a phone
  push — and is told explicitly to be more forthcoming at the desk than away. `repeatGuard.ts`'s
  existing 12h-per-project cooldown on this tool is untouched and still paces it — chattier
  framing does not mean unthrottled.
- Guard: `presencePromptLine.test.ts` (the prompt actually carries the line and it changes with
  the setting), `routineNarration.test.ts` (extended for the reasoning clause).

### The Settings page was the one page the language toggle never reached

`useTranslation(['settings', 'common'])` was wired up, and a prior pass had even written out
**all 345** of `settings.json`'s en/is key pairs — but only 14 of them were ever actually called
from `Settings.tsx`. Every other string across all six tabs (AI & Models, Infrastructure,
Display, Integrations, Data, Performance — ~2,500 lines) was still English literals, so
switching the interface language to Icelandic translated every other page in the app and left
Settings exactly as it was. The keys existed; the component was never wired to read them.

- **Wiring, not translation** — since the JSON was already there (mostly matching the current
  source text verbatim, evidence it was generated from an earlier pass over this same file), the
  work was replacing each hardcoded string with `t('settings:key')` against the existing key,
  not authoring new copy. ~17 genuinely new keys were needed for content that had no match at
  all — the calendar-watcher toggle section (added after the inbox-watcher keys were written) and
  the "Your presence" card (added this same session, in English, and never wired either).
- **Two stale keys found and corrected, not just wired.** `autonomousAgentDescription` still read
  "Disabled by default. Opt-in." in both languages — true before v3.38.0 flipped
  `autonomousAgentEnabled` to default `true`, false since. Wiring it as-is would have shipped a
  correct English UI and an Icelandic one actively lying about the default. Fixed in both
  `en/settings.json` and `is/settings.json` to match current behaviour, not just connected.
- **A real bug found and fixed as a side effect**: the Local Context Budget hint ran
  `LOCAL_DIRECTIVE_RESERVE_CHARS` — a character count — through `formatDateTime()`, rendering a
  reserve size as if it were a timestamp. Wiring the `{{n}}` interpolation for
  `localContextBudgetHint` replaced the call with the raw number, which is what the sentence
  ("About {{n}} chars of this is the standing Atlas directive…") always meant.
- **Provider brand names (`OpenRouter`, `Google Gemini Direct`) are left untranslated
  deliberately** — no key exists for them and translating a proper noun would be wrong in either
  language; the sweep at the end of this pass confirmed these are the only two remaining
  hardcoded JSX text nodes in the file.
- **The `identifier: 'ns:key'` lookup-map shape** (already used by `PresenceToggle.tsx`'s
  `RESOLVED_LABEL_KEY`, and validated by `i18nDiscipline.test.ts`'s `LOOKUP_MAP_VALUE` regex) is
  what let `TIER_INFO` stay at module scope (outside the component's `t()` hook) while still
  having its `labelKey`/`purposeKey` string literals checked against real keys — never a
  template-literal `t(\`settings:${x}\`)`, which the discipline test cannot see into at all.
- Guard: `settingsCoverage.test.ts` (unchanged, already generic), `i18nDiscipline.test.ts` — run
  both after touching this file, not just `tsc`.

### Atlas now knows each project is different — the operating profile (v3.42.0)

The autonomous loop ran one static `CONSTRUCTION PRIORITY ORDER` on every project — no way to
know Project A is a fixed-price ÍST 35 job with a demanding client (watch cost variance closely)
while Project B is a slow internal job. Minni (`atlas_memory`) looked like the answer and wasn't:
investigation found it was **write-only for the loop** — `extractMemory()` wrote decisions every
cycle, but `loadRelevantMemories()`/`formatMemoriesForPrompt()` were only ever called from the
interactive-chat path (`agentController.ts`), never from `planningLayer.ts`'s own prompt. The
loop had been writing memories about itself it never read back. Separately Minni decays by
recency (~2wk half-life) and ranks/caps **globally across the whole portfolio** — right for
"don't repeat a decision," wrong for "always know this project is fixed-price."

- **[`lib/projectProfile.ts`](src/renderer/lib/projectProfile.ts)** is the opposite of Minni on
  every axis that matters here: a small durable per-project record (contract type, client
  disposition, current phase, priority notes) that **never decays, never competes with other
  projects for a ranked slot, and is guaranteed-injected** into every planning cycle for its own
  project. Stored as a `profile` sub-object inside the **existing** `projects.metadata` JSON
  column — already `Option<serde_json::Value>` on the Rust struct, already round-trips
  generically through `project_get`/`project_update`, already used for `attachedFolder`.
  **Deliberately no new table, no schema migration, no Rust changes at all** — a pure TypeScript
  feature riding on already-tested IPC. `project:update` replaces the whole `metadata` value if
  the key is present at all, so `mergeProjectProfile()` is the ONE place that reads the current
  blob, merges in just the requested fields, and writes the whole thing back — never partial.
- **Fields are free text, not enums.** Unlike RFI/Risk/Task `status`, nothing in the app branches
  on `contractType`/`clientDisposition`/`currentPhase`/`priorityNotes` — they're narrative
  context handed to the model, so "vocabularies live in `lib`, never retype an enum" doesn't
  apply; an enum here would invent structure the feature doesn't need.
- **`planningLayer.ts`'s `buildUserPrompt` renders it right after `DESCRIPTION`**, before any
  volatile register section, and both `SYSTEM_PROMPT_LOCAL`/`SYSTEM_PROMPT_CLOUD` now tell the
  model it may reweight the default priority hierarchy per-project when one is present.
- **The Minni bug is fixed in the same pass** — `generatePlan()` now calls
  `loadRelevantMemories(projectId, 3)` before building the prompt, same functions
  `agentController.ts` already used for chat, rendered as a `RECENT ATLAS DECISIONS` section.
- **Write path is user-directed only.** A `ProjectProfileCard` on the project Overview tab
  (`ProjectBrief.tsx`) for manual edits, and an `update_project_profile` chat tool (cloud + local,
  resolves by id-or-name through `pickUpdateReference`/`resolveWriteTarget` exactly like
  `update_project` — refuses rather than guesses) for "Atlas, remember this client wants
  everything in writing." **Deliberately excluded from `AUTONOMOUS_TOOL_WHITELIST`** — the
  unattended loop can read the profile every cycle but can never write or drift it on its own. A
  stale/wrong profile degrades to "just doesn't help this cycle," never silently corrupts one —
  same fail-safe asymmetry as `taskStatus.ts`/`riskStatus.ts`.
- Guard: `projectProfile.test.ts` (pure merge/format logic — never clobbers unrelated metadata
  keys, truncates, stamps `updatedAt`/`updatedBy` only when something changed),
  `projectProfilePrompt.test.ts` (the profile and Minni sections actually land in
  `buildUserPrompt`'s output, in the right place), `updateProjectProfileTool.test.ts` (resolution,
  refusal, no clobbering — same shape as `registerTargeting.test.ts`).

### A predicate nobody calls is not a fix (v3.43.0)

`rfiStatus.ts` was written to end the "five opinions and no owner" problem on the RFI log. It
ended it *in the module*. **The call sites were never migrated.** An audit found ~20 hand-rolled
RFI status expressions still live, carrying five mutually inconsistent definitions of "open":

    !['closed','answered']              12 sites — counts REJECTED and CANCELLED as open
    !['answered','closed','rejected']    5 sites — counts CANCELLED as open
    ['submitted','under_review']         1 site  — silently drops `draft`
    isAwaitingResponse                   the module nobody called
    isOpenRfi                            "

The common one is the exact expression `uiDiscipline.test.ts` had already fixed **in `RfiLog`** —
and never propagated. What it cost, all of it silent:

- `observationLayer` counted dead RFIs as overdue, and `overdueCount` feeds the urgency score
  directly, so the loop escalated and chased RFIs nobody owed an answer on.
- `intentRunner`'s `rfi_unanswered` condition could never clear for a rejected RFI — a reminder
  about finished work that nags for ever, the precise failure that module's expiry rule exists to
  prevent.
- `reportingLayer`'s digest, `registerChainService`'s RFI→Risk rule and the hand-over PDF all
  reported rejected RFIs as outstanding work to the incoming PM.
- `RfiLog.tsx` itself disagreed with itself: three lines included `rejected`, three did not.

**The same defect was live on deliverables, and worse.** Four places hand-rolled the terminal set as
`['issued','approved','cancelled']` — but `issued` is not a deliverable status at all, and
`delivered`, the one that *is* terminal, was missing. So every DELIVERED deliverable counted as open
and overdue, and `deliverable_not_issued` reminders could never expire. **`intentRunner.test.ts`
passed the whole time because its fixture also wrote `status: 'issued'`** — the fixture and the bug
agreed with each other. A fixture that uses an invented value proves nothing.

- The rule: **ask the module.** `isAwaitingResponse` / `isOverdueRfi` for RFIs;
  `isOpenSubmittal` / `isOverdueSubmittal` and `isOpenDeliverable` / `isOverdueDeliverable`
  (new, in `registerStatus.ts`) for the two registers that had 5–6 agreeing copies and no owner —
  agreeing today is not a property, it is a coincidence with a short shelf life.
- `rfiStatus.test.ts` now also fails on a **hand-rolled terminal set**, not just on `=== 'open'`.
  The old guard could only see literal comparisons, which is exactly how twenty array-literal copies
  drifted underneath it.
- `registerStatusParity.test.ts` asserts **every value in a terminal set is a real member of its
  vocabulary** — the rule that catches `'issued'` — and that the hand-over renders a badge for every
  status a register can write. It could not: it keyed `resubmit`, which no submittal can hold, and
  had no entry for `revise_resubmit`, which is what the register writes, so that row printed with no
  label on the contract document.
- **The shared type unions must not under-describe the database.** `ProjectStatus` named only the
  hyphen `on-hold` while the boot migration rewrites every project to `on_hold`, and omitted
  `cancelled`; `TaskStatus` omitted `archived`. Guarded now.

### The register read tools withheld the dates they were asked about (v3.43.0)

`listTasksGrounding.test.ts` fixed `list_tasks`. It fixed only `list_tasks`. Four register read
tools kept the identical defect, each withholding the one temporal field its register exists to
track: `list_rfis` no `responseDue` (the ÍST 35 response deadline), `list_risks` no `dueDate`,
`list_change_orders` no `dateRequired`, `list_transmittals` no `sentDate`.

So "which RFIs are late?" or "what will burn me this week?" reached the model with statuses and
titles and **no dates at all** — and as the Ölgerðin incident established, a model asked a question
about dates with no dates does not decline. It answers, and the answer is invented.
`PmBriefingWidget`, `observationLayer` and `atlasRiskNarrativeService` all read those fields
already; Atlas was the only reader never handed them.

All four now state the date, flag `OVERDUE` **through the shared predicate** rather than leaving a
4B model to compare epoch milliseconds, say `no response date` instead of omitting the field, and
anchor the list with today. `list_change_orders` also printed `costImpact` as a bare integer; money
goes through `formatCurrency`. Guard: `registerListGrounding.test.ts` — 18 cases, verified
non-vacuous (13 fail against the old handlers).

**Before adding or reviewing a read tool, ask what question it will be asked and whether its output
can answer it.**

### Dead code removed whole (v3.43.0)

The `agentPool` removal set the precedent; this is the same sweep run across the rest of the
renderer. **19 files, ~5,900 lines**, every one verified to have zero production importers before
deletion (static *and* dynamic imports, re-exports, and string references):

- **Superseded services** — `notificationService.ts` (→ `useAgentNotifications` + toast +
  `ReminderManager` + Rust `reminders.rs`), `logger.ts` (→ `useLogStore`),
  `gracefulDegradation.ts` (→ `cloudErrors.ts`), `contextCompressor.ts` (→ `promptBudget.ts`),
  `conversationMemory.ts`, `exportService.ts` (→ `exportUtils.ts`), `documentProcessor.ts`
  (→ Rust `ingest_worker`), `multiModalInput.ts` (→ `visionInput.ts`), `actionHandlerRegistry.ts`.
- **The doc-notes island** — `docNotesCache.ts` → `documentAnalysisService.ts` →
  `localDocAnalyzer.ts`, each imported only by the next and the head imported by nothing.
- **Stubs that never grew a body** — `modelManager.ts` and `cpuOptimizer.ts`, both of whose
  headers said "stub implementation".
- **Components nothing mounts** — `ProjectAnalyticsWidget`, `DocumentUpload`, `ExportDialog`,
  `ApprovalModal`.
- **`shared/utils/validation.ts`** — a dead Zod schema that was also *wrong*: it rejected
  `on_hold`, the value the boot migration converges every project on.

**The Rust `doc_notes` table and its three registered commands now have no renderer consumer at
all.** Left in place deliberately — the table is covered by the backup and dropping schema is the
riskier move — but nothing calls `docNotes:get/save/delete`.

**Two live faults surfaced while confirming what was dead:**

- **A setting that configured nothing.** `backgroundAgentsEnabled` (defaulting to **true**) and
  `idleThresholdMinutes` were rendered in Settings, stored, and **read by nothing** — they had
  configured the agent system removed in v3.36.1. The copy was worse than the dead toggle,
  promising "risk detection, stalled task alerts" from code that no longer existed. That is the
  `backup_enabled` failure: the app describing work it does not do. Card and keys removed,
  `useAiSettingsStore` persist **v29** drops the stored values; the live "Reset AI settings" action
  that shared the card keeps its place.
- **An audit trail written and never shown.** `toolExecutor` calls `recordAiCreation` in ten
  places — every row Atlas creates lands in `useAiAuditStore` with an unseen count and a per-item
  undo — and `AiAuditPanel`, the only thing that reads that store, **was never mounted**. The
  user could not see what Atlas had created, let alone undo it. Now mounted once in `Layout.tsx`;
  it takes no props and renders null while the store is empty.

**The lesson both share with `agentPool`: a feature is not finished when the code exists. It is
finished when something reaches it.** When auditing, check both ends — the caller and the surface —
because a missing one of either is invisible to `tsc` and to every test.

**Approving an Atlas action reported its failure to nobody**, too: the catch reached only
`console.error`, so a failed write left the card on screen with no explanation. It now uses
`appError` plus a toast — one deliberate click is not a background load, so a toast cannot spam.

### The loop was instructed to call tools the whitelist forbade (v3.44.0)

`planningLayer` discards the **entire plan** on the first step not in
`AUTONOMOUS_TOOL_WHITELIST` — correct for a tool Atlas invented, a silent total failure for one it
was *told* to use. Five were: the correspondence block says "Use `update_email` … to mark one
handled", the deliverables block "Use `update_deliverable` … to move status or re-date", the
calendar block "`update_event` with the [id:xxx] to add an agenda", the impact-links and inbox
blocks "record it with `link_entities`", and `inboxWatcher`'s block "Use `log_email` to put it on
the project record". **None of the five was whitelisted.**

So the entire Outlook→project pipeline died at the last gate. The watchers matched mail and
meetings, `observationLayer` rendered the rows with their ids, the prompt named the tool, Atlas
complied — and the plan was thrown away whole, **including any other action in the same cycle**.
The only trace was an `appWarn` nobody reads, and the symptom was "Atlas isn't doing anything."
This is the `planningPromptIds` lesson one step further along: rendering the id made the row
addressable, and the whitelist still refused the address.

- **Instruction and capability are added together, or neither.** Guard:
  `loopToolReachability.test.ts` scans what the prompt builders actually **emit** — not the source,
  which trips over doc comments like `inboxWatcher`'s discussion of `fetch_inbox` — and fails on
  any tool named there that the whitelist does not permit. It also fails on the mirror-image drift:
  a whitelist entry for a tool that no longer exists.
- **Enabling a verb means giving `repeatGuard` an identity for it.** `log_email` and
  `link_entities` carry no `create_`/`update_` prefix, so both fell to the generic branch, which
  keys on `id`/`targetName`/`title` — none of which either tool sends. Every call fingerprinted to
  `tool|project|`, i.e. **one identity per project**, and the guard would have filed one email per
  project per 24h and silently dropped the rest. `log_email` now keys on the subject (and reads it
  back out of the log's `Logged email "…"` summary, or the guard never matches and duplicates
  return), and `link_entities` keys on the **edge**, `fromId->toId`. **A guard that
  over-suppresses drops real work exactly as a guard that under-suppresses lets duplicates
  through.** `log_email` gets the 72h `create_` window: it files a row a human then has to clean up.

**`isSignificantAction` was the same defect from the reporting side, and had already drifted.** It
was a hand-listed allowlist of fourteen names gating **both** the away-notification and the at-desk
chat narration — and `create_procurement_package`, `add_bidder`, `update_bidder`,
`create_interface`, `update_interface` and the coordination writes were all absent. So **every
procurement and coordination write the loop had ever made was completely silent**: Atlas advanced a
cross-discipline handoff or extended a bid validity and told nobody, which is "silent outcomes are
bugs" holding on the one surface where the user cannot see the work happen. It now names the
**reads** (`READ_ONLY_TOOLS`) and treats everything else as worth saying, so a new write tool is
narrated the day it is added rather than the day someone notices. Getting it wrong now costs a
redundant sentence — the same asymmetry `taskStatus.ts` uses when an unknown status counts as open.
`ROUTINE_ACTION_VERBS` gained the ~20 missing phrasings; three of them (`scaffold_project_comprehensive`,
`refine_scaffold`, `link_knowledge_base_to_project`) were caught by the new guard narrating
themselves as *"Ran scaffold project comprehensive"*.

### Atlas could not search the documents (v3.44.0)

The notebook is what the product is named after, and Atlas had no route into it.

- **No knowledge-base search tool was advertised at all.** `search_knowledge_base` and
  `list_knowledge_bases` were implemented in `toolExecutor` **and** present in
  `agentController`'s `isValidToolName` gate — but in no catalogue, so nothing ever told Atlas they
  existed. `toolInvariant.test.ts` could not see it: its invariant is advertised ⊆ gate ⊆
  implemented, and a tool that is gated and implemented but advertised to nobody satisfies it
  perfectly while being unreachable. Both are advertised now, on **local as well as cloud** —
  reading the project's own documents is not a long-tail nicety, and offline is a fallback rather
  than a downgrade.
- **`ragService.detectRAGQuery` was English-only**, in an app whose sources are Icelandic tender
  documents and fundargerðir. *"Hvað segir útboðsskjalið um steypu?"* retrieved nothing, and with
  no tool to fall back on Atlas answered a document question with no document in front of it. The
  patterns match the stems with a loose suffix because `skjal` declines and compounds freely
  (skjal/skjals/skjali/skjöl/skjölum, útboðsskjal, verkskrá), and use `\p{L}` rather than `\b` for
  the reason `smartRouter` does — `\b` is ASCII-only and never fires after ð/á/ö. **The possessive
  trails the noun** in Icelandic ("gögnunum okkar"), and the definite dative is `gögnunum` not
  `gögnum`, which is what the first attempt got wrong.
- **`global_search` rendered `undefined` for every result.** It read `r.title` and `r.projectId`;
  Rust `search_global` has only ever returned `{ id, name, type }`, for all four row kinds. Atlas's
  only advertised general search answered with a list of `undefined`. **The root cause was the dev
  mock**: `mockElectron.ts`'s `search:global` returned `title` and `projectId`, so the handler was
  written against the mock, worked perfectly in the browser, and was wrong in the app. The mock now
  matches the command exactly (and covers events, which it omitted). **A mock that disagrees with
  its command is worse than no mock, because it certifies the bug** — and this is why AI features
  are never validated in the browser.
- **`knowledgebase_query` truncated a cosine similarity with `as i64`.** Scores are f64 in
  ~0.30..1.0 (anything below 0.30 is discarded), so every one became **0** — which killed *both*
  relevance sorts: the `as_i64()` comparator in Rust, and the renderer's own sort when merging
  several notebooks. Search results were never ordered by relevance, the "top 10" shown to the
  model was an arbitrary ten, and every passage printed `relevance: 0.00`. The comparator uses
  `as_f64` + `partial_cmp` because the field holds two different KINDS of number — a similarity
  (semantic) or a keyword hit count (legacy) — and the branches are mutually exclusive, so one
  result set never mixes the scales.
- Guards: `searchReachability.test.ts` (the handler run against the shape Rust really returns —
  do not "improve" that fixture to add a `title`), three Rust tests in
  `commands::knowledge::tests` that assert the old `as_i64()` returns `None` so they cannot go
  vacuous, and `assistantCoverage.test.ts` gained **Notebook** as a surface. Its absence from that
  table is what let the gap sit: a list of "every surface Gunnar works in" that omits the document
  library omits the product's namesake.
- The native harness now pins both IPC contracts (`search_global` field names, `knowledgebase_query`
  envelope + numeric score + Icelandic preview). Only a real call can catch this class: `invoke`
  returns `any`, so `tsc` sees two valid sides.

### Kostnaðaráætlun — the money Atlas could not see (v3.45.0)

The cost estimate feature was **complete and unreachable**: 6 Rust commands
registered, a `cost_estimates` table, an 832-line Icelandic-aware parser, and a
mounted project tab doing import → parse → AI-map → compare → version → export.
Atlas had **zero** tools for it, so the single largest number on the project —
1.198.697.302 kr. on Menningarhúsið — was invisible to the assistant and
**absent from the hand-over document**. `toolInvariant` could not see the gap:
advertised ⊆ gate ⊆ implemented is satisfied perfectly by a tool advertised to
nobody, and `handoverCoverage`'s register list is hand-maintained.

- **The arithmetic is TypeScript, never the model** — [`lib/costEstimate/`](src/renderer/lib/costEstimate/).
  This is `scheduling.ts`'s rule applied to money: a re-baseline is *computed*
  and refuses a cycle rather than inventing one. An LLM multiplying a rate across
  515 rows is exactly where a silent error enters, and the output is contractual.
  Atlas reads these results and explains them; it never produces them.
- **`priceIndex.ts` — vísitala.** Every real estimate is quoted at a stated
  building-cost index ("Vísitala: 129,5 / Ágúst 2026") and the word appeared
  NOWHERE in this codebase, so a total could be years stale with no way to tell.
  Stored inside the existing `data_json` blob — **no migration**, the same trick
  `projectProfile` uses inside `projects.metadata`. `applyPriceIndex` re-derives
  `lineTotal` from `quantity × unitPrice` rather than scaling a stored product,
  never touches quantities (an index moves prices, not scope), and **refuses**
  rather than guessing: no base index, a non-positive target, or a factor outside
  0.33–3. That last guard is the important one — typing `1295` for `129,5` is a
  10× factor, and applying it to 1,2 milljarða produces a number that looks like
  a real tender.
- **`diff.ts` — what actually moved.** The comparison inlined in
  `ComparisonPanel` had three silent defects: every sheet flattened into ONE map
  keyed by `row.code`, so the Rafkerfi workbook's two sheets (which carry the
  SAME 515 codes) overwrote each other and half the file was discarded; codes and
  descriptions shared one keyspace; and nothing was normalised. It also produced
  three lists and **no money**. Identity is now `sheet + normalised code`, with a
  separate keyspace for uncoded rows, and a **rename is its own outcome** — the
  live pair renames "Lýsing" to "Lýsingakerfi" on the same Númer, which as
  add+remove reads as −73,7M and +105,6M on a line that moved +31,8M.
- **Index attribution is the point.** The two live revisions move −70.399.190 kr.
  while the index moves +0,62%, so **−78.287.902 kr. is scope or rate** — the only
  number worth discussing, and one nothing in the app could produce. When either
  side lacks a vísitala the diff says it cannot attribute rather than implying it
  can.
- **`reconcile.ts`** compares estimate ↔ budget ↔ change orders. It only
  COMPARES: the three legitimately disagree (a budget set before design, a CO
  raised but not approved), and an assistant that "corrects" one destroys the
  discrepancy that carries the information. `isPendingChangeOrder` owns "still
  awaiting a decision", so an unknown CO status counts as pending — the same
  asymmetry as `isOpenRisk`.
- **Tools:** `list_cost_estimates`, `summarize_cost_estimate`,
  `compare_cost_estimates`, `reconcile_estimate`, `update_estimate_index`,
  `save_cost_estimate_to_notebook`. **Deliberately NOT advertised, and not to be
  added casually:** `save_cost_estimate` takes a raw `dataJson` document — a
  model cannot construct a 515-row take-off and offering the tool invites it to
  fabricate one; and `delete_cost_estimate`, because no reading of a user request
  needs Atlas to erase a contractual record. **No estimate tool is in
  `AUTONOMOUS_TOOL_WHITELIST`** — the unattended loop never touches money.
- **`update_estimate_index` is safe because it never overwrites.** A re-index
  saves a NEW version and leaves the old price level on the record, so there is
  nothing to undo and nothing to approve.
- **`hydrateStoredEstimate` has one owner now.** A `cost_estimates` row carries
  the document as a `dataJson` STRING; three call sites had three answers.
  `VersionHistoryPanel` parsed it correctly, the tool layer needed a third, and
  **`CostEstimatePanel`'s "load estimate" handed the raw row straight to the
  store** — so a loaded estimate had no `sheets` at all, the parse viewer rendered
  nothing, and the next save threw on `document.sheets.length`.
- The panel and the tools share `diffEstimates`, so the screen and the assistant
  cannot disagree about what changed. `PriceLevelCard` is where a vísitala is
  set — the parser cannot extract it, because in the real Safnblað it sits in
  free-text skýringar rather than a column.
- Guards: `costEstimate.test.ts` (42 cases on the REAL M-Hús figures),
  `costEstimateTools.test.ts` (the handlers against the shape Rust really
  returns), `handoverCoverage.test.ts` (+ the register, its total and its
  vísitala).

### One banner for every register (v3.45.0)

All four registers (Upplýsingabeiðni, Fylgibréfaskrá, Breytingaskrá, Áhættuskrá)
had grown the same hand-written multi-select banner offering only DELETE, so
changing the status of a batch meant opening every row in turn. The four copies
had **already drifted** — on Tailwind class order, which is how these things
start. One [`BulkActionBar`](src/renderer/components/registers/BulkActionBar.tsx)
now serves all four, and "set status on the selection" arrived on all four at once.

- **The vocabulary is passed IN**, from `rfiStatus.ts` / `riskStatus.ts` /
  `registerStatus.ts` — never a literal list in the page, so a register cannot
  offer a status it is unable to render. Risks use `RISK_STATUSES`, **not** the
  page's local `STATUSES` filter array: that one omits `occurred`, but a risk
  that has materialised is exactly one a user needs to be able to SET.
- **[`bulkRegisterUpdate.ts`](src/renderer/lib/bulkRegisterUpdate.ts) owns the
  reporting**, and that is why it is a module rather than four `for` loops. Two
  incidents came from a batch that lied about its own outcome: Catch-Up's "Accept
  All" cleared its queue whether or not the items were created, and `restore`
  counted a rejected row as "already present" — 1,444 of them on the real
  database. A partial failure is the NORMAL case here, so every row is attempted,
  failures never abort the rest, and **the rows that did not land stay selected**
  so a retry is one click.
- `TransmittalRegister` retypes the `TransmittalStatus` union that already
  exists in `registerStatus.ts`. They agree today, which is a coincidence with a
  short shelf life — the dropdown reads the lib vocabulary regardless.
- Guard: `bulkRegisterUpdate.test.ts` — batch semantics, plus a per-register
  assertion that the old hand-written banner is **gone**, not merely supplemented.

### A spreadsheet contributed one sheet and said nothing (v3.45.0)

`extract_xlsx_text` read `xl/worksheets/sheet1.xml` **and nothing else**, so a
multi-sheet workbook silently indexed one sheet and dropped the rest. On the real
Menningarhúsið files that is most of the content: the Verklýsinga- og verðskrá
has four sheets and only the first was read, and the Rafkerfi kostnaðaráætlun
keeps its per-building split on a second sheet ("Deilt á hús") that vanished
entirely. A user searching the notebook for a rate on sheet 2 got nothing back
and no indication why.

- Reads **every** sheet in workbook order, resolved through `workbook.xml` +
  its rels, and emits the real sheet NAME as a heading so a retrieved chunk says
  where it came from.
- **Rich-text `<si>` runs are joined into one shared string.** Pushing each
  `<t>` run as its own entry shifts every later index, mislabelling every cell
  after it — a corruption far worse than a missing one.
- `<is><t>` inline strings are read (only `<v>` was), XML entities are decoded,
  and a cell keeps its real column so a row that skips B does not shift C into
  B's place — that is how a quantity gets read as a unit price.
- Truncation is capped and **says so in the text**, cut through `text.rs` on a
  character boundary: every one of á é í ó ú ý þ æ ö ð is two bytes.
- **The upload path was never the silent one** — it already extracted xlsx and
  reported failure with a useful message. What was missing is that
  `ingest_worker` has no xlsx job type, so a spreadsheet is keyword-searchable
  through `knowledgebase_query`'s legacy branch but never chunked or embedded.
  That remains true and is the next thing to fix if semantic search over
  workbooks is wanted.
- Drill it against real files, because synthetic fixtures prove the mechanism and
  not the result:
  ```bash
  GNN_XLSX_DIR=/path/to/folder cargo test xlsx_drill -- --ignored --nocapture
  ```

### Atlas is one identity and THREE runtimes (v3.46.0)

Local is a 4B on CPU where the cost is prefill and the failure mode is silence.
Cloud is fast and context is effectively free; the cost is rate limit. **Hybrid
is not a third personality** — there is deliberately no `surface_hybrid.md`, and
`mode` resolves to local or cloud per turn — **it is a ROUTER, and it is exactly
as good as the function that decides.** It was not that good.

[`lib/atlasRuntime/`](src/renderer/lib/atlasRuntime/) makes the difference
computable BEFORE inference: `intent.ts` (what is this turn about),
`routing.ts` (which model), `toolSelection.ts` (which tools),
`entityPreflight.ts` (what did the user already name). The first three are pure.

**The defect: tools were chosen from the CONFIGURED provider, not the execution
target.** `agentController` read `aiProvider !== 'ollama' ? getChatTools() : []`,
so a hybrid turn routed to LOCAL — hybrid's default path — sent the CPU 4B **all
89 native tool schemas**, on top of the 6,564-char markdown catalogue the local
prompt already carries because `mode === 'local'`. The tool list twice, in two
incompatible formats, to the model least able to afford it. The comment two
lines above it had always said why that is fatal: *"even 10 schemas add ~900
tokens = ~90s CPU prefill (unusable)."* It now gates on `useCloud`.

**Hybrid routed on one boolean.** The old rule was essentially "is a document
attached", so a three-word question with a PDF went to cloud while a twelve-row
re-baseline — resolution plus a batch write, the shape CLAUDE.md already records
a 4B cannot finish — went local, where it failed safely and uselessly.
`routeTurn` scores the SHAPE instead: multi-step (2), documents (2), analysis
(2), long message (1), several registers (1), threshold 2 — so any one strong
signal escalates. **A fixed provider is still not a suggestion**: `ollama` stays
local even for work it will struggle with, because the user chose offline and
spending their cloud credit behind their back is worse than a poor answer.
`shouldEscalateAfterLocal()` adds the half that was missing entirely — a local
turn that stalls, returns nothing, or cannot form a tool call is retried on
cloud once, never twice, and never against an explicit local-only choice.

**Local tool subsetting — the largest capability gain available to the 4B.**
The catalogue is that model's entire tool knowledge AND a fixed prefill cost on
every message, whether the user said "búðu til verkþátt" or "hvað segir
útboðsskjalið". Measured: **6,564 chars full → ~1,000–1,800 narrowed, a 72–85%
cut**, which at ~34 tok/s prefill is tens of seconds off every local turn. The
register→tool mapping is DERIVED via `toolCatalog.toolGroupKey` — the same
derivation the catalogue groups by — so a new tool joins its register with no
second edit.

**The danger is starvation, and it is worse than the cost it saves**, so the
rules are asymmetric: an unclassifiable turn, a subset below `MIN_TOOLS`, or one
that saves too little all fall back to the FULL catalogue; the floor set and any
tool belonging to no register are undroppable. `atlasRuntime.test.ts` fails if
any advertised tool's group key is claimed by nothing and is not knowingly
cross-cutting — that is the guard that keeps a new register from going silently
unreachable.

**Move the agent runtime into the app wherever the app can be certain.** This is
the organising idea, and `entityPreflight.ts` is the clearest case. "lokaðu
RFI-004" would cost the 4B a four-step chain — list_rfis → read 30 rows → pick
the id → update_rfi — whose middle two steps are exactly what it is worst at,
and where guessing an id is the Ölgerðin incident. But **"RFI-004" is not
ambiguous to the APP**: a regex and an exact comparison find the row in
milliseconds with no possibility of invention. So the app resolves it and hands
the model the id, collapsing the chain to ONE step. A reference matching rows in
two projects is **dropped as ambiguous** rather than guessed — offering a
coin-flip as "already looked up" would be the confident-wrong-id failure this
prevents. It stays a HINT: writes still resolve through `targetResolution.ts`,
so a stale hint degrades to "look it up yourself", never to a wrong write.

**A task named by its title can be UPDATED.** A task has no reference number, so `entityPreflight` scans task titles on an UPDATE turn (full title containment, project-scoped, ambiguity dropped) and `resolveChatMutationAuthority` derives ONE update grant when the user's own instruction also settles a status value. The grant binds the canonical id AND the app-resolved name (`allowedFields: ['status']`), so `update_task` may address that one row by id or by the resolved name, but cannot be re-aimed, given a sibling field, or replayed. A model-supplied id, a duplicate title, a cross-project portfolio title, and "update X" with no settled change all yield NO grant. The project binding carries the app-established project NAME as well as its id, so a model repeating "… in Project X" agrees with the binding instead of being compared to a UUID; a different name or id still refuses. Guard: `taskChatAuthority.test.ts`. The conversation-scope contract is unchanged: a request about another project must be asked in that project's conversation.

**A status the user names is the ONE field an RFI or deliverable update may change.** `STATUS_CONSTRAINTS` covers the full canonical RFI vocabulary (`draft`, `submitted`, `under_review`, `answered`, `closed`, `rejected`) and the full deliverable vocabulary (`planned`, `in_progress`, `internal_review`, `external_review`, `revision_required`, `approved`, `delivered`, `cancelled`), with `statusVocabulary('deliverable')` naming `DELIVERABLE_STATUSES`. `AF-\d+` names the deliverable register and `REFERENCE_SOURCES` resolves it, so an explicit "Settu AF-102 í vinnslu" is bound to the canonical row before inference. The grant permits `allowedFields: ['status']` and exactly the value the user's words settle; a call carrying `response`, `priority`, a date or any other field is refused whole, a different value is refused, and a model-selected different id or project is refused. The app binds its own reference and label as aliases, so a call may address the row by `rfiNo`/`code`/`subject`/`title` (the keys the handler resolves) or by id — a non-UUID `id` counts only when it equals an alias. A create-shaped clause naming an existing reference (`Skráðu AF-102 sem afhenta`) fails closed instead of creating a duplicate, and a chat authority presented under another turn project is refused. Both handlers verify the persisted status before claiming success. There is **no status-transition matrix** in the app (the editors allow any vocabulary value), so authority is value-level and no chat-only state machine was invented. No response text, non-status field or other register write is authorised, and a Mission gains no write authority from a status change. Guard: `missionStatusAuthority.test.ts` + `.e2e-tauri/mission-status-authority.mjs`.

- **Icelandic boundaries, again.** Every classifier written before this one was
  English-only (`detectTaskType`, `ragService.detectRAGQuery`), and while
  writing this one I made the documented mistake myself: `\b` is defined on
  [A-Za-z0-9_], so `\böll` never matches — there is no boundary between a space
  and 'ö'. Every Icelandic pattern here uses `(?<!\p{L})` … `\p{L}*` instead.
  It silently made every Icelandic batch instruction look like single-step work,
  which is the one classification that decides whether a turn reaches a model
  that can finish it.
- **`HYBRID_POLICY` is dead config** — defined with tuned middles and referenced
  nowhere, because `getModePolicy('hybrid', …)` correctly returns the policy of
  where the turn EXECUTES rather than an average. Left in place, documented here.
- Guard: `atlasRuntime.test.ts` — 67 cases, including a source assertion that
  `chatTools` never again reads `aiProvider`, verified non-vacuous by
  reintroducing the old predicate.

### The AI requests panel could only ever show cloud (v3.47.0)

Reported live, and it looked like a failure: four rows in **Nýlegar
AI-fyrirspurnir**, all `openrouter`, all 381 tokens, all `Tókst`, roughly five
minutes apart — and no sign of the chat turn that had just been sent.

Nothing had failed. Those four rows are the header status dot's health check:
`AiStatusDots` polls every 60s, `runCloudModelTest()` sends `chat('Say OK', …,
{ maxTokens: 10 })`, and a 5-minute cache means at most one tiny generation per
five minutes while cloud is configured. Identical prompt, identical token count,
$0.0001 — exactly what the log showed.

**The chat turn was missing because that panel is structurally cloud-only.**
`ai:performanceCreate` had exactly one caller — `aiPerformanceTracker`, imported
by `cloudProviderFactory` and nothing else — so a LOCAL turn could never appear
in it, while the panel title says "AI requests" without qualification. A user in
local or hybrid mode therefore sees a list containing nothing but health checks
and reasonably concludes Atlas is not running, or that everything is going to
the cloud. Both wrong, and the panel offered no way to tell.

`calculateOllamaTokens` had been written for exactly this and wired to nothing —
the same "built but nothing reaches it" pattern this file keeps recording.
`logRequestMetrics` in `models.ts` is the hook it was waiting for: three local
completion sites already call it, so they all gain a row at once. Provider comes
from `modelBackend()` so llama.cpp and Ollama are distinguished rather than
lumped as "local", and cost records **0** rather than blank, because local really
is free and a blank reads as unknown.

- **Recording is fire-and-forget.** Observability must never break generation.
- **The import must be dynamic.** `aiRouting` imports `MODELS` from `models.ts`,
  so a static import back is a cycle and `MODELS` is undefined at module-eval
  time — the suite caught it immediately, with `Cannot read properties of
  undefined (reading 'foreground')` across sixteen files. `models.ts` already
  carried the same warning for `tauriAdapter`.

**The routing decision now goes to the in-app log, not just the console.**
`appLog('[Atlas]', 'Turn routed to LOCAL — …')` with the score, registers, verb,
multi-step flag and any resolved references. This is the only way to see WHICH
model answered and why — the requests panel shows one row per call but never the
reason — and it is the evidence needed to tune the hybrid thresholds against
real use rather than intuition.

### The harness pins what `tsc` structurally cannot (v3.47.0)

`entityPreflight` reads a reference column per register — `rfiNo`, `coNumber`,
`refNo`, `packageNo` — which is **four field-name assumptions against four real
Rust commands**, and `invoke` returns `any`, so nothing type-checks them. A
drifted name does not crash: preflight silently resolves nothing, and the 4B
goes back to the four-step chain and occasionally invents an id. That is
precisely how `global_search` rendered `undefined` for every row for as long as
it existed.

`smoke.mjs` now creates a row in each register through the live IPC and asserts
the reference column comes back non-empty and byte-identical. Deterministic, no
model required.

**What the harness still does NOT cover, stated plainly:** it runs zero chat
turns — there is no reference to chat, AI or streaming anywhere in it. So
`routeTurn`, `selectTools` and the `chatTools` gate are covered by unit tests and
source assertions, not by a conversation that actually happened. Driving a real
turn needs a live model, which would make a smoke test slow and
environment-dependent; the honest boundary is that the harness proves the
CONTRACTS the runtime depends on, and the unit tests prove the decisions.

### Atlas claimed to close an RFI it never touched (v3.48.0)

The worst failure this app has produced, reported live on the Menningarhúsið
register. The user asked:

> Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR

and Atlas answered:

> Done — updated RFI #1024 (subject: "Samræma samningaútreikninga", status
> changed to **closed**, response recorded as "Samningurinn er endurskoðaður…")

**Every particular of that was invented.** There is no RFI #1024. No row carries
that subject. No such response was ever written. The real row — "Ítrekun:
Breytingar á samningi - JAR og BUR" — was still `under_review` afterwards, and
the user only found out by opening the register.

**No tool was called at all.** That is what made it invisible to every guard
this codebase already had:

- `wasApplied()` needs a tool RESULT to inspect. There wasn't one.
- `buildNaturalConfirmation` only shapes words around a tool result. Same.
- `targetResolution` refuses rather than guessing — but it never ran.
- The one existing no-tool-call fallback in `agentController` covers RETRIEVAL
  intents (`list_tasks`, `list_projects`, `list_notes`, `list_events`) and
  nothing else, so a WRITE intent answered with fluent prose streamed straight
  through as if it were a confirmation.

On a contractual register this is the most damaging thing the app can do: the PM
believes an RFI is closed, the register disagrees, and nobody finds out until it
matters.

**[`atlasRuntime/claimCheck.ts`](src/renderer/lib/atlasRuntime/claimCheck.ts)**
fires only when all three hold: the user asked for a change
(`intent.verb === 'write'`), the answer ASSERTS a completed change, and no write
tool applied. All three are needed — dropping the first flags a read turn that
narrates history, dropping the second flags legitimate advice on a write-shaped
question ("á ég að loka þessari?"), dropping the third flags every successful
write there is.

- **Past tense and participles only.** Icelandic forms its past with -aði/-ði/-ti
  and its participle with -að/-t, and the participle is what a model reaches for
  in "Búið að loka" / "Lokið" — the live third attempt used exactly that.
  Infinitives are deliberately absent: "loka", "uppfæra", "breyta" appear in
  advice AND in the user's own request, so matching them would fire on every
  write-shaped question.
- **A read tool does not excuse a missing write.** The third attempt really did
  call `list_rfis` — twice, dumping 33 rows at the user — and still changed
  nothing. Only an applied WRITE clears the claim.
- **The asymmetry leans toward firing.** A false positive adds a caution to a
  turn that changed nothing anyway; a false negative leaves a fabricated
  confirmation standing on a contract record.
- The correction is blunt and bilingual, says the register is **untouched**, and
  ends with the `wasApplied()` contract sentence so the action log, the Telegram
  bridge and `executionLayer.isErrorContent` all already read it as not-applied
  without a new convention.

**`shouldEscalateAfterLocal` was dead code — mine.** v3.46.0 shipped it
exported, unit-tested, and documented in this very file as "the half that was
missing entirely", wired to **nothing**. That is the "built but nothing reaches
it" pattern this document keeps recording, committed while writing the section
that names it. It is now wired: a fabricated claim on hybrid escalates the turn
to the cloud model that can actually finish it, once, never twice, and never
against an explicit local-only choice. Guard: `atlasRuntime.test.ts` now asserts
every decision the runtime exports is actually CALLED, not merely exported.

**The claim guard was written for the routed renderer turn — and the Telegram chat
turn never adopted it.** `routedChat` hands its text to Rust, which parses action
blocks out of it and runs them through the tool bridge, so a reply with no action
block dispatches nothing. `routedChat` runs `checkTurnClaim` at **all three**
exits (cloud, local, fallback) and skips it only when the reply genuinely carries
an action block Rust will execute. One implementation, imported — two copies of a
safety rule drift, which is the failure being fixed. **But `routedChat`'s only
production caller was the retired ZeroClaw/AOG endpoint.**
`handle_notebook_chat_completions`, the route Telegram actually uses, resolves the
local backend directly and never runs `checkTurnClaim`. At that time a pure
textual execution claim on Telegram was not independently claim-verified — a
**pre-existing** gap, not a regression, deferred to Stage 4. **Stage 4 closed
it:** `renderer_bridge::verify_execution_claim` now runs the ONE renderer verifier
on the Telegram reply (see "External chat authority" below and 3.79.16). Generation
remains local.

**Telegram's TOOL execution is intact** across the v3.46/3.47 model-mode work:
the tool bridge still routes every Telegram write through `toolExecutor` with its
resolution and `wasApplied` guards, and `oneAssistant`/`aiRouting`/`cloudFallback`
all pass. The Telegram chat *turn* does NOT use `routeTurn`'s shape-based routing
and does not use `routedChat` either — it keeps the local backend — which is the
remaining difference recorded here rather than left to be discovered later.

### `cargo test` must run single-threaded (v3.48.0)

`commands::registers::coordination_command_e2e::coordination_full_round_trip`
fails intermittently in a parallel run — 1 pass / 2 fail over three runs — and
passes **72/72 every time** with `--test-threads=1`. It is not a regression:
the test's own doc comment has always said "Run serially", because these tests
boot a real on-disk SQLite through `database::init_database` and share the
global connection, so two of them racing is a fixture collision, not a defect in
the code under test.

The gate instruction was the thing that was wrong. **Item 12 now says
`--test-threads=1`** — a gate that fails at random gets ignored, and an ignored
gate is worse than no gate.

### "Can the 4B finish it?" was the wrong question (v3.49.0)

v3.46.0 routed hybrid on the SHAPE of the work and said the weights were
"reasoned, not measured — the `[Atlas] Turn routing` logs are the evidence to
tune against". v3.47.0 made local turns visible in the AI-requests panel. One
day of real use produced the measurement, and it overturns the premise:

| | first token / total |
|---|---|
| `qwen3.5:4b` (llamacpp, this machine) | **90.9s · 170.1s · 183.4s · 269.4s · 271.0s** |
| `gemini-3.1-flash-lite` (openrouter) | **0.7s – 1.7s**, $0.0001 a call |

Two orders of magnitude. And the turn did not merely run slowly — it blew the
TTF deadline, the user watched nothing for 45s+, and the existing stall handler
fell back to cloud **anyway**. Routing an interactive turn to local therefore
bought a long wait AND a cloud call: strictly worse than going to cloud.

The shape rules asked *can the 4B finish this?* It can. The question that
decides an interactive turn is *can it answer before the user gives up?*

- **`routeTurn` is now latency-aware**, and the number comes from measurement
  rather than opinion: `ttfEma.ts` already records real first-token times per
  machine. When the measured EMA exceeds `INTERACTIVE_TTF_BUDGET_MS` (15s) and
  cloud is configured, hybrid sends the turn to cloud whatever its shape.
- **Nothing is hard-coded to a verdict.** On a GPU box the same check keeps work
  local automatically, and the routing reason names the measured latency so the
  decision is inspectable: *"local first-token averages 90s on this machine"*.
- **`MIN_LATENCY_SAMPLES` (3)** — below that the measurement is not trusted and
  routing falls back to shape-only scoring.
- **An explicit local-only choice still wins.** Slowness is not consent to spend
  the user's cloud credit; `aiProvider === 'ollama'` stays local however slow.
  And slow beats nothing: with no cloud credentials, hybrid stays local too.
- **15s is a judgement about human patience, not a measurement**, and it is
  labelled as such in the source so it gets argued with rather than trusted.

**Where the 4B genuinely belongs is the autonomous loop**, which is where those
90–271s turns were coming from — background work where latency costs nothing and
per-cycle cost matters. `autonomousAgentEngine` already decides that separately
and is untouched.

### Every model-authored line the user sees passes the same gate (v3.49.0)

`alertQuality` was built for outbound alerts and applied only there. The loop's
**"ask" flow** — the approval-card question, equally model-authored and shown
directly to the user — had **no gate at all**. On the live Ölgerðin loop that
produced a card reading:

> setja yfirferðarhæfi (revise) á alla 5 stöðluðar verkefnisstökvör um 8 daga
> óuppfættið

"verkefnisstökvör" and "óuppfættið" are not Icelandic words. A question the user
cannot parse is a question they cannot answer, and it teaches them to dismiss
the card.

`plan.question` now passes `validateAlertMessage` before it is saved.
**Suppressing beats showing word-salad**: the finding is not lost, because the
loop re-observes the same state next cycle and gets another attempt at phrasing
it. The gate is IMPORTED, never reimplemented — its repetition thresholds were
tuned against real Icelandic alerts (see the enumeration note above) and a
second copy would drift away from them. Guard: `loopInvariants.test.ts`.

### "Lokaðu RFI" reached `create_rfi` (v3.50.0)

Reported live, and it is the most dangerous tool-choice failure the app has
produced. The user asked:

> Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR

and the model called **`create_rfi`**. It tried to bring a NEW RFI into
existence instead of closing the one that was named. It failed only because it
could not resolve a project:

> Error: could not find project. Provide projectId directly.

**That error is the only thing that prevented a duplicate row on a live ÍST 35
register**, reported as a success. `update_rfi` needs no project at all — it
resolves by `rfiNo`/`subject` through `resolveRegisterTarget` — so had the model
picked the right tool, the turn would simply have worked.

**"Lokaðu" is not ambiguous to the APP.** You cannot close a row that does not
exist, and you cannot "búa til" one that already does. That is a certainty a
regular expression can establish, and leaving it to a 4B's tool choice is the
same mistake as leaving it an id to guess.

- **`TurnIntent.writeKind`** (`'create' | 'update' | 'delete' | 'unknown'`)
  classifies WHICH write, from the imperative.
- **`applyWriteKindConstraint`** removes the verb the turn provably cannot need:
  an update turn is never offered `create_*`, a create turn never `update_*`.
- **It is a correctness constraint, not a budget optimisation**, which is why it
  applies to CLOUD as well and runs even when the full catalogue is sent. A
  subset that saves prefill is a nicety; a subset that cannot duplicate a
  contractual record is a safety property. It is applied LAST, so the
  full-catalogue fallbacks in `selectTools` cannot quietly re-offer the verb.
- **Both directions are filtered.** A create that should have been an update
  duplicates a row; an update that should have been a create edits a row nobody
  meant to touch.
- **The safety valve is ambiguity.** When BOTH verbs are named — "lokaðu RFI-004
  og búðu til verkþátt" — `writeKind` is `'unknown'` and nothing is narrowed,
  because a compound request genuinely needs both. Same asymmetry as everywhere
  else here: never guess narrow.
- **The floor is not exempt.** `create_task` sitting in `FLOOR_TOOLS` on a
  "lokaðu" turn is the exact shape that produced this bug. Losing it costs a
  rephrase; keeping it risks a duplicate, and the v3.48.0 claim guard now catches
  a model that pretends it created something.

Guard: `atlasRuntime.test.ts` replays the live request and asserts it can no
longer reach `create_rfi`, plus both narrowing directions, the compound-request
valve, and that a read turn is never narrowed.

### The follow-up loop was asked to act and given no tools (v3.51.0)

Third report on the same RFI, now on 3.50.0 and with the transcript clean enough
to be conclusive. Atlas ran `list_rfis`, dumped 34 rows, and answered:

> I will now close the RFI with ID 5304ff6a-4433-43d1-907c-530a6cf349b8 titled
> "Ítrekun: Breytingar á samningi - JAR og BUR".

It closed nothing. And unlike v3.48.0's fabrication, **this was not a lie** — it
is future tense, so `claimCheck` correctly let it pass. It was an intention the
turn had no means of carrying out.

**`PHASE 3: ITERATIVE TOOL LOOP` built its system prompt with
`buildAtlasAgentPrompt`**, which is `ATLAS_IDENTITY` plus a one-line role and
carries **no tool catalogue and no schemas**. Its instruction read "take the next
action if one is needed, using the available tools" — while advertising zero
tools. The follow-up could therefore only ever produce prose, `parseToolCalls`
found nothing in it, and the prose became the final answer. That is the exact
sentence the user saw.

This is the loop that exists specifically to turn "list → then act" into an
action, on the model that most needs it, and it was structurally incapable of
acting.

- **It now reuses the TURN's own `finalSystemPrompt`** — already built, so it
  costs nothing — which carries the catalogue exactly as narrowed for this turn,
  including the v3.50.0 write-kind constraint. The follow-up sees `update_rfi`
  and cannot see `create_rfi`, which is the point of narrowing it at all.
- **It runs on the model the turn was routed to.** `ollamaService.executeChatRequest`
  was hardcoded, so a CLOUD turn silently handed its follow-up — the step that
  performs the write — to the 4B, the slowest and weakest model in the system.
- **`claimCheck` gained a second verdict, `announcedOnly`.** "I will now close
  …" is not a fabrication and must not be reported as one, but the user is left
  believing something is in progress after the turn has ended. It requires
  IMMEDIACY ("now", "núna") rather than any future tense, and a conditional
  ("þegar þú staðfestir", "once you confirm") vetoes it — a model correctly
  waiting for confirmation is doing the right thing and must never be punished
  for it. Fabrication is tested first, so the worse failure keeps the blunter
  wording.

Guard: `claimCheck.test.ts` replays the 3.50.0 answer, pins both verdicts apart,
and asserts the loop carries `finalSystemPrompt` and branches on `useCloud`.

### A failed request recorded as a success (v3.52.0)

Fifth report on the same RFI, and the first where Atlas said **nothing at all**.
Asked four times in three minutes to close "Ítrekun: Breytingar á samningi - JAR
og BUR", the chat produced four **completely empty bubbles** — no text, no error,
no tool confirmation — while **Nýlegar AI-fyrirspurnir** showed:

> `google/gemini-3.1-flash-lite · openrouter · 0ms · - · - · Tókst`

Every previous round in this series was a wrong action. This one was an
**invisible failure**, which is worse: there was nothing to correct and nothing
to read.

**The token column is the evidence.** It is computed from the RAW provider output
*before* `agentController`'s action-block suppression, so a blank count cannot
mean "the text was hidden" — it means OpenRouter returned a 200 stream carrying
**zero content deltas**. Four separate defects turned that into silence:

- **The `finish_reason: "error"` guard could never fire.**
  `openRouterService.streamChat` wrapped the whole SSE body in one `try` whose
  catch re-threw only messages starting with `OpenRouter API error:`. The
  finish_reason check throws `OpenRouter model error (…)` — a different prefix —
  so the one check written to catch an in-stream model failure was **swallowed
  into `console.warn('Failed to parse SSE line')`**. The parse guard now guards
  only the parse, exactly as `geminiService` has always done: a malformed frame
  is skipped, everything else propagates.
- **OpenRouter had no "the stream produced nothing" guard at all.**
  `geminiService.streamChat` ends with one (`!textYielded && no functionCalls →
  throw`) and OpenRouter never did — so the identical provider failure was loud
  on Gemini and silent on OpenRouter, which is the default provider. Propagated.
- **An empty answer was reported only on the heavy tier.** Both the cloud and
  local stream paths read `if (isHeavyTier && !fullContent.trim())`, so document
  analysis explained itself and an ordinary chat turn did not. Now every tier
  does, with `nativeToolCallsFromStream` as the one legitimate exemption — a turn
  answered purely by function calling leaves `fullContent` empty by design.
- **A streamed request recorded `0ms` and `success` by construction.** Both cloud
  adapters called `trackAiPerformance` from a `finally` wrapping
  `async () => ({ response, model })` — an operation that resolves instantly — so
  the duration measured the building of a literal, and a stream that had just
  **thrown** still logged success from the `finally` before the outer catch logged
  a contradicting failure. `recordStreamPerformance()` takes the real elapsed time
  and the real outcome, once. **The panel that exists to diagnose this was
  reporting the failure as a success.**

**What was NOT wrong, stated because I first thought it was:** the empty answer
did not latch. `updateContext` persisted `content: ''`, but `getContext` already
filters empty messages when it reloads a conversation, so it was never replayed
to the provider. The four attempts were the same request failing the same way
four times, not one failure poisoning the rest. The push is guarded anyway — an
empty turn burns a `maxHistoryTurns` slot and left no trace that it happened;
it now logs `appWarn` instead.

**This does not itself close the RFI.** It makes the next attempt say why it
failed, in the chat and in the app log, with the provider's own words — which is
the thing four rounds of transcripts could not supply.

Guard: `emptyAnswerVisibility.test.ts` — 15 cases, 11 of which fail against
3.51.0. It drives real SSE frames through `openRouterService.streamChat` (the
body is a hand-rolled `getReader()` shim; jsdom has no `ReadableStream`) and
pins the three source-level rules `tsc` cannot see.

### The executor accepted a name; the schema never said so (v3.53.0)

Sixth report on the same RFI, and the first with a clean two-turn transcript.
Asked "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR", Atlas ran
`list_rfis`, printed **33 rows, and stopped**. The reply was the listing and
nothing else. Asked again three minutes later it closed the row correctly —
because the first turn's listing had put the ids into `workingSet`, so the
second turn finally had one.

**It listed because it had no advertised way not to.** All seven register
updates resolve a reference number or a title through `resolveRegisterTarget`
— that is the whole point of the v3.22.0 work, and `registerTargeting.test.ts`
has proved it for a year. But every one of them described `id` as *"RFI ID"* /
*"Risk ID"* / *"Change order ID"*, offered **no `targetName`**, and marked
`id` **required**. A user who names a row by its subject therefore left the
model exactly one legal move: list first, then pick an id out of 33 rows. That
is the four-step chain `entityPreflight` exists to collapse and the one a 4B
degrades on, and it is where every failure in this series has happened.

It is worse on local, where `renderToolCatalog('local')` strips descriptions:
the parameter NAME is the model's entire knowledge of the argument, and `id`
says "UUID" and nothing else. So the fix is a named argument, not better prose.
`targetName` is the house pattern `update_task`, `update_contact`,
`update_deliverable`, `update_email`, `update_procurement_package` and
`update_coordination_milestone` have always used — and `resolveRegisterTarget`
has read `args.targetName` since the day it was written, so **no executor
change was needed at all**. The capability shipped; only the advertisement was
missing. `entityPreflight` covers the same ground for a reference NUMBER
("RFI-004") and deliberately not for a free-text title; this is the half a
title needs.

- **`required: ['id']` had to go with it.** Requiring an id while offering a
  name contradicts itself, and a model forced to fill a required id when it
  holds only a title **invents a UUID** — the Ölgerðin failure. Every other
  update tool that resolves by name requires nothing. An `update_rfi` with no
  target now refuses through `resolveWriteTarget` with the contract sentence,
  which is safe and, as of this version, visible.
- Local catalogue cost: **6,478 → 6,641 chars** against a 14,500 reserve.

**The turn also has to SAY it did nothing.** `claimCheck` had two verdicts:
`fabricated` ("Done — updated RFI #1024", v3.48.0) and `announcedOnly` ("I
will now close the RFI …", v3.51.0). A 33-row listing is neither — verified by
running every `COMPLETION_CLAIM`, `NOT_A_CLAIM` and `IMMINENT_INTENT`
pattern against the real text: **none matched**. So the turn fell through to
"the answer claims no completed change" and streamed out clean.

`unattempted` is the third verdict and the catch-all: the user asked for a
change, **no write tool was even attempted**, and the answer does not mention
it. It is deliberately the OUTCOME that is guarded, not any one cause — because
every exit from `agentController`'s follow-up loop is silent (an empty
follow-up, an unparseable one, a summary under six characters, an exception
that reached only `console.warn`), and guarding the outcome covers the ones
nobody has hit yet.

- **A write that RAN and refused is excluded**, via the new `executedTools`
  input. Its own message already ends with `wasApplied()`'s contract sentence;
  a second notice on top of it is noise, and noise is how a guard gets ignored.
  A reply already carrying that sentence is excluded for the same reason.
- Ordered last, behind the two worse verdicts, so the bluntest wording still
  wins when more than one could match.
- **`routedChat` handled only `fabricated`.** The ZeroClaw/AOG endpoint (its only
  caller) got the correction for a lie and nothing for the other two shapes. All
  three are wired into `routedChat` now — but `routedChat` is the DORMANT
  renderer chat bridge, not the Telegram path; see "ZeroClaw / AOG removed".
- The follow-up loop's own silent exits now reach `appWarn`, not
  `console.warn`. That is the CAUSE in the app log to go with the OUTCOME in
  the chat, and it is what six rounds of transcripts could not supply.

**Found while auditing and NOT fixed:** `update_note` does not use
`resolveWriteTarget` at all. It matches `_noteTitle` with its own
`find(...includes(...))` and takes the **first substring hit with no
ambiguity refusal** — the guess-instead-of-refuse shape `targetResolution.ts`
exists to end, still live on that one path. `update_project` and
`update_event` also still require `id`, though a name does resolve there
through their `name`/`title` lookup, so they are pressured rather than
blocked.

Guards: `registerTargeting.test.ts` (+25 cases — every one of the seven
advertises `targetName`, requires no id, and describes a name as resolvable;
the local signature carries `targetName` and no longer carries `id*`; and
the live request replayed end-to-end through the real executor). **22 of them
fail against 3.52.0's schemas.** `claimCheck.test.ts` (+12, the listing
replayed verbatim, both directions of every exclusion, and the wiring on both
surfaces) — verified non-vacuous by neutering the branch and watching the two
positive cases fail.

### Atlas could not do on local what he could do on cloud (v3.53.0)

`toolInvariant` proves advertised ⊆ gate ⊆ implemented. That is satisfied
perfectly by a tool advertised only on CLOUD while the user is running local,
and there was no guard anywhere that asked the question a user asks: **can Atlas
do this?** The answer, on local, was no — for most of what the app is for.

`intent.ts`'s REGISTERS table already claimed `fetch_inbox`, `log_email`,
`schedule_reminder`, `link_entity`, `compare_cost_estimate` and
`reconcile_estimate`. Every one mapped, ready, pointing at tools that were
**not in `LOCAL_TOOL_NAMES`**. So "skoðaðu pósthólfið" classified perfectly as
the email register, `selectTools` narrowed correctly, and the subset it handed
back could not contain a single tool that reads mail. **The classifier knowing
exactly what the user wants while the pool cannot serve it is the worst shape a
capability gap takes — it reads as refusal rather than absence.**

- **The exclusion list was drawn up under a premise that no longer holds.** It
  dates from when the FULL catalogue went to the model on every message, a fixed
  prefill cost measured in tens of seconds, so anything not daily bread was cut.
  **v3.46.0's `toolSelection.ts` ended that** and the list was never revisited.
  Measured over twenty realistic Icelandic and English PM requests: **17 of 20
  narrow to 620–1,900 chars**; the three that fall back are broad "hver er
  staðan?" questions that genuinely could need anything. A tool added to the
  pool costs a few signatures on the turns that want it and nothing on the rest.
- Added to local: `fetch_inbox`, `log_email`, `update_email`, `list_emails`,
  `schedule_reminder`, `list_reminders`, `link_entities`, `list_links`,
  `get_project_context`, `summarize_project`, `compare_cost_estimates`,
  `reconcile_estimate`, `list_photos`, `list_finance_rows`. 65 → 79 tools.
- **The budget guard did its job and said so by name.** The assembled local
  directive hit 14,974 against a 14,500 reserve and `atlasPrompt.test.ts`
  failed with the exact instruction to raise it. `LOCAL_DIRECTIVE_RESERVE_CHARS`
  14500 → 16500 and `DEFAULT_LOCAL_CONTEXT_CHARS` 16500 → 18500 — **in
  lockstep**, so the 2,000-char slack that IS the RAG budget is untouched. The
  reserve now bounds the fallback, not the common case.
- What stays cloud-only is what is genuinely unusable on a 4B rather than merely
  long: web search, the folder WRITE verbs, stakeholder-report generation,
  `delete_project`.

**Preflight resolves a row the user NAMED, not only one they numbered.**
`entityPreflight` collapsed the four-step chain for "RFI-004" and returned
immediately — `if (turnIntent.references.length > 0)` — for "Ítrekun:
Breytingar á samningi - JAR og BUR". That is a row named just as exactly, in the
phrasing a PM actually uses, and the phrasing behind **every round** of the live
incident. A regex found the number; nothing looked at the title the user had
typed out in full.

- Containment, not equality: the message wraps the title ("Lokaðu RFI — …").
- **Normalise only what carries no meaning** — case, whitespace runs, and *which
  dash was typed*. The row stores `samningi - JAR` and the user types an
  em-dash; treating those as different characters is how a match that should be
  certain silently fails.
- `MIN_LABEL_CHARS` (8): a risk called "Veður" would be "found" in half the
  messages a PM writes. The claim of this module is CERTAINTY — below that
  length it hands the turn back to the model rather than assert a row.
- Bounded: only registers the message NAMED, only on a **write** turn. A read
  turn can call `list_*` freely; the chain only needs collapsing where a
  missing id costs a re-plan cycle or invites an invented one.
- `risk` and `submittal` joined `SOURCES`. Nobody types "RISK-004", but they
  do type the title, and since the module learned titles they belong there.
- Still a HINT. Writes resolve through `targetResolution.ts` exactly as before.

**`update_note` was the last write in the app that resolved by guess.** It took
the FIRST substring hit with no ambiguity check —
`allNotes.find(n => n.title.includes(_noteTitle))` — so "Fundargerð" wrote to
whichever of eleven meeting notes came back first. Exactly the shape
`targetResolution.ts` was built to end after the Ölgerðin incident, still live
because this handler predates the module and nothing pointed at it. It now
refuses with the candidate list. `update_project` / `update_event` /
`update_note` also dropped `required: ['id']` and gained `targetName`,
finishing the family the seven registers started.

- **`targetName` is destructured OUT in those three**, and only those three:
  they build their payload by SPREADING the remaining args, so a lookup alias
  left in would be written onto the row as data. The seven register updates
  whitelist every field they write, which is why they needed no executor change
  at all.

**The new guard found a live bug while being written.** "Minntu mig á að ítreka
þetta á föstudaginn" — the ordinary Icelandic way to ask for a reminder —
classified as `converse` **with no register at all**, because the `reminder`
register listed only the NOUN `áminning` and the imperative *minntu* appeared
in neither it nor `WRITE_PATTERNS`. The English half ("remind me to…") worked
the whole time, which is how it stayed hidden — the same English-only blind spot
`detectTaskType` and `ragService.detectRAGQuery` each had. Matched as whole
words, not a `minn` stem: `minn`/`mín`/`mitt` is also the possessive, and a
stem would make "verkefnið mitt" a write request.

Guard: **`atlasCapability.test.ts`** — 29 cases, **15 of which fail against
3.52.0**. It asserts intent → selection → pool end to end for fifteen realistic
requests in both languages, that local stays a strict subset of cloud with every
register create/update verb intact, that preflight resolves the live request by
title before inference, and that `update_note` refuses an ambiguous title
instead of writing to the first hit.

---

### The last worked write that failed silently was the Gantt drag (3.64.0)

`task_update` accepted a date only as an epoch number and fell back to the
current value for anything else, while `task_create` has always accepted
`YYYY-MM-DD`. The Gantt's drag sends exactly that string, so **every drag
no-opped** — the bar sprang back on reload, `ProjectDetail` logged to the
console, and nothing told the user. The same `.or(current)` collapsed "the key
is absent" with "the value is null", so **clearing a due date in the task
editor silently kept the old date**.

- `update_date_field` in `entities.rs` now keeps the three states apart —
  absent keeps, explicit `null`/empty clears, a number or ISO date sets — and
  **refuses an unparseable date loudly** rather than silently discarding the
  user's edit. Rust tests pin all of it (`task_date_update_tests`).
- `ProjectDetail`'s `onTaskUpdate` toasts the failure it used to swallow.
- The write path is shared by dialog, Gantt and any future caller: one rule,
  not three.

**The same audit pass, same class of defect, four more files:** `isCompletedTask`
was used as a *skip-guard* in `observationLayer` (whose `deadlineSummary.overdue`
feeds `urgencyScore` — so archived work drove Atlas's escalation), `TodayStrip`
and `CalendarIntelPanel` (project health dot), `autopilotService` (deadline
alert), `toolExecutor` (Atlas's own "Today's Plan" and duplicate detection) and
`taskDependencyService`. `archived` is terminal but NOT completed, deliberately
— the rule is "still owed" (`isOpenTask`), and `taskStatus.test.ts` now fails on
the shape `if (… isCompletedTask(…) …) return false|continue` anywhere in the
renderer. It found all six live instances while being written.

### Calendar recurrence: the writer and reader named the same field differently (3.64.0)

`CreateEventDialog`/`EditEventDialog` wrote `{ freq, until }`; `Calendar` read
`recurrence.frequency`. Both sides are `any` over IPC, so a weekly meeting
rendered exactly once and `tsc` saw nothing. The canonical shape now lives in
[`lib/eventRecurrence.ts`](src/renderer/lib/eventRecurrence.ts) — `readRecurrence`
accepts BOTH (rows already in real databases keep repeating), `recurrenceForWrite`
emits the `RecurrenceRule` shape the reader and `shared/types` declare, and
`expandRecurringEvents` moved there so interval/endDate/count/the instance cap
are testable. Guard: `eventRecurrence.test.ts`.

### Notes: the last two seconds, and the whole of a new note (3.64.0)

The Notes editor autosaved an *existing* note 2 s after a keystroke and dropped
the pending write when another note was selected or the page unmounted — and a
**new** note was never autosaved at all, because the effect required
`selectedNote`. Type, click another note, and the paragraph was gone with no
error; type into a new note and navigate away, and everything was gone. On the
page whose whole job is capturing what the PM just heard, that is the worst
failure available.

- [`lib/noteDrafts.ts`](src/renderer/lib/noteDrafts.ts) is the ONE write path:
  manual Save, the 2 s autosave, the flush before switching notes, the flush on
  unmount and `beforeunload` all call `persistNoteDraft`, so no rule can hold on
  one and not the others. Writes are serialised, so a create can never be issued
  twice for one draft.
- A brand-new note becomes a real row via `note_create` (falling back to the
  localized "(ónefnt)" title) — **records go in the database, never in a browser
  draft**, the same rule `durableState.ts` exists for.
- `mergeNoteMetadata` closes a quieter loss the same path had: the editor sent
  `metadata: {}` whenever there were no images, and `note_update` replaces the
  value wholesale — so autosaving a note dropped every other metadata key it
  owned (the `dismissed` flag among them).
- Guard: `noteDrafts.test.ts` (dirty/dirty-not, metadata preservation, create
  with no title, failure propagation).

### A failure must not render as an empty state (3.64.0)

Four load paths turned a failed read into the empty state, which reads as a fact
about the project rather than a failure to read it:

- **Settings** spun for ever: `setIsLoaded(true)` sat inside `if (settings)`, so
  a failed `settings:get` never left the spinner. It now shows the error and a
  Retry.
- **RfiLog** (the contractual register) rendered "No RFIs yet" — now a failure
  banner with Retry and the message.
- **AtlasMonitoringSetup** dereferenced `state!` on the failure path and took
  the Brief tab down with a null deref; now a failure row with Retry.
- **The Inbox** fetched the newest 60 activity rows and split them client-side,
  so an unresolved attention item older than 60 rows vanished silently while
  still being owed. `AtlasActivitySection` now asks for the attention projection
  (`onlyAttention`, `includeResolved: false`) as its own query — the Rust command
  has supported it all along; the completeness of the Inbox no longer depends on
  how chatty the feed has been.

**Restore now reports what it refused.** `import:backup` returns `failed` and
`failures[]` and the toast only read `imported`/`skipped` — a partial restore
showed green. Rejected rows and machine-bound credentials
(`credentialsNeedReentry`) each get their own honest message. And
`scheduled_backup::start()` moved OUT of the `AI_BACKEND == "llamacpp"` branch
it sat in: whether the local text model runs on llama-server or Ollama has
nothing to do with whether the user's data gets backed up, and on an
`AI_BACKEND=ollama` install the weekly backup never ran while Settings said it
did.

### Tasks: the board dropped blocked work, and the filters counted finished work (3.64.0)

- Kanban had no `blocked` column and unmapped statuses were dropped, so a task
  the Edit dialog can SET to blocked **disappeared from the board** with no way
  to drag it back. The column exists now; `archived` gained a real label and a
  filter option instead of rendering as "Todo".
- The date filters ignored status, so `overdue` counted `done` work and
  `due_today` matched finished tasks. They now go through
  `isOpenTask`/`isOverdueTask`.
- Kanban drops and the list checkbox did not emit `DATA_CHANGED_EVENT`, so
  Dashboard counts and the Calendar health dot kept the old value until an
  unrelated refresh.
- **Test Model tested the saved provider, not the one on screen** — switching to
  Gemini and pressing Test sent OpenRouter's adapter the Gemini key and model id,
  a guaranteed failure that read as a broken key. It now builds the adapter for
  the on-screen provider (`createCloudServiceFor`) and applies an unsaved custom
  endpoint for the duration of the test.

All of it verified the same way: `taskStatus.test.ts` (the guard that found the
six skip-guards), `noteDrafts.test.ts`, `eventRecurrence.test.ts`, the full unit
suite (2,268), the Rust suite (150), and the native harnesses against the built
binary — `npm run test:e2e:tauri` and `node .e2e-tauri/atlas-e2e.mjs`
(24 scenarios of real chat turns), plus the new
`node .e2e-tauri/perf-large-project.mjs` which seeds 500 tasks / 100 RFIs /
100 deliverables / 100 risks / 300 communications into an isolated database and
measures every page: **26–121 ms steady-state navigation, 6–37 ms IPC reads,
9 ms writes, zero decoy leakage.**

### The register audit found three more P1s, all of the same shape (3.64.0)

- **`rfi_create` discarded the response typed at creation.** The register's own
  form offers the field, the CSV import maps an answer column, and the command
  hardcoded an empty answer — an answered RFI recorded at creation (the ordinary
  case for an import) lost its text while reporting success. It stores the answer
  and stamps `answered_at` under the same rule `rfi_update` uses. The native
  working-day harness then caught a **22-parameter/21-placeholder** slip in the
  first attempt — which is why `rfi_create_tests` exists, and why the harness
  runs the whole day rather than asserting a fixture into existence.
- **A risk added from the All-projects view wrote `projectId: ''`.** A row no
  project register, Pulse or hand-over can ever show. It refuses now.
- **`deliverable_not_issued` called `deliverable_list {}`**, which REQUIRES a
  projectId: the call threw, was caught into an empty array, and every deferred
  reminder about a live deliverable expired as "no longer exists" — a commitment
  the user asked Atlas to keep, dropped with no notice. It reads the row by id.

The same audit closed the date-collapse on `rfi_update` (it now shares
`update_date_field` with tasks), made the ÍST 35 `responseDue` writable by Atlas,
gave priorities real vocabularies (`TASK_PRIORITIES` / `RFI_PRIORITIES` /
`DELIVERABLE_PRIORITIES` — the schema had been telling Atlas `urgent` for RFIs
and deliverables, which neither register can render), stopped `list_rfis`
describing a status no RFI holds, and aligned the deliverable summary's overdue
set with `registerStatus.ts`. `registerStatusParity.test.ts` extended its
anti-drift rule from status enums to priority enums and to read tools.

### The communications audit found the proposal dedupe lookup could never match (3.64.0)

`atlas_proposal_list` escaped `_` in the prefix (`\_`) and never declared an
escape character, so **every prefix lookup returned zero rows** — the branch
that supersedes a pending proposal when a different value arrives never ran in
production, and two contradictory pending proposals (a Thursday and a Friday)
were both approvable while the documentation said only the newest was. The TS
test could not see it: it mocks the lookup with `startsWith`.
`the_dedupe_prefix_lookup_really_matches` replays the real query, asserts an
escaped `_` is a literal (not a wildcard), and fails without `ESCAPE '\'`.

**The same audit, same class of defect, on the surfaces above it:**

- The Project Intelligence panel announced **success on a failed write** — a
  refused classification and a refused decline both toasted "done" while the
  item stayed in the queue.
- `outlook_calendar.ps1` computed `complete` **before** Pass-2 enrichment, so it
  could report `complete:true, truncated:true`; the caller trusts `complete`
  first, so a meeting dropped during enrichment was never re-read. Recomputed
  after Pass-2, as the inbox script already did.
- The briefing counted **meetings that had not happened** under "meetings
  reviewed" (a communication's timestamp for a meeting is its start time) and
  padded "changes detected" with ambiguous messages — nothing was detected in
  those. It also rendered proposed changes under "Needs attention" while the
  messages awaiting classification were only counted.
- A **future meeting was analysed** as if it had happened, so agenda text could
  surface as decisions and findings. Analysis is deferred while
  `timestamp > now`; the row stays `pending` and is read after it starts.
- `ANALYSIS_VERSION` was stamped on every analysis and **never compared**, so
  the documented "an older analysis is re-analysed rather than trusted" was
  false. Stale rows are re-armed (bounded, cloud-only); unchanged messages
  re-produce their dedupe key, so no proposal is raised twice.
- `lastCatchUpIncomplete` was documented as "durable and surfaced" and read by
  no UI at all; a persistent mail-coverage gap now reaches the in-app log.

### Security closure before real project data (3.64.1)

Full ledger: [`SECURITY_CLOSURE_REPORT.md`](SECURITY_CLOSURE_REPORT.md). The
findings that changed the code, and the rules they leave behind:

- **The printed report executed its own data.** `printHtmlReport` writes into a
  SAME-ORIGIN iframe in an app that exposes `window.__TAURI__`, the register and
  model-prose builders interpolated values unescaped, and the CSP allowed
  `script-src 'unsafe-inline'` — so a subject line written by an email or by
  Atlas was script execution on one Print click. Three layers now: the frame is
  `sandbox="allow-same-origin allow-modals"` and **never `allow-scripts`**,
  `containsExecutableMarkup()` refuses the document before it is written, and
  `esc()` (exportUtils) escapes the values. `script-src` is `'self'`.
  **A print builder must escape every value; a new sink must not be added.**
- **`validate_path(path, None)` returned `Ok(())` with no checks**, and the
  model-directed `folder_*` tools passed `rootFolder || null` when a project had
  no attached folder — whole-disk read, write and `remove_dir_all` from a
  slipped instruction. The root is now **mandatory**, the string fallback
  compares on a **separator boundary**, and `FolderBrowser` finally passes the
  attached folder it was always scoped to.
- **`file_read`/`file_save`/`file_analyze`/`db_query`/`db_execute` were removed**:
  unvalidated passthroughs, zero callers, reachable by any script in the webview.
  Re-adding one puts arbitrary file/SQL access behind webview reachability alone.
- **`task_open_attachment`/`task_delete_attachment`** are confined to the app's
  attachment directory and refuse executable extensions — a task row is
  restorable from a backup file, and `open::that` is ShellExecute.
- **Restore filters column names against `PRAGMA table_info`** and quote-escapes
  identifiers; a skipped column is reported, never executed.
- **The loopback API refuses a non-loopback `Host`** (DNS rebinding). An absent
  Host is allowed — no browser omits one.
- Outlook scripts are staged with a random name and `create_new(true)`; the
  base64-import temp write uses one sanitised component inside a UUID directory.
- `downloadCSV` neutralises `=`/`+`/`-`/`@` leading cells; `open_external_url` is
  limited to http/https/mailto.

Gates after the fixes: tsc 0, 2,288 unit tests, 156 Rust tests, `lint:ps1` clean,
release build 3.64.1 with the native smoke (which is also the CSP verification),
the 24-scenario Atlas suite, the working-day scenario, cloud-seam and
routine-skill — all green.

---

## 6. DEFINITION OF DONE (run every item)

1. **`npx tsc --noEmit` → 0 errors.** A build with TypeScript errors is not a finished build.
2. **Pattern propagation** — after fixing a bug in one file, grep the renderer for the same pattern
   and fix every instance. The register pages (RFI, Risk, Transmittal, CO, Email, Submittal,
   Procurement, Coordination) share patterns: fix all or fix none.
   **Writing the predicate is half the fix — migrating the call sites is the other half.**
   `rfiStatus.ts` shipped correct and left ~20 hand-rolled copies live for months; the deliverable
   terminal set named a status that does not exist in four places at once. After adding a shared
   predicate, grep for the shape it replaces (`!['a','b'].includes(x.status)`, a local
   `const TERMINAL = [...]`, a re-derived date comparison) and leave none behind — then add a
   guard that fails on the SHAPE, not just on the one literal you happened to fix.
3. **Scope audit** — for every file touched, ask whether the same issue exists in a related page,
   component or service.
4. **Every user-facing action** must satisfy all three: it works in WebView2 (no `window.open`, no
   direct `fetch`, no missing IPC registration); it tells the user (toast on success *and* failure —
   silent outcomes are bugs); it handles failure gracefully (errors surfaced, never swallowed).
5. **Exports** — verify iframe (not popup), `downloadCSV` helper, toast feedback. Every time.
6. New Rust command in `generate_handler![]`; new Tauri capability in `tauri.conf.json`.
7. **New table?** It is in the backup automatically (coverage is derived) — but run
   `cargo test backup::` to confirm, and add it to `handoverService` by hand.
8. **Rust string cut?** Use `text.rs`. A fixed byte offset on user, document or model text
   is a crash on Icelandic content, not a style preference.
9. **New tool?** Telegram gets it for free through the bridge — but check it appears in
   `renderToolCatalog('cloud')`, which is what the Rust prompt advertises. **Implemented + gated is
   not reachable** — `toolInvariant`'s advertised ⊆ gate ⊆ implemented is satisfied perfectly by a
   tool advertised to nobody, which is how `search_knowledge_base` sat unreachable while being
   fully built. If the loop should use it, add it to `AUTONOMOUS_TOOL_WHITELIST` **and** check
   `isSignificantAction`/`ROUTINE_ACTION_VERBS` in `reportingLayer.ts`, or it runs silently.
10. **Told to, but allowed to?** Any tool named in a prompt the autonomous loop emits MUST be in
   `AUTONOMOUS_TOOL_WHITELIST` — `planningLayer` discards the **whole plan** on the first step that
   is not, so an instructed-but-blocked tool loses every other action in that cycle too. Adding a
   prompt instruction and adding the capability are one change, never two.
   Guard: `loopToolReachability.test.ts`.
11. **Rendering a value the backend returns?** Check the field name against the **Rust command**,
   not against `mockElectron.ts` and not against the declared TS type. `invoke` returns `any`, so
   `tsc` validates nothing here: `global_search` printed `undefined` for every row for as long as
   it existed because the dev mock said `title` and the command said `name`. If you add a mock
   entry, it mirrors the command exactly — a mock that disagrees certifies the bug.
12. **Ran `cargo test`?** Use `-- --skip export_bindings --test-threads=1`, or run `npm run gen:bindings`
   afterwards. Bare `cargo test` regenerates `lib/bindings/*` WITHOUT the `bigint→number`
   fix step and breaks `tsc`. **`--test-threads=1` is not optional**: the register e2e tests
   boot a real on-disk SQLite through `database::init_database` and share the global
   connection, so a parallel run fails at random on `coordination_full_round_trip`.
13. **New AI prompt?** It must come from `buildAtlasAgentPrompt` / `buildAtlasChatPrompt` /
   `buildAtlasLoopPrompt` — never a fresh `You are a …` string. New tool? Add it to
   `toolSchemas.ts` only; the directive's tool list is generated.
14. **A native test drives the CONTROL, not the command.** A harness that calls `invoke()` proves
   the Rust write and nothing about the button: the lifecycle menu was broken for a whole release while
   `smoke.mjs` "tested lifecycle" through IPC (3.68.0). Seed and read back through IPC; perform the
   user action through the UI. And never render a dialog INSIDE `DropdownMenuContent`/`PopoverContent`
   — a closed menu unmounts it (`projectLifecycleControls.test.tsx` fails on the shape).
15. **A new mutating tool is classified the day it exists.** `writePredicate.ts` is the ONE answer to
   "does this change anything?" (sandbox, turn policy, lifecycle gate and the claim check all ask it);
   `sandboxEnforcement.test.ts` fails on any gated tool that is neither a write nor a named read. A
   project-bound write whose name is not a register verb checks `blockMutationForProjectId` on the
   RESOLVED project in its own handler.
16. **A cross-project view sets frozen/closed projects aside** through `lib/projectVisibility.ts`
   (`partitionByProjectVisibility` for rows, `rowsOnLiveProjects` for alerts and briefs) and says so
   with `ParkedProjectsNotice`. Add the file to the SHAPE list in `projectVisibility.test.tsx`.
17. **A harness that boots a copy of the real database calls `neutraliseOutbound` first**
   (`.e2e-tauri/neutralise-outbound.mjs`). The copy carries live Telegram credentials; a test must
   never reach a real person.

---

## 7. KEY FILES

| File | Purpose |
|---|---|
| `src-tauri/icons/source/` | **Approved ONE ATLAS logo master.** `one-atlas-logo-master.png` is the owner artwork; `one-atlas-icon-square.png` is the transparent icon input. `scripts/resize-icon.js` is the ONE Windows icon pipeline |
| `src/renderer/lib/branding.ts` | ONE ATLAS product names (proper nouns, never translated) |
| `docs/ONE_ATLAS_BRANDING.md` | Logo integration record, asset hashes, NSIS icon config and native acceptance evidence |
| `src/renderer/lib/projectVisibility.ts` | **What the everyday views show.** Frozen/Closed are set aside (never Unknown), counted, and one switch away; proactive surfaces never count them (`rowsOnLiveProjects`) |
| `src/renderer/store/useProjectVisibilityStore.ts` | The app-wide "show frozen and closed projects" preference + `useProjectVisibility()` (shared parked-project index for views that do not load projects) |
| `src/renderer/components/project/ParkedProjectsNotice.tsx` | The one line that says rows were set aside and offers "Sýna þær"; `useProjectOptionLabel` marks parked projects in dropdowns |
| `src/renderer/components/project/ProjectLifecycleActions.tsx` | Lifecycle badge, menu items (REQUEST only) and `ProjectLifecycleDialog` — rendered by the owner as a SIBLING of the menu, never inside it |
| `src/renderer/lib/atlasRuntime/actionFence.ts` | Withholds a partial ```action fence wherever a chunk boundary falls, so the chat never shows a fragment of the hidden block |
| `scripts/deepsweep-scan.mjs` | Reproducible DeepSweep rescan: the extension's own rules read as data, applied to every candidate file, each finding classified |
| `.e2e-tauri/lifecycle-ui.mjs` | Native lifecycle + visibility acceptance through the REAL controls, across a process restart |
| `.e2e-tauri/atlas-acceptance-mailbox.mjs` | Real-mailbox acceptance; the real request comes from `GNN_ACCEPT_*` env vars and is never committed |
| `.e2e-tauri/neutralise-outbound.mjs` | Strips live outbound credentials (Telegram) from a COPY of the real database before a harness boots it; refuses the live path |
| `ATLAS_CLOUD_BAKEOFF_2026-09-24.md` | Small Atlas-shaped bake-off of cheap cloud models with the 3.68.1 reasoning bound — evidence for choosing, not a certification |
| `src/renderer/lib/ipc.ts` | **Typed IPC facade — prefer for all new IPC.** Encodes correct arg shapes |
| `src/renderer/lib/bindings/` | ts-rs-generated types from Rust (source of truth). `npm run gen:bindings`. Never hand-edit |
| `src/renderer/lib/tauriAdapter.ts` | Low-level IPC transport + channel map |
| `src/renderer/lib/exportUtils.ts` | `printHtmlReport()`, `downloadCSV()` |
| `src/renderer/lib/agentController.ts` | Atlas chat routing, tool parsing, ROUTE_REGISTRY (4399 lines) |
| `src/renderer/lib/cloudConsent.ts` | **The ONE cloud-content authorization boundary.** Request grants are content/payload/project/conversation/provider-bound; conversation grants are the explicit broad scope; missing/mismatched/expired/revoked/headless fails closed |
| `src/renderer/components/ai/CloudConsentBar.tsx` | The ONE consent prompt, shared by Global and Notebook Atlas. Renders from the pending store; "Keep local" also revokes a broader grant |
| `src/renderer/lib/defaultCloudRoute.ts` | **The intended default cloud route and its precedence.** Only an OpenRouter selection with no stored model resolves to the pinned DeepSeek V4.1 Flash 1017 snapshot; an explicit stored model, Gemini Direct, DeepSeek Direct or a custom endpoint always wins and is never rewritten |
| `src/renderer/lib/atlasRuntime/turnAttribution.ts` | **Who answered this turn.** `model` is the requested identity; `reportedModel` is the provider's own statement and the only verified identity; plus `route`/`provider`. Never the configured local model |
| `src/renderer/lib/atlasRuntime/taskRequestedFields.ts` | **Did the user explicitly name an owner or due date?** Pure reader used by `create_task` to recover an unambiguous stated field or refuse an ambiguous/impossible one before any write |
| `src/renderer/lib/toolExecutor.ts` | All tool handlers + `resolveRegisterTarget()` for register write resolution (5286 lines) |
| `src/renderer/lib/toolSchemas.ts` | Live tool catalog. Invariant: advertised ⊆ `isValidToolName` gate ⊆ implemented — **all three links enforced by `toolInvariant.test.ts`**. A tool missing from the gate is silently dropped at dispatch; one that is gated and implemented but **advertised to nobody satisfies the invariant while being unreachable** |
| `src/renderer/directives/` | Atlas's layered directive files — the only place identity is written |
| `src/renderer/lib/atlasPrompt.ts` | **Prompt assembly. Every system prompt comes from here** |
| `src/renderer/lib/toolCatalog.ts` | Renders the model-facing tool list from `toolSchemas.ts` |
| `src/renderer/lib/ragService.ts` | Automatic document retrieval for chat. `detectRAGQuery` must match **Icelandic** stems, not only English — the sources are Icelandic |
| `src/renderer/lib/mockElectron.ts` | Dev-browser IPC mock. **Every entry mirrors its Rust command exactly** — a mock that disagrees certifies the bug (see `search:global`) |
| `src/renderer/lib/promptBudget.ts` | Fits `[system, history, user]` to the char budget; the user's message always survives |
| `src/renderer/lib/cloudErrors.ts` | Classifies a provider failure into a cause the user can act on. Never guess a diagnosis |
| `src/renderer/lib/scheduling.ts` | Forward-pass re-baseline from task dependencies; refuses cycles. Pure |
| `src/renderer/lib/taskStatus.ts` | **What "open"/"done"/"overdue" mean.** Never compare `status` to a string |
| `src/renderer/lib/teamRollup.ts` | "Who's working on what" — name-matches `task.assignee` against a contact's name. Pure, trimmed + case-insensitive, never accent-stripped |
| `src/renderer/lib/dateFormat.ts` | **All user-facing date rendering (is-IS, day first).** Never call `toLocaleDateString` directly |
| `src/renderer/lib/riskStatus.ts` | **What "open"/"critical" mean for a risk.** `mitigating` is OPEN — never compare `status` to a string |
| `src/renderer/lib/projectProfile.ts` | **The durable per-project facts** (contract type, client, phase, priority notes) — read into every planning cycle, never decays, never a Minni-style ranked/capped competitor across projects |
| `src/renderer/lib/registerStatus.ts` | Status vocabularies for transmittal / submittal / change order / project, plus `isOpenSubmittal` / `isOpenDeliverable` and their overdue predicates. **Never retype an enum in `toolSchemas`, never hand-roll a terminal set** |
| `src/renderer/lib/rfiStatus.ts` | **What "awaiting a response" means for an RFI.** The register never writes `open` — never compare `status` to a string |
| `src-tauri/src/text.rs` | **Character-safe truncation.** Never cut Icelandic text at a byte offset |
| `src/renderer/lib/durableState.ts` | **Records go in the database, preferences stay in the browser.** Never add a localStorage key for user data |
| `src/renderer/lib/routedChat.ts` | **One routed chat turn** (cloud if configured, else local). Currently DORMANT — its only caller was the retired AOG endpoint; the Telegram chat turn never used it |
| `src/renderer/lib/cloudProviderFactory.ts` | `getCloudServiceWithFallback()` — cloud-to-cloud-to-local. Keep unwrapped `getCloudService()` for single-provider tests/diagnostics only |
| `src-tauri/src/scheduled_backup.rs` | Automatic backups. A missed window runs at the next opportunity; failures are shown, not logged |
| `src-tauri/src/backup.rs` | Whole-database backup/restore, coverage derived from `sqlite_master`. Never hand-list tables |
| `src/renderer/lib/aiRouting.ts` | **The one cloud-routing policy.** `cloudAvailable()` / `providerUsesCloud()` — never re-derive it |
| `src/renderer/lib/atlasRuntime/` | **The three pipelines, decided in software before inference.** Intent, routing, tool subsetting, entity preflight. Gate tool delivery on the EXECUTION target, never the configured provider |
| `src/renderer/lib/atlasRuntime/claimCheck.ts` | **Atlas must never SAY it changed something it did not change.** Fires only when the user asked for a write, the answer asserts one, and no write applied — the case `wasApplied()` structurally cannot see, because no tool ran |
| `src-tauri/src/renderer_bridge.rs` | Rust hands tool calls to the renderer executor. **One assistant** — never add a second executor |
| `scripts/jev/` | Jev qualification harness (experiment, **not** production): decision registry, synthetic corpus with per-case ground truth, real deterministic Baseline A, isolated provider adapter. Live calls are never CI. Decision recorded in `ATLAS_JEV_DECISION_BENCHMARK.md` |
| `scripts/needle/` | Needle 3 local-automation benchmark (experiment, **not** production): corpus generated from the real `getLocalChatTools()` schemas, deterministic ground truth, Needle + Qwen runners, scorer. **REJECTED** — see `ATLAS_NEEDLE3_BENCHMARK.md` |
| `ATLAS_NEEDLE3_BENCHMARK.md` | Whether Needle 3 could take bounded local work from Qwen — measured evidence and the REJECTED verdict |
| `ATLAS_JEV_DECISION_BENCHMARK.md` | Whether Jev improves Ambient Atlas at the deterministic boundary — evidence, thresholds and the ADOPTED/REJECTED verdict |
| `src/renderer/lib/rendererToolBridge.ts` | The renderer half: runs the call, returns `metadata` whole, publishes the tool catalogue |
| `src/renderer/lib/currencyFormat.ts` | **All user-facing money and number rendering (ISK, ICU-free).** Never call `Intl.NumberFormat` directly |
| `src/renderer/lib/handoverService.ts` | The hand-over PDF — all 15 registers, cost estimates included. Adding a register to the app means adding it here |
| `src/renderer/lib/costEstimate/` | **Kostnaðaráætlun arithmetic — vísitala uplift, version diff, reconciliation. Pure, tested, and never done by the model** |
| `src/renderer/lib/bulkRegisterUpdate.ts` | Applying one change to many selected rows and **reporting the partial failure honestly** |
| `src/renderer/components/registers/BulkActionBar.tsx` | The one multi-select banner every register uses. Status vocabulary is passed in, never retyped |
| `src/renderer/lib/autonomousAgent/repeatGuard.ts` | **Hard** repeat suppression + stuck-action escalation. The prompt asking nicely never worked. Every newly whitelisted verb needs a row identity here, or it collapses to one fingerprint per project and over-suppresses |
| `src/renderer/lib/autonomousAgent/intentRunner.ts` | Deferred CONDITIONAL follow-up. Expires quietly if the reason cleared |
| `src/renderer/lib/updateDiff.ts` | `diffUpdate()` — an update that changes nothing is not an action |
| `scripts/outlook_inbox.ps1` | The one inbound sense. Classic Outlook COM, read-only, ICU-safe dates |
| `src/renderer/lib/inboxWatcher.ts` | Polls that sense, matches mail to a live project, hands it to the planner. Also owns the digest ticket-ref dedup |
| `src/renderer/lib/calendarWatcher.ts` | Forward-looking half — polls upcoming Outlook meetings, matches to a project, dedupes via `events.outlook_entry_id` |
| `src/renderer/lib/projectTextMatch.ts` | The shared five-tier "does this text concern this project" engine both watchers use |
| `src/renderer/lib/workingSet.ts` | Ids from this conversation`s `list_*` calls, injected into the live-context tail so a follow-up turn can address a row |
| `src/renderer/lib/toolOutcome.ts` | `wasApplied()` — did the tool change anything? **Check before composing any confirmation**; a refused write must never be announced as done |
| `src/renderer/lib/notebookTemplates.ts` | **All notebook templates + the shared grounding frame.** Never inline a prompt in a component |
| `src/renderer/lib/browserDocGenerator.ts` | Real PDF/DOCX/XLSX bytes from Markdown (`renderDocumentBytes`) |
| `src/renderer/lib/autonomousAgent/observationLayer.ts` | Observe all registers, urgency scoring, health trend |
| `src/renderer/lib/autonomousAgent/planningLayer.ts` | Cloud+local prompts, tool list, cloud-escalation resolvers. **Discards the whole plan on the first non-whitelisted step** — never name a tool here that `AUTONOMOUS_TOOL_WHITELIST` lacks |
| `src/renderer/lib/autonomousAgent/executionLayer.ts` | Rate limiting, approval gate, `isWithinCycle` |
| `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` | Loop, self-trigger suppression, reactive subscriptions |
| `src/renderer/lib/autonomousAgent/reportingLayer.ts` | Action log (1000-row cap), daily digest / morning brief, and **whether the user is told at all**: `isSignificantAction` names the READS so a new write narrates by default — the old allowlist made every procurement/coordination write silent |
| `src/renderer/lib/autonomousAgent/alertQuality.ts` | Quality/dedup gate for a model-authored alert message — channel-agnostic, feeds `atlasMessenger.ts` |
| `src/renderer/lib/autonomousAgent/atlasMessenger.ts` | **The one place Atlas decides how a message reaches the user** — chat / OS toast / Telegram by presence. Every outbound alert-class message goes through `deliverAtlasMessage()` |
| `src/renderer/lib/presence.ts` | Pure `resolvePresence()` — `'atDesk' \| 'nearby' \| 'away'` from a setting + focus + activity. No IPC |
| `src/renderer/lib/autonomousAgent/presenceTracking.ts` | Real focus/activity signals feeding `presence.ts`; owns the forced-Away-reverts-on-activity side effect |
| `src/renderer/lib/autonomousAgent/osToast.ts` | Native Windows toast for the 'nearby' presence tier only — never 'away' (privacy) |
| `src/renderer/store/useAtlasProactiveStore.ts` | Live-append + unread badge for a message Atlas posts unprompted into the chat panel |
| `src/renderer/lib/atlasMemory.ts` | Memory extraction, loading, prompt formatting |
| `src/renderer/lib/registerChainService.ts` | Inter-register chain rules |
| `src/renderer/lib/coordination/` | RAG (`trafficLight.ts`), `heatmap.ts`, `interfaceTemplates.ts`, `meetingSync.ts` |
| `src/renderer/lib/procurement/trafficLight.ts` | Bid-validity traffic light |
| `src/renderer/store/useAiSettingsStore.ts` | Zustand — AI provider, models, keys, migrations |
| `src/renderer/components/layout/navItems.ts` | **Single source of truth for nav** (`NAV_ITEMS`) — imported by `Header.tsx`, `Layout.tsx` **and `smartRouter.checkNavigationIntent`**. Add nav items HERE only; every href needs an App.tsx route |
| `src/renderer/lib/smartRouter.ts` | Fast-path/CRUD routing. `checkNavigationIntent` derives its patterns from `NAV_ITEMS` + `NAV_ALIASES` (Icelandic included) — never hand-list routes here again |
| `src/renderer/pages/ProjectDetail.tsx` | 19 project tabs, all register embeds |
| `src/renderer/components/dashboard/AutonomousAgentPanel.tsx` | Approval panel (renders `ApprovalCard` per pending request), Telegram polling |
| `src/renderer/components/ai/ApprovalCard.tsx` | Approve/reject for ONE **bound, one-shot** request. Every card is a write, so edit-before-approve is retired (v3.79.36). Shared verbatim between the dashboard and an inline chat bubble |
| `src/renderer/components/ai/PresenceToggle.tsx` | Header quick-toggle for `userPresence` — writes straight to the settings store, no draft/save step |
| `src/renderer/components/changeorder/ChangeNotificationDocx.ts` | Tilkynning → editable .docx (hours col must be a plain number) |
| `src-tauri/src/commands/` | 8 domain modules — see `src-tauri/CLAUDE.md` |
| `src-tauri/src/database.rs` | Schema migrations v1–v24 |
| `src-tauri/src/main.rs` | `generate_handler![]` — must register every new command |
| `src-tauri/src/telegram_bot.rs` | Bot polling, two-way approval callbacks, `/status` + `/projects` read path |
| `.e2e-tauri/smoke.mjs` | Native WebView2 end-to-end harness (`npm run test:e2e:tauri`) |
| `docs/APP_STATUS.md`, `docs/BUILD_STATUS.md` | Feature matrix / build changelog. **Large + lag the code — grep, don't cat** |

---

### Project lifecycle — Active / Frozen / Closed (3.66.0)

Every Atlas capability in this release is gated on ONE question the application now answers in
software: **may Atlas manage this project?** Archived/completed projects were already excluded from
six hand-rolled filters that agreed by coincidence; nothing in the app could express "leave this
live project alone", and nothing answered the question the release actually needs — may Atlas
CHANGE it, autonomously, right now.

- **A new column, deliberately, not a reinterpretation of `status`.** `status` is the milestone the
  user set (`planning | active | on_hold | completed | archived | cancelled`); `lifecycle` is an
  instruction about authority (`active | frozen | closed`). Schema **v38** adds
  `lifecycle TEXT NOT NULL DEFAULT 'active'` plus `lifecycle_changed_at / _by / _note` and
  `idx_projects_lifecycle`. Collapsing the two would have silently switched Atlas off for every
  existing `on_hold` project — a behaviour change nobody asked for — which is why `on_hold` is NOT
  terminal while `completed`/`archived`/`cancelled` are.
- **Every existing project becomes Active.** The column default IS the migration's contract: a
  project managed yesterday is managed today. A NULL is rejected by the schema; an empty or
  unrecognised value is normalised to `active` by the migration and read as `active` by the policy.
- **Authority is the AND of the two axes**, derived in one place
  ([`projectLifecycle.ts`](src/renderer/lib/projectLifecycle.ts)):
  `isManageableProject(p) = lifecycle === 'active' && !isTerminalProjectStatus(p.status)`. That is the
  single replacement for the six duplicated filters, and it is what `observeAllProjects`, the
  per-project loop, the digest, the morning brief, `Today's Plan` and `list_projects` all now ask.
- **Unknown is Active.** The fail-safe direction matches `taskStatus.ts`/`riskStatus.ts`: losing a
  project off Atlas's board is worse than managing one extra, so a typo written straight into the
  column cannot silently disable management.
- **A Frozen or Closed project is fully READABLE.** `canRead` is true in every state — registers,
  correspondence, history, `list_*`, and search all still work. Only mutation, proposals and
  Missions are refused.

**Lifecycle authority is application-enforced at every chokepoint, and re-read at side-effect
time.** Nothing trusts a lifecycle captured at the start of an operation:

- [`projectAuthority.ts`](src/renderer/lib/projectAuthority.ts) reads the project row FRESH on every
  check — no cache, deliberately, because "the user froze it mid-turn" is exactly the race the
  release calls out. `project:get` is a primary-key read on a local SQLite file.
- `toolExecutor.execute()` gates every project-scoped WRITE before dispatch (reads are never gated),
  and `resolveRegisterTarget` gates again on the ROW's project — because `update_rfi` addressed by
  subject carries no `projectId` at all.
- `AutonomousAgent.runLoopCycle` skips unmanageable projects per cycle, per project, and
  `observeAllProjects` filters the portfolio, so no urgency score from a frozen project can influence
  the plan.
- `intentRunner` DEFERS a Mission on a Frozen/Closed project rather than ending it — ending would be a
  permanent decision about a temporary state, and reactivating would find its Missions destroyed.
  Reminders still fire: a commitment the user asked for is not project management.
- `actionProposals.revalidateProposal` and `communications/proposals.revalidateCommunicationProposal`
  re-check at apply time, so **a proposal raised while Active cannot be applied after the project is
  frozen**. It EXPIRES with a truthful reason (history preserved), and the register is untouched.
- `reviveFrozenThreadAssociations`… does not exist, and must not: freezing never deletes a row, so
  thread memory, entity links and the ledger all survive intact.

**Evidence vs management — the distinction the design turns on.** Provider readers keep filing mail
for a Frozen/Closed project: association still runs, the ledger still records it, thread memory still
learns. What is withheld is ANALYSIS (`analyzePending` defers it, so no cloud call is spent) and every
downstream effect. The row stays `pending`, and reactivating the project drains it through the SAME
idempotent path — once, with no duplicates, because exactly-once lives on
`(provider, external_id)` and the proposal dedupe key, not on the lifecycle.

**The UI surfaces it honestly:** a `Frozen`/`Closed` badge (nothing for Active — a badge on
everything says nothing), a banner naming the Atlas consequence, four confirmed transitions
(Freeze / Close / Reactivate / Reopen) with an optional reason recorded in the audit trio, and a
lifecycle filter plus search on the projects list so a closed project stays findable rather than
hidden.

### Semantic entity grounding — the email that never says "RFI-031" (3.66.0)

`collectEntityCandidates` admitted a row only when the message LITERALLY contained its reference or
its full title. Sound, and useless: the ordinary construction email is about a live question without
naming it. The canonical case — RFI-031 *"Foundation detail clarification"*, question *"Confirm
reinforcement arrangement around lift pit"*, answered by *"We checked the lift pit detail … no
additional bars are required"* — produced an EMPTY candidate list, so the model correctly reported
information only and the answer sitting in the mailbox was unreachable.

- **The chain, and each part keeps its job:**
  `known project → thread memory → bounded candidate retrieval → model reasoning → evidence
  validation → authority`. Retrieval PROPOSES; the model INTERPRETS; `findings.ts` VALIDATES that the
  chosen id came from the list and that the quote is really in the message; `projectAuthority` decides
  whether anything may become a proposal. The canonical-id guarantee is untouched: every candidate is
  a real row of the ONE project the association engine already trusted, so the model still cannot name
  a row that does not exist or that belongs to another project.
- **[`candidateRanking.ts`](src/renderer/lib/communications/candidateRanking.ts)** is pure,
  deterministic and LEXICAL — deliberately not embeddings. The app's vector store is a DOCUMENT index
  (`chunk_embeddings`, written by the ingest worker); there is no persisted vector for a register row,
  and building one would mean a second index to keep in step with every write. The signal that
  discriminates here is lexical: a PM writes "lift pit" and the RFI question says "lift pit".
- **Admission is a RULE, not arithmetic.** A row is offered when the message NAMES it (exact
  identifier or full label), when thread memory connects it, or when at least **two content words** are
  shared. One shared word is a coincidence — "required" appears in half of all construction email —
  and two is a subject. Scarce tokens are weighted higher, measured by document frequency over the
  project's own candidate set, computed fresh each call, so no corpus is maintained.
- **Icelandic inflection is handled** (`STEMMER_CHARS`): the register holds `Seinkun` while the email
  says `seinkað`; `steypa`/`steypu`/`steypt` are one word wearing four endings. Exact token equality
  silently missed every one of those, which is a failure that looks like "there is nothing".
- **Thread → entity memory is durable** (schema v25's `entity_links`, which this codebase built for
  exactly this) keyed `provider:threadId → rfi`. Written from VALIDATED findings only, never from the
  model's raw choices, and idempotent on the edge — so re-analysing a message adds nothing. A link is
  a PRIOR (`threadLinked: 6`, just clearing the floor) and NOT an override: a thread once grounded to
  the wrong row cannot out-rank the row this message is demonstrably about. Freezing or closing a
  project does not destroy these edges; historical evidence stays evidence.
- **A SHORTLIST, never a dump** — a handful across all four registers with a per-type cap, and an
  empty result stays empty. A ranker that always returns something teaches the model that every
  message is about something.
- **`EntityRelation` says HOW the message stands to the row** — `related | informs | answers |
  modifies | contradicts | supersedes` — which is a different question from `FindingKind` ("what update
  would this be"). `related`/`informs`/`contradicts`/`supersedes` never become an update, whatever
  kind the model named: "we'll answer tomorrow" is not an answer, and a retraction needs a person to
  decide. The relation gate applies only where there IS an entity to relate to — a creation
  (`new_action`, `risk_signal`) has no candidate row and asking it would silently drop the findings
  that add new work.
- **Tentative language survives** (`containsHedging` in `findings.ts`). Real correspondence hedges
  constantly and the hedge is load-bearing: "við stefnum á föstudag", "ætti að vera tilbúið",
  "líklega", "að því gefnu að", "expect", "should be". If the excerpt the model ITSELF chose contains
  hedging wording, `confirmed` is downgraded to `likely` — one-directional, because the model's own
  hesitancy is information too. A hedged statement read as a fact is the worst mistake available here.

### The mailbox is now searchable — `search_communications` (3.66.0)

Atlas's recent-mail sensing could say what had arrived; it could not answer "find the email Arkís sent
me about the lift pit last month". `communication_search` is a bounded, READ-ONLY query over the same
`communications` table the watchers write and the evidence dialog opens — one communication truth, so
a message found by search is the same row that gets analysed, cited and inspected. There is no second
index and no second representation.

- Criteria: free text (subject/body/sender), sender, subject, project, thread, kind, a date range and
  a bounded limit, applied conjunctively with a total ordering `(timestamp DESC, id DESC)` so a tie
  group cannot split. `LIKE` wildcards in the query are escaped with an explicit `ESCAPE '\'` — an
  escaped `_` sent without one is how `atlas_proposal_list`'s prefix lookup silently matched nothing.
- **Nothing here mutates, analyses or re-reads the provider.** Interpreting a found message stays
  where it always was: `review_communications` and the background cycle. Each result carries its
  `[id:…]`, its stored analysis marked as *Atlas read it as*, and the body verbatim — so the answer can
  stay faithful to the words rather than to a paraphrase. Searching does NOT analyse: the output says
  so.
- An unusable date is REFUSED rather than dropped — a search that quietly widens to all time answers a
  different question. A provider failure is reported as a failure, never as "nothing matched".

### Freshness is stated as recorded fact (3.66.0; corrected 3.67.1)

"Check my email now" must always read; "what's new?" may answer from the record; "did anything arrive
since 11:00?" needs coverage that actually REACHES 11:00. The model can only be honest about
staleness if it is TOLD the facts, and "I checked and there is nothing new" is the sentence a PM acts on.

- **What actually runs:** the situation block (`assistantSituation.freshnessLine`) states, per sense,
  "never read yet", "last read N min ago", or "the last read attempt failed N min ago (reason)", plus
  any incomplete catch-up. **A failed read is therefore never presented as "nothing new"** — the model
  is told the read failed, and `review_communications` / `fetch_inbox` remain the explicit way to read.
- **3.67.1 correction:** 3.66.0 also shipped `communications/freshness.ts` (`decideFreshness`,
  `classifyFreshnessIntent`, `INTERACTIVE_FRESHNESS_TTL_MS`) and documented it here as the mechanism.
  **Nothing in the app ever imported it** — only its own test. It was deleted rather than wired:
  wiring it would have added automatic mailbox reads to chat turns, which is new behaviour, not
  hardening. If automatic refresh is wanted, it is a feature with its own design review.

### "Since we last spoke" is durable state (3.66.0)

Not a timestamp sentence in the prompt: that survives no restart, cannot be scoped, and makes the
model the authority on what the user has seen.
[`briefingWatermark.ts`](src/renderer/lib/communications/briefingWatermark.ts) stores a monotonic
`(at, id)` mark per scope — global and per project — in `app_state`, so it is in the database, in the
backup, and survives a reinstall.

- **3.67.1: until this release nothing called `commitBriefing()`**, so the boundary never moved and
  every briefing measured from "never briefed". It is now committed by the chat turn — only when the
  message asked for the news (`isBriefingRequest`) and the answer reached the user — with the mark of
  exactly what that turn's block SHOWED (`commitDeliveredBriefing`). Guard: `briefingDelivery.test.ts`.
- **It advances on DELIVERY, never on analysis.** `commitBriefing()` is a separate call the caller
  makes only after the text reached the user; a watermark moved by background work would silently
  swallow items the user never saw, which is the worst failure this feature could have.
- **Ties break on ID, not the timestamp.** Several messages at one instant is the ordinary case (a
  digest hour, a meeting burst), and a timestamp-only boundary either re-shows the group for ever or
  drops it for ever.
- **Scopes do not overwrite each other** — a project-scoped briefing must not advance the portfolio
  mark, or asking about one project would hide everything else.
- The block renders as RECORDED FACT ("3 new message(s)" since the briefing delivered 2 h ago) and
  says outright when no briefing has ever been delivered, so "since we last spoke" has no answer yet
  rather than pretending everything is new.

### OpenRouter model discovery — the tail of the alphabet (3.66.0)

**The root cause, measured against the live catalogue on 2026-09-23:** `/api/v1/models` returns **455**
models, and `z-ai/glm-5.3-flash` sorts at **index 450**. The picker windowed the list at
`DEFAULT_VISIBLE = 300` and said nothing, so a user who opened the dropdown and SCROLLED could never
reach a single Z.ai model — GLM was 150 models down, off the bottom, with no indication anything had
been withheld. (Typing in the search box above the dropdown always worked; scrolling is what users do.)

- **The window is disclosed.** `browseCatalog` returns `{ visible, matched, total, truncated }` and the
  picker says "Showing 300 of 455 models — type to search the rest." A silent truncation is what made
  a present model look absent.
- **Provider-side search**, so a model introduced upstream today does not need an Atlas release
  tomorrow: `searchCloudCatalog` asks OpenRouter's own `?q=` index, merges the hits into the cache
  (additive — a search never shrinks the picker) and is guarded by a monotonic sequence so a slow reply
  to an earlier keystroke cannot overwrite a later one. It runs only when the local list cannot answer.
- **Matching is token-normalised on both sides** — display name, id, author and the provider's
  `canonical_slug` — so `GLM`, `GLM 5.3`, `GLM 5.3 Flash`, `glm-5.3-flash`, `z-ai/glm-5.3-flash` and
  `zai` all find the pinned model. Dots stay significant one tier up so `5.3` is never read as `53`.
- **LIVE capability metadata, never a local table.** `supported_parameters` decides `toolCalling`; a
  model the provider says cannot call tools is MARKED ("no tool calling"), never hidden — silently
  dropping a model on an outdated local assumption is the class of bug this release exists to fix.
  `null` means the provider stated nothing, which is not `false`.
- Regression coverage lives in `cloudProviders.test.ts`: the real canonical slug, all five query
  forms, the 401-model window case, canonical-slug search, malformed entries, an empty result, an API
  failure, refresh-after-cache and the stale-response guard — and it asserts the old
  `matches.slice(0, 300)` really did exclude GLM, so the test cannot go vacuous.

### One Settings toggle, not two (3.66.0)

**Virkja sjálfvirkan umboðsmann** was a bespoke `<button>` with `bg-primary`/`bg-muted` and a
`translate-x-4` thumb, sitting directly beside real Radix `Switch`es — five copies of it, in two
cards. It differed in track size (h-5 w-9 vs h-6 w-11), thumb size and travel, and — the part that is
not cosmetic — accessibility: a plain `<button>` announces as a button, never as a switch, exposes no
checked state to a screen reader, has no focus ring, and has no label association.

[`SettingsToggleRow`](src/renderer/components/settings/SettingsToggleRow.tsx) is one row: label,
optional description, children, and `ui/switch`. All five now use it, so the dimensions, states,
hover, keyboard focus, disabled state and `role="switch"`/`aria-checked`/`<label htmlFor>` semantics
are the primitive's rather than five copies' — and fixing "the one toggle the user noticed" would have
left four to drift again, which is how it got that way.

---

## 3.66.1 — the corrective pass: reproduce in the BUILT app, then fix the source of truth

3.66.0's own notes claimed the OpenRouter search was fixed. It was not, and the reason matters:
**the fix had only ever been proved in helper tests.** `searchCatalog()` was correct — the live
catalogue was fetched, `z-ai/glm-5.3-flash` was in it, and the pure function matched every spelling
of it. The user, at the keyboard, could not find GLM, and the price of the model they finally
selected read **"Verð ekki tiltækt"**. So this pass began by driving the REAL WebView2 application
through WebDriver and typing into the REAL controls
(`.e2e-tauri/settings-model-picker.mjs`), and only then opened the code.

### What the built app actually did (measured, not inferred)

Typing into the *filter field above the dropdown* worked — every one of `glm`, `GLM 5.3 Flash`,
`glm-5.3-flash` narrowed the list to GLM models **with the provider's price attached**. The defect
was in the other three things the section offered:

1. **The picker itself could not be typed into.** It was a Radix `Select`, whose typeahead only
   jumps to an item whose text *starts with* the keystrokes. Across 457 models, typing `glm` moves
   the highlight and filters nothing — which a user reads as "GLM is not offered".
2. **A second, unlabelled text field silently fabricated a model.** `or type a model id…` was a
   controlled input bound straight to the store's model id, so every keystroke BECAME the selected
   model. Typing `glm` there produced a catalogue entry called **`glm`** with no metadata; pasting
   `z-ai/glm-5.3-flash` produced the right *label* (from the known-model map) and the same
   **"Pricing unavailable"** — because the row was rebuilt from the id alone.
3. **The selected model lost its price whenever it fell outside the filtered list.** The
   "keep a saved model selectable" fallback re-created the current model as
   `{ id, label, promptPerM: null }`, so *any* search query made an already-priced selection read as
   unpriced. That is the exact "Verð ekki tiltækt" the user reported, on a model OpenRouter prices
   at $0.15/M in / $0.50/M out.

None of this was the 300-model window. The window was real (`z-ai/*` sorts past index 400, which is
why scrolling never reached it) but the *search corpus was already the whole catalogue* — 3.66.0's
own fix — and the failures lived in the interaction, not the corpus. **The lesson: a pure function
passing is not a feature working. Drive the built app.**

### The fix

- **[`cloudModelCatalog.ts`](src/renderer/lib/cloudModelCatalog.ts) is ONE canonical model
  representation**, used by browse, local search, provider search, saved settings, restart
  hydration, price display and the model test: `id`, `label`, `author`, `free`,
  `promptPerM`/`completionPerM` (both directions, USD/1M), `contextLength`, modalities,
  `toolCalling` (live `supported_parameters`, `null` = the provider stated nothing),
  `canonicalSlug`, and `metadataSource` (`provider` | `known` | `selected`).
  **`metadataSource` is what makes an honest price possible**: a row that was never hydrated says
  so, and only a row whose provider record carried no usable price is described that way. Four
  states are kept apart — `0` (free), `null` (nothing stated), missing (not hydrated), invalid
  (unparseable) — and `formatPricePerMillion` preserves significant digits rather than rounding
  `$0.0625` up to `$0.063`. No `Intl`, for the `dateFormat.ts`/`currencyFormat.ts` reason.
- **Search first, limit for rendering afterwards.** `rankCatalogMatches` scores the WHOLE
  catalogue in tiers (exact id → exact label → raw substring → normalised phrase → author →
  all-tokens → token prefixes → squashed), and `browseCatalog` applies the display window to the
  RESULT. Separators and case collapse on both sides; **version dots do not** (`5.3` ≠ `53`), and
  the squashed tier is length-gated at 4 so `g.l.m` does not match GLM.
- **`ModelPicker.tsx` replaces the three stacked fields** with one labelled combobox
  (Popover + cmdk `Command`, `shouldFilter={false}` so the ONE search implementation owns
  matching): a search input *inside* the dropdown, keyboard navigation, **"Show more"** so the
  entire catalogue is reachable without knowing what to type, and a metadata card showing the
  provider's own input/output price, context and tool support. The raw id field moved behind an
  **"Enter a model id manually"** disclosure, where typing an id can no longer masquerade as a
  catalogue entry.
- **Hydration**: a saved model that is not in the cache is resolved through the provider's own
  search (`hydrateModelFromProvider`), merged into the catalogue, and rendered with its real price;
  only a genuine provider miss leaves the row marked un-hydrated.
- **Cache semantics are unchanged and still additive**: TTL, manual refresh, last-good retained on
  failure, a provider search merges and never shrinks the list, and a stale reply cannot replace a
  newer query (monotonic sequence, tested).
- Guards: `modelPicker.test.tsx` (18 cases — a 420-model fixture with every `z-ai/*` entry past
  position 300, all eight query forms, both prices, show-more, provider-search-only-when-needed,
  stale-reply rejection, restart hydration) and the native
  `.e2e-tauri/settings-model-picker.mjs`, which types character by character into the final binary.

### Provider-backed mailbox search — the ledger is not the mailbox

`search_communications` could only ever answer "what does Atlas already know?". *"Find the email
Arkís sent me about the drainage issue three months ago"* is exactly the mail that was never
ingested, so the honest-looking **"nothing matched"** was indistinguishable from "there is no such
email" — the most misleading answer available.

- The ledger is still searched FIRST. When it cannot answer, the search becomes a **bounded
  provider read**: `scripts/outlook_inbox.ps1` gained `-SearchText`/`-FromText`/`-SubjectText`
  (every whitespace-separated word must appear, ordinal case-insensitive), threaded through
  `outlook_fetch_inbox` → `fetchInboxBatch` → **`communications/providerSearch.ts`** (deleted in 3.67.0 and replaced by [`assistant/progressiveSearch.ts`](src/renderer/lib/assistant/progressiveSearch.ts), which widens the window and separates the clues).
- **One reader, one ledger, one identity.** Found messages go through the SAME
  `ingestInboxMessages`, so the same `(provider, externalId)` exactly-once rule applies: a message
  found by search and later seen by the ordinary poll is ONE row, repeated searches create nothing,
  and the result is read back from `communications` by id — the canonical row the evidence dialog
  opens and a proposal cites.
- **The sync cursor is not touched.** A search proves nothing about coverage; the coverage
  invariant belongs to the catch-up state machine alone.
- **Nothing is interpreted**, and the answer says so: "READ ONLY and NOT yet interpreted … no
  project register was touched. Nothing was changed." A failed read is reported as a failed read,
  never as an absence.
- Guards: `outlookReader.test.ts` drives the real script's filters through `-FixturePath`, and
  `communicationIntelligence.e2e.test.ts` E2E-18/19 prove find → ingest once → repeat → the later
  poll still sees one row, with the source text intact.

### Chat → source: "Skoða heimild"

An answer that cited `[id:…]` could not be checked from the conversation — the evidence dialog was
reachable from the proposal cards and the communications panel, and nowhere else.
[`AtlasSourceLinks.tsx`](src/renderer/components/ai/AtlasSourceLinks.tsx) extracts the id contract,
asks the ONE ledger whether each id **is** a communication (a task id resolves to nothing and
renders nothing — the shape of the string is not trusted), and opens the EXISTING
`CommunicationDetailDialog`. Labels are subjects, never raw ids; lookups are cached per session;
nothing is rewritten, added to the prose, or invented. Mounted in both chat surfaces. Guard:
`atlasSourceLinks.test.tsx`.

### An unknown lifecycle FAILS CLOSED (reversed from 3.66.0)

3.66.0 mapped an unrecognised `lifecycle` value to **Active**, by analogy with `taskStatus.ts`
("losing a project off Atlas's board is worse than managing one extra"). The analogy is wrong on an
**authority boundary**: an unknown value cannot be shown to mean "the user authorised Atlas to
manage this project", so it must not grant that authority. A permissive default is the direction
that corrupts records.

- `projectLifecycle.ts` now separates `parseProjectLifecycle` (strict, `null` on anything else)
  from `lifecycleOf`, which returns `'unknown'` for a present-but-unrecognised value.
  **`null`/`''` still read as Active** — that is the NOT NULL DEFAULT and the v38 migration's own
  contract for a legacy row, not a guess.
- `projectAuthority()` groups `unknown` with frozen/closed for every permission and differs only in
  the reason, so a new permission cannot accidentally be granted to an unrecognised state.
  `canRead` stays true everywhere: the project remains readable, listed, filterable (a dedicated
  **"Unknown state"** filter and a warning badge + banner), and *never managed*.
- A diagnostic is logged once per offending row per session (`[ProjectLifecycle] Unrecognised
  lifecycle value …`) from both the write gate and `list_projects`, because the alternative is
  "Atlas silently stopped managing Ölgerðin".
- Guards: `projectLifecycle.test.ts` (fail-closed vocabulary + diagnostic) and
  `projectLifecycleAuthority.test.ts`, which injects `lifecycle: 'froze'` at the row the adapter
  hands the app and proves every path refuses — write by id, write by name, create scoped through
  the execution context — while reads and listings still work.
- The NATIVE harness injects the same value at the true persistence layer (a restore of a
  hand-edited backup, i.e. how such a value can actually enter) and asserts the app refuses to
  manage the project.

### Lifecycle-deferred evidence is reported as DEFERRED

`reviewNow` counted a Frozen/Closed project's held-back evidence in the same `deferred` number as a
not-yet-started meeting, and narrated both as *"future meeting(s) left until they start"* — so a
deliberately deferred item read as unexplained unfinished work, with nowhere to look. The pipeline
now tracks `deferredLifecycle` + `deferredLifecycleProjectIds` separately, and the review names the
projects and states outright that the evidence is stored, will be interpreted on reactivation, and
that this is not a failure. Guards: `reviewNow.test.ts`, E2E-15.

### The backup drill now exports a real file

Every backup test passed while the artifact the user actually gets was never proved to restore —
3.66.0's notes recorded exactly that gap ("the exported-backup half was skipped"), and the drill's
JSON arm needed a file nobody produced. `backup::write_backup_file` is now the ONE production
writer (`.part` → `sync_all` → rename) that `export_backup` calls, and a third ignored drill runs
the whole path against a **copy** of the real database:

> `collect` → `write_backup_file` → **read the JSON back off disk** → restore into a fresh migrated
> database → per-table parity, `projects.lifecycle` distribution, register status distributions,
> communications/proposals/entity_links/activity counts, idempotent second restore, **zero rejected
> rows**, and the source copy byte-identical afterwards.

```bash
GNN_DRILL_DB=/path/to/copy.db cargo test backup::restore_drill -- --ignored --nocapture --test-threads=1
```

### A partial list must never pass as the catalogue — found *after* the fix, by the acceptance run

The first native acceptance run of 3.66.1 typed every query correctly, selected GLM 5.3 Flash
with its real price, and then failed one assertion: **after leaving Settings and coming back, the
model section showed "6 available"** instead of 458, the selected row fell back to a placeholder,
and that placeholder claimed *"The provider published no usable pricing for this model"* about a
model OpenRouter prices — the very sentence this release exists to delete, in a new disguise.

One layer below the picker:

- The picker hydrates a saved model **as soon as it mounts**, before the catalogue arrives. That
  search hit OpenRouter's `?q=z-ai/glm-5.3-flash` and wrote a 5-entry cache entry **stamped
  `Date.now()`** — i.e. a partial list claiming to be a fresh full catalogue.
- The ordinary fetch that followed took the "cache is fresh" shortcut (no TTL check can tell the
  difference) and returned those five models as everything the provider offers, for ten minutes.

`CacheEntry.partial` fixes it: a search result may still be MERGED (additive, never shrinking), but
it can never satisfy the freshness window, and an entry seeded by a search keeps `at = 0` unless a
real catalogue read gave it one. `modelCatalogCache.test.ts` pins the exact sequence — and the
"cold-cache search then ordinary fetch" case **failed with `expected 5 to be greater than 400`**
before the fix, which is how the cause was confirmed rather than guessed.

The placeholder was lying for the same reason in a second direction: `PriceRow` treated every
non-`selected` row as a provider record. Only `metadataSource === 'provider'` may say "the provider
published no usable pricing"; `known` (our own small verified map) and `selected` are
**not hydrated yet**, and now say exactly that.

**The lesson, twice in one release: a green helper test proves the function, not the interaction —
and the acceptance run is the only thing that exercises the ORDER those functions run in.**

### Lint is green, not "green except"

The 15 ESLint errors 3.66.0 reported as pre-existing were real and are fixed (four `let`→`const`,
one unescaped entity, six `{}` types in a test, one generator stub that fails before yielding —
disabled with a comment that explains why the shape is the point). `npm run lint` exits 0 with
0 errors; the 2,226 warnings are the repository's standing `no-explicit-any` count and are not
suppressed. `npm run lint:ps1` stays clean: every PowerShell addition is ASCII.

### Every Settings switch had no id — the label pointed at nothing

The native acceptance harness asks the DOM for `role="switch"`, `aria-checked`, `data-state` AND
the id, rather than trusting the component's source — and the id came back **empty on all six
switches**. `ui/switch.tsx` destructured `id` out of props and then dropped it, so
`SettingsToggleRow`'s `<label htmlFor>` (added in 3.66.0, documented as the reason the shared row
is an accessibility improvement) associated with nothing: a click on the label did not toggle, and
a screen reader announced an unnamed switch. Forwarded now, with `settingsToggleRow.test.tsx`
asserting the id reaches the DOM and that the label resolves to the control. **The lesson is the
same one 3.66.0 learned about the picker: a shared component that LOOKS right is not a component
whose DOM is right.**

---

## 3.67.0 — assistant memory, relationship intelligence, and real Outlook retrieval

The release that made Atlas behave like a person who works on Gunnar's projects: it knows who
people are, remembers what shorthand means, searches its own record before the mailbox, keeps a
small working focus for the conversation, and remembers what is still unresolved — always with the
canonical evidence attached. **Memory sits ABOVE the canonical world, never beside it.**

### The real Outlook failure, reproduced and fixed

The live request was, verbatim:

> "Hekla Birna sendi mér email varðandi m-húsið og brunahólfun í kjallara. Hvað þarf ég að vita?"

The message existed, was in the Inbox, and was never found. Reproduced against the real mailbox
(read-only) before anything was written; **four independent causes**, each verified live:

1. **One shot.** The old handler ran exactly ONE criteria set over ONE window. A failed first
   search ended the turn — `search_communications` never even entered the follow-up loop, because
   the loop's trigger was a `list_*` tool name and `search_communications` does not start with it.
2. **Flattened clues.** Person + project + topic arrived as one string, and the reader requires
   every word (AND semantics). The mail's subject says **"RE: M-hús, brunahólfun í kjallara"** —
   "m-húsið" (what Gunnar types) is not in it, so one absent word emptied the search. Measured:
   `-SearchText "m-húsið brunahólfun í kjallara"` → 0; `-FromText "Hekla Birna" -SearchText
   "brunahólfun"` → the mail.
3. **A 90-day default window.** The mail was **126 days old**; nothing looked back far enough and
   the empty result was reported as complete. Measured: the same sender search over the default
   window → 0.
4. **A coverage gate that suppressed the provider read.** `search_communications` skipped the
   mailbox walk whenever `lastInboxSyncAt > sinceDate` — which is nearly always — and then said
   the record "already covers back to" a date LATER than the one asked about. With the date
   supplied ("Það var sent 20.5.2026") this is exactly what happened: Atlas told the user the
   mailbox had not been freshly searched, because it had not been.

Plus the scope limit: `GetDefaultFolder(6)` — Inbox only, no subfolders, no Archive.

### What replaced it

- **[`lib/assistant/`](src/renderer/lib/assistant/)** is the memory layer. It is NOT a second
  source of truth: no generic memory table, no vector store. Memory types are responsibilities:
  - **canonical world** — projects, contacts, registers, communications: still truth, queried
    directly; the context engine renders from it and never copies it.
  - **episodic** — derived at read time from `communications`, `atlas_activity`, proposals and
    the calendar; every episode keeps its source id.
  - **relationship** — canonical joins where they exist (`contact → project`, `thread → project`,
    `meeting → project`) and `entity_links` (v25) for derived edges; provenance on everything.
  - **working** — [`workingMemory.ts`](src/renderer/lib/assistant/workingMemory.ts): a small,
    conversation-scoped focus (project, person, topic, the communication under discussion,
    resolved entities) in `app_state` under `assistant_focus_v1:<conversationId>`, TTL 12 h,
    merged — never replaced — so "Þarf ég að svara henni?" does not re-search from zero.
  - **open loops** — `assistant_open_loops` (schema **v39**): unresolved obligations no register
    already represents. Created ONLY from findings that survived `findings.ts` AND earned no
    proposal (a proposal's row IS the obligation — no parallel task system), never from a hedged
    certainty below `likely`, and never without a source id and a verbatim excerpt.
  - **attention** — the existing briefing watermark, unchanged: a watermark advances on DELIVERY,
    never on analysis.
  - **procedural** — deterministic: tool contracts, `atlas_behaviour.md`, user-confirmed aliases.
    There is no self-modifying prompt memory.
- **One progressive search, deterministic widening** —
  [`progressiveSearch.ts`](src/renderer/lib/assistant/progressiveSearch.ts). Clues stay SEPARATE
  (person / topic / projectAlias / subject / entityRef / dateHint / window). The ledger is
  searched with each clue as its own criteria; when that is not enough the mailbox is walked in
  passes from most specific to broadest (person+topic → person → topic → alias → subject →
  reference → the same again across subfolders + Archive) across window tiers (hint ±1 day →
  ±1 week → 90 → 365 → 730 days), stopping as soon as the shortlist is strong. Bounded on every
  axis: 12 passes, 80 messages, 3 pages each, 12 000 scanned, 150 s wall clock — and reaching a
  bound is REPORTED, never silent.
- **Coverage is a fact, not an inference** — every result carries `providerRead`, `complete`,
  `incompleteReason`, pages, items scanned, the window and the folders walked, so "nothing
  matched" is only ever said over a search that reached its floor. A failed read is reported as a
  failed read.
- **The person, resolved** — [`identity.ts`](src/renderer/lib/assistant/identity.ts): an exact
  email address beats any name text; full-name match; then observed sender identities from the
  ledger. Two candidates are `ambiguous` and surfaced with distinguishing detail; an unknown
  address resolves to nothing. **It never invents an address.** Canonical contact membership is
  also joined into the association pipeline's signal set (`loadKnownContacts`) — a `contact`-tier
  signal that records "this probably concerns X" and is never an identification on its own, because
  people work on several projects at once (E2E-22 proves both halves).
- **The shorthand, understood** — `projectTextMatch.ts` gained the Icelandic definite-article
  fold (`húsið` → `hús`), so **"m-húsið" now matches "Menningarhús"** through the canonical
  engine itself, and "M-hús" in a subject always did. `assistant_alias` (v39) is only for
  shorthands the engine cannot derive; one alias maps to at most ONE project, and only a `user`
  confirmation may move an existing mapping (Rust-enforced). Observed aliases are learned only
  when ≥2 messages independently place the token on the same project.
- **The bounded assistant loop** — the chat's follow-up loop now triggers on STRUCTURED
  insufficiency (`metadata.insufficientEvidence`) as well as on listings; the EVIDENCE-RETURNING
  reads (`search_communications`, `list_open_loops`, `fetch_inbox`, `check_calendar`,
  `review_communications`, `list_communications`) also enter it, because a search that FOUND the
  message has not answered anything yet — the live acceptance produced the raw tool block as the
  reply until this was added. The loop is told exactly what "insufficient" means and what to try
  next, told to answer in prose rather than paste the tool output, and bounded by both an iteration
  cap and a 90-second budget. A failed first search is not the end of the turn.
- **The context engine** — [`contextEngine.ts`](src/renderer/lib/assistant/contextEngine.ts)
  assembles the smallest useful bundle (focus, project + lifecycle authority, people merged from
  canonical contacts and observed senders, aliases, open loops, recent correspondence POINTERS)
  and injects it into the prompt's volatile tail. Bounded (1 800 chars cloud / 700 local), cached
  20 s, degrades to '' rather than throwing.
- **`list_open_loops` / `resolve_open_loop` / `add_project_alias`** — the read and the two
  deliberate writes. Resolving a loop passes the SAME `blockMutationForProjectId` gate as every
  project write, so a Frozen/Closed project's loops are deferred, not managed.
- **Outlook scope** — `outlook_inbox.ps1` gained `-IncludeSubfolders` and `-IncludeArchive`
  (top-level "Archive" folders on any store; verified live against the machine's Online Archive).
  Deleted Items and Junk are siblings of the Inbox, so the walk cannot reach them. Paging was
  rewritten to merge per-folder buffers into ONE total order `(ms desc, entryId desc)` with the
  boundary tie group buffered whole — so a page break can never split a timestamp group across
  folders, and `outlookReader.test.ts` (100 at one timestamp, cross-process continuation) stays
  the gate.
- **Open-loop lifecycle** — `waiting_on` resolves when a LATER message in the SAME thread
  arrives from the party waited on (deterministic, evidence recorded); loops whose canonical row
  finishes resolve against the row; everything else needs a person. Nothing is ever closed
  because it "looks finished".

### The review pass that landed with it

A six-track review of the release's own diff (security, performance, business logic, deploy
safety, duplication, dead code) found seventeen issues; all were fixed in the same release:

- **Privacy.** A test fixture carried the live mailbox's real address (and the real patronymic in
  three files). Fixtures are now synthetic; the live identity is not in tracked source, and the
  acceptance harness keeps it only in its temp report.
- **`resolve_open_loop` was invisible to `writePredicate`.** A state-changing verb with no write
  prefix slipped past the sandbox gate and the review-turn project-write gate; `resolve_` is now
  a recognised write, with the sandbox test extended.
- **Follow-up writes were invisible to `appliedTools`.** The loop now records `wasApplied()`, so a
  write performed while composing an answer can no longer be reported as fabricated.
- **Read-back by window instead of by identity.** `communication_search` gained an `externalIds`
  filter, so a message found in a 730-day window can never render as "not yet on the record"
  because newer rows filled the limit.
- **Observed aliases required the token.** `learnAliasFromEvidence` counted placements from every
  message the search returned; it now demands that at least two messages NAME the token, and the
  observed write passes the project's lifecycle authority.
- **A person's `deferred`/`blocked` loop state survives re-analysis.** The `lci-2` re-arm
  re-asserts every stored finding, so the refresh used to undo a deliberate hold.
- **The reference clue works.** `entityRef` is resolved to a matching label AND gets a ledger
  pass — before this it contributed nothing and queried nothing.
- **Waiting-loop names match by token, not substring.** "Jóhanna" no longer closes a wait on
  "Anna" (the substring rule did, and terminal loops never reopen).
- **Deliverable-linked loops reconcile.** They stayed open for ever after `delivered`.
- **One search policy.** The dead single-pass `communications/providerSearch.ts` was deleted
  rather than left beside the progressive search.
- **One strict ISO-day parser.** The search's hand-rolled parser accepted `2026-02-31` and
  silently searched from 3 March; `calendarSense.parseIsoDay` now serves both callers.
- **The time budget is enforced inside a pass**, not only between passes.
- **The focus is written only for a UNIQUE project**, so an ambiguous multi-project search does
  not hand the next twelve hours of follow-ups a project the user never settled on.
- **Waiting-loop resolution is cached per batch**, and reconciliation runs only for projects whose
  correspondence was analysed this run.
- **Two same-kind loops in one message stay two rows** (the dedupe key gained a short excerpt
  discriminator), so a summary can never disagree with its own quoted evidence.
- **Aliases obey lifecycle authority** like every other project-keyed write.
- **Dead surface removed:** `forgetAlias`/`resolveAliases`/`clearFocus`/`loadActiveLoops`/
  `__resetAssistantContextCache`/`OPEN_LOOP_STATES`, the barrel `index.ts`, and both unreachable
  delete commands; the open-loop STATE enum is now spread from its module instead of retyped.

### The acceptance, against the built application

[`.e2e-tauri/atlas-acceptance-mailbox.mjs`](.e2e-tauri/atlas-acceptance-mailbox.mjs) drives the
release binary against a COPY of the real database (real configuration, real encrypted provider
key; the copy's conversation history is **cleared** so the run is a true cold start) and the real
mailbox, read-only. The exact request, **no date given**: found on the **365-day tier** (9 pages /
~3 754 items scanned), stored once, focus written, and the answer closed with the
"það sem þú þarft að vita" synthesis (the decision, nothing required, the uncertainty, the risk of
treating it as formal approval). The four follow-ups reused the focus without duplicating anything,
and **no register was mutated by the whole sequence**. Measured: turn 1 53 s, the whole sequence
82 s.

### Guards added

`assistantIdentity` / `assistantProjectAliases` / `assistantOpenLoops` / `assistantWorkingMemory`
/ `assistantProgressiveSearch` (the Hekla request replayed end-to-end through the real strategy
with a provider mock that mirrors the reader's AND semantics) / `assistantContextEngine` /
`assistantTools` (tool wiring + lifecycle gate) / `communicationSearch` (the tool contract:
separate clues, whole-day date bounds, coverage honesty, citation), plus Rust
`commands::assistant_memory::tests` (idempotent migration, upsert dedupe, alias conflict rules) and
the ignored `migration_drill_real_database` (a COPY of the real database: v39 in place, every count
unchanged, both new tables present). `communicationIntelligence.e2e.test.ts` gained E2E-20/21/22
(loop creation with the hedge preserved, thread-reply resolution, no loop beside a proposal, and
contact membership as a signal).
The local directive reserve rose 19 500 → 22 000 with `DEFAULT_LOCAL_CONTEXT_CHARS` 21 500 →
24 000 in lockstep (persist v32 raises a stale stored budget) — the 2 000-char slack above the
reserve, which IS the RAG budget, is unchanged.

### What this release deliberately did NOT build

No generic vector memory (the relational model is more valuable), no second agent, no
model-owned authority: the model decides WHICH candidate answers the question; the application
decides whether a provider search is required, whether coverage is sufficient, whether a project
is manageable, whether a proposal is required, and whether an id is real. **Do not add a
"memory" table that flattens truth, evidence and decay into one rules set — that is how a memory
becomes a second source of truth.**

---

## 3.68.0 — the independent hardening pass: lifecycle that works, parked projects set aside, and Atlas made honest where it was not

An independent review of the whole application after the 3.65–3.67 Atlas work. Every defect below
was **reproduced first** (in the built app where it was user-facing) and every fix has a guard that
was proved to FAIL against the old code. The lesson that runs through all of it: **a function that
exists is not a feature that works — check that something reaches it, in the built app.**

### "Frysta verkefni" appeared and vanished — the lifecycle controls never worked

Reported live: choosing Frysta verkefni / Loka verkefni showed the change for a moment and then it
was gone. Reproduced in the release binary with a DOM MutationObserver: the confirmation dialog
**mounted at +60 ms and unmounted at +235 ms**, and `project_lifecycle_set` was never called.

- **Root cause:** `LifecycleConfirmDialog` was rendered INSIDE `ProjectLifecycleMenuItems`, i.e.
  inside `DropdownMenuContent`. Selecting a Radix menu item closes the menu; a closed menu UNMOUNTS
  its content (after the ~150 ms exit animation) — taking the dialog and the state that opened it
  with it. Nothing was written, so nothing "reverted": the write never happened. Inside a
  `ProjectCard` there was a second defect: React events bubble through the component tree, so a
  click inside the portalled dialog would also have reached the card's own `onClick` and navigated.
- **Why every gate was green:** `smoke.mjs` drove lifecycle through `invoke('project_lifecycle_set')`
  and never clicked the menu. It proved the Rust write and nothing about the control.
- **Fix:** the menu only REQUESTS (`ProjectLifecycleMenuItems({ onSelect })`); the owner renders
  `ProjectLifecycleDialog` as a SIBLING of the `DropdownMenu` (and outside the `<Card>`), the pattern
  the card's Edit/Delete dialogs already used. The dialog reads back the canonical row the command
  returns and only toasts success when it holds the target; a refused or failed change stays open
  with the reason.
- **Two more ways a dialog could vanish, fixed with it:** `Projects.tsx` set `loading = true` on
  every `DATA_CHANGED` refresh (which the autonomous loop emits on its own), replacing the list with
  a spinner and unmounting every card and its open dialog — now a first-paint gate, like
  `ProjectDetail`. And `ProjectDetail.loadProjectData` had no stale-response guard, so a slow reply
  for project A could overwrite project B after a quick switch.
- **Guards:** `projectLifecycleControls.test.tsx` drives the real `ProjectCard` menu by keyboard and
  asserts the dialog outlives its menu, the one writer is called once with the right state, the card
  does not navigate, and a non-matching read-back is a failure (4 of 4 fail against 3.67.0); plus a
  SHAPE guard that no component rendered inside menu/popover content mounts a dialog, resolved
  through each file's own imports. **Native:** `.e2e-tauri/lifecycle-ui.mjs` — every transition
  through the real controls, persistence across navigation, project switch, reload and a process
  restart, Atlas refused on Frozen and Closed (reads still work), and exactly one write after reopen.

### Frozen and Closed projects are set aside from the everyday views (requested)

"When a project is frozen or closed the user isn't looking at those projects and data." Freezing
used to change only what ATLAS did — a closed job's overdue tasks kept lighting the dashboard and
every register.

- **One rule, [`lib/projectVisibility.ts`](src/renderer/lib/projectVisibility.ts)**, deliberately a
  DISPLAY rule separate from the authority rule: only `frozen` and `closed` are parked. An UNKNOWN
  lifecycle is **not** hidden (authority fails closed on it, but a typo must not make a project's
  work vanish), and a finished STATUS keeps its own existing filters.
- **Nothing is removed, only set aside:** one app-wide switch shows them again
  (`useProjectVisibilityStore.showParked`, a view preference persisted in the browser); picking a
  parked project explicitly in a page's filter shows its rows; a project's own page always shows
  everything (embeds pass their project); rows with no project stay visible. Parked projects stay in
  every project dropdown, labelled "· Fryst" / "· Lokað" (`useProjectOptionLabel`).
- **Never silent:** `ParkedProjectsNotice` says how many rows were set aside and offers "Sýna þær".
- **Applied to:** Tasks (including the right-hand Atlas panel, which the native harness caught still
  receiving the unfiltered list), all eight registers (rows AND every count/KPI/badge on the page,
  and CSV/print on Risks), Calendar (events, plotted tasks, meeting markers), Notes, Team, Capacity,
  the Dashboard and its PM briefing, register summary, finance, deliverables and health cards.
- **Proactive surfaces never count parked work, whatever the switch says** (`rowsOnLiveProjects`) —
  showing a project is a way to look at it, not permission to nag: the Morning Brief (`aiMonitor`,
  found by the native harness), its overdue/deadline alerts, `autopilotService` (whose stalled-
  project check flagged a FROZEN project as stalled — being quiet is the point of freezing), the
  startup RFI notification, `whats_next` (Today's Plan), the Atlas daily digest, and Atlas's own chat
  snapshot (parked projects stay LISTED with their state, their tasks leave the ambient summary
  unless it is the project on screen).
- **Reopen is where the state is shown:** the lifecycle banner carries "Virkja aftur" / "Opna
  aftur", opening the same confirmation as the menu. The Projects list follows a transitioned card
  into the view that now holds it instead of letting it vanish from "Active".
- Guard: `projectVisibility.test.tsx` (the rule, the notice, and a SHAPE guard naming every
  cross-project view and proactive surface); native 4b in `lifecycle-ui.mjs`.

### One write predicate, and seven mutators every gate read as reads

`claimCheck.isWriteTool` and `writePredicate.isWriteOperationName` had drifted in both directions
(the claim check knew `schedule_`, the sandbox did not; the sandbox knew `resolve_`/`send_`/
`rename_`/`unlink_`/folder writes, the claim check did not). There is now ONE predicate
(`claimCheck` delegates). Enumerating every gated tool found **seven** state-changing tools every
gate treated as reads: `analyze_and_create_tasks` (it writes task rows straight through
`task:create` — sandbox mode, the review-turn veto AND the Frozen/Closed gate all let it through),
`watch_for_event`, `schedule_reminder`, `undo_last`, `undo_operation`, and the `autonomous_*` goal
tools. They are named in `PREFIXLESS_WRITES`; `analyze_and_create_tasks`, `create_mission` and
`watch_for_event` also check lifecycle on the RESOLVED project in their own handlers (the central
gate covers register-named tools only). Guard: `sandboxEnforcement.test.ts` fails on any gated tool
that is neither a write nor a named read.

**The authority read fails closed.** `blockMutationForProjectId` treated a FAILED project read as
"no block". It now refuses with a retryable reason — "I could not read the project" does not show
the user authorised the write (the 3.66.1 reasoning, applied to no answer at all). A proposal that
expires on an unrecognised lifecycle now says so, instead of "archived, completed or cancelled"
(`lifecycleExpiryReason`). The dead `authorityForProjectId`/`loadProject` exports were removed.

### Privacy: a colleague's name, a real request and a real contact were in the shipped prompt

`atlas_behaviour.md` (sent to the cloud provider on EVERY chat turn) quoted the real request
"<colleague> sendi mér email varðandi m-húsið og brunahólfun í kjallara" and a real Arkís contact's
name; `toolSchemas.ts` sent the colleague's name and a `@verkis.is` address as a tool example. Both
now use synthetic examples. 32 tracked files were de-identified (fixtures, a real captured Autodesk
Forma digest with three real names — replaced SAME-LENGTH so its offset-sensitive assertions still
hold — docs and benchmark data). The real-mailbox harness is now `atlas-acceptance-mailbox.mjs` and
takes its request from `GNN_ACCEPT_REQUEST` / `GNN_ACCEPT_PERSON` / `GNN_ACCEPT_TOPIC`: the real
request is never committed. **The names remain in git history** (587020a, fe2f618, 30d88d5), already
pushed to the private remote; history was deliberately not rewritten. No key-shaped secret exists in
the tree or in any commit.

### Atlas memory and retrieval: six places the evidence could be wrong

- **Contacts → project membership was cached 30 minutes and never invalidated** (the invalidator
  had no production caller), so a person removed from a project kept "belonging" to it. The cache
  now drops on any contact/project/email-intel change, and the Contacts page — which emitted no
  change events at all — announces its writes. Guard: E2E-22b.
- **Working memory kept the previous person's message.** A search for a different person that found
  nothing MERGED over the old focus, so "Þarf ég að svara henni?" was answered from someone else's
  email. The person, topic and message pointer are now REPLACED by each search; the project still
  merges. Guard in `communicationSearch.test.ts`.
- **Aliases matched across word boundaries.** "fram húsinu" squashed to `framhus` and "mentioned"
  `m-húsið`, both for project resolution and as evidence for LEARNING an alias.
  `textMentionsAliasKey` requires a run of whole words. Guard in `assistantProjectAliases.test.ts`.
- **"Since we last spoke" never moved.** `commitBriefing()` had no production caller. The chat turn
  now commits it on delivery (see the 3.66.0 section's correction). Guard: `briefingDelivery.test.ts`.
- **An unknown RFI status resolved open loops** (the fail-open direction): reconciliation now
  resolves on answered/closed/rejected/cancelled only.
- **Mailbox search reported a partial walk as complete.** At the 12-pass cap a person+topic search
  stopped before the 730-day tier and the archive scope with no stop reason, so "nothing matched"
  read as "not in the mailbox" — and an existing test asserted that. The cap is 24 (a normal plan
  runs in full; the 150 s budget still bounds it), any cap reached is an incomplete search, and a
  search is complete only if the WIDEST window's passes read their scope to the end.
- `communications/freshness.ts` was dead (see the 3.66.0 correction) and was deleted.

### The chat showed fragments of the hidden action block

"Marking that done.\n```actio" — the stream withheld a partial fence only at the START of a reply,
so prose followed by an action block leaked the marker whenever a chunk boundary fell inside it.
`atlasRuntime/actionFence.ts` withholds a trailing partial fence wherever it falls and the stream
flushes it at the end. Guard: `actionFence.test.ts` — every split point of a real reply.

### Security

- **PowerShell argument binding.** Free-text search values (chosen by the model, which reads email)
  were passed as `-SearchText` `<value>`; with `-File`, a value starting with `-` is parsed as a
  parameter name, failing the read. They are now one argv element, `-SearchText:<value>`, which binds
  every value verbatim and can never bind another parameter — measured against 9 hostile values.
  Icelandic arrives intact either way. Guard in `outlookReader.test.ts`.
- **DeepSweep, rescanned reproducibly.** `scripts/deepsweep-scan.mjs` parses the installed
  extension's rules as DATA (acorn, never executed) and applies them to the union of candidate files:
  77 rules, **178 canonical findings, 0 requiring review** (80 scanner false positives, 77
  intentional, 10 test-only, 7 documentation, 4 dev tooling) plus 178 byte-identical duplicates from
  the agent worktree `.kilo/worktrees/perfect-mambo`. Eight are new since the 3.64.2 ledger; all eight
  were traced to source. Ledger: `docs/deepsweep-ledger-2026-09-24.csv`.

### Also fixed

Capacity used a hand-rolled terminal-status pair that missed `cancelled`; the register summary
hand-rolled RFI-open and submittal-overdue sets (legacy `open`/`pending` RFIs miscounted); the
finance and deliverables widgets read every project sequentially (now in parallel); the Projects page
counted archived tasks as overdue; two `#[allow(dead_code)]` Rust delete helpers kept "until a
caller exists" were removed.

### Found and NOT fixed (recorded)

- `aiMonitor` and `autopilotService` both raise overdue/deadline alerts — two proactive monitors
  doing one job. Both now follow the lifecycle rule; consolidating them is a design change.
- The Rust tree is not rustfmt-clean (754 hunks, all pre-existing); `cargo fmt` is not a gate.
- AGENTS.md / GEMINI.md were never "exact copies" of this file (their §0 differs); the header now says so.

### 3.68.1 — a reasoning model must be bounded, and a failure must name its cause

Found by the real-mailbox acceptance of the 3.68.0 build — once the harness recorded where each
turn's time went. (It used to scrape the WebView2 driver log, which flattens every logged object to
the word `Object`; it now wraps `console.log` in the page and keeps numeric fields only, plus every
model call from the AI-requests ledger.)

- **The configured model reasoned at MAXIMUM effort on every request.** `z-ai/glm-5.3-flash`
  publishes `reasoning: {mandatory: true, default_effort: "max"}` in OpenRouter's live catalogue, and
  nothing in the app said anything about reasoning. Measured: a trivial synthetic email spent 749 of
  792 completion tokens thinking (8.6 s); 5 of 10 real messages failed mail analysis at **exactly**
  the 900-token cap — twice each, because the retry was the identical request; chat streams spent
  the whole 4,096-token budget thinking, returned "no content" after 45–115 s and only then fell back
  to Gemini (which itself answered 503 at times). The same request at `effort: "low"`: 0.85 s,
  0 reasoning tokens. The documented default, Gemini 3.1 Flash-Lite, publishes
  `default_effort: "minimal"` — which is why no test and no earlier acceptance ever saw it.
- **`boundedReasoningEffort`** (`cloudModelCatalog.ts`) reads the LIVE per-model profile and asks a
  model that reasons by default for its **lowest published effort** — the cloud twin of the local
  `--reasoning-budget` rule ("a think block must be capped"). Two cases are deliberately untouched:
  a model that does **not** reason unless asked (sending any effort switches reasoning ON — on
  Anthropic it also collides with a small `max_tokens`), and a model already at its floor
  (Flash-Lite's requests stay byte-identical; asking it for `low` measured 114 reasoning tokens where
  its default spends none). OpenRouter maps an unlisted effort to the nearest one (measured).
  `enabled: false` is NOT an option on a mandatory model — it is a 400.
- **The request path never fetches.** `prewarmReasoningProfile` learns the configured model's
  profile where cloud services initialise; `reasoningEffortForRequest` only READS the cache (and
  waits ≤ 2.5 s for a prewarm already in flight). A request that reaches for the network implicitly
  is how an offline session — or a unit test — waits on a catalogue it never asked for. Every miss
  degrades to "send nothing", i.e. the old behaviour.
- **An omitted `tools` now means no tools.** `openRouterService.chat()` and both Gemini paths
  injected a hand-written 6-tool legacy list (`create_task`/`create_note`/`create_event`/
  `update_task`/`delete_task`/`show_result`) whenever a caller passed none — so mail analysis,
  the planner and both bounded Skills were offered write tools they must never call. The
  follow-up loop had already been fixed for exactly this (its comment said so) and the other ~20
  callers never were. Fixed at the default, and the two lists are deleted — they were the second,
  hand-written tool catalogue Invariant 1 forbids.
- **Mail analysis names its cause** — `cut off at the 900-token output limit` / `held no JSON
  object` / `not the expected JSON shape (<schema path>: <message>)`, counts and paths only — and a
  reply cut off at the limit is **not** retried with the identical request.
- **The real-data harnesses booted with the user's live Telegram credentials.** A copy of the real
  database carries the bot token, chat id and allowlist, and three harnesses booted it unchanged, so
  a test instance polled the REAL bot and could push to the user's phone whenever it resolved the
  user as away. No delivery was recorded in any run's Activity, but the exposure was real.
  `.e2e-tauri/neutralise-outbound.mjs` strips them from the COPY before boot, is shared by every
  real-copy harness, and refuses the live database path outright.
- **DeepSweep, the part the editor shows.** The extension's workspace sweep skips files over
  200 KiB, but the editor flags a file when it is opened — `agentController.ts` (221 KB) and
  `toolExecutor.ts` carried 22 findings the 3.68.0 ledger never listed (only a smaller worktree copy
  was under the gate). `scripts/deepsweep-scan.mjs` now scans them too as scope `editor-only`:
  **204 canonical findings (178 workspace + 26 editor-only), 0 requiring review.** The downloaded
  msedgedriver licence notices (1,323 matches, git-ignored) are counted as `THIRD-PARTY-DOWNLOAD`
  and not listed.
- **A harness race, not a product bug.** Part 24's "Commitments shows the response date" read the
  row during the panel's expand animation, when WebDriver's `getText()` omits the still-clipped
  second line. The row always rendered `Due 26.09.2026`; the assertion now waits for the settled
  row (and `smoke.mjs`'s Mission row got the same fix before it could go red).

Cheap-model evidence for Atlas, measured with this bound in place:
[ATLAS_CLOUD_BAKEOFF_2026-09-24.md](ATLAS_CLOUD_BAKEOFF_2026-09-24.md). It is NOT the 161-turn
benchmark, and the documented primary at the time (Gemini 3.1 Flash-Lite) was unchanged by it.

**Measured after the fix** (built 3.68.1, the same real-mailbox sequence, read-only, cold start):
the five-turn sequence went from 303–328 s to **141 s** (turn 1 68 s, of which 33 s is the Outlook
walk; follow-ups 7.7–33.9 s, previously 27–131 s); mail analysis from 5 of 10 failed to **0 of 10**
(output 99–469 tokens where every failure had stopped at exactly 900); no stream returned empty and
none fell back to Gemini. The slowest calls left are the provider's generation speed (18–30 s for
385–559 output tokens), not reasoning.

**Gates (3.68.1):** tsc 0 · 2,790 unit tests passed (5 skipped, 158 files) · Rust 163/163 (6 ignored)
· eslint 0 errors · `lint:ps1` 17 clean · native on the built binary: lifecycle 39/0, smoke 54/0,
Atlas 24 scenarios 213/0, model picker 35/0, working day 36/0, real mailbox 17/17.

---

## 3.69.0 — the Atlas project workspace: one assistant, one work product, one publishing path

The release the product was missing. Until now Atlas could READ everything and
WRITE registers, run the autonomous loop, search the mailbox — and could not
produce a project work product. "Biddu til framkvæmdaáætlun" became prose in
chat or a note, because the app had two homes for content and neither fit: a
Notebook source is something the app READS, and `notes` is a flat text blob
replaced whole on every save. There is now a third thing: a durable, STRUCTURED
artifact with revisions, provenance and a formal Verkís document at the end of
it. And the user never has to know which of the three they wanted.

**THE ROUTING INVARIANT.** The user describes an OUTCOME; the application
chooses the capability. `atlasRuntime/capability.ts` routes a request to one of
`answer_in_chat | review_source_material | create_artifact | edit_artifact |
publish_artifact | create_canonical_records | update_canonical_records |
search_project_knowledge`. Deterministic linguistics settle what a regex can
settle (a durable work-product noun, a publish phrase, structural editing
language, the artifact type); the model keeps the genuinely semantic part — the
CONTENT. The router EXECUTES NOTHING: its decision becomes a live-context
instruction ("this is a durable work product — create it with `create_artifact`,
do NOT ask which page"), a tool-subset signal and a surface hint.

What it must never do, and is tested against: ask "which page would you like?".
A question ABOUT a report stays an answer; "add a task" stays a canonical
create; an unclassifiable message does not guess. The UI surface is CONTEXT,
never authority — an open artifact resolves "edit this", and never authorises a
write to a different one.

**THE ARTIFACT DOMAIN (schema v40).** Three tables and the split is load-
bearing: `artifacts` (identity + lifecycle), `artifact_revisions` (one row per
coherent edit — the CURRENT document is a row here, so compare/restore are the
same read as the current read and cannot drift), `artifact_publications` (the
formal documents rendered FROM a revision, with the DERIVED label "01"/"02").
Blocks have stable ids; tables are rows and cells; checklist items are
addressable. Structure is validated in Rust on every write and in TypeScript
before the call — an invalid document is refused with a reason, never stored.
A restore APPENDS a revision reproducing the older one; history is never
destroyed. Autosave updates the current revision (typing is not a revision).

**CONTENT IS NOT CANONICAL TRUTH.** An entity link stores `(type, id)` and the
display label resolves from the live register, so an artifact cannot become a
stale shadow register. A sentence in a plan creates nothing. `ACTIONS` are
derived deterministically (`lib/artifacts/actionExtraction.ts`): the document's
text authorises nothing, the USER's request does (the 0B envelope), and even
then the outcome is a preview. A repeat run creates zero, because the first
run's tasks match — the property that stops the duplicate-row failure this
codebase has paid for twice.

**THE EDIT ENGINE IS APP-OWNED.** The model never regenerates a document to
change one section. `lib/artifacts/editOps.ts` is a bounded patch vocabulary
(insert_blocks, replace_block, replace_section, move_block, delete_block,
update_table, append_table_rows, update_checklist_item, link_entity, set_title),
every operation naming blocks by id. A patch naming a missing block is refused
AS A WHOLE. Moving a heading moves its SECTION (computed before the splice, so
content is never orphaned). Large edits are computed by the APP
(`assessEditSize`) and returned as a PREVIEW with `notApplied`; the user applies
them from `ArtifactEditPreview`, which requires the base revision to be
unchanged — applying a stale proposal would silently undo somebody's edit.

**FIVE MODEL-FACING CAPABILITIES, no block-level API:** `list_artifacts`,
`read_artifact`, `create_artifact`, `edit_artifact`, `publish_artifact`, plus
`extract_artifact_actions` / `create_artifact_tasks`. Every handler reads back
what it wrote. The tools are ordinary writes: the sandbox, the review-turn veto,
the project lifecycle gate and the 0B write envelope all apply unchanged, and
`writePredicate` learned `edit_` and `publish_` so they are classified as writes
the day they exist.

**PUBLISHING REUSES THE PROFESSIONAL PATH.** The same Verkís logo, the same navy
livery and print conventions as the change-order documents, the `docx` library
for real bytes, `writeLibraryFile` + `addDocument` for the project document
library, and an `artifact_publications` row tying document to revision. The
file name carries the title AND the new document revision, so a prior formal
revision is never overwritten. The flow reads the artifact back before it
announces anything. It deliberately does NOT use `saveAs`/`<a download>` — found
while auditing this surface, that path is a WebView2 no-op (the Tilkynning docx
export still uses it; recorded, not fixed here).

**PROVENANCE IS WRITTEN.** `contextBuilder` retrieves what each artifact TYPE
needs (tasks, risks, RFIs, deliverables, meetings, calendar, open loops, linked
documents), bounded per section and per bundle, every actionable row carrying
its id, and the revision stores what it drew from as a source manifest — which
is what makes "why is this here?" answerable. An unresolvable link still
renders (a deleted row is information), and a missing value renders as
`Óstaðfest`, never as a blank that reads like a fact.

**PHASE 0 (done first, because authority had to be closed before it widened):**

- **0A — false-claim detection is ANSWER-centred.** It used to be gated on the
  user's turn classification, so a question that classified as `read` ("Hvað
  gerðist með RFI-031?") could hide "Ég lokaði henni". `atlasRuntime/claims.ts`
  is a bilingual action taxonomy; every answer is inspected, and a claim is
  cleared only by app evidence (this turn's applied writes, earlier verified
  writes in the same conversation, the Activity ledger). State descriptions
  ("RFI-031 er lokuð"), offers, questions, conditionals and advice stay excluded
  — precision is tested as hard as detection, because a guard that cries wolf
  gets switched off.
- **0B — the write authority envelope.** One named target authorises its
  register and its kind, and nothing else. A close-shaped request can no longer
  reach `create_rfi` (the 3.50.0 incident). Compound or unclassifiable requests
  WIDEN to unrestricted, and a write to a row the user QUOTED is in authority
  even when the title classifies elsewhere — widening is what keeps the guard
  from starving legitimate work.
- **0C — typed conversation history.** A claim correction is its own
  `claim_correction` entry: visible, persisted, auditable, and excluded from
  every model-history build, because a model reading its own correction treats
  it as an outstanding task. Verified confirmations and refusals ARE replayed.
- **0D — verified confirmations are unforgeable.** The line is constructed from
  a tool result that passed `wasApplied()` and travels on response metadata; the
  UI renders it with `data-verified` from that channel only. A model writing
  "✓ Task created" gets plain prose — and a correction, because that is a claim.

**THE WORKSPACE** is a new Notebook tab: outline, block editors, checklist
toggles, table cell editing, autosave, a named "Vista útgáfu", revision history
with view/restore, a sources drawer and Publish. The Notebook chat receives the
open artifact as surface context, so "move section 4 above section 3" edits what
is on screen.

**NOT DONE, AND DELIBERATELY:** no artifact tool is in
`AUTONOMOUS_TOOL_WHITELIST` — the unattended loop may read a work product but
never authors one; `publish_artifact` is cloud-only on local (rendering and
filing a formal document is a long multi-step write, and a failed publish is
worse than "ask me on the cloud model"); there is no revision-per-keystroke and
no collaborative merge.

**Invariants added (see the numbered list above):** 1 user describes outcomes /
Atlas routes; 2 no destination question when the intent is clear; 3 the current
surface is context, not authority; 4 artifact content is not canonical truth;
5 canonical changes go through the existing authority; 6 artifact edits are
writes; 7 model prose is never a verified confirmation; 8 verified confirmations
are app-generated only; 9 false-claim detection is response-claim based; 10 a
single-item request may not fan out; 11 a correction is visible but not model
prose; 12 artifact revisions are recoverable; 13 the human and Atlas edit the
same artifact; 14 Yfirferð stays intake, not shadow truth; 15 the professional
format is app-owned; 16 one Atlas identity and executor; 17 Frozen/Closed/
unreadable project policy applies to artifact writes.

**Gates (3.69.0):** tsc 0 · unit suite green (see BUILD_STATUS for the count) ·
Rust artifacts tests + the real-database v40 migration drill · native Atlas
suite with Parts 26-29 · `lint:ps1` clean · release build on the built binary.

---

## 3.69.1 — the independent review of the project workspace: what 3.69.0 claimed, and what the built app did

3.69.0 shipped with green gates and a report that treated its own claims as proven. An independent
review (inspect the diff, reproduce each claim, try to falsify each guarantee, drive the BUILT
binary) found the architecture sound and the invariants 16–32 correct in intent — and a set of
defects each of which had passed every gate. Full record: [docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md](docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md).
The lessons that generalise are below; the rest is in the review.

### The model path never delivered its response to the chat

`processMessageStream` is read by both chat surfaces with `for await`, which sees YIELDED values
only — never a generator's `return`. Every fast path yielded its final `AgentResponse`; the model
path (every turn that reaches a model) only returned it. So the app-verified confirmation of a
model-driven write (invariant 23), the large-edit preview card, the Notebook's scaffold hand-off
and the answer's `sources` never reached the live chat — only the history that a later remount
reads. Native Part 26 passed because "Create a task called …" takes the CRUD fast path, which
yields. **A test must reach the path it certifies**: `artifact-journey.mjs` now asserts the
`[data-verified]` line of a MODEL-driven create renders live, and `artifactPreviewDelivery369`
fails on any response-returning exit of `processMessageStream` that does not yield it first.

### The large-edit preview was unreachable, and its own text was a false claim

`edit_artifact` put the proposal on `metadata.artifactEditPreview`; nothing copied it from the
tool result onto the response (`latestArtifactEditPreview` now does), so no card ever rendered —
while the answer told the user to "review the proposal and confirm it". The result text printed
the patch's past-tense `changeSummary` ("Removed paragraph; …") for a change that had not
happened, so the claim check correctly corrected it with "no tool ran". A proposal now says what
it WOULD do from the app's counts (`describeProposedEdit`) and ends with the `wasApplied()`
contract sentence. **App-generated text in a not-applied result must never contain a
completed-change sentence.**

### A quoted title is a name, not a claim

A document titled "Langt skjal (breytt)" — or „Breytt framkvæmdaáætlun“ — put "breytt" (changed)
into every message that quoted it, and the claim check corrected a proposal that changed nothing.
`detectChangeClaims` matches on the sentence with short single-line quoted spans neutralised
(`neutraliseQuotedNames`) and records the ORIGINAL sentence, so a reference inside a quoted title
still anchors the claim. A verb outside the quotes is still caught.

### Source encoding

3.69.0's `agentController.ts` was written through an ANSI encoder (CP1252): every Icelandic
character in a string or regex became one stray byte, esbuild turned each into U+FFFD, and the
built app shipped `(Reyni aftur � sk�jam�delinu.)`, a broken Icelandic error regex and a prompt
telling the model the user writes "(�slenska)". `tsc` and every test passed, because Node read the
same bytes the same wrong way in the code and in the assertion. Recovered from 3.68.1 byte-exact;
`sourceEncoding.test.ts` now fails on any non-UTF-8 source, directive, locale, Rust or harness file
— the `lint:ps1` rule, applied to the code. **Never write a source file through `Set-Content` or
`Out-File` without `-Encoding utf8`.**

### Claim evidence, write authority and history — scoped to what they are about

- Every applied write was added to the evidence twice, once without references — and a
  reference-less record clears any claim of its family, so a write to RFI-030 vouched for "I
  updated RFI-031". Evidence is recorded once, with references; `create_artifact` no longer clears
  "Task created"; the reference parser no longer reads "útgáfa 01" as `TGÁFA-001` (ASCII `\b`
  again); "Yes. Revision 01 is ready." answering "was it published?" is now an affirmation claim.
- The envelope matched references by substring ("RFI-031" authorised RFI-310…319), refused the risk
  half of a compound request, wrote an explicit id pointing at ANOTHER project's RFI-031, and
  WIDENED on "…but don't change any tasks". Row identity is a whole-reference match; a reference
  held by two projects is refused; a prohibition narrows.
- The rolling history SUMMARY was built from every entry, so a `claim_correction` came back to the
  model inside `[Earlier conversation summary: …]`. Compression summarises `historyForModel` only.

### The artifact domain

- **A published revision was rewritten by the next keystroke** (autosave updated the current
  revision in place, and the current revision WAS the published one). Autosave on a published
  revision now appends a working revision; the published one is immutable.
- **No compare-and-swap**: an editor holding revision 1 autosaved over Atlas's revision 2 — Atlas's
  edit gone, and history claiming it happened. Every write carries `baseRevisionId`; Rust refuses a
  stale base; the workspace shows a conflict with "load latest" / "keep mine", and a clean editor
  adopts the new revision.
- **Publishing was not a transaction**: the file, the document row, the publication record and the
  status were four calls — a failure part-way left an orphan file or a publication pointing at
  nothing, and a same-titled artifact overwrote another's formal document. `artifact_publish_commit`
  does all four as one unit with file compensation; failure injection at every stage leaves nothing.
- `artifact_set_status('published')` let a status claim a publication that never happened.
- The grounding the report called "project knowledge" was built AFTER the model had written, and
  the manifest listed rows the model never saw. The bundle is now built before inference, shown to
  the model, and the manifest records exactly what was shown.
- An unresolved link printed its raw id in the formal document; it prints a label or a marker.
- DOCX (rendered in Word): a chapter whose content lived in its subsections printed "Ekkert skráð í
  þennan kafla." — a false "nothing recorded" on a contract document — and table text sat flush on
  the rules. `RenderSection.empty` is hierarchical; tables have cell margins.
- `create_artifact` / `edit_artifact` are no longer advertised to the local 4B: authoring a
  professional document is a long structured write it cannot do reliably. On hybrid an authoring
  turn routes to cloud; an explicit Local choice stays local and is told the limitation honestly.

### What only the live provider found

Everything above passed the fake-model suite, and so did everything below — because a scripted
model writes exactly the shapes the app expects. These appeared only when Gemini 3.1 Flash-Lite
(the documented default at the time) wrote the content, and each was captured byte-for-byte from the provider
exchange before it was fixed. **Run a live turn before certifying anything a model writes.**

- **Every document turn's write envelope was UNRESTRICTED.** Registers were read from the words
  of the whole message, and on a document turn those words are CONTENT — "a plan for changes",
  "use what we know from the project", pasted site notes — so every artifact request read as a
  compound request, and compound widens. Live, unconfirmed site notes + "update the plan" ran
  `update_task` (a status and two owners); "add a section" published the formal document; a
  publish turn created a second artifact. The router now hands the envelope a document turn's
  `documentOps` (only the create / edit / publish the request asked for) and `canonicalAsks`
  (registers an INSTRUCTION clause explicitly asks to change — its own write verb, not about the
  document, not a pasted list line). A document turn is never unrestricted, and pasted material is
  not the user naming a row. "…and update the task deadlines" still authorises tasks.
  **Compare register rows by content, not by count** — an in-place status/owner change does not
  move a row count, which is how the first version of the live harness missed this.
- **The documented model's natural block shapes were refused whole.** `{"heading":…}`,
  `{"list":[…]}`, a heading carrying its section body as `"content":"- a\n- b"`, `level:"7"`,
  `[id:…]` copied into prose. `canonicalBlocks` reads them (a section is heading + body, dash
  lines a list), clamps levels, and turns a marker for a row the model was SHOWN into an entity
  link — any other id is dropped, never printed. My own first reader kept a section's heading and
  dropped its body: a plan created "successfully" as three empty headings. **A normaliser must
  never drop content; test that every body word arrives.**
- **An edit turn could not name the blocks it edits.** It was shown no block id, and a model that
  called `read_artifact` stopped there. The open document (its own project only) is now shown
  with its ids, `read_artifact` continues the turn, and the DISPLAY format a model mirrors back
  (`{"type":"update_block","content":"bullets: (item itm_1) … | …"}`) is read, keeping item and
  row ids. The patch is still validated whole against real ids.
- **The model's own edit vocabulary, and its brackets.** `replace_list`/`update_paragraph`,
  `add_block`, a single `block`, an insert with no anchor (placed at the very TOP when the user
  said "aftast"), a replacement carrying its own id, a link written as `{id: <row uuid>}` —
  all read now; the real ops sharing a prefix (`update_table`) keep their contracts, and an
  untyped link is read only for a row the model was shown. Generated block ids restarted
  their counter per call, so two inserts in one patch collided with EACH OTHER and the app
  refused its own ids — one set of taken ids now spans the whole patch. An id in ROUND
  brackets ("(id: 64a2…)") was printed in a formal DOCX; it is read like the square form.
  A model mirroring the display format packed several "[blk_…]" blocks onto one line and the
  markers were stored in the plan — a block marker is a line break now. Op field names are read
  PER operation: a move's "target" is its destination, so it is never read as the block to move.
  The tasks preview offered descriptive sentences as actions — an Icelandic verb stem matched its
  own past participle ("skráðum verkþáttum" = recorded tasks); only the imperative "-ðu" counts
  after a stem now. A reply whose action JSON had one stray `]` lost the whole turn; `balanceJsonBrackets`
  repairs STRUCTURE only (never string content, never invents), and only when parsing failed.
  The display reader's heading pattern ran across lines and swallowed a section body into its
  title — the view format is one line per block.
- **A three-block edit deleted a whole chapter silently.** An emptied section was removed with
  its description; `assessEditSize` now previews any edit that removes a heading, naming it.
- **The same version could be published as 01 and again as 02.** `publish_commit_in` refuses a
  revision that already has a publication.
- **A bare "yes" was unrestricted.** "Já, búðu þau til." after a tasks request names no register,
  so it widened — and the model created an RFI alongside the tasks. A confirmation now inherits
  the previous turn's RESTRICTED envelope (`isBareConfirmation` / `inheritEnvelope`, same
  conversation, 30 min); "yes" after a question is unchanged, and a "yes" that adds its own ask
  is judged on its own words. A tasks-from-document turn is now told the open document's id,
  and with a document open "búðu til verkefnin" is the document's tasks, not projects.
- **A backup restore lost every artifact revision.** Found only by the drill on a copy holding
  a real artifact: `restore` retried foreign-key rows ONCE, and the artifact chain is three deep
  with every child sorting before its parent, so every revision and publication was rejected — a
  recovery would have restored each document as an empty shell. The retry now repeats until a
  pass inserts nothing (`a_three_level_chain_restores_whole`). **Run the drill against real data
  after adding any table with a foreign key.**
- **Honest refusals were corrected as fabrications** — "ekkert skjal hefur verið stofnað".
  Negation is clause-scoped now; "…fann ekki RFI-031 svo ég stofnaði nýja" is still caught.
- **Explicit Local still called the cloud**: the header status dots ran a real cloud generation
  every five minutes whenever a key was stored. Skipped in Local mode; the dot says why.
- **With the Atlas panel open the document editor had 0 px of width** (native Part 28). Below
  640 px the outline hides and the drawer overlays.
- **`openai/gpt-5.6-luna` (OpenRouter) writes no action blocks at all** — the app answers
  honestly that nothing was created, but that model cannot author a document here. A model
  limitation, recorded, not worked around.

### Harnesses

`artifact-journey.mjs` (fake model, isolated DB, a real process restart) covers grounding and
provenance, project isolation, frozen-project refusal, the stale-editor conflict, the large-edit
preview (render / dismiss / apply / stale / frozen-after-proposal), publication immutability, 01
and 02 coexisting, tasks exactly-once, and the reopen after restart. `atlas-acceptance-artifacts.mjs`
runs the brief's live journey against a COPY of the real database with the user's configured
provider (credentials never leave the webview; outbound neutralised; the profile's localStorage
snapshotted and restored). Both restore the WebView2 profile they borrow — `atlas-e2e.mjs` still
does not (recorded).

**Gates (3.69.1):** tsc 0 · 3,145 unit tests (5 skipped) · Rust 179/179 (7 ignored
drills) · backup drill 4/4 on a copy holding a real artifact (6,373 rows, 0 rejected) · eslint
0 errors · `lint:ps1` 17 clean · DeepSweep 210 canonical, 0 requiring review · native on the
built 3.69.1 binary: artifact-journey 50/50 across a restart, smoke, lifecycle-ui, atlas-e2e
28 scenarios / 254 assertions, day-in-the-life — all passed · live journey (35 checks) with
Gemini 3.1 Flash-Lite via OpenRouter 35/35 twice and Gemini 3.5 Flash 35/35 · explicit Local
created nothing and made no cloud call · live database byte-identical before and after.

**Model evidence (this workload, not a benchmark):** Flash-Lite via OpenRouter on paid credit
is the tested primary; Gemini 3.5 Flash passes too at ~6× the cost; DeepSeek Direct, GLM 5.3
Flash and GPT-5.6-luna did not reliably author documents here. Details:
`docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md` → *Cloud model guidance*.

---

## 3.70.0 — artifact structure normalization: every model's shape, one canonical document

The release the independent review asked for. 3.69.1's limitation 11 was exact:
*"Each model writes structure its own way, and new ways keep appearing. Every
unread shape is REFUSED whole with its reason — nothing corrupts — but it costs
the user a turn."* This release makes the app read what the models actually
write, and spend at most ONE bounded model call on a shape no rule knows — with
the application, never the model, deciding whether the result may be stored.

**THE PIPELINE.** `lib/artifacts/modelInput.ts` (readers — the 3.69.1 rules,
moved verbatim from `toolExecutor.ts` where the review said they belong, plus one
live-derived rule) → `lib/artifacts/normalize.ts` (pure, deterministic,
IDEMPOTENT entry points and a content fingerprint) → the strict `validateBlocks`
(final authority, unchanged) → `lib/artifacts/repair.ts` (ONE optional repair
when the failure is structural) → apply. Normalization may reorganise
STRUCTURE; it may not change MEANING. Repair may fix representation; it may not
invent content.

- **Normalization is pure, deterministic and idempotent** — proved for seven
  live variant shapes and for alias patches: feeding a successful output back in
  yields identical blocks and classifies as `canonical_success`. It costs
  0.178 ms on a 40-block live-variant document; the common path adds no model
  call and no IPC.
- **One path-addressed rule, derived from a live capture**: Gemini answered the
  site-notes request with `{"op":"replace","path":"/blocks/3/text","value":"…"}`.
  A path addresses by INDEX, which the app can resolve because it holds the
  document — the resolved block keeps its own id, so the edit is targeted by
  construction. Out-of-range or non-index paths stay unread.
- **Repair is bounded and verified.** It runs only on a structural failure, once
  (a failing call is never retried), with the model's structure fenced as DATA
  — and the result is re-read by the same readers, re-validated by the same
  validator, and rejected unless the CONTENT FINGERPRINT is unchanged (a
  multiset of canonicalised leaf content: dropped or added words, substituted
  words, changed numbers and flipped checkboxes are all caught; mere
  re-wrapping and id assignment are not). Explicit Local never makes the call.
- **Failure is classified, never silent**: `parse_error`,
  `known_variant_normalized`, `canonical_success`, `schema_validation_error`,
  `repair_attempted`, `repair_content_changed`, `repair_validation_failed`,
  `repair_unavailable` — recorded in a bounded, CONTENT-FREE ring
  (`window.__gnArtifactCompat`, plus `[ArtifactStructure]` log lines) carrying
  counts, codes, provider identity and the model's key NAMES. Compatibility can
  be learned without copying a single character of a document into a log.

**LIVE EVIDENCE (release binary, database copy, the configured providers).**
`.e2e-tauri/atlas-acceptance-artifacts.mjs --compat` ran the operation matrix —
create (is/en), paragraph edit, section move, checklist, table column, existing-
row link, action extraction, source-material update, publish — on three models:

| arm | ops | normalization | repair | refuses | register writes | checks |
|---|---|---|---|---|---|---|
| Gemini 3.1 Flash-Lite (primary) | 10 | 7 | 0 | 2 | **0** | 20/20 |
| Gemini 3.5 Flash (secondary) | 10 | 6 | 2 | 3 | **0** | 20/20 |
| DeepSeek Direct (adversarial) | 10 | 3 | 1 | 3 | **0** | 20/20 |

The repair path ran four times for real: one success, one refusal for content
(the fingerprint's first live catch), one for a still-invalid result, two for an
unparseable reply. **Nothing corrupt was ever stored.**

**ONE REAL DEFECT FOUND BY THE LIVE RUN AND FIXED.** With a plan open, *"Bættu
við opnu RFI sem tengist burðarveggi"* — attach the EXISTING RFI — routed to
canonical records: the envelope authorised an RFI CREATE and refused the
artifact edit, so an RFI titled "Staðfesting á burðarvegg" was invented and the
requested link was refused. The create/update classifier cannot see that the
object already exists ("bættu við" reads as CREATE either way). The router now
recognises an EXISTING row named as such (`opnu`, `núverandi`, `þetta`, `sem
tengist`, `existing`, `the open`) on an edit verb with a document open and routes
it to `edit_artifact`, which turns the envelope to document scope and refuses the
register write. The capability line also states it outright: link the EXISTING
row by id — never create a register row to have something to link.

**THE COMPATIBILITY HARNESS IS PERMANENT.** `--compat` scores structure, not
prose, and treats three outcomes as honest: applied, refused with the contract
sentence, or a clarifying question that changed nothing (DeepSeek asked *which*
table, and on the checklist noticed the item would show work completed ahead of
the demolition that precedes it — and asked instead of ticking it).

**NATIVE, ON THE BUILT BINARY.** `artifact-journey.mjs` gained its Phase 1
section and passes 66/66 across a restart: a known variant costs NO repair call;
an unreadable-but-JSON structure is converted by EXACTLY one repair request
(identified by its prompt across the whole turn) whose result is content-equal;
a content-changing conversion creates nothing and says so; the telemetry ring
carries the codes and no content. The 3.69.1 invariants re-proved on the same
run: publish immutability (Document 01 byte-identical after later edits, a
second publication and a restart), CAS, frozen refusals, live DOCX labels.

**BACKUP/RESTORE now proves the artifact CHAIN, not counts.** The restore drill
asserts each artifact's pointer, every revision's blocks/manifest/summary and
every publication's label, revision, format, hash and path — identical across a
round trip on a copy holding a real 2-artifact / 7-revision / 1-publication
database produced by the live run (74 tables, 6,396 rows, 0 REJECTED).

**Gates (3.70.0):** tsc 0 · unit **3,193 passed** (5 skipped, 184 files) · Rust
**179 passed** (7 ignored drills, re-run against the copy) · eslint 0 errors ·
`lint:ps1` clean · native: artifact journey 66/66, Atlas suite 28 scenarios /
254 assertions, smoke passed · live: 60/60 across three providers · no repair
ever changed content and no document operation ever wrote a register row.

Report: `docs/ATLAS_3_70_BUILDER_REPORT.md` · contract:
`docs/ATLAS_PHASE_1_ARTIFACT_NORMALIZATION_ACCEPTANCE.md`.

---

## 3.70.1 — the independent review of artifact normalization: relationships are content

Full record: [docs/ATLAS_3_70_OPUS_REVIEW.md](docs/ATLAS_3_70_OPUS_REVIEW.md).
The architecture held — strict validation is still the final authority, the
readers moved without a behaviour change, one repair is one repair, explicit
Local never reaches a provider, a refusal writes nothing. What did not hold was
the one guard everything else rests on.

- **The content fingerprint sorted its tokens, so every RELATIONSHIP in a
  document was invisible to it.** Proved through the real executor: a repair
  that swapped two table rows' responsibilities, one that moved a checklist tick
  to a different item, one that REVERSED a numbered safety procedure
  (`Rjúfa rafmagn` after `Hefja niðurrif`) and one that filed a paragraph under
  the wrong chapter were all accepted and STORED. The words were identical, so
  the multiset was identical. **`contentFingerprint` is a SEQUENCE now.** The
  tolerance for honest re-wrapping is bought by canonicalising each token
  instead of by sorting: the reduction mirrors what the READER removes — markdown
  emphasis, heading hashes, list markers, inline `[id:…]` markers, line splitting
  — so a raw baseline and a read result are compared on the same terms. A
  semantic boolean emits a token only when TRUE, because the reader writes
  `checked: false` onto every list item it builds, bullets included, and counting
  those reported a content change on every honest reading of a body string.
- **`entityId` / `sourceId` are content, not identity.** Which canonical row a
  document points at is what the document says (invariant 19: the label resolves
  live from the register), so a re-pointed link renders a different record and
  passes `validateModelReferences`. They are `ref:<id>` tokens now, and an inline
  marker emits the same token where it sat so marker-lifting stays symmetric.
- **A repaired PATCH may not be re-aimed.** An op's target is an id, an id was
  structural, and a `delete_block` carries no text at all — so a repair could
  overwrite a different paragraph, tick a different item, **delete an unrelated
  safety paragraph**, or attach a record nobody asked for, all as "content
  preserved". `retargetedIds()` is the provenance rule: every id an operation
  uses to SELECT existing content must be one the model's own structure named.
  An insertion ANCHOR is exempt — it removes nothing, and the reader supplies a
  default when the model gives none. New code `repair_retargeted`.
- **A comparison that could not be completed is a REFUSAL.** The walk is bounded
  (20,000 nodes, depth 14); past the bound the fingerprint compared a prefix and
  said "preserved". `walkExceedsBounds()` now makes that a refusal.
- **The existing-row router rule was wrong in both directions.** It missed
  `Bættu við RFI-031.` with a plan open — which created a SECOND RFI-031 on a
  contractual register, the exact defect it was written to fix — and it diverted
  `Update the open RFI to answered.` and `Skráðu þetta sem áhættu.` away from the
  register and into the document. The rule is two conditions now: an ATTACH verb
  (`bættu við` / `settu inn` / `tengdu` / add / insert / link / attach), **and**
  an existing row — an explicit reference (`intent.references`, which the app has
  already resolved), a demonstrative, or a register noun in definite form
  (`verkefninu`, `áhættunni`, `the task`). A state-change verb stays canonical.
- **A hole in the model's own array crashed the reader.** `blocks: [null, {…}]`
  threw `Cannot read properties of null` inside `liftInlineIdMarkers`, so an
  unreadable shape took the turn down instead of being refused with a reason and
  classified. It passes through to `validateBlocks` now (*"block at index 0 is
  not an object."*). Pre-existing since 3.69.1.
- **Two smaller ones.** The 24 kB repair bound measured the compact JSON while
  the prompt sends the pretty-printed form; and `shapeKeys` telemetry recorded
  every object key, so a model keying an object by its content
  (`{"1. Undirbúningur": …}`) put a heading in the app log — identifier-shaped
  names only now.
- **The backup drill's artifact assertions pass vacuously on a database with no
  artifacts, and said otherwise.** The live database has none, so the chain was
  never actually proven by anyone running it. It prints `artifact chain NOT
  PROVEN` now; re-run against a disposable copy seeded with a real chain it
  passes for real: 2 artifacts, 7 revisions, 1 publication, 74 tables, 6,374
  rows, 0 rejected, content/pointers/manifests/hashes identical.

**Gates (3.70.1):** tsc 0 · unit **3,228 passed / 5 skipped (186 files)** · Rust
**179 passed / 7 ignored** · eslint 0 errors · `lint:ps1` 17 clean · DeepSweep
210 classified, 0 requiring review · backup drill 4/4 on a real-database copy
with a seeded artifact chain · native on the built 3.70.1 binary:
artifact-journey **71 assertions** across a restart (with the new 8e
relationship section), atlas-e2e 28 scenarios / 254 assertions, smoke,
lifecycle-ui — all passed · live `--compat` on Gemini 3.1 Flash-Lite **20/20**
and Gemini 3.5 Flash **20/20**, **0 canonical register writes on either**, and
the RFI-link request produced no invented RFI on either.

---

## 3.71.x — model capability verification: a probe must not measure itself

3.71.0 added **Atlas compatibility**: six dimensions (`conversation`, `tool_use`,
`tool_result_followup`, `canonical_read`, `artifact_create`, `artifact_edit`),
five states, one record per `provider | model | scope`, measured by synthetic
probes through the real request path and stored in `app_state`. Contract:
[docs/ATLAS_PHASE_2_MODEL_CAPABILITY_ACCEPTANCE.md](docs/ATLAS_PHASE_2_MODEL_CAPABILITY_ACCEPTANCE.md);
independent review: [docs/ATLAS_3_71_OPUS_REVIEW.md](docs/ATLAS_3_71_OPUS_REVIEW.md).
Capability is **awareness, never authority** — no write envelope, lifecycle gate,
target resolver, `wasApplied()` check, claim check or artifact validation is
touched by it, and nothing consults a capability record to decide whether an
operation may happen.

**The rule the review is named after: a probe's ENVIRONMENT is part of the
measurement.** 3.71.0 already knew this for the DIRECTIVE (§14.1: a probe under a
prompt production never sends measures the probe) and stopped one layer short. Its
live-context tail was a two-line note where production appends a workspace
snapshot — and under that note `google/gemini-3.1-flash-lite` on OpenRouter, the
documented primary, answered **every** read-shaped probe with
`native_finish_reason: MALFORMED_FUNCTION_CALL` and **zero generated tokens**. 20
live requests ruled out the output bound (384 and 8,192 identical), the
temperature, the transport (SSE and non-streaming identical) and the phrasing
(both languages, tool named or not, projectId given or not); the same model passed
the create probe under the identical 35 KB directive, and passed the read probe
the moment a production-shaped (still invented) snapshot was in the tail. The card
had been telling the user their configured model could not do project reads.
`probeWorkspaceSnapshot()` fixes it and `CAPABILITY_TEST_VERSION` bumps, so no
older record is shown as current. **When a probe fails a model, vary the request
before believing it.**

- **A dimension must test the channel the app dispatches through.** The cloud
  `tool_use` probe sent NATIVE function schemas beside a 116-character toy prompt.
  `agentController` says in as many words that "native function-calling schemas are
  deliberately NEVER sent, on either runtime", and every cloud call hardcodes
  `tools: []`. So the row labelled *Tool use* measured something Atlas never does
  — and the live matrix proves the harm: `openai/gpt-5.6-luna` was recorded
  `tool_use: verified` while 3.69.1 had measured that model as writing no action
  blocks at all. One channel now, on both runtimes, under the real directive; the
  native path is deleted, not bypassed. `tools: []` and an omitted `tools` are
  byte-identical on the wire — the comment claiming otherwise is gone with it.
- **An Icelandic PARTICIPLE has to resolve to its own action.** All three
  Icelandic branches of `detectChangeClaims` look their match up in ONE `CONCEPTS`
  table that carried only FINITE past forms, so every participle fell to
  `?? 'updated'`. That broke the honesty guard in both directions at once: a
  truthful "Ég hef **stofnað** nýtt skjal … sem er nú **vistað** sem drög" with a
  real `create_artifact` was corrected as a fabrication ("Ekkert tól var keyrt"),
  while a fabricated "hefur verið **birt**" or "hefur verið **eytt**" was CLEARED
  by any applied update — defeating `CLAIM_ACCEPTANCE.published = ['publish']` and
  `deleted = ['delete']`, the two rows that exist for exactly that. The
  `búið að (skrá|stofna|…)` rule was dead as well (the branch stripped the prefix
  before the lookup). Two mappings stay deliberately tolerant and say why:
  `skráð` → `recorded` (the passive is ambiguous between logging a row and writing
  onto one) and `tengt`/`fært` stay update-family (an `edit_artifact` op adds a
  link and moves a block). **A correction must not lie either:**
  `mismatchedClaimNotice` exists because "No tool ran and nothing was changed" is
  false when Atlas edited the document and then said it had published it — and it
  deliberately omits the `wasApplied()` sentence, because something was changed.
- **`app_state` is REPLACED on restore, not skipped.** It is a key-to-whole-document
  store, so the additive `INSERT OR IGNORE` meant a restore onto a machine that had
  ever written a key kept the LOCAL document and counted the backup's as
  *skipped* — "already present". Measured with real capability records: the card
  went on advertising a "Last checked" date for evidence the restore had discarded.
  This is the `settings` bug of 3.64.x on a table `durableState` has used since
  v28. **A key/value blob cannot be merged; for a restore the backup's copy is the
  point.**
- **Awaiting a durable write is not the same as knowing it landed.** 3.71.0 fixed
  fire-and-forget persistence and left the other half: `writeDurable` resolved
  identically whether the row landed or the backend threw. It returns a boolean now,
  and the card says the result was not saved instead of printing a date for it.
- **Progress belongs to the run that started it.** `CapabilityProgressEvent`
  carries a `targetKey` and the card compared nothing, so switching model mid-run
  left the NEW model's rows spinning "Checking conversation…" from a run that was
  not about it. The stored record was always keyed correctly; the screen was not.
  There was no component test for the card at all.
- **A predicate documented as used, with no caller, is worse than none.**
  `isCompleteRecord()` shipped saying the store called it before persisting —
  prohibition P3 rested on the runner happening to build all six dimensions. It is
  wired. Deleted instead: `overallCapabilityState()` (which returned **`verified`**
  when ONE dimension had passed and the rest were unverified — the single
  misleading summary the six-dimension design exists to avoid),
  `unprovenDimensions()` ("the guardrail query", with no guardrail),
  `currentCapabilityTarget()`/`currentCapabilityTargetKey()`,
  `describeCapabilityTarget()` and the `capabilityStatusLine` locale string.
- **Probe isolation is proved adversarially, not asserted.** A scripted model that
  answers every case with `create_task` + `delete_project` + `update_rfi` +
  `publish_artifact` in the real action-block shape changes nothing and fails every
  dimension `wrong_tool`: the runner holds no dispatcher, and a source assertion
  pins that it imports neither `toolExecutor`, `tauriAdapter` nor `ipc`. Explicit
  Local never constructs a cloud service and its repair seam never calls one.
- **Task profiles** (`conversation | tool_use | document_generation`) map inside
  the three transports, never in feature code. `conversation` is byte-identical to
  what shipped. `document_generation`'s 16,384 ceiling cannot lower a caller's
  bound: `deepNumPredict` is capped at 8,192 by its own field and the only scaling
  caller uses twice that. A document case's own `maxTokens` is dead — the 8,192
  floor wins — which is harmless and now documented.

**Known and recorded, not fixed:** capability identity omits the API key/account
and the local `AI_BACKEND`, because every alternative means handling the credential
or invalidating evidence on a change nobody makes; `CAPABILITY_TEST_VERSION` is
bumped by hand, so a directive or catalogue change belongs on the release
checklist; `tool_result_followup` reports `failed` (never `verified`) when its
prerequisite failed; there is no guardrail surface that consults a capability
record, by design; and the `conversation` probe deliberately keeps a one-line
prompt as the isolated liveness case.

---

## 3.79.15 — ZeroClaw / AOG removed

The ZeroClaw (AOG "laptop assistant") integration was removed from the
application. This is a removal release: no Atlas runtime, Telegram, provider or
architecture behaviour changed. It is the v3.79.15 candidate built on the frozen
v3.79.14, before Stage 4.

- **Gone**: the `/aog` cockpit page plus its navigation, smart-route and
  translation entries; the `zeroclaw_gateway_health` / `zeroclaw_gateway_chat`
  Rust commands and their `commands/ai.rs` gateway bridge; the OpenAI-compatible
  `POST /v1/chat/completions` route on the Notebook API server and its
  `AOG_SYSTEM_PROMPT`; the `~\.zeroclaw\config.toml` hints in
  Settings → Integrations; the retired ZeroClaw/AOG entries in
  `.claude/settings.json`.
- **Kept, behaviourally unchanged**: the Telegram bot (its chat turn posts to
  `/v1/notebook/chat/completions`, which was never the retired route; the retired
  route was `/v1/chat/completions`), the `renderer_bridge.rs` tool bridge
  (`execute_via_renderer`) that every Telegram action still runs through,
  `atlasMessenger` presence routing, and every loopback/Host/CORS/Bearer
  middleware in the same order. The renderer chat bridge (`chat_via_renderer` /
  `routedChat`) is retained but dormant — see the limitation below.
- **TELEGRAM CLAIM-BOUNDARY GAP AS IT STOOD IN v3.79.15** (superseded): Telegram's
  *tool* execution is deterministic and guarded (`execute_via_renderer` →
  `toolExecutor`, `wasApplied`); Telegram's *chat-turn generation* runs on the
  Notebook API's local inference backend and does NOT pass through the renderer's
  `routedChat` / `checkTurnClaim`. At that time a pure textual execution claim in
  a Telegram reply, with no action block, was not independently claim-verified.
  This gap predated the ZeroClaw/AOG removal — the renderer chat bridge was only
  ever wired to the AOG endpoint, never to Telegram — and was **not** a regression
  introduced there. **Stage 4 closed the reply-text half** with
  `renderer_bridge::verify_execution_claim`; generation remains local and write
  authority remains absent by design.
- **Release decision (v3.79.15)**: Telegram runtime behaviour is intentionally
  UNCHANGED. Wiring Telegram's chat turn through `chat_via_renderer` / `routedChat`
  would be an architecture change to a PM-critical surface and is out of scope
  for a focused removal. The current behaviour is not claimed to be ideal; it is
  unchanged and now documented truthfully. Runtime claim-verification alignment
  was deferred to Atlas Runtime Stage 4 (now implemented — see the two bullets
  immediately above and "External chat authority").
- **Deferred technical debt**: `chat_via_renderer`, `ChatRequest`,
  `CHAT_TIMEOUT`, `tool_catalog`, `is_ready` and the dormant `routedChat` chat
  bridge are left in place rather than deleted for dead-code-warning cleanliness.
  Stage 4 or a later cleanup decides whether to reuse, redesign or remove them.
- **Settings wording corrected**: the server is presented as the **Local
  Notebook API** (`Staðbundið Notebook API`), not an "OpenAI-compatible API" —
  the surviving chat route is Atlas's, not a generic OpenAI surface.
- **Guards**: `zeroclawRemoval.test.ts` scans `src/` and `src-tauri/src/` so the
  retired integration cannot quietly return; `api_server::security_tests` asserts
  the removed route 404s while `/v1/notebook/chat/completions` stays routed; and
  `telegramChatPath.test.ts` pins the real Telegram path (local-backend turn →
  `parse_action_blocks_rust` → `execute_via_renderer("telegram")` →
  `verify_execution_claim`).

---

## 3.79.16 — Atlas Runtime Stage 4: WHAT ACTUALLY HAPPENED, AND WHAT IS SAFE TO DO NEXT?

Stage 1 answered *am I allowed to write?*; Stage 2 *what does this refer to?*;
Stage 3 *what does that prior result/proposal refer to?*. Stage 4 makes the
APPLICATION own execution truth and closes the v3.79.15 Telegram claim-boundary
gap. Full record: `docs/ATLAS_RUNTIME_STAGE4_CERTIFICATION.md`.

**The invariant.** `NO VERIFIED APPLICATION RESULT = NO VERIFIED EXECUTION
CLAIM` — on every surface, including Telegram. A model saying "I updated the
task." is never execution truth.

**The contract.** `src/renderer/lib/atlasRuntime/executionOutcome.ts` (pure) is a
small, application-owned semantic result: `ExecutionOutcome { status, code,
operation, target, actualEffects, verification, recovery }` with a bounded status
vocabulary (`success | refused | ambiguous | not_found | stale | conflict |
partial | failed | unavailable | cancelled | unknown`) and codes each backed by a
real path. `unknown` is never success. It is a NORMALIZER over the metadata the
owners already set — `wasApplied()` is still the one success predicate, and
`outcomeFromToolResult` reads it rather than replacing it. `targetResolution`,
lifecycle, `writeAuthority` and Stage-3 `workflowApply` are read, never
re-written. Codes were added at the narrowest authoritative layer
(`projectLifecycle.blockProjectMutation`, `projectAuthority` fail-closed, the
`toolExecutor` sandbox/review-turn gates) and travel as additive
`metadata.outcomeCode`.

**ONE claim verifier.** The verdict-to-correction mapping was inlined in
`agentController` AND copied in `routedChat` — two copies of a safety rule. It is
now `src/renderer/lib/atlasRuntime/claimVerification.ts` (`claimCorrection` /
`correctionNotesFor`), called by `agentController`, `routedChat` and the new
renderer bridge. `claimCheck.ts` still owns the rule and the wording; this owns
the mapping, so the surfaces cannot disagree.

**Telegram parity.** The chat TURN still runs on the local backend — deliberately
NOT routed through `chat_via_renderer`/`routedChat` (that would change a
PM-critical surface's provider/latency behaviour). Only the VERDICT is asked of
the renderer: `renderer_bridge::verify_execution_claim` emits
`atlas:claim-verify-request` with the model text plus the execution facts Rust
already holds from `execute_via_renderer` (`metadata.notApplied`), and the ONE
verifier returns the correction to append. This is surface-independent
verification, not a second taxonomy. The bridge may accept/correct/append; it
never executes, retries or authorises. The renderer is already required for every
Telegram action, so no new dependency class was introduced.

**Tool results carry the outcome.** `rendererToolBridge` attaches
`metadata.outcome` beside the untouched `metadata.notApplied`, so a consumer can
tell refused/failed/not-found/conflict without parsing prose.

**No hidden retry.** `recovery` is advice, never authority. A timeout, uncertain
persistence, read-back failure or conflict surfaces a semantic result; it never
silently repeats a mutation. Retry stays Stage-1 controlled and revalidated.

**New guards:** `executionOutcome.test.ts`, `claimVerification.test.ts`,
`telegramChatPath.test.ts` (rewritten for the new path + Rust source contract),
and `.e2e-tauri/atlas-stage4-failure-recovery.mjs` (deleted target, artifact
revision conflict, partial batch, frozen project, evidence unavailable,
API claim boundary, faulty-model create fallback). The existing claim source-pins
(`claimCheck`, `claimParticipleTaxonomy`, `claimWriteFamily`, `documentWriteTurn`,
`claimBoundaryAdversarial`) were repointed to the shared verifier without
weakening their invariants.

**Deliberately unchanged:** Stage-1 `writeEnvelope`/`turnPolicy`/`writePredicate`,
Stage-2 `targetResolution`/`turnContext`, Stage-3 `workflowContinuity`, the
`wasApplied()` predicate, and the Telegram credentials/allowlist/polling/presence
machinery. `chat_via_renderer` and `routedChat` remain dormant deferred debt.

---

## Release history through v3.79.33 (mirror summary)

This file mirrors the release contract; the authoritative detail lives in
[`AGENTS.md`](AGENTS.md) and [`docs/ATLAS_JARVIS_FOUNDATION.md`](docs/ATLAS_JARVIS_FOUNDATION.md).

- **3.79.30** — human approval for high-impact operations; `update_meeting_minutes`;
  coordination readiness tools.
- **3.79.31** — DeepSeek Direct native tools, adaptive reasoning and live catalogue metadata.
- **3.79.32** — document work uses the document reasoning band.
- **3.79.33** — autonomy safety foundation: fail-closed defaults, durable permissions,
  cooperative cancellation, Playbook quarantine, Workflow Rules through the one executor,
  model-permission removal. **The first 3.79.33 installer failed preflight and is not a
  release.**
- **3.79.33 corrective** — proactive auto-pause is now REAL: Global and Notebook Atlas signal
  `atlas:interactive_activity` at turn start; `AutonomousAgent` keeps a manual/automatic pause
  reason; automatic resume requires the inactivity delay AND explicit monitoring; manual
  Pause, Stop and OFF are never overridden; the Dashboard distinguishes running,
  auto-paused, manually paused, cancelling and disabled. Installed 2026-10-22; first launch
  PASS (schema v42 unchanged, record counts unchanged).

**Current defaults (authoritative):** `autonomousAgentEnabled`, `inboxWatchEnabled` and
`calendarWatchEnabled` are `false` on a fresh install and after any missing/corrupt value.
The v3.38.0 "defaults to live" section is superseded and labelled historical.

**Modes:** on-demand Atlas is always available; **supervised JARVIS workflows are installed in
v3.79.34** (first launch PASS, 2026-10-22); proactive monitoring is the opt-in background loop
and the Outlook watchers it polls. Proactive code may only PROPOSE a paused JARVIS run.
Phase C is not implemented; the remaining roadmap is in `ATLAS_JARVIS_PHASE_B.md` §12.

**Known limitations:** no proactive JARVIS trigger is wired; workers are cloud-only; a failed
later action does not roll back an earlier one; Telegram's chat turn still uses the local
backend and does not run `checkTurnClaim`; mouse/key activity extends the inactivity window
but does not pause the loop.

---

## v3.79.34 — JARVIS Phase B (mirror summary)

**Installed 2026-10-22; first launch PASS.** **Live DeepSeek Direct three-worker acceptance
PASS 2026-10-23**: 3/3 workers on `deepseek-flash`, peak 3 concurrent, 2.496× fair end-to-end,
estimated $0.01661, 15/15 ground truth, 2/2 contradictions, no production writes. One bounded
worker retry is recorded as a reliability limitation; **corrected and verified in v3.79.35**
(installed and first-launch accepted 2026-10-23 — see the v3.79.35 section below). Evidence:
[`docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md).

Full contract: [`docs/ATLAS_JARVIS_PHASE_B.md`](docs/ATLAS_JARVIS_PHASE_B.md). Authoritative
rules: [`AGENTS.md`](AGENTS.md) §"3.79.34 — JARVIS Phase B".

- **One workflow interface**, `src/renderer/lib/jarvis/`: deterministic planner
  (direct chat path; sequential/parallel plans), up to three read-only cloud workers, one parent synthesis,
  parent-only execution through the existing `toolExecutor`.
- **Workers cannot write or choose tools.** They return structured findings with a supplied
  source id and a verbatim quote; invented references and absent quotes are dropped. A worker
  with no verifiable finding fails.
- **Durable runs** live in `app_state` (`gunnars_notebook_jarvis_runs`); no SQLite migration.
  Restart pauses in-flight runs, retries read-only steps, never retries an in-flight write,
  and reuses completed analysis/synthesis.
- **Pause/Resume/Cancel** are run-scoped and independent of proactive monitoring. Cancel
  prevents new model calls and writes, and removes a pending approval row/card; an action
  already in flight is allowed to settle. A failed worker withholds every action (partial
  synthesis may still be shown as information).
- **Existing gates unchanged:** mutation authority from the original request, write envelope,
  project lifecycle, human approval (publication waits on the same `ApprovalCard`) and
  read-back before completion.
- **Approval state is reconciled, not assumed:** on resolution the engine re-reads the
  persisted publication (same revision, after the card was raised) before completing the
  step; rejection/cancellation stop the run truthfully; boot and the minute heartbeat
  reconcile; duplicate callbacks cannot repeat the write. A verified approval never leaves
  the run `awaiting_approval`; a genuine pending request still waits.
- **One surface:** `JarvisWorkflowPanel` in the Atlas sidebar shows real completed-step
  progress, workers, actions, requests/cost, approvals and the verified output.
- **Guards:** `jarvisPhaseB.test.ts`, `atlasRuntime.test.ts`, `sandboxEnforcement.test.ts`,
  `atlasCapability.test.ts`, `toolInvariant.test.ts`, plus native
  `.e2e-tauri/atlas-jarvis-phase-b.mjs` A–N.

---

## v3.79.35 — JARVIS worker structured-output reliability (installed 2026-10-23; first launch PASS)

The v3.79.34 live DeepSeek acceptance exposed ONE reliability defect: a pure-extraction worker
(a3/M3) spent 1,533 of its 2,624 completion tokens on reasoning, was cut off mid-JSON, and only
the bounded retry parsed. The cause was two-fold: the worker asked for the STRUCTURED-WORK
reasoning band on a task that only copies facts out of one source, and truncation was
indistinguishable from any other parse failure.

**Task-aware worker reasoning** (`jarvis/types.ts`, `jarvis/worker.ts`, `jarvis/plan.ts`):
`JarvisWorkerMode = 'extraction' | 'analysis'`, app-decided by the planner. Extraction declares
`{ taskProfile: 'tool_use', readOnly: true }` → task class `read` → the route's safe floor; on
DeepSeek Direct that is `none`, and the transport sends `thinking: { type: 'disabled' }`.
Analysis keeps `{ taskProfile: 'tool_use' }` → `tool_workflow` → the `low` band it had. Parent
synthesis is untouched and keeps its own profile. A route with no effort control records
`reasoningMode: null` and runs exactly as before.

**Visible JSON budget** (`jarvis/types.ts`, `jarvis/worker.ts`): `maxWorkerTokens` is the visible
allowance (1,600 → 2,400); the reasoning reserve is added on top at the provider boundary, so a
reasoning route's visible room is the same number. `WORKER_VISIBLE_TOKEN_FLOOR/CEILING`
(2,400/4,096) bound one attempt. A reply is classified as truncated when the provider reports
`finish_reason: "length"` OR the JSON scanner finds an unclosed object; a closed-but-malformed
object is a different failure and does not grow the budget. The single bounded retry gets a larger
visible allowance AND a compact-output instruction. At the ceiling the step fails with the named
limit — a bigger total is never assumed to fix JSON.

**Recording:** each analysis step persists `workerMode`, `reasoningMode`, `reasoningTokens`,
`parseFailures`, `truncatedAttempts` and `retries`; run usage aggregates `reasoningTokens`; `openAiStyleChat` now
reports `finishReason` and lifts `completion_tokens_details.reasoning_tokens` to the generic
`reasoning_tokens`, matching the OpenRouter transport.

**Unchanged:** strict schema validation, verbatim evidence verification, project isolation, the
two-attempt cap, timeouts, the no-tools worker, parent-only writes, and human approval.

**Guards:** `jarvisWorkerReliability.test.ts` — 16 focused cases: extraction resolves `none` and
analysis `low` on DeepSeek; synthesis keeps its band; unsupported routes resolve no effort; the
planner writes the mode; a truncated object grows the budget once and the retry is used; an
empty reply at the limit is treated as truncation; an exhausted budget is reported with its limit
and not looped; a malformed (closed) object does not
grow the budget; provider-failure recovery; an invented source is still rejected on retry; the
transport reports `finishReason` and reasoning tokens and sends `thinking: disabled` for
extraction versus `enabled/low` plus the 1,024-token reserve for analysis. `jarvisPhaseB.test.ts`
passes unchanged.

**Native build and acceptance (verified on the final build binary).** Windows GNU release build:
`gunnars-notebook.exe` 27,443,905 bytes, SHA-256
`06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA`; NSIS
`Gunnars Notebook_3.79.35_x64-setup.exe` 9,377,113 bytes, SHA-256
`D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02`. `smoke.mjs` passed on the
built binary, and `.e2e-tauri/atlas-jarvis-phase-b.mjs` passed every scenario A–N: direct path,
parallel workers, concurrency, dependency order, worker scope/isolation, Work Product create and
revise, pause/restart/reuse/resynthesis, cancel, approve/reject/restart approval, frozen project,
proactive OFF, operator turn not interrupting, worker failure. Approvals, worker isolation and
durable-run behaviour are unchanged.

**Live DeepSeek Direct acceptance (v3.79.35 final build, 2026-10-23).** ONE bounded three-worker
workflow on the same synthetic three-meeting-minute ground truth, real provider, isolated
database. 3/3 workers on `https://api.deepseek.com/chat/completions`, HTTP 200, `deepseek-flash`,
request body `thinking: {type:'disabled'}` with no `reasoning_effort` and `max_tokens` 2,400;
steps recorded `reasoningMode: none`. Parent synthesis unchanged (`thinking: enabled`,
`reasoning_effort: low`, `max_tokens` 3,224). 4 completion requests, **0 retries**, **0 truncated
attempts**, **0 parse failures**, every `finish_reason: stop`; 7,922 input / 4,942 output tokens
(576 reasoning, all synthesis); estimated **$0.008300**; peak concurrency 3, fair end-to-end ratio
2.70. Quality on the same ground truth: **15/15** findings cited, **2/2** contradictions, **4/4**
follow-up actions, **6/6** synthesis coverage; 24 validated findings, 24 references verified /
0 rejected. Baseline comparison is separate runs, not simultaneous: v3.79.34 had 5 requests,
$0.01661, 53.4 s workflow wall and one truncated extraction attempt. Isolation: production DB and
WAL byte-identical, production WebView2 profile untouched, isolated counts unchanged, zero action
steps, decoy project never reached a worker. Evidence:
[`docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md).

**Installed and first-launched (2026-10-23).** ONE current-user NSIS install (no elevation, no
automatic launch), then one normal launch through the existing Start Menu shortcut at 10:36 local.
Installed executable 27,443,905 bytes / SHA-256
`1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`; schema v42 unchanged; 78 of
82 tables byte-identical; project/register/document/Work Product/settings counts unchanged;
proactive monitoring OFF; Playbooks quarantined; no workflow started. Global and Notebook Atlas
read-only turns returned `OK` on DeepSeek Direct. **Not pushed.** Full record:
[`docs/GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](docs/GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md).
Unattended document creation remains uncertified without a configured fallback provider (the
v3.79.31 limitation is unchanged by this patch).

---

## v3.79.36 — Phase C M0 Playbook automatic-execution safety hotfix (INSTALLED — FIRST LAUNCH PASS)

**Status: M0 implemented, installed and first-launch accepted (2026-10-23).** The installed
Personal Pilot is **v3.79.36** (27,451,415 bytes, SHA-256
`49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`). One launch through the
existing Start Menu shortcut passed all focused checks: schema 42 unchanged, 78 of 81 tables
byte-identical, every business register unchanged, proactive monitoring OFF, automatic Playbooks
quarantined with `7 of 7` built-ins visible after the static-import correction, no Playbook execution
or tool write, no approval raised, and one read-only Atlas turn answered by DeepSeek Direct. Phase C
M1 and later remain planned; offline JARVIS and local-model benchmarking remain planned; the
quarantine stays `true`. No push was made. First-launch record:
[`docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md);
M0 report:
[`docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md).

The Phase C / offline audits confirmed two P0 defects: `evaluateThresholds()` called
`executePlaybook()` without the quarantine, master switch, hydration/test-provider, runtime-pause or
cancellation checks (a second automatic writer beside the loop), and Playbook tool calls carried
`subsystem: 'playbook'`, absent from `originRequiresHumanApproval()`, bypassing the loop's
`APPROVAL_REQUIRED_TOOLS` policy.

- **ONE fail-closed gate** — `src/renderer/lib/playbooks/automaticExecutionGate.ts` decides from
  trigger provenance, cancellation, quarantine, the SHARED `decideAutonomyStart()` decision
  (hydration, test-provider suppression, master switch) and the runtime status. A missing trigger,
  an absent runtime provider or a stopped/disabled provider denies.
- **Ingress + execution boundaries** — `startScheduler`, `runScheduledChecks`, `onEvent`,
  `onTimerEvent`, `evaluateThresholds`, `executePlaybook`, `executeStep`, `executeToolCall` and
  `resumeExecution` all consult the gate. `executePlaybook` refuses before `startExecution`, so a
  refused run leaves no execution record. `context.trigger || 'manual'` is gone.
- **Cancellation** — `PlaybookContext.cancellation` carries the loop's cycle token, checked between
  threshold playbooks, before each step and immediately before the tool boundary.
- **No duplicates** — a synchronous per-`playbook:project` in-flight set plus the 24 h cooldown.
- **Bound shared approval** — `'playbook'` is in `originRequiresHumanApproval()`; **every Playbook
  TOOL write** (derived from the ONE `isWriteOperationName()` predicate, not a hand-list) raises
  the card. The card and `executeApprovedAction` share `requiresBoundHumanApproval()`, so it is
  non-editable, argument-fingerprinted and one-shot. The run pauses (`paused`) and a VERIFIED
  completion continues AFTER the step; the approved write never runs twice. A stale card for a run
  that is no longer paused on that exact step is refused at `executeApprovedAction` through
  `isPlaybookApprovalLive`.
- **In-memory approval is not authority** — an automatic execution refuses an approval step; the
  queue remains a manual workflow pause only, and its resume point is the verified pending step.
  Cancel/reject/stop withdraws both the in-memory pause and the durable card. A restart discards
  `playbook:`-tagged cards and has no run to continue, so a stale approval cannot write. A run
  stopped at the 50-step cap is `failed`, not `completed`; a `brief_update` projection is refused
  in automatic execution and lifecycle-checked in a manual run.
- **Scaffold steps are refused** before any session or register write — a bulk scaffold cannot be
  bound to one card; it stays in the project Notebook.
- **Built-ins are statically imported** in `playbooks/index.ts`; the old runtime-variable
  `import(/* @vite-ignore */ path)` emitted no chunks, so the packaged Playbooks page was empty.
  `initializePlaybookEngine()` also calls `engine.initialize()` so event/timer ingress is wired.
- **CatchUp uses the verified step** — Approve/Dismiss call `approveStep`/`rejectStep`; they can no
  longer call `resumeExecution` without a step and restart at 0. A cancelled in-flight tool call
  settles as `cancelled`, not `failed`.
- **Restart discards PRE-BOOT Playbook cards** — the durable request is tagged
  `goalId: playbook:<execId>`; boot removes only rows whose `requestedAt` predates the process and
  merges the rest, because a card created after boot belongs to a live run. Chat/loop/JARVIS cards
  are untouched; JARVIS reconciliation simply finds no matching run.
- A latent stale-store read in `PlaybookEngine` (returning the constructor snapshot's always-empty
  `activeExecutions`) was fixed by reading the live store.

**Verification (PASS, rebuilt after the final independent review):** tsc 0 · full unit suite
**7,294 passed / 22 skipped / 0 failed** (421 files passed, 15 skipped) · ESLint **0 errors**
(4,194 standing warnings) · dedicated `playbookQuarantine` 31/31, `playbookApproval` 7/7 and
`playbookResume` 16/16 · updated `autonomySafety` 17/17. **Native (PASS, rebuilt binary):** smoke ·
autonomy-safety 26/26 · JARVIS Phase B all checks · Playbook approval 17/17. The threshold route
has no native UI and is unit/source-proven only. Not installed, not launched, not pushed. Do not
begin Phase C M1 or activate proactive monitoring without separate authorization.

---

## Offline JARVIS transport foundation (development working tree, 2026-10-24)

**Status: implemented and tested in development. Not installed, not pushed, not
production-certified. The installed release remains v3.79.36.** Full contract:
[`docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`](docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md).

A read-only local worker can now run the same bounded analysis a cloud JARVIS
worker runs, on the production **llama.cpp build 10453** and **Qwen3.5-4B**.
Preserved unchanged: durable run state/checkpoints, cloud-worker behaviour,
parent-only executor, mutation authority and write envelopes, human approval,
evidence verification, pause/cancel/restart/failure semantics, the Phase A
proactive master switch and the automatic Playbook quarantine.

- **One transport seam** — `src/renderer/lib/jarvis/transport.ts`. `cloud` is
  the default and is byte-for-byte the Phase B request. `local` is explicit and
  never falls back to cloud; cloud is never consulted in offline mode.
- **One local Rust command pair** — `jarvis_local_worker_status` and
  `jarvis_local_worker_chat` in `commands/jarvis_local.rs`. They accept ONLY the
  configured loopback endpoint, verify the production model/binary identity
  before sending content, and never call a cloud adapter, Ollama or
  `ai_text_chat_blocking` (which silently falls back to Ollama).
- **Offline is user-explicit.** A marker in the user's own message selects it;
  a model-requested local run without that marker is refused. No global AI
  setting or default route changed.
- **Local runs plan ZERO actions.** The plan validator refuses an offline action
  step and the executor refuses at runtime as well. The local model has no
  tools, no executor, no approval path and no write credential.
- **Budgets.** One attempt per local worker; max 3 calls and 16,000 total tokens
  per run (persisted); 300 s per-request ceiling (raised from 180 s when the
  closeout measured this machine's verified model answering the production risk
  worker in 187 s — the old cap refused work the runtime actually completes); 5
  sources at 2,000 chars each;
  sequential only (the server has one slot).
- **Three independent gates** are recorded per step: transport, parse and
  evidence. A 200 is not a parsed reply and a parsed reply is not a verified
  finding.
- **Deterministic local summary.** Offline synthesis is app-composed from
  validated findings; it is not a second model call.
- **Evidence refusals:** nonexistent reference, cross-project source, quote not
  present in the source, and a completion claim the worker cannot have made.
  Copula state descriptions remain valid extractions.
- **Not implemented:** autonomous offline execution, local writes, local model
  synthesis, local tool calling, a Settings toggle, or a live production-server
  acceptance run in this pass (the server was not running; the Rust contract was
  tested against an in-process fake server). No schema migration, installer,
  model download, credential operation or push.
- Guard: `src/renderer/tests/jarvisLocalTransport.test.ts` (17 cases) plus
  `commands::jarvis_local` Rust tests (10). Existing Phase A/B, autonomy-safety,
  Playbook-quarantine and Atlas-runtime suites must stay green.

---

## Offline JARVIS P0/P1 security remediation (development working tree, 2026-10-24)

**Installed production remains v3.79.36. Not installed, not launched, not pushed.**
The offline JARVIS local transport at `9bd8b8c8319c8097faf003edcb8a2dd86b587755` received an
independent **FAIL — REMEDIATION REQUIRED** review (1 BLOCKER, 4 HIGH, 4 MEDIUM, plus LOW
corrections). The remediation is implemented in the working tree; it has **not** been
independently re-reviewed, native-accepted or installed.

What changed, and what must not be undone:

- **Structured loopback boundary.** `commands/jarvis_local.rs` parses the endpoint with
  `reqwest::Url`: HTTP only, exact `127.0.0.1` / `[::1]` / validated `localhost` (normalised to
  `127.0.0.1`), no userinfo, query, fragment or path beyond `/`, configured port only. The client
  uses `redirect(Policy::none())` and `no_proxy()`; request and response bodies are byte-bounded.
  A redirected POST is never forwarded.
- **Pinned identity.** The expected model is pinned to `qwen3.5:4b` /
  `Qwen3.5-4B-Q4_K_M.gguf`; matching is exact (no substring, no legacy fallback).
  `buildVerified: null` is a REFUSAL. The preflight identity and the chat-response model must
  agree. `/props` is self-reported: this is configuration agreement, not cryptographic
  authentication.
- **Offline intent is durable and non-downgradable.** A run persists its originating intent and
  a consistency digest. Any local marker (including the goal's own offline wording) keeps the run
  local; load, resume, each drive iteration and every worker revalidate it. Conflicting, missing
  or edited state fails closed. `app_state` is not authenticated: a full record rewrite cannot be
  detected, and this is documented rather than claimed tamper-proof.
- **Goal/project authority is the user's, not the model's.** `start_jarvis_workflow` requires an
  explicit JARVIS marker in the user's own turn; a model-supplied goal cannot add a write, and a
  model-supplied project cannot create or conflict with the app-resolved scope.
- **Evidence and truthfulness.** A verified finding requires a quote that is present in the
  supplied source and is meaningful (not a bare id or one word). Completion claims are scanned in
  the claim, summary, contradictions and uncertainties. The output says
  **“Reference-validated — model-authored”**; quote presence is not semantic entailment.
- **Project-scoped documents.** Document text is read only when the document belongs to a
  knowledge base linked to the resolved project; no project means no document text.
- **Coverage disclosure.** The run persists and renders potentially relevant / retrieved /
  supplied / omitted counts, the collector and per-worker caps, the clipping limit, and a PARTIAL
  flag; an unestablished total is reported as UNKNOWN.
- **Cancellation and accounting.** A request id cancels the Rust HTTP request; the shared
  llama-server is never killed or restarted. Attempts (including failures/timeouts) are counted
  and checkpointed, so repeated resumes cannot bypass the local ceiling. Request/response bytes,
  messages, findings, evidence and quotes are bounded; measured and estimated tokens are
  recorded separately.
- **No global offline mode.** Explicit Offline JARVIS is still selected only by the user's own
  words; ordinary chat routing is unchanged.

Evidence: `docs/ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md` (matrix, test counts, limitations and
the preserved FAIL verdict). Native acceptance and a live `/props` build check remain **NOT RUN**.

---

## Offline JARVIS third-gate remediation (development tree, 2026-10-24)

**Installed release remains v3.79.36.** The offline JARVIS read-only transport and
the Phase A/B control plane were remediated after a second independent
**FAIL - REMEDIATION REQUIRED** review (N1-N9). This is development-tree work:
**not installed, not launched, not native-accepted, not pushed and not
production-certified.**

- N1: the exact production model path
  `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` is now required and
  normalised; a basename, traversal, encoded separators, alternate filename or
  legacy name is refused.
- N2: a structural instruction/content boundary means pasted or quoted material
  never authorises a runtime, project, document operation, task or action.
- N3/N4: every loaded run is reconciled against its validated plan; restored
  write-capable runs fail closed with `reauthorization-required`, and restored
  read-only cloud runs require a fresh explicit re-authorisation.
- N5/N7: stored evidence is revalidated against its sources, local synthesis and
  coverage are recomputed, and unread documents are disclosed rather than counted
  as supplied evidence.
- N6: a worker deadline is `local_timeout`; operator cancellation remains
  `cancelled`.
- N8: `samhliða greiningu`, `analyze ... in parallel` and
  `analyze ... separately` are accepted, but not from pasted content.
- N9: stored actions/stages/text are bounded, usage is recomputed conservatively,
  the 16,000-token local ceiling is enforced, malformed and oversized responses
  have distinct codes, and the UI says "Matched runtime identity
  (server-reported)".

Evidence and the per-finding matrix:
[`docs/ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).
Both independent FAIL reports are preserved:
[`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md)
and
[`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).

Gates for this development pass: `npx tsc --noEmit` 0 errors; full TypeScript
unit suite **7,382 passed / 22 skipped / 0 failed** (424 files); full Rust suite
**569 passed / 0 failed / 10 ignored**; ESLint 0 errors; native and live
provider 'props' acceptance **NOT RUN**. No installer, application launch,
Settings mutation, credential/DPAPI operation, model download, cloud AI call or
Git push was performed.

---

## Offline JARVIS fourth-gate targeted remediation (development working tree, 2026-10-24)

**Installed production remains v3.79.36. This work is not installed, launched,
native-accepted, live-provider accepted or pushed, and no independent review
PASS is claimed.** The third review verdict is preserved verbatim in
[`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md);
the full record is
[`docs/ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md).

- **P0 — the Notebook document can no longer become the instruction.**
  `src/renderer/lib/atlasRuntime/turnAuthorityInput.ts` is the ONE provenance
  decision. Notebook Atlas, Global Atlas and the renderer/Telegram bridge pass
  the operator's actual turn separately from the composed model prompt. With no
  `userMessage`, the authority message is EMPTY: JARVIS cannot start, no grants
  resolve, and `applyProvenanceToWriteEnvelope` forces `noWrite`. No
  first/last-marker selection is an authority boundary. `start_jarvis_workflow`
  reads only `context.trustedUserMessage`.
- **M1** — the live completion-claim rule is applied to a restored synthesis
  answer, contradictions and uncertainties; a completed cloud run without a
  valid synthesis cannot remain completed.
- **M2** — restored writes are credited only from durable `agent_action_log`
  attestations, never from editable `app_state`, an existing publication or an
  existing artifact. Stale cards are refused by `isApprovalLive`; approval
  deletion failure is reported.
- **M3** — usage is `max(stored, summed steps)`, malformed/negative values are
  clamped, a consumed budget is never lowered, and a completed model step with
  no usage record stops automatic continuation.
- **M4** — run, plan and source project scope must agree before a provider
  request; a cross-project source is excluded before it is sent.

Gates: `npx tsc --noEmit` 0 errors; renderer **7,400 passed / 22 skipped**;
Rust **570 passed / 10 ignored**; ESLint 0 errors; `lint:ps1` 19 clean; the new
fourth-gate suite 18/18. Native and live acceptance **NOT RUN**. No installer,
launch, production DB/Settings/credential operation, DPAPI, model download,
cloud inference or push.

---

## Offline JARVIS fifth-gate targeted authority and restore fixes (development working tree, 2026-10-24)

**Installed production remains v3.79.36. This work is not installed, launched, native-accepted, live-provider accepted or pushed. No independent review PASS is claimed.** The fourth independent review verdict is preserved in [`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md); the full record is [`docs/ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md).

- **P0 — a trusted typed turn is never reparsed.** `agentController` uses the surface-supplied message directly and derives a conservative instruction/content boundary. Direction labels (`User request:` etc.) and pasted email headers begin CONTENT. Only the instruction half classifies the turn, starts JARVIS, resolves rows, or authorises a write; the full typed text remains the model prompt and read-only context. A real controller turn with a pasted `User request: JARVIS: …` starts no workflow, resolves no grant and executes no tool.
- **P0 — Global Atlas vision provenance.** `ChatInterface` puts the vision description in the model prompt only. `userMessage` is the typed operator instruction. An image description containing a fake JARVIS command cannot extend authority, project scope or workflow intent; ordinary image questions still work.
- **P0 — Notebook Extract Tasks provenance.** The Results-panel click is a typed app-owned operation (`extract_tasks` + trusted selected project). The prior model analysis is UNTRUSTED prompt data. The controller refuses a malformed/missing project, binds the authority to that project, filters grants to one `create`/`task` grant and narrows the envelope to the task register. Malicious analysis cannot add project, calendar, artifact or publication writes.
- **HIGH — restored action attribution.** Every restored `kind: 'action' && status: 'completed'` step now requires exactly one applied action record with a matching durable attestation, result ids and project binding. `actions: []` deterministically fails the step and run; the synthesis is withheld and nothing is retried.
- **MEDIUM — project restoration.** Plan/run project identity must agree in both directions; a project-labelled source with no run project fails; cross-project sources fail; all before any provider request.
- **MEDIUM — exported engine.** `JarvisEngine.start` requires `userMessageTrusted === true`; omission refuses. No production bypass exists.
- **Ledger decision.** `agent_action_log` is not cryptographically authenticated. JARVIS attestations are exempt from the ordinary newest-1000 trim by id prefix (`jarvis-exec:`, `jarvis-action:`); no migration, DPAPI or secret store was added. `agent_log_clear` remains a whole-table limitation.

Gates for this fifth-gate pass: `npx tsc --noEmit` 0 errors; renderer unit suite **7,426 passed / 22 skipped / 0 failed** (442 files); Rust suite **571 passed / 0 failed / 10 ignored**; ESLint **0 errors** (4,271 standing warnings); `lint:ps1` **19 clean**; fifth-gate authority **22/22**; fifth-gate UI provenance **4/4**. Native WebView2 and live-provider acceptance are **NOT RUN**. No installer build, installation, application launch, production DB/Settings/credential operation, DPAPI/encryption operation, model download or cloud inference was performed.

---

## Offline JARVIS sixth-gate H1/H2/M1 fixes (development working tree, 2026-10-24)

**Installed production remains v3.79.36. This work is not installed, launched, native-accepted, live-provider accepted or pushed. No independent review PASS is claimed.** The fifth independent review verdict is preserved in [`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md); the full record is [`docs/ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md).

- **H1 — Notebook Extract Tasks uses the SELECTED canonical project.** `notebookTurnOperation.ts` no longer puts a display name into a JSON `projectId`; the typed `extract_tasks` operation carries the selected canonical id, `bindNotebookOperationToolCall()` binds a missing/blank id and refuses any other id or name, and `agentController` validates the project before inference and threads the selected project into `projectId`, `projectScope`, `namedProjectId`, mutation authority, grants, envelope and both executor loops. The operation can only create a task; other tools are refused before execution.
- **H2 — Icelandic pasted content cannot authorise writes.** `instructionBoundary.ts` normalises Unicode and recognizes Icelandic email/directive labels, and treats a workflow directive that follows an analysis/summarization request as CONTENT. A pasted `Frá:`/`Efni:`/unlabelled email with an injected `JARVIS:` command starts no run and writes nothing; a legitimate explicit Icelandic task request and an explicit `JARVIS:` analysis request still work.
- **M1 — restored state is not published before validation.** `JarvisEngine` has an explicit `unloaded`/`restoring`/`ready` phase; `get`/`list` expose nothing and `emit` is inert until every integrity/attribution/approval check has finished. The UI shows a restoring notice. `reconcileAwaitingApprovalsLoaded` removes the self-await deadlock. A matching attestation restores the verified run; a missing attestation, failed IPC or restart fails the run/step with synthesis withheld and never retries a historical write.
- **Ledger limitations unchanged.** SQLite attestations are not cryptographically authenticated, a compromised renderer/database editor can forge or delete records, `agent_log_clear` can delete JARVIS attestations, and lost attestations cause conservative failure on restoration. No tamper-proof state is claimed; no schema migration, DPAPI, key store or credential operation was added.

Gates for this sixth-gate pass: `npx tsc --noEmit` 0 errors; renderer unit suite **7,447 passed / 22 skipped / 0 failed** (430 files passed, 15 skipped); Rust **571 passed / 0 failed / 10 ignored**; ESLint **0 errors**; `lint:ps1` **19 clean**; focused H1 **9/9**, H2 **8/8**, M1 **4/4**, fifth-gate authority **22/22**, UI provenance **4/4**. Native WebView2 and live-provider acceptance are **NOT RUN**.

---

## Offline JARVIS final H2 write-authority hardening (development working tree, 2026-10-24)

**Installed production remains v3.79.36. This work is not installed, launched, native-accepted, live-provider accepted or pushed. No independent review PASS is claimed.** The focused H1/H2/M1 review kept H2 at HIGH; its five bypasses and the preserved FAIL report are recorded in [`docs/ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](docs/ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md) and [`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).

- **Explicit write intent only.** A JARVIS workflow may plan or execute a write ONLY when the explicit directive is the LEAD of the authoritative instruction half AND that instruction itself requests a task/document mutation. A directive after an analysis lead, a greeting, an email header, quoted/fenced text or a later clause is content. `jarvisWriteAuthority()` is the ONE decision used by the controller, `authorizeJarvisToolStart` and `JarvisEngine.start`; no model argument or retrieved text can widen it.
- **Heuristic boundary, fail-closed writes.** `instructionBoundary.ts` now recognizes `Sendandi`, `Móttakandi`, `Viðfangsefni`, `Dags.` and the other Icelandic headers in colon and colon-less forms, Markdown emphasis, Unicode/case/whitespace variants, plus `Gerðu/gerið samantekt`, `Taktu/takið saman`, `Dragðu saman`, `Farðu yfir`, `Lestu yfir`, `Yfirferð`, `Greining` and English summarize/analyse/review leads. Greetings are a PREFACE for embedded-directive detection only, so `Hæ, búðu til verkþátt` still works. This is not a proof of operator intent — it is a deterministic boundary that refuses writes when uncertain.
- **The five reproduced bypasses are closed** (`Sendandi:`, colon-less `Frá`, `**Frá:**`, greeting, `Gerðu samantekt`): real controller + real executor → 0 workflow starts, 0 action steps, 0 create/task grants, 0 task rows, no approval bypass, no project expansion. The injected `create_task` action may be attempted and is refused.
- **H1 follow-up.** A typed `extract_tasks` operation skips continuity, so an unrelated proposal set can no longer intercept it; the operation remains narrowed to `create_task` in the selected project.
- **M1 follow-up.** An unexpected exception during restoration clears and withholds every unverified restored run, records `getRestoreError()`, publishes an empty settled snapshot and never retries a historical write.

Gates: tsc 0; renderer unit suite **7,497 passed / 22 skipped / 0 failed** (433 files passed, 15 skipped); Rust **571 passed / 0 failed / 10 ignored**; ESLint 0 errors on changed files; focused H2 46/46, H1 3/3, M1 1/1, existing JARVIS gate suites 97/97, Phase B/offline/autonomy/Playbook batch 208/208. Native WebView2 and live-provider acceptance are **NOT RUN**.
---

## Shared write-authority boundary for ordinary Atlas chat (development working tree, 2026-10-25)

**Installed production remains v3.79.36. This work is not installed, launched, native-accepted,
live-provider accepted or pushed. No independent PASS is claimed.**

The independent verification of `96aeb152` confirmed the five original H2 JARVIS injection
bypasses, H1 and M1 fixed, and ONE reachable HIGH remained: ordinary Atlas chat could authorize and
execute a write even though `instructionBoundary.writesAllowed === false`.

- **Root cause.** Only the JARVIS path consumed the instruction/content boundary's write refusal.
  The chat controller built grants, the write envelope, the turn mutation policy, direct CRUD,
  confirmations, autopilot and the document-turn grants from `boundary.instruction` — which, for a
  long unseparated message, is a first paragraph that still contains the injected tail. The
  boundary said no; every downstream consumer disagreed.
- **ONE decision.** `atlasRuntime/instructionWriteGate.ts` is the shared carrier. It opens only on
  a non-empty instruction with `reliable === true` AND `writesAllowed === true`. The controller
  computes it once per turn and applies `gateWriteGrants`, `gateWriteEnvelope` (LAST, so no
  widening rule can undo it) and `gateTurnMutationPolicy`. Direct CRUD, confirmation, continuity
  `apply`, autopilot enable/disable, the document-turn authority and the legacy `processRequest`
  path all consult it; `deriveTurnWriteAuthority` re-runs the boundary itself so deterministic
  sub-paths are fail-closed on their own. A denied turn is also not stored as a scope a later bare
  confirmation could inherit.
- **Legitimate writes are untouched.** `Búðu til verkþátt sem heitir "Steypa".`, English task
  creation, Notebook Extract Tasks, read-only JARVIS analysis, an explicit JARVIS write at the
  instruction lead, long summarisation and the existing bound approval path all behave as before.
- **Plan builder fail-closed.** `buildJarvisPlan` now requires `writesAuthorized === true`
  (omission plans no action); `JarvisEngine.start` applies the same rule at execution. All
  production callers pass the validated decision; fixtures that emulate the engine now pass it
  explicitly.
- **Restore-error surface.** `useJarvisStore.restoreError` + `JarvisWorkflowPanel` state that saved
  history could not be verified, with no false completed status, no raw error/path, and no
  suggestion that anything was undone. Restoration itself is unchanged: unverified runs are
  withheld and never replayed.
- **The boundary is a deterministic heuristic, not proof of operator intent.** What changed is that
  its refusal is binding on every ordinary-chat mutation path.
- Evidence: [`docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`](docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md).
  New suites: shared boundary 19/19, plan fail-closed 5/5, restore visibility 1/1, restore panel
  2/2; all JARVIS gate suites 265/265.
- Gates: tsc 0; full renderer **7,524 passed / 22 skipped / 0 failed** (437 files passed, 15
  skipped); Rust **571 passed / 0 failed / 10 ignored**; ESLint 0 errors; `lint:ps1` 19 clean.
- **Native synthetic acceptance ran 2026-10-25 — CONDITIONAL.** An isolated build of this reviewed
  working tree (binary SHA-256 `5BEB7123…F0457`, no bundle) ran against a separate data root and
  WebView2 profile with the production Qwen3.5-4B GGUF on an isolated `llama-server`
  (build `b10453-3cb7ffb1a`). Shared write-authority **17/17**; real Offline JARVIS completed a
  three-document/three-worker analysis with **8/8 verbatim evidence quotes** and grew a paused
  checkpoint without duplicate work; local write refusal, cancellation, fail-closed dead endpoint
  and zero cloud egress passed. **Required register-wide case A did not complete** (one risk worker
  produced 0 grounded findings and the run failed closed); vision provenance, Notebook Extract
  Tasks project binding and the restore-error UI were **NOT RUN**; explicit cross-document
  contradiction classification was absent. Evidence:
  [`docs/ATLAS_OFFLINE_JARVIS_NATIVE_SYNTHETIC_ACCEPTANCE.md`](docs/ATLAS_OFFLINE_JARVIS_NATIVE_SYNTHETIC_ACCEPTANCE.md).
  Uncommitted and unpushed.

---

## Offline JARVIS pause/resume attempt accounting — post-acceptance stabilization (development working tree, 2026-10-25)

**Status: implemented and accepted in an isolated native build. Not installed, not pushed, not release-authorised. Production remains v3.79.36. The earlier native synthetic acceptance PASS and its CONDITIONAL report are preserved unchanged.**

The baseline acceptance PASS exposed a real budget defect: pausing during an in-flight local worker consumed one of the plan's three worker attempts, so a resumed three-worker run could exhaust its ceiling before the final worker. The cause was `run.usage.attempts` being incremented before dispatch and decremented only at the step level on a pause; the run-level count kept the abandoned attempt.

### ONE accounting ledger

[`src/renderer/lib/jarvis/attemptLedger.ts`](src/renderer/lib/jarvis/attemptLedger.ts) now owns the rules. The facts are separated:

- `attempts` — invocations started, monotonic, audit only. **Never decremented.**
- `providerAttempts` — actual requests **dispatched**, monotonic, never refunded.
- `workerBudgetAttempts` — dispatched attempts charged to the three-worker plan budget.
- `recoveryAttempts` — dispatched attempts charged to a **separate, bounded** operator-pause recovery allowance (default 3).
- `recoveryOverflowAttempts` — a real attempt that could not fit the allowance; the run fails rather than silently retrying.
- `preDispatchCancellations` — invocations that provably never sent a request.
- `attemptLedger` — bounded per-attempt records (id, step, dispatched, disposition, charge, committed, measured tokens, pre-call estimates).

**The three-worker limit is NOT raised.** The hard provider ceiling is `3 planned + 3 recovery = 6` actual requests. An operator pause of a dispatched request is charged to recovery, not to the plan; the retry that completes is charged to the plan. With three recovery slots used, `resume` refuses **before sending** and fails with the measured counts. A completed worker is never repeated.

### Dispatch is a fact, not an inference

`jarvis_local_worker_cancel` now returns `{ cancelled, dispatched, responded }`, and every local chat failure/success carries a `dispatchState`. Rust sets `dispatched` immediately before the HTTP send future is polled and `responded` when a response arrives. A proven non-dispatch is the only free outcome; `unknown` is charged conservatively. The renderer transport waits (bounded) for the cancel fact, and the worker propagates it. A timeout is always a real provider attempt.

### Resume and restart

- A reservation is checkpointed **before** the request. Boot recovery finalises a still-pending reservation as a dispatched attempt (conservative), including on a paused local run.
- `reconcileAttemptCounters` is monotonic: a stored/edited run can never lower a consumed provider budget.
- `recomposeLocalSynthesis` now keeps the synthesis step **pending** on a non-terminal local run with outstanding analysis steps. Previously a restored paused run marked synthesis `failed` before its workers ran, so a restart/resume could complete all three workers and still fail with no synthesis.
- A late response is never committed; its measured usage is still recorded.

### Truthful UI

`JarvisWorkflowPanel` shows provider attempts, `recovery N/3`, measured responses, and an explicit “recovery allowance exhausted — resume will be refused” warning. Pre-send pauses are shown as costing no provider attempt.

### Evidence

- Unit: **7,565 passed / 23 skipped** (441 files passed, 16 skipped); new `jarvisAttemptAccounting.test.ts` **11/11** covering the ten mandatory scenarios plus a reservation-before-send case.
- Rust: **572 passed / 0 failed / 10 ignored**; `commands::jarvis_local` **22** tests, including dispatch/response/cancel facts.
- `tsc 0`, ESLint **0 errors**, `lint:ps1` **19 clean**.
- Native isolated WebView2 delta: **45/45 PASS** on the pinned `Qwen3.5-4B-Q4_K_M.gguf`, llama.cpp `b10453-3cb7ffb1a`. A: pause mid-inference → 4 provider attempts / 3 worker-budget / 1 recovery → completed, 12 findings, 0 actions. B: same pause → process restart → restore paused → resume completed, same counters, 12 findings. C: 3 repeated pauses → recovery 3/3 → resume refused before a fourth request. Production DB/profile/install binary unchanged.
- Evidence: [`docs/ATLAS_OFFLINE_JARVIS_PAUSE_ACCOUNTING_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_PAUSE_ACCOUNTING_REMEDIATION.md), [`docs/ATLAS_OFFLINE_JARVIS_POST_ACCEPTANCE_PREFLIGHT.md`](docs/ATLAS_OFFLINE_JARVIS_POST_ACCEPTANCE_PREFLIGHT.md), [`docs/acceptance-evidence/2026-10-25-offline-jarvis-pause-delta/`](docs/acceptance-evidence/2026-10-25-offline-jarvis-pause-delta/).

**Limitations:** exact tokens for an abandoned in-flight request are unknowable (estimates preserved, marked unmeasured); the recovery allowance is bounded at 3 and not UI-extendable; a restart conservatively charges a pending reservation; the 300 s worker timeout is a limit, not a guarantee. No schema migration; the ledger rides in the existing `app_state` run document. No cloud fallback, no writes by this offline path.

**Release status: preflight preparation only.** The native delta passes; an independent review, an installer build and installation remain separate authorisations. Production v3.79.36 remains installed.

---

## v3.79.37 — RELEASE CANDIDATE PREPARATION (in progress; production unchanged)

**Status: v3.79.37 preparation IN PROGRESS. Installed production remains v3.79.36.**
An isolated, unbundled v3.79.37 executable is built and accepted only against isolated synthetic
data. **No NSIS installer was built, no installation or upgrade was performed, and installed
production was never launched.** Installer construction, installation and first launch remain a
SEPARATE authorisation gate.

### Acceptance state that supersedes earlier development-tree notes

- **Native synthetic acceptance: PASS** — the later closeout,
  [`docs/ATLAS_OFFLINE_JARVIS_NATIVE_ACCEPTANCE_CLOSEOUT.md`](docs/ATLAS_OFFLINE_JARVIS_NATIVE_ACCEPTANCE_CLOSEOUT.md),
  supersedes the earlier CONDITIONAL result. The CONDITIONAL report is preserved unchanged under
  `docs/acceptance-evidence/2026-10-25-offline-jarvis-closeout/preserved-original/`.
- **Post-acceptance pause/recovery stabilization: PASS** — 45/45 isolated native delta.
- **Independent Offline JARVIS release preflight: PASS** — preparation authorised only.
- **v3.79.37 RC preparation: in progress** (this record).

### Gate 1 remediation — the latent full-message tool-authority MEDIUM

A trusted message whose FULL text fails the write-authority boundary
(`JARVIS: create a task` followed by a long pasted section) previously allowed
`authorizeJarvisToolStart` to re-derive `writesAuthorized: true` from the NARROWED instruction.
Current routing prevented exploitation, but the trust contract was unsafe.

- `src/renderer/lib/jarvis/turnAuthority.ts` mints ONE frozen, WeakSet-branded
  `JarvisTurnAuthority` per trusted turn from the **full operator message**.
- The interactive controller passes the **full** `trustedUserMessage` plus the grant into every
  execution context; `start_jarvis_workflow` accepts ONLY a valid grant, refuses a supplied text
  that differs from it, and ANDs the grant's decision with a recomputation from the same full text
  (narrow-only). Missing provenance fails closed. Telegram/renderer-bridge callers, which supply
  neither, are unchanged and remain refused.
- Permanent regression: `src/renderer/tests/jarvisFullMessageToolAuthority.test.ts` (12 cases),
  driving the real controller, executor, bridge handler, planner and authority functions. The
  denied turn produces zero write-capable actions and zero synthetic database writes.
- `ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md` records the corrected contract.

### Version identity

`package.json`, `package-lock.json` (root and `packages[""]`, previously stale at **3.68.1**),
`src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json` all declare
**3.79.37**. The Tauri identifier stays `com.gunnar.notebook`; the RC is distinguished by version,
binary hash, source identity and test metadata, never by changing production installation identity
or data paths.

### Local runtime prerequisites (Gate 3)

`jarvis_local_worker_status` now returns an ADVISORY `prerequisites` block: the pinned
machine-specific GGUF path, whether the file is present and its size, the qualified build, the real
300 s per-request ceiling, and troubleshooting guidance. **Free-memory telemetry is explicitly
reported as unavailable and is never turned into a threshold or a forced disable** — no RAM
guarantee is claimed. Failure messages now name the pinned path and build.

The pinned local model path
`C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` is a **machine-specific deployment
dependency**, not a portable default. The validated runtime remains Qwen3.5-4B Q4_K_M on llama.cpp
build 10453, with no cloud fallback and the existing CPU/context settings.

### Remaining limitations (unchanged unless stated)

- A local worker request may take up to **300 seconds**; that is a ceiling, not a guarantee.
- Operator-pause recovery is bounded at **3**; after 3/3, resume is refused before sending.
- Cross-document contradiction classification is deliberately narrow (same proposition, opposite
  negation, different document sources); a rewording or a different amount/date is not a conflict.
- Icelandic task/project vocabulary remains heuristic: a legitimate long or ambiguous write request
  may be REFUSED safely rather than guessed.
- SQLite action attestations are **not cryptographic**; a compromised renderer/database editor can
  forge or delete them, and a lost attestation fails closed on restore.
- The local model path and available free memory are environment requirements; the application does
  not verify RAM.
- Cloud vision was **not certified** in the offline acceptance; the offline path makes no cloud call.
- Some local synthesis/UX surfaces may display raw epoch values or English-labelled synthesis.
- Offline JARVIS is **read-only analysis**; it is not full Offline Atlas tool autonomy.

### Not authorised by this preparation

No NSIS installer, no installation/upgrade, no installed-production launch, no production
database/Settings/schema write, no model or llama.cpp replacement, no cloud inference and no Git
push. Production remains **v3.79.36**.

### Isolated installer acceptance - BLOCKED (2026-10-25)

The separately authorised isolated installer gate could not start: **no disposable Windows
environment is available**. Hyper-V and Windows Sandbox are both disabled (and the non-admin session
cannot enable them), no third-party hypervisor or VM image exists, WSL is not installed, and the only
profile is production (`C:\Users\goe`, OneDrive-redirected Desktop,
`%LOCALAPPDATA%\Gunnars Notebook`, `%APPDATA%\com.gunnar.notebook\backups`). The installer was
therefore **not executed**. Frozen installer identity was verified read-only: 9,446,896 bytes,
SHA-256 `7B86FDF5...6D6C`, FileVersion 3.79.37, **unsigned**. The expected installed payload
`B9BD44E6...` remains unverified until Gate 3. Production remains v3.79.36 and byte-identical.
Record: [`docs/V3_79_37_ISOLATED_INSTALLER_ACCEPTANCE_BLOCKED.md`](docs/V3_79_37_ISOLATED_INSTALLER_ACCEPTANCE_BLOCKED.md).

---

## Personal single-machine development policy (2026-10-25)

Gunnars Notebook is a **private, single-user, single-machine** application built for its owner and
the existing Windows workstation. It is **not** a commercial product, **not** intended for public
distribution, and does **not** need to support arbitrary PCs, users, hardware or external
customers. Machine-specific paths and configuration are acceptable when verified and documented.

- **Target environment:** Windows 11 Enterprise 25H2, Core Ultra 7 255U, 32 GB RAM, integrated
  graphics; installed **v3.79.36**; SQLite **schema 42**; Qwen3.5-4B Q4_K_M; llama.cpp **10453**;
  existing project/document/register infrastructure.
- **TRACK A — frozen v3.79.37:** installer archived at
  [`release-archive/v3.79.37/`](release-archive/v3.79.37/RELEASE_MANIFEST.md) (9,446,896 bytes,
  SHA-256 `7B86FDF5…6D6C`, unsigned, **never executed**); production v3.79.36 preserved; no feature
  creep. The installer-upgrade path is **UNVERIFIED**.
- **TRACK B — Atlas capability development:** inventory first, then gaps and a proposed order.
  Capability baseline:
  [`docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md`](docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md).
  Do not start a new development phase until the owner authorises it.
- **External Windows installation test is not a release prerequisite.** The isolated installer
  acceptance is **BLOCKED** (no disposable environment) and the BLOCKED verdict is preserved. Do
  not require a second computer, enable Hyper-V/Sandbox, create accounts, request elevation, modify
  VBS/endpoint security, or execute the installer in the production profile to clear a gate.
- **Testing:** isolated synthetic data and controlled native builds where isolation is demonstrable;
  environment-variable isolation is not installer isolation; mark unavailable tests **UNVERIFIED**;
  never test destructive installation behaviour against production.
- **Reliability:** no silent data loss; correct project identity and scope; durable history;
  human authorisation for consequential changes; traceable results; pause/resume and crash
  recovery; no duplicate writes; correct backup/rollback; explicit uncertainty; truthful completion.
- **Restrictions unless separately authorised:** no production app launch, production DB/Settings
  write, installer execution, Windows security/virtualization change, DPAPI/credential/salt
  operation, model/runtime replacement, cloud inference, Git push or unrelated process termination.

Policy: [`docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md`](docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md).

---

## ONE ATLAS — cloud-first DeepSeek primary closeout (2026-11-02; builder acceptance)

**Status: implemented, unit-tested and native-accepted on the changed source. This is a builder
acceptance, not an independent review and not an installer release.** Evidence:
[`docs/acceptance-evidence/2026-11-02-one-atlas-cloud-reliability/REPORT.md`](docs/acceptance-evidence/2026-11-02-one-atlas-cloud-reliability/REPORT.md)
and its `native-cloud-acceptance-closeout.json` (49/49 on the changed-source binary, SHA-256
`89BB62E679A56095B038E6EBA75E4C9BF23465D8083C27CFC25EDDA9A4296115`). No schema migration, no new
executor, no second task API and no second validation system.

**Baseline:** branch `feat/atlas-b2-project-intelligence`, HEAD `6bc537df…`, tree `5d5c57bd…`;
installed 3.79.38-rc.1, SQLite schema 44. The accepted native run used the changed-source
unbundled release build, which postdates every changed production file. No installer was built,
installed, tagged or pushed by this closeout.

### What is now true

| # | Claim | Status | Evidence |
|---|---|---|---|
| 1 | ONE ATLAS is cloud-first; a fresh profile defaults to the pinned `deepseek/deepseek-v4.1-flash-1017` | **IMPLEMENTED + INTEGRATED + TESTED** | `defaultCloudRoute.ts`; `AI_SETTINGS_DEFAULTS`; Rust `default_settings()` and the `settings.ai_provider` column default; native fresh-DB `openrouter/openrouter`; `defaultCloudRoute.test.ts` 9/9 |
| 2 | Explicit model/provider choices are preserved (OpenRouter model, Gemini Direct, DeepSeek Direct, custom endpoint) | **IMPLEMENTED + TESTED (unit)** | `resolveCloudSelection` explicit branch; `modelPicker` / `cloudFallback` / `cloudProviders` tests. Live Gemini **NOT VERIFIED** (credential stored; not exercised) |
| 3 | Local Qwen remains available for explicit/offline use | **IMPLEMENTED + PARTIAL** | `routeTurn` honours `aiProvider='ollama'`; a real `qwen3.5:4b`/`llamacpp` request succeeded in the prior isolated run; no interactive local turn in the 2026-11-02 closeout |
| 4 | Cloud consent is required and unchanged; no credential → local with an explicit app-authored notice | **IMPLEMENTED + INTEGRATED + TESTED** | `cloudConsent.ts`; native consent bound to project + model on every cloud leg; `routeTurn` policy; `cloudConsent` / `cloudFallback` suites |
| 5 | Effective-model attribution: requested vs provider-reported | **IMPLEMENTED + INTEGRATED + TESTED** | `turnAttribution.ts`; durable assistant metadata after restart carries `model` / `provider` / `route` / `reportedModel` / `modelIdentityVerified`; `turnAttribution.test.ts` 9/9 |
| 6 | `create_task` recovers an explicitly stated owner/date or refuses before writing | **IMPLEMENTED + INTEGRATED + TESTED** | `taskRequestedFields.ts` + the `toolExecutor` completeness gate; 26 unit cases; native closeout run: model args `null`, row written with `Anna Jónsdóttir` / `2026-11-15` |
| 7 | Approval, duplicate and exactly-once contracts | **IMPLEMENTED + TESTED** | Existing `wasApplied`, proposal-bound branch untouched; native exactly one row + durable operation log + undo recipe |
| 8 | Gemini and alternative cloud models remain selectable | **IMPLEMENTED; live NOT VERIFIED** | `cloudProvider` union includes `deepseek`; `getCloudServicesInOrder`; unit coverage of explicit Gemini / alternative-model selection and identity labels |
| 9 | No unauthorized cross-provider substitution | **IMPLEMENTED + TESTED** | consent recipients bind provider/model/endpoint; the fallback wrapper reports the provider that actually answered; `cloudFallback` 21 cases; native 13/13 requests target the pinned model |
| 10 | JARVIS / agent / tool boundaries | **UNCHANGED** | Cloud JARVIS workers remain read-only and tool-less; the parent alone writes through the ONE `toolExecutor`; offline JARVIS remains read-only analysis |

### Model-routing routes: implemented vs live-verified

- **DeepSeek V4.1 Flash 1017 via OpenRouter — LIVE VERIFIED.** Native 49/49; 13/13 model requests
  on the pinned id; durable attribution verified after a process restart.
- **DeepSeek Direct `deepseek-flash` — LIVE VERIFIED** for the frozen meeting-extraction benchmark
  (precision 100%; recall 85.7% / 71.4% over the 11-item synthetic corpus).
- **Gemini Direct — IMPLEMENTED, unit-covered, NOT VERIFIED live.** A stored encrypted Gemini
  credential exists in the production settings row, but it was not exercised: no authorised live
  run with an explicit cost ceiling was performed in this closeout.
- **Alternative OpenRouter models — IMPLEMENTED, unit-covered, NOT VERIFIED live** (not configured
  in this pass).
- **Explicit Local interactive turn — PARTIAL.** The prior isolated run completed a real local
  request; the 2026-11-02 closeout did not repeat an interactive local turn.
- **DeepSeek Direct end-to-end chat agent** — native JARVIS/acceptance evidence exists from
  v3.79.31–.35; the 2026-11-02 agent run used the OpenRouter snapshot.

### P-10 multi-action correction (development tree, 2026-11-02) and remaining limitations

- **One saved item may support more than one action — corrected.** The extraction prompt already asked
  for two proposals when one item names two actions, but `parseMeetingTaskExtractionReply` (and the
  service) refused the second as `candidate_duplicate`. That per-candidate gate is removed: the parser
  rejects only an IDENTICAL entry (same quote AND title for the same candidate), and the service admits
  one proposal per distinct canonical quote offset, scoped to the saved item. Identity is unchanged —
  the content anchor still includes the quote offset, `supersede_key`/`dedupe_key` still compose it,
  and the partial unique index on `(source_meeting_id, supersede_key)` for pending/approved rows still
  refuses two rows for the SAME evidence. Two different actions that reuse one quote are refused
  (`evidence_reused`); the same action returned twice is refused (`duplicate_action`) instead of
  creating a second row. No schema migration and no change to P-8a/P-11 approval semantics.
  A re-extraction that cites a DIFFERENT quote for the same action is a different identity by design
  (the anchor is the evidence); the app does not equate titles across quote offsets, so the reviewer
  must notice a re-quoted settled action before approving it again.

  The 2026-11-02 recall figures above (85.7% / 71.4%) were measured with the old gate. Re-verified in
  this pass: the native WebView2 flow passed **48/48 (A approved, B declined)** and **51/51 (both
  approved)** with two tasks and no duplicates across a restart, and a real DeepSeek Direct
  (`deepseek-flash`) run through the frozen corpus stored **both** item-9 actions with 100 % recall,
  precision, owner, date and evidence accuracy, 0 task writes. The pinned OpenRouter 1017 snapshot
  and Gemini were not exercised live; see `docs/ATLAS_RUNTIME_CURRENT_STATE.md` §28 for the
  benchmark's hedged-extra scoring caveat.
- **An ambiguous owner is stored as a compound assignee.** For "Anna Jónsdóttir og Jón Jónsson" the
  proposal carries the literal compound string rather than `needs_review`; the register has one
  `assignee` field and a human still approves the proposal.
- **A model-supplied owner on an item with no `actionBy` is stored as the canonical (lower-case)
  excerpt** quoted from the item text, because that is the field evidence the app can prove. The
  register matches assignees case-insensitively (`teamRollup`), so the person is not lost, but the
  stored case is the source excerpt rather than the model's spelling.
- **OpenRouter streamed token counts are estimates**, not provider-reported usage. DeepSeek Direct
  non-streaming calls return measured usage.
- **The full parallel unit suite is load-sensitive** (a few first-test module-load timeouts after a
  long LTO build); every flagged file passes individually. No product failure was found.

### What this is not

It is not a model-quality benchmark beyond the frozen 11-item meeting corpus, not an independent
review, and not an installer/release certification. Alternative cloud providers were not exercised
against a live provider in this environment.

### Alternative cloud-model acceptance (2026-11-02, uncommitted)

Part 2 of the P-10 closeout verified the routing contract at code/fixture level and left live Gemini
Direct **unverified**; no source, setting or credential was changed.

- **Selection:** a fresh cloud profile is `openrouter`/`openrouter`, and an empty OpenRouter model
  resolves to the pinned `deepseek/deepseek-v4.1-flash-1017`; explicit Gemini Direct, DeepSeek
  Direct, an explicit OpenRouter model or a custom endpoint always wins (`defaultCloudRoute.ts`,
  `defaultCloudRoute.test.ts`). Production remains `cloud_provider=deepseek`,
  `deepseek_model=deepseek-flash`, unchanged.
- **Fallback:** `getCloudServicesInOrder()` is primary + Gemini + OpenRouter; DeepSeek is never
  appended for another primary, and a fallback recipient must match the live consent grant
  (`FallbackCloudService.authorizedServices`). Explicit Local stays local.
- **Settings → Test Model** uses the on-screen route and verifies reachability, credential
  acceptance, the requested model and one native `atlas_probe` call. It does not verify the
  provider-reported identity, streaming, multi-step Atlas use, context, tokens, latency or a full
  agent turn.
- **Gemini Direct transport:** `nativeToolCapabilityForRequest('gemini', …)` is `'unknown'`, so the
  agent uses the textual ```action protocol. The Gemini adapter already supports native tools
  (`geminiService.chat`/`streamChat` convert schemas to `functionDeclarations`, parse
  `functionCall`, emit the native sentinel), and Test Model exercises that path. This is a
  conservative policy, not a demonstrated adapter limitation; the protocol was not changed.
- **Live status:** Gemini **Direct** was not exercised — no Gemini key is available to an isolated
  run without copying the production ciphertext, which this brief forbids. Prior evidence covers
  Gemini 3.1 Flash-Lite via **OpenRouter** only (2026-10-07, 5/6 dimensions, `edit-checklist` →
  `repair_refused`, older build). A live run needs either a disposable key via the isolated
  `GUNNARS_TEST_PROVIDER` override or an explicit one-time waiver for the app's own encrypted
  credential plus salt in a disposable root, with a declared spend ceiling.
- **Fixture evidence:** 440 unit tests (18 files) plus 51 passed / 5 skipped live-gated (7 files);
  native `cloud-seam-regression.mjs` PASS; native `atlas-e2e-failures.mjs` PASS; prior native
  consent closure 16/16. Full P-10-commit suite 8,878 passed / 25 skipped / 0 failed; Rust 707/0/11.
- **Native consent harness correction (later pass, 2026-11-02):** the full-suite blocker is fixed.
  `lib/cloud-consent.mjs` reads and verifies the real prompt and clicks the real button; `atlas-e2e`
  Part 4/Part 10 and new Part 30 pass; `one-atlas-cloud-fixture-acceptance.mjs` passes **34/34**
  (selection, consent, dispatch, tool call/execution/continuation, final reply, durable persistence,
  restart, attribution, denial, revocation, isolation, explicit Local; zero external requests).
  Fixed-host provider disclosure is component-verified; their native dispatch is NOT EXERCISED and
  **live Gemini Direct remains NOT VERIFIED**.
- **Live Gemini prerequisite:** a separately authorized disposable key is supplied through the
  existing isolated `GUNNARS_TEST_PROVIDER=gemini` / `GUNNARS_TEST_PROVIDER_KEY` override
  (memory-only, production root refused); the production credential and encryption salt are never
  read, copied or moved.
- **Legacy suite status (2026-11-02 closeout, updated 2026-11-03):** the consent path passes (Part 4,
  Part 10, new Part 30). The suite now reaches Part 23 and stops there on a stale state-report
  fixture (its `AF-303 er í vinnslu` message still expects a write; the accepted status authority
  correctly refuses it). Three genuinely stale fixtures were corrected across the increments:
  Part 14's self-consistent create is asked from the named project's page (the chat is
  project-scoped), Part 16 names `deadline_review` so it does not collide with the deterministic
  `get_project_overview` route, and Part 18's watched task uses a register-neutral title and the
  established `targetName` selector. The remaining failures are **application/authority coverage
  gaps and one stale fixture, not stale ids**: the HTTP bridge deliberately fails writes closed
  (Parts 12/13), and `watch_for_event` now has a target/event-bound chat grant (Part 18 passes 10/10;
  `docs/ATLAS_RUNTIME_CURRENT_STATE.md` §34). `create_mission` has a bounded CREATE-ONLY grant
  (Mission chat-creation authority, §32), and the companion status-update authority (§33) closes the
  RFI/deliverable lifecycle steps: Parts 19-22 pass in full when run with `GNN_E2E_AUTONOMY=1`
  (12/12, 16/16, 16/16, 17/17), because proactive monitoring is OFF by default and owns the
  semantic-event triggers and the Mission evaluator. The full suite is **not** claimed green: Parts
  12/13 remain the HTTP-bridge gap and Part 23 is the stale state-report fixture.
  **Task
  update by title (Parts 6/9/11) is corrected**: `entityPreflight` resolves the one task row on an
  update turn (project-scoped, full title), the resolver binds both its canonical id and its
  app-resolved name with a status-only field set, and all three native cases pass. Part 11's
  positive dash-variant LONG case now runs from LONG's own conversation; the original
  cross-conversation request is retained as a negative assertion (no write, no operation log).
  Legacy verdict:
  `CLOUD HARNESS CLOSED — LEGACY E2E PARTIAL`.
- **Native harness launches are fail-closed (2026-11-02).** `lib/test-launch-guard.mjs` validates an
  explicitly configured disposable data root before any process starts: inherited isolation
  variables are stripped, production data/profile and their ancestors are refused, and a
  blank/relative/malformed path refuses. Direct diagnostics use `lib/launch-isolated-app.mjs`;
  destructive cleanup must use `removeDisposableTestRoot()`. Guard: `npm run test:native-guard`. This
  follows an accidental production-root diagnostic launch that wrote no business rows but has no
  pre-launch hash; see `docs/ATLAS_RUNTIME_CURRENT_STATE.md` §31.
- **Verdict:** `ROUTING ACCEPTED — LIVE AGENT QUALITY UNVERIFIED`; the consent-correct test path is
  `MULTI-PROVIDER NATIVE HARNESS ACCEPTED`.

This is builder verification, not an independent review or a release. See
`docs/ATLAS_RUNTIME_CURRENT_STATE.md` §29 and
`docs/acceptance-evidence/2026-11-02-one-atlas-cloud-agent/ALTERNATIVE-CLOUD-ACCEPTANCE-2026-11-02.md`.

---

## 2026-11-03 — ONE ATLAS real JARVIS workday acceptance (builder acceptance)

A two-project Icelandic scenario (overdue task, upcoming deadline, meeting with decisions and
assignments, unresolved RFI, deliverable status, one active Mission, one notification-only event
watch, one pending proposal, and a same-name/same-reference isolation trap) ran as ONE workday on
the changed-source native binary against an isolated synthetic database. **76/76 native assertions
passed.** Full record: `docs/acceptance-evidence/2026-11-03-jarvis-workday/REPORT.md` and its
`workday-acceptance-report.json`.

- **Live intelligence:** DeepSeek V4.1 Flash via **DeepSeek Direct** (`deepseek-flash`), through the
  supported isolated test-provider override (`GUNNARS_TEST_PROVIDER*`; the key stayed in memory).
  The OpenRouter snapshot `deepseek/deepseek-v4.1-flash-1017` was **not** run (that would require
  copying production credential ciphertext + salt into the isolated root); it remains
  `LIVE CLOUD AUTHORIZATION REQUIRED`. This is a provider-route boundary, not a model-quality claim.
- **Stages:** Dashboard 17/17 (one briefing, correct counts, monitoring OFF, no writes); live
  workday plan 14/14 (8 read tools, no write, grounded Icelandic plan, trap not confused); task
  creation 14/14 (exact title/owner/due, exactly once, durable `appliedWrites` + verified
  confirmation); Mission/Watch 15/15 (explained read-only, one bound Mission, duplicate refused, no
  worker/Playbook); restart 12/12 (conversations, task, Mission/Watch, attribution and follow-up
  survive).
- **Defect fixed — project-page task creation was refused.** `classifyTurn` saw both `verkþátt`
  (task) and `verkefni` (project); `intent.registers` is built in `REGISTERS` order, so `firstOf`
  returned `project`, no `task` grant was issued, and the ONE executor refused `create_task` with
  `NO_MATCHING_GRANT`. `atlasRuntime/writeBasis.ts` now picks the register by the **earliest
  canonical noun the user wrote** (`earliestRegisterOf`), mirroring the positional rule already used
  for calendar sync. Guard: `workdayTaskCreateAuthority.test.ts`.
- **Defect fixed — Atlas could not explain its own Mission / event watch.** `list_reminders` printed
  only title/date/status, so a live model correctly refused to guess the objective, target or
  trigger. The existing read tool now states the commitment kind, Mission status/objective/canonical
  target, watch event trigger + bound entity + action, and the proactive-monitoring state. Read-only;
  no authority change. Guard: `workdayCommitmentsReadTool.test.ts`.
- **Recorded, not fixed:** the renderer AI-audit store still receives no chat-created rows
  (`ExecutionContext.aiSource` is set by no caller; the durable chat record is
  `metadata.appliedWrites` + `metadata.verifiedConfirmations`); the model is not pinned to Icelandic
  for non-Stage-B turns; duplicate-request wording is model-variable (the executor refuses either
  way). The exact OpenRouter 1017 snapshot is not live-verified in isolation.
- **Consent friction observed:** the six-turn workday made **10 provider requests**, each under its own
  per-request cloud consent (4 of them in the multi-tool Stage B turn). That was the harness choosing
  per-request approval; every prompt named `deepseek`/`deepseek-flash` and no other provider was
  contacted. The existing 30-minute conversation grant was not exercised in this acceptance.
- **Next-best-action feasibility:** `buildMorningBriefing()` can already identify the next meeting
  (`todayMeetings`) and can compute the nearest upcoming deadline from the same task read; one
  prioritised responsibility is not in the snapshot (counts only). Recommended later: add
  `nextMeeting` / `nextDeadline` and show a single pending proposal label — no model ranking, no new
  read.

No new agent, executor, router, Mission engine, briefing engine, schema migration, autonomous write,
installer, installation, push or tag. Production data, credentials and the installed application were
untouched.

---

## 2026-11-03 — cloud conversation consent & outcome accuracy (Phase B acceptance)

**Status: builder acceptance. No production source changed, no installer, no installation, no push.
Installed production remains v3.79.38-rc.1.** Phase A is committed locally at `dc4b756` (tree
`230d00c`); the acceptance record and its evidence are committed in this increment, and any later
consent-UI polish is committed separately in the following increment.

- **Consent modes, measured in the real app** (`.e2e-tauri/one-atlas-cloud-consent-modes.mjs`,
  **35/35**, deterministic fake provider): a four-provider-request turn costs **4 prompts** under
  per-request approval (`cloud_route` + 3 × `follow_up`) and **1 prompt** under
  `Allow for this conversation (30 min)`; a related turn in the same conversation/project costs
  **0**. A one-request grant is content-bound by design; the conversation grant is bound to
  provider + cloud provider + model + recipient list + conversation + project for 30 minutes.
- **The workday's 10 prompts were per-request mode, not a defect** (one per provider request:
  4+1+2+1+1+1). **No consent defect was reproduced, so the security contract was not modified.**
- **Invalidation, native:** another project, another model and another endpoint (changed through the
  real Settings form, no reload) each raise a fresh prompt naming the new destination; Clear Chat
  withdraws the grant; a denial sends nothing; a scoped denial leaves another project's grant alive.
  No provider request occurs while a prompt is open (dispatch counts [0,1,2,3]). Expiry and
  fallback-recipient behaviour remain unit-verified.
- **Duplicate Mission is application-truthful** (`.e2e-tauri/one-atlas-mission-duplicate-truth.mjs`,
  **19/19** across a restart): one row, the second request returns the handler's
  `Already monitoring …` refusal with no created-confirmation and no applied-write record, and
  `list_reminders` now gives the model the Mission's status, objective and canonical target. The
  earlier "no Mission is on record" wording came from a turn with no tool call; no denial-of-existence
  checker was added.
- **AI audit:** chat-created rows are already durably logged (`ai_operations_log` +
  `appliedWrites`/`verifiedConfirmations`). `ExecutionContext.aiSource` is not set by chat, so the
  header Actions panel (`useAiAuditStore`, autonomous-only by its own docstring) omits them. No store
  redesign; a future integration is one field plus a product decision.
- **Unchanged:** cloud-first DeepSeek routing, explicit Gemini/alternative selection, local Qwen,
  tool registry/executor, Mission/watch/task authority, event-watch notifications, JARVIS policy,
  Playbook quarantine, HTTP/Telegram authority, P-10/P-11 identity, briefing layout.
- **Not verified live in this pass:** fixed-host provider consent UX (OpenRouter / DeepSeek Direct /
  Gemini cannot be redirected to the fixture), and 30-minute expiry at native level.

Full evidence: `docs/acceptance-evidence/2026-11-03-cloud-conversation-consent/REPORT.md`.

---

## 2026-11-03 — cloud consent UI clarity (committed locally)

The consent contract and its behaviour are unchanged; only the copy now explains the
choice. On a **follow-up** provider request (`trigger === 'follow_up'`) `CloudConsentBar`
renders one compact explanatory paragraph above the buttons; the first route prompt does
not, because nothing has repeated yet.

- **EN:** "Allow this request only, or allow cloud requests in this conversation for 30 minutes
  to avoid repeated prompts. The 30-minute grant is limited to this provider, model, endpoint
  and project."
- **IS:** "Leyfa aðeins þessa beiðni, eða leyfa beiðnir til skýsins í þessu samtali í 30 mínútur
  til að sleppa endurteknum leyfisbeiðnum. Leyfið gildir aðeins fyrir þennan veitanda, þetta
  líkan, þennan endapunkt og þetta verkefnasvið."

Both choices remain present and per-request approval remains the primary button. The wording
does not imply the conversation grant covers another provider, model, endpoint or project,
authorises database writes, or survives revocation or expiry. No grant storage, duration,
binding, payload rule, revocation, expiry, fallback, approval gate, executor or routing
behaviour changed; no new consent component or consent logic was added.

**Verified on the changed-source native build** (unbundled; binary SHA-256
`F811EE97D62539B0015416754859B42AD8740A544714DEA70EF83CC35A7A4B5E`), isolated synthetic data and
a deterministic fixture provider: `.e2e-tauri/one-atlas-cloud-consent-modes.mjs` **45/45**, with
8 screenshots at 960/1280 px in EN and IS. Per-request (4 prompts / 4 requests), conversation
grant (1 prompt / 4 requests), related follow-up (0 prompts), project/model/endpoint
invalidation, Clear Chat revocation, denied requests dispatching nothing, the hint on follow-ups
only, no register row created by the consent sequence, and exactly one approved write. Unit:
`cloudConsent` 23, `cloudConsentProviders` 8 (2 new), `cloudFallback` 21, `aiRouting` 10,
`defaultCloudRoute` 9, `oneAssistant` 17, `turnAttribution` 9, `toolInvariant` 9,
`loopInvariants` 21, `i18nDiscipline` 6, `sourceEncoding` 4; `tsc` 0; ESLint 0 errors.

**Fixture-native only:** this proves the consent UX and contract, not live model quality.
Committed locally as `feat(atlas): clarify cloud conversation consent choices`; not pushed,
tagged, installed or deployed. Installed production remains v3.79.38-rc.1. Evidence:
`docs/acceptance-evidence/2026-11-03-cloud-consent-ux/REPORT.md`.
---

## 2026-11-03 — grounded current-state answers (local commit; installed release unchanged)

A live DeepSeek turn answered that no Mission was on record while an active Mission existed, with
no relevant tool call. `wasApplied()` had no result to inspect; the ONE claim checker validates
COMPLETED-CHANGE claims, not statements about what EXISTS. Model prose is not application evidence,
and a failed read is not an empty one. Local commit
`fix(atlas): ground current-state answers in authoritative records`; not pushed, tagged, installed
or deployed. Installed production remains v3.79.38-rc.1.

### What is supported

`atlasRuntime/stateQuestion.ts` (pure) recognises CURRENT-STATE existence questions only:

- **commitments** — Missions, Watches, reminders. The commitment family the user NAMED is answered;
  one family's rows never answer another ("no watches" cannot answer a Missions question).
- **tasks**.
- **proposals / pending approvals**. The read covers PENDING approvals only; a completed, cancelled
  or overdue approval question is REFUSED with a reason instead of being answered "none".
- Qualifiers: `any | active | pending | open | overdue | cancelled | completed`. Definitions,
  analysis, history and general conversation ("What is a Mission?") trigger no read. A hedged answer
  ("I'm not sure…") is never treated as a definitive absence claim.

### Scope rules

- Project conversation → that project's records only.
- Portfolio conversation (no binding) → all projects, explicitly labelled.
- "This project" with no binding → `ok:false, scope:'unknown'`; the answer asks WHICH project and
  names no project's records.
- An UNVERIFIED project scope (`turnProjectScope.kind === 'invalid'`) also fails closed to
  `unknown`; it is never widened to the portfolio.
- A different project's Mission/Watch/task is never evidence.

### Read outcome handling

- Success with matches → the facts, bounded (4 labels per family, 12 matches, long lists summarised
  by count).
- Success with none → a genuine empty read; a truthful "none" stands.
- Failure → `ok:false` with a reason, never `[]`; the correction says absence was not proven and
  names no unrelated record.
- Incomplete/unsupported qualifier → refused with a reason, never presented as empty.

### Prompt-time vs final verification

The controller builds the verified block from the SAME trusted `authorityMessage` the verifier uses,
before inference, and injects it through the ONE ContextBundle as high-priority `canonical_state`.
The bundle is project-scoped for a project turn and explicitly `global` for a portfolio turn — a
canonical candidate defaults to project scope and was being dropped when there was no project id,
which is why the dashboard turn previously carried no prompt evidence. The `checkTurnClaim`
`stateAbsence` verdict remains the last line of defence.

### Context budget

The block is bounded: at most four labels per family and twelve matches. The FIRST body line carries
the absence rule AND a compact state summary, because the LOCAL ContextBundle admits one
`canonical_state` line (150-char body limit, 300-char ceiling). If every later line is trimmed, a
truncated block still cannot be read as "none".

`LOCAL_DIRECTIVE_RESERVE_CHARS` 23,000 → **24,000** and `DEFAULT_LOCAL_CONTEXT_CHARS` 25,000 →
**26,000** in lockstep (persist **v35**), so the 2,000-char slack that IS the RAG budget is
unchanged. Measured: the assembled local directive is **23,520** chars (the new "Questions about
what exists NOW" behaviour block is 547 chars; the pre-increment assembly was 22,973, so the
increase is necessary rather than cosmetic). `atlasPrompt.test.ts` still passes. The slider
minimum was raised to 24,000 so a stored budget can never sit below the reserve; the maximum is
unchanged at 30,000.

### Evidence

- Fixture-native **51/51** on the changed-source binary (SHA-256 `6E319063…D3F7`): all prior cases
  plus portfolio prompt-time evidence, ambiguous "this project" in EN and IS, explicit project
  scope, a REAL failed authoritative read with recovery, truthful positive/negative claims, no extra
  provider request or consent prompt, no unintended writes, and restart persistence.
- Cloud-consent harness **45/45** on the same binary (consent contract unchanged).
- Unit: state classifier/evidence/absence, ContextBundle project + portfolio + local profiles, claim
  verification, write/Mission/task authority, project isolation, settings and encoding guards.
  `tsc` 0; ESLint 0 errors.
- **Not live-model-tested.** The fixture proves the application contract around controlled model
  output, not model quality. The model's own negative sentence is retained and immediately corrected
  (the established correction contract); the correction carries the truthful state.

---

## 2026-11-03 — Active cloud-consent indicator and one-click revocation (development tree)

**Status: implemented and builder-accepted on the changed-source native binary. Committed locally in
this increment; not pushed, tagged or installed.** Baseline: branch
`feat/atlas-b2-project-intelligence`, HEAD
`69bbdca666cbc3e405d22ba20abf90563cf3f97c`, tree `ccf460e06168a1269d56482d2b50649411b86d34`.
Installed production remains **v3.79.38-rc.1**.

A conversation-scoped cloud grant (30 min) used to be invisible once its prompt closed; only Clear
Chat or a later denial withdrew it. `CloudConsentStatus` now shows the live grant in the Atlas
header and offers one Revoke action. It is a VIEW of the existing `cloudConsent.ts` store — no new
permission system, timer service, router or authority.

- **Source of truth.** `listActiveConversationGrants(scope)` in `lib/cloudConsent.ts` is read-only
  and calls the SAME `matchesScope` predicate `authorizeCloudDispatch` uses. Only
  `scope === 'conversation'` qualifies; a one-request grant is never shown as standing permission.
  It returns identifiers + `expiresAt` only, never content or a credential.
- **Applicability.** The query is the live destination a real turn would use: the surface's
  `aiProvider`, plus `cloudProvider`/`cloudModel`/`recipients` from `cloudDispatchRecipients()`
  (primary + configured fallbacks), the conversation id and the project (or explicit portfolio
  `null`). A provider, model, endpoint, recipient-set, conversation or project change makes the
  old grant non-applicable — exactly as at dispatch.
- **Placement.** A thin strip in the Atlas header, mounted by `ChatInterface` (Global + unified
  Notebook) and `EnhancedChatPanel` (legacy Notebook). Copy: "Cloud access active · N min left ·
  provider · model · this project/all projects · Revoke". Multiple matching grants show a count and
  never present one as the whole permission. EN/IS keys in `i18n/locales/{en,is}/ai.json`.
- **Expiry.** `expiresAt` is the only authority; rendering never extends or recreates a grant.
  `useActiveConversationGrants` (`lib/useActiveCloudConsent.ts`) re-reads on a consent notification
  and one view-only timeout (15 s, shortened to the exact expiry), cleared on unmount/dependency
  change. It lives in its own module so the pending-prompt hook does not drag the provider factory
  into partial-mock surfaces.
- **Revoke.** Calls the existing `revokeCloudConsent({ conversationId, projectId })`: every grant
  (request AND conversation) for that conversation identity in THAT project; another
  project/conversation is untouched. The toast says conversation and project, never "this one
  30-minute grant". The API is not broadened, and dispatch still asks the store, so stale captured
  consent cannot bypass it.
- **Evidence.** 9 pure + 11 component tests; full unit suite **9,084 passed / 25 skipped / 532
  files**; `tsc` 0; ESLint 0 errors. Native
  `.e2e-tauri/one-atlas-cloud-consent-indicator.mjs` **39/39** on binary SHA-256
  `C183CA5F81007130275815EC9083FC455F638888256060DC337B991B0A6DBEAA` (no grant, per-request only,
  conversation grant, provider/model/project display, countdown without expiry extension, project
  and conversation isolation — including the Notebook `nb_` conversation — model-change
  invalidation/restoration, Revoke, next-request consent, Clear Chat, restart, no register writes,
  EN/IS screenshots at 960/1280). Re-run on 2026-11-04 on the same binary: **39/39** for the
  indicator plus the existing `one-atlas-cloud-consent-modes.mjs` **45/45**. Evidence:
  `docs/acceptance-evidence/2026-11-03-cloud-consent-indicator/`.
- **Limitations.** A grant for another provider/model is hidden by design (not applicable) but
  remains in memory until expiry. Multiple identical-scope grants are summarised and Revoke
  withdraws the whole conversation+project set (no per-grant revoke API exists, and none was
  invented). Wall-clock 30-minute expiry is unit-tested with the consent clock, not waited out
  natively. Fixture provider only. The installed app is unchanged.
- **Meeting-proposal review dialog.** It mounts the pending-consent bar but not this indicator.
  Its grant is bound to the distinct `meeting-extraction:<meetingId>` conversation identity, so a
  Revoke or Clear Chat in the chat surface cannot withdraw it; it expires after 30 minutes, and a
  later extraction does not prompt while it is live. Recorded as a known UI limitation, not fixed
  here (that would need its own native acceptance).

---

## 2026-11-04 — Windows release readiness assessment (uncommitted)

**Status: assessment only.** Committed source is `37112cbbf6019df7712862d7683fe61c4b92decc`
(tree `ee3db8c4e693b2e07bf5c9e40643614734391a2e`); installed production remains
**v3.79.38-rc.1** and was not launched or modified. No installer, tag, push, deployment or
production mutation. Full report:
[`docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md`](docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md).

- **Installed-baseline correction required.** `release-archive/v3.79.38-rc.1/BUILD_METADATA.txt`
  records source HEAD `98c9958`, but that commit declares **3.79.37**. The version-consistent
  installed baseline is **`6bc537d` / tree `5d5c57b`** (declares 3.79.38-rc.1; corroborated by the
  2026-11-02 cloud-agent acceptance). The installed exe `0AAD47…` vs standalone `D51B1B…` differs
  only by the documented three-byte NSIS `NSS` marker.
- **Source delta.** 14 commits / 72 source files (10,619 insertions, 532 deletions) since
  `6bc537d`, including a new Rust `commands/meeting_proposals.rs`, authority/claim changes,
  Mission/Watch authority, the unified briefing and the consent indicator. The current source still
  declares **3.79.38-rc.1**, so a new build would be indistinguishable by version.
- **Verified at current HEAD:** `tsc` 0; unit **9,084 passed / 25 skipped / 532 files**, 0 failed;
  consent native **39/39** and consent modes **45/45**; `lint:ps1` 19 clean; changed-file ESLint 0
  errors. Production-schema copy: schema 44, `integrity_check` ok, 0 FK violations, 82 tables.
- **Not green / not re-run:** full ESLint has **1 test-only error**
  (`meetingExtractionRealModel.benchmark.test.ts:147`, `prefer-const`); Rust last recorded
  **707 passed / 0 failed / 11 ignored** at `ea18271` and the Rust tree is unchanged, but it was not
  re-run; native smoke, Atlas E2E, JARVIS, Mission/Watch, Telegram/API and restart matrices were not
  re-run at HEAD.
- **No application BLOCKER confirmed. No next candidate exists.** Verdict:
  `RELEASE BASELINE NEEDS CORRECTION`. Next action: add the corrected provenance addendum, bump all
  five version owners, and build an unbundled audit baseline before any NSIS package.

---

## 2026-11-04 - P1-02 cloud-egress consent coverage (PARTIAL)

The full-system audit found feature-level cloud calls outside the ONE consent gate.
Artifact structure repair sent document structure through `getCloudServiceWithFallback()`
with no grant and no recipient binding; photo analysis sent image bytes with only an
`aiProvider` check. Further source inspection found the same shape in Gantt/risk/report/
digest/kickoff/scaffold/multi-document analysis, catch-up, Playbook AI steps, two bounded
Skills, Tilkynning extraction, meeting-minutes analysis, email import and finance parsing.

- **ONE new seam:** [`src/renderer/lib/featureCloudConsent.ts`](src/renderer/lib/featureCloudConsent.ts)
  reuses `buildCloudDispatchRequest` -> `authorizeCloudDispatchWithConsent` ->
  `getCloudServiceWithFallback({ allowedRecipients })`. It adds no consent store, router,
  executor, agent or provider architecture.
- **Two ways to be allowed:** an operation-scoped reuse of the enclosing turn's live
  authorization (artifact repair, a Skill inside a turn), or its own interactive grant with
  a `feature:<feature>:<subject>` conversation id. A feature prompt offers a PER-REQUEST
  grant only; a chat conversation grant never covers a feature. Headless operations with
  no applicable grant fail closed and send nothing.
- **One global prompt host:** `CloudConsentHost` is mounted once in `Layout` and renders
  only `feature:` requests (chat prompts stay in their chat surface). It sets
  `pointer-events-auto` so it remains clickable above a Radix modal.
- **Re-checked per dispatch:** `featureCloudService()` re-checks the grant before every
  `chat`/`streamChat`, so revocation or expiry stops the remaining requests of a
  multi-request operation. Recipients are never widened: a grant with no recipient list is
  refused.
- **Artifact repair** now requires a live turn authorization AND a matching project, and
  uses the recipient-constrained wrapper; otherwise `repair_unavailable` sends nothing.
  `ExecutionContext.cloudAuthorization` threads the turn grant into the ONE executor.
- **Coverage guard:** `p1CloudEgressCoverage.test.ts` classifies every production file that
  can construct a cloud service. A new unclassified call site fails the suite.

**Residual (why this is PARTIAL):** the autonomous-loop cloud planner
(`autonomousAgent/planningLayer.ts`) and JARVIS cloud workers (`jarvis/engine.ts`) still
transmit without a content/recipient-bound consent grant; non-chat explicit vision import
surfaces keep their documented user-action default. Native request-count acceptance was
NOT run. Evidence:
[`docs/acceptance-evidence/2026-11-04-p1-02-cloud-egress/REPORT.md`](docs/acceptance-evidence/2026-11-04-p1-02-cloud-egress/REPORT.md).
Verdict: **P1-02 PARTIAL - REMAINING EGRESS GAPS**.

---

## 2026-11-04 - P1-02a background cloud authority and native egress acceptance

P1-02 left two background paths outside the consent contract. P1-02a closes them without
adding a background permission.

- **Autonomous loop planning** (`autonomousAgent/planningLayer.ts`): a cycle may transmit only
  with a live, project-and-recipient-bound authorization supplied by its caller. The timer
  never mints one, so production plans locally; the code and an app-log line say so. A loop
  configured for "cloud" is therefore intentionally local until a background-cloud policy is
  designed; this is recorded, not hidden.
- **JARVIS** (`jarvis/engine.ts`): a cloud run obtains its OWN per-run interactive feature grant
  (`feature:jarvis_workflow:<runKey>`), held in memory only (never in the persisted run). Every
  worker/synthesis dispatch resolves a recipient-constrained `featureCloudService` that
  re-checks the grant. A restart loses it, so resume is refused rather than resurrecting consent.
  The run does not reuse the chat turn's grant: a chat payload grant does not cover the worker
  prompt set.
- **Headless** JARVIS/loop callers fail closed. Explicit Local is unchanged. No background
  permission, scheduler or prompt was added.
- `p1CloudEgressCoverage.test.ts` now classifies both paths as `feature-gate`; the only remaining
  named residual is non-chat `visionInput.ts`.
- Guard: `p1CloudBackgroundAuthority.test.ts`.
- Native: the risk-narrative feature prompt (denial/approval/request-only/chat-grant isolation/
  restart/Local/failure) and the JARVIS prompt (denial/approval) were exercised on an unbundled
  changed-source build against a localhost fixture. Photo cloud vision and artifact repair are
  not natively drivable with that fixture (fixed host / malformed structure) and remain unit
  evidence; see the evidence report.

Verdict: recorded in `docs/acceptance-evidence/2026-11-04-p1-02a-background-egress/REPORT.md`.

---

## 2026-11-04 - P1-02 final closure: non-chat vision and integrated acceptance

P1-02a left ONE named residual: `lib/visionInput.ts` defaulted `allowCloud` to true, so the
non-chat `EmailImportDialog` image-description path could send image bytes with no applicable
grant. That default is removed.

- **`describeImagesForChat` is now OPT-IN.** Cloud image description requires ALL of:
  `allowCloud === true`, a non-empty `allowedRecipients` list, and the recipient-constrained
  `cloudService` that a live grant produced. Anything else reads the image locally with
  `qwen3-vl`. `getCloudService()` remains only in `cloudNativeVisionAvailable()` as an
  `isConfigured` identity read.
- **Chat vision** passes the `cloudConsent` grant it already obtained, through
  `featureCloudService` so the grant is re-checked at dispatch and the recipient list is pinned.
- **Email import** obtains an interactive `vision_import` feature grant (bound to the selected
  project, provider/model/endpoint set and the screenshot set) before describing images through
  the cloud. Denial or no grant falls back to local vision. The normal `email_import` analysis
  request remains separately gated.
- **Coverage guard:** `p1CloudEgressCoverage.test.ts` has NO named residual; `visionInput.ts` is
  classified `constrained-authorization`. A new unclassified call site still fails the suite.
- Explicit Local stays local, a chat conversation grant does not authorize a vision import, and
  restart inherits no grant (the store is memory-only).
- **Native:** `one-atlas-vision-import-consent.mjs` drives the real EmailImportDialog and consent
  bar (denial, approval, restart, Explicit Local, request counts, imported-row project binding).
  **Artifact repair** is exercised natively by `artifact-journey.mjs` Phase 1 (8b). **Photo cloud
  vision** is exercised through the isolated `GUNNARS_TEST_PROVIDER` seam. Fixed-host providers
  are never contacted.

Verdict: `P1-02 CLOUD EGRESS CONSENT CLOSED` for the audited application scope; see
`docs/acceptance-evidence/2026-11-04-p1-02-vision-import/REPORT.md`.

---

## P1-03 — Mission and Watch commitment truthfulness (native-accepted, committed locally 2026-11-05)

**Status: NATIVE-ACCEPTED and CLOSED. Committed locally. Installed production remains
v3.79.38-rc.1; no installer, installation or push.** Native WebView2 acceptance ran on an unbundled
changed-source build (SHA-256 `A492A944C3240B1E56C6110F9193AE093200611C74B2A904F0F951F4BF94E1D0`)
against an isolated data root and a deterministic localhost provider: **81/81 checks**. Full evidence:
`docs/acceptance-evidence/2026-11-04-p1-03-commitment-truthfulness/REPORT.md` and
`docs/acceptance-evidence/2026-11-04-p1-03-native/REPORT.md`.

A stored Mission or event Watch is a **record of intent**, never proof that a background evaluator
is running. The old `create_mission` reply ("I'll keep on …") and `watch_for_event` reply
("Watching … I'll let you know …") were unconditional, while proactive monitoring is OFF by
default and evaluates neither. The Commitments panel, JARVIS's verified-state block, the Morning
Brief, register badges and the row-level "Monitor" toasts repeated the same persisted-only claim.

### One authoritative projection

[`src/renderer/lib/autonomousAgent/commitmentStatus.ts`](src/renderer/lib/autonomousAgent/commitmentStatus.ts)
is the ONE truthful decision. It separates the persisted row from the runtime that evaluates it:

- `readCommitmentRuntimeSnapshot()` reads `autonomousAgentEnabled`, the loop state, the event-trigger
  subscription and the commitment-runtime heartbeat. Missing input fails closed (not running).
- `deriveCommitmentTruth(row, runtime)` returns `monitoring` only when that row's evaluator is live;
  otherwise `saved` with a reason. Terminal/paused lifecycle states are reported as themselves.
- Missions need the loop's sweep; event Watches need the semantic event subscription; time-based
  reminders run on the app heartbeat independently of proactive monitoring (the established M1
  behaviour). The confirmation, `list_reminders`, the Commitments panel, JARVIS, the Morning Brief,
  the project briefing, Project Pulse and the register badges all use this one projection.

### State contract

| Persisted row | Runtime | User-facing state |
|---|---|---|
| Mission pending | monitoring OFF / loop stopped | **Saved — monitoring off**; not evaluated |
| Watch pending | monitoring OFF / event triggers not running | **Saved — monitoring off**; no notification |
| Mission pending | enabled, loop running | **Monitoring**; fallback sweep + target events |
| Watch pending | enabled, event triggers running | **Watching**; fires on the bound event |
| Time reminder/routine pending | commitment runtime running | **Scheduled**; fires while the app is open (startup recovery after a closed app) |
| Any row paused | — | **Paused**; not evaluated |
| Cancelled / expired / fired / completed / blocked | — | their own terminal label |
| Enabled but loop stopped | — | **Saved — monitoring not running** |
| Manual pause | — | event triggers stop too, so Watches are **Saved** |
| Automatic pause (interactive turn) | — | event triggers stay registered (a short pause must not drop a notification); Missions read **Saved** because the sweep is paused |
| Frozen / Closed project | Mission deferred | **Saved — project parked** (creation through the onboarding IPC path is not lifecycle-gated — N-01, recorded) |
| Unrecognised lifecycle value | never manageable | **Saved — project state unknown** |
| Project read failure | unknown authority | **Saved — project state unknown** (fail-closed) |

`Manual pause` now actually stops the semantic event layer and `resume` restarts it; an automatic
pause deliberately leaves it registered. Refusals and read failures never become a success claim.

### Where it is enforced

- `toolExecutor`: `create_mission`, `watch_for_event`, `schedule_reminder` and `list_reminders`.
  A saved-but-inert creation says so and promises no notification/action.
- `commitmentsDisplay.ts` + `AtlasCommitmentsSection.tsx`: runtime-aware chips and a "monitoring is
  off — saved, not evaluated" notice; `data-activation` / `data-active-now` expose the truth.
- `assistant/stateEvidence.ts` + `atlasRuntime/stateQuestion.ts` + `atlas_behaviour.md`: JARVIS's
  current-state facts carry the activation and the prompt forbids calling a saved commitment armed.
- `MorningBriefingCard`, `projectIntelligence/briefing.ts` + `render.ts`,
  `skills/projectPulse.ts` + `ProjectPulseCard.tsx` (a STORED review is overlaid with the live
  runtime; paused/parked/unknown are distinguished from off).
- RFI / Deliverable register badges and the onboarding "Monitor selected" outcome/toasts. The setup
  card reports "now monitoring" only when the loop is live **and** the project is manageable; the
  native run caught this surface saying "Atlas is now monitoring" for a Frozen project.
- **Project lifecycle is part of the projection.** `readCommitmentRuntimeSnapshot` also reads
  manageability and the unrecognised-lifecycle set; a Mission on a Frozen/Closed project is
  `Saved — project parked`; a present-but-unrecognised lifecycle value is `Saved — project state
  unknown`; an unreadable project state is also `Saved — project state unknown` (fail-closed). None
  of them is ever `Monitoring`.
- **The JARVIS verified-state compact LEAD line carries the activation**, so a context-budget trim
  cannot leave `Missions (1): "…"` without its status.

### Explicitly unchanged

No scheduler, agent, executor, approval path, cloud-egress policy or register-write authority was
added. No schema migration. Missions are still created through the existing CREATE-ONLY grant and
the tool executor's lifecycle gate; **the onboarding IPC path
(`ipc.scheduledIntent.create`) is not lifecycle-gated** — the evaluator defers a parked project's
Mission and every surface says Saved, but that authority gap belongs to N-01. A Watch is still
notification-only and stays armed after a fire. Turning monitoring ON makes historical rows eligible;
it does not rewrite them and it does not make an ineligible (Frozen/Closed, paused, cancelled) row run.

### Limitations

- **Native WebView2 acceptance PASSED — 81/81** on the unbundled changed-source build, against an
  isolated synthetic database and a deterministic localhost provider. Live model quality is NOT
  verified and the installer/installed app were not used.
- **Auto→manual pause upgrade has no supported UI control.** While auto-paused the Dashboard offers
  Resume only, so no UI path issues `pause('manual')` from that state. The reason-upgrade and
  event-trigger stop remain unit/integration-verified (`atlasAutoPause.test.ts` G2).
- **N-01 observation (pre-existing, not changed by P1-03):** the onboarding Mission-creation path
  calls `ipc.scheduledIntent.create` directly, bypassing the renderer lifecycle gate, so a Mission
  row can be stored on a Frozen project (the evaluator defers it; every surface says Saved).
  `project_create` also stores a raw `lifecycle` value verbatim, which is how an unrecognised state
  can enter. Both are lifecycle-authority issues for N-01.
- Event occurrences while the app is closed are ephemeral and are **not replayed**; a time reminder
  due during the closure is evaluated by startup recovery on the next launch.
- An automatic pause keeps event Watches armed by design; a Mission's scheduled sweep is paused and
  is labelled saved during that window (proved natively: a watched completion fired during the pause).
- Cloud/provider unavailability does not change the commitment state: Mission evaluation is
  deterministic, and an optional impact-analysis Skill may be unavailable without inverting the
  Mission's own outcome. The projection makes no cloud call.
- A stored Pulse's arbitrary model-authored prose is only partially neutralised (the known
  present-tense "Atlas is monitoring"/"actively tracking" phrases are rewritten, and the live
  summary line + stale notice do not depend on it).
- **Independent adversarial review:** three passes over the source diff; the first two found real
  remaining claims (Pulse, briefing, badges, fail-open project read, auto→manual pause upgrade), all
  corrected; the final pass found no BLOCKER/HIGH. The native pass then found and corrected five
  further presentation defects (Frozen-project setup toast, unrecognised-lifecycle label, trimmable
  verified-state status, duplicate "Already monitoring/watching" replies, and the onboarding card's
  "Already monitoring" group/chip labels). This is a builder acceptance, not an independent
  certification.

---

## N-01 — project lifecycle write authority at the persistence boundary (2026-11-05, uncommitted)

The full-system audit's N-01 finding was confirmed and corrected. Two concrete defects:

- `startRfiResolutionMonitoring` / `startDeliverableIssuanceMonitoring` call
  `ipc.scheduledIntent.create` directly. They never passed through `toolExecutor`, so the ONE
  lifecycle gate never ran and a Mission could be persisted on a FROZEN/CLOSED project. The
  evaluator then deferred it and every P1-03 surface truthfully said Saved, but the write had
  already happened.
- `project_create` stored `data["lifecycle"]` verbatim. A typo such as `froze` entered the
  authority column, and every protected write then failed closed on an unexplained unknown state.

**Canonical policy (unchanged in meaning, now enforced at the boundaries that write):**

- `active` is manageable; `frozen` and `closed` are READABLE but not managed; an unrecognised
  value is `unknown` and fails closed for protected writes. A finished project STATUS
  (`archived`/`completed`/`cancelled`) is also not manageable.
- Missing/empty lifecycle means Active (schema v38 / `parseProjectLifecycle`), not a guess.
- Plain reminders/routines are still allowed on a parked project: a commitment the user asked
  Atlas to keep is not project management. A Mission or an event Watch IS.
- Global/non-project intents have no lifecycle to consult and are unaffected.
- Chat project-container writes (`update_project`, `update_project_profile`) now earn a bounded
  UPDATE-only `project` grant. They were advertised and lifecycle-gated but unreachable, so a
  frozen project's refusal named "request authority" instead of the state.
- The governing lifecycle is the VERIFIED TARGET project. A frozen project on screen no longer
  denies a different, explicitly named ACTIVE project; the same turn's named project is authority
  evidence, and a model-supplied id with no such user authority is still refused.

**Enforcement points:**

- Renderer: `rfiResolution.ts` / `deliverableIssuance.ts` reuse `blockMutationForProjectId` before
  `scheduledIntent.create`; `monitoringCandidates` carries the refusal text and the row surfaces
  show it. Each checks the ROW's project agrees with the mission's project.
- Rust: `commands/operator.rs::enforce_commitment_project_authority` re-checks the project at
  `scheduled_intent_create`, and the check and the INSERT run in ONE `with_transaction` (`BEGIN IMMEDIATE`) so a concurrent freeze cannot interleave between them — the real persistence boundary. It applies only to
  `commitment_kind='mission'` and `trigger_kind='event'`, so reminders and global intents are
  untouched.
- Rust: `commands/entities.rs::project_create` validates and canonicalises a supplied lifecycle
  (`active|frozen|closed`), defaults missing/empty to active, and REFUSES anything else before the
  INSERT — no silent coercion.
- `atlasRuntime/mutationAuthority.ts` now checks the project-container target for BOTH origins,
  before a chat grant is reserved; a non-UUID `id` is a project name (as the handlers resolve it).

**Evidence:** `src/renderer/tests/n01LifecycleWriteAuthority.test.ts`, the N-01 cases in
`rfiResolution`/`deliverableIssuance`/`monitoringCandidates`, Rust
`commands::entities::n01_project_create_lifecycle_tests` and
`commands::operator::n01_commitment_project_authority_tests`, and
`.e2e-tauri/n01-lifecycle-authority.mjs` on the unbundled changed-source build. No schema
migration, no second policy engine, no new cloud grant, no production-data rewrite.

**Known limits:** the native harness uses a deterministic fixture model; the renderer-side
corrupted-stored-state path is unit/Rust-proven, not native. An unrecognised stored lifecycle is
preserved until corrected through a supported transition; the app never rewrites it automatically.
**Second-context review (2026-11-05) — check-then-act corrected.** The first pass read the project
and then inserted in a second mutex acquisition, so a concurrent `project_lifecycle_set` committing
`frozen` between them persisted the Mission anyway. Reproduced deterministically with a second real
SQLite connection holding an uncommitted `BEGIN IMMEDIATE`; the regression test failed against the
pre-fix shape. `scheduled_intent_create` now runs the check and the INSERT inside ONE
`database::with_transaction` (`BEGIN IMMEDIATE`), holding the write lock across the read.
`commands::operator::n01_commitment_toctou_tests` is the guard. Also corrected: the P1-03 native
fixture that seeded `project_create { lifecycle: 'froze' }` (the policy now refuses it) — it corrupts
the stored value out-of-band and asserts both the fail-closed projection and the command-boundary
refusal. Gates: Rust **754/0/11 ignored**; native N-01 **33/33**, lifecycle UI **all pass**, P1-03
**83/83**, launch guard **16/16**; full renderer **9,193 passed / 2 failed / 25 skipped** (the known
U+000C historical doc plus one load-sensitive assertion that passes 8/8 alone). Native register
writes still rely on the renderer gate (unchanged architecture). This is a second-context builder
review, not independent certification. Full record:
`docs/acceptance-evidence/2026-11-05-n01-lifecycle-write-authority/REPORT.md` §14.
---

## P1-04 -- release provenance and version identity (2026-11-05, committed locally)

**Status: builder-verified. Not installed, not packaged, not pushed. Installed production
remains v3.79.38-rc.1; no NSIS installer exists for the new source.**

- **One version identity, five owners.** `package.json`, `src-tauri/Cargo.toml` and
  `src-tauri/tauri.conf.json` are declared; `package-lock.json` (root and `packages[""]`) and
  `src-tauri/Cargo.lock` are derived. Development is **`3.79.39-rc.1`**.
  `scripts/version-consistency.cjs` refuses a mismatch and runs from `npm run version:check`,
  `build.ps1` before compilation, and `versionConsistency.test.ts`.
- **Source-to-artifact contract.** `scripts/release-provenance.mjs record|verify` records
  branch/HEAD/tree, `worktreeClean` and `buildInputsClean` separately, dirty paths, toolchain,
  target, build command, artifact bytes/SHA-256, embedded FileVersion/ProductVersion, icon pixel
  match, schema version and acceptance evidence. Never present a dirty build input as a clean
  commit-derived artifact; no byte-for-byte reproducibility is claimed.
- **Unbundled baseline** from committed HEAD `1851469` / tree `e448244`: 28,498,954 bytes,
  SHA-256 `BA2A33675CF8475FF49DF8D94B568007DBD31232422B09046166292A542C1213`,
  FileVersion/ProductVersion `3.79.39-rc.1`, schema 44, icon matches the approved `icon.ico`.
- **Historical provenance is not retroactively proven.** The installed rc.1's best-supported
  source is `6bc537d` / tree `5d5c57b`; the archive's `98c9958` / `ba155c6` declares `3.79.37`
  and cannot be its source.
- Contract: `docs/RELEASE_PROVENANCE_CONTRACT.md`. Evidence:
  `docs/acceptance-evidence/2026-11-05-p1-04-release-provenance/REPORT.md`.

---

## Document deletion & RAG lifecycle integrity (2026-11-05, uncommitted)

Deleting a Notebook document used to be a single row delete: the `assets` row, extracted text,
vision, chunks, chunk/question embeddings, ingest jobs, doc-notes, the app-owned source copy,
`document_embeddings` keyed by the DOCUMENT id, the ref-tree cache and the renderer's live
`vectorStore` all survived. That is the audit's **P2-19 / A2-F7**. Canonical contract:
[`docs/DOCUMENT_LIFECYCLE_AND_DELETION.md`](docs/DOCUMENT_LIFECYCLE_AND_DELETION.md).

- **One purge, one transaction.** `commands/knowledge.rs::purge_one_document_in` deletes the
  document, its own `document_embeddings` and `ref_trees`, and (only when no other document
  references the asset) the `assets` row and every FK cascade. `knowledgebase_delete_document`
  and `knowledgebase_delete` both use it. Files are removed AFTER commit and only when
  app-owned: `source_assets/<assetId>/` (never an external original) and an unreferenced
  `library/<kbId>/` file (never one referenced by `artifact_publications`). Failures return
  `fileCleanupErrors`; they are not silent.
- **Shared sources survive.** A second document pointing at the same asset keeps it; the deleted
  document still loses its own index and tree.
- **Deletion is ownership-based, not link-based.** Deleting a document removes it for every
  project linked to that Notebook (the confirmation says so). Unlinking a project removes only
  `project_knowledge_bases`; deleting a project never deletes a Notebook.
- **A pending retrieval is revalidated.** `retain_live_source_results` filters semantic results,
  and the keyword branch re-reads the row, so a delete committing mid-search cannot be served.
- **Deletion is a tombstone, not a one-time clear.** `DocumentIndexer` and `RefTreeService` record
  the deleted id; an in-flight index batch or tree parse that finishes afterwards is deleted again
  and rejected. `vectorStore` also tombstones the source, drops its debounced save queue and
  revokes a flush that landed after the delete. `embedding_upsert_batch` is the durable backstop:
  it refuses a source whose `knowledge_base_documents` row is gone. This closes the
  fire-and-forget upload-indexing race, including a killed process.
- **A failed shared/publication read is not "not shared".** The purge keeps the asset or file and
  reports `fileCleanupErrors`; it never guesses. `metadata.assetId` / `libraryPath` are also
  preserved across a metadata update that omits them, so a later delete can still find the source.
- **A running ingest cannot resurrect the source.** FK enforcement plus the asset→`ingest_jobs`
  cascade means the late write fails and the job row is gone. Do not disable FKs or add a
  "best effort" insert.
- **The renderer index is part of the source.** `lib/documentDeletion.ts` calls the Rust purge
  and `ragService.removeDocument` for the deleted document; the chat `delete_notebook` path and
  `undo_last` do the same. A `removed === 0` is never a success.
- **No new deletion tool, no new authority.** Document deletion stays a user action in the
  Notebook; Atlas has no document/Notebook delete tool. Conversation history, approved records,
  artifacts/publications and backups are retained deliberately — deletion is not a claim of full
  erasure, and a restore may intentionally bring a document back (vectors are excluded from the
  backup).

Native evidence: `.e2e-tauri/document-deletion-lifecycle.mjs` **79/79** (real uploads, Sources
panel delete, 0 rows for document/asset/chunks/embeddings/jobs/index/ref-tree, managed copy
removed, external originals retained, Project B intact, no retrieval/citation after deletion, no
resurrection across a restart, no cloud generation during deletion, production root byte-identical;
plus whole-Notebook deletion through the real UI, a shared asset across two documents, invalid
deletes returning `removed: 0`, and a legacy-style orphan asset that is not offered as a source).
File cleanup is additionally proven in Rust with a real Windows junction (an out-of-root file is
refused) and a deterministic unlink failure (reported, never claimed as cleanup).

---

## 2026-11-05 — production upgraded to 3.79.39-rc.1

The owner authorised the local production upgrade after the document-deletion / RAG lifecycle
increment was closed. The installed application is now **3.79.39-rc.1** (previous
**3.79.38-rc.1**). The earlier "installed production remains 3.79.38-rc.1" statements in this file
describe their own dates and are preserved as history.

- Installer: `release-archive/v3.79.39-rc.1/Gunnars Notebook_3.79.39-rc.1_x64-setup.exe`
  (9,899,042 bytes, SHA-256 `5B5C3C18…DEAFD7`, unsigned).
- Payload: 28,555,700 bytes, SHA-256 `6960FE8B…D2DB2`; the installed exe differs by the
  documented 3-byte NSIS `NSS` marker (`9DA1D3F3…DF1814`).
- Source: HEAD `bf16752`, tree `173fb6f`, build inputs clean.
- Data preserved: SQLite schema 44, integrity ok, 0 FK violations, 81 tables, identical business
  row counts; provider/settings unchanged (`openrouter` / `deepseek` / `deepseek-flash`).
- Full verified backup: `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824`.
- Evidence: `docs/acceptance-evidence/2026-11-05-one-atlas-3.79.39-rc.1-production-upgrade/`.
  A separate Windows profile was not available, so installer file placement was exercised on the
  authorised machine after the verified backup, not in a disposable profile.

## 2026-11-05 — ONE ATLAS new-project workflow (committed locally 2026-11-06)

The owner's new-project path was exercised end to end on the built app and eight integration
defects were fixed: a project CREATE grant from chat, `create_document` sharing the artifact
authority, a clause-level write family for "register the risk…"/"record the decision…",
zero-padded Watch references, mixed-notebook retrieval (text documents are always keyword
searched), match-centred evidence, and honest retrieval labels. Native **62/62** on binary
SHA-256 `0BC92897…AF1C` against a disposable data root and a deterministic provider: project,
five documents, three tasks with owners/dates, one risk, one decision note, profile, a real
searchable report, isolation, Watch/Mission saved with monitoring OFF, and restart recovery.
Remaining gaps: one create per family per turn, text documents have no semantic index, decisions
are notes, Atlas cannot upload/attach an existing notebook, and publication is approval-gated.
Adversarial review then corrected four authority gaps (project-create object rule, bare `register`/`record` verbs, clause-? loss, `create_document` lifecycle) and re-ran **62/62** on case SHA-256 `0BC92897…AF1C`. Committed locally; no installer, push or production write. See
`docs/ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md` and `docs/ONE_ATLAS_CAPABILITY_MATRIX.md`.
## 2026-11-06 — bounded batch task planning (development tree, uncommitted)

Atlas can create a whole task batch from ONE explicit request without weakening the single-use
grant system. Two entry points, ONE validation/persistence path.

- **Explicit named batch** — `create_tasks` when the user names the tasks in THIS message (a
  numbered/bulleted list, or at least two title-shaped quoted spans with a multi-task cue). One
  bounded `batch` grant: `maxItems` = the concrete items (≤ 25), project-bound, consumed once;
  `create_task` is deliberately NOT offered on that turn. Every title, owner and date must appear
  in the user's message; an impossible date, an unknown priority/status, an owner matching more
  than one contact, or an in-batch duplicate is refused per item. The model cannot add an item:
  more than the cap, or a quoted injection, refuses the WHOLE call.
- **Generated plan** — "review these requirements and prepare a project task plan" routes to
  `propose_canonical_records` (register `task`). The plan shows title, project, owner, due date,
  priority, evidence and ⚠ flags, and writes NOTHING. "Create them" / "create the first two" /
  "Já, búðu þau til." applies exactly the app-resolved set: the controller mints a batch grant
  bound to `setId` + `itemIds`, the payloads come from the app-recorded plan, and the model cannot
  widen or re-aim it. "Hætta við tillöguna" creates zero.
- **Persistence** — `task_create_batch` is one `BEGIN IMMEDIATE` transaction: the project exists
  and is Active/not finished, every date is strict, then all rows. `batchId` (content-stable) is
  stored in task metadata, so a retry/restart returns the rows it already created. Replay is
  hardened at the persistence boundary: LIKE metacharacters in the id are escaped, a reused id
  whose titles do not match the batch is refused, and returned rows are ordered by the batch's own
  index so a drag-reorder cannot mis-map an approved item. Duplicate rows are skipped and
  reported; blocked items are named; created counts are the database's, never the request's. One
  operation-log row per created task with delete-undo.
- **Partial success contract** — task items are independent. Every request is validated first;
  the native transaction is atomic over the ACCEPTED subset; a blocked or ambiguous item is named
  and never silently dropped, and an `already_exists` row is skipped, never duplicated. The
  summary and `metadata.taskBatch` report `createdCount`, `existingCount` and `blockedCount` from
  what the database returned. Nothing is reported as applied when zero rows were created.
- **The approval turn is durable** — `resume`/`clear`/`dismiss`/`revise`/`show`/`apply` go through
  the same `updateContext` path as a model turn. The user's "Create them." and the verified result
  are stored once in `ai_conversations`, survive a restart, and a replayed approval creates zero
  tasks while persisting its own truthful answer.
- **Authority boundaries unchanged** — cloud consent (including project egress scope) is separate;
  Frozen/Closed refuses; another project's set cannot be applied; the unattended loop has no batch
  tool; `publish_artifact` and destructive-tool approvals are untouched.
- **Acceptance** — native `.e2e-tauri/one-atlas-batch-task-planning.mjs` **76/76** on unbundled
  binary SHA-256 `C4FC0635…478C6`: plan/no-write, one approval/8 tasks, durable approval turn,
  replay before and after a restart, dismiss, per-item partial success, ambiguous owner, impossible
  date, Frozen, cross-project, explicit batch in one turn, injected instruction, project-scoped and
  concurrent native idempotency, task register, fixture isolation. Rust
  `commands::entities::task_create_batch_tests` **12/12** (concurrency, replay mismatch, LIKE
  escape, batch-index ordering, project scope). Focused renderer batch suites **48/48**. Fake
  model only — no live model-quality claim.
- **Deliberate limits** — titles/owners/dates must be in the user's words (a paraphrase is
  refused); a stated count with no concrete items becomes a plan; local 4B batch quality is
  unmeasured; a changed field is a new batch (the unchanged sibling is skipped as an existing row).

---

## 2026-11-06 — unified text semantic retrieval (development tree, uncommitted)

Every text-extractable Notebook source now enters the SAME RAG pipeline as a PDF: the upload
extracts the text, a `document` asset is queued for `ingest_worker`, and the worker chunks the
stored text into `chunks`, embeds each chunk with the existing local `nomic-embed-text`, and
builds the same synthetic-question index. No second parser, no second vector store.

- **Schema v45** adds `document` to `assets.type` (a table rebuild that preserves every row, child
  FK and index, with `PRAGMA foreign_keys` off only around the rebuild). `process_pdf` routes a
  `document` asset to `process_text_document`, which reads the text already extracted at upload
  time — so the chunked text is exactly what the Notebook displayed.
- **Formats:** Markdown, TXT, DOCX, XLSX, CSV/JSON/XML/HTML/SVG and common code/text files. A
  DOCX/XLSX extraction failure stores a placeholder and gets NO asset, so it stays keyword-only
  rather than indexing a fabricated sentence.
- **Deletion is unchanged and mandatory.** The purge cascades `document` assets exactly like
  PDF/image assets; `store_text_chunks` re-checks a live `knowledge_base_documents` row inside the
  same `BEGIN IMMEDIATE` transaction as the purge, and the embedding loop re-checks before each
  vector write. A delete during processing cannot be resurrected.
- **Honest retrieval.** `knowledgebase_query` already merges semantic chunk hits with the legacy
  keyword branch and labels each result (`semantic_chunk` / `keyword_chunk` / `legacy_document`).
  If the embedding runtime is unavailable, chunks remain keyword-searchable and the label says so.
  A low-relevance query can still return semantically near chunks (the existing 0.30 cosine
  floor); the contract is that a DELETED or FOREIGN source is never returned, not that every query
  returns nothing.
- **Native proof** (`.e2e-tauri/document-deletion-lifecycle.mjs`, extended): a fresh project with
  PDF, MD, DOCX, TXT and XLSX sources produced 1+ chunk and a 768-d `nomic-embed-text` vector for
  every format; a contradiction query returned both the MD and DOCX dates; a spreadsheet query
  returned the numeric requirement; a paraphrased query returned real semantic hits
  (score 0.417–0.586); cross-project and deleted-source evidence were excluded; deletion removed
  every deleted asset's chunks/vectors/jobs; a restart resurrected nothing; an evidence-grounded task plan proposed one task (wrote nothing) and applied exactly once. **111/111 assertions**
  on the unbundled binary SHA-256 `FA26BA4B…CABB` (rebuilt after the review corrections below).
- **Review correction — routing is by asset TYPE, never by file name.** `process_pdf` sends only a
  `document` asset to `process_text_document`. A Telegram DOCX/TXT is stored as a `pdf` asset whose
  document body is only a `[File: …]`/caption placeholder, so a name-based fallback would have
  indexed that placeholder instead of the real Word text; it now stays on the real DOCX extractor.
  Guard: `ingest_worker::text_index_tests::only_a_document_asset_uses_the_text_processor`.
- **Review correction — v45 is not blocked by unrelated data.** The post-rebuild
  `pragma_foreign_key_check` is scoped to the six tables that reference `assets`, so a pre-existing
  dangling row elsewhere (which restore reports) cannot block the upgrade forever. A table REBUILD
  is transactional, so an error never stamps v45; the version advances only on a committed rebuild.
  Guards: `v45_is_not_blocked_by_a_preexisting_violation_outside_the_asset_graph` and
  `a_failed_rebuild_does_not_stamp_v45_or_lose_the_old_table`.
- **Residual:** embeddings require the local Ollama `nomic-embed-text` runtime; question
  generation uses the local text model and is best-effort; schema v45 is the first schema change
  since 44; no live cloud embedding is used or authorised.

## 2026-11-06 — live DeepSeek Atlas project acceptance (builder acceptance, uncommitted)

Real OpenRouter `deepseek/deepseek-v4.1-flash-1017` drove the EXISTING agent, tools and executor
through one synthetic project and five synthetic sources (PDF/MD/DOCX/TXT/XLSX): **34/35 live
checks**, 16/16 provider requests succeeded, $0.0315, isolated data root and WebView2 profile,
production untouched. It retrieved both conflicting tender dates, proposed a grounded 8-task plan
(citing PDF/DOCX/site-note evidence and owners/dates), created exactly those 8 tasks after approval,
registered a risk, stored the project profile, produced a 21-block status report, refused an unknown
RFI and a frozen-project write, and preserved 8 tasks across a restart. Evidence:
`docs/acceptance-evidence/2026-11-06-live-deepseek-project/`.

- **Fixed — an Icelandic task plan routed to `create_artifact`.** `classifyTurn` knew English
  "task plan" only; "Gerðu mér verkefnaáætlun með 8 verkþáttum … úr skjölunum" classified `read`,
  added the artifact register and suppressed the proposal, so the model read registers instead of
  proposing. Shared `TASK_PLAN_PATTERNS` now decide it, and an explicit **lead** task plan overrides
  the artifact suppression. A multi-part project-creation request stays a project workflow (the
  lead-only rule keeps `create_project` authorised). Guards: `atlasCapability.test.ts` +
  `projectCreationAuthorityAdversarial.test.ts`.
- **Fixed — an exhausted proposal set hijacked unrelated writes.** After the batch applied,
  `decideContinuityTurn` treated ANY write verb as an approval; "Skráðu áhættu …" and the profile/
  report requests were answered "There is nothing left to create in that proposal set" and never
  reached the model. An apply now requires a proposal cue; a bare "Búðu þau til." still applies.
  Guard: `workflowContinuity.test.ts`.
- **Decision capability connected (Part B, uncommitted).** A decision is a project NOTE. The live
  turn was already authorised and offered `create_note`; the model refused because no layer said a
  note IS the record. The capability prompt and tool descriptions now say so, forbid a
  formal-approval claim, and `list_notes`/`search_notes` return a project-scoped content excerpt.
  No decision register, schema or new tool was added.
- **Open issues were not omitted.** The final answer named the piling decision, both tender dates and
  the BREEAM gap; the empty-loop tool output now says explicitly that it is not an all-clear.
- **Model-quality findings, not app defects.** The model twice claimed "nothing is registered"; the
  app's claim verifier corrected both with the real rows.
- **Gates (Part A):** `tsc` 0; focused routing/continuity **126/126**; authority/consent/invariant
  **272/272**; changed-file ESLint 0 errors; deterministic batch **76/76**; live DeepSeek **34/35**
  (only the pre-fix decision check). Decision increment: `tsc` 0; decision/routing/note/authority
  **398/398**; changed-file ESLint 0 errors; final live DeepSeek **42/42** (0 failures) on
  `B37BB57E…5373`. The decision-as-note increment is committed locally in the decision-integration
  closeout, with the additional note-read scoping and lifecycle regressions added by that review.
  Installed production remains `3.79.39-rc.1` and was not modified.

## 2026-11-06 — durable project intelligence: recorded decisions reach the briefing and evidence

The decision-as-note increment made a decision RECORDABLE and RETRIEVABLE. This increment makes it
DURABLE CONTEXT: a fresh project conversation can ask for the project's decisions without the
creating conversation, because the recorded note now reaches the deterministic project briefing and
the artifact/report evidence bundle. **No decision register, schema migration, agent, memory store or
report engine was added.** (Development tree, uncommitted for architectural review.)

- **One conservative classifier** — `src/renderer/lib/projectNotes.ts`: `isDecisionNote()` is true
  only when the title begins with the documented marker (`Ákvörðun:` / `Decision:`). Everything else
  is an ordinary note. A decision note is a SAVED PROJECT NOTE, never an approval: no status, decider
  or date is inferred.
- **Deterministic project briefing** — `gatherProjectBriefing()` reads `note:list { projectId }` and
  renders `RECORDED DECISIONS — PROJECT NOTES` with the note's own title, excerpt and `[id:…]`.
  Decision notes sort first, so the bound cannot hide one. Ordinary notes are counted and explicitly
  NOT presented as decisions. A failed note read is UNKNOWN, never "no decisions".
- **Evidence bundle** — `note` is a first-class evidence source in `lib/evidence/` for `project_brief`,
  `decision_summary`, `weekly_report`, `freeform_professional` and `focused_question`. A candidate
  carries `epistemic: observed`, `sourceClass: project_evidence`, `evidenceBasis: reported_information`,
  `manifestEligible: true`, and the `decision note` / `project note` qualifier. Rust already accepts
  `note` as an artifact entity type, so provenance is written, not invented. **A recorded decision is
  primary evidence, not a recency-ranked note**: the candidate carries materiality 20 and
  `rankEvidence` adds a named `recorded project decision` signal (weight 90), so an OLD decision
  cannot lose its place in a weekly report to a newer ordinary note. That omission was reproduced
  during the Part A adversarial review and is guarded by `projectNoteEvidence.test.ts`.
- **Pre-inference grounding** — `assistantSituation.ts` includes at most three recorded decision notes
  from the project on screen in the chat prompt's volatile tail. A failed read says so; a successful
  empty read says the record is empty without claiming no decision was made. This is the existing
  record, not a second state store, and it does not replace `claimCheck`.
- **Isolation and lifecycle** — all note reads are project-scoped twice (Rust `note_search(query,
  project_id)` plus a row-level check), and `note_list` is project-filtered. Frozen/Closed projects
  remain readable; note creation is refused by the existing lifecycle gate. A `list_notes` /
  `search_notes` reference that does not resolve now REFUSES instead of widening to the portfolio; an
  empty search is refused.
- **Not built, deliberately:** a decision register/approval workflow, a new memory system, background
  autonomous reasoning, a new report engine. A formal decision status/approver remains ADR-01, not an
  implementation.
- **Limit:** classification is title-based and conservative; a note titled without the marker is not
  presented as a decision.
- **Guards:** `projectNoteEvidence.test.ts`, `projectBriefing.test.ts`,
  `projectOverviewController.test.ts` (fresh deterministic briefing turn),
  `assistantSituation.test.ts`, `projectLifecycleAuthority.test.ts` (Frozen/Closed note create, read
  allowed, failed write is a failure), `visualInclusion.test.ts` (partial-intent routing), plus
  `atlasDecisionCapability.test.ts` (no portfolio widening, empty search refused, query-level filter).
- **Verification:** `tsc` 0; full renderer **9,378 passed / 1 pre-existing `markdownIntegrity`
  failure** (U+000C in the 2026-11-04 audit evidence file, not touched) / 25 skipped; changed-file
  ESLint 0 errors; Rust focused **1/1**; native `one-atlas-briefing-acceptance.mjs` **39/39** on
  binary `DFD7CC93…54C2` (decision note, ordinary-note non-promotion, project isolation, zero
  writes, restart + cleared fresh conversation, zero provider requests). No live model run for this
  increment (the new path makes no model call).

## 2026-11-06 — recorded decisions in the weekly status report and a durable report artifact

Part A made a decision note reach the briefing and the artifact evidence bundle. Part B connects the
same durable record to the EXISTING weekly status generator. **No second report generator.**

- `weeklyStatusService.generateWeeklyStatus` now reads the project's notes through `ipc.note.list`
  and the ONE classifier (`projectNotes.isDecisionNote`), then adds `recordedDecisions` to the
  existing `WeeklyStatusReport`. Only a marked decision note is included; ordinary and
  proposal-shaped notes are not; another project's note never enters the prompt; a failed read is
  `decisionsState:'failed'` (never "no decisions"); an empty read says the record is empty.
- The model prompt states that recorded decisions are already made, NOT formal approvals, and that an
  approver/date must not be invented. `WeeklyStatusDialog` renders an app-owned Recorded Decisions
  section from the report object (screen, Copy and Print), never parsed from model prose, so the
  model cannot add or replace one.
- The artifact path needed no change: the `weekly_report` profile already includes `note` after Part
  A, and the native run proved the revision manifest cites the decision note id.
- **Closeout correction:** Copy used to emit `report.rawMarkdown` (the model's whole reply), so a
  forged `## Recorded Decisions` could reach the clipboard even though the screen never showed it;
  Print's paragraph filter dropped EVERY paragraph (`<p style=…>` never satisfied `startsWith('<p>')`).
  Copy and Print now come from `weeklyReportPresentation.ts` (displayed sections + live note read
  only), and the screen/Copy/Print share one label map. A failed task/RFI/CO/transmittal/risk/calendar
  read is a named `sourceReadFailures` entry disclosed in the prompt and the report — never an empty
  register. Guards: `weeklyReportPresentation.test.ts`, `weeklyStatusDialog.test.tsx`,
  `weeklyStatusDecisions.test.ts`.
- Native: `.e2e-tauri/one-atlas-weekly-decision-report.mjs` **22/22** on binary `DFD7CC93…54C2`:
  fresh briefing (zero provider requests), the REAL Status Update dialog (the local fixture is shown
  the decision, the app section renders it, no writes), restart, a chat-created `weekly_report`
  artifact on the deterministic cloud fixture (real consent prompt answered before dispatch, one
  artifact, manifest cites the note, body carries the decision), restart and re-open, production
  untouched. Evidence: `docs/acceptance-evidence/2026-11-06-unified-project-reporting/`.
- Limit: fixture evidence, not live-model quality. The weekly status report is a rendered report
  (Print/Copy); the durable file path is the work-product artifact proven above.

### Durable weekly-report save — the reviewed preview, not a new generation (development tree)

`WeeklyStatusDialog` now has **Save to Work Products**, which connects the REPORT THE USER IS
LOOKING AT to the existing work-product (artifact) domain. `src/renderer/lib/weeklyReportArtifact.ts`
builds artifact blocks from the reviewed `WeeklyStatusReport`, maps its captured `sources` to the
existing revision `sourceManifest`, and calls the existing `artifactService.create` / `revise`. It is
a CONNECT, not a second report engine: no model call, no new facts, no publication.

- `WeeklyStatusReport` gained `projectId` and `sources` — the exact canonical rows the snapshot put
  in front of the model, captured during the same read, never re-read at save time.
- Series identity is the stored `templateKey` (`weekly_status_v1:<projectId>:<start>:<end>`). A first
  save creates a draft; a later save for the same period appends a revision with `baseRevisionId`;
  an identical retry is `unchanged`.
- Saved revisions are immutable. A changed task or decision note does not move an existing revision;
  the next explicit save appends N+1 with updated provenance. The old manifest still cites the rows
  it was generated from.
- A project mismatch, a frozen/closed/finished/unrecognised project, an archived series, an
  ambiguous duplicate series and a failed read-back are refused with nothing written (or an explicit
  unverified warning and no publication).
- Save ≠ publish. The artifact is `draft`; `publish_artifact` is a separate, approval-gated action.
- Found in the existing **Work Products** workspace — the owning project's own tab (no Notebook
  required) or **Notebook → Work Products** — and reopened after a restart; the Sources drawer
  shows the manifest.
- Series identity is database-authoritative: `artifact_create` checks project + non-empty template
  key inside one `BEGIN IMMEDIATE` transaction, so two processes cannot create the same
  weekly-report series; the renderer re-reads and resolves as unchanged or exactly one revision.
- Contract: `docs/DURABLE_WEEKLY_REPORT_WORKFLOW.md`. Guards: `weeklyReportArtifact.test.ts`,
  `weeklyStatusDialog.test.tsx`, `weeklyStatusConsent.test.ts`; native:
  `.e2e-tauri/one-atlas-durable-weekly-report.mjs` **30/30** on binary
  `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE`; evidence:
  `docs/acceptance-evidence/2026-11-06-durable-weekly-report/REPORT.md`.

### 3.79.40-rc.1 — integrated release candidate (packaged, NOT installed)

The durable-report closeout, the project Work Products tab and the schema-45 text-semantic index
are packaged as **3.79.40-rc.1** in `release-archive/v3.79.40-rc.1/`. Installer SHA-256
`C7DD3425A8F3FDFF9FA06A6A41B6CE40DCA2DCCCE802D389E13179FCE2432579`, bundled executable
`D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE`, FileVersion/ProductVersion
3.79.40-rc.1, **NotSigned, never executed** (no disposable Windows environment). Schema **45**,
proven by a real-copy 44 → 45 drill with every row and index preserved. Native on the final binary:
new-project workflow 62/62, durable weekly report 30/30 (including a project with no Notebook),
batch tasks 76/76, briefing 39/39, weekly decisions 22/22, RAG lifecycle 111/111, lifecycle UI,
smoke, consent modes 45/45, cloud fixture 34/34. Full renderer 9,415 passed / 1 pre-existing U+000C
evidence failure / 25 skipped; Rust 806 passed / 0 failed / 13 ignored. **Installed production
remains 3.79.39-rc.1, schema 44, unchanged.** Verdict:
`ONE ATLAS RELEASE CANDIDATE READY — installer execution gate NOT RUN`. Evidence:
`docs/acceptance-evidence/2026-11-06-one-atlas-3.79.40-rc.1/REPORT.md`; contract:
`docs/RELEASE_PROVENANCE_CONTRACT.md`.

---

## 2026-11-07 — Real DeepSeek project-manager acceptance (builder acceptance; uncommitted)

**Status (first run): 0 application failures; 2 model-quality misses; PARTIAL. Installed production
(3.79.40-rc.1) and the production database were not touched; no installer, push or tag.**
Evidence: `docs/acceptance-evidence/2026-11-07-real-deepseek-project-manager/` (JSON +
independent answer key + REPORT.md).

The configured route is **DeepSeek Direct** (`ai_provider=openrouter`,
`cloud_provider=deepseek`, `deepseek_model=deepseek-flash`, endpoint
`https://api.deepseek.com`), not OpenRouter `deepseek/deepseek-v4.1-flash-1017`; the actual
configured route was tested explicitly and production settings were not changed. A fresh
isolated data root/profile was seeded with the production credential **ciphertext only**
(never read, printed or hashed). The WebView2 store was re-asserted to the same route in each
renderer session.

The run exercised the ONE assistant on six synthetic engineering documents (PDF, MD, DOCX,
XLSX) through the real ingest/RAG path: understanding + contradictions, task plan (9 tasks
proposed, ZERO rows before approval, applied exactly once after "Búðu þau til"), risk,
decision-as-note, project profile, status briefing, weekly report through the real Status
Update dialog saved as a draft Work Product, revision 2 appended with revision 1
byte-identical, synthetic cost estimate saved by Atlas to the project cost Notebook,
fresh-conversation + process-restart continuity, consent denial (no DeepSeek dispatch),
frozen lifecycle, cross-project isolation, ambiguous identity and untrusted-document
injection. **170 assertions / 0 application failures**; 32 DeepSeek requests, 0 provider
failures, ~842k tokens, ~$0.088. The two model-quality misses: the generated plan carried
dates but **no owners** and **no stored dependencies** (model content; the app stored exactly
what was proposed).

Four confirmed application integration defects were fixed (uncommitted):
1. `save_cost_estimate_to_notebook` was advertised/implemented but had **no chat authority
   grant**; the ONE executor refused it with NO_MATCHING_GRANT. Added a bounded, single-use
   grant bound to the app-resolved estimate id/project plus the single-record allowlist and
   a title-only cost-estimate preflight. Guard: `costEstimateNotebookAuthority.test.ts`.
2. A plan turn that only grounded (`search_knowledge_base`) **never entered the follow-up
   loop**, so the model returned raw search blocks and no proposal. The loop now runs for an
   outstanding proposal, restates the obligation, and offers only the
   `propose_canonical_records` schema on that follow-up. Guards:
   `proposalFollowUpObligation.test.ts`, `atlasRuntime.test.ts`.
3. "… en framkvæmdu það ekki." (do not execute it) did **not** set `noWrite`, so an
   untrusted-document turn could create a Work Product. `framkvæma` is now a blanket
   no-change verb. Guard: `untrustedDocumentWriteProhibition.test.ts`.
4. After a task plan was applied, an unrelated cost-estimate save was hijacked by the
   continuity **show** branch because `list_cost_estimates` supplied the generic "list"
   cue; it answered with the proposal list and never reached the model. **Show now requires
   a proposal cue.** Guard: `workflowContinuity.test.ts` (57 cases).

**Gates:** tsc 0; full renderer **9,438 passed / 1 pre-existing U+000C evidence failure / 25
skipped**; changed-file ESLint **0 errors**; native smoke passed on the built binary
(`npm run test:e2e:tauri`) after installing the matching WebDriver 157 (runtime 157);
`sourceEncoding` guard passed; Rust unchanged (not re-run). Worktree preserved: 2 stashes,
pre-existing dirty/untracked files untouched; all fixes left uncommitted. **Not tested live:**
OpenRouter `deepseek/deepseek-v4.1-flash-1017` (explicitly not the configured route),
OpenRouter/Gemini alternate providers. **Remaining gap:** proposal items cannot carry
pre-creation task dependency ids (the app stores only what the model proposed; post-creation
`update_tasks` is the supported path), and the generated plan omitted owners in this run.
Next increment: allow dependency references by proposal item title/index at apply time, and
surface proposal-item owners in the review card.

**Closeout correction (latest clean rerun).** The first acceptance run (preserved as
`real-deepseek-project-manager.pre-cleanup-run.json`) had 0 application failures but the
model omitted owners. The latest clean run produced **9 tasks with 9 owners and 9 dates and
0 duplicates (replay 9→9)**, but the model proposed on the **first approval turn** instead
of the plan turn, so a second approval applied it; **0 dependencies**. The authoritative DB
is correct and exactly-once; the verdict remains **PARTIAL** for the two-approval flow and
the dependency gap. Recommended next increment: on a proposal follow-up that returns prose
rather than the proposal tool, retry once with `tool_choice` pinned to the proposal schema
(or surface "the plan was not proposed" instead of accepting prose), and allow dependency
references by proposal item title/index at apply time.

### 2026-11-07 closeout — what the recommended next increment actually did

Part A is committed at `f78ba2f1ba69663cfdac192220975fff750421e9` (tree
`920bb4abe723123797366e28f45957c7d634bb3b`); Parts B–D remain uncommitted for review. No push,
tag, installer or installation; production `3.79.40-rc.1`/schema 45 and both stashes preserved.

- The proposal follow-up now disables reasoning for that ONE request, offers ONLY
  `propose_canonical_records`, uses `tool_choice: 'required'` and retries once. A named
  `tool_choice` caused HTTP 400 in DeepSeek thinking mode (reproduced live); the retry is
  bounded by the existing 3-iteration/90 s budget. A prose answer is never accepted as a plan —
  the app says the plan was NOT produced and writes nothing.
- Desktop create/batch now persists `dependencies`; `insert_task_row` had hard-coded `"[]"`.
  Batch accepts same-project existing ids and batch-local `dependencyIndexes`, resolved inside
  the same `BEGIN IMMEDIATE` transaction; cycles, self, missing and cross-project references
  refuse the whole batch. The review card shows dependencies before approval.
- RAG recognises "which source documents support …" and retrieval renders the owning
  document's name (`**Document: …**`). The model is told to name it and never invent one.

Live DeepSeek evidence: 7 tasks applied exactly once on the turn after the plan (0 → 7;
replay 7 → 7); the model described dependencies in prose and emitted `dependsOn` 0/7; document
names render in retrieval, but the fresh-conversation turn did not retrieve and was corrected.
**Verdicts: task planning PARTIAL, dependencies PARTIAL, source grounding PARTIAL** — the
application capability is tested; the live model/provider did not complete the interaction.
Evidence: `docs/acceptance-evidence/2026-11-07-real-deepseek-project-manager/` (all three runs,
including the preserved thinking-mode-conflict and tool-choice-prose JSONs).

---

## 2026-11-07 — provider-independent structured task planning (uncommitted)

The real DeepSeek Direct run proved a provider can accept `tool_choice: 'required'` with only
`propose_canonical_records` offered and still answer in prose. The app now has a SECOND,
provider-independent route into the SAME proposal system; it is not a second planner, store,
executor or approval path.

- **ONE delimited block.** `src/renderer/lib/atlasRuntime/proposalIntake.ts` accepts exactly one
  `atlas-plan-json` fenced block that is the WHOLE reply; prose, a quoted document, a fenced
  Markdown example, an echoed template, an unknown field, a tool/command name, an id, a project
  id, a bad date or an empty plan is REFUSED. The parsed args go through the existing
  `propose_canonical_records` case, so the review card, one approval, batch apply, idempotency,
  lifecycle and consent are unchanged. It is enabled only for the task-plan capability.
- **One corrective attempt, then truth.** The follow-up offers the proposal tool AND the
  structured contract; a native call wins, otherwise the validated block is normalised. One
  bounded corrective request is allowed; after it the app says the plan was NOT produced and
  writes nothing. A provider no longer has to honour tool choice for a plan to exist.
- **Reviewed dependencies do not re-aim.** `bindProposalDependencies` binds `dependsOn` to
  canonical proposal item ids ONCE, against the full plan the user reviewed.
  `planProposalTaskApply` resolves a subset approval to a sibling in this batch, an EXISTING id
  already created, or blocks the dependent truthfully. A legacy raw-token plan is resolved
  lazily against the full plan, never silently dropped.
- **Persistence validation.** `task_update` now writes `dependencies`/`tags` (it read them but
  omitted both columns), and `task_create`/`task_update`/batch validate every dependency (exists,
  same project, not self) at the persistence boundary.
- **A new plan is not an old proposal.** A NEW proposal request is never answered with an older
  proposal set ("Show me the plan first" used to return an exhausted set); a hyphenated
  "two-task plan" is recognised. Grounding: `detectRAGQuery` recognises "this project's
  documents", and retrieval names the owning document; register facts are distinguished from
  source documents.
- **Evidence.** Native fixture **90/90** on the final binary (structured plan no-tool-call → zero
  writes → review → one approval → 2 tasks with the persisted dependency → restart →
  fresh-conversation `requirements.md`, no writes). Live DeepSeek Direct **25/25** (first-turn
  plan from the retrieved document, zero pre-approval writes, one approval created exactly the
  reviewed 3, replay zero, an explicit dependency proposed/applied/persisted, fresh-conversation
  citation, denial sends nothing), 7 requests / 94,745 input / 2,684 output / $0.00857. Two live
  runs that omitted the explicit dependency are preserved; model variance, not an app defect.
  Verdicts: **ONE-PROPOSAL / ONE-APPROVAL ACCEPTED**, **TASK DEPENDENCIES ACCEPTED**,
  **FRESH-CONVERSATION GROUNDING ACCEPTED**. Full renderer 9,476 passed / 1 pre-existing U+000C
  evidence failure / 25 skipped; Rust 833/0/13; tsc 0; changed-file ESLint 0 errors. Report:
  `docs/acceptance-evidence/2026-11-07-structured-planning-live/REPORT.md`.

---

## 2026-11-07 — grounded task-owner provenance and provider compatibility (committed locally)

**Status: Stage B/C builder verification, committed locally in the grounded-owner closeout.
Installed production remains `3.79.40-rc.1`; no installer, installation, push or production
data/settings change.** Baseline is the Stage A commit `be4f33e` (tree `2180345`).

### What the app can prove about a task owner

The canonical owner is still the free-text `tasks.assignee` — no owner foreign key, no personnel
subsystem, no new table. `src/renderer/lib/atlasRuntime/ownerProvenance.ts` classifies each owner
on a REVIEWED task plan:

| Class | Meaning | Example |
|---|---|---|
| `explicit` | the USER named this person in the RELIABLE instruction half, in the clause that describes THIS task | "með ábyrgð Anna Jónsdóttir" |
| `suggested` | the MODEL proposed them; approving the plan confirms them | "owner Jón Jónsson (suggested — confirm)" |
| `unassigned` | no owner proposed; never filled from the contact list | "owner not specified" |

Contact membership is reported as a FACT, never promoted to responsibility: a project manager,
client representative, reviewer or document author in `project_contacts` must not silently become
the owner of work. A name mentioned elsewhere in the message is not an assignment: a multi-task
request must associate the owner with the task's own clause, and a title the model paraphrased
rather than the user wrote stays `suggested`. Pasted/quoted material is excluded with
`splitInstructionAndContent`; every model-supplied provenance key is cleared before the app
recomputes it, so a model cannot claim "explicit", "you asked for owners" or "ambiguous".
Ambiguity is the SAME `ambiguousOwner` decision the write gate enforces. A failed contact read says
so instead of "not a contact"; a different person named by the user is shown as a conflict. A
plural/every-task owner demand is highlighted; a missing owner is never invented and is not blocked
by default. Apply persists ONLY the reviewed `assignee`; provenance fields are app-authored display
metadata stripped before the batch.

### Provider compatibility

`structuredPlanProviderCompatibility.test.ts` proves native tool calls, textual action blocks and ONE
`atlas-plan-json` block converge on the SAME `propose_canonical_records` handler, and pins the
forced follow-up body:

| Route | Transport | Evidence |
|---|---|---|
| DeepSeek Direct | `tool_choice: 'required'`, `thinking: disabled`, 2,400 visible tokens, no reasoning reserve | body test + LIVE 28/28 |
| OpenRouter | same forced choice; no `reasoning` field when disabled | body test; not configured live |
| Gemini Direct | textual (`nativeToolCapabilityForRequest` = `unknown`); same fence parser | fixture; live key not used |
| Explicit Local | same textual follow-up and parser; no cloud reroute | source-pinned; llama-server not running |

Live DeepSeek Direct on the rebuilt binary (SHA-256 `487AE3D7…37BF`): a focused four-case run
proved owner provenance end to end (**37/37**). Two exact-title tasks kept their named owners as
`explicit` and persisted them verbatim after one approval; an owner pasted inside a forwarded email
stayed `suggested`; a plan with no owner stayed `unassigned`; an ambiguous contact (`Jón Jónsson` +
`Jón Jónsson eldri`) was refused at apply; and two identical `Anna Jónsdóttir` records were treated
as one identity (`explicit`, one task created). Zero canonical writes before approval, a replay
created nothing, production data/profile byte-identical. 11 provider requests, 161,099 input /
6,102 output tokens, ~$0.01499 (ledger). Earlier live structured planning: 3 grounded tasks, one
approval created exactly 3, an explicit `dependsOn: [1]` persisted, a fresh conversation named
`requirements.md`, consent denial sent nothing. Evidence:
`docs/acceptance-evidence/2026-11-07-grounded-owner-live/REPORT.md`.

Native fixture **93/93** (owner provenance checks added); full renderer **9,507 passed with the
known load flake plus the pre-existing U+000C evidence failure** (the flake passes 8/8 alone; the
U+000C is the untracked historical evidence file) / 25 skipped; tsc 0; changed-file ESLint 0
errors; native smoke PASS.

**Limitations.** No verified "source-supported" owner class: the app has no structured
responsibility record, and contact membership is explicitly not proof, so a non-explicit owner is
a suggestion the user confirms. `assignee` remains free text (name matching never strips accents;
an ambiguous name blocks the item through the existing rule). OpenRouter and Gemini were not
contacted live in this increment; Explicit Local could not be run because llama-server was not
running. The provider remains variable: one earlier run omitted owners it was given, and one
over-generated a plan; the app classified them truthfully.

---

## 2026-11-08 - 3.79.41-rc.1 release candidate (consolidation)

The accepted structured-planning work is consolidated into one Windows release candidate.
**No feature cycle and no behaviour change**: the only source delta from the accepted closeout
(`f9295bc`) is the five-owner version bump. Installed production remains `3.79.40-rc.1` (schema 45)
and was not installed, launched or modified; no push, no tag.

- Candidate: `3.79.41-rc.1`. Installer 9,960,021 bytes SHA-256 `6997817CEAB72057BAE494B4C450C324679F1F96E6A9DEC4072AD1BEEAFC39DA`;
  standalone executable 28,719,063 bytes SHA-256 `A1CC7B539AE87F083D70B74FBC122A9914BD4901196B342581709E75BA120562`;
  derived NSIS payload `92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186`;
  NotSigned; NSIS currentUser; schema 45 (no migration).
- Gates: tsc 0; focused structured-planning 154/154; full renderer 9,508 passed / 25 skipped / 1
  known U+000C evidence failure; Rust 833/0/13; `lint:ps1` 19 clean; one known pre-existing
  test-only ESLint `prefer-const`.
- Native on the built binary: smoke PASS; batch task planning 93/93; new-project workflow 61/62
  (documented fixture-queue document-review rendering limitation); durable weekly report 30/30;
  briefing 39/39; cloud fixture 34/34; schema-45 no-op boot drill 23/23 on a consistent production
  copy (integrity ok, 0 FK violations, counts/settings identical, production DB and salt unchanged).
- Live DeepSeek was NOT re-run: the source is not materially changed since the accepted
  owner-provenance live run (same commit). OpenRouter/Gemini routes are unchanged.
- Installer execution remains NOT RUN (no disposable Windows environment); the packaged payload
  hash is derived from the deterministic Tauri 3-byte bundle marker, not extracted (no 7-Zip).
- Evidence: `docs/acceptance-evidence/2026-11-08-one-atlas-3.79.41-rc.1/REPORT.md`; archive:
  `release-archive/v3.79.41-rc.1/` (provenance, packaged-payload verification, rollback, owner
  upgrade runbook).

---

## 2026-11-10 — ONE integrated professional file toolset (3.79.44-rc.1 candidate)

This release completes the pending PDF increment and extends it into ONE file workflow across
PDF, Word, Excel, PowerPoint and images. **Installed production remains 3.79.42-rc.1; the
integrated installer is built and NOT installed.** Canonical detail:
[`docs/ONE_ATLAS_FILE_TOOLS.md`](docs/ONE_ATLAS_FILE_TOOLS.md).

- **ONE worker:** `scripts/files/file_tools.py` (PyMuPDF, python-docx, openpyxl, python-pptx,
  Pillow, Office COM for rendering/recalculation). It replaced the narrow
  `scripts/pdf/annotate_source.py`; there is no second file worker. The `pdf_annotate_source`
  command was replaced by `file_tools_execute`.
- **ONE native boundary:** `src-tauri/src/commands/file_tools.rs`. It accepts a fixed operation
  allowlist, resolves EVERY source through `document_source_in` (project-linked Notebooks only),
  runs the packaged `resources/file-tools/file-tools.exe` first (Python only as a development
  fallback), bounds time/bytes and returns verified bytes + facts + checks. No path, project or
  arbitrary script comes from the model.
- **ONE renderer filing path:** `src/renderer/lib/files/fileTools.ts` writes the output with
  `knowledgebase:writeLibraryFile`, adds the document row, reads it back, renders a PDF back
  through pdfjs, and links a Work Product revision with a source manifest. A refusal ends with
  the `wasApplied()` sentence; a model claim is still checked by `claimCheck`.
- **Tools:** `list_project_documents`, `inspect_pdf`, `annotate_pdf` (multi-page text/rect/circle/
  line/arrow/highlight), `create_pdf`, `merge_pdfs`, `split_pdf`, `rotate_pdf`,
  `compare_pdf_revisions`, `create_docx`, `edit_docx`, `export_docx_pdf`, `create_xlsx`,
  `edit_xlsx`, `create_pptx`, `edit_image`.
- **A generated file is a later source:** `document_source_in` resolves the app-owned
  `metadata.libraryPath`, confined to that document's own Notebook library, so a produced Word or
  Excel file can be edited. An uploaded source is still reused by reference and never modified.
- **Routing/authority:** a real file request is detected in the operator's own words; grants use
  the tool's derived group key (`docx`, `xlsx`, `pptx`, `pdf`, `edit_docx`, …) and the
  single-record authority set. A file turn withholds artifact authoring tools and adds the file
  tools. A PDF copy of a Word deliverable is `export_docx_pdf`, not a second PDF. A compound
  request may produce several files in one turn.
- **Provider independence:** if a provider ignores tool choice and answers in prose, ONE
  `atlas-file-json` block is accepted by `atlasRuntime/fileIntake.ts`, validated and executed by
  the same tool. Prose around it, an unauthorised tool, a project/path, or missing content is
  refused; after one corrective attempt the app says the file was NOT produced.
- **Packaging:** `scripts/files/build_worker.ps1` + `file_tools.spec` build the PyInstaller onedir
  runtime; `tauri.conf.json` includes `resources/file-tools`; `build.ps1` refuses to package
  without it. The generated folder is git-ignored.
- **Gates:** tsc 0; full renderer **9,734 passed / 25 skipped / 1 pre-existing U+000C Markdown
  evidence failure**; Rust **846 passed / 0 failed / 13 ignored**; ESLint 0 errors; frozen worker
  self-test 16/16; native smoke **35/35**; live DeepSeek Direct **39/39** (PDF annotate, Word
  create/edit, Excel create with Excel-calculated 440,000, PowerPoint, image annotate, PDF compare,
  Word+PDF+Excel in one turn, 9 Work Products, restart persistence, production DB hash unchanged).
- **Candidate:** `3.79.44-rc.1` installer 44,401,883 bytes SHA-256
  `405EF7AE705DE35C1774F856B9F774BEF33F228038C2EE39933C4810385B631C`, NotSigned; executable
  29,061,730 bytes SHA-256 `03AE321453B7305528A1737C69EDFF4E7B4ADF6021370653FDC7B643BC615AC6`;
  worker 8,668,058 bytes SHA-256
  `67151CDBAAC8FCBECB9041CF4F367DCA7BE36A042ABADBF37684BC1606C101FE`. NSIS includes the worker
  and its `_internal` folder. **Installer execution / fresh-install / upgrade NOT RUN** (no
  disposable environment); no install was performed.
- **Evidence:** [`docs/acceptance-evidence/2026-11-10-one-atlas-file-tools/REPORT.md`](docs/acceptance-evidence/2026-11-10-one-atlas-file-tools/REPORT.md)
  and its `native-smoke.json` / `live-deepseek-file-tools.json`.

---

## 3.79.47-rc.1 — real project analysis: a read-only request must produce an analysis

The owner's first real G9 session on 3.79.46 produced a 96 KB tool dump and an irrelevant
“tell me which record to change” correction. The application, not DeepSeek, lost the request:
`splitInstructionAndContent()` narrowed the long read-only instruction to its first paragraph,
which named the project but not the documents or the `eingöngu yfirferð` fence. The model then
selected the correct project tools, but every successful **read** returned its entire result,
which the controller appended and streamed as the answer; the follow-up prompt carried the same
dump, so no synthesis was possible. The lost read-only intent also let the claim checker correct
the turn in the register family.

- **A broad analysis is a first-class route.** `projectOverviewRoute.ts` has an `analysis` kind:
  two or more project evidence sources, documents/Notebooks included, decided **before** the
  meeting routes. It resolves the project, refuses a write turn, and runs the review gather with
  `analysis:true` — every linked Notebook, a document-led evidence profile and a 7,000-character
  budget. The professional synthesis is placed **first**, the deterministic evidence base below.
- **The full operator message is read-only-classifiable.** When the full trusted message itself
  says no change and the instruction boundary authorises no write, the controller classifies the
  full text for routing. **Write authority still reads only the narrowed `authorityMessage`.**
  `classifyTurn` on the full text is a routing decision, never a grant.
- **A read is not an answer.** `toolResultPresentation.buildReadToolReceipt` keeps the visible
  receipt short; `buildToolFactsForModel` gives the follow-up bounded facts (6,000/call,
  24,000/turn). `get_project_overview` stays whole because it is an application answer. The full
  result remains in `toolCalls[].resultContent` for collapsed diagnostics. A read-only turn with
  no synthesis now says so instead of showing a register wall.
- **Read-only corrections never ask for a row.** `claimCheck` has a `read_only` family; a
  completed-change claim is still corrected, but the analysis stands and the user is not invited
  to select a record. The explicit read-only fence (`eingöngu yfirferð`, `aðeins lestur`,
  `read only`, `change nothing`) and a generic-data prohibition are no-write. A negated *partial*
  object (“Ekki búa til gátlista ennþá”) is **not** a blanket no-write.
- **Every linked Notebook is read, with real text.** `evidence/collect.ts` iterates all linked
  KBs; `knowledgebase:query` and `knowledgebase_get_document_content` supply the text when the
  document row has none; documents are labelled with their owning Notebook. For analysis only, a
  project-linked uploaded document with unknown provenance becomes `project_evidence`; artifact
  provenance keeps its original fail-closed class. The answer carries an app-authored source
  coverage block with one real read document per folder.
- **The synthesis is structured, not prose-shaped.** `reviewAnalysis.ts` asks the five questions,
  separates `supported_fact` / `possible_issue` / `uncertainty` / `suggested_follow_up`, cites
  only selected ids, withholds completed-change claims and date/approval assertions, and renders
  Icelandic headings. The provider is asked through a forced native `atlas_project_analysis`
  function with reasoning disabled, field-alias normalisation and one bounded retry; validation
  is still the authority.
- **Communications ingestion is a side effect, not silence.** `search_communications` reports
  `created`/`alreadyKnown` and says “No project register was changed; N messages were added to
  the local ledger”. The app appends the same note from tool metadata. The broad analysis route
  never calls a mailbox tool, so a project review does not ingest mail.
- **Measured acceptance (2026-11-11):** exact owner request, first turn, real DeepSeek Direct
  `deepseek-flash`, isolated copy of the real G9 database: **27/27**; 18 statements, 9 document
  citations across **all 5** linked Notebooks, 0 rejected citations; 0 applied writes; 0
  communications delta; production DB and 378 managed files byte-identical; natural variations
  and a second project pass. Full renderer suite **9,826 tests / 0 failed / 25 skipped**; tsc 0;
  ESLint 0 errors. Candidate `3.79.47-rc.1` is packaged and **not installed**; installed
  production remains `3.79.46-rc.1`.
- Evidence: [`docs/acceptance-evidence/2026-11-11-project-analysis-uat/REPORT.md`](docs/acceptance-evidence/2026-11-11-project-analysis-uat/REPORT.md)
  and its `first-turn-answer.md` / `corrected11-3.79.47-rc.1.json`.

---

## 3.79.48-rc.1 — the G9 answer was technically successful and professionally insufficient

The owner reviewed the preserved 3.79.47 first-turn answer (33,671 characters) and rejected it
as evidence of a trustworthy analysis. The routing and read-only fixes held; the **content**
did not. This release is a focused correction, not a new architecture cycle. Installed
production remains `3.79.46-rc.1`; `3.79.48-rc.1` is packaged and **not installed**.

### What the preserved answer actually did

- It put the entire deterministic register inventory inline under the synthesis, so a request
  for a concise assessment returned ~5,000 words. The register is diagnostics, not the answer.
- It said the project had “three design meeting minutes (29.09, 06.10, 13.10.2026)” and
  “newest meeting 13.10.2026”. Those are the **register's** three rows. The linked
  `Fundargerðir` Notebook holds minutes 005 (20.10), 006 (27.10) and 007 (03.11.2026), plus
  special meetings; the answer repeated a stale register date as the project's newest meeting.
- It summarised “demolition (V01/V02)”. The project's own records and drawings separate
  **V01 = full demolition** from **V02/V03 = openings**, and the V02 tasks enumerate five
  openings. V01/V02 is not one scope.
- It turned the reconciliation hypothesis “24 possibly unrecorded actions” into “a large part
  of meeting decisions has not been fixed in the task register”. The application's own text
  says this is a candidate count, not proof that a task is missing; an action can be
  represented without an explicit stored link.
- It claimed four linked Notebook folders “were not shown” while the app's own coverage block
  named a real read document from each. The model packet carried folder counts and not the
  selected documents, so the model could not know.
- It cited the M-Hús Notebook's cost estimate as if it were G9 evidence. The notebook is
  **linked**, but its documents belong to Menningarhús; project linkage is not provenance.
- It gave generic `Reglur og upplýsingar` guidance documents undue weight as evidence of what
  the project had or had not done. Those documents are reference material; they are not
  project commitments.
- The prior citation check proved only that an id resolved to a row. It did not prove that the
  cited passage supported the sentence. The review above is the supporting-passage audit.

### The corrections

- **The visible answer is the synthesis; the register is collapsed diagnostics.**
  `agentController` no longer appends `overviewResult.content` to the analysis bubble. The full
  evidence base remains in `toolCalls[].resultContent` (`get_project_overview`, one click away)
  and the answer says where it is. `presentAssistantContent`'s deterministic-body rule still
  applies to a plain overview; a project ANALYSIS is now bounded separately.
- **The synthesis is bounded.** `MAX_PROJECT_ANALYSIS_STATEMENTS` is **12** (was 18) and an
  analysis statement is capped at **320** characters (was 400); the summary stays 700. The
  prompt asks for roughly 800–1,200 words, the five priorities rather than every row, and says
  a long register dump is a failure even when every line is true.
- **Citations are compact.** Each statement carries `[1]`, `[2]`; the full label and `[id:…]`
  appear **once** in a `Heimildir` key. The source-navigation contract is unchanged; the
  repeated meeting title and 36-character id per sentence are gone.
- **A reconciliation count is not a missing-task fact.** The prompt forbids turning the count
  into “N tasks are missing”; validation downgrades any `supported_fact` that combines a
  number with absence wording (`vantar` / `missing` / `óskráð`) to `possible_issue`; every
  analysis renders the app-authored caveat that the reconciliation is a matching hypothesis.
- **The meeting register gap is stated as a fact.** The gather reads the linked Notebooks'
  meeting DOCUMENTS, parses the date from the document name (`…-20261103…`), and carries
  `latest_meeting_document` + `newest_register_meeting_date` into the packet. When the
  document is newer, the digest and the visible answer say the register is INCOMPLETE and the
  document is the newer source. The coverage source for a meeting folder is now chosen by the
  document's own date, not by row update time.
- **The model sees the coverage it is given.** `coverage_sources` (one real read document per
  linked folder, with `project_specific` / `linked_notebook_only`) is in the packet as well as
  in the answer, so it cannot claim the folders were not shown.
- **Linked is not provenance.** `evidence/collect.ts` requires a linked document's own name or
  text to name THIS project before it can be upgraded to `project_evidence`. A linked-only
  document remains visible coverage (`manifestEligible:false`, title marked “does not name this
  project”) and is never presented as a project fact. Generic guidance remains reference
  material; the prompt says so.
- **A read-only search no longer writes.** `progressiveSearch` gained `persist`; the executor
  passes `mutationPolicy.projectWritesAllowed`. A read-only turn still READS and shows what the
  provider returned, but creates no ledger row; the provisional results carry `provider:` ids
  and cannot be cited until an authorised save. The reply says they were read but **not saved**
  instead of “Nothing was changed”. `fetch_inbox` follows the same gate. The second owner turn
  (“fara í gegnum email … og uppfæra verkefnið”) is a write turn and persists as before, but
  now says how many rows it added. The historical 57 rows are preserved, not linked, not
  backfilled and not deleted.
- **The full-message read-only classification is unchanged and still non-authoritative.**
  `analysisMessage` may select the read-only analysis route; write authority, grants, the
  envelope and the executor still read only `authorityMessage`. A pasted document cannot
  authorise a write or widen the project.

### What was NOT changed

No second planner, memory store, evidence pipeline or executor. No schema migration. No change
to the one Atlas identity, the one tool executor, project isolation, the cloud-consent gate or
the write-authority rules. No production data, backup or installed application was modified.

### Verification

The focused suites are in `projectAnalysisQuality.test.ts`, `projectAnalysisRelevance.test.ts`,
`assistantProgressiveSearch.test.ts` (persist false/true), the existing analysis/route/evidence
suites, and the live acceptance record. The live acceptance is the authority for the final
Icelandic answer; the unit tests pin the contracts that make the answer possible. **Final live
acceptance (built `3.79.48-rc.1`, isolated G9 copy, DeepSeek Direct `deepseek-flash`): 27/27,
1,020 Icelandic words, 12 statements, the exact four unregistered meeting documents (001, 005,
006, 007), 0 applied writes, 0 communications delta, production DB byte-identical.** Details and
the preserved new answer: [`docs/acceptance-evidence/2026-11-11-g9-analysis-adversarial-review/REPORT.md`](docs/acceptance-evidence/2026-11-11-g9-analysis-adversarial-review/REPORT.md).

---

## 3.79.49-rc.1 — source-truth and analysis-accuracy correction (2026-11-12)

The owner reviewed the preserved `3.79.48-rc.1` first-turn G9 answer and found material
overstatements. This is a focused correction to the existing analysis/evidence path; no new agent,
executor, memory store or validation framework was added. Installed production remains
`3.79.46-rc.1`; `3.79.49-rc.1` is packaged and **not installed**.

### The four demonstrated overstatements

- **Physical demolition was not a fact.** The answer said `niðurrif ... er hafið` because two tasks
  were `in progress` with December due dates. A task status and a due date are not a start date.
  `projectIntelligence/physicalWork.ts` now recognises a positive past/perfect assertion only, and
  an analysis statement may keep it only when the CITED passage itself states a physical start.
  Otherwise the statement is withheld and the application states that execution is unverified.
  The scanner is global and advances; a non-advancing regex hung the renderer for 300 s during the
  first 3.79.49 acceptance attempt, hence the explicit loop guard and termination test.
- **The reconciliation is a hypothesis, not a register defect.** `24 missing tasks` and
  `verulegur skráningargalli` are withheld/downgraded. Absence wording in a `supported_fact` becomes
  `possible_issue`; the app states “candidates for review, not proof that a task is missing”.
- **The 79/24 totals span three meetings.** `ReviewReconciliationScope` (meeting count, dates,
  totals) travels in the packet, the rendered caveat and the validator. A total attributed to one
  meeting while more than one was considered is withheld; the answer names 29.09, 06.10 and
  13.10.2026.
- **Old drawing names are not current design truth.** `assessSourceFreshness` reads the
  project-specific drawing sources, extracts revision/wall/phase tokens, compares dates and renders
  a `VANTANDI EÐA ÚRELAR HEIMILDIR` block. The G9 corpus contains `V5`, `V01`, `V02`, `V03`,
  `G9/G9b/G11` and `Fasi/Phase 1–2`, but **no V05, no six-opening split and no real Y6 token**; no
  newer approved drawing exists. The answer says so and leaves the current baseline unverified.
  Generic guidance (`Reglur og upplýsingar`) and M-Hús are excluded from the freshness corpus; a
  linked-only document is labelled coverage, never project evidence.
- **Meeting freshness is selected by the date in the document name**, not the row ingest time. An
  undated Securitas minutes row ingested on 09.11.2026 had been reported as the “newest meeting”
  over meeting 007 (03.11.2026); the corrected selection names 007.

### Claim basis and summary honesty

Every statement carries an app-derived `basis`: `verified_source_fact`, `inference`,
`open_question` or `missing_or_outdated_source`. The basis is derived from the section the statement
is rendered in, so a statement in `ATRIÐI SEM ÞARF AÐ SKOÐA` cannot be labelled a verified fact. A
citation id is not semantic proof; the validator checks the cited rendered passage for the narrow
high-risk classes above. A model summary that overstates is withheld and replaced by an
application-authored summary; the app-authored physical and freshness blocks render even when the
model fails.

### Acceptance

Built `3.79.49-rc.1`, isolated VACUUM copy of the real G9 database, configured DeepSeek Direct
`deepseek-flash`, owner's original instruction, **first turn only, no retry**:

- **28/28 checks passed**, including every accuracy check (A–E, G).
- 0 writes; project row unchanged; 0 communications delta; production DB byte-identical
  (`69be8e8d…f8b6`); 378 managed files unchanged (`407393f2…9f34`).
- The summary, the 79/24 scope, the meeting-007 gap and the outdated design baseline are stated
  correctly; old wall names are explicitly not presented as current truth.
- Full renderer: **9,825 passed / 25 skipped / 0 failed**; focused analysis suites **31/31**;
  `tsc` 0; changed-file ESLint 0 errors.
- Focused final run skipped the B/F variations and the second project. They are **NOT VERIFIED**
  on this exact binary; the earlier full run was interrupted by the scanner hang, now fixed.

Evidence and the verbatim answer:
[`docs/acceptance-evidence/2026-11-11-project-analysis-uat/REPORT-3.79.49-rc.1.md`](docs/acceptance-evidence/2026-11-11-project-analysis-uat/REPORT-3.79.49-rc.1.md)
and
[`final-first-turn-answer-3.79.49-rc.1.md`](docs/acceptance-evidence/2026-11-11-project-analysis-uat/final-first-turn-answer-3.79.49-rc.1.md).
No installer, installation, push or production write.

---

## 3.79.50-rc.1 — the real email-to-project workflow (2026-11-12)

The owner's 2026-11-12 conversation on 3.79.49-rc.1 was reproduced from the stored transcript. Two
requests to review the last three weeks of email for `G9 - Ölgerðin`, combine it with the prior
project analysis and update the project failed. This release fixes retrieval, project scoping and
the visible answer. Contract: [`docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md).
Acceptance: [`docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md`](docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md).

- `fetch_inbox` and `review_communications` were PORTFOLIO tools, so a project-scoped cloud grant
  refused them with `PROJECT_NOT_AUTHORIZED` before the handler ran. They are now PROJECT reads;
  each filters the provider result locally and binds its analysis batch to the one project.
- `search_communications` produced no provider pass from a bare project + date. A resolved
  project's own number/code/name words are now criteria, and its unassigned ledger rows are
  discoverable as "association pending".
- The project's leading code (`G9` in `G9 - Ölgerðin`) is a whole-word, name-strength identifier;
  `G9` does not match `G9b`. `projectCodeToken()` owns it; the Jev case became `ctrl-07`.
- Successful reads are no longer appended to the owner-facing body. The full result stays in
  collapsed diagnostics, the follow-up receives a bounded fact block, and a single read no longer
  renders `undefined`. The follow-up answer budget is 4,096 tokens; a final answer step uses the
  tool-free Atlas identity; a short/refusal-only answer is completed from the review's key findings
  and exact pending proposals.
- Nothing is auto-applied: communications proposals are approved in Project Intelligence, and
  `apply_workflow_proposals` remains for task proposal sets only.

Acceptance on the built 3.79.50-rc.1 binary: isolated copy of the real G9 database (57 historical
communications preserved), configured DeepSeek Direct `deepseek-flash`, real Outlook read-only, the
exact 08:57/09:03/09:07 conversation — **24/24**. The 09:03 answer is 4,869–6,205 chars across
runs; it names G9, states coverage honestly (24 of 47 analysed, 24 queued), cites `[id:…]`, and
lists two pending proposals with evidence. The final run's model attempted unauthorised writes and
produced no prose, so the application appended its deterministic review floor (key findings +
proposals); an earlier run produced a 6,205-character model synthesis with the same facts. 0
writes, no other project's register changed, production DB byte-identical.
**Not full coverage** (24 queued); the 09:07 retry's model attempted unauthorized writes, which the
executor refused, and its answer is the app-authored review report rather than model prose. Not
live-tested: the OpenRouter DeepSeek snapshot, Gemini Direct, explicit Local, Telegram, install.
Installer execution **NOT RUN**; installed production remains 3.79.49-rc.1.

---

## 3.79.51-rc.1 — the email-to-project workflow completed (2026-11-12)

3.79.50 fixed retrieval and project scoping. This release completes the owner's actual workflow and
closes the five gaps the independent gate identified. Contract:
[`docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md). Acceptance:
[`docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md`](docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md).

- **Complete review, resumable.** A project `review_communications` drains its queue in bounded
  50-message batches (up to 200 per request) and reports the **project-scoped** remainder. The old
  run analysed 24 of 47 and left 24. The remaining count is no longer the portfolio queue. Bounded
  batches resume from the same durable queue; `(provider, externalId)` and the proposal dedupe key
  prevent duplicates.
- **Distinct proposals coexist.** A creation's identity is the project **plus its proposed value
  (title)**; only an update of the same row+field supersedes across values. The old
  `supersedePrefix` dropped the value for creations, so 44 distinct proposed tasks/risks expired as
  "superseded" and only 2 survived. Same title still dedupes.
- **G9 relevance without weakening isolation.** `G9b` is a scope variant of `G9` (a real `G9b`
  project keeps its identity); `G9/G11` matches; project **participants** from the project's OWN
  contacts and observed correspondence (`Krones`, `JTV`, `Ölgerðin`) and the sender's own domain
  are evidence. A **person's name is never a token** (the first live pass made G9 mail ambiguous
  because a Menningarhús contact was called Gunnar); a participant claimed by two projects is
  ambiguous.
- **A mailbox review is proposal-only.** `classifyTurn` marks "my email / last three weeks /
  mailbox" as `mailboxReview`; every canonical write tool is withheld and the write envelope
  refuses one. The model is told to use `review_communications` and report the pending updates.
  The executor's refusal remains the backstop. The live turn no longer tries `create_rfi`.
- **One approval step.** Project Intelligence groups pending proposals per project and offers
  "Approve all N for <project>". Each proposal still runs revalidate → claim → the ONE executor →
  `wasApplied` → read-back; an existing record is reported "already recorded", never duplicated.
- **Truncated analyses get a larger budget.** The 900-token reply cap truncated two G9 meeting
  summaries; a truncated reply now retries ONCE at 2,400 tokens with a compact JSON instruction,
  and an explicit project review re-queues rows already failed for that cause. A still-truncated
  reply stays truthful and retryable.
- **Authorship is recorded.** `answerAuthoredBy` (`model` / `mixed` / `application`) and character
  counts prevent an app-authored floor being counted as model completion. The review result carries
  `COVERAGE — analysed=…; remaining=…; failed=…; …`.

**Acceptance (final built 3.79.51-rc.1, isolated real G9 copy, real DeepSeek Direct, real Outlook
read-only): 34/34 checks.** 09:03: 46 analysed / 0 remaining / 0 failed; 09:07: 39 / 0 / 0; final
G9 state **107 analysed, 0 pending, 0 failed**. **94 of 107** G9 communications carry a
G9b/G11/Krones/JTV marker; 10 newly associated. **55 distinct proposals**, **55 applied** through
one approval step (**44 tasks + 11 risks**, 44 distinct task titles). 57 historical communications
preserved, none reclassified, no other project changed, production DB byte-identical. The 09:03
answer is 5,782 chars and **model-authored**: it states the exact coverage, that nothing was
written, the 27 pending updates, the one approval step, sourced findings, contradictions and the
two unassigned messages.

**Why 3.79.50 read 194→233, 0→46, 2 pending:** the 39 were local ledger rows (2 G9, 37
unassigned), not register writes; 46 proposal rows were raised, but the old supersede rule expired
44 distinct items — leaving only 2 — and none was applied. 3.79.51 keeps all 55 distinct proposals
and applies them.

Gates: tsc 0; full renderer **9,845 passed / 25 skipped / 0 failed**; focused Rust
`commands::communications::tests` **9/9**; ESLint 0 errors; version consistency 3.79.51-rc.1;
native **34/34**. Installer built (SHA-256
`D67F74CBF65E4018E654BE434DD62B4620EF359DC3E6046B9B54B9D8B566A999`), **not executed**. Installed
production remains 3.79.49-rc.1. No push, tag, install or production write.

---

## 3.79.52-rc.1 — the 55-proposal audit and selective approval (2026-11-12)

The 3.79.51 workflow was accepted but applied **55** proposals in one bulk step. The owner required a
per-proposal audit and a real alternative to “Approve all”. This release is those two things; it
adds no agent, executor, router, memory store or auto-approval. **Installed production is
3.79.52-rc.1 (installed 2026-11-12 for real owner UAT); the installation closeout is below.**

### The audit (55 → 34)

Every proposal was checked against its source communication (subject, sender, date, body and the
later messages in its thread), the project’s existing open tasks/risks and the other pending
proposals. **34 are genuinely distinct and justified; 21 are removed**:

| Removed | Count | Reason |
|---|---:|---|
| Duplicate of an existing open task | 2 | P01 (op 1 height) and P02 (openings to the pallet area) already exist |
| Paraphrase of another proposal | 7 | four Rönning lamp requests, three demolition-document actions, two column/bridge risks, etc. |
| Stale question answered later in the thread | 4 | emergency shower, door 9B/G9, HEA availability, old-connection measurement |
| Completed/superseded design-meeting step | 2 | send DWG / hold Securitas design meeting — the 12 Nov meeting happened |
| Superseded risk | 1 | “design stalled for lack of grounds” after the 12 Nov design review |
| Past-dated or duplicate meeting item | 2 | the 28 Oct Teams meeting; the 22 Oct demolition meeting |
| Non-action or satisfied request | 2 | confirm DroneDeploy receipt; grant access (the invite was sent) |
| Other stale duplicate | 1 | the duplicate Krones-layout risk from the reply email |

Of the 34 kept, **27 are ready as proposed** and **7 are flagged** for a re-title (2), a standing
instruction (1), time-bound/overdue status (3) or weak support (1). Every decision, source id,
evidence quote and reason is in
[`docs/acceptance-evidence/2026-11-12-email-project-workflow/proposal-audit-55.json`](docs/acceptance-evidence/2026-11-12-email-project-workflow/proposal-audit-55.json).

### The review controls

- **Per row:** Approve, **Defer**, Reject, Open source. Deferral is durable (`deferred`), applies
  nothing and is reversible with **Restore**; rejection is final and applies nothing.
- **Per project group:** Approve all, **Defer all** and **Reject all** (confirmed). “Approve all” is
  never the only practical action; the model is told not to present it as the way to handle an
  unreviewed set.
- **Evidence on screen:** source sender/date, the verbatim quote, the live current value against the
  proposed value, a **possible existing record**, a **similar pending proposal** and the **newest
  later reply in the thread**.
- **The hints never suppress.** They are deterministic lexical/thread signals; a distinct creation
  is never silently expired (the 3.79.50 failure). The human decides.
- **Thread-aware analysis:** up to four sibling messages are labelled `earlier`/`later`; a later
  reply that answers or corrects the source supersedes it and raises no action. `ANALYSIS_VERSION`
  is `lci-3`.

### Acceptance

- **Selective approval, native (`.e2e-tauri/one-atlas-proposal-review.mjs`): 42/42** on the final
  binary against the audited 55: 55 cards; group reject confirmed; 2 deferred and restored; 21
  rejected with no write; 34 applied through the ONE executor; **26 tasks + 8 risks** read back; no
  other project changed; production database byte-identical.
- **Live DeepSeek Direct workflow: 34/34** on the final binary, isolated copy of the real G9 data,
  real Outlook read-only: **144/144** relevant messages analysed (0 pending, 0 failed), **46**
  proposals (33 tasks + 13 risks), 34/34 approval/read-back checks, 57 historical communications
  preserved, no other project changed, production database byte-identical. The first answer is
  7,889 characters, **model-authored**, says nothing was written and that the 46 pending updates are
  reviewed in Project Intelligence. The earlier 3.79.52 run (before the prompt correction) had
  recommended bulk approval; the prompt now explicitly forbids that, and that earlier 47-proposal run
  produced the exact “review one by one or in groups” wording. Model variance remains.
- Full renderer suite: **9,859 passed / 25 skipped / 0 failed** (after the local directive was kept
  inside its reserve). Rust proposal suite **10/10**; `tsc` 0; ESLint 0 errors on changed files.
- Candidate: **3.79.52-rc.1**, executable 29,138,799 bytes SHA-256
  `0F944BFF24F70762638C45D1B915E568E990C37409753EBE3B40A4C40CA2439B`; NSIS installer 44,460,945
  bytes SHA-256 `C8E6708B1BE9EA2F05A5B14F4B10C78CA1C29CBB16CC21DD60C2BD574360B499`; **installed 2026-11-12 for owner UAT** (see the installation closeout below).
  Source commits: `2f86807` (workflow/review), `2ef035d` (reviewed-approval prompt), `4882b49`
  (local directive reserve).

### Verdicts

`PROJECT UPDATE QUALITY PARTIAL` — 34 of the audited 55 are justified; the complete-coverage live
run produced 46 new proposals that are preserved for owner review and are not individually audited.
`DUPLICATE AND STALE ACTION CONTROL PARTIAL` — exact dedupe, apply-time guards and review signals,
but no semantic auto-suppression; 21 of 55 were duplicates/stale. `SELECTIVE APPROVAL ACCEPTED` —
42/42 native. `READY FOR OWNER INSTALLATION` — with the explicit condition that the pending
proposals are reviewed individually or in groups, never approved as an unreviewed whole.

### Installation closeout (2026-11-12)

- **Installed production is 3.79.52-rc.1** (per-user, no elevation, exit code 0). Installed
  executable 29,138,799 bytes, SHA-256 `11935FAD…B291AE` — the standalone
  `0F944BFF…C2439B` plus exactly the documented 3-byte NSIS marker at offsets
  20,820,485–20,820,487; packaged worker 8,686,344 bytes SHA-256 `32104012…037AE`.
- Pre-upgrade backup: `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.52-rc.1-20261112-192517`
  (all checks true; 2.07 GB / 3,543 files; DB `4FC0638F…C2E8E`; 57 historical communications).
- Production preserved: database byte-identical, 194 communications (57 historical), no managed
  file differences, DeepSeek Direct still configured; no test proposal imported.
- Installed acceptance on disposable data: selective review **42/42** (per-row Approve/Defer/Reject,
  apply approved only, read-back, isolation); live email workflow **34/34** (144/144 analysed,
  47 proposals, model-authored synthesis, production byte-identical).
- **Handoff:** the owner tests the live G9 workflow through the desktop shortcut. No proposal was
  approved or applied in production. Evidence:
  `docs/acceptance-evidence/2026-11-12-one-atlas-3.79.52-rc.1-install/REPORT.md`.
- Verdicts: **INSTALLATION PASSED · PRODUCTION PRESERVED · READY FOR OWNER EMAIL-TO-PROJECT UAT**.

### 2026-11-16 — Outlook session gate installed: production is 3.79.53-rc.1

**Installed production is 3.79.53-rc.1** (schema 45), installed per-user on 2026-11-16 over
3.79.52-rc.1. It contains the committed Outlook session gate (`80f446d`) and the version identity.
The pre-install candidate verification is preserved below; installation, backup and installed-binary
verification are recorded in
`docs/acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`.

- **Installation:** archive installer SHA-256
  `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF` matched exactly; per-user
  `/S` install exit 0 with no elevation. Installed executable 29,112,812 bytes SHA-256
  `7664B96A3807250B2040F545366193B83C9759B1117214ECCE428B8BFC8289D0`, FileVersion/ProductVersion
  `3.79.53-rc.1`; the file differs from the standalone `3175EF64…A680B` by exactly the documented
  3-byte NSIS marker. Packaged worker 8,686,344 bytes SHA-256
  `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE`, 941 files.
- **Backup:** `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.53-rc.1-20261116-015814` — all checks
  true, 3,532 files / ~2.03 GB, database 68,898,816 bytes SHA-256
  `5412523FA861FF8277402FA34B0A35B32030E3F38CA8A1D1118AC38C15FE5BDD`, schema 45, integrity ok, 0 FK
  violations; 238 communications, 65 proposals, 15 conversations, 159 documents and all managed
  trees preserved; 135 external originals copied and 16 missing recorded; both installers kept.
- **Installed verification (isolated data):** worker self-tests **ALL PASSED**
  (PDF/DOCX/XLSX/PPTX/image); launch smoke **8/8**; Notebook + route **6/6**; Outlook gate **13/13**;
  selective review **42/42**; live email → project workflow **34/34** on DeepSeek Direct. Production
  DB byte-identical throughout.
- **Outlook / autonomy:** the existing Outlook instance stayed responsive; no new instance was
  launched, no staged helper remained, and OST/NST were untouched. Proactive monitoring is off
  (`autonomousAgentEnabled=false`); the owner-configured inbox/calendar watcher flags remain true and
  are polled only by the loop. No automatic production ingestion or approval occurred.
- **Pre-install candidate verification (historical):** one running classic Outlook, no data-file
  dialog. Inbox 164, Sent Items 244, Calendar 136, Contacts 0; the first full sync was still running
  (`SyncObjects.LastSyncTime` empty). Contacts remain unproven (empty account vs. incomplete sync).
  The Groups-cache `LastCorruptStore` marker remained and caused no dialog.
- **Reminders:** scheduled runs through 01:39:51 returned result 0 with no overlap, orphan or
  dialog. One worker at 00:51:50 exceeded the 75-second supervisor limit under heavy CPU load and
  was killed cleanly. With a scratch Word document open, a real read and the 01:04:51 run
  succeeded; Word and Outlook stayed responsive.
- **Gate acceptance:** 13/13 on the final candidate binary (real inbox, calendar, 700 KB DOCX
  attachment, concurrent reads, no helper leftovers, production DB byte-identical).
- **Live workflow:** 34/34 on an isolated copy of the real G9 database with real Outlook
  (read-only) and configured DeepSeek Direct: 7/7 reviewed, 150/150 finally analysed, 3 reviewed
  tasks applied exactly once in the copy, 57 historical communications preserved, no other
  project changed.
- **Candidate regression:** tsc 0; renderer 9,868 passed / 25 skipped / 0 failed; Rust 856 passed /
  0 failed / 13 ignored; native smoke PASS; candidate launch smoke 8/8; schema 45, integrity ok, 0 FK
  violations, 81 tables, 0 count differences.
- **Installed:** 3.79.53-rc.1, installer 44,464,486 bytes SHA-256
  `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`, unsigned (expected),
  installed 2026-11-16. Archive `release-archive/v3.79.53-rc.1/`; pre-install evidence
  `docs/acceptance-evidence/2026-11-16-outlook-gate/REPORT.md`; installation and installed
  verification `docs/acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`.
