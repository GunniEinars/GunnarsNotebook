# Ollama → llama.cpp Migration Plan

**Date:** 2026-04-10
**Author:** Migration analysis (Claude Opus 4.6)
**Status:** Investigation & Planning Complete — Ready for Phase 0 Execution

---

## 1. Executive Summary

### Recommendation: Proceed with Migration — Conditional on Phase 2 Benchmark Results

The migration from Ollama to llama.cpp is **architecturally justified** but must be validated empirically before committing. The expected gains are real but their magnitude on this specific hardware (32 GB RAM, CPU-only, Windows 11) must be measured, not assumed.

**Biggest Expected Gains:**
- **Reduced memory overhead:** Ollama's Go runtime, model management layer, and HTTP server consume ~200–400 MB on top of model weights. llama.cpp's C++ server (`llama-server`) has near-zero overhead beyond the model itself.
- **Lower time-to-first-token (TTF):** Ollama's model loading/unloading logic, health-check polling, and Go-to-C++ FFI bridge add latency. llama.cpp eliminates these layers.
- **Direct KV cache control:** llama.cpp exposes `--cache-type-k`, `--cache-type-v`, slot management, and continuous batching — none of which Ollama surfaces. On a memory-constrained CPU system, Q8_0 or Q4_0 KV quantization can reclaim 2–4 GB.
- **Better concurrency model:** llama.cpp's `--parallel N` with slot-based scheduling is purpose-built for the exact use case (main app + Zeroclaw sharing one model). Ollama's single-request serialization (the `OLLAMA_SEMAPHORE` and `RequestQueue`) would be replaced by native slot management.
- **Embedding co-serving:** llama.cpp can serve embeddings from the same process (with `--embedding`), eliminating the need for a separate nomic-embed-text model load.

**Biggest Risks:**
- **Ollama API surface is deeply embedded:** 6 Rust files and 20+ TypeScript files reference Ollama-specific APIs (`/api/chat`, `/api/embed`, `/api/tags`, `/api/ps`, `keep_alive`, `think: false`). This is not a drop-in swap.
- **Windows llama.cpp stability:** llama.cpp's `llama-server` on Windows (non-CUDA) is less battle-tested than on Linux. CPU-only AVX2 builds exist but must be validated for this workload.
- **No model management:** Ollama handles model downloads, GGUF versioning, and tag resolution. With llama.cpp, model files must be managed manually or via a thin wrapper.
- **Think-block suppression:** The current two-layer `think: false` + `/no_think` defense is Ollama-specific. llama.cpp uses different mechanisms for chat template control.
- **Vision model serving:** llama.cpp's multimodal support (llava/clip projection) works differently from Ollama's native `images` array. The vision pipeline (qwen3-vl:4b) requires specific validation.

**Recommended Architecture:**
- **Option C: Hybrid** — Single `llama-server` process with `--parallel 2` (one slot for main app, one for Zeroclaw/Telegram). Shared model weights, separate runtime slots. Embeddings served from the same process or a lightweight second instance.
- Zeroclaw and the main app should use the **same model and same service** but with **slot-level isolation** (llama.cpp's native parallel slot feature). This avoids double memory cost while preventing request starvation.

---

## 2. Current-State Assessment

### 2.1 Ollama API Surface Used

| Endpoint | Used By | Purpose | Frequency |
|----------|---------|---------|-----------|
| `POST /api/chat` (streaming) | `commands.rs:ai_stream_chat` | Foreground streaming chat | Every user message |
| `POST /api/chat` (non-streaming) | `commands.rs:call_ollama_chat_blocking` | API server, Telegram, background | Per API/Telegram request |
| `POST /api/chat` (non-streaming) | `telegram_bot.rs` | Photo note vision (direct) | Per photo note |
| `POST /api/chat` (non-streaming) | `ingest_worker.rs` | Vision analysis, question gen | Per ingested image/doc |
| `POST /api/embed` | `ingest_worker.rs` | Chunk embeddings | Per document chunk |
| `POST /api/embeddings` | `commands.rs` | Frontend-requested embeddings | Per RAG query |
| `GET /api/tags` | `ollama_client.rs`, `commands.rs` | Health check, model listing | Startup + periodic |
| `GET /api/ps` | `ollamaService.ts`, `commands.rs` | Running model check | Queue management |
| `POST /api/generate` | `ollama_client.rs` | Legacy non-chat completion | Warmup, rare |

### 2.2 Ollama-Specific Behaviors Depended On

1. **`keep_alive` parameter:** Controls model residency. `-1` = never unload, `600` = 10min TTL, `0` = immediate unload. Used pervasively for memory management (foreground always-resident, vision ephemeral). llama.cpp has no equivalent — models are loaded at server start and stay loaded.

2. **`think: false` in request body:** Ollama-specific extension for qwen3 models to suppress extended thinking. llama.cpp does not have this field; thinking suppression must be done via chat template manipulation or `--override-kv` parameters.

3. **`/no_think` prompt injection:** Secondary defense injected into system/user messages. This is model-level (qwen3 respects it) and will work with any backend. **Portable.**

4. **NDJSON streaming format:** Ollama streams `{"message":{"content":"tok"},"done":false}\n`. llama.cpp's OpenAI-compatible endpoint uses SSE (`data: {"choices":[{"delta":{"content":"tok"}}]}\n\n`). Different parsing required.

5. **`num_ctx` in request body:** Ollama allows per-request context window override. llama.cpp sets `--ctx-size` at server start (fixed). The current code already uses a fixed 16384 — **compatible.**

6. **Model tag resolution:** Ollama resolves `qwen3:4b-instruct-2507-q4_K_M` to a specific GGUF file internally. With llama.cpp, you point directly at the `.gguf` file path.

7. **`/api/tags` and `/api/ps`:** Health-check and model-status endpoints. llama.cpp has `/health`, `/slots`, and `/props` instead.

8. **Image handling:** Ollama accepts `"images": ["base64..."]` in the message body. llama.cpp's multimodal support requires `--mmproj` model loading and different request format (or OpenAI-compatible `image_url` in content array).

### 2.3 Files That Must Change

**Rust (Backend) — 6 files:**

| File | Lines | Ollama Coupling | Migration Effort |
|------|-------|----------------|-----------------|
| `ollama_client.rs` | 227 | FULL — raw HTTP client for Ollama | **Replace entirely** — new llama.cpp client |
| `commands.rs` | ~5900 | HIGH — `ai_stream_chat`, `call_ollama_chat_blocking`, `ai_ollama_request`, `ollama_health_check`, warmup, embeddings | **Major refactor** — 6+ functions |
| `api_server.rs` | ~1350 | HIGH — all endpoints call Ollama via `call_ollama_chat_blocking` | **Moderate refactor** — swap call targets |
| `telegram_bot.rs` | ~1600 | MODERATE — direct Ollama call for photo notes, plus API server calls | **Targeted changes** — photo note path |
| `ingest_worker.rs` | ~1300 | MODERATE — vision + embeddings via direct Ollama HTTP | **Targeted changes** — 3 functions |
| `constants.rs` | 12 | LOW — model name constant | **Trivial** — update model path |

**TypeScript (Frontend) — Key files:**

| File | Ollama Coupling | Migration Effort |
|------|----------------|-----------------|
| `ollamaService.ts` (1829 lines) | FULL — RequestQueue, streaming, health check, warmup | **Major refactor or replace** |
| `models.ts` (~560 lines) | MODERATE — model names, keep_alive config | **Update constants** |
| `agentController.ts` (~3700 lines) | LOW — calls ollamaService methods | **Minimal** — interface unchanged if adapter done right |
| `Settings.tsx` | MODERATE — Ollama health check, model listing UI | **Update health/model APIs** |
| `App.tsx` | LOW — startup warmup | **Update warmup logic** |

### 2.4 Feature Dependencies on Model Latency

| Feature | Latency Sensitivity | Current TTF | Impact of Regression |
|---------|---------------------|-------------|---------------------|
| Interactive chat | **Critical** | 2–10s typical | User sees "no response" message |
| Notebook doc analysis | Tolerant | 10–55s (180s floor) | User waits, has progress indicator |
| Telegram text response | Moderate | 5–30s | Telegram shows "typing..." |
| Telegram photo analysis | Tolerant | 30–120s | User gets progress message |
| Document ingest (vision) | Background | 60–300s | Invisible to user |
| Document ingest (embeddings) | Background | 1–5s per chunk | Invisible to user |
| Background agents | Background | Variable | Silently deferred |
| Digest generation | Background | 30–120s | User sees progress modal |

### 2.5 Technical Debt & Fragile Interfaces

1. **Dual streaming paths:** `ollamaService.ts` has both a Tauri-native path (event listeners) and a browser-fetch path (direct HTTP). The browser path hits Ollama directly at `localhost:11434`, bypassing Rust. After migration, the browser-dev path must target the new backend.

2. **`RequestQueue` + `OLLAMA_SEMAPHORE` double serialization:** Frontend serializes via `RequestQueue` (TypeScript); backend serializes via `tokio::sync::Semaphore(1)` (Rust). These are redundant. With llama.cpp's native `--parallel` slots, both could be simplified.

3. **Think-block filtering duplicated:** Filtering happens in both Rust (`commands.rs` lines 4345–4543) and TypeScript (`ollamaService.ts` `stripThinkingContent`). Should be consolidated.

4. **`/api/embeddings` vs `/api/embed`:** Two different Ollama endpoints used (`commands.rs` uses `/api/embeddings`, `ingest_worker.rs` uses `/api/embed`). These are Ollama API versions — consolidation needed.

5. **Photo note bypasses API server:** `telegram_bot.rs` line 688 calls Ollama directly for photo note vision, bypassing the `OLLAMA_SEMAPHORE`. This could race with API server requests.

### 2.6 Open Questions

- **Q1:** Does llama.cpp's `llama-server` on Windows (MSYS2/MinGW64 toolchain) support AVX2 acceleration reliably? Need to verify build/binary.
- **Q2:** Does llama.cpp support qwen3-vl (multimodal) via `--mmproj`? The clip projector for qwen3-vl may not be available as a separate file.
- **Q3:** Can llama.cpp serve nomic-embed-text embeddings alongside qwen3:4b chat from the same process, or do embeddings require a separate model load?
- **Q4:** What is the GGUF file path for `qwen3:4b-instruct-2507-q4_K_M` already downloaded by Ollama? (Typically `~/.ollama/models/blobs/...`)
- **Q5:** Does the current MSYS2 MinGW64 toolchain have the correct flags for building llama.cpp with AVX2/F16C on this CPU?

---

## 3. Performance Hypothesis and Validation Framework

### 3.1 Hypotheses

| # | Hypothesis | Expected Delta | Confidence |
|---|-----------|---------------|------------|
| H1 | TTF for interactive chat will decrease by 20–40% | -2s to -4s off 10s baseline | Medium |
| H2 | Memory usage will decrease by 200–400 MB | -200 to -400 MB | High |
| H3 | Tokens/second will be equal or slightly better | +0–5% | Medium |
| H4 | Long-context notebook analysis will benefit from KV cache quantization | -10–30% memory, no quality loss | Medium |
| H5 | Concurrent requests (app + Zeroclaw) will be faster with parallel slots vs serial queue | -30–50% P95 latency | High |
| H6 | Embedding throughput will be comparable | ±10% | Medium |

### 3.2 Benchmark Workloads

**Workload 1: Interactive Chat (Baseline)**
```
System prompt: 800 tokens (standard assistant prompt)
History: 4 turns, ~1200 tokens
User message: "Create a task to review the safety report by Friday"
Expected output: ~200 tokens
Measure: TTF, total generation time, tok/s
```

**Workload 2: Notebook Document Analysis**
```
System prompt: 800 tokens
Document context: 2 PDFs, ~4500 chars each (~2250 tokens total)
User message: "Compare these two documents and extract action items"
Expected output: ~800 tokens
Measure: TTF, total time, memory peak
```

**Workload 3: Long Context (Stress)**
```
System prompt: 800 tokens
History: max context (~14000 tokens)
User message: 200 tokens
Expected output: ~500 tokens
Measure: TTF, prefill time, memory peak, quality
```

**Workload 4: Concurrent Requests**
```
Request A: Interactive chat (workload 1)
Request B: Telegram text message (similar complexity)
Both sent simultaneously.
Measure: P50/P95 latency for each, total throughput
Compare: Serial queue (current) vs parallel slots (llama.cpp)
```

**Workload 5: Vision Analysis**
```
Model: qwen3-vl:4b-instruct
Input: 1024px JPEG (~100KB), construction site photo
Prompt: "Describe what you see in this image"
Expected output: ~300 tokens
Measure: TTF, total time, memory during vision load
```

**Workload 6: Embeddings Throughput**
```
Model: nomic-embed-text
Input: 50 chunks of 600 tokens each (typical document ingest)
Measure: Total time, per-chunk latency, memory
```

**Workload 7: Model Cold Start**
```
Measure time from process start to first token for:
- Ollama: start ollama serve → first /api/chat response
- llama.cpp: start llama-server → first /v1/chat/completions response
Include: model loading, KV cache allocation, first prefill
```

### 3.3 Benchmark Protocol

1. **Isolation:** Kill all other model processes. Close browser tabs. Measure with `Process Monitor` or equivalent.
2. **Warm state:** Run each workload 3 times, discard first run (cold cache), average last 2.
3. **Cold state:** Restart model server before each measurement for cold-start benchmarks.
4. **Memory:** Use Windows Task Manager or `Get-Process` to measure RSS at idle, during inference, and peak.
5. **Tooling:** Use the existing `scripts/benchmark-models.ts` framework, extended with llama.cpp endpoints.

### 3.4 Success Criteria

| Metric | Threshold for "Go" | Threshold for "No-Go" |
|--------|--------------------|-----------------------|
| TTF (interactive chat) | ≤ Ollama (no regression) | > 1.5× Ollama |
| Tokens/second | ≥ 90% of Ollama | < 75% of Ollama |
| Memory usage (idle) | < Ollama | > 1.2× Ollama |
| Concurrent P95 latency | < Ollama serial queue | > 2× single-request latency |
| Vision model TTF | ≤ 1.2× Ollama | > 2× Ollama |
| Embedding throughput | ≥ 80% of Ollama | < 50% of Ollama |
| Stability (100 requests) | 0 crashes, 0 hangs | Any crash or hang |

---

## 4. llama.cpp Architecture Options

### Option A: Single Shared llama-server

```
┌──────────────┐     ┌──────────────────┐     ┌─────────────┐
│  Main App    │────→│                  │     │  GGUF Files │
│  (Tauri)     │     │  llama-server    │←────│  on disk    │
│              │────→│  --parallel 2    │     └─────────────┘
└──────────────┘     │  --ctx-size 16384│
┌──────────────┐     │  --port 8080     │
│  Zeroclaw    │────→│                  │
│  (Telegram)  │     └──────────────────┘
└──────────────┘
```

| Dimension | Assessment |
|-----------|-----------|
| Operational simplicity | **Best** — one process to manage |
| Performance | Good — shared KV cache, parallel slots |
| Isolation | **Weak** — one crash kills both |
| Memory pressure | **Best** — single model copy in RAM |
| Concurrency | Good — `--parallel 2` handles both |
| Fault containment | Poor — single point of failure |
| Maintenance burden | **Lowest** |
| Observability | Simple — one process, one log |
| Deployment | Simple — one binary, one config |
| Scalability | Limited — must restart to change parallel count |

### Option B: Separate Serving Paths

```
┌──────────────┐     ┌─────────────────────┐
│  Main App    │────→│  llama-server :8080  │
│  (Tauri)     │     │  --parallel 1        │
└──────────────┘     └─────────────────────┘

┌──────────────┐     ┌─────────────────────┐
│  Zeroclaw    │────→│  llama-server :8081  │
│  (Telegram)  │     │  --parallel 1        │
└──────────────┘     └─────────────────────┘
```

| Dimension | Assessment |
|-----------|-----------|
| Operational simplicity | Poor — two processes to manage |
| Performance | Worse — double model loading, double memory |
| Isolation | **Best** — fully independent |
| Memory pressure | **Worst** — ~6 GB (model) × 2 = ~12 GB for same model |
| Concurrency | Independent — no contention |
| Fault containment | **Best** — one crash doesn't affect other |
| Maintenance burden | Higher — two configs, two health checks |
| Observability | More complex — two log streams |
| Deployment | More complex — two processes to start/stop |
| Scalability | Good — can scale independently |

**Verdict: Rejected.** On 32 GB RAM with a 4B model using ~3–4 GB, doubling to ~8 GB for the same model is wasteful. The workloads don't justify full isolation.

### Option C: Hybrid Architecture (RECOMMENDED)

```
┌──────────────┐     ┌──────────────────────┐     ┌─────────────┐
│  Main App    │────→│                      │     │  GGUF Files │
│  (Tauri)     │     │  llama-server :8080  │←────│  on disk    │
│              │     │  --parallel 3        │     └─────────────┘
└──────────────┘     │  --ctx-size 16384    │
                     │  --slots-endpoint    │
┌──────────────┐     │                      │
│  API Server  │────→│  Slot 0: App chat    │
│  (:9001)     │     │  Slot 1: API/Telegram│
└──────────────┘     │  Slot 2: Background  │
                     └──────────────────────┘
┌──────────────┐
│  Zeroclaw    │────→  API Server (:9001)  ────→  Slot 1
└──────────────┘

┌──────────────────────┐
│  llama-server :8081  │  (Embeddings, optional)
│  nomic-embed-text    │
│  --embedding         │
│  --parallel 4        │
└──────────────────────┘
```

| Dimension | Assessment |
|-----------|-----------|
| Operational simplicity | Good — 1 main process + 1 optional embedding process |
| Performance | **Best** — shared model, parallel slots, slot priority possible |
| Isolation | Good — slot-level isolation prevents starvation |
| Memory pressure | **Near-optimal** — single model copy + small embedding model |
| Concurrency | **Best** — `--parallel 3` handles app + Telegram + background |
| Fault containment | Acceptable — main process failure affects both, but restart is fast (<5s) |
| Maintenance burden | Moderate — two processes, but embedding server is fire-and-forget |
| Observability | Good — `/slots` endpoint shows per-slot state |
| Deployment | Moderate — two binaries, health checks for each |
| Scalability | Good — increase `--parallel` count as needed |

**Why 3 slots:**
- **Slot 0:** Interactive app chat (highest priority, lowest latency requirement)
- **Slot 1:** API server / Telegram (moderate priority, can tolerate 5–15s additional wait)
- **Slot 2:** Background agents, digest generation (lowest priority, fully deferrable)

**Why separate embedding server:**
- nomic-embed-text is a different architecture (BERT-style) and doesn't share weights with qwen3:4b
- Embedding requests are bursty (document ingest) and shouldn't block chat
- Embedding model is tiny (~270 MB) — negligible memory impact
- Can be omitted initially and embeddings routed through the main server if it supports `/v1/embeddings`

---

## 5. Zeroclaw / Telegram Decision Analysis

### 5.1 Usage Pattern Comparison

| Dimension | Main App | Zeroclaw/Telegram |
|-----------|----------|-------------------|
| Interaction frequency | Bursts (active use) | Sporadic (throughout day) |
| Latency expectation | < 10s TTF (user staring at screen) | < 30s acceptable (async messaging) |
| Context window needs | Up to 16384 tokens (doc analysis) | Typically 2000–4000 tokens |
| Prompt templates | Complex (CRUD tools, RAG, language rules) | Simpler (notebook assistant) |
| Tool calling | Text action blocks | Text action blocks (via API server) |
| Concurrency with app | Likely simultaneous | Often when user is away from app |
| Model requirements | qwen3:4b (foreground), qwen3-vl (vision) | qwen3:4b (via API server), qwen3-vl (photo analysis) |

### 5.2 Can One Workload Degrade the Other?

**Current state (serial queue):** Yes. A long notebook analysis (180s) blocks all Telegram responses. A burst of Telegram messages queues behind each other.

**With llama.cpp parallel slots:** Mostly no. Two slots can run concurrently — one handles app chat while the other handles Telegram. CPU contention exists (both share cores), but llama.cpp's batch scheduler handles this efficiently. A 3rd slot for background work ensures background agents never block either interactive path.

**Risk:** A 16384-token notebook analysis on Slot 0 will consume significant CPU, slowing Slot 1's generation. This is acceptable because notebook analysis is already expected to be slow (180s TTF floor).

### 5.3 Do They Need Different Models?

**No.** Both use `qwen3:4b` for text reasoning. Both use `qwen3-vl:4b` for vision. Loading a second copy of the same model would double memory for zero capability gain.

### 5.4 Do They Need Different Prompt Templates?

**Yes, but this is already handled.** The API server (`api_server.rs`) already differentiates:
- `/v1/chat/completions` → AOG prompt (for Zeroclaw)
- `/v1/notebook/chat/completions` → Notebook prompt (for Telegram bot)

This routing layer sits above the model-serving layer and is backend-agnostic.

### 5.5 Recommendation

**Same model, same service, slot-level isolation** (Option 1 with refinement).

- Zeroclaw → API Server (:9001) → llama-server slot 1
- Main App → Tauri IPC → llama-server slot 0
- Background → llama-server slot 2

The API server (:9001) remains the entry point for Zeroclaw and Telegram. It currently serializes via `OLLAMA_SEMAPHORE`; post-migration it will simply make HTTP requests to llama-server, which handles concurrency natively via slots.

The `OLLAMA_SEMAPHORE` can be **removed** — llama.cpp's slot scheduling replaces it.

The frontend `RequestQueue` remains useful for UI-level request ordering (preventing out-of-order user messages) but no longer needs to serialize for model-level concurrency.

---

## 6. Migration Impact Analysis

### 6.1 API Integration Layer

| Component | Change Type | Detail |
|-----------|------------|--------|
| `ollama_client.rs` | **Replace** | New `llama_client.rs` targeting `localhost:8080/v1/*` |
| `commands.rs:ai_stream_chat` | **Major refactor** | Switch from NDJSON to SSE parsing |
| `commands.rs:call_ollama_chat_blocking` | **Major refactor** | Switch to OpenAI-compatible `/v1/chat/completions` |
| `commands.rs:ollama_health_check` | **Rewrite** | Use `/health` and `/slots` endpoints |
| `commands.rs:ai_ollama_request` | **Rewrite** | Generic request proxy for new backend |
| `commands.rs:embeddings` | **Update** | Use `/v1/embeddings` endpoint |
| `api_server.rs` | **Moderate** | Replace internal Ollama calls with llama.cpp calls |
| `telegram_bot.rs` | **Targeted** | Photo note vision path (direct Ollama call) |
| `ingest_worker.rs` | **Targeted** | Vision + embedding calls |

### 6.2 Prompt Formatting

**Mechanical change:** None needed for prompt content. llama.cpp applies chat templates via `--chat-template` or auto-detects from GGUF metadata. The ChatML format (`<|im_start|>`, `<|im_end|>`) used by qwen3 is supported natively.

**Think suppression:** Remove `think: false` from request body (Ollama-specific). Keep `/no_think` in prompt (model-level, backend-agnostic). Verify qwen3's chat template in llama.cpp respects the thinking suppression.

### 6.3 Streaming Behavior

**Current (Ollama NDJSON):**
```
{"message":{"content":"Hello"},"done":false}\n
{"message":{"content":" world"},"done":false}\n
{"message":{"content":""},"done":true,"total_duration":123}\n
```

**Target (llama.cpp SSE / OpenAI-compatible):**
```
data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n
data: {"choices":[{"delta":{"content":" world"}}]}\n\n
data: [DONE]\n\n
```

**Impact:** The Rust streaming parser in `ai_stream_chat` must change from line-by-line NDJSON parsing to SSE event parsing. The token extraction path changes from `parsed.message.content` to `parsed.choices[0].delta.content`. The `done` detection changes from `parsed.done == true` to `data: [DONE]`.

The TypeScript side (`ollamaService.ts` browser-dev path) also has NDJSON parsing that must change. However, since production always uses Tauri IPC, the TypeScript change is lower priority.

### 6.4 Timeout Handling

**No architectural change needed.** The timeout tiers (300s pre-first-token, 30s post-first-token) are implemented in Rust and are backend-agnostic. They measure elapsed time waiting for HTTP response bytes, which works identically with SSE.

### 6.5 Model Selection Logic

**Simplified.** Currently, model selection involves:
- `constants.rs:DEFAULT_FOREGROUND_MODEL` → Ollama tag name
- `keep_alive` per model → controls loading/unloading
- `RequestQueue` manages model switching

Post-migration:
- Model is loaded at `llama-server` start via `--model path/to/gguf`
- No runtime model switching (model is fixed for server lifetime)
- No `keep_alive` needed — model is always loaded
- `RequestQueue` model-switching logic becomes dead code

**Vision model:** Must be served by a separate `llama-server` instance (different architecture, different weights). Or Ollama can be retained solely for vision (hybrid approach during transition).

### 6.6 Session and Context Handling

**No change.** Context is managed by the frontend (`agentController.ts`), which builds the message array and passes it per-request. llama.cpp's stateless `/v1/chat/completions` endpoint accepts the same message array format. The fixed `num_ctx: 16384` maps to `--ctx-size 16384` at server start.

### 6.7 Notebook Workflow Orchestration

**No change.** The notebook pipeline (document loading → context building → prompt assembly → streaming → result extraction) is agnostic to the model backend. The `hasInlineDocContext` truncation bypass, per-doc char budgets, and result panel extraction all operate on the frontend above the transport layer.

### 6.8 Document Chunking / Retrieval / Prompt Assembly

**No change.** RAG, digest, and chunking logic is entirely in TypeScript/Rust application code. The only backend touchpoint is the embedding call, which changes endpoint but not semantics.

### 6.9 Tests

**Moderate impact.** The test suite (`npm test -- --pool=vmThreads`, 63+ tests) likely mocks Ollama responses. Mocks must be updated to return OpenAI-compatible response format. The `scripts/benchmark-models.ts` must be extended for llama.cpp endpoints.

### 6.10 Where Mechanical vs. Architectural

| Area | Type |
|------|------|
| HTTP endpoint URLs | Mechanical |
| Request body format | Mechanical |
| Response parsing (NDJSON → SSE) | Mechanical |
| Health check endpoints | Mechanical |
| Embedding endpoint | Mechanical |
| `keep_alive` removal | Mechanical |
| `think: false` removal | Mechanical |
| Model process management (start/stop/health) | **Architectural** |
| Vision model serving strategy | **Architectural** |
| Concurrency model (queue → slots) | **Architectural** |
| Model file management (no Ollama tags) | **Architectural** |
| Deployment & auto-start | **Architectural** |

---

## 7. Risks, Failure Modes, and Mitigations

### Risk Register

#### R1: Windows llama-server Stability
- **Cause:** llama.cpp's Windows CPU builds are less tested than Linux/macOS
- **Impact:** Crashes or hangs during inference → app appears dead
- **Detection:** Health check returns 5xx or times out; `/slots` shows stuck slot
- **Mitigation:** Use official release binaries (not self-built). Pin to known-good version. Implement watchdog with auto-restart. Keep Ollama as fallback for first 2 weeks.
- **Rollback:** Revert to Ollama by changing endpoint URL in config

#### R2: Think-Block Regression
- **Cause:** llama.cpp doesn't have `think: false` request field; chat template may not suppress thinking
- **Impact:** qwen3 generates minutes of hidden `<think>` tokens, TTF becomes 5+ minutes
- **Detection:** TTF > 60s for simple chat. Token stream starts with `<think>` tag.
- **Mitigation:** Verify at Phase 1 that `/no_think` in prompt + correct chat template suppresses thinking. Test with `--override-kv` if needed. The Rust-side think-block filter (already implemented) serves as safety net.
- **Rollback:** Add `<|im_start|>system\n/no_think<|im_end|>` as forced BOS in server config

#### R3: Vision Model Incompatibility
- **Cause:** qwen3-vl:4b may not have a compatible clip projector file for llama.cpp
- **Impact:** Photo analysis, photo notes, and image ingest all break
- **Detection:** Vision requests return errors or garbage
- **Mitigation:** Keep Ollama running solely for vision during Phase 3. Migrate vision to llama.cpp only after confirming mmproj compatibility. Alternatively, use cloud vision fallback (already implemented via OpenRouter).
- **Rollback:** Route vision calls to Ollama (already available as fallback)

#### R4: Embedding Model Serving
- **Cause:** nomic-embed-text may need a separate server process; can't coexist with chat model
- **Impact:** Document ingest and RAG break
- **Detection:** Embedding requests fail or return wrong dimensionality
- **Mitigation:** Plan for a separate lightweight llama-server instance for embeddings. Or keep Ollama for embeddings only (tiny memory footprint for 137M model).
- **Rollback:** Route embeddings to Ollama

#### R5: Memory Exhaustion Under Concurrent Load
- **Cause:** `--parallel 3` allocates 3 KV caches × 16384 tokens × model dimension
- **Impact:** System runs out of RAM, starts swapping, everything becomes unusable
- **Detection:** RSS > 28 GB; Windows starts swapping; inference tok/s drops below 5
- **Mitigation:** Start with `--parallel 2`, measure memory. Use `--cache-type-k q8_0` and `--cache-type-v q4_0` to reduce KV cache memory by 50–75%. Reduce to `--parallel 1` as escape hatch.
- **Rollback:** Drop to `--parallel 1` (serialize like current Ollama behavior)

#### R6: Telegram Traffic Starving App Chat
- **Cause:** Burst of Telegram messages fills all slots, app chat queued behind them
- **Impact:** User's interactive chat hangs while Telegram backlog clears
- **Detection:** App chat TTF spikes correlated with Telegram activity
- **Mitigation:** llama.cpp doesn't have slot priority natively. Implement application-level priority: API server delays Telegram slot acquisition when app slot is active. Or use `--parallel 3` with app getting dedicated slot.
- **Rollback:** Frontend `RequestQueue` already handles this; worst case, revert to serial queue

#### R7: GGUF File Management
- **Cause:** Without Ollama's model registry, GGUF files must be tracked manually
- **Impact:** Wrong model loaded after update; disk space bloat from old versions
- **Detection:** Model metadata mismatch; unexpected behavior
- **Mitigation:** Store GGUF files in a known directory (`%LOCALAPPDATA%/GunnarsNotebook/models/`). Version-track in app config. Add model hash verification at startup.
- **Rollback:** Ollama can still serve the same GGUF files via `ollama create`

#### R8: Prompt Format Regression
- **Cause:** llama.cpp auto-detects chat template from GGUF; may differ from Ollama's template
- **Impact:** Model produces wrong format, tool calls fail, action blocks not generated
- **Detection:** Action block parse rate drops; model outputs garbled role tags
- **Mitigation:** Explicitly set `--chat-template chatml` for qwen3 models. Verify template output matches Ollama's. Test all ROUTE_REGISTRY tools.
- **Rollback:** Use `--chat-template-file` with exact template from Ollama

#### R9: Rollout Failure
- **Cause:** Unexpected interaction between new backend and production workload
- **Impact:** App unusable for user
- **Detection:** Any of the above failures in production
- **Mitigation:** Phase 4 deploys with Ollama still installed. Config flag switches between backends. One-line rollback.
- **Rollback:** Change config flag, restart app

---

## 8. Implementation Plan

### Phase 0: Discovery (1–2 days)

**Goals:** Confirm feasibility, resolve open questions, prepare benchmark infrastructure.

**Tasks:**

- [ ] **P0.1:** Locate Ollama's GGUF files on disk. Run `ollama show qwen3:4b-instruct-2507-q4_K_M --modelfile` to get the blob path. Verify the GGUF file can be used directly with llama.cpp.
- [ ] **P0.2:** Download or build `llama-server` for Windows x64 (AVX2). Verify it starts and loads the qwen3:4b GGUF file.
- [ ] **P0.3:** Verify `llama-server` correctly applies ChatML template for qwen3. Send a test request via curl and inspect the output format.
- [ ] **P0.4:** Test think suppression: send a request with `/no_think` in the system prompt. Verify no `<think>` blocks appear.
- [ ] **P0.5:** Check qwen3-vl multimodal support in llama.cpp. Search for mmproj files. If unavailable, document the gap.
- [ ] **P0.6:** Check nomic-embed-text GGUF availability and llama-server `--embedding` mode.
- [ ] **P0.7:** Measure baseline memory: Ollama idle (model loaded) vs llama-server idle (same model).
- [ ] **P0.8:** Inventory all GGUF model files needed: qwen3:4b, qwen3-vl:4b, nomic-embed-text, LightOnOCR-2:1b.
- [ ] **P0.9:** Set up a `models/` directory structure for GGUF file management.

**Deliverables:**
- Confirmed: llama-server runs on this machine with qwen3:4b GGUF
- Confirmed: ChatML template works correctly
- Confirmed or documented: vision model compatibility status
- Confirmed or documented: embedding model compatibility status
- Memory comparison data point (Ollama vs llama-server, idle)

**Exit Criteria:** llama-server starts, loads qwen3:4b, and responds correctly to a ChatML-formatted request. All open questions Q1–Q5 answered.

---

### Phase 1: Prototype (2–3 days)

**Goals:** Connect a minimal adapter to llama-server. Validate core inference paths work.

**Tasks:**

- [ ] **P1.1:** Create `llama_client.rs` — minimal Rust HTTP client for llama-server's OpenAI-compatible API. Implement:
  - `chat_completion(messages, model, stream, options)` → non-streaming
  - `chat_completion_stream(messages, model, options)` → SSE streaming
  - `embeddings(input, model)` → embedding vector
  - `health()` → server status
  - `slots()` → slot status
- [ ] **P1.2:** Create `llama_server_manager.rs` — process lifecycle management:
  - Start llama-server as child process with correct args
  - Health-check polling until ready
  - Graceful shutdown
  - Auto-restart on crash (watchdog)
- [ ] **P1.3:** Wire `llama_client.rs` into `commands.rs:ai_stream_chat` behind a feature flag:
  - Add `--backend=ollama|llamacpp` config
  - If `llamacpp`, use new SSE streaming parser
  - If `ollama`, use existing NDJSON parser (unchanged)
- [ ] **P1.4:** Wire `llama_client.rs` into `commands.rs:call_ollama_chat_blocking` behind same flag.
- [ ] **P1.5:** Test interactive chat end-to-end: app → Tauri IPC → llama_client → llama-server → back.
- [ ] **P1.6:** Test streaming: verify tokens flow correctly through the new SSE parser.
- [ ] **P1.7:** Test tool calling: verify action blocks are generated and parsed correctly.
- [ ] **P1.8:** Test think-block filtering: verify the Rust-side filter still works with SSE tokens.

**Deliverables:**
- `llama_client.rs` with core API surface
- `llama_server_manager.rs` with process management
- Feature-flagged backend selection in `commands.rs`
- Working interactive chat via llama.cpp (streaming + non-streaming)

**Decision Gate:** Can the app complete a basic chat interaction through llama.cpp with no regressions in output quality or format?

**Exit Criteria:** 10 consecutive interactive chat requests succeed with correct tool-call parsing and no think-block leakage.

---

### Phase 2: Benchmark and Compare (2–3 days)

**Goals:** Quantitative comparison of Ollama vs llama.cpp on all defined workloads.

**Tasks:**

- [ ] **P2.1:** Extend `scripts/benchmark-models.ts` to support llama.cpp endpoint alongside Ollama.
- [ ] **P2.2:** Run Workload 1–7 (Section 3.2) against both backends. Record all metrics.
- [ ] **P2.3:** Test `--parallel 2` and `--parallel 3` configurations. Measure memory and concurrent latency.
- [ ] **P2.4:** Test KV cache quantization (`--cache-type-k q8_0 --cache-type-v q4_0`). Measure memory savings and quality impact.
- [ ] **P2.5:** Test notebook document analysis workflow end-to-end (2-PDF comparison). Measure TTF and total time.
- [ ] **P2.6:** Test Telegram message flow through API server → llama-server. Measure end-to-end latency.
- [ ] **P2.7:** Stress test: 20 requests in rapid succession. Measure queue behavior, error rate, memory peak.
- [ ] **P2.8:** Document all results in a comparison report.

**Deliverables:**
- Benchmark comparison report with all metrics from Section 3.4
- Go/No-Go recommendation based on success criteria

**Decision Gate:** Do benchmark results meet the "Go" thresholds in Section 3.4?

**Exit Criteria:** All workloads benchmarked. Report reviewed. Decision made: proceed, adjust, or abort.

---

### Phase 3: Integration Design (3–5 days)

**Goals:** Build the abstraction layer. Remove direct Ollama coupling. Design model routing.

**Tasks:**

- [ ] **P3.1:** Define `InferenceBackend` trait in Rust:
  ```rust
  trait InferenceBackend {
      async fn chat(&self, req: ChatRequest) -> Result<ChatResponse>;
      async fn chat_stream(&self, req: ChatRequest) -> Result<impl Stream<Item=Token>>;
      async fn embed(&self, texts: Vec<String>) -> Result<Vec<Vec<f32>>>;
      async fn health(&self) -> Result<HealthStatus>;
  }
  ```
- [ ] **P3.2:** Implement `OllamaBackend` (wrapping existing code) and `LlamaCppBackend` (wrapping `llama_client.rs`).
- [ ] **P3.3:** Create `BackendRouter` that selects backend based on config and routes requests.
- [ ] **P3.4:** Refactor `commands.rs` to use `BackendRouter` instead of direct Ollama calls.
- [ ] **P3.5:** Refactor `api_server.rs` to use `BackendRouter`. Remove `OLLAMA_SEMAPHORE` (llama.cpp handles concurrency).
- [ ] **P3.6:** Refactor `telegram_bot.rs` photo-note path to use `BackendRouter` instead of direct Ollama call.
- [ ] **P3.7:** Refactor `ingest_worker.rs` vision + embedding calls to use `BackendRouter`.
- [ ] **P3.8:** Update `ollamaService.ts` health check to support both backends.
- [ ] **P3.9:** Update `Settings.tsx` model listing to support both backends.
- [ ] **P3.10:** Decide vision model strategy:
  - If llama.cpp supports qwen3-vl: serve from second llama-server instance
  - If not: keep Ollama for vision only, or use cloud vision exclusively
- [ ] **P3.11:** Decide embedding strategy:
  - Separate llama-server for nomic-embed-text, or
  - Keep Ollama for embeddings only, or
  - Use main llama-server with `--embedding` if model supports it

**Deliverables:**
- `InferenceBackend` trait and two implementations
- `BackendRouter` with config-based selection
- All 6 Rust files refactored to use `BackendRouter`
- Frontend health check works with both backends
- Vision and embedding strategy decided and documented

**Decision Gate:** Can the app run entirely on llama.cpp backend with no Ollama dependency (except possibly vision/embeddings)?

**Exit Criteria:** All tests pass with backend=llamacpp. API server, Telegram bot, and frontend all functional.

---

### Phase 4: Full Migration (3–5 days)

**Goals:** Replace Ollama as the default backend. Integrate all subsystems.

**Tasks:**

- [ ] **P4.1:** Set `backend=llamacpp` as default in config. Keep Ollama available as fallback.
- [ ] **P4.2:** Implement `llama_server_manager.rs` auto-start:
  - Start llama-server when Tauri app launches
  - Monitor health, auto-restart on failure
  - Graceful shutdown when app closes
- [ ] **P4.3:** Implement model file management:
  - GGUF file discovery in `%LOCALAPPDATA%/GunnarsNotebook/models/`
  - Fallback: check Ollama's blob directory for existing GGUF files
  - Model hash verification at startup
- [ ] **P4.4:** Update Zeroclaw integration:
  - API server (:9001) now routes to llama.cpp internally
  - Zeroclaw config unchanged (still points at localhost:9001)
  - Verify AOG and Notebook endpoints work
- [ ] **P4.5:** Implement vision serving:
  - Per Phase 3 decision: second llama-server, Ollama fallback, or cloud-only
  - Wire into telegram_bot photo analysis and ingest_worker
- [ ] **P4.6:** Implement embedding serving:
  - Per Phase 3 decision: separate server or Ollama retained
  - Wire into ingest_worker and frontend RAG
- [ ] **P4.7:** Update deployment scripts:
  - llama-server binary bundled or downloaded on first run
  - GGUF files managed (download from HuggingFace or copy from Ollama)
- [ ] **P4.8:** Update health check UI in Settings:
  - Show llama-server status instead of Ollama status
  - Show slot utilization
  - Show loaded model and memory usage
- [ ] **P4.9:** Update `constants.rs`:
  - Model path (GGUF file) instead of Ollama tag name
  - Server port configuration
- [ ] **P4.10:** Remove dead code:
  - `keep_alive` parameters (no longer needed)
  - `think: false` request body injection (keep `/no_think` prompt injection)
  - Model switching logic in `RequestQueue` (model is fixed at server start)
  - `/api/tags` and `/api/ps` polling

**Deliverables:**
- llama.cpp is the default backend
- All features work: chat, notebook, Telegram, vision, embeddings, background agents
- Model file management implemented
- Health check UI updated
- Dead Ollama-specific code removed

**Exit Criteria:** User can run `npm run dev:tauri` and interact with the app entirely through llama.cpp. Zeroclaw/Telegram also functional.

---

### Phase 5: Validation (2–3 days)

**Goals:** Comprehensive testing before declaring migration complete.

**Tasks:**

- [ ] **P5.1:** Run full test suite: `npm test -- --pool=vmThreads`. All tests must pass.
- [ ] **P5.2:** Run TypeScript check: `npx tsc --noEmit --pretty`. Zero errors.
- [ ] **P5.3:** Run Rust check: `cargo check` with MinGW64 PATH. Zero errors.
- [ ] **P5.4:** Manual regression test matrix (see Section 10).
- [ ] **P5.5:** Run benchmark suite (Workloads 1–7) against production llama.cpp config. Compare with Phase 2 baseline.
- [ ] **P5.6:** Stress test: 50 requests over 10 minutes, mixed chat + Telegram + background.
- [ ] **P5.7:** Memory soak test: run app for 4 hours with periodic use. Monitor RSS trend.
- [ ] **P5.8:** Rollback rehearsal: switch config back to `backend=ollama`, verify app works.
- [ ] **P5.9:** Cold-start test: kill all processes, launch app, verify model loads and first request succeeds.
- [ ] **P5.10:** Zeroclaw test: send 10 text messages and 3 photos through Telegram. Verify all responses correct.

**Deliverables:**
- Test results documented
- Performance comparison (before/after)
- Rollback verified
- Sign-off on migration

**Exit Criteria:** All tests pass. No performance regressions beyond thresholds. Rollback works. User approves.

---

### Phase 6: Rollout and Cleanup (1–2 days)

**Goals:** Finalize migration. Remove Ollama dependency if possible.

**Tasks:**

- [ ] **P6.1:** Build production binary: `npm run build:tauri` with llama.cpp as default.
- [ ] **P6.2:** Verify production build launches correctly with llama-server.
- [ ] **P6.3:** Document the new architecture in `MODELS_README.md` and `CLAUDE.md`.
- [ ] **P6.4:** Update `CLAUDE.md` model architecture section.
- [ ] **P6.5:** Decide: keep Ollama installed as fallback, or uninstall.
  - If vision/embeddings still need Ollama: keep, but document.
  - If fully migrated: can uninstall, but recommend keeping for 30 days.
- [ ] **P6.6:** Monitor for 1 week post-rollout:
  - TTF trends (adaptive EMA should recalibrate)
  - Memory usage patterns
  - Error rates
  - Zeroclaw response times
- [ ] **P6.7:** Remove feature flag and Ollama backend code after 30-day stability period.

**Deliverables:**
- Production build with llama.cpp
- Updated documentation
- Monitoring plan active
- Timeline for Ollama code removal

**Exit Criteria:** Production build stable for 7 days. No user-reported issues. Monitoring shows expected behavior.

---

## 9. Technical Design Recommendations

### 9.1 Server Mode and Process Model

**Recommendation:** Use `llama-server` (the built-in HTTP server in llama.cpp) in OpenAI-compatible mode.

```bash
llama-server \
  --model "C:/Users/goe/.ollama/models/blobs/<qwen3-4b-hash>" \
  --ctx-size 16384 \
  --parallel 3 \
  --host 127.0.0.1 \
  --port 8080 \
  --chat-template chatml \
  --threads 8 \
  --batch-size 512 \
  --ubatch-size 256 \
  --cache-type-k q8_0 \
  --cache-type-v q4_0 \
  --flash-attn \
  --cont-batching \
  --slots-endpoint \
  --metrics \
  --log-disable
```

### 9.2 Threading Strategy

- `--threads 8`: Use physical core count (not hyperthreads). On typical 8-core laptop, this is optimal for CPU inference.
- `--threads-batch 8`: Same for batch processing (prefill).
- Leave 2–4 logical cores for the Tauri app, API server, and OS.
- Tune based on Phase 2 benchmarks.

### 9.3 Batch/Concurrency Strategy

- `--parallel 3`: Three concurrent slots (app, API/Telegram, background).
- `--cont-batching`: Enable continuous batching — allows one slot to generate while another prefills.
- `--batch-size 512`: Prefill batch size. Higher = faster prefill, more memory. 512 is a good CPU default.
- `--ubatch-size 256`: Micro-batch size for generation. Lower than batch-size for better interleaving.

### 9.4 Context Window Configuration

- `--ctx-size 16384`: Matches current Ollama config. Fixed per server lifetime.
- Each slot gets its own KV cache (16384 tokens × model dimension × 2 (K+V)).
- With `--parallel 3`: total KV memory = 3 × per-slot KV.
- **KV cache quantization** (`--cache-type-k q8_0 --cache-type-v q4_0`): Reduces per-slot KV memory by ~60%. Minimal quality impact for qwen3:4b.

### 9.5 Memory Budget

```
Model weights (qwen3:4b Q4_K_M):     ~2.5 GB
KV cache (3 slots × 16K × Q8/Q4):    ~1.5 GB (with quantization)
llama-server process overhead:         ~100 MB
Embedding server (nomic-embed-text):   ~300 MB
Tauri app + API server:                ~500 MB
OS + other processes:                  ~2 GB
───────────────────────────────────────
Total:                                 ~7 GB
Available headroom:                    ~25 GB
Vision model (when loaded):            +2.5 GB temporarily
```

Compare Ollama:
```
Ollama Go runtime:                     ~300 MB
Model weights:                         ~2.5 GB
KV cache (1 slot, no quantization):    ~2 GB
Ollama model management:               ~100 MB
───────────────────────────────────────
Total:                                 ~5 GB (but only 1 concurrent slot)
```

llama.cpp uses ~2 GB more for 3 slots but supports 3× concurrency. The memory trade is strongly favorable.

### 9.6 Quantization Strategy

- **Chat model:** Keep `Q4_K_M` (current quantization). Best quality/size ratio for 4B params on CPU.
- **KV cache:** Use `Q8_0` for keys, `Q4_0` for values. Keys need higher precision for attention; values can be more aggressively quantized.
- **Embedding model:** `F16` or `Q8_0` — embedding models are small enough that quantization savings are negligible.
- **Vision model:** Same quantization as downloaded (likely Q4_K_M). No change needed.

### 9.7 Model File Management

```
%LOCALAPPDATA%/GunnarsNotebook/models/
├── qwen3-4b-instruct-q4km.gguf          # Main chat model
├── qwen3-vl-4b-instruct-q4km.gguf       # Vision model (if supported)
├── qwen3-vl-4b-mmproj.gguf              # Vision projector (if available)
├── nomic-embed-text-v1.5.gguf           # Embedding model
└── manifest.json                         # Version tracking, hashes
```

**manifest.json:**
```json
{
  "models": {
    "chat": {
      "file": "qwen3-4b-instruct-q4km.gguf",
      "sha256": "abc123...",
      "source": "ollama-blob-copy",
      "added": "2026-04-10"
    }
  }
}
```

### 9.8 Adapter/Interface Design

The `InferenceBackend` trait (Section 8, Phase 3) is the key abstraction:

```rust
pub struct ChatRequest {
    pub messages: Vec<ChatMessage>,
    pub max_tokens: Option<u32>,
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub top_k: Option<u32>,
    pub stop: Option<Vec<String>>,
    pub stream: bool,
}

pub struct ChatMessage {
    pub role: String,       // "system", "user", "assistant"
    pub content: String,
    pub images: Option<Vec<String>>,  // base64 for vision
}

pub struct ChatResponse {
    pub content: String,
    pub tool_calls: Option<Vec<ToolCall>>,
    pub usage: Option<Usage>,
    pub finish_reason: String,
}
```

This abstraction makes the app backend-agnostic. New backends (vLLM, TGI, etc.) can be added as trait implementations without touching application logic.

### 9.9 Error Handling

- **Connection refused:** llama-server not running → auto-start via manager → retry after 5s
- **Slot busy:** All parallel slots occupied → queue in Rust (replaces `RequestQueue` logic) → timeout after 60s
- **Out of memory:** llama-server crashes → watchdog restarts → reduce `--parallel` count if repeated
- **Malformed response:** Parse error → return error to user → log for debugging
- **Model load failure:** GGUF file missing/corrupt → check manifest → attempt Ollama blob fallback → error to user

### 9.10 Health Checks

```rust
// Primary: /health endpoint
GET http://127.0.0.1:8080/health
// Returns: {"status": "ok"} or {"status": "loading model"} or {"status": "error"}

// Detailed: /slots endpoint
GET http://127.0.0.1:8080/slots
// Returns: [{"id":0,"state":"idle","n_ctx":16384}, {"id":1,"state":"processing",...}]

// Metrics: /metrics endpoint (Prometheus format)
GET http://127.0.0.1:8080/metrics
// Returns: llama_requests_total, llama_tokens_generated, etc.
```

### 9.11 Classification: Required Now vs. Later

**Required Now (Phase 1–4):**
- llama-server process management (start, stop, health, restart)
- SSE streaming parser in Rust
- OpenAI-compatible request/response translation
- Feature flag for backend selection
- Embedding endpoint integration
- Model file management (basic: copy from Ollama blobs)

**Recommended Soon After Migration:**
- KV cache quantization tuning
- Slot priority (app > Telegram > background)
- `/metrics` integration with observability
- Model download from HuggingFace (instead of Ollama blob copy)
- Vision model serving via llama.cpp (if supported)

**Optional Future Improvements:**
- Grammar-constrained decoding for structured outputs
- Speculative decoding (draft model acceleration)
- LoRA adapter hot-loading
- Multi-model serving from single process
- CUDA/ROCm GPU acceleration (if hardware changes)

---

## 10. Testing Strategy

### 10.1 Unit Tests

| Test | What It Validates |
|------|-------------------|
| `llama_client.rs` request builder | Correct OpenAI-compatible request format |
| `llama_client.rs` SSE parser | Token extraction from SSE stream |
| `llama_client.rs` error handling | Graceful handling of 4xx, 5xx, timeouts |
| `BackendRouter` selection | Correct backend chosen from config |
| `llama_server_manager.rs` lifecycle | Start, health-check, restart, shutdown |
| Think-block filter with SSE tokens | `<think>` blocks stripped from SSE stream |

### 10.2 Integration Tests

| Test | What It Validates |
|------|-------------------|
| Chat end-to-end | User message → llama-server → streamed response |
| Tool call end-to-end | Prompt → action block generated → parsed → executed |
| API server → llama.cpp | `/v1/chat/completions` → llama-server → response |
| Telegram → API server → llama.cpp | Text message → notebook endpoint → response |
| Embedding pipeline | Text → `/v1/embeddings` → vector returned |
| Health check cycle | App startup → health poll → ready signal |

### 10.3 Regression Tests

| Test | Risk It Guards Against |
|------|----------------------|
| All 63 existing TypeScript tests | General regressions |
| `cargo test` | Rust compilation and logic |
| Action block parsing (50+ tools) | Tool call format compatibility |
| Think-block suppression | Thinking token leakage |
| Cloud fallback | TTF exceeded → cloud redirect still works |
| Notebook 2-PDF analysis | Long-context document analysis |
| Digest generation | Background agent + streaming |

### 10.4 Test Matrix

| Dimension | Values |
|-----------|--------|
| Backend | Ollama, llama.cpp |
| Model | qwen3:4b (Q4_K_M) |
| Context | Short (2K), Medium (8K), Long (16K) |
| Concurrency | Single, 2 parallel, 3 parallel |
| Workload | Chat, Notebook, Telegram, Embedding, Vision |
| KV cache | FP16, Q8_0/Q4_0 |

### 10.5 Manual Scenario Tests

- [ ] Open app → send "hello" → get response (basic chat)
- [ ] Create task via chat → task appears in task list
- [ ] Open notebook → select 2 docs → ask comparison question → result panel shows analysis
- [ ] Send text message via Telegram → get response with CRUD action
- [ ] Send photo via Telegram with "analyze this" → tasks/events created
- [ ] Send photo via Telegram with "note this" → note created with image
- [ ] Upload PDF → wait for ingest → search via RAG → relevant results
- [ ] Switch to cloud mode → verify cloud fallback works
- [ ] Kill llama-server → verify health check detects failure → auto-restart
- [ ] Send 5 rapid messages → verify queue handles them in order

---

## 11. Observability and Operations Plan

### 11.1 Metrics to Collect

| Metric | Source | Purpose |
|--------|--------|---------|
| Inference latency (TTF) | Rust timer | Performance tracking |
| Tokens/second | llama-server `/metrics` | Throughput monitoring |
| Queue depth | Application-level counter | Backpressure detection |
| Memory RSS | OS / `Get-Process` | Memory leak detection |
| CPU utilization | OS | Saturation monitoring |
| Request count (by type) | Application counter | Workload split visibility |
| Error count (by type) | Application counter | Reliability tracking |
| Slot utilization | `/slots` endpoint | Concurrency monitoring |
| Timeout count | Rust timer | Latency regression |
| Model load time | llama-server startup | Cold-start tracking |

### 11.2 Alert Conditions

| Condition | Threshold | Action |
|-----------|-----------|--------|
| TTF > 60s (chat) | 3 consecutive | Check CPU, check parallel count |
| RSS > 28 GB | Sustained 5 min | Reduce parallel count, check for leaks |
| Slot stuck (processing > 300s) | 1 occurrence | Log, consider killing request |
| Health check fails | 3 consecutive | Auto-restart llama-server |
| Error rate > 5% | Per 100 requests | Investigate logs |
| Zero requests in 30 min (business hours) | 1 occurrence | Check if server died silently |

### 11.3 Logs That Matter

- **llama-server stdout:** Prefill speed, generation speed, memory allocation, errors
- **Rust app log:** Request timing, backend selection, error details
- **`useLogStore` (frontend):** TTF measurements, cloud fallback triggers, user-visible errors
- **API server log:** Telegram request timing, CRUD action results
- **llama-server `/metrics`:** Prometheus-format counters for automated monitoring

### 11.4 Operator Response Guide

| Signal | Likely Cause | Response |
|--------|-------------|----------|
| High TTF, low CPU | Model not loaded | Check llama-server health; restart if needed |
| High TTF, high CPU | Context too large or many parallel requests | Reduce `--parallel` or context size |
| OOM / crash | Too many parallel slots | Reduce `--parallel`, enable KV quantization |
| Garbled output | Wrong chat template | Verify `--chat-template chatml`; check GGUF metadata |
| No think suppression | Template override needed | Add `/no_think` to default system prompt; check model version |
| Telegram unresponsive, app fine | API server → llama-server path broken | Check API server logs; verify port routing |

---

## 12. Decision Log and Open Questions

### 12.1 Recommended Architecture Decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | Use llama-server (not library integration) | HTTP API is simpler, more maintainable, allows process isolation |
| D2 | Single llama-server with `--parallel 3` | Best memory efficiency; slot isolation sufficient |
| D3 | Separate embedding server (if needed) | Different model architecture; shouldn't block chat |
| D4 | Retain API server (:9001) as Zeroclaw entry point | Zero change needed for Zeroclaw config |
| D5 | Feature flag for backend selection | Enables gradual rollout and instant rollback |
| D6 | `InferenceBackend` trait abstraction | Future-proofs against backend changes |
| D7 | Keep `/no_think` prompt injection | Backend-agnostic; works with any server |
| D8 | Remove `think: false` from request body | Ollama-specific; not supported by llama.cpp |
| D9 | Use `--chat-template chatml` explicitly | Don't rely on auto-detection; qwen3 uses ChatML |
| D10 | Use `--cache-type-k q8_0 --cache-type-v q4_0` | Reduces KV memory by ~60% with minimal quality impact |

### 12.2 Assumptions

| # | Assumption | Verification |
|---|-----------|-------------|
| A1 | llama-server Windows AVX2 builds are stable | Phase 0 testing |
| A2 | qwen3:4b GGUF from Ollama is directly usable | Phase 0 testing |
| A3 | ChatML template works out of the box | Phase 0 testing |
| A4 | `/no_think` suppresses thinking without `think: false` | Phase 0 testing |
| A5 | 3 parallel slots fit in 32 GB with KV quantization | Phase 2 measurement |
| A6 | SSE streaming latency is ≤ NDJSON streaming latency | Phase 2 measurement |
| A7 | The user is willing to manage GGUF files (or accept automated management) | Confirm with user |
| A8 | Ollama can be retained temporarily for vision/embeddings | Phase 0 scope |

### 12.3 Open Questions Requiring Confirmation

| # | Question | Required By | How to Resolve |
|---|----------|------------|----------------|
| Q1 | Does llama-server on Windows (AVX2, no CUDA) run stably? | Phase 0 | Download release binary, test |
| Q2 | Does llama.cpp support qwen3-vl multimodal (mmproj file available)? | Phase 3 | Check HuggingFace, llama.cpp docs |
| Q3 | Can nomic-embed-text run in llama-server `--embedding` mode? | Phase 3 | Test with GGUF file |
| Q4 | Where are Ollama's GGUF blobs on this machine? | Phase 0 | `ollama show --modelfile` |
| Q5 | Does the MSYS2 MinGW64 toolchain compile llama.cpp correctly? | Phase 0 (only if self-building) | Attempt build |
| Q6 | Is the user comfortable with 3 parallel slots (vs 1 serial)? | Phase 2 | Review memory benchmark data |
| Q7 | Should Ollama be fully removed, or kept as permanent fallback? | Phase 6 | User decision after stability period |
| Q8 | Does the `--flash-attn` flag work on CPU (or is it GPU-only)? | Phase 0 | Test; remove if CPU-only |

### 12.4 Immediate Next Actions

1. **Download llama-server release binary for Windows** — verify it runs and loads qwen3:4b GGUF
2. **Locate Ollama GGUF blobs** — run `ollama show qwen3:4b-instruct-2507-q4_K_M --modelfile` to find the file
3. **Test think suppression** — send `/no_think` prompt without `think: false` body field
4. **Measure baseline memory** — record Ollama idle RSS for comparison
5. **Create `models/` directory** — establish GGUF file management structure
6. **Decision needed from user:** Confirm this plan's scope and priorities before Phase 0 begins

---

*End of migration plan. Ready for Phase 0 execution upon approval.*
