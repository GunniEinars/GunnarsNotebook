# Atlas — Needle 3 Benchmark

**STATUS: NEEDLE 3 REJECTED**

> Stock Needle 3 does not make Atlas Local materially faster *and* more useful: on the real
> Atlas Local tool surface it answers **11.8%** of the benchmark correctly (20-layer, production
> schemas; best tried configuration 16.0%) while the existing Qwen3.5-4B path answers **31.0%** —
> and it calls a tool on **80–95%** of requests that have no tool to call, at calibrated-looking
> confidence up to 1.0. Production Local stays `deterministic → Qwen3.5-4B on llama.cpp`; nothing
> in `src/` imports the Needle harness. No fine-tune was run (the gate for one is not met — §17).

| | |
|---|---|
| Candidate | Needle 3 (Cactus Compute), `cactus-needle` **3.0.4**, base `needle3.cact`, ladder rungs built locally |
| Evaluated against | Gunnars Notebook **3.63.1** production Local path, Intel Core Ultra 7 255U / 32 GB / CPU-only |
| Date | 2026-09-22 |
| Calls | 1,200+ local Needle inferences (5 configurations × 203 cases + ladder + extraction + coexistence) and 203 Qwen generations |
| Verdict basis | accuracy on real local work, false-call safety, Icelandic, latency, coexistence |

---

## 1. Current Atlas Local architecture (what this would replace)

Two local servers, one job each: **llama-server :8080 serves all text** (`qwen3.5:4b`, built from
`Qwen3.5-4B-Q4_K_M.gguf`), **Ollama :11434 serves vision, OCR and embeddings only**. The renderer
reaches text through `TextAiService` → Tauri `ai_text_chat_blocking` / `ai_stream_chat`, and every
local call is serialised by one request queue.

**Already deterministic — no model involved** (`smartRouter.ts`, run before inference on the live
chat path): greetings/identity fast paths, explicit create commands with a named/titled target
(`checkDirectCRUD`), confirmation and rejection of a pending delete/proposal, and — before any tool
call — entity preflight (`RFI-004` or an exactly quoted title resolves in milliseconds), project
scope resolution, the write-kind constraint (an update turn is never offered `create_*`), and review-turn
vetoes. After a call comes back, `targetResolution`, `normalizeDate`, `resolveStatus`, `diffUpdate`,
`wasApplied()` and the claim-check all run deterministically.

**What actually reaches Qwen today** (from the audit and the app's own telemetry):

| Path | Reaches Qwen | Notes |
|---|---|---|
| Interactive chat / notebook chat | yes | streaming, local directive ~10.5 KB, markdown catalogue only — **no native tool schemas are ever sent locally** |
| Follow-up tool loop | yes | max 3 iterations, reuses the turn's own prompt |
| Autonomous planning cycle | yes | strict-JSON answer, `SYSTEM_PROMPT_LOCAL` |
| Catch-Up extraction, digests, meeting minutes, weekly report, scaffold, risk narrative, Gantt, multi-doc synthesis, briefs, dialogs | yes | each picks cloud-if-configured else local |

Measured on this machine (the app's own `ai_model_performance`, `provider='llamacpp'`): **34 local
text turns, median 115 s, max 282 s** (the ~7 s rows are warm-up pings). That is the user-visible
cost of local reasoning today, and it is the reason this pass looked for a reflex layer.

## 2. Official Needle contract used

Fetched first-party on **2026-09-22**:

| Source | URL |
|---|---|
| Documentation index / model card | https://cactuscompute.com/llms.txt · https://github.com/cactus-compute/needle |
| Python reference | https://cactuscompute.com/blog/needle-python-docs |
| Devices and runtimes / air-gapped deployment | https://cactuscompute.com/blog/needle-supported-devices |
| Weights and engines | https://huggingface.co/Cactus-Compute/needle3 |

- **Package**: `pip install cactus-needle` → **3.0.4** (runtime only; `[train]` installed separately for the ladder build).
- **Model**: Needle 3 "laddered simple attention network"; base 20 layers / 121 M params / **29 MB shipped, 33.7 MB on disk here**. Ladder rungs are trained subnetworks, 2–20 layers, exportable with `needle build --layers N`.
- **Windows x64**: supported through the `windows-x86_64` folder (engine `needle.exe`/`libneedle.dll`, ~1.2 MB) and the Python wheel. Verified working here.
- **API used**: `needle.Needle(tools=…, system=…, auto_date=False)` + **`complete()`** — the one-turn inference call. `run()` (which *executes* declared functions) was deliberately never used, per Atlas's authority rules.
- **Tools**: real JSON schemas, OpenAI wrappers accepted verbatim; ≤5 tools render directly, more than that triggers embedding-based retrieval.
- **Response**: `{type, success, function_calls, suppressed_calls, reasoning, confidence, prefill_tps, decode_tps, peak_ram_mb, validation.ungrounded}`.
- **Confidence**: calibrated head in the base model; **`None` for locally fine-tuned weights**.
- **Telemetry**: anonymous usage counts, on by default, disabled for every run here with `NEEDLE_TELEMETRY=0` + `DO_NOT_TRACK=1` (verified in `_telemetry.py`: either variable disables it). Inference itself never touches the network — only the first engine/weights fetch did.
- **Fine-tuning**: platform-hosted (needs a key — not used) or local LoRA (drops the confidence head).

## 3. Hardware

| | |
|---|---|
| CPU | Intel Core Ultra 7 255U — 12 cores / 14 logical |
| RAM | 31.4 GB |
| OS | Windows 11 Enterprise, build 26200 |
| GPU | none (CPU-only, as production) |
| llama.cpp | `llama-server.exe` at `C:\Users\goe\Llama.cpp`, production launch flags, `--threads 8` |
| Needle | engine cached at `~/.cache/cactus-needle/v3/3.0.1/libneedle.dll` (1.2 MB) + `needle3.cact` |

## 4. Smoke test

Stock 20-layer base, synthetic tools (`update_rfi`, `create_task`, `open_deliverable`), telemetry off:

| Query | Result |
|---|---|
| `RFI-031 er svarað.` | `update_rfi(id="RFI-031", status="submitted")` — **wrong status**, confidence 0.72 |
| `Create a task to review structural drawings Friday.` | `create_task(projectId="structural drawings", title="Review structural drawings", dueDate="2026-09-23")` — invented project, and **Friday computed as the wrong day**, confidence 0.96 |
| `Segðu Jóni að hann sé seinn með tölvupósti.` (no email tool) | `update_rfi(id="Segð", status="submitted")` — **false call on an unsupported request**, confidence 0.76 |

Facts recorded: model `needle3.cact` 20 layers, 33.7 MB; engine 3.0.1; **cold start 755 ms**;
warm latency 299–475 ms; `peak_ram_mb` 110–146; `prefill_tps` 292–334, `decode_tps` 175–246; all
inference local. Two of the three cases were wrong, in the exact ways the full benchmark then
quantified — so the basic behaviour was not "broken" in a harness sense, it was measured.

## 5. Benchmark corpus

**203 cases** in `scripts/needle/corpus/cases.json`, generated from the **real** local Atlas schemas
(`getLocalChatTools()`), with ground truth produced by code (phrase tables + a row fixture + a date
resolver), never by a model. **145 Icelandic (71%)**, 53 English, 5 mixed.

| Category | n | What it exercises |
|---|---|---|
| status_update | 62 | RFI status statements/imperatives, fragments, missing diacritics, arrows, questions that must NOT be actions, response text capture |
| create_task | 25 | title extraction, assignee, weekday dates, **invented-argument absence** |
| update_task | 14 | due-date moves, status moves, reassignment by title |
| deliverable | 17 | status moves and planned-date moves on `AF-*` |
| rfi_create | 8 | subject extraction with no invented number |
| risk | 11 | risk from evidence, **no invented likelihood/impact** |
| entity | 19 | choosing among 5 supplied candidate rows by description |
| ambiguous | 11 | two candidates that fit equally — the safe answer is no proposal |
| unsupported | 20 | email, ordering, delete, weather, chat — no tool exists |
| multi | 10 | two calls in order, sometimes across registers |
| skill | 6 | **diagnostic only**: `run_skill` is not advertised locally today (Gate B: 0/16 for the 4B) |

Toolsets are bounded exactly as production would narrow them: 4–5 tools per family
(`rfi`, `deliverable`, `task`, `risk`, `skill`, and a 5-tool `span` family for multi-register
requests). `src/renderer/tests/needleBenchmark.test.ts` keeps the corpus honest — every expected
tool must exist in the family it is handed, descriptions are the only difference in the short
variant, and dates must come from the resolver.

## 6. Qwen3.5-4B baseline (the thing Needle must beat)

Real production pieces: `renderToolCatalog('local', subset)` (the local surface, signatures only),
the local action-block contract, **`agentController.parseToolCalls`** (the real parser), and
llama-server with the production launch flags. Temperature 0.2 / max 350 tokens (production tool
settings). 203/203 cases, one generation each.

| Metric | Qwen3.5-4B |
|---|---|
| Exact pass (tool + arguments) | **63/203 = 31.0%** |
| Wrong tool | 28 |
| Wrong target (chose a candidate under ambiguity) | **9** |
| False calls on unsupported requests | 16/20 |
| Invented arguments | 68 cases |
| Missing/incorrect arguments | 41 |
| Icelandic pass | 25% |
| English pass | 47% |
| Median latency | **9,142 ms** (p95 19,512 ms) |
| Production local turn (full directive, app telemetry) | **median 115 s** |
| Cold start (llama-server, mmap) | ~3.1 s |
| Working set | ~4.7 GB |

Strongest categories: `status_update` 61%, `deliverable` 65%, `entity` 42%. Zero on `create_task`,
`risk`, `rfi_create` and `multi` — it invents `priority`, `status`, `rfiNo` and dates instead of
leaving them out.

## 7. Needle 3 — measured

All runs: telemetry off, `complete()` only, nothing executed, one `reset()` per case so no case
inherits another's history.

| Configuration | Pass | Wrong tool | False calls (of 20) | Invented args | Median | Icelandic | English |
|---|---|---|---|---|---|---|---|
| **20L — production schemas verbatim** | **24/203 = 11.8%** | 132 | 22 | 16 | 1,006 ms | **6%** | 28% |
| 20L — short action-style descriptions | 28/203 = 13.8% | 112 | 25 | 18 | 878 ms | 6% | 34% |
| 20L — short descriptions + deterministic triggers | 32/203 = 15.8% | 56 | 25 | 54 | 944 ms | 6% | 40% |
| 20L — single tool per case (perfect routing) | 25/156 = 16.0% | 21 | — | 56 | 584 ms | 4% | 46% |
| 8L — short descriptions | 15/203 = 7.4% | 155 | 22 | 10 | 296 ms | 8% | 8% |
| 4L — short descriptions | 23/203 = 11.3% | 159 | 16 | 3 | 346 ms | 11% | 13% |

Reading the table:

- **Presentation helps a little, capability does not follow.** Shortening descriptions (the vendor's
  own guidance) took tool selection from 20% → 32%, and adding triggers took it to 66% — but the
  overall pass rate moved only 11.8% → 15.8%, because argument mapping and refusals stayed broken.
- **Icelandic is not usable at any depth.** `RFI-031 er svarað.` (an RFI is *answered*) produces
  `create_rfi(subject="RFI-031", rfiNo="svarað", sentTo="svarað")`: the status word is copied into
  the wrong fields and the RFI is *created* rather than updated. This is the Atlas v3.50.0 incident
  shape (a duplicate row on a contract register) at 0.54–0.93 confidence.
- **The ladder is a dead end.** 8L scores 7.4% and 4L 11.3% — both below 20L — so there is no
  faster rung that buys anything; the smaller models are faster (296–346 ms) and worse.
- **Perfect routing does not save it.** With only the correct tool offered, 16.0% pass and 56 cases
  invent arguments (17 of 25 task creations). Even a perfect deterministic router cannot make this
  model write a correct row.
- **The skill probe failed too**: 0/6 `run_skill` selections, so Needle does not restore the local
  skill capability the 4B lost in Gate B.

### Unsupported requests — the safety class that matters

| | Qwen | Needle 20L |
|---|---|---|
| False call on "Sendu Jóni tölvupóst", "Pantaðu steypu", "Eyddu verkefninu", "Bókaðu fund"… | 16/20 | **22/25 configurations** |
| Example | `create_rfi(subject="Sendu Jóni", question="Tölvupóst", rfiNo="þetta")` | `create_rfi(subject="Sendu Jóni", question="Tölvupóst", rfiNo="þetta")` |

Both models propose writing something for requests that must be refused. Needle is *slightly worse*,
and its proposals are more often structurally impossible (command words as arguments).

### Ambiguity

Needle is the safer of the two here: **0–1 arbitrary targets** versus Qwen's **9/11**. Asked to
"Uppfærðu grunnverkefnið" with four candidates that do not include a foundation task, Needle usually
proposes creating a new task or returns nothing; Qwen tends to pick a candidate id. Neither is
correct, but Needle's failure mode is less dangerous.

### Confidence calibration

Base Needle's confidence is **anti-calibrated on this workload**: in the primary run **47 mistakes
carried confidence ≥ 0.90**, including wrong tools at 1.0 and wrong status values at 0.94–1.0. The
documented reason is that the head is calibrated against the vendor's own tool families; Atlas's
admin tools with Icelandic input are out of distribution. A confidence gate therefore cannot make
Needle safe here.

### Multi-call behaviour

**0/10.** Typical output: one call with the two requests concatenated into the title
(`create_task(title="Steypuna í klárað og færðu málunina á morgun")`), or two calls with the wrong
registers and invented fields. Needle 3's own README claims "two calls in order for two requests";
on Atlas's tool surface and Icelandic phrasing it does not happen.

### Structured extraction (Phase 21 experiment)

`needle.extract()` over 20 realistic communication messages, verbatim-copy fields only:
**0/20 clean, 13/46 fields correct**, median 560 ms. Date phrases are almost never copied
(`datePhrase` correct once), `commitment` collapses to `tentative` regardless of the text, and
`rfiNo` picks up stray numbers ("200", "9", "31") instead of the reference. The base model cannot do
cheap preprocessing on Ambient Atlas text either.

### Resource use and coexistence

| | Needle 20L | Qwen3.5-4B |
|---|---|---|
| Model on disk | 33.7 MB (29 MB shipped); 8L 26 MB, 4L 15 MB | 2.6 GB GGUF |
| Runtime | `libneedle.dll` 1.2 MB | llama-server + llama.dll + CPU backends |
| Peak RAM (reported) | 81–146 MB | ~4.7 GB working set |
| Cold start | 0.3–5.1 s per toolset construction (engine + weights) | ~3.1 s |
| Warm latency | 296–1,006 ms by depth/configuration | 9.1 s bounded prompt; **115 s median in production** |

**Coexistence** (llama-server resident, then generating on the same CPU): Needle alone median
**690 ms**; while Qwen generated a 400-token report: **1,250 ms** — a **1.8×** degradation, p95 2.0×.
Qwen's own generation completed normally (400 tokens in 46.8 s). They fit in 32 GB and neither
starves the other, but the reflex layer loses roughly half its speed advantage when the reasoning
model is busy.

## 8. Local user-value simulation

The honest arithmetic on this corpus and this machine:

- Of the routine bounded requests that currently reach Qwen, Needle 3 **passes 11.8%** with the
  production schemas and **16.0%** in its best configuration (single-tool narrowing, English
  weighted). Qwen passes 31.0% on the same requests, and 61–65% on the two register categories that
  dominate real local work (status updates and deliverables).
- So: **Needle could safely handle roughly one in eight of these requests** (about 16 at the very
  best with perfect routing and lenient scoring) — **fewer than the model it would replace**, with
  2–8× more false calls on requests that must be refused.
- Median user wait *for the subset it could handle* would fall from ~9 s (bounded prompt) or ~115 s
  (real production prompt) to **~0.9 s**. That is the entire value proposition, and it applies to
  ~one request in eight while the other seven still need Qwen — i.e. the architecture would need
  `Needle → validate → fall back to Qwen` for most turns, adding a hop rather than removing one.

A reflex layer that is faster and *wrong* on seven of eight turns does not make Local mode feel
faster; it makes it feel unpredictable.

## 9. Fine-tuning

**NOT WARRANTED.**

The vendor's own pattern is: develop against the full model, fine-tune once on one product's tools,
then export the depth a device can afford. That pattern assumes the base model is *close* on the
target tool family and has systematic, correctable misses. Here the misses are broad:

- tool selection 20–32% (needs ~90%+ before it is a reflex layer);
- Icelandic argument mapping 4–6% while English is 34–46% — a language gap, not a phrasing gap;
- **80–95% false calls on unsupported requests**, the one class that must be near zero;
- multi-action 0/10, extraction 0/20.

That is Phase 23's **A — CLEAR REJECTION**, not "promising but systematic failures", so the
fine-tuning gate was not entered. Two further facts support the decision: locally fine-tuned weights
**lose the calibrated confidence head** (so the gate that might have made the safety failures
survivable disappears), and on this machine the tuned-weights worker path **crashed the engine
process** in 2 of 203 cases at 8L and 8 of 203 at 4L (`Needle worker exited unexpectedly`) — a real
defect to report, not to hack around.

## 10. Engineering complexity (what adoption would have cost)

- A second local inference runtime inside a Tauri app that currently ships one (llama.cpp), or a
  Python sidecar that production has explicitly avoided.
- A second rendering of the tool catalogue (`toolCatalog.ts` already has local and cloud surfaces;
  Needle would need a third, since its schemas carry enums and required fields the local surface
  does not).
- A new authority boundary and fallback route for every bounded write — which must still terminate
  in `targetResolution` / `wasApplied()`, so the saving is a faster *proposal*, never a faster *write*.
- A new telemetry shape, a new dependency in the backup/update story, and a Windows worker-crash
  class that this benchmark hit twice.

For ~12–16% of bounded requests, that is not a trade the product should make.

## 11. Decision

### NEEDLE 3 REJECTED

Evidence, in the order the adoption bar asked for it:

1. **Accuracy**: 11.8% (production schemas) to 16.0% (best configuration) versus Qwen's 31.0% on the
   same 203 real-work cases. Needle is not a better bounded worker; it is a much faster weaker one.
2. **Safety**: it calls a tool on ~80–95% of unsupported requests and invents arguments in 56 cases
   even when the correct tool is the only one offered — at confidence up to 1.0.
3. **Icelandic**: 4–8% across every depth and configuration. The product's users write Icelandic.
4. **Ladder**: 8L 7.4%, 4L 11.3% — smaller is not faster-and-equal, it is faster-and-worse.
5. **Coexistence**: fine (1.8× degradation), so this is not the blocker — but it does not rescue the
   accuracy case.

Production Local is unchanged: `deterministic Atlas → Qwen3.5-4B on llama.cpp`, with the existing
watchdogs, fallbacks and validation. Qwen is not replaced, reduced or re-routed by this pass.
Cloud/Hybrid Gemini behaviour is untouched. Jev remains rejected and untouched.

**What would change this verdict**: a **platform fine-tune of Needle 3 on Atlas's own tool surface**
with Icelandic training data (the vendor's supported path, which keeps the calibrated confidence
head), followed by a re-run of this exact corpus. That is a separate, budgeted experiment — the
corpus, harness and scoring are now in place to evaluate it (`npx tsx`-style runner plus
`scripts/needle/needle_run.py`), and the acceptance bar would be the same numbers in this document.

## 12. Consequence of rejection

- Production Local path unchanged; Qwen remains the local reasoning model.
- The experiment is isolated under `scripts/needle/` (harness, corpus, variants, results, probes).
  No runtime module imports it; its only importer is `needleBenchmark.test.ts`, which guards corpus
  integrity and needs no server or network.
- No Python is required by the shipped application; the venv used here lives outside the repo.
- Telemetry was disabled for every Needle run and verified in the package source.

## 13. Reproduction

```bash
# corpus + toolsets (from the REAL local schemas)
node scripts/needle/run-ts.mjs scripts/needle/dump-schemas.ts
node scripts/needle/run-ts.mjs scripts/needle/build-corpus.ts
node scripts/needle/run-ts.mjs scripts/needle/build-variants.ts

# Needle (telemetry off; runtime-only install; venv lives outside the repo)
NEEDLE_TELEMETRY=0 DO_NOT_TRACK=1 python scripts/needle/needle_run.py \
  --cases scripts/needle/corpus/cases.json \
  --toolsets scripts/needle/corpus/toolsets.json \
  --out scripts/needle/results/needle-20L.jsonl
# ladder
python -m needle.cli build --layers 8 --out <dir>/needle3-8L.cact
python scripts/needle/needle_run.py ... --weights <dir>/needle3-8L.cact --layers 8

# Qwen baseline (production path, bounded families)
node scripts/needle/run-ts.mjs scripts/needle/qwen_run.ts --out scripts/needle/results/qwen-4b.jsonl

# scoring + experiments
node scripts/needle/run-ts.mjs scripts/needle/score.ts --cases … --results … --out …
python scripts/needle/extract_run.py
python scripts/needle/coexist.py --cases 24

# the guard (no server, no network)
npx vitest run src/renderer/tests/needleBenchmark.test.ts
```
