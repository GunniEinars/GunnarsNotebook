# Gunnars Notebook

AI-Powered Project Management System with NotebookLM capabilities.

> **Installed release: v3.79.34 — JARVIS Phase B (2026-10-22) — FIRST LAUNCH PASS.**
> Supervised multi-worker workflow engine over the v3.79.33 control plane: direct ordinary
> chat, sequential/parallel workflow planning for explicit JARVIS runs, up to three read-only
> cloud workers, verified findings, parent-only execution through the existing executor,
> durable runs in `app_state` with restart recovery, and approval reconciliation. Installed
> executable 27,443,932 bytes, SHA-256
> `2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC`;
> schema v42; installed and launched once through the existing Start Menu shortcut at
> 21:45 local. The previous installed release, v3.79.33 corrective, is superseded.
> Newest Git tags are `v3.79.22`, `v3.79.21` and `v3.79.20`;
> v3.79.23–v3.79.34 are untagged builds, and v3.79.20 remains the last full RC
> certification milestone. See
> [`docs/APP_STATUS.md`](docs/APP_STATUS.md) and
> [`docs/BUILD_STATUS.md`](docs/BUILD_STATUS.md) for evidence and hashes.
>
> **JARVIS is installed but was not exercised at first launch.** No workflow was
> started and live multi-worker provider performance remains unverified. Contract and
> limitations: [`docs/ATLAS_JARVIS_PHASE_B.md`](docs/ATLAS_JARVIS_PHASE_B.md).

## Prerequisites

### Windows WebView2 Runtime (Required)

The application requires Microsoft Edge WebView2 Runtime. This is typically pre-installed on Windows 10/11, but may need manual installation on older systems.

**Installation options:**

- **Automatic**: The installer will download and install WebView2 if not present
- **Manual**: Download from https://developer.microsoft.com/en-us/microsoft-edge/webview2/

To check if WebView2 is installed:

```powershell
Get-ItemProperty "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" -ErrorAction SilentlyContinue
```

### Node.js

- Node.js 18+ and npm

### Rust Toolchain (for Tauri)

```bash
# Windows: Download from https://rustup.rs/
# Or use winget:
winget install Rustlang.Rustup

# Verify installation
rustc --version
cargo --version
```

### Local AI

The local **text** model runs on **llama.cpp** (`llama-server`), not Ollama. Ollama serves only
vision, OCR and embeddings — see [`AGENTS.md`](AGENTS.md) §3 for the full configuration.

```bash
# llama.cpp: download the Qwen3.5-4B Q4_K_M GGUF, then run llama-server on :8080
# (the app starts and manages llama-server itself; see llama_server_manager.rs)

# Ollama — vision, OCR and embeddings only:
ollama pull qwen3-vl:4b               # Vision
ollama pull maternon/LightOnOCR-2:1b  # Document OCR
ollama pull nomic-embed-text          # Embeddings
```

Cloud is the recommended interactive configuration: `Gemini 3.1 Flash-Lite` via OpenRouter, with
Gemini Direct as the fallback. See [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md).

## Installation

```bash
# Install dependencies
npm install

# Build Rust backend (first time only)
cd src-tauri && cargo build && cd ..
```

## Development

### Tauri Mode (Recommended & Required for Models)

```bash
npm run dev:tauri
```

This starts both the Vite dev server and the Tauri backend. **This is the only mode where local AI models will function.**

### Browser Mode (UI Mock Only)

```bash
npm run dev
```

Uses mock IPC for development without Rust backend. **AI models and local file system features WILL NOT WORK in this mode.**

## Build

```bash
# Production build
npm run build:tauri
```

## Where to start (Atlas)

Atlas is the assistant. The installed release is **v3.79.34** — **JARVIS Phase B**, the
supervised multi-worker execution plane (first launch PASS, 2026-10-22). Read in this order:

1. [`docs/ATLAS_RUNTIME_CURRENT_STATE.md`](docs/ATLAS_RUNTIME_CURRENT_STATE.md) — how Atlas works
   right now: architecture, memory, context, project isolation, delete integrity, project write
   authority, mutation provenance, write safety, operator control, formal work product quality,
   local/cloud.
2. [`docs/ATLAS_JARVIS_PHASE_B.md`](docs/ATLAS_JARVIS_PHASE_B.md) — the Phase B contract:
   planner, worker permissions, durability/recovery, cancellation, budgets, approvals, tests,
   limitations.
3. [`docs/ATLAS_JARVIS_FOUNDATION.md`](docs/ATLAS_JARVIS_FOUNDATION.md) — Phase A (v3.79.33):
   fail-closed permissions, cancellation, Workflow Rules, verified auto-pause.
4. [`docs/ATLAS_3_79_20_RC_CERTIFICATION.md`](docs/ATLAS_3_79_20_RC_CERTIFICATION.md) — the
   v3.79.20 release-engineering record and its certification evidence.
5. [`docs/ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](docs/ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md)
   — the frozen Stage-6 architecture (v3.79.19), TARGET vs RELEASED.
6. [`docs/ATLAS_RELEASE_PROCESS.md`](docs/ATLAS_RELEASE_PROCESS.md) — how a release is built,
   independently reviewed, certified and frozen.
7. [`CLAUDE.md`](CLAUDE.md) §0 — the invariants a change must not accidentally undo.
8. [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md) — the certified foundation (app `3.58.5`).
9. [`POST_READY_BACKLOG.md`](POST_READY_BACKLOG.md) — the live backlog.

v3.79.33 carries the documented boundaries recorded in the current-state doc §24 (Telegram
chat-turn claim boundary, local 4B tool selection, and the Phase A/B split). v3.79.34 adds
JARVIS Phase B and is **installed and first-launch accepted** (2026-10-22, 21:45 local);
its installer and standalone binary are archived in `release-archive/v3.79.34/`. No workflow
was started at first launch, and live multi-worker provider performance remains unverified.
The release preflight passed on 2026-10-22 (baseline HEAD `192adce`, artifacts re-hashed, fresh
v3.79.33 rollback verified). Independent review still requires separate authorization. Phase C
remains unimplemented; the remaining roadmap is recorded in `ATLAS_JARVIS_PHASE_B.md` §12.

## Project Structure

```
src/
├── renderer/          # React frontend
│   ├── lib/
│   │   ├── agentController.ts   # Turn orchestration (routing, tools, claims)
│   │   ├── toolExecutor.ts      # THE tool executor and every write guard
│   │   ├── atlasRuntime/        # Intent, routing, tool subsetting, turn policy
│   │   ├── skills/              # Professional procedures (one registry, one executor)
│   │   ├── autonomousAgent/     # Observation → plan → execute → report
│   │   ├── models.ts            # Model configuration
│   │   └── tauriAdapter.ts      # IPC bridge (Tauri)
│   └── directives/              # Atlas's layered prompt directives (identity lives here)
├── shared/            # Shared types

src-tauri/
├── src/
│   ├── main.rs               # Tauri entry point + generate_handler![]
│   ├── commands/             # IPC command modules (8 domains)
│   ├── database.rs           # SQLite schema + migrations
│   ├── llama_server_manager.rs  # llama.cpp lifecycle
│   └── ollama_client.rs      # Ollama HTTP client (vision/OCR/embeddings)
├── Cargo.toml           # Rust dependencies
└── tauri.conf.json      # Tauri configuration
```

## Security

- File system access scoped to app data and model directories
- Shell commands restricted to whitelisted executables
- CSP prevents XSS and injection attacks
