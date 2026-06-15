# Local Mode Operating Guide — Gunnars Notebook

> How to work effectively when the AI provider is set to **Local — Private (llama.cpp + Ollama)**
> instead of a cloud model. Verified against the codebase (v3.9.8).

---

## TL;DR

You don't change **what** you do — you change **the pace and batching**. Cloud = "ask for
everything, in parallel, instantly." Local = "ask for one focused thing at a time, and give it
a moment." Every feature works locally; depth, exhaustiveness, and throughput degrade gracefully.

---

## What runs where in Local mode

| Workload | Backend | Port |
|----------|---------|------|
| Text: chat, tools, Atlas, synthesis, catch-up | **llama.cpp / llama-server** (qwen3:4b) | 8080 |
| Vision (image Q&A, image pre-pass) | Ollama (qwen3-vl:4b) | 11434 |
| OCR (document ingest) | Ollama (LightOnOCR) | 11434 |
| Embeddings (RAG / semantic search) | Ollama (nomic-embed-text) | 11434 |

`AI_BACKEND="llamacpp"` (constants.rs). Both streaming and non-streaming text route through the
same `BackendRouter` to llama-server. Ollama serves only vision, OCR, and embeddings.

---

## Does Local handle all the same routes? — Yes

Every route functions locally. Nothing is cloud-only:

| Route | Local? | Notes |
|-------|--------|-------|
| Assistant chat (streaming) | ✅ | |
| Atlas autonomous loop | ✅ | Plans locally; cloud Atlas also auto-falls-back to local on failure |
| Tool / register actions (RFI, risk, CO, submittal…) | ✅ | Text **action blocks** (see "Tool dispatch" below) |
| CatchUp daily brief | ✅ (capped) | Up to **10 prioritized items** (tasks + events + notes); 8K-char input cap; vision pre-pass for images |
| Scaffold / multi-doc synthesis | ✅ | Map-reduce on CPU — staged and slower |
| Document Q&A / RAG | ✅ (reduced) | ~1–2 chunks, smaller RAG budget — the 4B can't hold large RAG context |
| Meeting minutes, Tilkynning, Email extraction | ✅ | Smaller context windows |
| Vision / OCR / Embeddings | ✅ | Identical to cloud mode — always Ollama (see note on cloud vision below) |

---

## The hard limits (from `models.ts` ModePolicy)

| | Local (qwen3-4B / CPU) | Cloud (Gemini) |
|---|---|---|
| Max context | ~10,000 chars | 50,000 chars |
| Max response | 1,500 tokens | 4,096 tokens |
| Conversation history kept | 6 turns | 10 turns |
| Prefill speed | ~80 tok/s warm (CPU) | near-instant |
| Time-to-first-token floor | 90 s | 10 s |
| **Concurrency** | **one request at a time** | many in parallel |

---

## The single biggest behavioral difference: serialization

On CPU, **all AI text + vision work funnels through one queue** (`RequestQueue` in
`ollamaService.ts`). Two heavy models computing on the same CPU at once would thrash it, so the
app deliberately serializes. Practical consequences:

- If Atlas is mid-cycle, your chat message **waits behind it**, and vice versa.
- A large document analysis **blocks** everything else until it finishes.
- Only the tiny/fast `nomic` embeddings bypass the queue (brief bursts, negligible).

In cloud mode none of this matters — the cloud handles parallel requests. In local mode it's
effectively single-lane for AI work.

---

## Tool dispatch: action blocks, both modes

Both cloud and local dispatch tool calls via **text "action blocks"** (not native
function-calling). Native function-calling is deliberately **disabled** even on cloud because
injecting 50+ tool schemas triggers `finish_reason=error` on Gemini/Flash-Lite and is unreliable
on OpenRouter. So the mechanism is the same in both modes — the difference is **reliability**:
Gemini emits well-formed action blocks far more consistently than a 4B. That's why, locally, you
should keep tool requests **simple and one-at-a-time**.

---

## How to work differently in Local mode

1. **Do one AI thing at a time.** Don't start a document synthesis while expecting a snappy chat
   reply — they queue.

2. **Pause Atlas (or widen its interval) during heavy interactive local work.** Background cycles
   compete for the same single CPU lane. Toggle Atlas off on the dashboard while you do focused work.

3. **One register action per message.** Don't ask for "create 5 RFIs, 3 risks, and a CO" in a
   single local turn — the 4B's action-block output gets fragile. Split into focused requests.

4. **Paste less, ask narrower.** Local context tops out around 8–10K chars. For document Q&A, ask
   specific questions ("foundation depth at grid C-4?") rather than "summarize everything" — the
   app uses keyword-windowing to pull only relevant paragraphs, which is faster and more accurate
   on a 4B.

5. **Heavy multi-doc scaffolding: do it on cloud, then switch to local.** Map-reduce synthesis of
   many PDFs on CPU is slow. The created data lives in SQLite — it's there regardless of which mode
   created it.

6. **Stay in Supervised trust level.** The 4B mis-routes more than Gemini; Supervised lets you
   catch a wrong tool call before it writes. (Sandbox / Supervised / Autonomous all work identically
   in local — gating is mode-independent.)

7. **Expect the first reply after idle to take a few seconds.** `keep_alive=∞` + `--mlock` keep the
   model resident (no disk reload), but CPU prefill still means seconds, not the instant feel of cloud.

8. **CatchUp gives you up to 10 items locally — that's intentional.** If you need an exhaustive
   sweep of a long document, run CatchUp on cloud.

---

## CPU tuning already applied (v3.9.8)

- `--threads` = **physical core count** (auto-detected; override with `GNN_LLAMA_THREADS`). llama.cpp
  is fastest at physical cores — hyperthreads reduce throughput.
- `--mlock` pins the always-resident model in RAM so the OS can't page it to disk under memory
  pressure (e.g., when Ollama loads the vision model).
- `num_ctx=16384`, `keep_alive=-1` — appropriate for the local-fallback role on 32 GB.

---

## Model choice (CPU-only, 32 GB)

`qwen3:4b-instruct-2507-q4_K_M` remains the best-matched daily driver. As of this writing no newer
local model (incl. Gemma 4 E4B, ~4.5B effective) is a clear upgrade for this app's text/tool
workload, and the whole local stack is tuned for Qwen's ChatML format, `/no_think`, and tool
reliability. The only genuinely interesting future option is a small MoE (e.g. Qwen3-30B-A3B /
Gemma 4 26B-A4B, ~3–4B active) — more "brains" at similar CPU cost — but ~15–18 GB of weights is
tight on 32 GB alongside Ollama. Test RAM headroom before committing.

---

## Note: Vision/OCR/Embeddings and cloud mode

- **Embeddings stay local always — and must.** The vector store is built on `nomic`'s 768-dim
  embeddings. Switching to a cloud embedding provider would change vector dimensions and **corrupt
  all existing RAG / semantic search**. This is correct and non-negotiable.
- **Vision is already partly cloud-aware:** CatchUp (the main image-ingestion flow) routes images
  to the cloud model in cloud mode (`CloudCatchUpHandler` passes `images` to Gemini), and to Ollama
  qwen3-vl in local mode. The chat-tier vision/OCR path still uses Ollama in both modes — a minor
  inconsistency, not a correctness issue.
