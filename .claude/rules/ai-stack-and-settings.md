---
paths:
  - "src/renderer/lib/{aiRouting,models,tokenManager,cloudProviderFactory,cloudModelCatalog,cloudErrors,defaultCloudRoute,openAiStyleCore,pricingConfig,aiPerformanceTracker,openRouterService,geminiService,ollamaService}.ts"
  - "src/renderer/lib/atlasReasoning/**"
  - "src/renderer/lib/atlasCapability/**"
  - "src/renderer/store/useAiSettingsStore.ts"
  - "src/renderer/pages/Settings.tsx"
  - "src/renderer/components/settings/**"
  - "src/renderer/components/ui/switch.tsx"
  - "src/renderer/i18n/locales/*/settings.json"
  - "src-tauri/src/{llama_server_manager,constants,inference_backend}.rs"
  - "src-tauri/src/commands/{settings,ai}.rs"
  - "scripts/needle/**"
---

# AI stack, providers and Settings

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

Cloud consent (`lib/cloudConsent.ts`) is owned by cloud-consent.md; never call a cloud adapter on a chat path without it. Never state tool counts; regenerate them from `toolSchemas.ts`.

## Key files

Under `src/renderer/`: `lib/aiRouting.ts` (routing policy), `lib/defaultCloudRoute.ts`, `lib/cloudProviderFactory.ts`, `lib/openAiStyleCore.ts`, `lib/cloudModelCatalog.ts`, `components/settings/ModelPicker.tsx`, `lib/{cloudErrors,pricingConfig,aiPerformanceTracker,models}.ts`, `store/useAiSettingsStore.ts`, `lib/atlasReasoning/`, `lib/atlasCapability/`, `pages/Settings.tsx`, `components/settings/SettingsToggleRow.tsx`. Under `src-tauri/src/`: `llama_server_manager.rs`, `constants.rs`, `commands/{settings,ai}.rs`.

## Rules

### Local backend (llama.cpp / Ollama)

- **Backend split is not a preference.** Local main TEXT model `qwen3.5:4b` runs on llama-server `:8080` (`AI_BACKEND="llamacpp"`); Ollama `:11434` serves ONLY vision (`qwen3-vl:4b-instruct`, keep_alive 600s), OCR (`maternion/LightOnOCR-2:1b`, 120s) and embeddings (`nomic-embed-text:latest`, 60s). `ai_stream_chat`/`ai_text_chat_blocking` use `BackendRouter`; `top_p`/`top_k`/`stop` are ignored on llama.cpp.
- Ask `aiRouting.ts` (`modelBackend`, `isLlamaServerModel`, `ollamaServedModels`) which backend serves a model; never hand-derive it, never prefix-match ids (`startsWith('qwen3.5')` matched Ollama's `qwen3.5:397b-cloud`). Guard: `aiStackAudit.test.ts`.
- Inject `think: false` for models starting with `qwen3` or `gemma4`.
- **Reasoning.** llama-server launches `--reasoning off` (`constants::reasoning_mode()`, override `GNN_REASONING=on|auto`). The Settings toggle `AiSettings.localThinking` (default off) sends `chat_template_kwargs: {enable_thinking: true}` per request, no restart, interactive chat only: enforced by `streamChatResponse(..., allowThinking=false)`; only `agentController`'s chat path passes `true`, so digests and the Atlas loop (`executeChatRequest`) never think.
- **A think block must be capped.** `--reasoning-budget 512` (`constants::reasoning_budget()`, override `GNN_REASONING_BUDGET`; `-1` hangs chat) is the only bound; the per-request `reasoning_budget` field is silently ignored. Reasoning streams on `delta.reasoning_content`, re-emitted as `ai-stream-reasoning` (keeps the stall watchdog alive).
- **`--threads`** = `optimal_thread_count()` (two thirds of physical cores, clamp 4-16; override `GNN_LLAMA_THREADS`), not `get_physical()`. Re-run `llama-bench -t 4,6,8,10,12` before changing.
- **Never pass `--chat-template`.** `--jinja` uses the GGUF's own template, which drives Qwen3.5 tool calls; `chatml` silently breaks them. Launch args have one source: `build_server_command()`.
- **Context budget.** The slack between `DEFAULT_LOCAL_CONTEXT_CHARS` (26,000) and `LOCAL_DIRECTIVE_RESERVE_CHARS` (24,000) IS the RAG budget. Raise both in lockstep (slack at least 2,000; slider `LOCAL_CONTEXT_CHARS_MIN`/`MAX`) or the catalogue eats the user's documents. Guard: `aiStackAudit.test.ts`.
- **Local stays a strict subset of cloud and keeps every register write.** Local sends NO native tool schemas (the markdown catalogue is its whole world). The autonomous loop uses `AUTONOMOUS_TOOL_WHITELIST_ARRAY`, not the chat catalogues. A weak local model must fail safe (`resolveWriteTarget` refuses; `wasApplied` stops a refusal being reported as done).
- **Atlas loop engine.** `autonomousAgentEngine` (`local|cloud|inherit`, default `local`) is independent of chat; `local` escalates a cycle to cloud at urgency >= `autonomousCloudUrgencyThreshold` (default 10). Resolvers in `planningLayer.ts`: `autonomousUsesCloud()`, `autonomousUsesCloudForUrgency(score)`.

### Local model swap checklist

The qwen3:4b to qwen3.5:4b swap broke four things with a green suite. Work this list:

1. `MODELS.foreground` in `models.ts` + `default_foreground_model()` in `constants.rs`; add the GGUF to `default_gguf_model_path()` above the legacy fallbacks.
2. `grep -rn "<old-model-id>" src src-tauri/src`, read every match (watch prefix matching).
3. Bump the `useAiSettingsStore` persist `version` + migration; `foregroundModel` is fixed, overwrite any stored value.
4. `tokenManager.ts` limits: keep legacy ids so stale state resolves.
5. Re-measure: `llama-bench -m <gguf> -t 4,6,8,10,12 -p 512 -n 128` and `-p 512,2048,4096`; update `TTF.prefillTokPerSec` and perf comments.
6. Verify on a live llama-server: non-thinking reply, capped thinking reply, native tool call under `--jinja`.
7. `npm run test` + `npx tsc --noEmit` + `npm run test:e2e:tauri` (only it exercises boot, IPC, Rust, SQLite).

### Cloud providers and routing

- **Routing.** `aiProvider`: `openrouter` cloud, `ollama` fully local, `hybrid` task-dependent. Branch with `cloudAvailable()` or `providerUsesCloud(aiProvider)` (store-hook components use `providerUsesCloud`). Cloud selected with no usable credential routes local with an app-authored notice; explicit Local never falls back to cloud nor constructs a cloud service.
- **ONE ATLAS cloud-first default.** Fresh profile: `aiProvider='openrouter'`, `cloudProvider='openrouter'` (Rust `default_settings()` and the `settings.ai_provider` column default agree). Only an OpenRouter selection with NO stored model resolves to the pinned `deepseek/deepseek-v4.1-flash-1017`. An explicit stored model, Gemini Direct, DeepSeek Direct (`deepseek-flash`) or custom endpoint always wins and is never rewritten. A default is a selection, not an account. Guard: `defaultCloudRoute.test.ts`.
- `cloudProvider = 'openrouter' | 'gemini' | 'deepseek' | 'openai-compatible'`. Ollama Cloud is gone (migration v20 maps `'ollama'` to `'openrouter'`; `aiProvider === 'ollama'` is unrelated).
- **DeepSeek Direct**: base `https://api.deepseek.com`, id `deepseek-flash` (legacy `deepseek-v4-flash` never sent), encrypted `deepseek_api_key`/`deepseek_model` (schema v37). Keys never reach localStorage, logs, telemetry or error text (not even a prefix); `redactForDisplay()` strips `sk-`/`AIza`/`Bearer`/`?key=`. The custom-endpoint key lives in encrypted `openai_api_key`, not the store.
- **One transport**: `openAiStyleCore.ts` implements request/stream/tool accumulation/usage/empty-stream guard ONCE; adapters are profiles.
- **Gemini** auto-migrates (`cloudProviderFactory` init + `api_server`): `2.5-flash-lite` to `3.1-flash-lite`, `2.5-flash` to `3.5-flash`; the substitution must say so and update the field, never silently.
- **Cloud backs up cloud, local is last.** `getCloudServiceWithFallback()` returns a `FallbackCloudService` (same `CloudService` interface); `getCloudServicesInOrder()` = primary, Gemini, OpenRouter, each only if configured. DeepSeek is NEVER appended for another primary. A fallback recipient must match the live consent grant; the ledger names the provider that actually answered. Fall back mid-stream never: only if no chunk was yielded yet. Keep unwrapped `getCloudService()` for Test Model and status dots. ~18 feature services still call `getCloudService()` directly (read each prompt/schema before swapping). Guard: `cloudFallback.test.ts`.
- **Test Model** uses the on-screen model and key (applied first), never saved values. It verifies reachability, credential, requested model and one native `atlas_probe` call (`tool_choice: auto`, scored on whether it was CALLED; text only is "tool calling NOT verified"); nothing more (not identity, streaming, context or an agent turn).
- **Native tools.** `nativeToolCapabilityForRequest(provider, model)` is `'supported'` only for openrouter/deepseek whose live OR verified known metadata (`KNOWN_MODEL_METADATA`) says so; Gemini is `'unknown'` and uses the textual ```action protocol. An omitted `tools` means NO tools; never inject a legacy tool list in an adapter.
- **DeepSeek reasoning** (supersedes the old always-disabled rule): wire `thinking: { type }` + `reasoning_effort: low|high|max` from the ONE policy; `none`/no policy sends `thinking: disabled`, no effort; echo `reasoning_content` on a native tool-call continuation (400 otherwise). Auto on a `none`+thinking route follows the task band (conversation/read off, tool work/edits `low`, document creation `high`; `max` only deliberately; Manual wins). Budget `shared_completion`, reserve low 1,024 / high 4,096 / max 8,192 (`atlasReasoning/budget.ts`). `AbortSignal` is plumbed through the transport.

### Bounded reasoning (cloud)

- `boundedReasoningEffort` (`cloudModelCatalog.ts`) reads the LIVE per-model profile and asks a model that reasons by default for its lowest published effort. Leave untouched a model that does not reason unless asked, and one already at its floor. `enabled: false` is a 400 on a mandatory-reasoning model.
- The request path never fetches: `prewarmReasoningProfile` learns the profile at service init; `reasoningEffortForRequest` only reads the cache (waits at most 2.5 s for a prewarm); a miss sends nothing. Never retry a failed request at higher effort; never retry an output-limit cut-off with the identical request.

### Model catalogue, picker and pricing

- `cloudModelCatalog.ts` owns parse/order/cache for OpenRouter, Gemini, DeepSeek with ONE canonical model object (`id`, `label`, `author`, `free`, `promptPerM`/`completionPerM` USD/1M, `contextLength`, modalities, `toolCalling`, `canonicalSlug`, `metadataSource`: `provider` | `known` | `selected`).
- **Capability metadata is LIVE** (`supported_parameters`); a model that cannot call tools is MARKED, never hidden; `null` = provider stated nothing, not `false`. `KNOWN_MODEL_METADATA` stays tiny (at most 5 ids per provider) and is merged, never substituted.
- **Pricing honesty.** Keep `0` (free), `null` (nothing stated), missing (not hydrated) and invalid apart; never a `1` sentinel (once rendered $1,000,000/M). Only `metadataSource === 'provider'` may say "provider published no usable pricing". `formatPricePerMillion` keeps significant digits; no `Intl`. Free = `prompt === 0 && completion === 0`.
- **DeepSeek pricing is time-of-day**: `deepseekTier()` UTC (peak 01:00-04:00 and 06:00-10:00 Mon-Fri, half-open), `deepseekRates()`, `deepseekUsageCost()`; cache-hit rate only when `prompt_cache_hit_tokens` is reported, else all MISS and flagged `estimated`. DeepSeek `/models` has no pricing; never parse it with the OpenRouter parser — `parseDeepSeekCatalog` reads the live list (a live row has `provider` provenance), and a failed DeepSeek catalogue keeps the two documented ids selectable. `costForUsage()` is the ONE costing entry point: it selects by model, and DeepSeek is priced at the tier in effect at the request timestamp.
- **Identity.** Request id `deepseek-flash`, UI "DeepSeek V4.1 Flash" with the id underneath; run identity is `verified` only when every reported leg agrees; never substitute the requested id.
- Exact id before moving alias (tagged); 10-minute cache, Refresh forces, last-good kept, saved model always selectable.
- **Search the WHOLE catalogue, limit only the render.** `rankCatalogMatches` (tiered, token-normalised on name/id/author/`canonical_slug`; version dots significant so `5.3` is not `53`; squashed tier length-gated at 4), then `browseCatalog` returns `{visible, matched, total, truncated}` and the UI discloses truncation. `searchCloudCatalog` queries OpenRouter `?q=` only when the local list cannot answer, merges additively, rejects stale replies; `hydrateModelFromProvider` resolves a saved model outside the cache.
- **A partial list must never pass as the catalogue**: `CacheEntry.partial` results merge but never satisfy freshness. Guard: `modelCatalogCache.test.ts`.
- **ModelPicker is the ONE selection surface**: search inside the dropdown, raw id behind "Enter a model id manually", a typed id never masquerades as a catalogue entry. The OpenRouter list includes paid models (`:free` labelled rate-limited); the Gemini list comes from `v1beta/models` filtered to `generateContent`, never hardcoded. Guards: `cloudProviders.test.ts`, `modelPicker.test.tsx`, `.e2e-tauri/settings-model-picker.mjs`. Drive the built app before claiming a picker fix.

### Errors, requests and metrics

- **Four causes, four answers.** 429, 402, 404 and a dead network never render identically; a rate limit never mentions the API key. `classifyCloudFailure`/`explainCloudFailure` (`CloudFailureCode`) classify once for Settings and chat; unknown errors show what was thrown; failures go to the app log via `appError`. When cloud suddenly stops, check the rate limit before the key (`:free` models are capped per minute/day regardless of balance). Guard: `cloudErrors.test.ts`.
- **A stream that produced nothing is an error.** Keep the empty-stream guard in every cloud adapter; `finish_reason: "error"` must propagate (the SSE `try` guards only the parse); every tier reports an empty answer except a pure native-tool-call turn; an empty turn logs `appWarn`. `recordStreamPerformance()` records real elapsed time and outcome once (never `trackAiPerformance` from a `finally` around an instant operation). Guard: `emptyAnswerVisibility.test.ts`.
- Mail analysis names its cause (output-limit cut-off / no JSON object / wrong JSON shape with schema path; counts and paths only).
- **The AI-requests panel covers local too**: `logRequestMetrics` (`models.ts`) records local completions (provider from `modelBackend()`, cost `0` not blank). Recording is fire-and-forget; its `aiRouting`/`tauriAdapter` imports MUST be dynamic (static is a cycle: `aiRouting` imports `MODELS`). The routing decision goes to the in-app log via `appLog`.

### Capability probes (Atlas compatibility)

- Six dimensions (`conversation`, `tool_use`, `tool_result_followup`, `canonical_read`, `artifact_create`, `artifact_edit`), one record per `provider | model | scope` in `app_state`. Capability is awareness, never authority: nothing consults a record to allow an operation.
- **A probe's environment is part of the measurement**: use the real directive AND a production-shaped snapshot (`probeWorkspaceSnapshot()`), and test the channel production dispatches (textual protocol; native only when `nativeTools` on a capable route). When a probe fails a model, vary the request before believing it. Bump `CAPABILITY_TEST_VERSION` by hand when the directive or catalogue changes.
- The runner imports neither `toolExecutor`, `tauriAdapter` nor `ipc`; a scripted model emitting writes must change nothing and fail `wrong_tool`. `writeDurable` returns a boolean (the card says "not saved" on failure); progress events carry `targetKey`.
- **Task profiles** (`atlasRuntime/taskProfile.ts`): `conversation | tool_use | document_generation` map to provider parameters INSIDE the three transports, never in feature code; the 16,384 `document_generation` ceiling never lowers a caller's own bound. (§ 3.71.x)
- **Live-gated tests:** `atlasCloudBenchmark.test.ts` runs only behind `ATLAS_BENCH_LIVE=1` and refuses to invent numbers; `providerToolVerification.live.test.ts` (`ATLAS_PROVIDER_LIVE=1`) must pass auth, inference and a native tool round-trip before any benchmark run. The Test Model check on opening Settings sends only the plain probe. Live calls are never CI.

### Settings page

- **Draft and store stay in step.** `aiProvider`, `cloudProvider` and the three `customEndpoint*` fields sit in separate React state but feed the dirty check; `handleSave` folds them into `aiDraft`. A field added to `AI_SETTINGS_DEFAULTS` must be in `aiDraft` or written back on save. Save spreads `...aiDraft` (no hand-listed fields); the dirty check derives from the settings keys. Guard: `settingsCoverage.test.ts` (every key referenced in `Settings.tsx`; `numCtx` is the derived exception).
- **`NumericField`** keeps raw text locally, commits live only when valid, clamps on blur/Enter, reverts empty/nonsense (never NaN). Guard: `numericField.test.ts`.
- Exception to the draft rule: `PresenceToggle.tsx` (header quick-toggle for `userPresence`) writes straight to the settings store, with no draft/save step.
- `inboxWatchMinutes` (how often Atlas LOOKS) and `autonomousActionsPerHour` (write cap, min interval `3_600_000 / actionsPerHour`) are different budgets; keep the copy saying so.
- **i18n.** Every Settings string uses `t('settings:key')` against `i18n/locales/{en,is}/settings.json`. Module-scope maps use `identifier: 'ns:key'` (as `TIER_INFO`, `PresenceToggle.tsx`), never template-literal keys. Provider brand names stay untranslated. When a default flips, fix copy in BOTH languages. After touching the page run `settingsCoverage.test.ts` and `i18nDiscipline.test.ts`, not just `tsc`.
- **One toggle component**: `SettingsToggleRow` over `ui/switch` (`role="switch"`, `aria-checked`, `<label htmlFor>`); no bespoke `<button>` toggles; `ui/switch.tsx` must forward `id`. Guard: `settingsToggleRow.test.tsx`.
- Store changes: bump persist `version`, add a migration; `merge` runs on every rehydrate.

## Known limitations

- Needle 3 REJECTED for bounded local automation (11.8-16.0% vs 31.0% for Qwen3.5-4B; Icelandic 4-8%). Local stays `deterministic -> Qwen3.5-4B on llama.cpp`; do not re-litigate without a platform fine-tune. Never commit the git-ignored `checkpoints/` download. (§ Needle 3)
- Live Gemini Direct and alternative OpenRouter models are unit-covered, NOT verified live; a live run needs the isolated `GUNNARS_TEST_PROVIDER` / `GUNNARS_TEST_PROVIDER_KEY` override (memory-only, production root refused). Never read or copy the production credential or `.encryption_salt`.
- DeepSeek Direct can end a long document-create turn empty; a configured fallback answers. Not certified for unattended document creation without one.
- OpenRouter streamed token counts are estimates. Capability identity omits the API key and `AI_BACKEND`. Multi-step chains degrade on the 4B CPU model, which is why the default is cloud-first (invariant 11) and the 4B stays in the autonomous loop.
- Evidence behind model choices (not certifications): `ATLAS_CLOUD_BAKEOFF_2026-09-24.md`, `ATLAS_NEEDLE3_BENCHMARK.md` (Needle 3 REJECTED), `ATLAS_JEV_DECISION_BENCHMARK.md` (Jev decision).
