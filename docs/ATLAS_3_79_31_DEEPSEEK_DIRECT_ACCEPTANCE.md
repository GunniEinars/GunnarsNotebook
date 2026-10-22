# Atlas 3.79.31 — DeepSeek Direct acceptance

**Date:** 2026-10-22
**Release:** v3.79.31 (GNU x86_64 + NSIS)
**Scope:** DeepSeek Direct as a first-class Atlas provider; model discovery,
reasoning, native tools, provider-reported identity and pricing metadata.
**Installed Personal Pilot:** unchanged (v3.79.30, not replaced).

---

## 1. What was already implemented vs what changed

### Already present (verified in the 3.79.31 tree)

- DeepSeek is a first-class `cloudProvider` with encrypted credentials in the
  `settings.deepseek_api_key` column and the normal Settings save flow.
- The shared `openAiStyleCore.ts` transport: request, SSE accumulation,
  native tool-call accumulation, usage, empty-stream guard and error text.
- Cost accounting through `deepseekUsageCost` / `deepseekTier`, including the
  UTC peak/off-peak windows and cache-hit input tokens.
- Settings connection test, model picker, capability card, cloud fallback
  ladder and the one Atlas tool executor/authority/approval system.

### Fixed in 3.79.31

| Area | Defect | Fix |
|---|---|---|
| Model discovery | `parseDeepSeekCatalog` read ids only; a live row was marked `known`, so the Settings card said a present model was **not in the live catalogue**. | The live `/models` record is `provider` provenance; name, context, max output, modalities and effort are parsed. |
| Tool calling | `nativeToolCapabilityForRequest` returned `unknown` for DeepSeek, so Atlas used the textual protocol instead of native schemas. | DeepSeek's documented function calling is recorded in the verified metadata map; the route now advertises **81 native schemas**. |
| Reasoning | The adapter always sent `thinking: { type: 'disabled' }`; Direct was declared unsupported. | `thinking` + `reasoning_effort` are mapped from the one policy; `reasoning_content` is echoed on tool-call continuations. |
| Reasoning budget | Direct was `none`; reasoning shares `completion_tokens`. | `shared_completion` with a DeepSeek-specific reserve (low 1,024 · high 4,096 · max 8,192). |
| Adaptive Auto | DeepSeek's safe floor was `none`, and Auto never adapted. | Auto follows the task band: conversation/read stay off, tool work/edits use `low`, document creation uses `high` (never `max` without a ceiling). |
| Pricing | Only Flash had a price card; Pro would be priced at Flash rates. | Pro rates added (off-peak/peak, cache hit) and `costForUsage` passes the model. |
| Pricing label | A live row with no `/models` price said "The provider published no usable pricing", while the documented rates were on the next line. | Documented rows say "Documented provider rates are shown below." |
| Provider identity | Conversation and follow-up cases omitted identity from the record. | The runner now records provider fields on every case; a run-level identity is `verified` only when every reported leg agrees. |
| Cancellation | Cloud adapters ignored `AbortSignal`. | `signal` is plumbed through the OpenAI-compatible transport and the chat call sites. |

**Not changed:** one Atlas identity, one tool executor, one approval gate, one
credential system. No model-specific executor, agent or router was added.

---

## 2. Model and endpoint

- **Endpoint:** `https://api.deepseek.com` (`/chat/completions`, `/models`).
- **Requested model id:** `deepseek-flash`.
- **Provider-reported model:** `deepseek-flash`.
- **Official served version:** DeepSeek-V4.1-Flash-1017 (DeepSeek API docs,
  read 2026-10-22).
- **Live `/models` name:** `DeepSeek-V4.1-Flash`.
- **Context:** 1,048,576 tokens.
- **Max output:** 393,216 tokens.
- **Published effort levels:** `low`, `high`, `max`; `default_level: high`.
  `none` is the documented Chat Completions value that disables thinking.
- **Availability:** the live catalogue listed 2 models (`deepseek-flash`,
  `deepseek-v4-pro`), and the Settings picker showed `deepseek-flash` as present,
  not missing.

---

## 3. Reasoning support and verified wire parameters

- `thinking: { type: 'enabled' }` + `reasoning_effort: 'low' | 'high' | 'max'`
  when the policy resolves a level.
- `thinking: { type: 'disabled' }` and **no** `reasoning_effort` when it does not
  (including the explicit `none` choice). A non-thinking request cannot silently
  start thinking because the provider default is `enabled/high`.
- `reasoning_content` from the streamed assistant turn is carried onto the
  assistant `tool_calls` message of the native continuation. Without it the API
  returns 400 when the continuation still carries `tools`.
- `usage.completion_tokens_details.reasoning_tokens` is parsed when the provider
  supplies it. Direct streaming did **not** supply it in these runs
  (`reasoningTokens=0` / absent), so the record also carries content-free
  `reasoningChars` as evidence that thinking actually happened. This is stated
  rather than claiming token accounting the provider did not return.
- DeepSeek's documented time-of-day pricing is used, not a flattened rate:
  Flash input $0.15/M off-peak · $0.30/M peak, output $0.60/M · $1.20/M, cache
  hit $0.003/M · $0.006/M; Pro input $0.66/M · $1.32/M, output $1.98/M ·
  $3.96/M, cache hit $0.022/M · $0.044/M.

---

## 4. Six-dimension live acceptance (release binary, isolated DB)

Method: `.e2e-tauri/deepseek-configured-live.mjs --isolated --direct-only`.
A fresh synthetic database was seeded by the app; the **configured DeepSeek
credential was copied as ciphertext only** and the app decrypted it in place.
The harness never opened, copied, inspected or hashed `.encryption_salt`. No
production record was read for content or written. The model picker, capability
card and real tool executor were driven through the built binary.

### 4.1 Auto reasoning (the product default)

| Dimension | State |
|---|---|
| Conversation | verified |
| Tool use | verified (native) |
| Tool-result follow-up | verified (native continuation) |
| Canonical project read | verified (`list_tasks` / `list_rfis`) |
| Document creation | verified (`create_artifact`, both cases) |
| Document editing | verified (`edit_artifact`, both cases) |

- Provider identity: **verified** (`deepseek-flash` reported on every case).
- Route: **supported**, 81 native schemas.
- Requests: **13**. Tokens: **259,080 input / 7,972 output**. Reported cost:
  **$0.0559**. Wall clock: **61.6 s** (~4.7 s per request).
- Reasoning: conversation **0 chars**; tool use 106, canonical read 308,
  document create 8,425, document edit 569 (structured work thought at the
  task band; a conversation did not).

### 4.2 Explicit non-thinking (`none`)

- All six dimensions verified.
- **0 reasoning characters on every leg** — an explicit non-thinking request did
  not enable thinking.
- 13 requests, 258,477 input / 4,098 output, **$0.0510**, **36.5 s** wall clock
  (~2.8 s per request).

### 4.3 Thinking pinned to `high`

- All six dimensions verified, including the native tool-result follow-up with
  `reasoning_content` carried.
- **9,367 reasoning characters** streamed.
- 13 requests, 262,341 input / 8,102 output, **$0.0572**, **60.6 s** wall clock
  (~4.7 s per request).

**Total live acceptance:** 3 passes × 13 requests = 39 provider requests;
**158.6 s** wall clock; all three passes 6/6 on the release binary. The earlier non-thinking
`create_artifact` intermittency (one `empty_response` / one missing `blocks`)
was reproduced, diagnosed as a reasoning-budget/structured-output limitation,
and addressed by the task-band Auto default plus the DeepSeek reserve. Two
consecutive Auto-only runs after that change also passed 6/6.

---

## 5. DeepSeek Direct vs DeepSeek on OpenRouter

The OpenRouter route was verified on 3.79.28 (report
`deepseek-configured-live-report-37928.json`); the Direct numbers above are
3.79.31. The comparison is directional, not a same-build A/B.

| | DeepSeek Direct (3.79.31) | DeepSeek via OpenRouter (3.79.28) |
|---|---:|---:|
| Six dimensions | 6/6 | 6/6 |
| Native schemas | 81 | 80 |
| Provider identity | **verified** | unverified (aggregate) |
| Requests | 13 | 18 |
| Input / output tokens | 259,080 / 7,972 | 271,354 / 7,450 |
| Reported cost | **$0.0559** | **$0.02255** |
| List price | $0.15–$0.30/M input · $0.60–$1.20/M output | $0.10/M input · $0.50/M output |

Direct used fewer requests and produced a verified identity, but cost ~2.5× the
OpenRouter route because Direct's published rates are higher. Neither route
wrote a project/register row during acceptance.

---

## 6. Atlas JARVIS compatibility

- **Human approval gates:** unchanged and provider-independent. The one
  `toolExecutor` approval gate, `humanApproval.ts` and `ApprovalCard` were not
  modified; no new destructive tool was added.
- **Meeting-minutes editing / Coordination Readiness:** the tools and their
  handlers are unchanged; they run through the same executor. The 3.79.30
  native suite passed and the final smoke run passed.
- **Project/task operations, Work Products, document editing:** exercised live
  through the real `toolExecutor` (canonical read, `create_artifact`,
  `edit_artifact`).
- **Global Atlas and Notebook Atlas:** the same chat pipeline, directive
  assembler, tool catalogue and `atlasPrompt` are used; provider selection does
  not branch them.
- **No production mutation:** the acceptance ran on an isolated synthetic
  database. The installed v3.79.30 application was not launched or replaced.

---

## 7. Regression evidence

- TypeScript: **0 errors** (`npx tsc --noEmit`).
- Unit suite: **7,161 passed / 22 skipped** (7,183 tests, 427 files).
- Rust: **548 passed / 0 failed / 10 ignored** (`--skip export_bindings
  --test-threads=1`).
- ESLint: **0 errors** (4,103 standing warnings).
- PowerShell: **19 scripts** parse clean and are encoding-safe.
- Native smoke on the final binary: **PASSED** (boot → IPC → SQLite → UI,
  registers, lifecycle, communications, Atlas commitments, work products,
  search contracts, error recovery).
- Live DeepSeek Direct: **6/6 Auto, 6/6 explicit none, 6/6 pinned high**.

**Not re-run live in this build:** Gemini 3.1 Flash-Lite and OpenRouter DeepSeek
were last live-verified on 3.79.28; their transports were not modified. The
OpenRouter/Gemini unit and transport tests pass, and the shared reasoning
policy leaves their safe floor unchanged (their profiles have no `none` level).
This is a stated limitation, not a claimed 3.79.31 live regression pass.

---

## 8. Known limitations

- DeepSeek Direct occasionally returns an empty response after a long reasoning
  block on a synthetic document-create prompt. The new task-band Auto default
  and the larger DeepSeek reserve passed 2/2 subsequent Auto runs and the final
  high pass, but the model can still stop without emitting a call. Production
  surfaces that as an empty answer; with another cloud provider configured the
  existing fallback ladder answers, and the user can retry. DeepSeek Direct is
  not certified for unattended document creation without a fallback provider.
- Direct streaming did not report `completion_tokens_details.reasoning_tokens`
  in these runs, so reasoning-token cost is included in the reported completion
  tokens but not itemized by the provider. The record states `reasoningChars`
  instead of inventing a token count.
- DeepSeek's documented peak/off-peak schedule excludes Chinese public holidays;
  the app models the UTC weekday windows only.
- Classic Outlook remains the only mail source; unrelated to this release.

---

## 9. Artifacts

| Artifact | Size (bytes) | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` | 27,424,389 | `3A809BBD8FD599A1568A4747037C76F31EF1E964149F9C435D757A234781839A` |
| `Gunnars Notebook_3.79.31_x64-setup.exe` | 9,355,439 | `8727EA3D8FEA26A73FB9B67DA160CFE3792A77AAC94FD2DF7B157598F4367C7C` |
| Installed v3.79.30 `gunnars-notebook.exe` (unchanged) | 27,422,834 | `6ACCD9B6D9C3C65DFD70B35079175485B40FBAB6DCE4C364A33CC9BE64F09A50` |

The release was built with `build.ps1` (Windows GNU) and **not installed**.
Installation remains a separate, explicitly authorised step.

---

## 10. Verdict

Every six-dimension run on the final binary passed, provider identity is
provider-reported, no project/register row was mutated, and the installed
Personal Pilot is untouched. The remaining model-side empty-response risk is
documented above and mitigated by the existing fallback/retry behaviour.

**ATLAS JARVIS — DEEPSEEK DIRECT ACCEPTED — RELEASE READY**
