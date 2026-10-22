# Gunnars Notebook

AI-Powered Project Management System with NotebookLM capabilities.

> **Installed release: v3.79.33 corrective (2026-10-22) — FIRST LAUNCH PASS.**
> Autonomy safety foundation plus verified proactive auto-pause. Installed
> executable 27,426,101 bytes, SHA-256
> `36ABF5E45980281F6EC75272B6EADFEE36ECDE8971020CDDDF3ACF01F17A7035`;
> schema v42. Newest Git tags are `v3.79.22`, `v3.79.21` and `v3.79.20`;
> v3.79.23–v3.79.33 are untagged builds, and v3.79.20 remains the last full RC
> certification milestone. See
> [`docs/APP_STATUS.md`](docs/APP_STATUS.md) and
> [`docs/BUILD_STATUS.md`](docs/BUILD_STATUS.md) for evidence and hashes.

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

Atlas is the assistant. The current released runtime is **Gunnars Notebook / Atlas — v3.79.20**
(Operator Reliability Hardening; certified runtime `71e1b77`, schema v41, tag `v3.79.20`), a
**maintenance release on the frozen Stage-6 runtime** — Stage 6 itself is **closed and frozen**.
Read in this order:

1. [`docs/ATLAS_RUNTIME_CURRENT_STATE.md`](docs/ATLAS_RUNTIME_CURRENT_STATE.md) — how Atlas works
   right now: architecture, memory, context, project isolation, delete integrity, project write
   authority, mutation provenance, write safety, operator control, formal work product quality,
   local/cloud.
2. [`docs/ATLAS_3_79_20_RC_CERTIFICATION.md`](docs/ATLAS_3_79_20_RC_CERTIFICATION.md) — the
   v3.79.20 release-engineering record and its certification evidence.
3. [`docs/ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](docs/ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md)
   — the frozen Stage-6 architecture (v3.79.19), TARGET vs RELEASED.
4. [`docs/ATLAS_RELEASE_PROCESS.md`](docs/ATLAS_RELEASE_PROCESS.md) — how a release is built,
   independently reviewed, certified and frozen.
5. [`CLAUDE.md`](CLAUDE.md) §0 — the invariants a change must not accidentally undo.
6. [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md) — the certified foundation (app `3.58.5`).
7. [`POST_READY_BACKLOG.md`](POST_READY_BACKLOG.md) — the live backlog.

v3.79.20 carries non-blocking, documented boundaries only (Telegram chat-turn claim boundary,
`USE_CREATED_PROJECT` fail-closed across execute-call boundaries, local 4B tool selection,
and an informational empty-`project_memory_assertions` restore note) — see the current-state doc
§16.4. None are release blockers. The next step is **Stage 7 or a separately approved
maintenance patch**.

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
