# Gunnars Notebook

AI-Powered Project Management System with NotebookLM capabilities.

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

### Ollama (AI Engine)

```bash
# Install from https://ollama.com
# Pull required models:
ollama pull qwen3.5:9b             # Primary chat/reasoning (optimized for CPU)
ollama pull qwen3-vl:4b            # Vision and OCR
ollama pull maternon/LightOnOCR-2:1b  # Document OCR
ollama pull nomic-embed-text       # Embeddings
```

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

## Project Structure

```
src/
├── renderer/          # React frontend
│   ├── lib/
│   │   ├── agentController.ts   # Agent orchestration
│   │   ├── toolExecutor.ts      # Tool execution
│   │   ├── ollamaService.ts     # Ollama API client
│   │   ├── models.ts            # Model configuration
│   │   └── tauriAdapter.ts      # IPC bridge (Tauri)
│   └── directives/              # Agent prompts
├── shared/            # Shared types

src-tauri/
├── src/
│   ├── main.rs          # Tauri entry point
│   ├── commands.rs      # IPC command handlers
│   ├── database.rs      # SQLite database
│   └── ollama_client.rs # Ollama HTTP client
├── Cargo.toml           # Rust dependencies
└── tauri.conf.json      # Tauri configuration
```

## Security

- File system access scoped to app data and model directories
- Shell commands restricted to whitelisted executables
- CSP prevents XSS and injection attacks
