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
