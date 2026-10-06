# Installation Guide

> **SUPERSEDED / HISTORICAL (pre-Atlas, ~v3.2.0).** This guide describes an Ollama-era build and
> its version, schema and paths are out of date. It is kept for history and is not maintained.
> For the current release see [`README.md`](README.md) and
> [`docs/ATLAS_RUNTIME_CURRENT_STATE.md`](docs/ATLAS_RUNTIME_CURRENT_STATE.md) (Gunnars Notebook /
> Atlas **v3.79.20**, certified runtime `71e1b77`, schema v41, tag `v3.79.20`). Do not treat the
> version, DB filename, schema level or model names below as current.

**Version at the time of writing: 3.2.0**

---

## System Requirements

| Requirement      | Version | Notes                               |
| ---------------- | ------- | ----------------------------------- |
| Windows          | 10/11   | 64-bit only                         |
| WebView2 Runtime | Latest  | Pre-installed on Windows 10/11      |
| RAM              | 8 GB+   | 16 GB recommended for local AI      |
| Disk Space       | 500 MB  | Plus model files and user data      |

---

## Installation

### Standard Install (Recommended)

Run `Gunnars Notebook_3.2.0_x64-setup.exe`.

The installer:
1. Installs to `%LOCALAPPDATA%\Programs\Gunnars Notebook\`
2. Creates Start Menu and Desktop shortcuts
3. Downloads and installs WebView2 Runtime if not already present (~15 MB)

**Upgrading from any previous version:** install directly on top — no uninstall needed. The SQLite database in `%APPDATA%\com.gunnar.notebook\` is never touched by the installer. Schema migrations run automatically on first launch and are incremental (only new migrations run, never twice).

---

## First Launch

On first run the app:
1. Initialises the database at `%APPDATA%\com.gunnar.notebook\`
2. Runs any pending schema migrations (currently up to v13)
3. Starts the local inference server on port 9001
4. Checks Ollama connectivity and warms up models
5. Opens the main window

---

## AI Backend Setup

Gunnars Notebook uses **Ollama** as the local inference backend.

### Install Ollama

Download from [ollama.ai](https://ollama.ai) and install. Ollama runs as a background service on port 11434.

### Pull Required Models

Open a terminal and run:

```powershell
# Primary worker — handles 80% of all tasks
ollama pull qwen3:4b

# Vision + image Q&A
ollama pull qwen3-vl:4b

# OCR during document ingest
ollama pull maternion/LightOnOCR-2:1b

# Semantic search / RAG embeddings
ollama pull nomic-embed-text
```

Minimum viable setup (local only, no vision): `qwen3:4b` + `nomic-embed-text`.

### Cloud AI (Optional)

For cloud fallback or full cloud mode, add an **OpenRouter API key** in **Settings → AI Providers**. The app uses `google/gemini-2.5-flash-lite` by default. Cloud mode enables longer context, faster responses, and multi-action agent cycles.

---

## Autonomous Agent (Atlas) Setup

Atlas is the background PM assistant that observes your projects every 60 seconds and takes actions. It starts automatically when the app launches if enabled in **Settings → Atlas**.

### Enable Telegram Alerts (Optional but Recommended)

Atlas can push alerts and ask yes/no questions to your Telegram. To set up:

1. Message `@BotFather` on Telegram → `/newbot` → copy the token
2. In **Settings → Integrations → Telegram**, paste the token and click **Start**
3. Send any message to your bot — Atlas will detect your chat ID automatically
4. Test with **Send Test Message**

Once connected, Atlas will:
- Push daily digests every morning
- Alert you to critical risks and budget overruns
- Ask YES/NO questions for significant actions when you are away

---

## Troubleshooting

### App closes immediately

Check `%APPDATA%\com.gunnar.notebook\logs\app.log`.

### WebView2 not found

Install manually from the [Microsoft WebView2 page](https://developer.microsoft.com/en-us/microsoft-edge/webview2/).

### Ollama not detected

Ensure Ollama is running (`ollama serve` in a terminal or the Ollama tray icon is active). The app connects to `http://localhost:11434`. Check **Settings → AI Status** for the health indicator.

### Local AI responses are slow

- `qwen3:4b` on CPU runs at ~80 tokens/sec on 32 GB RAM. First response after startup is slower (model load ~30–60s).
- The app shows a loading indicator and has a 300s pre-first-token timeout — do not close the window.
- If you have a GPU, Ollama will use it automatically for significantly faster inference.

### Schema migration errors

If the app crashes on launch with a database error, check the log. Schema migrations are one-way and additive — rolling back is not supported. If you need to reset, delete `%APPDATA%\com.gunnar.notebook\db.sqlite` (this deletes all data).

---

## Data Location

| Item | Path |
|------|------|
| Database | `%APPDATA%\com.gunnar.notebook\db.sqlite` |
| Logs | `%APPDATA%\com.gunnar.notebook\logs\` |
| App binaries | `%LOCALAPPDATA%\Programs\Gunnars Notebook\` |
| Ollama models | `%USERPROFILE%\.ollama\models\` |
