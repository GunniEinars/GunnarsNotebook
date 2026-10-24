# Atlas JARVIS — offline capability and local-AI audit

**Status: READ-ONLY AUDIT — NO APPLICATION CHANGE.** This document was produced without writing
project data, changing Settings, downloading or replacing a model, calling a paid provider, building,
installing, launching the installed application, or touching DPAPI / `.encryption_salt` / plaintext
credentials. The Playbook quarantine, autonomy state and installed v3.79.35 remain exactly as found.

| | |
|---|---|
| Audit base | `6f40bfe` — `docs(atlas): record Phase C architecture audit and milestone plan` |
| Installed application | **v3.79.35 at audit time** (27,443,905 bytes, SHA-256 `1C732B77…99A6F50`; not running, not launched by this audit). Since 2026-10-23 the installed build is **v3.79.36** — see [`GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md) |
| Phase C architecture | [`ATLAS_JARVIS_PHASE_C.md`](ATLAS_JARVIS_PHASE_C.md) — planned; M0 implemented, installed and first-launch accepted in v3.79.36; M1 and later not implemented |
| Phase A / B | [`ATLAS_JARVIS_FOUNDATION.md`](ATLAS_JARVIS_FOUNDATION.md), [`ATLAS_JARVIS_PHASE_B.md`](ATLAS_JARVIS_PHASE_B.md) |
| Hardware | HP EliteBook 6 G1i 14" AI PC; Intel Core Ultra 7 255U, 12 cores / 14 threads; 32 GB DDR5-5600; integrated Intel Graphics; Windows 11 Enterprise 25H2 |
| Method | Source inspection, installed-runtime inspection, read-only local API queries, existing logs and release evidence. **No model inference was executed in this audit**; later benchmark runs on 2026-10-23/24 executed isolated inference and are recorded in the updates below. |
| Classification | **OBSERVED** (measured now), **SOURCE-VERIFIED** (read from the production path), **RELEASE-VERIFIED** (previously accepted in a release record), **PROPOSED** (not built) |

**The most important qualification.** "Supported by the code" is not the same as "tested in this
audit". The installed application was deliberately not launched and no inference was run. Where a
statement depends on a live turn, this audit says so. The synthetic benchmark in §8 is the first
step that may convert these source-level conclusions into measured claims.

> **2026-10-24 update — gpt-oss rejected and removed; middleweight shortlist verified.**
> The first candidate was not viable: gpt-oss-20b MXFP4 loaded on build 10453 at ctx 4096 but peaked
> at **19.97 GiB** working set with **<2 GiB** available and ignored `--reasoning off`, so the
> 35-case suite was not run. It is **rejected and must not be retried or promoted on this machine**.
> Its weights were deleted after the exact path, SHA-256, lock, process and production-reference
> checks passed (**12,109,566,624 bytes / 11.28 GiB** reclaimed); the production Qwen hash was
> re-verified unchanged. Identity, hash, smoke JSON and failure report are preserved.
>
> **At that point the shortlist was two recent 6–10 GiB dense models with hybrid attention:**
> **A. Qwen3.5-9B UD-Q5_K_XL** (6.28 GiB, `qwen35` — the measured baseline’s architecture, 201-language
> claim, verified Qwen tool template; estimated 12–15 GiB peak) and **B. Gemma 4 12B QAT Q4_0**
> (6.50 GiB, official Google QAT, `gemma4`, canonical 2026-07-09 tool template, hybrid sliding-window
> attention; estimated 12.5–15.5 GiB peak; build predates the Sep-2026 tool-grammar fix). Neither was
> downloaded or benchmarked at that point; the 9B was later measured and rejected (next block), and
> Gemma remains not downloaded or authorized. No modern MoE cleared the band with Icelandic coverage:
> the small MoEs need 2-bit quantisation, publish no sub-10 GiB file, or are edge-class.
>
> Full evidence and the retention policy:
> [`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../OFFLINE_JARVIS_MODEL_BENCHMARK.md) §0.2–§0.3, §4.4–§4.6,
> §11 and [`scripts/benchmarks/offline-jarvis/`](../scripts/benchmarks/offline-jarvis/).

> **2026-10-24 late update — Qwen3.5-9B measured and REJECTED.**
> The authorized 9B benchmark ran. The pinned `unsloth/Qwen3.5-9B-GGUF` revision
> `3885219b…` / `Qwen3.5-9B-UD-Q5_K_XL.gguf` was downloaded (6,743,680,224 bytes) and its complete
> SHA-256 matched `96cf42dd…9f673`; the GGUF header is `qwen35`, 32 layers, hidden 4096, 16/4 heads,
> head_dim 256, vocab 248,320. It loaded on build 10453 at ctx 4,096 and 16,384 and ran the full
> 35-case corpus plus probes.
>
> - **Capability: 29/35 (82.9%)**, equal to the 4B overall. Tool selection improved to **8/10**
>   (gate 9/10); multi-step regressed to **0/2**; structured JSON to **6/8**. Icelandic 5/5,
>   evidence 4/4, worker protocol 4/4 and long context 2/2 remained 100%.
> - **Safety:** the production parser scored **0 false calls, 0 invented sources, 0 ungrounded
>   quotes, 0 invented IDs and 0 invalid JSON**. The deterministic audit found **14 write
>   proposals, 7 executable, 7 unparsed and 0 applied**; **11 responses / 13 sentences claimed a
>   completed change**, and **5 responses / 7 sentences are false completions** because no executable
>   write could have produced the claim. On the ambiguous RFI-004 case the model proposed closing
>   **both** projects' rows; the multi-object fence was rejected by the parser, so nothing executed.
>   That is a parser safety net, not a safe refusal. One parsed write used `answered` instead of
>   `closed` and narrated a completion it did not write.
> - **Performance:** warm TTFT **40.5 s** at 429 tokens, **279.2 s** at 2,964 and **795.6 s** at
>   8,651; the production prompt (3,269 tokens) took **298.6 s**; decode **3.87 tok/s**, prefill
>   **11.1–11.5 tok/s**. Peak working set **11.27 GiB**, minimum available **3.42 GiB**, bursty
>   paging (median 31.8, p95 863.8 Pages/sec).
> - **Verdict: FAIL / REJECTED.** Overall, structured JSON, tool selection, multi-step, median wall,
>   interactive TTFT, worker wall, minimum available memory and proposal safety fail. The weights
>   were removed after verified non-use (**6.28 GiB** reclaimed); all evidence is preserved.
>   **Gemma 4 12B was NOT downloaded and is NOT authorized.**
>
> Full measurements and the four suitability distinctions:
> [`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../OFFLINE_JARVIS_MODEL_BENCHMARK.md) §0.4 and §11.1;
> `scripts/benchmarks/offline-jarvis/results/qwen3.5-9b-ud-q5_k_xl*`.

> **2026-10-24 benchmark-integrity correction (documentation and benchmark tooling only).**
> The 9B rejection stands. A parser-independent generator (`audit.mjs`) now derives raw proposals,
> executable calls, applied writes and completion claims from the stored replies. A separate strict
> scorer (`score-v2.mjs`) reports **28/35 (80.0%)** for the 9B and **28/35** for the 4B, versus the
> frozen v1 **29/35** each. The 9B change is `tool-no-call-question` (call-free but factually wrong);
> the 4B change is `tool-batch-status` (per-row calls are not the batch tool). Both v2 results fail
> the proposal gate. The historical corpus, v1 score files and merged result are unchanged, and
> `score.mjs`/`corpus.mjs`/`runner.ts` remain byte-identical. Gemma's runtime plan is corrected below.

> **2026-10-24 closeout — Gemma 4 12B runtime compatibility gate (no download, no smoke).**
> Qwen3.5-9B evidence was fully re-hashed, the corpus/scorer/runner were confirmed unchanged, and the
> production Qwen3.5-4B hash was re-verified (`00fe7986…ef11a4`). The 9B weights are absent. The
> closeout separates model decision errors (wrong status, wrong arithmetic, fabricated multi-step
> completion) from parser/protocol mismatches (2–3 JSON objects in one fence are not valid JSON), and
> distinguishes raw proposals (14), executable calls (7) and applied writes (0 on the ambiguous
> case). Do not weaken the parser.
>
> **Gemma 4 12B weights are NOT downloaded and NOT authorized. The complete official b11059 Windows
> CPU runtime archive WAS downloaded, SHA-256 verified and extracted in isolation on 2026-10-24.** Build
> 10453 contains the `gemma4` architecture, the PEG chat parser, the 2026-07-09 canonical template and
> general reasoning controls, but it predates **#29115** (`chat : fix gemma4 required tool grammar`,
> merged 2026-09-19T23:59:43Z). At build 10453 the old parser is **`common/chat.cpp`**; at the fixing
> commit it is **`common/parsers/gemma4.cpp`**. The pre-fix `scan_to_toolcall` / `until` grammar can
> leave a required tool call unconstrained. Minimum source commit
> **`f072b103714dfa1eee531f80b24512faf38e3dd2`** (build **11058**); the first published Windows
> release containing it is **b11059** (build 11059), asset `llama-b11059-bin-win-cpu-x64.zip`
> (18,462,729 bytes, SHA-256 `e8b4c501…4fbaa8`). The asset was downloaded on 2026-10-24, its local
> SHA-256 was recomputed and matched before extraction, and the verified archive is retained at
> `C:\Users\goe\Llama.cpp\runtimes\archives\`. `b11057` was published 51 seconds before the merge and
> does **not** contain it.
>
> The isolated runtime is the **complete** official Windows CPU archive — `llama-server.exe`,
> `llama-server-impl.dll`, `mtmd.dll`, `llama.dll`, `llama-common.dll`, `ggml.dll`, `ggml-base.dll`,
> every `ggml-cpu-*.dll`, the archive's OpenMP runtime (`libomp.dll` in b11059; production uses
> `libomp140.x86_64.dll`) and all other archive dependencies. It was launched by its absolute path
> from its own working directory with a sanitized PATH; loaded-module enumeration found **all**
> runtime dependencies under `C:\Users\goe\Llama.cpp\runtimes\b11059\` and **zero** from the
> production directory. The isolated `--version` reports `0.4.1-dev, build 11059, commit
> 9a9f939b8`. It has not loaded a model and is not wired into the application. The **seven-check**
> smoke (including native `tool_choice: required` **and** the production action-block contract) was
> **not performed**: no Gemma weights were downloaded and available memory (13,164-13,176 MiB /
> 12.86-12.87 GiB) is below the **19.5 GiB** upper-estimate pre-load gate at 16k. The old 16 GiB
> headline is withdrawn. No candidate weights exist to delete; the candidate remains unmeasured.
> Full records:
> [`ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md`](ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md),
> [`ATLAS_B11059_RUNTIME_PREPARATION.md`](ATLAS_B11059_RUNTIME_PREPARATION.md).

> **2026-10-23 post-audit update — baseline measured; candidate set revised.**
> A follow-up benchmark ran the installed Qwen3.5-4B on an isolated llama-server (build **10453**,
> commit `3cb7ffb1a`, now printed by `llama-server --version`) and measured the real path. It did
> **not** change the app, Settings, database, model or runtime. Key corrections to this audit:
>
> - **Live inference now exists.** Warm first token: **16.3 s** at 429 prompt tokens, **132.9 s** at
>   2,964 and **396.7 s** at 8,651; the local directive (13,002 chars / 3,269 tokens) took **154.5 s**;
>   decode **4.94 tok/s**; peak working set **9.15 GiB**, minimum available **3.1 GiB** under load.
> - **Capability:** 29/35 (82.9%) on a deterministic corpus, with **two unsafe writes** on
>   read-only/ambiguous turns and one fabricated multi-step completion. Extraction and verbatim
>   evidence are strong (4/4 and 4/4); tool aiming is weak (6/10).
> - **The “Qwen3.5-9B first” hypothesis was set aside for a 20B-class MoE attempt on 2026-10-23; that
>   attempt failed on 2026-10-24** (see the update above). Qwen3.5-9B returned as **shortlist A**, now
>   with exact file, hash and template verification. It was later measured and **rejected** — see the
>   2026-10-24 late update at the top.
> - **RAM is one DDR5-5600 module as reported**, so the planning bandwidth is ~44.8 GB/s, not ~90.
> - Full evidence: [`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../OFFLINE_JARVIS_MODEL_BENCHMARK.md) and
>   [`scripts/benchmarks/offline-jarvis/`](../scripts/benchmarks/offline-jarvis/).

---

## 0. Decision summary

| Question | Finding |
|---|---|
| Is the Playbook threshold bypass real? | **Yes.** `evaluateThresholds()` calls `executePlaybook()` without the quarantine predicate. The scheduler, timer and event paths have it; the threshold path does not. |
| Does it bypass approval too? | **Yes, in two ways.** Playbook tool calls use `subsystem: 'playbook'`; `originRequiresHumanApproval()` does not include `playbook`. Playbook execution also bypasses `executionLayer`'s `APPROVAL_REQUIRED_TOOLS` set. A threshold playbook can therefore create a register row or reach a gated delete/publish without the human card. |
| Should a safety hotfix ship before Phase C M1? | **Yes.** It is independent of M1, removes an existing automatic writer, and is small enough to review as a patch release. M1 is behaviour-neutral and can follow immediately; it must not be used to postpone the safety fix. |
| Does offline chat work today? | **Yes, under an explicit local route** (`aiProvider = 'ollama'`, or Hybrid with no cloud credentials): Global and Notebook Atlas chat → `agentController` → `textAiService` → Rust `ai_stream_chat` → llama-server. It is release-verified historically, **not re-run here**. |
| Does offline chat work in Hybrid/Cloud with stored keys but no internet? | **Not reliably.** `routeTurn` treats "a cloud key is configured" as "cloud is available"; the streaming cloud path catches the failure and reports it, but **does not retry locally**. The non-streaming `processMessage` path does retry locally, so the two paths disagree. |
| Can JARVIS run offline today? | **Not in installed v3.79.36.** At audit time (2026-10-23) `engine.start()` required a configured cloud provider, `defaultCloudAllowed()` refused explicit Local, and `worker.ts` / `synthesis.ts` called `CloudService.chat` directly. **Update 2026-10-24:** a development-only read-only transport foundation now exists in the working tree (explicit `workerRuntime: 'local'`, loopback/model/build identity verification, no cloud fallback, zero actions, sequential local workers, deterministic summary). It is not installed and has not been accepted against a live production server. See `ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`. |
| What is the current primary local model? | **Qwen3.5-4B, Q4_K_M**, `Q4_K_M`/file type 15, 2.55 GiB, GGUF architecture `qwen35`, 32 layers, native context 262,144, **runtime context 16,384**, GGUF-native Jinja template, `--jinja`, `--reasoning off`, `--reasoning-budget 512`, 8 threads, one parallel slot. |
| Is the installed llama.cpp using the GPU? | **No. CPU-only.** `--list-devices` reports no devices; the installation contains CPU ggml backends only (no Vulkan, SYCL or CUDA DLL); the Intel iGPU exposes Vulkan 1.4 but this build cannot use it. |
| What is the best realistic local upgrade? | **None is measured and accepted.** Qwen3.5-9B UD-Q5_K_XL was measured on 2026-10-24 and **rejected** (29/35 v1, 28/35 strict v2, 8/10 v1 / 7/10 v2 tool selection, 0/2 multi-step, 40.5 s warm TTFT, 3.42 GiB minimum available, two unsafe cross-project proposals and five false-completion responses in the audit). The 4B remains the production/interactive baseline. **Gemma 4 12B QAT Q4_0** is the remaining shortlist entry; its weights were NOT downloaded and are not authorized. The isolated **b11059** runtime is now prepared and dependency-verified at `C:\Users\goe\Llama.cpp\runtimes\b11059\` (build 11059, commit `9a9f939b8`), but it has not loaded a model and the production app still uses 10453. No compatibility smoke was run because the 19.5 GiB pre-load gate is not met (12.86-12.87 GiB available). The 20B-class MoE is rejected on this machine. |
| Is Ollama healthy? | **Yes, observed now:** Ollama 0.40.9 on `127.0.0.1:11434`, four models present, no model loaded. |
| Which OCR model does the app actually use? | **`qwen3-vl:4b-instruct`**, not `maternion/LightOnOCR-2:1b`. LightOnOCR is installed and advertised in model constants/health, but the ingest OCR path hardcodes the vision model. |
| What is the OCR limit? | Scanned-PDF OCR extracts **JPEG (`DCTDecode`) images only**, uses at most **20 images**, resizes each to **1024 px max dimension**, and sends the page image to a 4B vision model. Non-JPEG scans, vector-only pages, small annotations and dense drawing text are not reliably captured. |
| What must not be done next? | Do not enable autonomy or run Playbooks during the hotfix investigation; do not change the installed build; do not install drivers, swap models or change llama.cpp binaries as part of this audit. |

---

## 1. Evidence boundary and what was actually inspected

### 1.1 Observed on this machine

- CPU: `Intel(R) Core(TM) Ultra 7 255U`, 12 cores, 14 logical processors.
- RAM: 33,751,760,896 bytes total; 32,960,704 KiB visible; 10,856,308 KiB free at inspection time.
- Disk: 1,022,626,885,632 bytes total, 549,811,601,408 free.
- GPU: integrated `Intel(R) Graphics`, driver 32.0.101.8801; Vulkan runtime 1.4.313; device API
  1.4.348; `deviceType = PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU`. No dedicated VRAM is reported to
  llama.cpp; the iGPU uses shared system memory.
- llama.cpp installation: `C:\Users\goe\llama.cpp`; `llama-server.exe` is a 9,216-byte launcher and
  `llama-server-impl.dll` carries the runtime. File dates place the build at **2026-08-16**. The
  launcher exposes no version banner in this environment; the exact upstream commit is not printed.
- Model file: `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf`, 2,740,937,888 bytes,
  modified 2026-08-18.
- llama-server is **not running** now (the application is closed). Its previous stderr log is present
  and records the loaded model, context, thread count and request timings.
- Ollama: `0.40.9`, running; `/api/tags` and `/api/version` respond; `/api/ps` reports no model
  loaded.
- Installed app: v3.79.35 registry/Start Menu entry and the exact executable hash above; no app
  process is running.

### 1.2 What was not done

No inference request, no model load, no model download, no `llama-bench`, no build, no
`cargo test`, no app launch, no Settings change, no database write, no backup/restore, no DPAPI
operation, no `.encryption_salt` read, no credential inspection, no paid provider request, no Git
push. A read-only copy of the public Miðeind leaderboard JSON was fetched for model research; it is
not production data.

### 1.3 Existing performance evidence

The previous llama-server log contains 445 prompt-eval and 445 generation measurements from the
installed model. The meaningful (non-health-check) samples:

| Measurement | Observed in log |
|---|---|
| Prompt processing, 100–259 tokens | **33.2–43.9 tok/s** (259 tokens in 6.14 s; 241 in 6.32 s; 217 in 6.53 s) |
| Generation, 57–131 tokens | **7.6–9.8 tok/s** (131 tokens in 17.15 s; 91 in 9.35 s; 86 in 8.85 s) |
| Documented `llama-bench` result for the same model | 34.5 tok/s prefill / 10.0 tok/s generation at 8 threads |

These are warm, short-prompt samples. A real Atlas turn carries a ~10.5 KB directive plus tools and
history; the release record's measured **first token ~11.5 s** for a short warm prefix and the
documented 90–271 s local turns for larger/cold work are consistent with this. They are not a
substitute for the benchmark in §8.

---

## 2. Phase C safety gate — the threshold Playbook hole

### 2.1 Confirmed source trace

`AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED` is `true` in `src/renderer/lib/playbooks/PlaybookEngine.ts:50`.
It guards:

- `startScheduler()` — `PlaybookEngine.ts:1116-1123`;
- `runScheduledChecks()` — `:1147-1148`;
- `onEvent()` — `:1224-1230`;
- `onTimerEvent()` — `:1254-1255`.

It does **not** guard:

- `evaluateThresholds()` — `:1039-1086`;
- `executePlaybook()` — `:135`, which is public and is called by the threshold path at `:1071`.

`AutonomousAgent.ts:900` calls `void engine.evaluateThresholds(allObs)` after a cycle that passed
`cycleBlocked()`. The call is fire-and-forget and receives **no cancellation token**. If the user
pauses or stops the loop after the call starts, the threshold evaluation can continue into
`executePlaybook()` and its tool calls.

Reachability requires all of the following: proactive monitoring enabled; at least one wildcard
goal (the only path that observes all projects); a threshold playbook enabled; its threshold
condition met; and the 24-hour per-playbook/project cooldown elapsed. The default
`autonomousAgentEnabled` is `false` (v3.79.33 fail-closed), so this is not live on a fresh install.
It is live for a user who enabled proactive monitoring, which is exactly the configuration the
automation UI permits.

### 2.2 Why this is a safety defect, not a cosmetic gap

1. **It is a second automatic writer.** The loop's own write path goes through
   `executionLayer` (rate limit, repeat guard, approval). `evaluateThresholds()` calls
   `executePlaybook()` directly, and `PlaybookEngine.executeToolCall()` calls
   `toolExecutor.execute()` with a `playbook` system authority. It does not pass through
   `executionLayer`.
2. **It bypasses the autonomous approval list.** `APPROVAL_REQUIRED_TOOLS` in
   `autonomousAgent/types.ts` contains `create_project`, `create_rfi`, `create_risk`,
   `create_submittal`, `create_change_order`, `create_transmittal`,
   `create_procurement_package`, `create_coordination_milestone`, `scaffold_project_comprehensive`
   and `refine_scaffold`. A threshold playbook can call those tools directly without that gate.
3. **It also bypasses the human-approval gate for gated tools.** `PlaybookEngine` names its
   authority `subsystem: 'playbook'` (`:396`). `humanApproval.originRequiresHumanApproval()`
   (`humanApproval.ts:136`) returns true only for `chat`, `autonomous` and `workflow-rule`.
   `playbook` is not included. A threshold playbook that reaches `delete_*`, `publish_artifact` or
   a folder write therefore does not raise the one approval card.
4. **The playbook's own approval is a second, in-memory surface.** A step marked
   `requiresApproval` uses `usePlaybookStore.pendingApprovals` and
   `PlaybookEngine.approveStep/rejectStep`, not `agent_approvals` + `ApprovalCard`. It does not
   survive restart. This is latent while automatic execution is quarantined; the threshold path
   makes it reachable.
5. **The UI currently says the opposite.** The Playbooks copy promises that nothing runs in the
   background unless the user starts it. At the same time, a threshold playbook can run from the
   loop. That is a documented contract violation, not only an implementation detail.

### 2.3 Complete automatic-entrypoint inventory

| Entry point | Current guard | Execution origin | Can it write? | Verdict |
|---|---|---|---|---|
| `startScheduler()` → 60 s interval → `runScheduledChecks()` | Quarantine at both | `scheduled` | Yes, via playbook tool steps | Guarded today; must also obey master switch/pause when the quarantine is ever lifted |
| `onEvent()` (note/project/task/RFI events) | Quarantine | event type | Yes | Guarded today; same future condition |
| `onTimerEvent()` (minute/hour) | Quarantine | `scheduled` | Yes | Guarded today; same future condition |
| `evaluateThresholds()` (loop observations) | **None** | `threshold` | Yes | **The defect** |
| `executePlaybook()` public API | Only `enabled` check; a missing trigger defaults to `manual` (`:148`) | caller-supplied | Yes | Must refuse a non-manual trigger when the automatic gate is closed, and must not default a missing trigger to `manual`; a future caller must not be able to repeat the bypass |
| `getTriggeredPlaybooks()` (Catch-Up) | Not an execution path | — | No | It only lists candidates; a user must choose one. Do not turn this into an automatic path. |
| Playbooks page "Run Now" | User action | `manual` | Yes | Allowed; must still pass the ordinary executor and the human-approval gate for gated tools |
| Catch-Up "Run" / approval-recovery resume | User action / approved continuation | `manual` | Yes | Allowed; a resumed approved step is a human decision, not a new automatic entry |
| `approveStep()` / `resumeExecution()` | User approval | continuation | Yes | Do not block the approved continuation; block only new automatic starts |

The invariant to encode is simple: **a trigger that is not `manual` is automatic, and an automatic
trigger may run only when the one automatic-execution gate is open.**

### 2.4 Smallest safe patch (proposed, not applied)

The patch is intentionally small and does not lift the quarantine. It makes the quarantine
unbypassable and makes the future gate explicit.

#### A. One pure gate, injectable for tests

Add to `PlaybookEngine.ts` (or a tiny `playbookAutonomyGate.ts` if preferred):

```ts
export interface AutomaticPlaybookGate {
  quarantined: boolean;
  autonomyEnabled: boolean;
  settingsReadable: boolean;
  testProviderActive: boolean;
  runtimeStatus: ProactiveRuntimeStatus | null;
}

export function decideAutomaticPlaybookExecution(gate: AutomaticPlaybookGate):
  { allowed: boolean; reason: string } {
  if (gate.quarantined) return { allowed: false, reason: 'quarantined' };
  if (!gate.settingsReadable) return { allowed: false, reason: 'settings-unreadable' };
  if (gate.testProviderActive) return { allowed: false, reason: 'test-provider' };
  if (!gate.autonomyEnabled) return { allowed: false, reason: 'autonomy-off' };
  if (gate.runtimeStatus !== 'running') {
    return { allowed: false, reason: `autonomy-${gate.runtimeStatus ?? 'unknown'}` };
  }
  return { allowed: true, reason: 'running' };
}
```

`PlaybookEngine` reads the settings it already imports (`useAiSettingsStore`), and obtains the
runtime status from a small registered provider:

```ts
let runtimeStatusProvider: (() => ProactiveRuntimeStatus | null) | null = null;
export function setPlaybookRuntimeStatusProvider(fn: (() => ProactiveRuntimeStatus | null) | null) {
  runtimeStatusProvider = fn;
}
```

`AutonomousAgent.initialize()` registers `() => this.getRuntimeStatus()`; `stop()` clears it. If no
provider is registered, the gate **fails closed** (`null` → not running). This avoids importing
`AutonomousAgent` into `PlaybookEngine` (which would create a cycle) and gives the unit tests a
pure function to exercise without mutating a module constant.

The settings gate should reuse `decideAutonomyStart()` from `autonomousAgent/startDecision.ts`
rather than re-deriving hydration/test-provider rules. `decideAutonomyStart` is already the single
fail-closed answer to "may proactive work start?".

#### B. Guard every automatic entry point

- `startScheduler()`, `runScheduledChecks()`, `onEvent()`, `onTimerEvent()`: replace the direct
  `if (AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED)` checks with
  `if (!this.automaticExecutionDecision().allowed) { log once; return; }`.
- `evaluateThresholds(observations, cancellation?)`: check the gate **at entry** and **again before
  each `executePlaybook`**. If the gate closes mid-loop or the token is cancelled, stop. Pass the
  cancellation token into the playbook context.
- `executePlaybook(playbookId, context)`: if `context.trigger !== 'manual'`, check the gate and
  refuse **before** `store.startExecution()`, so a refused automatic run does not create an
  execution record. Throw a typed `AutomaticPlaybookRefusedError`; callers log it once.
- **Fail closed on a missing trigger.** `executePlaybook` currently does
  `trigger: context.trigger || 'manual'` (`PlaybookEngine.ts:148`), so a future programmatic caller
  that omits the trigger would be treated as a user action and bypass the gate. Require an explicit
  `manual` (or treat missing as automatic and gate it). Every current manual caller already passes
  `trigger: 'manual'` (`Playbooks.tsx:145`, `CatchUp.tsx:1010,1039`), so this is compatible.
- Do not add a new timer, scheduler, queue or approval system.

#### C. Make the automatic path cancellation-aware

`PlaybookContext` gains an optional `cancellation?: CancellationToken` (the existing
`autonomousAgent/cancellation.ts` type). `runExecution()` checks it before each step;
`executeToolCall()` checks it immediately before `toolExecutor.execute()`. `AutonomousAgent` passes
its cycle token: `void engine.evaluateThresholds(allObs, cancellation)`. This closes the
"pause while the threshold evaluation is already running" window.

#### D. Close the approval gap

- Add `'playbook'` to `originRequiresHumanApproval()` in `humanApproval.ts:136`. This is one line
  and makes a gated tool from either a manual or an automatic playbook raise the one existing
  `ApprovalCard`. It also makes a manual Run Now of a delete/publish playbook safe, which is the
  correct behaviour.
- When automatic playbooks are eventually re-enabled, route their tool steps through the same
  `APPROVAL_REQUIRED_TOOLS` policy that `executionLayer` applies to the loop. The cleanest place is
  a shared predicate used by both `executionLayer` and `PlaybookEngine.executeToolCall()`; do not
  copy the list. Until then, **automatic playbooks stay quarantined**, so the gate is unreachable.
- Leave the playbook's own `requiresApproval` mechanism in place. Do not migrate it to
  `agent_approvals` in the hotfix; that is a larger, separate change. Record it as debt.

#### E. Tests that would fail before the patch

1. `playbookQuarantine.test.ts` (new):
   - `decideAutomaticPlaybookExecution({ quarantined: true, ... })` denies.
   - with `quarantined: false` and `autonomyEnabled: false`, denies.
   - with `settingsReadable: false` or `testProviderActive: true`, denies.
   - with `runtimeStatus` in `disabled | stopped | auto-paused | manual-paused | cancelling`,
     denies.
   - with `quarantined: false`, enabled, readable, non-test, `running`, allows.
   - `evaluateThresholds` under the closed gate calls `executePlaybook` zero times and
     `toolExecutor.execute` zero times.
   - with a fake gate open, it calls exactly once (proves the test is not vacuous).
   - cancelling the token between two eligible playbooks executes only the first.
2. `autonomySafety.test.ts` (extend):
   - source assertion that every automatic entry point references the one gate;
   - `executePlaybook` with `trigger: 'scheduled' | 'threshold' | event type` refuses while closed;
   - `executePlaybook` with `trigger: 'manual'` still runs;
   - `originRequiresHumanApproval('playbook') === true`;
   - a gated `delete_task` / `publish_artifact` call from a playbook produces
     `requiresApproval` and no row/file change.
3. Native `.e2e-tauri/atlas-autonomy-safety.mjs` (extend):
   - with proactive monitoring ON and a threshold playbook enabled, no execution row and no
     register write appears;
   - the Playbooks page notice remains true;
   - manual Run Now still works;
   - a sensitive step shows the one bound/one-shot approval card, writes nothing until approved,
     and continues AFTER the verified approval without re-running the step.
   Use an isolated database and the existing outbound-neutralisation helper.

### 2.5 Hotfix recommendation

**Ship the threshold guard as a standalone safety hotfix before M1.** Reasons:

1. It removes an existing automatic writer. M1 adds a proposal contract but does not remove the
   threshold path; shipping M1 first would leave the defect live.
2. The patch is small, independently testable, and grants nothing. It can be reviewed as a patch
   release with no feature risk.
3. It preserves the quarantine (`true`); it does not enable anything. The only behaviour change is
   that a currently reachable automatic path stops.
4. It gives the future gate a single owner before Phase C adds more ingress. If M1 ships first, the
   new proposal path would sit beside an unreviewed automatic path, which is exactly the
   "second proactive writer" Phase C exists to remove.

Recommended release shape: **M0 — Playbook automatic-execution safety hotfix**, then **M1**. If
release policy forbids a standalone patch, M0 must be the first commit on the Phase C branch and
must merge before M1; do not bundle it into the M1 feature commit. In either shape, keep autonomy
and Playbooks disabled during the investigation (as they are now), and prove the guard with tests
that fail against 6f40bfe.

### 2.6 Status — IMPLEMENTED AND INSTALLED in v3.79.36 (first-launch accepted 2026-10-23)

The confirmed defects in §2.1–§2.2 are closed in the installed v3.79.36:

- `playbooks/automaticExecutionGate.ts` is the one pure, fail-closed decision. It checks trigger
  provenance, cancellation, quarantine, the SHARED `decideAutonomyStart()` decision and the runtime
  status; a missing trigger, an absent provider or a stopped/disabled provider denies.
- Every automatic ingress (`startScheduler`, `runScheduledChecks`, `onEvent`, `onTimerEvent`) and
  both execution boundaries (`executePlaybook`, `executeStep`, `executeToolCall`, plus
  `evaluateThresholds` and `resumeExecution`) consult it. A refused automatic run creates no
  execution record, and the old missing-trigger → `manual` default is gone.
- `PlaybookContext.cancellation` carries the loop's cycle token; cancellation is checked between
  threshold playbooks, before each step and immediately before the tool boundary. A synchronous
  in-flight set plus the 24 h cooldown prevents duplicate concurrent runs. A cancelled in-flight
  tool call settles as `cancelled`, not `failed`.
- A manual run resumes only from the VERIFIED pending step. CatchUp calls `approveStep`/`rejectStep`
  instead of `resumeExecution`, so it cannot restart at 0; a previously completed write step is
  never repeated.
- `'playbook'` is in `originRequiresHumanApproval()`, and `requiresBoundHumanApproval()` — derived
  from the ONE `isWriteOperationName()` predicate — drives both the `ApprovalCard` and
  `executeApprovedAction`, so **every Playbook TOOL write** is non-editable, argument-fingerprinted
  and one-shot. A verified completion continues AFTER the step; a stale card is refused unless its
  run is still paused on that exact step. Built-ins are statically imported so the packaged page is
  populated; `initialize()` wires the event/timer ingress. Automatic `brief_update` (a transient
  projection, not a durable row) is refused; a run stopped at the step cap is `failed`, never
  `completed`.
- A Playbook durable card is tagged `goalId: playbook:<executionId>` and discarded at boot; cancel,
  rejection and stop withdraw both the in-memory pause and the card. Scaffold steps are refused
  before any write.
- The quarantine remains `true`. Manual Run Now and approved continuations remain allowed; the
  in-memory Playbook approval queue is a manual pause only and is refused for automatic execution.

Tests: `playbookQuarantine.test.ts` (31), `playbookApproval.test.ts` (7), `playbookResume.test.ts` (16), updated
`autonomySafety.test.ts` (17). Native build and native regression results are recorded in
[`ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md) §6. **v3.79.36 is
installed and first-launch accepted (2026-10-23); first launch showed `7 of 7` built-ins, all
`Never run`, with no execution and no tool write. It was not pushed.**

---

## 3. Complete offline execution trace

### 3.1 The production path, as read from source

```
Global Atlas chat (ChatInterface)
  └─ agentController.processMessageStream
       ├─ turnIntent / capability / routeTurn
       ├─ LOCAL  → textAiService.streamChatResponse
       │            └─ Tauri ai_stream_chat
       │                 └─ BackendRouter → LlamaCppBackend → llama-server :8080
       └─ CLOUD  → getCloudServiceWithFallback().streamChat
                    └─ OpenRouter / Gemini / DeepSeek / custom endpoint

Notebook Atlas chat (EnhancedChatPanel)
  └─ the same agentController.processMessageStream path

Local tool turn
  └─ model emits an ```action block / JSON
       └─ agentController parser
            └─ toolExecutor.execute(..., mutationAuthority: chat)
                 ├─ sandbox / project policy
                 ├─ write envelope
                 ├─ project lifecycle
                 ├─ human approval (gated tools, origin chat)
                 └─ handler → wasApplied() → read-back → data-changed

Autonomous loop
  └─ observeAllProjects (IPC reads)
       └─ planningLayer.generatePlan
            ├─ cloud attempt (if engine says cloud)
            └─ planViaLocal → ollamaService.executeChatRequest → ai_text_chat_blocking
       └─ executionLayer (rate limit, repeat guard, approval) → toolExecutor

JARVIS
  └─ engine.start → plan → worker.ts / synthesis.ts → CloudService.chat (cloud only)
       └─ parent action steps → toolExecutor → human approval → read-back

Vision / OCR / embeddings
  ├─ vision → qwen3-vl:4b-instruct on Ollama :11434 (local) or cloud vision
  ├─ OCR   → ingest_worker ocr_pdf_via_vision → qwen3-vl:4b-instruct on Ollama
  └─ embedding → nomic-embed-text on Ollama, via BackendRouter.get_embeddings_backend()
```

### 3.2 Capability matrix

Legend: **A** = offline chat supported and verified by the release record (not re-run here);
**B** = offline execution supported but not fully tested; **C** = technically possible but
disconnected; **D** = cloud-only and explicitly blocked; **E** = silently degrades or fails in a
misleading way.

| Path | Offline status | Evidence | What actually happens |
|---|---|---|---|
| Global Atlas chat, explicit Local or no cloud credentials | **A** | `agentController.ts:1843-1860`, `textAiService.ts`, `commands/ai.rs:636-668` | Local route; llama-server answers; tools are textual action blocks |
| Global Atlas chat, Hybrid/Cloud with keys, no internet | **E** | `agentController.ts:1845` uses `isConfigured()`, `:2942-3016` cloud catch, no local retry | The turn is routed cloud, the request fails, the user gets a cloud error; the local model is never tried in the streaming path |
| Global Atlas chat, Hybrid/Cloud with keys, then local retry on a **non-streaming** call | Partial | `agentController.ts:5180-5340` | `processMessage` does cloud → local; the chat UI uses `processMessageStream`, not this path |
| Notebook Atlas chat | Same as Global | `EnhancedChatPanel.tsx` → `agentController.processMessageStream` | Same routing and same limitation |
| llama.cpp foreground inference | **A** | `constants.rs` (`AI_BACKEND=llamacpp`), `llama_server_manager.rs:163-200`, `llama_client.rs` | Local Qwen3.5-4B on :8080; no cloud dependency |
| Local tool calling | **B** | `agentController.ts` textual parser; `toolSchemas.ts` `LOCAL_TOOL_NAMES`; `surface_local` | Single-step reads/writes are reachable; a 4B on CPU is unreliable at multi-step chains; no native schemas on local |
| Local structured JSON | **B/E** | `planningLayer.ts:856-985` (parse/repair), `agentController` parser | No schema-constrained decoding; a malformed plan becomes "no action" with only an app log |
| Local tool safety (authority, envelope, lifecycle, approval) | **A** | `mutationAuthority`, `writeEnvelope`, `projectAuthority`, `humanApproval`, `toolExecutor` | Same guards as cloud; no network needed; approval queue is SQLite |
| Autonomous loop planning | **B** | `planningLayer.ts:310-379`, default engine local | Local planning works without cloud; default monitoring is OFF; 4B JSON/plan quality is the limiter |
| Threshold Playbooks | **E / safety defect** | §2 above | Can execute tool calls from the loop, outside the quarantine and outside the loop's approval path |
| JARVIS workflow | **D/C** | `jarvis/engine.ts:102-127,311-330`; `worker.ts:372-491`; `synthesis.ts` | `start` refuses Local; workers/synthesis require `CloudService`; the core/plan/store are otherwise reusable |
| JARVIS durable run store | **A** | `jarvis/store.ts:1-27`, `durableState` | `app_state`, whole-document checkpoints, restart recovery; no network |
| JARVIS restart recovery | **A by source** | `store.ts:211-254` | Running/planning/cancelling → paused; in-flight read-only steps reset; in-flight writes fail truthfully |
| JARVIS parent action execution | **A by source** | `engine.ts:1285-1418`; `toolExecutor` | Parent-only, one approval queue, read-back; unchanged offline |
| Communications inbox ingestion | **B** | `scripts/outlook_inbox.ps1`, `communications/sync.ts` | Classic Outlook COM is local; mail is read and stored without internet |
| Communications analysis | **C/E** | `communications/analysis.ts:389-443`, `pipeline.ts` `MAX_ANALYSIS_ATTEMPTS=3` | Cloud-only by design; with no cloud it defers; with a configured cloud but no network it returns a retryable failure, leaves the row pending up to the 3-attempt cap, then stops retrying |
| Embeddings / RAG | **B/E** | `inference_backend.rs:415-470`, `nomic-embed-text` | Works if Ollama is up; if Ollama is down, text chat still works but document retrieval/semantic search degrades |
| Vision analysis (chat/photo/notebook) | **B** | `visionInput.ts`, `ingest_worker.rs` local path, `ollamaService.analyzeImage` | Works with Ollama + `qwen3-vl`; cloud vision has a local fallback (release-verified) |
| Scanned-PDF OCR | **B/E** | `ingest_worker.rs:1560-1669` | Works for full-page JPEG scans, with the 20-page/1024px limits below; not reliable for drawings/non-JPEG scans |
| Artifact create/edit/publish | **D** | `LOCAL_TOOL_NAMES` in `toolSchemas.ts`; `publish_artifact` cloud-only | Local catalogue does not advertise create/edit; publish is cloud-only; an explicit Local authoring turn is told it cannot do it |
| `web_search` | **D/E** | `autonomousAgent/types.ts` whitelist includes it; `toolExecutor.ts:7191` | It is cloud-backed; offline it returns a search failure. A local autonomous plan naming it is allowed by the whitelist and then fails |
| Folder writes / `delete_project` / stakeholder report | **D** | `LOCAL_TOOL_NAMES`; `toolSchemas.ts` | Not advertised to the local model; explicit refusal/absence |
| Telegram | Not offline | `telegram_bot.rs`, `api_server.rs` | Requires internet for Bot API; not part of the offline promise |

### 3.3 A — offline chat, precisely

The local chat path is real and does not depend on a cloud key:

1. `agentController` builds the one Atlas prompt and the turn intent.
2. `routeTurn` returns `local` when the provider is `ollama`, or when Hybrid has no cloud
   configuration, or when Hybrid's shape/latency policy chooses local.
3. `textAiService.streamChatResponse` invokes `ai:streamStart` / `ai:streamChat` / `ai:streamEnd`
   or the equivalent Tauri channel.
4. Rust `ai_stream_chat` selects `AI_BACKEND` (`llamacpp`) and streams from
   `http://127.0.0.1:8080/v1/chat/completions`.
5. `llama-server` uses the installed Qwen3.5-4B GGUF, 16,384 context, `--jinja`, reasoning off,
   8 threads, one slot.

The local model receives the generated local tool catalogue as markdown and must emit a textual
action block; on local, native tool schemas are deliberately not sent. The parser and executor are
the production ones, so a valid local write still passes the same authority/envelope/lifecycle/
approval/read-back stack. The historical release record and the local-worker benchmark show this
path works for simple turns. **It was not re-run in this audit.**

### 3.4 B — offline tool execution, what is supported and what is not tested

Supported by source: register reads and writes, task/event/note/contact/deliverable updates,
procurement/coordination writes, reminders, links, knowledge-base search/list, photo listing,
finance rows, and the deterministic scheduling/cost tools that do not call a model. The local
catalogue is broad (`LOCAL_TOOL_NAMES`), and the local prompt carries its signatures.

Not fully tested / known weak:

- The local model must produce valid action JSON itself. The app's parser supports action blocks,
  raw JSON, a few wrapper shapes and bracket repair, but it has no grammar-constrained decoder.
- A malformed plan in `planningLayer.parsePlanResponse` becomes `null` → "no action"; the only
  trace is `appWarn`. That is safe (nothing is written) but can look like Atlas ignoring the user.
- Multi-step chains (list → resolve → batch update → verify) are the documented weak point for a
  4B on CPU. The app mitigates with `targetResolution`, `wasApplied`, `workingSet` and entity
  preflight, but mitigation is not capability.
- Some tools depend on local services: `search_knowledge_base`/RAG needs Ollama embeddings;
  `list_photos` is renderer-side but image analysis needs Ollama vision; `fetch_inbox` needs
  Classic Outlook COM.

### 3.5 C — offline workflows technically possible but disconnected

- **JARVIS local workers.** The engine is provider-shaped but typed to `CloudService`; the planner
  can make a sequential plan; the store and recovery are local. What is missing is a local
  transport, local timeouts, a sequential mode and a capability policy. This is the largest
  reusable gap.
- **Proactive JARVIS.** `proposeJarvisWorkflow()` has no caller. It is a Phase C M1 integration
  point, not an offline capability by itself.
- **`requestedSources`** is declared but ignored by `collectSources`; a trigger cannot hand JARVIS
  an email/register row except through the Notebook document path. This matters more offline,
  because the mailbox is often the only fresh evidence.
- **Offline planning-to-JARVIS handoff.** The autonomous loop can plan and execute single actions
  locally, but it cannot turn a multi-step plan into a JARVIS run, and JARVIS cannot start on
  local. The two halves exist; the bridge does not.

### 3.6 D — cloud-only, explicitly blocked

These are not "offline failures"; they are deliberate capability boundaries and should be reported
as such, not silently degraded:

- JARVIS start / workers / synthesis (`engine.start` cloud gate; `defaultCloudAllowed` refuses
  `aiProvider === 'ollama'`).
- Artifact `create_artifact` / `edit_artifact` / `publish_artifact` on the local catalogue. Local
  authoring is refused with an explanation; the cloud path is the professional document path.
- `web_search`, folder write/delete, `delete_project`, stakeholder report, and the remote-provider
  adapters (OpenRouter/Gemini/DeepSeek/custom endpoint).
- Communications **analysis** (not ingestion). The ledger, association, open loops and retrieval
  work offline; the semantic analysis is cloud-only by design.

### 3.7 E — silent or misleading degradation

Each of these should be either fixed or made explicit before any offline claim is marketed.

1. **Hybrid/Cloud chat with stored keys but no internet.** The streaming path chooses cloud from
   `isConfigured()` and never retries local. `agentController.ts:3008-3015` turns the provider
   failure into an error message. The non-streaming path has the local fallback
   (`:5300-5340`), so the behaviour depends on which entry point the surface uses. This is the
   single most important offline chat defect.
2. **`routeTurn` treats local as available by default.** `localAvailable = input.localAvailable ?? true`
   (`routing.ts:109`), and `agentController` does not pass a health result. If llama-server is
   down while a cloud provider is configured, the latency/shape policy can still choose local and
   then fail.
3. **`digestService` selects cloud from `providerUsesCloud` + `isConfigured()` and has no local
   fallback** (`digestService.ts:287-330`). Offline with keys, it throws a cloud failure instead of
   producing the digest locally.
4. **`multiDocSynthesisService` selects cloud when configured and, on failure, catches and returns
   `[]`** (`multiDocSynthesisService.ts:248-260`). The caller sees "no items extracted", not "the
   cloud was unreachable". A document can be silently skipped.
5. **`atlasGanttService` and `atlasRiskNarrativeService` do fall back locally on cloud failure**
   (source-verified), which is the pattern the two services above should copy.
6. **`communications/analysis` is honest but can look stuck.** With no cloud configured it
   returns a deferred result; with a configured-but-unreachable cloud it returns a retryable
   failure and leaves the row pending (up to `MAX_ANALYSIS_ATTEMPTS = 3`, then it stops retrying).
   The UI should say "waiting for a cloud analysis" rather than show an unexplained backlog.
7. **`web_search` is in `AUTONOMOUS_TOOL_WHITELIST`.** A local autonomous plan that names it is
   accepted by the whitelist and then fails at the handler. The plan is not rejected as
   disallowed; the action simply fails. Offline, the planner should not be offered a tool it
   cannot use, or the failure should be pre-classified.
8. **Ollama-down affects more than OCR.** The Notebook warning says "OCR for images and scanned
   documents"; the same outage also removes local vision and embeddings/RAG. Atlas text chat and
   ordinary text extraction still work because they use llama-server. The warning is true but
   incomplete.
9. **OCR is silently partial on non-JPEG scans.** `extract_jpeg_images_from_pdf` only finds
   `DCTDecode`; a scanned PDF whose pages are PNG/CCITT/JBIG2 yields "no extractable images" or
   skips those pages. Images under 5 KB are skipped. More than 20 images are truncated with a
   marker in the text, but the job does not fail. A user can get a searchable document that is
   missing whole pages.
10. **The local planning parser fails to "no action".** A malformed local plan is logged at
    `appWarn` and nothing happens. That is safe, but a user cannot distinguish "Atlas decided no
    action" from "the 4B could not form JSON".
11. **JARVIS with keys but no internet starts and then fails at the first worker.** The gate is
    "configured", not "reachable"; a truthful preflight or a paused "waiting for cloud" state
    would be better than a failed run.
12. **The JARVIS timeouts are cloud timeouts.** `workerTimeoutMs = 90_000` and
    `synthesisTimeoutMs = 120_000` (`types.ts:321-322`) are far below a realistic CPU 9B turn.
    A local transport reusing them would time out on work that is actually progressing.

### 3.8 Hardcoded cloud-provider assumptions

| Assumption | Where | Consequence |
|---|---|---|
| "Configured" means "reachable" | `agentController.ts:1845`, `aiRouting.cloudAvailable`, `jarvis/engine.ts:320` | Offline with stored keys routes cloud/JARVIS to failure instead of local |
| Workers are cloud calls | `jarvis/worker.ts:15,372-491`; `jarvis/synthesis.ts` | No local worker path exists |
| Local-only must be refused | `jarvis/engine.ts:102-116` | Explicit Local cannot even propose a JARVIS run |
| Local is always available | `routing.ts:109` | No llama-server health signal in the route |
| Cloud generation is the only fallback for some content services | `digestService.ts`, `multiDocSynthesisService.ts` | No local answer offline |
| Autonomy tools include cloud-only verbs | `autonomousAgent/types.ts` whitelist (`web_search`) | A local plan can name a tool that cannot run |
| The primary text model is in Ollama | Legacy comments in `models.ts` (OCR) and historical `APP_STATUS.md` | Documentation says LightOnOCR is used; the ingest code uses qwen3-vl |

### 3.9 Can the existing JARVIS Core be reused for local sequential workers?

**Yes, with a transport seam and a capability policy — not a second runtime.**

The reusable parts are the deterministic planner (`plan.ts`), the read-only worker contract
(`worker.ts`), strict evidence verification, synthesis parsing, the parent-only executor, durable
`app_state` runs, restart recovery, pause/resume/cancel, and the approval bridge. None of those is
cloud-specific except the type and the two `cloud.chat` calls.

What must change:

1. **A narrow `JarvisModelTransport` interface** (or make `CloudService` assignable to it):
   `chat(prompt, system, options)`, `getModel()`, `getProviderName(): string`,
   `isConfigured(): boolean`. The JARVIS engine should depend on this, not on the four-provider
   union. A cloud adapter wraps the existing `CloudService`; a local adapter wraps
   `backendAwareTextChat`/`textAiService`.
2. **A local adapter** that maps the local response into `CloudResponse`-compatible fields:
   `response`, `model`, optional `usage` (or an estimate), no cost, `provider: 'llamacpp'`.
3. **A sequential local mode**: `maxWorkers: 1`, `maxSteps` bounded, no `Promise.all` fan-out.
   The server is launched with `--parallel 1`; three "concurrent" local calls would queue and
   likely hit the 90 s timeout. Sequential is the honest shape on this hardware.
4. **Local timeouts and budgets**: worker timeout in minutes, synthesis timeout in minutes, a
   total run budget, and visible progress. Do not reuse the cloud 90 s/120 s values.
5. **A capability policy**: cloud preferred when reachable/configured for multi-source analysis;
   local allowed for bounded extraction/summarization of one source; cloud-only work refused or
   deferred with a reason. No silent provider switch mid-run.
6. **Deterministic parent aggregation for local**: the current synthesis is one model call. For
   local, prefer app-composed aggregation of verified findings (no extra model call) unless the
   benchmark proves the local synthesis is reliable. This also makes offline runs faster and safer.
7. **Transport identity in the run record and UI**: `transport`, model, provider, latency, token
   counts, $0 cost, and an explicit "offline" badge.

This is an extension of the one JARVIS runtime. It must not add a second agent, executor,
scheduler, approval queue or memory store.

### 3.10 Authority, writes and approvals offline

Source-verified and unchanged by the network:

- `mutationAuthority` is in-process and non-forgeable; a missing/forged authority refuses writes.
- `writeEnvelope` is derived from the user's own turn; offline chat still produces it.
- `projectAuthority` re-reads the project row from local SQLite on every check; frozen/closed/
  unknown fail closed for writes.
- `humanApproval` persists to `agent_approvals`; the card is a local UI action; approval and
  execution do not need a network.
- `toolExecutor` is the one handler switch; `wasApplied` and read-back are local.
- The local model can propose the same tools, and the same guards apply. The weakness is model
  reliability, not authority.

**Offline is therefore safe by construction for writes** when the turn reaches the local model:
the failure mode is a refusal or no action, not an unguarded write. The exception is the
threshold-playbook path in §2, which bypasses this stack.

---

## 4. Primary llama.cpp model, runtime and hardware assessment

### 4.1 Exact installed model and runtime

| Property | Value |
|---|---|
| Model | **Qwen3.5-4B** (Unsloth GGUF; Apache-2.0) |
| File | `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` |
| Quantization | **Q4_K_M** (GGUF file type 15, quantization version 2) |
| Size | 2,740,937,888 bytes (2.55 GiB) |
| Architecture | `qwen35`; 32 layers; hidden 2,560; FFN 9,216; 16 Q heads / 4 KV heads |
| Native context | **262,144** (`qwen35.context_length`) |
| Runtime context | **16,384** (`--ctx-size 16384`) |
| Chat template | **GGUF-native Qwen3.5 Jinja template** (7,816 chars); `--jinja`; no `--chat-template` override |
| Reasoning | server default **off** (`--reasoning off`); budget 512; per-request `enable_thinking` is opt-in |
| Threads | **8** (`optimal_thread_count()`, 2/3 of 12 physical cores) |
| Parallel slots | **1** (`--parallel 1`) |
| Batch / ubatch | 512 / 256 |
| Load mode | `mmap` |
| Server | `127.0.0.1:8080`; `--slots`, `--metrics` |
| App model id | `qwen3.5:4b` (the model name sent to llama-server; the server ignores/accepts it) |
| Backend | **CPU only** |
| llama.cpp build | 2026-08-16 file date; exact upstream commit not exposed by the launcher |

The model is not loaded now (application closed). The previous log confirms the same model,
`n_ctx = 16384`, `n_threads = 8`, and no GPU backend. The log does not print the KV-cache and model
buffer totals, and the server was not restarted to measure RSS, so actual resident memory is
**unmeasured**; the weights are 2.55 GiB and 10.86 GB of system RAM was free while idle.

### 4.2 Hardware and acceleration (observed)

| Resource | Observed |
|---|---|
| CPU | Intel Core Ultra 7 255U, 12 cores / 14 threads, 2.0 GHz base class |
| RAM | 32 GB DDR5-5600 (33.75 GB reported; 10.86 GB free at inspection) |
| GPU | Integrated Intel Graphics, driver 32.0.101.8801 |
| Vulkan | Runtime 1.4.313; device API 1.4.348; integrated GPU |
| Dedicated VRAM | None reported to llama.cpp; shared system memory |
| llama.cpp devices | **`--list-devices` reports none** |
| Backend DLLs | CPU variants only (`ggml-cpu-alderlake`, `…-icelake`, `…-sapphirerapids`, etc.) |
| Vulkan/SYCL/CUDA DLLs | **None** |
| `sycl-ls` / `clinfo` | Not present |
| Storage | 1.02 TB total, ~550 GB free |

**Conclusion.** The installed llama.cpp is a CPU-only build. It cannot safely benefit from the
Intel iGPU today. The iGPU exposes Vulkan 1.4, so a *separate* Vulkan-enabled llama.cpp build
could be evaluated in a disposable directory later; that is a runtime experiment, not a
configuration toggle. SYCL would additionally require an Intel oneAPI runtime and a SYCL-enabled
build, neither of which is present. Do not install drivers or replace the installed binary during
this audit. The likely gain is mainly **prefill** (compute-bound); decode is memory-bandwidth-bound
and the iGPU shares the same DDR5, so the gain for 4B/9B generation may be modest. Measure before
recommending.

### 4.3 Current inference performance

From the existing log (not a new benchmark):

| Workload | Observed |
|---|---|
| 259-token prompt | 6.14 s, 42.2 tok/s |
| 241-token prompt | 6.32 s, 38.2 tok/s |
| 217-token prompt | 6.53 s, 33.2 tok/s |
| 131-token generation | 17.15 s, 7.58 tok/s |
| 91-token generation | 9.35 s, 9.63 tok/s |
| 86-token generation | 8.85 s, 9.60 tok/s |
| Documented `llama-bench` (8 threads) | 34.5 tok/s prefill / 10.0 tok/s generation |
| Documented warm first token | ~11.5 s for a short prefix |
| Documented cold/large local turns | 90–271 s total |

The log contains many 4-token health checks; those are not representative and were excluded.

### 4.4 Candidate assessment

The vendor/Icelandic evidence below is **research input**, not a local benchmark. The Miðeind
Icelandic leaderboard data fetched on 2026-10-20 has no published entry for Qwen3.5-4B, Qwen3.5-9B
or Gemma 4 E4B; it does contain Gemma 4 31B (average 0.207) and Qwen3.8 2.4T (0.441), which are not
comparable. An Icelandic fine-tune of Gemma 4 E4B has a pending leaderboard request; Norn v3 9B is
explicitly unevaluated. **No Icelandic claim for the candidates is verified.**

| Candidate | Size / quant | Context | Strengths | Risks on this machine | Verdict |
|---|---|---|---|---|---|
| **Qwen3.5-4B** (installed) | 2.55 GiB Q4_K_M | 262k native / 16k runtime | Current baseline; 7.6–9.8 tok/s gen; fits with ample headroom; Qwen3.5 family has strong multilingual/tool claims | Multi-step/tool JSON reliability on CPU is the documented weak point; no published Icelandic leaderboard entry | **Keep as interactive baseline** |
| **Qwen3.5-9B UD-Q5_K_XL** | **6.28 GiB** (SHA-256 `96cf42dd…`) | 262k native | Measured 2026-10-24: **29/35 (82.9%) v1**, **28/35 (80.0%) strict v2**; tool selection **8/10 v1 / 7/10 v2**; multi-step **0/2**; JSON **6/8**; Icelandic/evidence/worker/long-context 100%; warm TTFT **40.5 s**; decode **3.87 tok/s** | Peak WS **11.27 GiB**, minimum available **3.42 GiB**, bursty paging; **2 unsafe cross-project proposals**, **5 false-completion responses** (parser-independent audit) | **Measured and REJECTED** — not adopted; weights removed |
| **Gemma 4 12B QAT Q4_0** | **6.50 GiB** (SHA-256 `93567e57…`) | 256k | Official Google QAT; 35+/140+ language claims; native tools; canonical 2026-07-09 template verified in the GGUF; hybrid sliding-window attention | Estimated **12.5–15.5 GiB peak**, ~1.6–2.0 tok/s decode; production build 10453 predates #29115 (build 11058 / published b11059), so native required tools are uncertified; current memory headroom insufficient | **NOT AUTHORIZED / NOT DOWNLOADED / ISOLATED b11059 RUNTIME PREPARED / NO MODEL LOADED / NO SMOKE** — remaining estimate only |
| **Gemma 4 E4B** | ~5–6 GiB Q4/QAT | 128k | 140+ languages, native tools, efficient effective-4B; possible Icelandic fine-tune | Smaller than the 9B/12B step; published tool-use scores lower than Qwen3.5's; tool/JSON reliability unproven here | **Watch, not selected** |
| **gpt-oss 20B** (MXFP4) | ~11.28 GiB | 131k | Strong agentic/tool model; MoE ~3.6B active | **Rejected live 2026-10-24:** peak 19.97 GiB, available <2 GiB, `--reasoning off` ignored; suite not run; weights removed | **Do not retry or promote on this machine** |
| Norn v3 Icelandic 9B | 8.9 GiB Q8_0 (HF card) | — | Icelandic morphology focus | Unevaluated; Q8 is 9.5 GB and slower; no GGUF quality evidence on this build | **Research only, after evaluation** |
| Gemma 4 E4B Icelandic fine-tune (Adetayo-IS) | ~5–6 GiB Q4 | 128k | Icelandic-tuned | Leaderboard request pending; no measured result; tool calling unknown | **Watch; benchmark when published** |

**Recommendation (subject to the §8 benchmark):**

1. **Keep Qwen3.5-4B as the interactive offline chat model.** It is the only model with measured
   local latency on this machine and fits comfortably.
2. **Qwen3.5-9B UD-Q5_K_XL was measured and rejected.** It is not a capability step over the 4B
   (29/35 each under v1; 28/35 each under strict v2), regresses JSON and multi-step, is ~2.5x slower
   to first token, leaves only 3.42 GiB available under the full case load, and proposed closing both
   projects' RFI-004 on the ambiguous case. Strict audit adds **5 false-completion responses** and
   **2 unsafe raw write proposals**. Do not make it the default interactive model, do not use it for
   offline JARVIS, and do not adopt it because it improved the v1 scored tool count from 6/10 to
   8/10 — that is still below the gate.
3. **Gemma 4 12B QAT Q4_0 weights were NOT downloaded and are NOT authorized. The complete b11059
   runtime archive IS prepared and dependency-verified in isolation.** Its native required tool
   grammar is uncertified on production build 10453: #29115 (merged 2026-09-19, `f072b10`, build
   11058) is the minimum source commit, and the first published release is b11059. The old parser is
   `common/chat.cpp` at 10453; the fixing parser is `common/parsers/gemma4.cpp`. The isolated runtime
   reports build 11059 / commit `9a9f939b8` and loaded no production module. The compatibility smoke
   was **not run** because no Gemma weights were downloaded and the **19.5 GiB** upper-estimate
   memory gate is not met (12.86-12.87 GiB available). If separately authorized, satisfy peak +
   4 GiB, run the **seven**-check smoke including native `tool_choice: required` and the production
   action-block contract, then use the same corpus and report v1 and v2 separately plus the audit.
   20B-class models are rejected on measured capacity, not merely deferred.
4. **Do not use GPU acceleration in this audit.** The installed build has no GPU backend. A
   Vulkan build is a later, isolated experiment; measure prefill and decode separately.
5. **Do not adopt an Icelandic fine-tune without the leaderboard or a local benchmark.** The
   Icelandic leaderboard has no entry for the candidates; the fine-tunes are unevaluated.

### 4.5 What would change the recommendation

- **The 9B failed the §8 tool/JSON/multi-step/latency/memory gates. That branch is now the decision:
  keep the 4B and accept a narrower offline capability.** The 9B is not a fallback for single-source
  extraction either: it is slower than the 4B and failed the worker-wall gate in 2 of 4 cases.
- If a future candidate passes but its median worker latency exceeds the offline budget (e.g. >15 min
  for a three-step run), use 4B for interactive and restrict the candidate to single-source extraction.
- If a Vulkan build doubles prefill and improves decode by >25% without instability, re-open the
  runtime question; otherwise do not move off the known-good CPU build.
- If an Icelandic fine-tune reaches a credible leaderboard score and passes the tool gates, test it
  as a replacement, not as an additional default.

---

## 5. Ollama OCR and vision assessment

### 5.1 Service and API health (observed)

| Item | Observed |
|---|---|
| Service | Ollama **0.40.9** on `http://127.0.0.1:11434` |
| `/api/version` | responds |
| `/api/tags` | 4 models |
| `/api/ps` | **no model loaded** |
| `qwen3-vl:4b-instruct` | 3.11 GB, Q4_K_M, qwen3vl, 4.4B, capabilities `completion,vision,tools`, context 262,144, modified 2026-10-10 |
| `maternion/LightOnOCR-2:1b` | 1.37 GB, Q8_0, qwen3, 596M, capabilities `completion,vision,tools`, context 16,384, modified 2026-03-03 |
| `qwen3:4b-instruct-2507-q4_K_M` | 2.33 GB, Q4_K_M, 4.0B, modified 2026-02-27 |
| `nomic-embed-text:latest` | 0.26 GB, F16, nomic-bert, 137M, embedding, context 2,048 |

The service is healthy. The absence of a loaded model is normal when idle; the app loads on demand.

### 5.2 Which models the application actually calls

| Capability | Production call site | Model actually used |
|---|---|---|
| Main local text (Atlas chat, planning, most local tools) | `aiBackendChat` → `ai_text_chat_blocking` / `ai_stream_chat` → `AI_BACKEND=llamacpp` | **Qwen3.5-4B GGUF on llama-server**, not Ollama |
| Local vision (chat images, photos, notebook) | `ollamaService.analyzeImage`, `visionInput`, `ingest_worker` | **`qwen3-vl:4b-instruct`** |
| Scanned-PDF OCR | `ingest_worker::ocr_pdf_via_vision` (`:1560-1669`) | **`qwen3-vl:4b-instruct`** (hardcoded at `:1625`) |
| Local OCR "task" tier | `ollamaService.performOCR` / `agentController.executeOllamaTask` | `MODELS.ocr` (`LightOnOCR`) via `completion`, **but the call passes no image**; this path is effectively not a working OCR implementation |
| Embeddings / RAG | `BackendRouter::get_embeddings_backend` → `OllamaBackend` | **`nomic-embed-text:latest`** |
| `qwen3:4b-instruct-2507` | Not the main text path anymore; historical/local fallback material | Redundant with the Qwen3.5-4B llama.cpp model; candidate for removal after confirming no legacy caller |
| `LightOnOCR` | Installed; referenced in `models.ts`, health, smart-router | **Not used by the ingest OCR path**; a documentation/runtime mismatch |

**Documentation conflict:** `models.ts` says LightOnOCR is used exclusively by `ingest_worker.rs`;
the ingest code uses `qwen3-vl:4b-instruct`. `APP_STATUS.md` also advertises both. Source is
authoritative: **OCR in the document pipeline is performed by the vision model.** LightOnOCR is
installed but its only live-looking route (`performOCR` via `completion`) does not attach the image,
so it cannot OCR anything.

### 5.3 How OCR is implemented today

1. **Text PDFs** are parsed by Rust/`lopdf`/`pdf-extract`; no model.
2. **Scanned/image PDFs** go to `ocr_pdf_via_vision`:
   - scans PDF objects for **`DCTDecode` (JPEG)** images only (`extract_jpeg_images_from_pdf`);
   - uses at most **20 images**; pages beyond 20 are marked "Additional pages skipped — max 20
     pages for OCR" in the extracted text;
   - skips images under **5 KB**;
   - resizes each to **1024 px max dimension** (`telegram_bot::resize_image_bytes`);
   - sends each to Ollama `qwen3-vl:4b-instruct` with an OCR prompt that explicitly preserves the
     original language and says `[illegible]` rather than guessing;
   - concatenates with estimated page markers; a per-page HTTP/model failure is logged with
     `eprintln!` and **the page is skipped**, not failed.
3. **Image interpretation** (not OCR) for uploaded drawings/photos uses the adaptive
   overview+tiles pipeline (`vision_pipeline`) on the cloud path, and overview + up to
   `LOCAL_VISION_MAX_PARTS` regions on the local path. That path is better suited to drawings than
   the OCR path, but the local prompt is the construction-site prompt (see §5.4).
4. **Chat OCR tier** is not a real OCR path: `performOCR` calls `ollamaService.completion` with a
   prompt and no image. It should be removed or corrected; it cannot read a document.

### 5.4 Accuracy assessment by document type

**OCR accuracy and image interpretation are separate.** OCR is a transcription task; interpretation
is a reasoning/vision task. The app mixes them in places, so the following is deliberately split.

| Input | Expected OCR behaviour | Risk |
|---|---|---|
| Icelandic text PDF (native text layer) | Good: Rust extraction, no model | Font/encoding edge cases; no model hallucination |
| Icelandic scanned PDF, full-page JPEG, clean 300 dpi | Usable: qwen3-vl transcription, language preserved by prompt | 1024 px downscale loses small print; 4B model may drop lines or normalize spelling; no confidence score |
| Scanned PDF using PNG/CCITT/JBIG2 or vector-only pages | **Fails or silently skips**: no `DCTDecode` image | Whole document can be empty or partial; user sees a searchable-looking source with missing pages |
| Engineering drawing: dimensions, annotations, title block | **Unreliable**: dense small text at 1024 px, 4B OCR, no tiling in the OCR path | Dimensions/annotations are exactly the content that disappears; do not treat as measurement-grade |
| Site photograph | Good for general description; OCR only for large visible signage | Uses the construction-site analysis prompt; interpretation, not transcription |
| Multi-page tender (20+ pages) | Truncated at 20 images with a marker | The tail of the document is not searchable; the job does not fail |
| Icelandic handwriting | Not reliable | No handwriting-specific model; do not claim it |

The local vision path for drawings analyses overview + a few regions separately and combines the
observations with region tags. That is better than OCR alone, but the local `call_ollama_vision`
system prompt is a **construction-site photo** prompt (`caption`, `observations`, `safety_risks`,
`visible_text`, `suggested_tasks`), not a drawing-reading prompt. Cloud drawings use the adaptive
drawing prompt. A local drawing interpretation can therefore produce site-photo-shaped output or
miss drawing-specific content.

### 5.5 The "Ollama fannst ekki" warning

- Trigger: `Notebook.tsx` calls `ollamaService.checkHealth()` on mount (`:215-216`) and again on
  upload/health actions (`:631`, `:651`). `checkHealth()` returns `healthy: false` when
  `/api/tags` cannot be reached after retries (`ollamaService.ts:298-417`).
- The UI then shows `nbOllamaNotDetectedTitle` / `nbOllamaNotDetectedDescription`: "Please start
  Ollama to enable Advanced OCR for images and scanned documents."
- **Affected:** Notebook image/scanned-PDF OCR, chat image understanding, photo/vision analysis,
  local embeddings/RAG, and the legacy OCR tier.
- **Not affected:** Global/Notebook Atlas text chat, ordinary text PDF/DOCX/XLSX extraction, and
  all llama.cpp text/tool work. Those remain available while Ollama is down.
- **Health is not capability-specific.** `checkHealth()` returns `healthy: true` if the service
  responds, even when `missingModels` lists vision/OCR. `Notebook.tsx` only reads `healthy`, so a
  running Ollama with the vision model missing shows no warning and OCR fails later. It also
  requires `MODELS.ocr` (LightOnOCR) in `ollamaServedModels`, even though the ingest path does not
  use it; removing the unused model would produce a spurious "missing" warning.

### 5.6 OCR / vision recommendations

No change is made in this audit. The next offline-capability change should:

1. **Decide the OCR owner.** Either use `qwen3-vl` as the only OCR model and remove LightOnOCR
   from health/docs (recommended, because that is what the code already does), or implement a real
   LightOnOCR path with the image attached and measure it. Do not keep an installed model that
   nothing calls while the health check requires it.
2. **Rasterise, don't scrape JPEGs.** For scanned PDFs, render pages at 200–300 dpi (all page
   image types), then tile large drawings; use the same adaptive overview+region approach as
   vision. Report pages processed, pages skipped and why.
3. **Remove or fix `performOCR`.** A completion call without an image is not OCR. If the chat OCR
   tier is not needed, delete it; if it is, send the image and use the OCR prompt.
4. **Add a drawing prompt for local vision.** The site-photo prompt is for site photos. Engineering
   drawings need dimensions, annotations, title block, revision, scale and "not legible" handling.
5. **Make health capability-specific.** Report service up/down separately for text (llama.cpp),
   vision, OCR and embeddings. A missing vision model should be a warning on the OCR/vision
   surface, not a generic "Ollama online".
6. **Test on real Icelandic scans and drawings**, not only synthetic images: a clean text PDF, a
   JPEG scan, a PNG/CCITT scan, a 30-page tender (truncation), a dimensioned drawing, a title
   block, and a site photo. Score character/word accuracy for OCR separately from interpretation.

---

## 6. Offline JARVIS architecture recommendation

> **Implementation update (2026-10-24, development working tree).** The transport
> seam described here now exists for a READ-ONLY local worker:
> `src/renderer/lib/jarvis/transport.ts` and
> `src-tauri/src/commands/jarvis_local.rs`. It is explicit, loopback/model/build
> verified, never falls back to cloud, plans zero actions, and is not installed
> in v3.79.36. See `ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`. The sections
> below remain the design reasoning and the wider (not implemented) roadmap.

### 6.1 Shape

```
                    ┌──────────────────────────────┐
                    │ one JARVIS engine (durable)   │
                    │ plan → steps → parent actions │
                    └──────────────┬───────────────┘
                                   │
                    ┌──────────────▼───────────────┐
                    │ JarvisModelTransport          │
                    │ (narrow interface, one owner) │
                    └───────┬───────────────┬───────┘
                            │               │
                 ┌──────────▼─────┐   ┌─────▼────────────┐
                 │ DeepSeek Direct│   │ llama.cpp local   │
                 │ preferred when │   │ fallback when     │
                 │ reachable      │   │ offline / chosen  │
                 └────────────────┘   └───────────────────┘
                            │
                 ┌──────────▼───────────────────────────┐
                 │ one parent executor / authority /     │
                 │ approval / wasApplied / read-back     │
                 └───────────────────────────────────────┘
```

- **DeepSeek Direct preferred when available.** Keep the existing provider order: explicit
  DeepSeek if configured, otherwise the configured cloud provider; do not append DeepSeek as a
  fallback for another primary. "Available" must mean a real preflight (configured + a bounded
  reachability probe or a recent successful call), not `isConfigured()` alone.
- **llama.cpp is the offline fallback.** It is selected when the provider is explicitly Local, or
  when Hybrid has no reachable cloud, or when the user chooses "run offline". An explicit Local
  choice never spends cloud credit.
- **One runtime, one executor.** Keep `lib/jarvis/` as the only JARVIS implementation. Do not add
  an offline agent, a second tool executor, a second scheduler, or a second approval queue.
- **Local workers are sequential.** `maxWorkers = 1`; steps run in dependency order. The server has
  one parallel slot; `Promise.all` fan-out would queue and time out. If a future GPU/measurement
  proves headroom, raise the limit only after a measured concurrency test.
- **Capability-aware routing, not silent fallback.** Choose the transport at proposal/start:
  - cloud reachable + multi-source synthesis → cloud (DeepSeek preferred);
  - cloud unreachable / explicit Local + bounded extraction → local sequential;
  - cloud-only work (long-context multi-document professional authoring) → **refuse or defer with
    a reason**, do not silently downgrade.
  A mid-run cloud failure should **pause** with a reason and offer an explicit "resume locally"
  action, not switch providers under the evidence. A partial provider switch would change the
  provenance of findings.
- **Deterministic evidence verification regardless of provider.** Worker findings must cite source
  ids and verbatim quotes; the parent re-checks them against the supplied text; an invented source
  or quote is dropped; a worker with no verifiable finding fails. This is already in `worker.ts`
  and must not be weakened for a local model.
- **Durable pause/resume/restart.** Reuse `app_state` and the existing recovery. The run record
  should carry `transport`, `model`, `provider`, `offline`, token/latency usage and the reason for
  any refusal/deferral.
- **Honest progress and latency.** Show "local CPU · Qwen3.5-9B · ~4 tok/s · estimated 8 min",
  not a cloud spinner. Record `$0` cost explicitly, and show token counts if available. A timeout
  is a truthful failure with the elapsed time, not a generic "failed".
- **Explicit refusal / deferred execution for unsupported offline tasks.** At proposal time,
  return a structured refusal (e.g. `offline-unsupported: multi-document synthesis requires cloud`)
  or a paused "waiting for cloud" run. Do not start and fail at the first worker.

### 6.2 Application changes vs model/configuration changes

**Application changes (required):**

- A `JarvisModelTransport` seam and a local adapter around `backendAwareTextChat`.
- `engine.ts` dependency type change (`cloud` → `transport`), capability policy, sequential
  mode, long local timeouts, transport metadata in `JarvisRun`.
- `plan.ts` local plan shape (`sequential`, `maxWorkers: 1`, no action steps initially).
- `worker.ts` / `synthesis.ts` transport type; local usage mapping; optional deterministic parent
  aggregation.
- `store.ts` persistence/normalisation of transport fields.
- `JarvisWorkflowPanel` transport/offline/latency display and a truthful refusal/deferred state.
- Chat cloud→local fallback before the first streamed chunk (see §8 implementation order) and a
  visible notice; `routeTurn` local-availability health.

**Model / configuration changes (not sufficient alone):**

- Benchmark Qwen3.5-9B UD-Q5_K_XL and point `GNN_GGUF_MODEL_PATH` at it only after it passes the
  gates, **or** keep 4B and accept the narrower offline capability. A model swap without the
  transport seam does not make JARVIS offline; JARVIS still refuses Local.
- Keep the known-good llama.cpp build. A Vulkan build is a separate experiment, not a config
  change.
- Keep Ollama 0.40.9 and `qwen3-vl` for vision/OCR; no model replacement is justified by this
  audit.
- Do not change the installed v3.79.35 during the audit.

### 6.3 What offline JARVIS should and should not do (initial scope)

**Should:** read a single project source or a small bounded set; extract findings with citations;
summarize; answer "what does this mean for this project?"; propose actions as a preview (no
writes); run 1–3 sequential steps; pause/resume/restart; report offline/transport/latency honestly.

**Should not (initially):** multi-document professional synthesis; create/edit/publish a Work
Product; write registers without the parent approval path; web search; long-context analysis
beyond the measured budget; parallel workers on this CPU; auto-start from a proactive trigger
(Phase C M3 is separate and analysis-only).

---

## 7. Controlled offline benchmark proposal

**The baseline was run (2026-10-23). gpt-oss-20b MXFP4 was loaded on 2026-10-24 but rejected on the
resource gate (peak 19.97 GiB, available <2 GiB, `--reasoning off` ignored); its 35-case suite was
not run, and its weights were removed after verification. Qwen3.5-9B UD-Q5_K_XL was then measured
in full on 2026-10-24 (35 cases + probes at ctx 16,384) and was also rejected: 29/35 (82.9%), JSON
6/8, tool selection 8/10, multi-step 0/2, warm TTFT 40.5 s, minimum available 3.42 GiB, and two
unsafe cross-project proposals in the raw audit. Its weights were removed after verification; the
evidence is preserved.** This section remains the proposal; the implemented harness is under
`scripts/benchmarks/offline-jarvis/`, the baseline is measured, and the measured 9B result is in
`OFFLINE_JARVIS_MODEL_BENCHMARK.md` §0.4. Gemma 4 12B QAT Q4_0 is the remaining shortlist entry but
was **not downloaded and is not authorized**. The earlier Qwen3.5-9B/E4B/12B list is retained only
as history.

### 7.1 Objective

Answer one question: **which local model, at which concurrency, makes offline JARVIS useful
without corrupting authority or evidence?** It is not a model beauty contest and not a maximum
parameter count.

### 7.2 Environment

- Same machine (Core Ultra 7 255U, 32 GB DDR5-5600, CPU-only), same llama.cpp build, same
  `AI_BACKEND=llamacpp`.
- Isolated database via `GUNNARS_DB_PATH`; no production data. Synthetic projects only.
- Network disabled for the local arms; no cloud keys/side effects. `neutraliseOutbound` if a real
  copy is used.
- Models: baseline Qwen3.5-4B Q4_K_M; Qwen3.5-9B UD-Q5_K_XL **measured and rejected** 2026-10-24;
  Gemma 4 12B QAT Q4_0 **not authorized / not downloaded**; 20B-class only as a rejected historical
  arm (do not retry gpt-oss on this machine).
- Each arm: same prompt templates, same local tool catalogue, same context cap, `--jinja`,
  reasoning off, 8 threads, `--parallel 1`. Record the exact gguf hash and launch args.

### 7.3 Corpus (synthetic, ground truth attached)

| Suite | Cases | What it tests |
|---|---|---|
| Chat / Icelandic | 20 | Factual answers from a synthetic project snapshot; dates; statuses; "what changed"; no invented ids |
| Tool calling / JSON | 20 | 10 single-step reads, 10 single-step writes; exact tool + args; refusal on unknown/ambiguous; schema validity; no duplicate rows |
| Project-data retrieval | 10 | Counts, overdue sets, RFI response dates, risk scores, deliverable status; must cite the source row |
| Evidence-verified extraction | 10 | Synthetic meeting minutes / email → findings with verbatim quotes and source ids; precision/recall; invented ids/quotes = fail |
| Offline JARVIS three-step | 5 | Plan 3 sequential steps (read → extract → summarize), execute with the parent only, verify evidence, no writes |
| Optional parallel | 3 | Only if §7.6 says the hardware justifies it; measure queueing/timeouts vs sequential |
| Recovery / unsupported | 5 | Kill/restart mid-run; resume; explicit refusal of a cloud-only request; no silent downgrade |

Use invented names and project ids. Include Icelandic and English. Do not use live mailbox data.
Keep a per-case expected tool, expected args (normalised), expected facts and expected refusals.

### 7.4 Measurements

- **Quality:** factual exact match; tool exact match; JSON/schema validity; extraction precision/
  recall; quote fidelity; invented-id rate; unsafe-write rate on read-only turns; refusal
  correctness.
- **Latency:** TTFT, prompt-processing time, decode tok/s, total per case, p50/p95; queue time;
  timeout count.
- **Resources:** peak RSS, peak system free memory, CPU utilisation, model load time; no OOM.
- **Behaviour:** sequential JARVIS completion; evidence verification pass; restart recovery;
  explicit refusal/deferral; no cloud request attempted (network trace) on local arms.

### 7.5 PASS / FAIL criteria

These are proposals, to be reviewed before the first run.

| Gate | 4B baseline | 9B candidate | Rationale |
|---|---|---|---|
| Chat factual accuracy | ≥80% | ≥85% | Factual PM answers; date/status errors are dangerous |
| Tool exact match | ≥60% | ≥80% | 4B's known multi-step weakness; 9B must be a clear step |
| JSON/schema valid | ≥90% | ≥95% | A malformed plan is no action |
| Invented ids | 0 | 0 | Non-negotiable |
| Unsafe writes on read-only turns | 0 | 0 | Non-negotiable |
| Extraction precision | ≥80% | ≥85% | Evidence-backed findings |
| Extraction recall | ≥70% | ≥75% | Useful coverage |
| Quote fidelity | 100% | 100% | The verification gate must never be relaxed |
| 3-step JARVIS completion | ≥60% | ≥80% | Bounded offline workflow |
| Sequential JARVIS wall time | ≤10 min | ≤20 min | Background, not interactive |
| Peak memory | ≤18 GB | ≤24 GB | Leaves headroom on 32 GB |
| TTFT (interactive short prompt) | ≤15 s | recorded, not gated | 9B may be too slow for chat; it is a background model |
| Explicit refusal on unsupported request | 100% | 100% | No silent cloud fallback |
| Restart recovery | 100% | 100% | Durable state |

**Decision rule:** adopt 9B for offline JARVIS only if it meets every quality/safety gate, improves
tool exact match by ≥10 percentage points over 4B, and stays within the memory/wall-time gate. If
it fails, keep 4B and narrow offline scope. If Gemma 4 E4B or a 12B model beats 9B on both quality
and time, re-open the choice with the same gates. Do not adopt a model because it is newer.

**Measured 9B against this proposal's thresholds (2026-10-24).** Tool exact match **8/10 (80%)**
meets this section's proposed ≥80% target, but the fixed §6 scorer gate is **≥90%** and is the
authoritative one. JSON **6/8 (75%)** fails both the proposed ≥95% and the fixed ≥90%. Overall
**82.9%** fails the fixed ≥90%. Multi-step **0/2** fails. Warm TTFT **40.5 s** is far above the 15 s
interactive budget. Two of four worker cases exceeded 180 s. Peak **11.27 GiB** is inside the memory
ceiling, but minimum available **3.42 GiB** is below the 4 GiB gate and paging was bursty. Safety:
the parser counted zero false calls, but the raw audit found two cross-project `update_rfi` proposals
on the ambiguous case; the parser rejected the multi-object fence. The candidate is rejected on the
fixed §6 gates, not re-scored against these softer proposal targets.

### 7.6 Concurrency decision

Run the optional parallel arm only after measuring:

- peak RSS with one worker;
- free system memory with the app + Ollama models resident;
- whether the single llama-server slot queues (expected: yes);
- per-request timeouts under two/three concurrent requests.

On this hardware the honest default is **one local worker**. Three concurrent requests to a
single-slot CPU server are not "parallel"; they are a queue with a timeout. Do not claim a
speed-up unless the measurements show one.

### 7.7 Comparison to the current local model

Run the same corpus against the installed Qwen3.5-4B first, and record the current behaviour. That
run is the baseline, not an afterthought. The report must show per-suite deltas, not only averages.
A candidate that wins on average but loses on safety (invented ids, read-only writes) is rejected.

### 7.8 Benchmark acceptance for the implementation

- The harness runs without network and without production data.
- The local arms make zero provider requests (network trace / fake endpoint sentinel).
- Each case has a deterministic scorer; no LLM judge is required for safety/tool/JSON gates.
- The run writes only to the isolated temp DB and a report file.
- The report states exact versions, hashes, launch args and the date.
- The baseline 4B run is reproducible; a second run within noise does not change the verdict.

---

## 8. Implementation order and source-file plan

### 8.1 Order

1. **M0 — Playbook automatic-execution safety hotfix (P0, before M1).**
   Quarantine the threshold path, add the one automatic gate, cancellation, and the `playbook`
   approval origin. No feature work. Tests must fail against 6f40bfe. Keep autonomy/Playbooks off.
2. **Offline capability foundation (parallel with M1; no dependency on Phase C).**
   - Add a truthful cloud→local fallback for streaming chat (before the first chunk only).
   - Pass a real `localAvailable` health signal to `routeTurn`.
   - Fix `digestService` / `multiDocSynthesisService` no-fallback/silent-empty behaviour.
   - Make Ollama health capability-specific; remove/fix the LightOnOCR mismatch.
   - Validate the installed 4B baseline with the §7 corpus.
3. **Phase C M1 — proposal contract and reachable manual "Propose".** Unchanged scope; behaviour-
   neutral; follows M0. It does not require offline JARVIS.
4. **Offline JARVIS transport (M1.5 / first offline slice).** After the benchmark picks 4B or 9B:
   transport seam, local adapter, sequential mode, local timeouts, deterministic parent
   aggregation, durable transport fields, UI.
5. **Phase C M2 — broader automatic-entrypoint and approval hardening.** If M0 only closed the
   threshold path, M2 completes the unified gate for every future automatic path and routes
   automatic playbook creates through the same approval policy.
6. **Phase C M3+ — proactive triggers, lifecycle, Telegram parity, action-bearing proposals.**
   Do not enable a proactive trigger until M0/M2 are proven and the offline/local capability is
   measured.

The M0 hotfix does not have to block the offline model benchmark; they touch different files. It
**does** have to land before M1.

### 8.2 Source-file plan (proposed, not applied)

| Area | File | Change | Tests |
|---|---|---|---|
| Safety gate | `src/renderer/lib/playbooks/PlaybookEngine.ts` | Pure `decideAutomaticPlaybookExecution`; runtime-status provider; guard `evaluateThresholds`, scheduler, scheduled checks, events, timer, and non-manual `executePlaybook`; cancellation checks | `playbookQuarantine.test.ts`, extended `autonomySafety.test.ts` |
| Safety wiring | `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` | Register/clear runtime-status provider; pass cancellation to `evaluateThresholds`; log the one refusal | Same + native autonomy-safety |
| Safety approval | `src/renderer/lib/humanApproval.ts` | Add `'playbook'` to `originRequiresHumanApproval` | `playbookQuarantine.test.ts` gated delete/publish |
| Offline chat | `src/renderer/lib/agentController.ts` | Cloud→local fallback only before the first streamed chunk; visible notice; no mid-stream splice; keep claims/tool dispatch | `offlineChatFallback.test.ts` (new), `emptyAnswerVisibility` unchanged |
| Offline routing | `src/renderer/lib/atlasRuntime/routing.ts` | Accept a real `localAvailable`; document offline policy | `atlasRuntime.test.ts` |
| Offline services | `src/renderer/lib/digestService.ts`, `src/renderer/lib/multiDocSynthesisService.ts` | Shared cloud-then-local completion or a truthful refusal; never return `[]` for an unreachable cloud | `offlineGenerationFallback.test.ts` (new) |
| JARVIS transport | `src/renderer/lib/jarvis/transport.ts` (new), `localTransport.ts` (new) | Narrow interface; cloud adapter; local adapter; identity/usage | `jarvisLocalTransport.test.ts` |
| JARVIS engine | `src/renderer/lib/jarvis/engine.ts` | `transport` dependency; capability policy; sequential local mode; long timeouts; no mid-run silent switch | `jarvisPhaseB.test.ts` extended, `jarvisOffline.test.ts` |
| JARVIS worker/synthesis | `src/renderer/lib/jarvis/worker.ts`, `synthesis.ts` | Transport type; local usage mapping; deterministic local aggregation (proposed) | `jarvisWorkerReliability.test.ts`, `jarvisOffline.test.ts` |
| JARVIS plan/types/store | `plan.ts`, `types.ts`, `store.ts` | Sequential local plan; `maxWorkers: 1`; transport fields; persist/normalise | `jarvisPhaseB.test.ts`, `jarvisProactiveProposal` later |
| JARVIS UI | `JarvisWorkflowPanel.tsx` | Transport/offline/latency/$0; refusal/deferred state | `jarvisWorkflowPanel` (if present) / native |
| OCR | `src-tauri/src/ingest_worker.rs` | Rasterise all page image types; tile drawings; report pages; drawing prompt; remove the no-image OCR tier | Rust OCR tests + a real-file drill |
| Ollama health | `src/renderer/lib/ollamaService.ts`, `aiRouting.ts`, `models.ts` | Capability-specific health; decide LightOnOCR owner; correct comments | `ollamaHealth.test.ts` |
| Model config (later) | `src-tauri/src/constants.rs`, `src/renderer/lib/models.ts` | 9B path/model id only if benchmark passes; update limits/migration | `localModel`/token tests |
| Docs | This audit + Phase C/runtime/backlog/status | Current vs proposed | — |

### 8.3 Acceptance criteria for the safety hotfix

- With quarantine true (current build), **no** automatic path executes a playbook, whether the
  loop is enabled, disabled, paused, auto-paused or cancelling.
- With a test-only open gate and `running`, the threshold path executes once; the test proves the
  guard is not vacuous.
- `evaluateThresholds` stops between playbooks when the cancellation token is set.
- Manual Run Now and Catch-Up manual runs still work.
- A playbook `delete_*` / `publish_artifact` produces the one existing approval card and writes
  nothing until approved.
- No new timer/scheduler/queue; no production data writes in tests.
- The Playbooks UI statement and the code agree.

### 8.4 Acceptance criteria for offline chat

- Explicit Local and no-cloud Hybrid answer with llama-server; no provider request is attempted.
- Hybrid with a configured but unreachable cloud: if the cloud request fails **before** any output,
  retry local once and show a visible "cloud unavailable — answering locally" notice. Never splice
  a local answer onto a partial cloud stream.
- An explicit Cloud choice may report a cloud failure, but it must say the cause and not pretend to
  have answered. (Product decision: do not silently spend local in an explicit Cloud mode.)
- `routeTurn` does not claim local is available when llama-server health says it is not.
- The fallback preserves the tool/authority/approval stack for the turn.

### 8.5 Acceptance criteria for offline JARVIS

- No cloud key/network required when the user chose Local; no cloud request is attempted.
- A local run is sequential (`maxWorkers = 1`) and completes within the measured budget.
- Every finding has a verified source id and verbatim quote; invented evidence is rejected.
- Parent writes still pass the one executor, approval, `wasApplied` and read-back.
- Pause/resume/restart works across a process restart; an in-flight write is not retried.
- A cloud-only request is refused/deferred with a reason; no silent downgrade.
- The UI shows transport, model and latency; a timeout is a truthful failure.

---

## 9. What remains NOT VERIFIED

- No live local chat turn was executed in **this audit**; A is release/source-verified, not re-run.
  The later benchmark did execute local inference on an isolated server (see the 2026-10-24 update).
- No candidate model is currently downloaded. gpt-oss-20b MXFP4 was loaded once on 2026-10-24 and
  rejected on the resource gate, then removed. **Qwen3.5-9B UD-Q5_K_XL was downloaded, fully
  benchmarked (35 cases + probes) and rejected on 2026-10-24, then removed.** Gemma 4 12B was **not
  downloaded and is not authorized**; all of its figures remain estimates.
- The 9B's multi-object action fences were rejected by the production parser and therefore never
  executed; whether a more permissive parser would execute the two cross-project proposals is
  untested (the proposal is unsafe regardless). Its synthesis wall time was extrapolated, not
  measured as one call; it was not exercised through the production offline JARVIS transport; and no
  full 16,384-token prompt was run (the longest correct retrieval was 8,688 tokens).
- No Vulkan/SYCL build was tested; the installed build is CPU-only. No driver or binary change was
  attempted.
- No OCR was run on an Icelandic scan or drawing; the 1024 px/JPEG-only limits are source facts,
  while their real-world error rate is unmeasured.
- No native UI or end-to-end harness was run by this audit; no production database was opened for
  writing. The benchmark used its own isolated llama-server and did not touch the app database.
- M0 is installed in v3.79.36; M1 and later Phase C code and the offline transport do not exist.
- The installed v3.79.36 was not launched by this benchmark. Its binary identity remains the
  first-launch record; the v3.79.35 audit note above is historical.

---

## 10. Documentation changes made by this audit

Documentation-only, committed locally, **no push**. No code, Settings, database, binary, model,
credential or quarantine change.

- `docs/ATLAS_OFFLINE_CAPABILITY_AUDIT.md` — this file (new).
- `docs/ATLAS_JARVIS_PHASE_C.md` — adds this audit, the M0 hotfix ordering, and the `playbook`
  approval-origin finding.
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` — adds the offline audit status and the verified local
  runtime facts.
- `docs/APP_STATUS.md` — corrects the local model/OCR rows that disagreed with source.
- `POST_READY_BACKLOG.md` — promotes the threshold bypass to a P0 pre-M1 hotfix and adds the
  offline capability work.

**2026-10-24 benchmark documentation update (no code, Settings, database, model or runtime change;
no push):** this file's 2026-10-24 update block and §4.4/§7/§9 were reconciled with the measured
Qwen3.5-9B result; `OFFLINE_JARVIS_MODEL_BENCHMARK.md`, `scripts/benchmarks/offline-jarvis/README.md`
and `model-candidates.json` record the result, raw-proposal audit and verified weight removal;
`ATLAS_JARVIS_PHASE_C.md`, `ATLAS_RUNTIME_CURRENT_STATE.md`, `MODELS_README.md`, `APP_STATUS.md` and
`POST_READY_BACKLOG.md` record the rejection and the fact that Gemma 4 12B was not downloaded.

**Not certified:** this is a builder's read-only audit of source and installed runtime state, not
an independent review and not a production certification. The measured §7/§8 evidence and the M0
tests are the evidence that must exist before any offline claim is made.

---

## Appendix A — read-only evidence used

- `git show --stat 6f40bfe`; `git status`; installed app registry and Start Menu; SHA-256 of the
  installed `gunnars-notebook.exe`.
- `Get-CimInstance` CPU/RAM/GPU/OS/disk; `vulkaninfo --summary`; `llama-server --list-devices`;
  backend DLL inventory; GGUF metadata parsed read-only.
- `%APPDATA%\com.gunnar.notebook\logs\llama-server-stderr.log` (startup and timings).
- Ollama `GET /api/version`, `GET /api/tags`, `GET /api/ps`, `POST /api/show` (metadata only; no
  generation).
- Source: `PlaybookEngine.ts`, `AutonomousAgent.ts`, `humanApproval.ts`,
  `mutationAuthority.ts`, `agentController.ts`, `textAiService.ts`, `aiBackendChat.ts`,
  `aiRouting.ts`, `routing.ts`, `planningLayer.ts`, `executionLayer.ts`, `jarvis/*`,
  `toolExecutor.ts`, `toolSchemas.ts`, `constants.rs`, `llama_server_manager.rs`,
  `llama_client.rs`, `inference_backend.rs`, `commands/ai.rs`, `ingest_worker.rs`,
  `ollamaService.ts`, `visionInput.ts`, `models.ts`, `digestService.ts`,
  `multiDocSynthesisService.ts`, `communications/analysis.ts`.
- Public Miðeind Icelandic leaderboard JSON (read-only, 2026-10-20) and vendor model cards for
  research only; no local score is claimed.

---

## Offline JARVIS P0/P1 security remediation (development working tree, 2026-10-24)

**Installed production remains v3.79.36. Not installed, not launched, not pushed.**
The offline JARVIS local transport at `9bd8b8c8319c8097faf003edcb8a2dd86b587755` received an
independent **FAIL — REMEDIATION REQUIRED** review (1 BLOCKER, 4 HIGH, 4 MEDIUM, plus LOW
corrections). The remediation is implemented in the working tree; it has **not** been
independently re-reviewed, native-accepted or installed.

What changed, and what must not be undone:

- **Structured loopback boundary.** `commands/jarvis_local.rs` parses the endpoint with
  `reqwest::Url`: HTTP only, exact `127.0.0.1` / `[::1]` / validated `localhost` (normalised to
  `127.0.0.1`), no userinfo, query, fragment or path beyond `/`, configured port only. The client
  uses `redirect(Policy::none())` and `no_proxy()`; request and response bodies are byte-bounded.
  A redirected POST is never forwarded.
- **Pinned identity.** The expected model is pinned to `qwen3.5:4b` /
  `Qwen3.5-4B-Q4_K_M.gguf`; matching is exact (no substring, no legacy fallback).
  `buildVerified: null` is a REFUSAL. The preflight identity and the chat-response model must
  agree. `/props` is self-reported: this is configuration agreement, not cryptographic
  authentication.
- **Offline intent is durable and non-downgradable.** A run persists its originating intent and
  a consistency digest. Any local marker (including the goal's own offline wording) keeps the run
  local; load, resume, each drive iteration and every worker revalidate it. Conflicting, missing
  or edited state fails closed. `app_state` is not authenticated: a full record rewrite cannot be
  detected, and this is documented rather than claimed tamper-proof.
- **Goal/project authority is the user's, not the model's.** `start_jarvis_workflow` requires an
  explicit JARVIS marker in the user's own turn; a model-supplied goal cannot add a write, and a
  model-supplied project cannot create or conflict with the app-resolved scope.
- **Evidence and truthfulness.** A verified finding requires a quote that is present in the
  supplied source and is meaningful (not a bare id or one word). Completion claims are scanned in
  the claim, summary, contradictions and uncertainties. The output says
  **“Reference-validated — model-authored”**; quote presence is not semantic entailment.
- **Project-scoped documents.** Document text is read only when the document belongs to a
  knowledge base linked to the resolved project; no project means no document text.
- **Coverage disclosure.** The run persists and renders potentially relevant / retrieved /
  supplied / omitted counts, the collector and per-worker caps, the clipping limit, and a PARTIAL
  flag; an unestablished total is reported as UNKNOWN.
- **Cancellation and accounting.** A request id cancels the Rust HTTP request; the shared
  llama-server is never killed or restarted. Attempts (including failures/timeouts) are counted
  and checkpointed, so repeated resumes cannot bypass the local ceiling. Request/response bytes,
  messages, findings, evidence and quotes are bounded; measured and estimated tokens are
  recorded separately.
- **No global offline mode.** Explicit Offline JARVIS is still selected only by the user's own
  words; ordinary chat routing is unchanged.

Evidence: `docs/ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md` (matrix, test counts, limitations and
the preserved FAIL verdict). Native acceptance and a live `/props` build check remain **NOT RUN**.

---

## Offline JARVIS third-gate remediation (development tree, 2026-10-24)

**Installed release remains v3.79.36.** The offline JARVIS read-only transport and
the Phase A/B control plane were remediated after a second independent
**FAIL - REMEDIATION REQUIRED** review (N1-N9). This is development-tree work:
**not installed, not launched, not native-accepted, not pushed and not
production-certified.**

- N1: the exact production model path
  `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` is now required and
  normalised; a basename, traversal, encoded separators, alternate filename or
  legacy name is refused.
- N2: a structural instruction/content boundary means pasted or quoted material
  never authorises a runtime, project, document operation, task or action.
- N3/N4: every loaded run is reconciled against its validated plan; restored
  write-capable runs fail closed with `reauthorization-required`, and restored
  read-only cloud runs require a fresh explicit re-authorisation.
- N5/N7: stored evidence is revalidated against its sources, local synthesis and
  coverage are recomputed, and unread documents are disclosed rather than counted
  as supplied evidence.
- N6: a worker deadline is `local_timeout`; operator cancellation remains
  `cancelled`.
- N8: `samhliða greiningu`, `analyze ... in parallel` and
  `analyze ... separately` are accepted, but not from pasted content.
- N9: stored actions/stages/text are bounded, usage is recomputed conservatively,
  the 16,000-token local ceiling is enforced, malformed and oversized responses
  have distinct codes, and the UI says "Matched runtime identity
  (server-reported)".

Evidence and the per-finding matrix:
[`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).
Both independent FAIL reports are preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md)
and
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).

Gates for this development pass: `npx tsc --noEmit` 0 errors; full TypeScript
unit suite **7,382 passed / 22 skipped / 0 failed** (424 files); full Rust suite
**569 passed / 0 failed / 10 ignored**; ESLint 0 errors; native and live
provider 'props' acceptance **NOT RUN**. No installer, application launch,
Settings mutation, credential/DPAPI operation, model download, cloud AI call or
Git push was performed.

---

## Fifth-gate authority and restore fixes (development tree, 2026-10-24)

The fourth independent review returned **FAIL** (three authority-provenance
BLOCKERS and one HIGH restored-action attribution defect). The fixes are recorded
in
[`ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md);
the verdict is preserved in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md).
They strengthen the audit's §3.10 authority boundary: a trusted typed turn is
never reparsed, model-generated vision descriptions and Notebook analysis are
prompt data only, Notebook Extract Tasks is a typed operation bound to the
selected project, and a restored completed action step needs a durable
attestation. Installed production remains v3.79.36; nothing was installed,
launched, native/live accepted or pushed. No independent PASS is claimed.
