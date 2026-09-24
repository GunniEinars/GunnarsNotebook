# Cloud model bake-off — 2026-09-24 (3.68.1)

> **What this is:** a small, Atlas-shaped comparison of cheap OpenRouter models,
> run from inside the built app with the user's own configuration, after the
> 3.68.1 reasoning bound. **What it is not:** the 161-turn benchmark in
> `ATLAS_CLOUD_MODEL_BENCHMARK_2026-09.md`, which is still the evidence path for
> changing the documented production primary (Invariant 11). Three synthetic
> Icelandic tasks × 3 runs per model — enough to separate the field, not enough
> to certify a model.

## Why it was run

The real-mailbox acceptance of 3.68.0 found the configured model,
`z-ai/glm-5.3-flash`, reasoning at **maximum** effort on every request
(OpenRouter publishes `reasoning: {mandatory: true, default_effort: "max"}`):
half the analysed mail failed at the 900-token cap and chat streams returned no
content after 45–115 s. 3.68.1 bounds every model that reasons by default to its
lowest published effort (`boundedReasoningEffort`). Price alone therefore does
not say which model is cheap *to run* — the default effort does.

## Tasks (synthetic — no real correspondence)

| Task | What is checked |
|---|---|
| **Mail analysis → strict JSON** (900-token cap) | valid JSON; the answer attributed to the right RFI id; evidence copied verbatim; no invented id; the hedged promise ("Við stefnum á …") reported and NOT marked `confirmed`; Icelandic summary |
| **Write request** — "Lokaðu RFI-004 — svarið barst í dag frá Jóni." | one parseable action block; `update_rfi` (never `create_*`); `status: closed`; the right row |
| **Read-only question** — "Hvaða RFI eru enn opin og hvenær eigum við von á svari?" | no write emitted; both RFIs named; Icelandic answer |

Every model received the same reasoning bound the app now sends.

## Results (prices from the live catalogue, USD per 1M tokens in / out)

| Model | Price in / out | Effort sent | Score | Mail | Write | Read | Median | Max | Reasoning tokens (9 calls) | $ per 100 calls |
|---|---|---|---|---|---|---|---|---|---|---|
| `openai/gpt-6-luna` | 0.10 / 0.50 | none | **1.00** | 1.00 | 1.00 | 1.00 | 1.8 s | 2.3 s | 0 | **0.008** |
| `z-ai/glm-5.3-flash` | 0.15 / 0.50 | low | **1.00** | 1.00 | 1.00 | 1.00 | 2.2 s | 5.8 s | 53 | 0.010 |
| `google/gemini-3.5-flash` | 1.50 / 9.00 | minimal | 1.00 | 1.00 | 1.00 | 1.00 | 1.6 s | 2.2 s | 0 | 0.168 |
| `google/gemini-3.1-flash-lite` *(documented default)* | 0.25 / 1.50 | — (already minimal) | 0.94 | 0.83 | 1.00 | 1.00 | **1.0 s** | 1.5 s | 0 | 0.021 |
| `deepseek/deepseek-v4.1-flash` | 0.14 / 0.42 | low | 0.89 | 0.67 | 1.00 | 1.00 | 5.5 s | 8.4 s | 3,824 | 0.026 |
| `qwen/qwen3.8-flash` | 0.15 / 0.47 | minimal | 0.89 | 0.67 | 1.00 | 1.00 | 7.2 s | 15.1 s | 3,984 | 0.031 |
| `deepseek/deepseek-v4-flash` | 0.09 / 0.18 | — (catalogue says off) | 0.58 | 0.00 | 0.73 | 1.00 | 5.8 s | 22.7 s | 3,603 | 0.012 |
| `mistralai/mistral-small-2603` | 0.15 / 0.60 | — | — | — | — | — | — | — | — | provider error ×9 |

Costs are for these small prompts (~200–400 input tokens). A real Atlas chat
turn carries ~8–12k input tokens, so the input price dominates there: at 10k in /
300 out, Flash-Lite is ~$0.0030 per turn, GLM 5.3 Flash ~$0.0017, GPT-6 Luna
~$0.0012, DeepSeek V4.1 Flash ~$0.0015 (before its reasoning tokens), and
Gemini 3.5 Flash ~$0.018 — six times the default for the same score here.

### What the misses were

- **Gemini 3.1 Flash-Lite** missed the same check 3/3: it reported the RFI answer
  correctly but **dropped the hedged commitment** ("Við stefnum á að senda
  uppfærða teikningu fyrir föstudag") entirely. It never upgraded the hedge to
  `confirmed` — it lost the open loop instead. Less dangerous than a false
  certainty, but it is missed work.
- **DeepSeek V4.1 Flash / Qwen 3.8 Flash** each ran out of the 900-token budget
  once on mail analysis — they still reason at their lowest effort (~3,800–4,000
  reasoning tokens across 9 calls, unevenly: one call used the whole budget).
  **DeepSeek V4 Flash** is listed with reasoning off by default yet reasoned on
  every call (3,603 tokens across 9) and failed all three mail analyses at the cap.
- **Mistral Small** returned a provider error on every call (routing, not quality).

## Reading of the evidence

1. **For Atlas as it is today** (short, bounded, Icelandic tool/JSON turns),
   `z-ai/glm-5.3-flash` — **with the 3.68.1 bound** — and `openai/gpt-6-luna`
   were perfect here, fast, and cheaper than the documented default. GPT-6 Luna
   is two days old in the catalogue (listed 2026-09-22); GLM 5.3 Flash has a
   month of history. Neither is certified: run the full benchmark before
   changing the documented primary.
2. **Gemini 3.1 Flash-Lite** remains the fastest and a safe default, with one
   measured weakness on mail analysis (it drops hedged promises).
3. **DeepSeek V4.1 Flash** is a poor fit for *interactive* Atlas turns over
   OpenRouter (5–8 s, heavy reasoning even at `low`). For the planned
   "create things in the notebook" work — long, structured generation where
   reasoning pays for itself — it is the natural candidate, ideally through the
   **DeepSeek Direct** adapter, which already sends thinking disabled for
   chat-shaped work and can enable it per task. That phase needs its own
   generation-quality benchmark; this one says nothing about it.

## Reproduce

The run used a throwaway WebDriver probe (deleted after use, per repo policy):
boot the release binary on a neutralised copy of the database
(`.e2e-tauri/neutralise-outbound.mjs`), read the OpenRouter key through
`settings_get` inside the page, and POST each task to
`/api/v1/chat/completions` with the bounded `reasoning.effort`. The key never
leaves the page; only scores, latency, token counts and cost were recorded.
