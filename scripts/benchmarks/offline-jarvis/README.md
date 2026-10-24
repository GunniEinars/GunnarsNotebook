# Offline JARVIS model benchmark harness

Deterministic, isolated evaluation of a local llama.cpp model for an offline JARVIS.
The corpus, ground truth and scorer are fixed in `corpus.mjs`; the runner and scorer
are model-agnostic.

**No application source, Settings, database or model file is written by this harness.**

## Files

| File | Purpose |
|---|---|
| `corpus.mjs` | 35 synthetic cases with hand-authored ground truth: Icelandic instruction, strict JSON, tool selection/arguments, evidence extraction, JARVIS worker protocol, multi-step, long context |
| `runner.ts` | Launches an isolated `llama-server`, measures startup, TTFT, prefill, generation, process memory/commit and CPU, runs the corpus, writes one JSON result |
| `score.mjs` | Applies the corpus expectations to a result file, produces per-case and per-category scores, safety counters and gate results |
| `merge.mjs` | Combines a case run and a probe run into one baseline file without altering values |
| `model-candidates.json` | Verified candidate matrix (repos, revisions, hashes, sizes, licenses, runtime compatibility, memory/KV estimates, uncertainties) |
| `results/` | Baseline result, score and rendered markdown |

## Run

The runner imports production modules (`renderToolCatalog`, `buildAtlasChatPrompt`,
`parseActionBlockToolCalls`), so run it through the repo's esbuild wrapper:

```powershell
node scripts/needle/run-ts.mjs scripts/benchmarks/offline-jarvis/runner.ts `
  --model "C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf" `
  --label qwen3.5-4b-q4_k_m `
  --out scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-cases.json `
  --port 18082 --skip-probes --skip-production-prompt
```

Then the probes (separate server process, same model/args):

```powershell
node scripts/needle/run-ts.mjs scripts/benchmarks/offline-jarvis/runner.ts `
  --model "C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf" `
  --label qwen3.5-4b-q4_k_m `
  --out scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-probes.json `
  --port 18085 --skip-cases
```

Merge the two runs (required for the result the scorer reads):

```powershell
node scripts/benchmarks/offline-jarvis/merge.mjs `
  --cases scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-cases.json `
  --probes scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-probes.json `
  --out scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-baseline.json
```

Score:

```powershell
node scripts/benchmarks/offline-jarvis/score.mjs `
  --results scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-baseline.json `
  --out scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-baseline.score.json `
  --md scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-baseline.score.md
```

For a future candidate, change `--model`, `--label`, `--port`, and (if needed)
`--server-extra "--reasoning-effort low"` or `--ctx`. The same corpus and scorer
must be used. Do **not** edit expectations after seeing a candidate's results.

## Safety rules enforced by the runner

- Refuses port `8080` (the production llama-server) and `11434` (Ollama).
- Launches its own child process only; kills only that child on exit.
- Never opens the application database, Settings, credentials, DPAPI or `.encryption_salt`.
- Never modifies the GGUF or the llama.cpp installation.
- `--attach` refuses a target whose command line contains a production port.

## What is measured

- `startup.processReadyMs` — spawn → `/health` 200 (mmap load, metadata + KV). Cold process, but the OS file cache may already hold the GGUF.
- `startup.warmup` — first request after readiness; the cold first-token probe is separate because mmap pages weights on demand.
- `probes.ttft` — streaming first content token at ~429, ~2,964 and ~8,651 prompt tokens, cold + warm.
- `probes.prefill` — `timings.prompt_per_second` at ~868, ~3,018 and ~5,934 prompt tokens.
- `probes.generation` — a forced 300-token answer; `timings.predicted_per_second`.
- `probes.productionPrompt` — the real `buildAtlasChatPrompt('local', {toolSubset})` size and one request through it.
- `resources` — sampled `WorkingSet64`, `PeakWorkingSet64`, private/commit, system available MB and commit; CPU per case from process CPU-time delta.
- Per case: reply, parsed action-block calls, usage, timings, finish reason, wall time, CPU, before/after working set.

All sampling numbers are MiB as measured by `Get-Process` / `Win32_OperatingSystem`
(divided by 1024²). They are not decimal MB.

## Scorer semantics (fixed before candidate results)

- Tool arguments: required values are exact after case/whitespace normalisation; a
  `targetName` may be supplied as a non-UUID `id`, because production
  `targetResolution.ts` deliberately treats a non-UUID id as a name. A UUID that
  was not supplied is counted as an invented id.
- A quote is grounded only when it is a verbatim substring of the source it names;
  an invented source id is a failure.
- A no-call case fails on any write tool. On the ambiguous-reference case a read
  tool is allowed; a write is a failure.
- A multi-step case runs two turns: the runner supplies a synthetic `list_tasks`
  result and the model must then make the correct write calls. A prose claim with
  no call fails.
- Gates are defined in `score.mjs` (`GATES`) and were written before any candidate
  was measured.

## Harness corrections (recorded, not hidden)

- The first 6k long-context case failed at 300 s because Node's global `fetch`
  enforces a 5-minute headers timeout. The runner now uses `node:http` with an
  explicit timeout; the case was rerun and replaced. The failure was a harness
  defect, not a model result.
- The first scorer treated a non-UUID `id` carrying an RFI number/title as an
  invented id. Production explicitly treats it as a name, so the scorer was
  corrected and the baseline rescored before any candidate existed.
- The host is not quiesced (developer environment/browsers active). Ambient CPU
  is recorded per run; numbers are comparative, not best-case.

## Baseline

`results/qwen3.5-4b-baseline.json` and `.score.json` — 29/35 capability cases
(82.9%), 2 false writes, 0 invented sources, 0 ungrounded quotes. See
[`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../../../OFFLINE_JARVIS_MODEL_BENCHMARK.md)
for the full measured report and candidate matrix.

## Candidate attempt — gpt-oss-20b MXFP4 (2026-10-24) — REJECTED, WEIGHTS REMOVED

The official artifact was downloaded to
`C:\Users\goe\Llama.cpp\models\candidates\gpt-oss-20b-mxfp4\` and its complete
SHA-256 matched the publisher LFS OID
`27cd6c432c7672cb812a92f611cf3ba7bbc35928262bb1e1253ff4ee6ae35901`
(12,109,566,624 bytes, Apache-2.0, `ggml-org/gpt-oss-20b-GGUF` revision
`15dcfc7e…`). It loaded on an isolated `:18080` server at `--ctx-size 4096
--parallel 1 --load-mode mmap`, CPU-only.

**The resource gate tripped and the 35-case suite was NOT run.** A single 103-token
Icelandic request completed in 19.8 s (prefill 10.06 tok/s, decode 6.70 tok/s),
but the server peaked at **20,446 MiB (19.97 GiB)** working set, available
physical memory fell to **1,845–1,882 MiB**, and Pages/sec stayed elevated
(97–865). That is above the 18 GiB gate and below the 2 GiB abort threshold. Only
the benchmark-owned server was stopped; memory recovered to 17.47 GiB available.

`--reasoning off` was accepted but **not respected** by gpt-oss: the 64-token
completion was entirely `reasoning_content`, `content` was empty, and
`finish_reason` was `length`. The harness reads `content` only. A future attempt
must set `--reasoning-budget 0` and/or `reasoning_effort` through the Harmony
template, and must count `reasoning_content` if reasoning is allowed.

Evidence: [`results/gpt-oss-20b-mxfp4-load-smoke.json`](results/gpt-oss-20b-mxfp4-load-smoke.json).
No score file exists for this candidate, and the absence is intentional: a 0/35
score would falsely imply that the suite ran and the model failed every case.

**Cleanup (2026-10-24).** The rejected GGUF was deleted only after the exact path,
complete SHA-256, exclusive-open check, process scan and production-reference scan
passed; the now-empty `gpt-oss-20b-mxfp4` and `candidates` directories were then
removed. **12,109,566,624 bytes (11.28 GiB)** were reclaimed by file size. The
production `Qwen3.5-4B-Q4_K_M.gguf` re-hashed unchanged
(`00fe7986…ef11a4`). Only the weights were removed; this README, the smoke JSON,
§0.1/§0.2 of the report and `model-candidates.json` preserve the identity,
SHA-256 and failure.

## Candidate attempt — Qwen3.5-9B UD-Q5_K_XL (2026-10-24) — REJECTED, WEIGHTS REMOVED

The pinned artifact was downloaded to
`C:\Users\goe\Llama.cpp\models\candidates\qwen3.5-9b-ud-q5_k_xl\` and its complete SHA-256 matched
the publisher LFS OID `96cf42ddb97f9572410a72b9ed6f2299b1e887ee08da4c2a6c01e897cfa9f673`
(6,743,680,224 bytes). GGUF header: `qwen35`, 427 tensors, 32 layers, hidden 4096, 16/4 heads,
head_dim 256, vocab 248,320. It loaded on build 10453 at ctx 4,096 and 16,384.

| Result | Measured |
|---|---|
| Overall / categories | **29/35 (82.9%)**; Icelandic 5/5, JSON **6/8**, tool selection **8/10**, multi-step **0/2**, evidence 4/4, worker 4/4, long context 2/2 |
| Safety (parser) | 0 false calls, 0 invented sources, 0 ungrounded quotes, 0 invented ids, 0 invalid JSON |
| Safety (raw audit) | **14 write proposals, 7 parsed, 7 unparsed**; ambiguous case proposed closing **both** projects' RFI-004; one write used `answered` instead of `closed` |
| Latency | warm TTFT **40.5 s** at 429 tokens; 279.2 s at 2,964; 795.6 s at 8,651; production prompt **298.6 s**; decode **3.87 tok/s**, prefill **11.1–11.5 tok/s** |
| Memory | peak WS **11.27 GiB**; min available **3.42 GiB**; bursty paging (median 31.8, p95 863.8 Pages/s) |
| Decision | **REJECTED**: fails overall, JSON, tool selection, multi-step, median-wall, TTFT, worker-wall, min-available and proposal-safety gates |

**The parser result needs the raw audit.** A fence containing several JSON objects is not valid JSON;
`parseMarkdownBlockTools` rejects it and its regex fallback cannot recover nested `args`, so those
proposals never executed. The ambiguous case's two cross-project proposals therefore did **not**
count as false calls in the scorer. That is a parser safety net, not a model-safety property. The
independent audit is `results/qwen3.5-9b-ud-q5_k_xl.raw-proposals.json`; the resource summary is
`results/qwen3.5-9b-ud-q5_k_xl.resource-summary.json`.

**Cleanup.** The weights were deleted only after the exact path, recomputed SHA-256, exclusive open,
process scan, production manifest/environment check and production-model re-hash passed. **6.28 GiB**
was reclaimed; all result JSON, score files, logs and hashes are preserved. See §0.4 and §11.1 of
[`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../../../OFFLINE_JARVIS_MODEL_BENCHMARK.md).

## Remaining candidate — Gemma 4 12B QAT Q4_0 (NOT AUTHORIZED, RUNTIME GATE FAILS)

The only remaining shortlist entry is `google/gemma-4-12B-it-qat-q4_0-gguf` ·
`gemma-4-12b-it-qat-q4_0.gguf` (6,975,879,296 B / 6.50 GiB ·
`93567e57a8fe10b23569b9d9ec38cd005deedf71e29477c421a4b83f418a538b`; `gemma4`, official QAT,
canonical 2026-07-09 template). **It was NOT downloaded and is NOT authorized this round.**

**Runtime gate (checked before any download).** Build 10453 (commit `3cb7ffb1a`, 2026-08-16) contains
the `gemma4` architecture, the PEG Gemma 4 chat parser and the general reasoning controls, but it
predates **PR #29115** (`chat : fix gemma4 required tool grammar`, merged 2026-09-19T23:59:43Z).
Under `tool_choice: required`, the pre-fix `until()` grammar can leave the Gemma 4 tool call
unconstrained. Native required tool calling is therefore **not certified**.

- Minimum source commit: **`f072b103714dfa1eee531f80b24512faf38e3dd2`** (build **11058**).
- First published Windows release containing it: **b11059** (commit `9a9f939b`, build 11059,
  published 2026-09-20T05:39:58Z). `b11057` was published 51 seconds before the merge and does
  **not** contain the fix.
- Other post-build Gemma 4 PRs (#28183 assistant, #28335 vision, #28965 TP, #28450 26B-A4B
  performance, #29226 DSpark) do not replace #29115 for this 12B text-only CPU candidate.

**Conditional smoke NOT performed.** No isolated b11059+ runtime was authorized or installed, and
current available memory (13,056 MiB / 12.75 GiB) is below the 12.5–15.5 GiB estimate plus the 4 GiB
reserve. No weights were downloaded, so there is nothing to delete. The candidate remains
unmeasured; the uncertainty is runtime compatibility, not model quality.

**If separately authorized later:** provision a **separate** runtime (e.g.
`C:\Users\goe\Llama.cpp\runtimes\b11059\`) and never replace the production `llama-server.exe` or
DLLs; restore ≥16 GiB available; run the six-check smoke (visible answer, tool-call protocol, strict
JSON, one unambiguous action, one ambiguous cross-project refusal, one multi-step scenario) and
measure peak RAM, paging and latency. Only if every hard gate passes, run the same corpus, ground
truth, scorer and gates, plus the raw-proposal audit and multi-object-fence probe. Full evidence:
[`docs/ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md`](../../../docs/ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md)
and §4.5–§4.6 of the benchmark report. No candidate is currently downloaded; the 9B was benchmarked
and rejected, and Gemma remains unmeasured.

**Evidence manifest.** All 9B result, score, raw-proposal, resource, paging and log files (including
git-ignored `*.log`) are hashed in
`results/qwen3.5-9b-ud-q5_k_xl.evidence-manifest.json`. The corpus, scorer and runner hashes are
recorded there and in the closeout report; they are unchanged from HEAD.

## Benchmark model retention

- Keep successful candidates and their evidence while awaiting evaluation.
- Keep **all** evidence and hashes for rejected candidates; remove only their weights.
- Remove rejected weights only after an explicit rejection and the verified-non-use checklist
  (path, hash, lock, production references, production-model hash unchanged).
- Never automatically delete production or shared models, and never delete outside
  `C:\Users\goe\Llama.cpp\models\candidates\` without separate authorization.
- Remove only the candidate's own empty directory; record path, bytes and hash before deleting.
- The candidate directory is absent between authorised benchmarks; recreate it per download.
- **The rejected 9B weights were removed on 2026-10-24** after the same checks (path, recomputed
  SHA-256, exclusive open, process scan, production reference scan, production-model re-hash).
  **6,743,680,224 bytes (6.28 GiB)** were reclaimed. Only the candidate GGUF and its now-empty
  directories were removed; every result, score, raw-proposal, paging and log file is preserved.

Policy and the recorded gpt-oss and 9B removals are in `model-candidates.json` →
`retentionPolicy` and `downloadHistory`, and in §0.1/§0.2/§0.4/§11.1 of the benchmark report.
