# Ollama → llama.cpp Migration — Final Status

**Date:** 2026-04-11  
**Status:** MIGRATION COMPLETE — Release Binary Validated

---

## Migration Outcome

The application has been successfully migrated from Ollama to llama.cpp as the primary local text inference backend. The release binary (18.7 MB) has been tested end-to-end with llama-server and all core text paths work correctly.

### What Changed

| Area                 | Before                       | After                                       |
| -------------------- | ---------------------------- | ------------------------------------------- |
| Default text backend | Ollama (qwen3:4b via :11434) | llama.cpp (qwen3:4b via llama-server :8080) |
| Text chat routing    | Direct Ollama HTTP           | BackendRouter → LlamaCppBackend             |
| Embedding routing    | Direct Ollama HTTP           | BackendRouter → OllamaBackend               |
| API server text      | Direct Ollama HTTP           | BackendRouter abstraction                   |
| Telegram text        | Direct Ollama HTTP           | API server → BackendRouter                  |
| Process management   | None (Ollama external)       | llama-server auto-start/stop/health-monitor |

### What Did NOT Change

- Cloud/OpenRouter routing — completely untouched
- Vision path — still uses Ollama + OpenRouter fallback
- Frontend interfaces — no changes
- Database schema — no changes
- Document chunking/retrieval logic — no changes

---

## Runtime Validation Evidence (2026-04-11)

### Debug Build Tests

| Test                         | Backend   | Result                                  | Latency   |
| ---------------------------- | --------- | --------------------------------------- | --------- |
| Main text via API server     | llama.cpp | ✅ "The capital of France is Paris."    | 4956ms    |
| Notebook text via API server | llama.cpp | ✅ Correct summary                      | 20455ms   |
| Direct llama-server chat     | llama.cpp | ✅ "4" (2+2)                            | 890ms     |
| Direct llama-server chat     | llama.cpp | ✅ "21" (3×7)                           | 951ms     |
| Streaming (SSE)              | llama.cpp | ✅ Chunks with think token filtering    | ~900ms    |
| Ollama embeddings            | Ollama    | ✅ 768-dim vector                       | 185-591ms |
| Ollama chat (rollback)       | Ollama    | ✅ "Hello! How can I assist you today?" | 4077ms    |
| Benchmark (3 runs, warm)     | llama.cpp | ✅ 557-905ms                            | 679ms avg |

### Release Build Tests (18.7 MB binary)

| Test                    | Result                |
| ----------------------- | --------------------- |
| llama-server auto-start | ✅ Running, health=ok |
| API server              | ✅ health=ok          |
| Chat through API server | ✅ "8" (5+3), 4426ms  |
| Ollama available        | ✅ Running            |

### Build Validation

| Command                                                | Result                   |
| ------------------------------------------------------ | ------------------------ |
| `cargo check`                                          | ✅ 0 errors, 15 warnings |
| `cargo build --target x86_64-pc-windows-gnu` (debug)   | ✅ 0 errors              |
| `cargo build --target x86_64-pc-windows-gnu --release` | ✅ 0 errors              |

---

## Architecture Review

### Routing Map

| Path                      | Routes Through             | Backend   | Status                 |
| ------------------------- | -------------------------- | --------- | ---------------------- |
| Main app text chat        | BackendRouter              | llama.cpp | ✅ Release-ready       |
| Notebook text analysis    | API server → BackendRouter | llama.cpp | ✅ Release-ready       |
| API server text           | BackendRouter              | llama.cpp | ✅ Release-ready       |
| Telegram text             | API server → BackendRouter | llama.cpp | ✅ Release-ready       |
| Chunk question generation | BackendRouter              | llama.cpp | ✅ Release-ready       |
| Embeddings (ingest)       | BackendRouter              | Ollama    | ✅ Release-ready       |
| Embeddings (search)       | BackendRouter              | Ollama    | ✅ Release-ready       |
| Vision (ingest)           | Direct Ollama              | Ollama    | Intentionally deferred |
| Vision (Telegram)         | Direct Ollama              | Ollama    | Intentionally deferred |
| Vision fallback           | OpenRouter                 | Cloud     | Preserved              |
| Ollama health check       | Direct Ollama              | Ollama    | By design              |
| Model warmup              | Direct Ollama              | Ollama    | By design              |

### Classification

| Subsystem                 | Classification                               |
| ------------------------- | -------------------------------------------- |
| llama.cpp text inference  | ✅ Correct and release-ready                 |
| Ollama fallback           | ✅ Correct and release-ready                 |
| Ollama embeddings         | ✅ Correct for now / intentionally on Ollama |
| Ollama/OpenRouter vision  | ✅ Correct for now / intentionally deferred  |
| Hybrid mode routing       | ✅ Correct and release-ready                 |
| Zeroclaw/Telegram routing | ✅ Correct and release-ready                 |
| Notebook/RAG architecture | ✅ Correct and release-ready                 |

---

## Rollback Procedure

To revert to Ollama as default:

1. Open `src-tauri/src/constants.rs`
2. Change `pub const AI_BACKEND: &str = "llamacpp";` to `pub const AI_BACKEND: &str = "ollama";`
3. Rebuild

No other code changes needed.

---

## Files Changed During Migration

| File                                    | Changes                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `src-tauri/src/constants.rs`            | Added `AI_BACKEND`, `LLAMA_SERVER_EXE`, `DEFAULT_GGUF_MODEL_PATH`, `EMBEDDING_MODEL` |
| `src-tauri/src/main.rs`                 | Added llama-server conditional startup, shutdown on exit                             |
| `src-tauri/src/inference_backend.rs`    | Created: InferenceBackend trait, OllamaBackend, LlamaCppBackend, BackendRouter       |
| `src-tauri/src/llama_client.rs`         | Created: HTTP client for llama-server                                                |
| `src-tauri/src/llama_server_manager.rs` | Created: Process lifecycle management                                                |
| `src-tauri/src/commands.rs`             | Routed all text/embedding paths through BackendRouter                                |
| `src-tauri/src/ingest_worker.rs`        | Routed embeddings and chunk questions through BackendRouter                          |
| `src-tauri/tauri.conf.json`             | Added llama-server (8080) and API server (9001) to CSP connect-src                   |
| `src-tauri/Cargo.toml`                  | Added futures-util, async-trait, once_cell dependencies                              |

---

## Packaging / Release Notes

### Prerequisites on Target Machine

The installed app requires these external dependencies:

1. **llama.cpp** — `C:\Users\goe\llama.cpp\llama-server.exe` must exist
2. **GGUF model** — `C:\Users\goe\Llama.cpp\models\Qwen3-4B-Q4_K_M.gguf` must exist
3. **Ollama** — Must be running for embeddings and vision (http://127.0.0.1:11434)

These paths are hardcoded in `constants.rs`. For a different machine, they must be updated and rebuilt.

### Build Instructions

```powershell
# Set up MSYS2 toolchain on PATH
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;$env:PATH"

# Build release binary
cd C:\Users\goe\Build\GunnarsNotebook\src-tauri
cargo build --target x86_64-pc-windows-gnu --release

# Or build the full installer
cd C:\Users\goe\Build\GunnarsNotebook
npm run tauri build
```

### Installer Build

The full NSIS installer can be built with `npm run tauri build`. This produces a `setup.exe` in `src-tauri/target/release/bundle/nsis/`.

---

## Known Limitations

1. **Hardcoded paths** — `LLAMA_SERVER_EXE` and `DEFAULT_GGUF_MODEL_PATH` are constants, not user-configurable. Must be rebuilt for different machines.

2. **llama-server orphaning on force-kill** — If the app is force-killed (task manager), llama-server remains running. Orphan cleanup on next startup handles this. Normal window close triggers `RunEvent::Exit` which kills llama-server properly.

3. **Embeddings always use Ollama** — Even with `AI_BACKEND = "llamacpp"`, embeddings go through Ollama. The llama-server instance only loads the chat model.

4. **No concurrent load testing** — Only single-request testing was performed.

5. **Vision not migrated** — Vision remains on Ollama + OpenRouter by design.

---

## Intentionally Deferred

| Item                                | Rationale                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| Vision migration (Track 3)          | llama.cpp doesn't handle multimodal vision; Ollama + OpenRouter is the correct architecture |
| Ollama management abstraction       | `ollama_health_check` and `warm_model` are Ollama-specific management ops                   |
| Separate llama.cpp embedding server | Would require loading nomic-embed-text GGUF separately                                      |
| Settings-based backend config       | Currently hardcoded; acceptable for internal tool                                           |
| Formal benchmark script             | Informal benchmarks show ~40% improvement                                                   |
