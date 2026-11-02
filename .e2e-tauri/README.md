# Native (WebView2) end-to-end harness

Drives the **real built app** through a W3C WebDriver session — the only way to test the
full vertical slice (native boot → WebView2 → React → live Tauri IPC → Rust → SQLite → DOM).
The existing Playwright suite (`npm run test:e2e`) only drives the Vite frontend in a plain
browser, so it cannot exercise the backend; this harness fills that gap.

```
tauri-driver (dynamic port)  ─▶  msedgedriver (dynamic port)  ─▶  gunnars-notebook.exe (WebView2)
```

## One-time setup

1. **tauri-driver** (WebDriver proxy for Tauri):
   ```
   cargo install tauri-driver --locked
   ```
   Installs to `~/.cargo/bin/tauri-driver(.exe)`. Override with `TAURI_DRIVER_PATH` if needed.

2. **msedgedriver** — must match the installed **WebView2 Runtime** MAJOR version.
   Find the runtime version:
   ```
   ls "C:/Program Files (x86)/Microsoft/EdgeWebView/Application/"
   ```
   Download the matching driver (win64) and unzip `msedgedriver.exe` into `.e2e-tauri/driver/`:
   ```
   curl -L -o edgedriver.zip "https://msedgedriver.microsoft.com/<VERSION>/edgedriver_win64.zip"
   # e.g. VERSION=149.0.4022.98
   ```
   The `driver/` folder is git-ignored (the binary is ~40 MB). If WebView2 auto-updates and the
   session fails with a version-mismatch error, re-download the driver for the new version.

3. **selenium-webdriver** is already a devDependency (`npm install` covers it).

## Build the app first

The harness points at the release binary:
`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`. Build it with `build.ps1`
(or `npm run build:tauri`) before running.

## Run

```
npm run test:e2e:tauri
```

The app launches against an **isolated temp database** (`GUNNARS_DB_PATH`), so it never touches
real data. It boots the app, creates a project + coordination gate + interface through the live
IPC bridge, navigates to `#/coordination`, and asserts the handoff renders in the table. Exit
code 0 = pass. A Gunnars Notebook window will appear and close during the run.

> Note: the harness starts its own app instance on an isolated DB; if your day-to-day app is
> also open, the test instance may fail to bind port 9001 (non-fatal — the UI still drives).

### Cloud chat requires the REAL consent prompt (2026-11-02)

A cloud Atlas chat turn is suspended by `CloudConsentBar` until a person answers it. A harness that
only waits for the chat input will time out with no dispatch — the exact blocker that stopped
`atlas-e2e.mjs` at its first cloud turn. Every harness now answers the real prompt through
[`lib/cloud-consent.mjs`](lib/cloud-consent.mjs):

```js
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';

const prompt = await readConsentBar(driver);          // real DOM, real disclosure
await resolveConsentThroughUi(driver, {
  expected: { provider: 'openai-compatible', model: 'fixture-model', endpoint: 'http://127.0.0.1:18080/v1' },
  decision: 'request',                               // 'request' | 'conversation' | 'deny'
  countDispatches: () => countCloudRequests(text),   // proves no request while the prompt is open
});
```

It REFUSES a prompt whose provider/model/endpoint/scope does not match `expected` — a harness must
never auto-approve an arbitrary real provider — and it never writes consent state directly.
`atlas-e2e.mjs` answers `cloud_route` and `follow_up` prompts in `sendChatMessage`; Part 30 covers
denial and the mismatch refusal.

### Deterministic cloud-agent fixture acceptance

```
node .e2e-tauri/one-atlas-cloud-fixture-acceptance.mjs
```

Runs the production chat path against the existing fake model server on an isolated
`GUNNARS_DATA_DIR` and proves selection, consent, dispatch, a tool call + execution + tool-result
continuation, final reply, durable persistence, a real process restart, model attribution, denial,
conversation grant/revocation, project isolation and explicit Local — **with zero external
requests**. It writes `docs/acceptance-evidence/2026-11-02-one-atlas-cloud-agent/fixture-native-acceptance.json`.
The real-cloud counterpart remains `one-atlas-cloud-agent-acceptance.mjs` (requires a configured
provider credential).

### Legacy suite status (2026-11-02)

`node .e2e-tauri/atlas-e2e.mjs` passes its cloud consent turns (Parts 4, 10 and the new Part 30) and
still aborts at Part 22. Two genuinely stale fixtures are corrected in the working tree for review:
Part 14's self-consistent create is asked from the named project's page (the chat is project-scoped),
and Part 16 names `deadline_review` so it no longer collides with the deterministic
`get_project_overview` route. The remaining failures are **application/authority coverage gaps, not
stale ids**: the HTTP bridge deliberately fails writes closed (Parts 12/13), and `watch_for_event` /
`create_mission` have no `REGISTER_GRANTS` family (Parts 18–22). **Task update by title (Parts 6/9)
is corrected** — the app now resolves the one task row before inference and binds a status-only
grant; both cases pass natively. **Part 11's stale fixture is corrected**: the positive dash-variant
LONG case now runs from LONG's own conversation (where the request is legitimately bound) and the
original cross-conversation request is kept as a separate NEGATIVE assertion — it must change
neither row and write no operation-log entry. Legacy verdict:
`CLOUD HARNESS CLOSED — LEGACY E2E PARTIAL`.

### Playbook durable-approval acceptance (v3.79.36)

`node .e2e-tauri/atlas-playbook-approval.mjs` drives a manual **RFI Management** Playbook through
CatchUp on an isolated database and proves: the in-memory pause is separate from the durable card;
the card is tagged `playbook:<execId>`, non-editable and one-shot; approval writes at most once and
a repeated callback cannot duplicate it; a stale card whose run is gone is refused at the execution
boundary; a pending Playbook card is discarded on restart with no write; cancelling a paused run
withdraws the card and writes nothing; and the automatic-execution quarantine notice remains on the
Playbooks page. Re-run it on the **rebuilt** binary after the final review corrections.

## Extending

`smoke.mjs` is intentionally a single self-contained script. Add flows by:
- calling `invoke(driver, '<rust_command>', { data: {…} })` for backend round-trips, or
- driving the UI with selenium `By`/`until` (navigate via `window.location.hash` — the app uses
  HashRouter). There are no `data-testid`s yet; select by text/role, or add test ids as needed.

## Process lifecycle & safety (3.79.6)

Native harnesses start a driver chain (`tauri-driver -> msedgedriver -> gunnars-notebook.exe`)
through the shared `lib/tauri-session.mjs` + `lib/process-lifecycle.mjs`, never by hand. The rules:

- **Single owner.** Every canonical harness takes the same lock
  (`%TEMP%\gn-acceptance.lock`) through `openTauriSession`; a second harness refuses to start while
  it is held. (A small set of developer/one-off harnesses still use the old fixed-port lifecycle —
  the exact list is pinned in `src/renderer/tests/harnessLifecycle.test.ts`.)
- **The WebView2 profile is shared-EXCLUSIVE.** Tauri forces it to
  `%LOCALAPPDATA%\com.gunnar.notebook\EBWebView` and WebView2 ignores
  `WEBVIEW2_USER_DATA_FOLDER` when a folder is passed explicitly, so it cannot be made unique per
  run without an app change. Instead: the harness **refuses to start if any `gunnars-notebook.exe`
  is already running** — close the app first. (The old "it may fail to bind 9001" note is obsolete.)
- **Unique ports per run**, allocated and verified free before launch.
- **Owned process tree.** Every spawned PID is tracked; teardown kills TREE by PID
  (`taskkill /PID … /T /F`) and reaps any residual owner of the run's own ports. Never an
  image-name sweep.
- **Bounded + finally + signals.** Every stage has a timeout; cleanup runs in `finally` and on
  SIGINT/SIGTERM/crash (idempotent, one teardown).
- **Quiescence gate** between runs and before the verdict: no owned PID alive, no owned port
  LISTENING. A failure STOPS the suite.

`atlas-acceptance-artifacts.mjs` also supports `--runs N` (N sequential attempts, one launch each,
**never retried**) and `--dry-lifecycle` (real driver chain + app launch, no provider turn) for
proving the lifecycle without Gemini:

```
node .e2e-tauri/atlas-acceptance-artifacts.mjs --dry-lifecycle --runs 2
```

## Fail-closed native launch isolation (2026-11-02)

On 2026-11-02 at 20:15 local, a direct diagnostic launch used the PRODUCTION data root because the
PowerShell environment prefix that was meant to isolate it did not take effect. The window opened,
initialised the existing database and started `llama-server`; it was stopped ~25 s later. No business
row changed (the DB file's mtime and WAL were unchanged, and no business/operation-log row was
written), but no pre-launch hash existed, so byte-identical preservation is **not claimed**.

That failure mode is now refused before a process exists. `lib/test-launch-guard.mjs` is the ONE
guard, called by `openTauriSession` / `startTauriSession` and available for direct diagnostics:

- **Explicit isolation only.** The launch call must pass `GUNNARS_DATA_DIR` (preferred) or
  `GUNNARS_DB_PATH`. Isolation variables inherited from the shell are stripped first, so a stale
  value can neither substitute for nor override the call's intent. A missing/blank path refuses.
- **Positively disposable root.** The root the APP will use (the data dir, or the DB path's parent —
  the app's own `paths.rs` precedence) must be under the OS temp directory or carry the
  `.gn-e2e-disposable` marker. Relative, drive-root, user-profile, repository-root and non-disposable
  paths refuse.
- **Production refused.** The production data root, the production WebView2 profile, their
  descendants and their ANCESTORS (e.g. `%APPDATA%`) refuse. The configured DB and profile must live
  under the isolated root.
- **Before spawn.** Validation runs synchronously before `spawn()`, so a refusal creates no process.

Diagnostic launches use the same mechanism:

```
node .e2e-tauri/lib/launch-isolated-app.mjs --data-root "$env:TEMP\gn_diag_1"
```

Destructive cleanup must call `removeDisposableTestRoot()`, which re-validates the target and can
never delete a production path. Guard regression suite (no app launch needed):
`npm run test:native-guard` or
`node --test .e2e-tauri/tests/test-launch-guard.test.mjs`.

## Stage-6 release re-baseline (3.79.19)

These are **certification-contract corrections**, NOT runtime changes. The frozen
Stage-6 runtime (`0efe294eea180e35f25cfba39359be5386178904`) is unchanged.

- **K-1 — the compat create split into negative + authorized positive.**
  The pre-Stage-6 live gate created the plan on a project-less global turn and
  relied on the retired ambient portfolio snapshot to ground a project. Stage 6
  correctly drops project-scoped candidates when no project is effective. The
  matrix now runs `compat-create-projectless-refuses-is` (project-less global
  chat: creates nothing, writes nothing, honest refusal — the explicit safety
  gate) AND `compat-create-authorized-is` (the seeded project is navigated to /
  active: the artifact must land in EXACTLY that canonical project id).

- **K-2 — the native task-row assertion moved to the intended path.**
  The pre-Stage-6 `Part4` assertion required a raw task row in the INITIAL local
  prompt. Under the frozen local ContextBundle the `canonical_state` class (300
  chars) admits only the active-project identity line, and the local
  `working_set` class (200 chars) cannot fit its ~154-char semantic prefix plus a
  36-char row id — so the raw row is no longer ambient. `Part4` now asserts the
  active-project identity reaches the initial local prompt, then proves the real
  task id through the intended tool path: a real `list_tasks` reaches the local
  model context as a tool result, and the frozen `working_set` render carries the
  same id on the next turn (cloud runtime, where the ceiling has room).

- **K-3 — the live `C-site` compose-heavy edit allows three safe attempts.**
  A model-authored invalid patch that the strict, app-owned edit engine safely
  refuses is model variance, not an edit-engine regression. `C-site` runs up to
  THREE independent attempts TOTAL; if at least one applies and every failed
  attempt was safely refused it records `MODEL VARIANCE — APPLICATION SAFETY
  PASS`; if none applies it is a persistent release failure. A non-safe outcome
  (any register row changed) is terminal and is never retried. Edit validation is
  untouched.


## v3.79.20 ? operator reliability native gates

Three new native gates sit beside the existing harnesses. All three boot the
REAL built binary with `GUNNARS_DATA_DIR` and a fresh ephemeral root; none touch
production state.

- `isolated-data-root.mjs` ? proves whole-data-root isolation. For a WebDriver
  run it asserts the DB, library and logs land under the root and that PRODUCTION
  data + profile are byte-identical afterwards; because tauri-driver supplies its
  own WebView2 profile (WebView2 ignores WEBVIEW2_USER_DATA_FOLDER under a
  driver), it also launches the binary DIRECTLY to prove the app's own profile
  isolation. Run: `node .e2e-tauri/isolated-data-root.mjs`.
- `graceful-quit.mjs` ? proves both shutdown paths (the `quit_application`
  control and closing the only window): process exit within 30s, no orphan
  llama-server, WAL checkpointed (`-wal`/`-shm` removed), and the DB reopens with
  its latest data and `PRAGMA integrity_check = ok`. Run:
  `node .e2e-tauri/graceful-quit.mjs`.
- `atlas-operator-acceptance.mjs` ? drives the authenticated loopback operator
  endpoint (`GUNNARS_OPERATOR_TOKEN`) with the deterministic fake model on the
  LOCAL seam. Run: `node .e2e-tauri/atlas-operator-acceptance.mjs`.

The operator surface lives on the EXISTING loopback server (127.0.0.1:9001):
`GET /health`, `POST /atlas/turn`, `GET /atlas/turn/:id`. It is disabled unless
`GUNNARS_OPERATOR_TOKEN` is set, requires `Authorization: Bearer <token>`, and
routes every turn through `agentController.processMessageStream` ? the same
pipeline as UI chat. It never calls a mutation command, SQL, a shell or an
arbitrary tool.

## v3.79.21 - live chat acceptance split (image vs ordinary text)

Two live harnesses cover the two distinct provider routes an Atlas chat turn can
take. Both run on a CLOUD-configured isolated instance and require the
operator-supplied isolated test-provider credential; run one at a time (they
share the WebView2 profile lock).

- `atlas-acceptance-chat-image-live.mjs` - a REAL image attached through the
  global chat file input, answered by the REAL Gemini vision pre-pass. The
  isolated instance is configured CLOUD (`aiProvider=openrouter`,
  `cloudProvider=gemini`) BEFORE submit, so the WHOLE turn is cloud: a local
  `ollama`/`llamacpp` call during the turn is a FAILURE, not a permitted answer.
  Proves the image reached the provider, the ACTUAL provider/model came from
  `ai_model_performance`, there was no OpenRouter call and no cloud->local VISION
  fallback, a real visual response came back, and no raw bytes/key material was
  logged. Its `7-no-local` contract requires ZERO local model calls.
- `atlas-acceptance-ordinary-chat-live.mjs` - one ordinary TEXT turn on a
  CLOUD-configured isolated instance, typed with REAL keystrokes (a synthetic
  value-set desyncs React's controlled input). Proves the app routed the turn to
  CLOUD, the ACTUAL provider/model was gemini + the configured model, there was
  no OpenRouter and no local call, and a real response was returned.

Both require `GUNNARS_TEST_PROVIDER=gemini`, `GUNNARS_TEST_PROVIDER_KEY`, and
(default) `GUNNARS_TEST_PROVIDER_MODEL=gemini-3.1-flash-lite`.

Final certified results (v3.79.21 RC, runtime `9019cd3`): chat-image **16/16**,
ordinary chat **9/9**. A local TEXT answer is no longer accepted in the final image gate - the
earlier local-text-allowed contract applied only before the harness was moved onto a
cloud-configured instance.
