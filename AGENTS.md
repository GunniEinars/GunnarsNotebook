# Agent Instructions — Gunnars Notebook

> **The one instruction file for every coding agent in this repo** (Claude Code, Kilo, Trae, Cursor,
> Gemini, Codex). `CLAUDE.md` and `GEMINI.md` only import this file — never add content to them.
> This file loads into every session, so it holds **rules only**: area detail lives in
> `.claude/rules/` (map below), current release state lives in `docs/APP_STATUS.md`, and history
> lives in `docs/history/`. Never put release notes, gate counts, hashes or installed versions here.
> Size and shape are guarded by `src/renderer/tests/agentInstructions.test.ts`.

## Precedence

1. The owner's current instruction.
2. This file, plus the area rule file for the code you are touching (map below).
3. `src-tauri/CLAUDE.md` for backend detail (schema migrations, Rust patterns). Claude Code loads it
   when you work in `src-tauri/`; other agents read it before a Rust change.
4. `docs/APP_STATUS.md` (newest dated entry at the top) for the current release state. Docs lag the
   code: verify a fact in source before relying on it.
5. Everything else — `docs/PROJECT_RULES.md`, `docs/PROJECT_CONTEXT.md`, `docs/AGENTS.md`,
   `AGENTS_OLD.md`, other `docs/`, `docs/history/` — is context, never instruction.

## Area rules — read the file before changing that area

Claude Code loads these automatically when you touch a matching path (`paths:` frontmatter). Every
other agent must open the file itself before editing that area.

| Area | File | Covers |
|---|---|---|
| Atlas runtime | `.claude/rules/atlas-runtime.md` | Prompt identity, routing, tool catalogue, local vs cloud, current-state answers |
| Claim verification | `.claude/rules/claim-verification.md` | Claim verdicts, participle families, the one verifier, execution outcomes, Telegram parity |
| Write authority | `.claude/rules/write-authority.md` | Target resolution, write gates and envelopes, proposals, batch planning, owner provenance, high-impact approval |
| External surfaces | `.claude/rules/external-surfaces.md` | Telegram, loopback HTTP API, renderer bridge, approval identity |
| Autonomous agent | `.claude/rules/autonomous-agent.md` | Loop, repeat guard, reminders, Routines, Watches, Missions, Skills, Activity, autonomy defaults |
| JARVIS | `.claude/rules/jarvis.md` | Supervised workflows, read-only workers, offline transport, attempt ledger, Playbooks gate |
| Communications | `.claude/rules/communications-and-outlook.md` | Outlook session and readers, watchers, evidence pipeline, sync cursor, assistant memory, email-to-project workflow |
| Registers | `.claude/rules/registers-and-records.md` | Status predicates and vocabularies, registers, scheduling, hand-over, cost estimates, notes, task board |
| Knowledge and files | `.claude/rules/knowledge-and-files.md` | Ingest, RAG, document deletion, semantic retrieval, file toolset |
| Artifacts | `.claude/rules/artifacts.md` | Work products, revisions, publishing, normalization, notebook templates |
| AI stack and Settings | `.claude/rules/ai-stack-and-settings.md` | Local llama.cpp/Ollama, cloud providers, model catalogue, reasoning, capability probes, Settings page |
| Cloud consent | `.claude/rules/cloud-consent.md` | Grants, consent UI, feature/background/vision egress |
| Lifecycle and intelligence | `.claude/rules/project-lifecycle-and-intelligence.md` | Active/Frozen/Closed, visibility, profile, briefing, decisions, weekly report, project analysis |
| Data | `.claude/rules/data-backup-restore.md` | Backup coverage, restore, recovery drills, migrations, durable state |
| Release and testing | `.claude/rules/release-and-testing.md` | Native harness, version identity, provenance, release reporting, isolated launches |

---

## 0. Atlas Agentic Foundation v1 — frozen

Certified 2026-09-21 (tag `atlas-agentic-foundation-v1-2026-09-21`). Baseline:
[ATLAS_FOUNDATION_V1.md](ATLAS_FOUNDATION_V1.md); delivery history:
[ATLAS_EVOLUTION_PLAN.md](ATLAS_EVOLUTION_PLAN.md); backlog: [POST_READY_BACKLOG.md](POST_READY_BACKLOG.md).
**Do not reopen the architecture:** no new router, assistant, executor, intelligence tiers or Mission
engine rewrite. Build product work on these primitives.

### The invariants. Do not accidentally undo one.

1. **One Atlas identity.** Every surface composes from `src/renderer/directives/` via
   `buildAtlasChatPrompt` / `buildAtlasLoopPrompt` / `buildAtlasAgentPrompt`. Never write a new
   `You are a …` system prompt; tools come from `toolSchemas.ts`, never prose.
2. **One tool executor** — `toolExecutor.ts`. Every mutation from every surface (chat, autonomous loop,
   Telegram/API bridge, Routines, approved Mission actions) goes through it.
3. **One Skill executor** — `runSkill()`: one registry, one validator, one renderer. A Skill declares its
   own `routingHints`; prompt routing guidance is rendered from the registry.
4. **One Mission evaluator**, and **one Activity writer**.
5. **Canonical project/entity identity.** The application resolves the target; the model never supplies
   the authoritative id. `ProjectScopeState` is `trusted` · `ambiguous` · `explicit_unresolved` · `none`.
6. **An explicit ambiguous or unresolved project reference vetoes project-scoped writes** for the whole
   turn. The active project is a legitimate scope only when the message carries no conflicting explicit
   reference. The veto sits below the model in `toolExecutor`; the regex fast paths carry the same scope
   and permission as the LLM path.
7. **A review/analysis turn cannot mutate the project.** `TurnMutationPolicy` derives from the user's
   own message and is enforced below the model; project-write tools are not offered. An explicit write
   request always wins — never invert this to "no write verb means no writes" (Icelandic reports state
   changes without an imperative: `RFI-ASH er enn í vinnslu`).
8. **No provider-owned authority.** The provider is a transport. Cloud, Hybrid and Local execute through
   the same executor and guards; routing never changes what a write may touch.
9. **`wasApplied()` is mutation truth.** A refused write is never announced as a success. The refusal
   sentence "Nothing was changed." is a contract read by `toolExecutor`, `claimCheck`, the action log and
   the Telegram bridge.
10. **No model-derived Mission completion.** Completion is deterministic from domain state.
11. **ONE ATLAS is cloud-first with a pinned default, not a closed model list.** A fresh profile resolves
    to OpenRouter `deepseek/deepseek-v4.1-flash-1017`; DeepSeek Direct (`deepseek-flash`) is the same
    model on the vendor API. An explicit stored selection always wins and is never rewritten; explicit
    Local (`aiProvider='ollama'`) is always honoured. Cloud consent and retry-only-before-output are
    unchanged. Native provider tools are capability-gated (`nativeToolCapabilityForRequest`) and fall
    back to the textual action protocol.
12. **Local `run_skill` is deliberately not advertised.** "Atlas Reviews" reaches the same executor with
    no model call.
13. **One worker pool (JARVIS): read-only workers, parent-only writes.** No second worker pool, queue or
    Mission executor, and no blanket Mission permissions. The only Mission write is an approval-gated
    `create_follow_up_task`, executed verbatim through `toolExecutor`; approval is per action, never
    persistent. *(Corrected 2026-11-17 from "No workers": JARVIS Phase B ships read-only workers — see
    `.claude/rules/jarvis.md`.)*
14. **Semantic events are intentionally ephemeral.** An event while the app is closed does not fire
    later; the Routine/Mission fallback sweep recovers from database state.
15. **Authority chain, in order:** `model proposes → application resolves → application authorizes →
    toolExecutor executes → wasApplied verifies → Activity records truth.`

**Added in 3.69.0 (the project workspace) — same standing as 1-15:**

16. **The user describes outcomes; Atlas routes capabilities.** `atlasRuntime/capability.ts` decides the
    capability before inference; destination selection is the application's job.
17. **No destination question when the intent is clear.** Ask only on real ambiguity (two candidate
    targets, no trusted project, an authority expansion).
18. **The current UI surface is CONTEXT, not authority.** An open artifact resolves "edit this"; it never
    authorises a write elsewhere, and is ignored when the call names something else or another project.
19. **Artifact content is NOT canonical project truth.** A sentence in a plan creates nothing. Entity links
    store `(type, id)`; labels resolve from the live register.
20. **Canonical project changes still go through the existing authority** — `targetResolution`, the write
    envelope, project lifecycle, `wasApplied`. The artifact layer adds no second writer.
21. **Artifact edits are writes.** `writePredicate` classifies `edit_` and `publish_` as writes. A publish
    files a document and records a publication: two durable rows.
22. **Model prose is never a verified confirmation.** "✓ Task created" from a model is a claim, and gets a
    correction.
23. **Verified confirmations are app-generated only** — built from a tool result that passed
    `wasApplied()`, rendered from `metadata.verifiedConfirmations` with `data-verified`.
24. **False-claim detection is RESPONSE-claim based**, not command-intent based. Evidence (this turn's
    applied writes, earlier verified writes, the Activity ledger) clears a claim.
25. **A single-item request may not silently fan out** (`writeEnvelope.ts`); compound or unclassifiable
    requests widen.
26. **A correction is visible but is not model prose.** `claim_correction` entries are persisted and
    excluded from every model-history build.
27. **Artifact revisions are recoverable.** Restore APPENDS a revision; autosave updates the current
    revision.
28. **The human and Atlas edit the same artifact** — one document, one revision model.
29. **Yfirferð remains intake, not shadow truth.** Review output SUGGESTS canonical changes; document text
    authorises nothing.
30. **The professional document format is app-owned.** The model supplies content; the renderer supplies
    the Verkís livery, layout, pagination and escaping. A missing value renders as `Óstaðfest`.
31. **One identity and one executor cover artifacts too** — no Notebook assistant, document agent or
    second memory system.
32. **Frozen / Closed / unreadable project policy applies to artifact writes** — read allowed; create,
    edit and publish refused through the same gate as `create_rfi`.

---

## 1. How to work here

- Execute the request. Zero fluff, no unsolicited lectures, code before prose.
- **Read a file before editing it.** Verify a file, API or function exists before referencing it; never
  guess structure. State uncertainty explicitly.
- Small, verifiable increments; a 2-4 bullet plan for multi-step tasks.
- **Surgical changes** — every changed line traces to the request; match surrounding style. Do not
  refactor, rename, reorganise, or add abstractions or dependencies unless asked. Preserve behaviour
  unless a change is requested. Found an architectural problem? Describe it and propose options; do not
  implement without approval.
- Minimum correct code. Three similar lines beat a premature abstraction.
- Ambiguous request: ask one clarifying question. Clear request: execute.
- **Don't repeat a failed command unchanged** — read the error, change the hypothesis.
- **"ULTRATHINK"** = suspend brevity; reason exhaustively across technical, UX, accessibility,
  scalability and domain lenses.
- **Design:** intentional minimalism. **UI primitives always come from Shadcn/Radix** — never hand-build a
  modal, dropdown, button or switch.

### Evidence before claims

- **A passing unit test proves the function, not the feature.** Reproduce a defect and verify a fix in
  the BUILT app through the real controls (`npm run test:e2e:tauri`) before calling it fixed.
- **A new guard must fail against the old code** — revert the fix, watch it fail, restore. A guard
  should fail on the SHAPE of the bug, not the one literal you fixed.
- **Fixtures use only values the system really produces**; check field names against the Rust command,
  not the declared TS type or `mockElectron.ts`.
- **A feature is finished when something reaches it** — check both the caller and the surface. Before
  deleting code, prove zero production importers (static, dynamic, re-exports, string references).
- **After any codemod, re-run the whole suite — including after a second sweep.** A file must not both
  import a shared helper and declare its own of the same name (`noSelfRecursiveHelpers.test.ts`).
- **Report truthfully:** builder acceptance is not independent certification; a test you could not run
  is **UNVERIFIED**; an installer that was built but not run is "installer execution NOT RUN"; never
  present a dirty build input as a clean commit-derived artifact.

---

## 2. Navigating this repo

`src-tauri/target/`, `node_modules/` and `.kilo/` will hang a recursive shell command for minutes.

- **Use the Grep/Glob tools** — they respect `.gitignore`. Bash `grep -r` / `find` / `du` do not.
- Shell commands: **scope the path** (`grep -rn x src/renderer/lib`), never the repo root.
- **Files over 1,500 lines: never read whole.** Grep for the symbol, then read that range. List them with
  `find src src-tauri/src -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.rs' \) | xargs wc -l | awk '$1>1500'`
  (`toolExecutor.ts`, `agentController.ts`, `toolSchemas.ts` and several Rust command modules are on it).
- `docs/APP_STATUS.md`, `docs/BUILD_STATUS.md` and `docs/ATLAS_RUNTIME_CURRENT_STATE.md` are hundreds of
  KB — grep them, never read whole. They lag the code; trust the source.
- When correctness requires a whole file, read the whole file — never trade understanding for tokens.

---

## 3. Stack and environment

| Layer | Technology |
|---|---|
| Frontend | React 18 (TypeScript), Tailwind, Framer Motion, Zustand |
| Desktop shell | Tauri v2 (Rust) — **never Electron** |
| Database | SQLite via Tauri plugins. Schema version = the highest migration in `src-tauri/src/database.rs`; do not record it in docs by hand |
| Build | Vite (frontend), Tauri CLI |
| Charts / UI | Recharts, Shadcn UI + Radix |

**AI (summary — detail in `.claude/rules/ai-stack-and-settings.md`):** cloud-first (invariant 11). The
local main text model runs on **llama-server :8080**, not Ollama; Ollama :11434 serves only vision, OCR
and embeddings. Ask `aiRouting.ts` (`cloudAvailable()` / `providerUsesCloud()`) — never re-derive routing.
**Never construct a cloud provider request on any path without the consent gate** (`cloudConsent.ts` /
`featureCloudConsent.ts`); a new production file that can construct a cloud service must be classified
in `p1CloudEgressCoverage.test.ts` (see `.claude/rules/cloud-consent.md`).

### Build rules (Windows GNU) — non-negotiable

- Toolchain: **MSYS2 MingW64**, target `x86_64-pc-windows-gnu`.
- PATH must include `C:\Users\goe\msys64\mingw64\bin` and `C:\Users\goe\.cargo\bin` (Node is at
  `C:\Users\goe\nodejs`). Git Bash:
  `export PATH="/c/Users/goe/.cargo/bin:/c/Users/goe/msys64/mingw64/bin:/c/Users/goe/nodejs:$PATH"`.
- **Always build via `build.ps1`** — never `npm run build:tauri` directly. **Never `cargo clean`
  immediately before a build** — it can trigger linker error 53 under MSYS2. Reclaiming space between
  build sessions follows the recipe in `BUILD.md`.
- **Version identity has five owners that change together:** `package.json`, `package-lock.json` (root
  and `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.
  `npm run version:check` (also run by `build.ps1`) refuses a mismatch.
- **Keep every `.ps1` pure ASCII** (PowerShell 5.1 reads BOM-less scripts as ANSI). `npm run lint:ps1`
  after touching any script.
- **Branding (ONE ATLAS):** the owner artwork `src-tauri/icons/source/one-atlas-logo-master.png` is never
  regenerated, recoloured or substituted; `one-atlas-icon-square.png` is the transparent icon input;
  `node scripts/resize-icon.js` is the one icon pipeline. `src-tauri/build.rs` declares the icon inputs
  (otherwise the EXE keeps the old icon). The installer icon is explicit:
  `bundle.windows.nsis.installerIcon = "icons/icon.ico"`. Product names in `src/renderer/lib/branding.ts`
  are proper nouns, never translated. No system tray. Record: `docs/ONE_ATLAS_BRANDING.md`.

### Development workflow

- **Never test AI features in the browser** (`localhost:5173`, no backend). Use `npm run dev:tauri`.
- `GUNNARS_DB_PATH` overrides the SQLite path (boot and reconnect). Use it for isolated testing — never
  test against the real database at `%APPDATA%/com.gunnar.notebook/database/gunnars.db`.
- Tests: `npm run test` (vitest), `npm run test:e2e` (Playwright, frontend only, no backend),
  `npm run test:e2e:tauri` (native WebView2 harness in `.e2e-tauri/` — the real app: boot → IPC → Rust →
  SQLite → DOM; needs `tauri-driver` and a matching `msedgedriver.exe`, see `.e2e-tauri/README.md`).
- Also: `npm run lint`, `npm run type-check`, `npm run gen:bindings`, `npm run test:native-guard`.

### Source control

- `origin` is a **private** GitHub repo (proprietary Verkís hf. code; never make it public). Default
  branch `main`.
- **One trunk:** local `main` is the single line every agent starts from (Claude Code, Kilo/Trae,
  Gemini, MiniMax). Before any task run `git status` and `git log -1`. Do small verified increments
  directly on `main`, or work on a short-lived branch cut from current `main`; never start from or
  leave work on an old feature branch or a stale detached worktree (refresh Kilo worktrees from `main`).
  Local `main` is ahead of `origin/main` until the owner approves a push.
- **Do not push, tag, merge to `main`, build an installer, install, or launch the production app without
  the owner's explicit authorisation** (§5). There is no auto-push hook; commits stay local.
- Commit in small verifiable increments; end messages with the `Co-Authored-By: Claude …` trailer.
- Real API keys and Telegram tokens live in SQLite and `.env*` (git-ignored). Never hardcode them.

---

## 4. Critical coding patterns (mandatory)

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

- **Prefer `ipc.*` over raw `tauriAdapter.invoke()`** — the adapter guesses arg-wrapping from the command
  name and fails silently at runtime for flat update payloads and non-`data` params.
- IPC naming: frontend colons (`discipline:list`), Rust underscores (`discipline_list`).
- Every new `#[tauri::command]` goes in `generate_handler![]` in `main.rs` **and** gets a typed wrapper
  in `lib/ipc.ts`.
- **Types come from Rust.** `lib/bindings/` is ts-rs-generated; regenerate with `npm run gen:bindings`,
  never bare `cargo test`, never hand-edit. Core entities in `shared/types` use `number` timestamps.
- `window.open()` is blocked in WebView2 — use the hidden-iframe pattern in `exportUtils.ts`.
  `window.alert/confirm/prompt` silently no-op — use toast + `ConfirmDialog`, or an inline `Input`.

### React

```typescript
const { success, error } = useToast();     // or: const toast = useToast(); toast.error(title, msg?)
<ConfirmDialog open={!!deleting} onOpenChange={v => !v && setDeleting(null)} onConfirm={handleDelete} />
//                               ^^^^^^^^^^^^ the prop is onOpenChange, NOT onCancel
emitDataChanged({ type: 'rfi', action: 'create', id: rfi.id });  // cross-component refresh
window.addEventListener(DATA_CHANGED_EVENT, handler);            // listen
```

- `useAutonomousAgentStore`: the field is **`isEnabled`**, not `enabled`.
- Radix `SelectItem` never has `value=""` — use a sentinel like `'all'`.
- `AnimatePresence` + `.map()`: every element needs a `key`; use `<Fragment key={…}>`, not `<>`.
- **Legacy field names:** runtime data is camelCase (`dueDate`/`createdAt`/`assignee`), though some legacy
  types declare snake_case. RFI uses `responseDue`, `rfiNo`, `subject`; transmittals use `title`. Status
  enum is `'in-progress'` (Rust deliverable/phase SQL uses `in_progress`). "Completed this week" =
  `completedAt`. In legacy agent code read the real field via `??` fallback.
- Never render a dialog inside `DropdownMenuContent`/`PopoverContent` — a closed menu unmounts it.

### Dates, money and locale

- **Every user-facing date goes through [`dateFormat.ts`](src/renderer/lib/dateFormat.ts)**
  (`formatDate` / `formatDateTime` / `formatDateShort` / `formatTime` / `formatDateLong`), which assembles
  `15.10.2026` from the date's fields and never asks Intl (WebView2 can ship trimmed ICU and silently
  falls back to the machine locale). Use `toIsoDate()` for `<input type="date">`, filenames and sort keys.
  Guard: `dateFormat.test.ts` asserts literal output.
- **Every user-facing amount goes through [`currencyFormat.ts`](src/renderer/lib/currencyFormat.ts)**
  (`formatCurrency` / `formatNumber` → `486.500.000 kr.`). Project money is ISK; `pricingConfig.ts` (AI API
  pricing) is the only place USD is correct. `localeDiscipline.test.ts` fails on `Intl.NumberFormat`
  outside the module and on money routed through date helpers.
- Never call `toLocaleDateString` / `toLocaleTimeString` / `toLocaleString` / `Intl.*` directly in UI code.
- **Rust:** never cut user, document or model text at a byte offset — use `truncate_chars` /
  `truncate_ellipsis` / `capitalize_first` from `src-tauri/src/text.rs`.

### Export / print

Every export has: **(1)** `printHtmlReport(html)` from `exportUtils.ts` (iframe, not popup); **(2)** CSV via
`downloadCSV` (BOM + `\r\n`, quoted fields); **(3)** a toast on success *and* failure; **(4)**
`@page { margin: 0mm }` + `body { margin: 16mm }`. **`<tfoot>` trap:** WebView2 repeats
`<thead>`/`<tfoot>` on every printed page — put totals in a `no-break` div.

### Data and failure handling

- **Records go in the database** via `durableState.ts`; only UI preferences may stay in localStorage
  (`durableState.test.ts` fails on an unclassified key).
- **A failed read is not an empty result.** Show an error and Retry, never the empty state; a partial
  failure is reported as partial, never as green.
- A catch that only reaches `console.error` is silent — surface it (`appError` and, for a user action, a
  toast).

### Security (from the 3.64.1 closure — full ledger: `SECURITY_CLOSURE_REPORT.md`)

- **A print builder escapes every value** (`esc()` from `exportUtils`); `containsExecutableMarkup()`
  refuses the document; the print frame is `sandbox="allow-same-origin allow-modals"`, **never
  `allow-scripts`**; CSP `script-src` stays `'self'`. Do not add a new HTML sink.
- `validate_path(path, root)` requires a root and compares on a separator boundary; model-directed folder
  tools always pass the attached folder.
- **Never re-add** `file_read` / `file_save` / `file_analyze` / `db_query` / `db_execute`.
- `task_open_attachment` / `task_delete_attachment` stay confined to the attachment directory and refuse
  executable extensions.
- Restore filters column names against `PRAGMA table_info` and quote-escapes identifiers.
- The loopback API refuses a non-loopback `Host` (an absent Host is allowed).
- `downloadCSV` neutralises leading `=`/`+`/`-`/`@`; `open_external_url` allows http/https/mailto only.
- Free-text values passed to a PowerShell `-File` script are ONE argv element: `-SearchText:<value>`.
- Staged scripts and temp files are created with a random name and `create_new(true)`; an import temp
  write uses one sanitised path component inside a UUID directory.
- **Source encoding:** never write a source file through `Set-Content`/`Out-File` without
  `-Encoding utf8`; `sourceEncoding.test.ts` fails on any non-UTF-8 source, directive, locale, Rust or
  harness file.

---

## 5. Safety, privacy and the single-machine policy

Gunnars Notebook is a **private, single-user, single-machine** app for its owner's Windows workstation —
not a commercial product. Machine-specific paths are acceptable when verified and documented. Policy:
[`docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md`](docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md).

- **Never without separate owner authorisation:** production app launch, production database or Settings
  write, installer build or execution, install/upgrade, Git push or tag, Windows security or
  virtualization change, DPAPI/credential/salt operation, model or runtime replacement, cloud inference
  from a test or session, unrelated process termination, starting a new development phase, activating
  proactive monitoring.
- An external Windows installation test is not a release prerequisite: do not require a second computer,
  enable Hyper-V/Sandbox, create accounts, request elevation or run the installer in the production
  profile to clear a gate. Environment-variable isolation is not installer isolation.
- **Production data is never a test fixture.** Use `GUNNARS_DB_PATH` or a disposable root; backup and
  recovery drills run only against a COPY; a harness that boots a copy of the real database runs
  `.e2e-tauri/neutralise-outbound.mjs` first (the copy carries live Telegram credentials); native launches
  go through the test-launch guard (`npm run test:native-guard`). Never read, print, hash or copy the
  production credential ciphertext or encryption salt.
- **Privacy:** no real names, addresses, requests or mail content in tracked source, fixtures, directives,
  tool schemas, docs or committed evidence. Use synthetic examples; the real-mailbox harness reads its
  request from `GNN_ACCEPT_REQUEST` / `GNN_ACCEPT_PERSON` / `GNN_ACCEPT_TOPIC`. Live-content evidence stays
  outside the repository.
- **Reliability bar:** no silent data loss, correct project identity and scope, durable history, human
  authorisation for consequential changes, traceable results, pause/resume and crash recovery, no
  duplicate writes, correct backup and rollback, explicit uncertainty, truthful completion.

---

## 6. Definition of Done (run every item)

1. **`npx tsc --noEmit` → 0 errors.**
2. **Pattern propagation** — after fixing a bug, grep for the same pattern and fix every instance. The
   register pages (RFI, Risk, Transmittal, CO, Email, Submittal, Procurement, Coordination) share
   patterns: fix all or none. After adding a shared predicate, migrate every call site and grep for the
   shape it replaces (`!['a','b'].includes(x.status)`, a local `const TERMINAL = [...]`, a re-derived date
   comparison).
3. **Scope audit** — for every file touched, check related pages, components and services.
4. **Every user-facing action** works in WebView2 (no `window.open`, no direct `fetch`, IPC registered),
   tells the user (toast on success and failure), and surfaces failure.
5. **Exports** — iframe, `downloadCSV`, toast. Every time.
6. New Rust command in `generate_handler![]`; new Tauri capability in `tauri.conf.json`.
7. **New table?** Backup coverage is derived — run `cargo test backup::` to confirm, and add it to
   `handoverService` by hand.
8. **Rust string cut?** Use `text.rs`.
9. **New tool?** Check it appears in `renderToolCatalog('cloud')`. Advertised ⊆ gate ⊆ implemented
   (`toolInvariant.test.ts`) is satisfied by a tool advertised to nobody — make sure it is reachable. If
   the loop should use it, add it to `AUTONOMOUS_TOOL_WHITELIST` and check
   `isSignificantAction`/`ROUTINE_ACTION_VERBS` in `reportingLayer.ts`.
10. **Told to, but allowed to?** Any tool named in a loop prompt must be in `AUTONOMOUS_TOOL_WHITELIST` —
    `planningLayer` discards the whole plan on the first non-whitelisted step. Instruction and capability
    change together (`loopToolReachability.test.ts`).
11. **Rendering a backend value?** Check the field name against the Rust command; a dev mock in
    `mockElectron.ts` mirrors its command exactly.
12. **`cargo test`:** use `-- --skip export_bindings --test-threads=1` (or run `npm run gen:bindings`
    after). `--test-threads=1` is required: register e2e tests share one on-disk SQLite connection.
13. **New AI prompt?** It comes from `buildAtlasAgentPrompt` / `buildAtlasChatPrompt` /
    `buildAtlasLoopPrompt`. New tool? Add it to `toolSchemas.ts` only.
14. **A native test drives the CONTROL, not the command** — seed and read back through IPC; perform the
    user action through the UI.
15. **A new mutating tool is classified the day it exists** — `writePredicate.ts` is the one answer to
    "does this change anything?" (`sandboxEnforcement.test.ts`). A project-bound write whose name is not a
    register verb checks `blockMutationForProjectId` on the resolved project in its handler.
16. **A cross-project view sets Frozen/Closed projects aside** through `lib/projectVisibility.ts` and says
    so with `ParkedProjectsNotice`; add the file to the SHAPE list in `projectVisibility.test.tsx`.
17. **A harness that boots a copy of the real database calls `neutraliseOutbound` first.**
18. **Docs:** a changed rule is updated in its area file; release state goes to `docs/APP_STATUS.md`
    (newest at the top), with detail in `docs/BUILD_STATUS.md` / `docs/acceptance-evidence/`; no
    instruction file gains release notes (`agentInstructions.test.ts`).

---

## 7. Keeping the instructions small

- **Write the rule, not the story:** one imperative line, identifiers verbatim, guard test named. The
  incident narrative belongs in the evidence doc or commit message.
- A rule for one area goes in that area's `.claude/rules/*.md` file (with `paths:` frontmatter matching
  real files). A new area gets a new file **and** a row in the map above.
- Release notes, gate results, hashes and installed versions go to `docs/APP_STATUS.md` /
  `docs/BUILD_STATUS.md` / `docs/acceptance-evidence/` — never to an instruction file.
- The full pre-2026-11-17 instruction text (all three former copies, byte-identical) is archived in
  `docs/history/agent-instructions-2026-11-17/` with its index in that folder's `README.md`. Search it
  for the story behind any rule; never treat it as current instruction.

## Key files that are not in an area file

| File | Purpose |
|---|---|
| `src/renderer/lib/ipc.ts` | Typed IPC facade — prefer for all new IPC |
| `src/renderer/lib/bindings/` | ts-rs-generated types from Rust (source of truth); `npm run gen:bindings`; never hand-edit |
| `src/renderer/lib/tauriAdapter.ts` | Low-level IPC transport and channel map |
| `src/renderer/lib/mockElectron.ts` | Dev-browser IPC mock — every entry mirrors its Rust command exactly |
| `src/renderer/lib/exportUtils.ts` | `printHtmlReport()`, `downloadCSV()`, `esc()` |
| `src/renderer/lib/dateFormat.ts`, `currencyFormat.ts` | All user-facing date and money rendering |
| `src/renderer/lib/durableState.ts` | Records in the database, preferences in the browser |
| `src/renderer/components/layout/navItems.ts` | Single source of truth for nav (`NAV_ITEMS`), used by `Header.tsx`, `Layout.tsx` and `smartRouter.checkNavigationIntent`; every href needs an `App.tsx` route |
| `src/renderer/lib/smartRouter.ts` | Fast-path/CRUD routing; navigation patterns derive from `NAV_ITEMS` + `NAV_ALIASES` — never hand-list routes |
| `src-tauri/src/main.rs` | `generate_handler![]` — register every new command |
| `src-tauri/src/text.rs` | Character-safe truncation |
| `src-tauri/icons/source/` | Approved ONE ATLAS logo master and icon input |
