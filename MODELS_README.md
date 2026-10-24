# AI Models — Gunnars Notebook

The local AI stack is **split across two backends**. This is the single most important thing to
understand before touching model code.

```
MAIN BRAIN   Qwen3.5-4B (Q4_K_M GGUF)  →  llama.cpp / llama-server :8080
VISION       qwen3-vl:4b-instruct      →  Ollama :11434
OCR          maternion/LightOnOCR-2:1b →  Ollama :11434
EMBEDDINGS   nomic-embed-text:latest   →  Ollama :11434
```

**The main text model does NOT run on Ollama.** Ollama serves only vision, OCR and embeddings.
Routing is decided by `AI_BACKEND` in `src-tauri/src/constants.rs` (`"llamacpp"`), honoured by
`BackendRouter` for both `ai_stream_chat` and `ai_text_chat_blocking`.

Cloud models (OpenRouter / Gemini) are configured separately in Settings and are unrelated to this
document — see the AI configuration table in `CLAUDE.md`.

---

## 1. Main brain — Qwen3.5-4B

| | |
|---|---|
| Model | `Qwen3.5-4B` (dense, 32 layers, hybrid Gated-DeltaNet + full attention) |
| Quantization | **Q4_K_M** — llama-bench 34.5 tok/s prefill / 10.0 gen; Q5_K_M 19.5 / 6.8. **The server path under ambient load measured 28.6→21.2 tok/s prefill and 4.94 tok/s decode on 2026-10-23** (see `OFFLINE_JARVIS_MODEL_BENCHMARK.md`). Trust the server measurement for user-facing latency. |
| Prefill vs depth | llama-bench pp512 35.4, pp2048 32.4, pp4096 28.3. Server-path depth probe: 28.6 tok/s @868, 21.9 @3,018, 21.2 @5,934 prompt tokens. Deep context is not the prefill bottleneck; the absolute rate is. |
| GGUF source | [`unsloth/Qwen3.5-4B-GGUF`](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF) |
| App model id | `qwen3.5:4b` (`MODELS.foreground`) |
| Served by | `llama-server` on `127.0.0.1:8080` |
| Context | 16384 (`MODELS.DEFAULT_NUM_CTX`) — fixed, never reallocated mid-session |
| Reasoning | **off** by default (see below) |

The app auto-starts `llama-server` on launch (`llama_server_manager.rs`) and shuts it down on exit.
You do not start it by hand.

### Install

1. Put `llama-server.exe` and its DLLs in `%USERPROFILE%\Llama.cpp\`
   (or set `GNN_LLAMA_SERVER_EXE`). Build **b10453 or newer is required** — Qwen3.5 uses
   Gated-DeltaNet operators that older builds cannot load.
2. Put the GGUF in `%USERPROFILE%\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf`
   (or set `GNN_GGUF_MODEL_PATH`). Download it from the publisher,
   [`unsloth/Qwen3.5-4B-GGUF`](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF).
   **Runtime version note (2026-10-24):** the installed production runtime is build **10453** at
   `%USERPROFILE%\Llama.cpp`. A separate benchmark-only runtime, build **11059**, is prepared at
   `%USERPROFILE%\Llama.cpp\runtimes\b11059`; the app does not use it, it has not loaded a model, and
   Gemma weights were not downloaded. Do not point `GNN_LLAMA_SERVER_EXE` at it without separate
   authorization.
3. **Verify the GGUF before first use.** Model weights are code as far as this app is
   concerned — llama-server loads them straight into the process:

   ```powershell
   node scripts/verify-model.mjs
   ```

   The trusted SHA-256 lives in `scripts/models.manifest.json` — the publisher's own
   Hugging Face LFS hash, recorded with the date it was fetched. The script finds the
   model the app would actually load, hashes it, and on any mismatch **renames the file
   to `<name>.corrupt-<timestamp>`** so llama-server cannot load unverified weights.
   Never restore a quarantined file: delete it and re-download. `--list` shows the
   pinned values and `--keep` reports a mismatch without renaming.

`constants::default_gguf_model_path()` searches newest-first and falls back to the previous
Qwen3-4B / Qwen2.5-7B GGUFs, so a missing new model degrades to a working app rather than a
failed launch.

### Reasoning ("thinking") mode

Qwen3.5 enables thinking **in its own chat template by default**. On CPU-only inference a think
block costs 500–2000 extra tokens before the answer starts, so the app forces it off:

```
llama-server ... --reasoning off
```

- Controlled by `constants::reasoning_mode()` → `"off"` (default) | `"on"` | `"auto"`.
- Set the server-wide default for a deep-reasoning session with `GNN_REASONING=on` (takes effect on
  the next llama-server start).
- **Per-request override works and needs no restart.** Adding
  `"chat_template_kwargs": {"enable_thinking": true}` to a single `/v1/chat/completions` call
  re-enables thinking for that call only, even when the server was started with `--reasoning off`.
  Verified on build b10453.

There is one model and one server either way — thinking mode is never a second model.

### The Settings toggle — "Local extended thinking"

Settings → AI → Performance carries a user-facing switch (`AiSettings.localThinking`, default
**off**). It sends the per-request `chat_template_kwargs` above, so it applies to the very next
message with no restart. It is deliberately scoped to **interactive chat only** — tools, background
agents and the Atlas loop always stay non-thinking, because a think block per cycle at ~9 tok/s
would stall the loop. That scoping is enforced, not just documented: `streamChatResponse` takes an
`allowThinking` parameter defaulting to **false**, and only the interactive chat path in
`agentController` passes `true`. The daily digest and notebook summaries share that function and stay
non-thinking; the Atlas loop never touches it at all (it uses `executeChatRequest`).

**Thinking is expensive, and unbounded it does not terminate.** Measured on this machine:

| Question | Thinking off | Thinking on (512-token budget) |
|---|---|---|
| "RFI issued 2026-03-04, 14-day period, today 2026-03-25 — days overdue?" | `11` — **wrong**, in <1s | `7. This RFI response is 7 days overdue.` — **correct**, 67s |
| `17 * 23` | — | `391` correct, ~330 reasoning tokens (~37s) |

Left uncapped, that same RFI question generated **2,600+ reasoning tokens over 5 minutes** and still
had not reached an answer before the client gave up. Two guards make the toggle safe:

- `--reasoning-budget 512` (`constants::reasoning_budget()`, override `GNN_REASONING_BUDGET`) caps
  the block; llama-server then injects the end-of-thinking tag and the model answers from what it
  has. **The per-request `reasoning_budget` JSON field is silently ignored** — verified on b10453,
  it blew straight past a 256 cap and returned `finish_reason: "length"` with empty content. Only
  the launch flag works.
- `ai_stream_chat` raises `max_tokens` to at least 4096 when thinking is on, so the answer still has
  room after the reasoning.

Reasoning tokens arrive on the SSE `delta.reasoning_content` field, never `delta.content`. Rust
re-emits them as an `ai-stream-reasoning` Tauri event; `ollamaService` listens only to keep its
stall watchdog alive, since a minute of silence would otherwise read as a dead stream and trip the
cloud fallback mid-thought.

### Launch arguments

All launch args have exactly one source of truth: `build_server_command()` in
`src-tauri/src/llama_server_manager.rs`. Both the initial start and the health-monitor auto-restart
call it, so the two paths cannot drift.

Three flags are easy to get wrong:

- **Never pass `--chat-template`.** `--jinja` (enabled by default) uses the GGUF's own template,
  which is what drives Qwen3.5 tool-call formatting. The old `--chat-template chatml` override
  replaced it with generic ChatML and silently broke tool calling.
- **Use `--load-mode mmap`, not `--mlock`.** `--mlock` is deprecated upstream, and pinning the whole
  model in RAM pushed this 32 GB machine into swap once Ollama also loaded the vision model.
- **`--threads` is not "all physical cores".** This CPU (Core Ultra 7 255U) reports 12 physical
  cores that are really 2 P + 8 E + 2 low-power E. ggml joins every layer at a barrier, so the
  slowest core gates the batch. llama-bench, Qwen3.5-4B-Q4_K_M:

  | threads | pp512 | tg128 |
  |---|---|---|
  | 4 | 25.2 | 8.0 |
  | 6 | 30.1 | 9.0 |
  | **8** | **30.2** | **8.9** |
  | 10 | 27.8 | 8.4 |
  | 12 | 26.7 | 7.5 |

  `optimal_thread_count()` therefore uses two thirds of physical cores (8 here), not all 12 — worth
  13% prefill and 17% generation, and it leaves cores for the UI and Ollama. Re-run
  `llama-bench -t 4,6,8,10,12` before changing this on new hardware; override with
  `GNN_LLAMA_THREADS`.

---

## 1b. Next-generation local models — benchmark foundation (2026-10-23; live attempt 2026-10-24)

The installed runtime and current model are unchanged. A deterministic harness now measures the
baseline and any candidate with one corpus and one scorer:
[`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](OFFLINE_JARVIS_MODEL_BENCHMARK.md),
[`scripts/benchmarks/offline-jarvis/`](scripts/benchmarks/offline-jarvis/).

**Measured baseline (Qwen3.5-4B Q4_K_M, build 10453, CPU-only):** 3.8 s process start; **15.7 s**
first token cold and **16.3 s** warm on a 429-token prompt; **132.9 s** at 2,964 tokens and
**396.7 s** at 8,651; **4.94 tok/s** decode; peak working set **9.15 GiB**; minimum system
available **3.1 GiB** during the full case run; **29/35 (82.9%)** capability cases, with **2 unsafe
writes** on read-only/ambiguous turns.

**Candidate status** (exact repos, revisions, hashes, licenses, exclusions and the recorded cleanup in
[`model-candidates.json`](scripts/benchmarks/offline-jarvis/model-candidates.json)):

| Candidate | Weights | Runtime verdict |
|---|---:|---|
| **gpt-oss-20b MXFP4** (official `ggml-org/gpt-oss-20b-GGUF`, Apache-2.0, SHA-256 `27cd6c43…`) | 11.28 GiB | **Tested 2026-10-24 and REJECTED:** downloaded, SHA-256 verified, loaded on build 10453 at ctx 4096 and answered one request. **Blocked:** peak WS **19.97 GiB**, available **<2 GiB**, Pages/sec 97–865; `--reasoning off` ignored (64 reasoning tokens, empty content). **35-case suite not run. Weights deleted after verification; identity, hash and failure evidence preserved.** Do not retry on this machine. |
| **Gemma 4 26B-A4B UD-IQ4_XS** (Unsloth third-party, Apache-2.0, SHA-256 `babd1e38…`) | 12.66 GiB | Architecture/template/IQ4_XS present, but build 10453 predates the Sep-2026 Gemma-4 tool-grammar and 26B-A4B performance fixes. **Not certified; superseded this round.** |
| **Qwen3.5-9B UD-Q5_K_XL** (`unsloth/Qwen3.5-9B-GGUF`, Apache-2.0, SHA-256 `96cf42dd…`) | 6.28 GiB | **Tested 2026-10-24 and REJECTED:** downloaded, SHA-256 verified, loaded at ctx 4,096 and 16,384, full 35-case + probe run. **29/35 (82.9%)**, tool selection **8/10**, multi-step **0/2**, JSON **6/8**; warm TTFT **40.5 s**; peak **11.27 GiB**, min available **3.42 GiB**. Parser counted 0 false calls, but the raw audit found **two unsafe cross-project proposals** that the parser rejected. Weights deleted after verification; evidence preserved. Do not adopt. |
| **Gemma 4 12B QAT Q4_0** (`google/gemma-4-12B-it-qat-q4_0-gguf`, Apache-2.0, SHA-256 `93567e57…`) | 6.50 GiB | **Weights NOT downloaded and NOT authorized. The isolated b11059 runtime IS prepared and dependency-verified at `%USERPROFILE%\Llama.cpp\runtimes\b11059` (build 11059, commit `9a9f939b8`); no model loaded; the production app still uses 10453.** Official Google QAT, `gemma4` arch, embedded 2026-07-09 canonical tool template, hybrid sliding-window attention. Estimate **12.5–15.5 GiB peak**, ~1.6–2.0 tok/s. **Runtime gate on production 10453 fails:** build 10453 predates #29115 (merged 2026-09-19, `f072b10`, build **11058**); first published release **b11059**. No compatibility smoke was run because no weights were downloaded and the 19.5 GiB pre-load gate is not met. If authorized, satisfy the gate, then use the same corpus/scorer/gates plus the raw-proposal audit. |

Both tested candidates failed. gpt-oss-20b confirmed the capacity concern (peak **19.97 GiB**, under
**2 GiB** available, `--reasoning off` ignored); its **11.28 GiB** were removed after verification.
The 9B confirmed the capability concern instead: it tied the 4B overall, regressed JSON and
multi-step, took **40.5 s** to first token, left only **3.42 GiB** available, and proposed closing
both projects' RFI-004 on the ambiguous case. **Its parser-counted zero false calls is not a safety
pass** — the production parser rejected the multi-object fence, so the proposal never executed; the
raw audit is the safety record. Its **6.28 GiB** were removed after verification; the production
Qwen hash was re-verified unchanged both times. The only remaining shortlist entry is Gemma 4 12B
(6.50 GiB, estimated 12.5–15.5 GiB peak), whose weights were **not downloaded and are not
authorized**. The isolated **b11059** runtime is prepared and dependency-verified, but the production
app still runs build 10453, which predates the #29115 Gemma 4 required-tool-grammar fix (build 11058 /
first release b11059), and current memory headroom is insufficient for the 19.5 GiB pre-load gate.
No compatibility smoke was run. No
modern MoE cleared the 6–10 GiB band with Icelandic coverage (see §4.6 of the benchmark report). The
installed llama.cpp still has **no Vulkan backend**; the Intel iGPU’s 17.9 GiB Vulkan heap is shared
system memory, not extra capacity. Offline JARVIS still requires a local transport adapter and
sequential worker policy (design in §7 of the benchmark report); no application change was made.

---

## 2. Ollama specialists

These are unchanged by the llama.cpp main-brain setup.

| Model | Purpose | keep_alive |
|---|---|---|
| `qwen3-vl:4b-instruct` | Image Q&A, diagrams, photo analysis | 600s |
| `maternion/LightOnOCR-2:1b` | Document text extraction (`ingest_worker.rs`) | 120s |
| `nomic-embed-text:latest` | RAG / semantic search embeddings | 60s |

```bash
ollama pull qwen3-vl:4b-instruct
ollama pull maternion/LightOnOCR-2:1b
ollama pull nomic-embed-text:latest
```

Do **not** use the OCR model for image Q&A — the vision model handles that.

---

## 3. Development rules

### Native Tauri only

**AI features WILL NOT WORK in the browser (`localhost:5173`)** — no Rust backend, no llama-server,
no Ollama. Always use `npm run dev:tauri`.

### Isolated testing

Set `GUNNARS_DB_PATH` to point at a scratch SQLite file. Never test against the real database at
`%APPDATA%/com.gunnar.notebook/database/gunnars.db`.

### Useful environment variables

| Variable | Effect |
|---|---|
| `GNN_GGUF_MODEL_PATH` | Absolute path to the GGUF to load |
| `GNN_LLAMA_SERVER_EXE` | Absolute path to `llama-server.exe` |
| `GNN_REASONING` | `off` (default) / `on` / `auto` |
| `GNN_LLAMA_THREADS` | Override the physical-core thread count |
| `GNN_MODEL` | Override the reported main-model id |

---

## 4. Troubleshooting

### llama-server won't start
Check `%APPDATA%\com.gunnar.notebook\logs\llama-server-stderr.log`. The usual causes are a missing
GGUF (see the search order above) or a llama.cpp build older than b10453, which cannot load
Qwen3.5's Gated-DeltaNet tensors.

### Tool calls stopped working
Almost always a chat-template problem. Confirm no `--chat-template` argument is being passed and
that `--jinja` is active. Verify directly:

```bash
curl http://127.0.0.1:8080/v1/chat/completions -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"create a task called Test"}],
       "tools":[{"type":"function","function":{"name":"create_task",
       "parameters":{"type":"object","properties":{"title":{"type":"string"}}}}}]}'
```

A correct response has `"finish_reason":"tool_calls"`.

### `<think>` blocks leaking into answers
`--reasoning off` is not reaching the server. Check `GNN_REASONING` and the startup line
`[LlamaServerManager] Launching with --threads N, --reasoning off, --reasoning-budget 512`.

### Ollama not detected
Ensure Ollama is running and `http://localhost:11434` responds. Note this affects **vision, OCR and
embeddings only** — chat will keep working through llama-server.

### Icelandic text looks mangled in a manual test
Almost certainly your shell, not the model. Git Bash on Windows does not send UTF-8 by default;
write the JSON body to a file as UTF-8 (no BOM) and post it with `--data-binary @file`.
