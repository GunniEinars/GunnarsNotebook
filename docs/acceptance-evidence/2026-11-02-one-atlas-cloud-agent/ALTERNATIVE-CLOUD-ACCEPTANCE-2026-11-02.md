# ONE ATLAS — Alternative cloud-agent acceptance (2026-11-02)

**Status: builder verification. NOT an independent review, NOT a release, NOT committed.**
Part 2 of the P-10 closeout brief. No production setting, credential, database record,
conversation or project artifact was changed. No installer was built or executed, and no
Git commit, tag or push was made for this part.

## 1. Baseline

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD before Part 1 | `1094a82bbd00088f87157732b412b355d447bcde` (tree `e7bc9aedb9b8103b76c5efa5c86670f2e2a22133`) |
| HEAD after Part 1 | `ccbec6017c9f11018fbac7be287aaa90351becff` (tree `fe1e6de39ba9623298362a5ad4a71c5a09237cac`) |
| P-10 commit | `fix(atlas): support multiple meeting actions per saved item` |
| Stashes preserved | `stash@{0}` `gn3796-prior-session-diagnostics`, `stash@{1}` `Teleport auto-stash` |
| Unrelated dirty files preserved | `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`, `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`, untracked evidence/archives |
| Installed production | unchanged; not launched by this part |
| Built binary used by native fixtures | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`, SHA-256 `40B7F7C5075000759E85DF4C0E1CEE553F9121B149A21FB1264B0CF7C92C39DF` (same binary the P-10 native evidence used) |

## 2. Current cloud selection (read-only, non-secret columns only)

Read from the production `settings` row without selecting, copying, printing or hashing any
credential column:

| Setting | Value |
|---|---|
| `ai_provider` | `openrouter` |
| `cloud_provider` | `deepseek` |
| `deepseek_model` | `deepseek-flash` |
| `gemini_model` | `gemini-3.1-flash-lite` |
| `open_router_model` | `google/gemini-3.1-flash-lite` |
| `foreground_model` | `qwen3.5:4b` |

The explicit **DeepSeek Direct** selection is therefore the production primary and it is
**unchanged**. This pass did not write settings, change the provider selection or change the
default model.

## 3. Model-selection contract (A)

| # | Claim | Result | Evidence |
|---|---|---|---|
| 1 | An unconfigured cloud profile defaults to the pinned DeepSeek 1017 snapshot | PASS | `AI_SETTINGS_DEFAULTS` (`aiProvider='openrouter'`, `cloudProvider='openrouter'`), Rust `default_settings()` (same), and `resolveCloudSelection`/`resolveOpenRouterModel` only fill an EMPTY OpenRouter model with `deepseek/deepseek-v4.1-flash-1017`; `defaultCloudRoute.test.ts` |
| 2 | An existing explicit DeepSeek Direct selection is unchanged | PASS | production row above (`deepseek`/`deepseek-flash`); `resolveCloudSelection` explicit branch; `cloudProviderFactory.initCloudServicesFromDB` sets the Direct model from the stored value |
| 3 | An explicit Gemini selection takes precedence | PASS | `resolveCloudSelection` returns `provider='gemini'` with `geminiModel`; `getCloudService()` builds `createCloudServiceFor(cloudProvider)`; `defaultCloudRoute.test.ts` |
| 4 | The selected Gemini model is stable across a restart | PASS at the persistence contract; native restart NOT RUN | `settings:update` persists `cloudProvider` + `geminiModel` (Rust); `initCloudServicesFromDB` re-hydrates `geminiService` from the DB; `providerPreflight.test.ts` asserts the store and DB halves must agree, including `geminiModel` |
| 5 | The UI displays the actual provider and model | PASS at unit/component level; native Gemini restart NOT RUN | `ModelPicker.tsx` + `modelPicker.test.tsx` (19 cases, incl. reload hydration and provider price); Settings shows provider name + canonical id |
| 6 | No silent routing to DeepSeek | PASS | `getCloudServicesInOrder()` = primary + Gemini + OpenRouter; DeepSeek is never appended for another primary; `cloudProviders.test.ts` asserts Gemini primary → `deepseek` absent. `getCloudService()` returns the selected provider |
| 7 | Fallback recipients require the existing authorization | PASS | `cloudConsent` bindings (provider/cloud provider/model/recipients/conversation/project/content fingerprint/payload digest); `FallbackCloudService.authorizedServices()` filters to the grant and fails closed; `cloudFallback.test.ts` 21 cases, `cloudConsent.test.ts` |
| 8 | Explicit Local mode remains local | PASS | `routeTurn` honours `aiProvider='ollama'` unconditionally; `atlasRuntime.test.ts` (99 cases) includes "never overrides an explicit local-only choice, however slow"; native `cloud-seam-regression.mjs` made no cloud request in Local mode |

## 4. Settings → Test Model (B)

Not run against Gemini Direct (see §5). What the existing control actually does, read from the
current source (`Settings.tsx` → `testCloudModel` → `cloudProviderFactory`):

- Uses the **on-screen** provider, model and key, not the saved ones.
- Calls `svc.chat('Say OK', undefined, { maxTokens: 10 })`: proves endpoint reachability and
  credential acceptance, and that the **requested** model id can answer.
- Then calls `probeProviderToolCalling(svc, formModel)`: one native `atlas_probe` tool schema,
  `maxTokens: 256`, and checks that the model actually emitted a call to it.
  - For Gemini Direct this exercises `GeminiAdapter.chat` → `geminiService.chat`, which converts
    the OpenAI-style schema to Gemini `functionDeclarations` and parses `functionCall`.
- Errors go through `explainCloudFailure` and `redactForDisplay`, so a 429/402/404/network cause
  is reported separately and a key is never echoed.

**What it does NOT verify:** the provider's *reported* model identity (returned `modelVersion` is
not compared), streaming, multi-step tool use, Atlas prompt/catalogue compatibility, context
limits, token usage, latency, or that a full Atlas turn succeeds. A green Test Model result is not
agent acceptance.

Prior-session evidence: Test Model on the configured DeepSeek 1017 route returned
`tool-calling-verified` (2026-11-02 cloud closeout). No Gemini Direct Test Model result exists.

## 5. Real Gemini Direct acceptance — BLOCKED on authorization (C)

No live Gemini Direct request was made in this pass. The environment has no Gemini credential
available without using the production secret:

- No `GEMINI_API_KEY` / `GOOGLE_API_KEY` / `GUNNARS_TEST_PROVIDER_KEY` is present in the process
  environment (presence checked without reading values).
- The production settings row holds an encrypted `gemini_api_key` and the production
  `.encryption_salt`, but the brief explicitly forbids reading, printing, copying or transmitting
  that credential into a synthetic profile or test report. An isolated run that uses it would
  require copying the ciphertext and salt.
- The production app was deliberately not launched: it could poll Telegram / run background work
  (personal single-machine policy), and Part 2 must not change live preferences.

**Exact authorization prerequisite** (either one unblocks a bounded live run):

1. **Preferred — a disposable Gemini test key, out of band.** Run the existing isolated
   test-provider override on a fresh data root:
   `GUNNARS_TEST_PROVIDER=gemini`,
   `GUNNARS_TEST_PROVIDER_KEY=<disposable key>`,
   `GUNNARS_TEST_PROVIDER_MODEL=gemini-3.1-flash-lite`,
   with `GUNNARS_DB_PATH` / `GUNNARS_DATA_DIR` pointing at a disposable root. The key is
   memory-only and the Rust side refuses the override on a production root.
2. **Or an explicit one-time waiver** permitting the encrypted `settings.gemini_api_key`
   ciphertext plus the production `.encryption_salt` bytes to be copied into a disposable root so
   the app itself can decrypt them (the mechanism the earlier DeepSeek/OpenRouter live acceptance
   used). The harness would never read, print, hash or export the value. This is currently
   forbidden by the brief and was not attempted.

Either option also requires a declared per-run cost ceiling and the normal per-request consent.
With no such authorization, the real Gemini workflow, multi-tool/context results, latency, token
usage and cost remain **UNVERIFIED**.

## 6. Gemini multi-tool and context results (C)

**NOT MEASURED for Gemini Direct in this pass.** The requested scenario (Icelandic project
question → project overview → task list → meeting read → cross-reference → grounded answer with
evidence ids → proposed task without auto-creation → consent/approval → durable conversation and
restart) was not executed against a live Gemini provider.

Prior, clearly separate evidence exists for **Gemini 3.1 Flash-Lite via OpenRouter** (not Gemini
Direct), on the 2026-10-07 build, in
`.e2e-tauri/gemini-3.1-flash-lite-hybrid-exploratory-v8.json`:

- route capability `supported`, **103 native schemas** sent;
- conversation, tool use (`list_tasks`), tool-result follow-up, canonical read (`list_rfis`),
  artifact create and one artifact edit case passed;
- the `edit-checklist` artifact case failed with `repair_refused` (`tool_execution_failed`) — a
  model-output/structural-validation failure, not a transport failure;
- overall 5/6 dimensions.

That is prior evidence on an older build. It is not re-certification of the current binary and
not a Gemini Direct result.

## 7. Native-tool versus textual-tool protocol (D)

**Finding: this is a deliberate transport-policy difference, not a demonstrated functional
limitation. No protocol change was made.**

- **Provider adapter:** `src/renderer/lib/geminiService.ts` (`GeminiAdapter` in
  `cloudProviderFactory.ts`). It already accepts `tools`, converts them to Gemini
  `functionDeclarations` in both `chat()` and `streamChat()`, parses `functionCall`, and its stream
  emits the encoded native-tool sentinel. Adapter support is not the gap.
- **Execution entry point:** `agentController.processMessageStream` →
  `nativeToolCapabilityForRequest(provider, model)` (`cloudModelCatalog.ts`) →
  `nativeToolsEnabled`. For Gemini Direct that function returns `'unknown'` unconditionally
  (`provider !== 'openrouter' && provider !== 'deepseek'`), so the agent sends **no native
  schemas** and the generated markdown catalogue + ```action protocol is used, exactly as on
  local. `hybridToolProtocol.test.ts` asserts `gemini` → `'unknown'` and the textual path. The same
  file asserts the textual channel dispatches through the same executor and tool-name gate.
- **Failed request/response contract:** none was observed for Gemini Direct; no live Direct
  request was made. The only Gemini failure in the prior evidence is the artifact-edit
  `repair_refused` case above, which is a content/structure validation refusal.
- **Can existing infrastructure resolve it?** Yes, without a new router/executor: the transport
  and the sentinel are already implemented. The gate would need to return `'supported'` for a
  verified Gemini Direct model (a small verified metadata entry, or reading a real provider
  statement). `probeProviderToolCalling` already exercises the adapter's native path regardless of
  the gate, which is why Settings Test Model can report tool-calling support while the agent stays
  textual — a UX inconsistency worth documenting, not a proven defect.
- **Smallest bounded correction if live evidence supports it:** add a verified capability record
  for `gemini-3.1-flash-lite` Direct, then A/B the same bounded Atlas scenario on textual vs
  native through the existing gate. Not implemented: it changes the transport policy and needs
  live Gemini Direct evidence first.

## 8. Fixture compatibility matrix (E)

All fixture runs use isolated data roots and a localhost deterministic provider unless stated.
They prove plumbing and policy, **not** live model quality.

| Case | Result | Evidence |
|---|---|---|
| Explicit alternative OpenRouter model | PASS (fixture) | `modelPicker.test.tsx` 19 cases (GLM search, both prices, show-more, stale-reply rejection, restart hydration); `cloudProviders.test.ts` |
| DeepSeek Direct | PASS (code/unit); live NOT re-run this pass | explicit selection + no silent rewrite (`defaultCloudRoute`, `cloudProviders`); prior live evidence remains from v3.79.31–.35 and the 2026-11-02 closeout |
| DeepSeek pinned OpenRouter selection | PASS (unit/fixture); live NOT re-run | `defaultCloudRoute.test.ts`; `turnAttribution.test.ts`; prior native 49/49 closeout evidence |
| Custom endpoint | PASS (native fixture) | `cloud-seam-regression.mjs`: cloud seam reached, request model `fake-deterministic-model`, local seam untouched |
| Consent denial / grant | PASS (native fixture, prior run 16/16) | `b2-consent-closure-2026-11-02.json`: prompt before dispatch, request-scoped and conversation-scoped grants, project boundary, Keep local sends nothing, Stop clears, production root untouched |
| Provider timeout / unreachable | PASS (native fixture) | `atlas-e2e-failures.mjs`: local provider genuinely unreachable → no tool, truthful message; `cloudFallback.test.ts` transient/deterministic retry cases; `emptyAnswerVisibility.test.ts` |
| Unauthorized fallback prevention | PASS (unit) | `cloudFallback.test.ts` (identity of the answering provider, mid-stream no splice, retry bounds); `cloudConsent.test.ts` (recipient mismatch fails closed) |
| Streaming and cancellation | PASS (native fixture + unit) | `atlas-e2e-failures.mjs`: Stop before tool execution → no write; post-execution mutation survives reload exactly once; `cloudFallback.test.ts`, `emptyAnswerVisibility.test.ts` |
| Actual provider/model metadata persistence | PASS (unit/contract) | `turnAttribution.test.ts` 9 cases (requested vs reported; never invents; fallback attribution); `agentController` final metadata uses `turnModelMetadata`; `providerIdentityCapture.test.ts`; prior native restart evidence |
| Gemini Direct live | **BLOCKED — see §5** | no live request; no credential available without the forbidden copy |

Focused suites run in this part: **440 passed / 0 failed** (18 files) plus **51 passed / 5
skipped** (7 files; live-gated). `npx tsc --noEmit` 0 errors. Full renderer suite for the P-10
commit: **8,878 passed / 25 skipped / 0 failed** (536 files); Rust **707 passed / 0 failed / 11
ignored**.

## 9. Consent, provider identity and fallback evidence

- One consent boundary (`cloudConsent.ts`): a provider selection is not consent; grants are bound
  to provider/cloud provider/model/recipients/conversation/project/content fingerprint/payload
  digest; missing/mismatched/expired/revoked/headless fails closed.
- One fallback wrapper (`FallbackCloudService`): recipients are filtered against the live grant and
  re-checked at dispatch; the answering provider is the one reported; a mid-stream failure is
  never spliced. DeepSeek is not appended as another primary's fallback.
- Attribution: `model` is the requested identity; `reportedModel` exists only when the provider
  stated it; `modelIdentityVerified` is true only then. The earlier diagnostic mislabel (persisted
  `qwen3.5:4b` on a cloud turn) is fixed at this HEAD — the final assistant metadata is built from
  `turnAttribution`, not `chatModel`.
- Native consent closure (prior run, 2026-11-02): 16/16 checks, production snapshot unchanged.
  Native cloud-seam fixture (this pass): cloud route reached with the configured custom-endpoint
  model; Local made no cloud request.

## 10. Latency, usage and costs

- Live Gemini Direct: **no request, no latency, no tokens, no cost.**
- Fixture runs: deterministic localhost provider — no external provider cost.
- Unit suites: no external cost.
- Had Test Model run, it is bounded at two Gemini requests (`maxTokens` 10 + 256). That ceiling
  was not spent because the live route was not authorized.
- Prior Gemini-via-OpenRouter exploratory evidence does not record a cost figure; prior DeepSeek
  costs belong to the separate 2026-11-02 closeout and are not Gemini costs.

## 11. Demonstrated integration defects

**None proven in this pass.** Two observations are recorded, not claimed as defects:

1. `nativeToolCapabilityForRequest` returns `'unknown'` for Gemini Direct even though the adapter
   supports native tools, so Settings Test Model can say "tool calling verified" while the agent
   uses the textual protocol. Transport-policy inconsistency; no failure was reproduced.
2. `atlas-e2e.mjs` (the full 28-scenario native suite) was attempted and did not complete at the
   first cloud chat turn: no chat request reached the fake cloud seam, while the status-dot probe
   did. The cloud chat path requires an interactive consent decision and that harness does not
   click the consent bar. This is a harness limitation (the suite predates the mandatory consent
   bar for cloud chat), not a product finding; the consent-specific native harness passes 16/16.
   **SUPERSEDED later the same day** by the corrective harness pass recorded in §15 and
   [`HARNESS-CORRECTION-2026-11-02.md`](HARNESS-CORRECTION-2026-11-02.md).

## 12. Documentation updated (uncommitted)

- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` — new §29 (cloud selection, transport status, live
  verification boundary, blocker).
- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` — the same status note in the ONE ATLAS cloud section.
- This report.

No implementation source file was changed for Part 2.

## 13. Remaining limitations

- Gemini **Direct** has never been live-exercised as an Atlas agent turn in this environment;
  multi-tool, Icelandic, evidence, latency, token and cost results are unknown.
- Gemini Direct uses the textual ```action protocol by capability policy; its reliability on
  Gemini is unproven, although the adapter supports native tools and the protocol is shared with
  the proven local/unknown-capability path.
- The production Gemini credential cannot be used for an isolated test under the current brief
  without an explicit waiver or a disposable key.
- Prior Gemini-via-OpenRouter evidence is on an older build and includes one artifact-edit failure
  (`repair_refused`).
- The production selection is DeepSeek Direct; DeepSeek live quality was not re-measured in this
  pass (no new authorization/spend), only its routing and prior evidence were checked.
- Full native cloud-chat fixture through `atlas-e2e.mjs` was blocked by the harness's lack of a
  consent-bar interaction at the time of this pass; the consent gate itself is covered by its own
  16/16 native harness. **This harness limitation is corrected in §15.**
- Fixed-host providers cannot be redirected to a local fixture without changing production
  transport; their native dispatch was not exercised. Live Gemini Direct remains unverified.

## 14. Recommended next bounded action

Obtain **one** of the two authorizations in §5, then run exactly one bounded Gemini Direct
scenario through the existing `one-atlas-cloud-agent-acceptance` shape on a disposable root with
synthetic data and a declared ceiling:

1. Settings → Test Model on Gemini Direct (2 requests) — record auth, connectivity, requested
   model, native probe result and the returned `modelVersion` if present.
2. One Icelandic Atlas turn: project overview → tasks → meeting → grounded answer with evidence
   ids → proposed task (no auto-create) → consent → restart.
3. Repeat once with the capability gate forced to `supported` for an A/B textual-vs-native
   comparison, without changing the production default.
4. Only if the B run is materially better and a live capability statement exists, consider the
   smallest gate correction described in §7.

## 15. Harness correction (later pass, 2026-11-02)

The §11 harness limitation was reproduced and fixed without changing production code. The real
consent prompt is now read, verified against the fixture destination and answered through the real
button; denial is tested as a first-class path. Full record and results:
[`HARNESS-CORRECTION-2026-11-02.md`](HARNESS-CORRECTION-2026-11-02.md).

- `atlas-e2e.mjs` Part 4, Part 10 and the new Part 30 pass through the real consent UI.
- `one-atlas-cloud-fixture-acceptance.mjs`: **34/34** on an isolated fixture (selection, consent,
  dispatch, tool call/execution/continuation, final reply, durable persistence, restart,
  attribution, denial, revocation, isolation, explicit Local; zero external requests).
- `atlas-b2-consent-closure.mjs`: **16/16**, production root unchanged.
- **Live Gemini Direct remains NOT VERIFIED** and still requires a separately authorized test
  credential. No transport policy changed.

## Verdict

**`ROUTING ACCEPTED — LIVE AGENT QUALITY UNVERIFIED`** for the provider route;
**`MULTI-PROVIDER NATIVE HARNESS ACCEPTED`** for the consent-correct test path.
