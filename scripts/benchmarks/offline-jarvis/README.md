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

## Next candidates — shortlist (research only, not downloaded)

| | A. Practical | B. Stronger experimental |
|---|---|---|
| Model | **Qwen3.5-9B** | **Gemma 4 12B** (official QAT) |
| GGUF | `unsloth/Qwen3.5-9B-GGUF` · `Qwen3.5-9B-UD-Q5_K_XL.gguf` | `google/gemma-4-12B-it-qat-q4_0-gguf` · `gemma-4-12b-it-qat-q4_0.gguf` |
| Size / SHA-256 | 6,743,680,224 B (6.28 GiB) · `96cf42dd…9f673` | 6,975,879,296 B (6.50 GiB) · `93567e57…538b` |
| Architecture | `qwen35` (same as the measured 4B baseline) | `gemma4` (present in build 10453) |
| Template | Qwen tool-call + thinking template, verified in the GGUF | Google canonical 2026-07-09 template, verified in the GGUF |
| Estimate | 12–15 GiB peak · ~2.2 tok/s decode | 12.5–15.5 GiB peak · ~1.6–2.0 tok/s decode |
| Risk | larger model may still aim writes badly | build predates the Sep-2026 Gemma-4 tool-grammar fix |

Full hashes, revisions, licenses, parameters, KV estimates and the evidence for
every excluded MoE are in `model-candidates.json` and §4.4–§4.6 of
[`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../../../OFFLINE_JARVIS_MODEL_BENCHMARK.md).
No candidate is currently downloaded, and none is benchmarked.

## Benchmark model retention

- Keep successful candidates and their evidence while awaiting evaluation.
- Keep **all** evidence and hashes for rejected candidates; remove only their weights.
- Remove rejected weights only after an explicit rejection and the verified-non-use checklist
  (path, hash, lock, production references, production-model hash unchanged).
- Never automatically delete production or shared models, and never delete outside
  `C:\Users\goe\Llama.cpp\models\candidates\` without separate authorization.
- Remove only the candidate's own empty directory; record path, bytes and hash before deleting.
- The candidate directory is absent between authorised benchmarks; recreate it per download.

Policy and the recorded gpt-oss removal are in `model-candidates.json` →
`retentionPolicy` and `downloadHistory`.
