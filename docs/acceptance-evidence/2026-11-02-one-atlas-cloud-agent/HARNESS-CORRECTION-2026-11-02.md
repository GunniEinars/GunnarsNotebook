# ONE ATLAS — native consent harness correction and multi-provider readiness

**Date:** 2026-11-02 (later pass)
**Baseline:** branch `feat/atlas-b2-project-intelligence`, HEAD
`ea18271d0c084b75577c1de04fbd56a3dfec1cce`, tree
`0eedb48ba1bf7d159956dcf3877042a979972794`.
**Status:** test-infrastructure correction accepted on the changed source; live Gemini Direct remains
**NOT VERIFIED**. Uncommitted by design. No installer, installation, production launch or push.

This record corrects the limitation reported in
[`ALTERNATIVE-CLOUD-ACCEPTANCE-2026-11-02.md`](ALTERNATIVE-CLOUD-ACCEPTANCE-2026-11-02.md) §11:
the full native Atlas suite stopped at its first cloud chat turn because the harness predated the
mandatory B2 consent bar and never answered it.

---

## 1. Reproduced root cause

`atlas-e2e.mjs` switched the running app to its localhost fake cloud provider, queued a scripted
model reply and waited only for the chat input to re-enable:

```
node .e2e-tauri/atlas-e2e.mjs      (GNN_E2E_ONLY="Part 10")
```

Observed before any correction:

- the fake server received the status-dot probe (`model=fake-deterministic-model`), so the cloud
  provider WAS configured and reachable;
- it received **no chat request** carrying the user's turn;
- `sendChatMessage` timed out after 30 s with `chat turn did not finish within the timeout`.

A one-off DOM probe during the stall measured the real interaction:

| Field | Observed value |
|---|---|
| `data-testid` | `cloud-consent-bar` |
| trigger | `cloud_route` |
| provider | `openai-compatible` |
| model | the configured fixture model |
| endpoint | the fixture base URL + `/v1` |
| scope / project | `project` / the open project id and name |
| buttons | `cloud-consent-keep-local`, `cloud-consent-allow-conversation`, `cloud-consent-allow-request` |
| provider requests before the click | 4 ambient requests, **0** carrying the turn |
| provider requests after the click | 5; the new request carried the fixture model |

**Exact expected interaction:** read the prompt, verify the disclosed destination, then click the
real `cloud-consent-allow-request` (or `allow-conversation`/`keep-local`) button. The cloud dispatch
happens only after that click. The harness was not doing it.

## 2. Minimal correction

One shared interaction, no second consent system:

- **[`.e2e-tauri/lib/cloud-consent.mjs`](../../../.e2e-tauri/lib/cloud-consent.mjs)** reads the
  real bar's disclosure (`provider`, `model`, `endpoint`, `fallbacks`, `scope`, `project`, trigger,
  visible text, button ids), refuses a prompt that does not match the harness's expected fixture,
  proves the provider request count is stable while the prompt is open, and clicks the real button.
  With no expected destination configured it REFUSES rather than approving.
- **[`.e2e-tauri/atlas-e2e.mjs`](../../../.e2e-tauri/atlas-e2e.mjs)** uses it in `sendChatMessage`.
  It answers each DISTINCT prompt id once (a turn can raise `cloud_route` and then `follow_up`),
  binds approval to the fixture provider/model/endpoint and the current project route, and returns
  the consent metadata and dispatch delta to the scenario. Part 10 now also asserts the disclosure,
  the zero-request window before approval, the durable operation log, the cloud attribution and the
  final reply. A new **Part 30** proves denial, no-write denial, a fresh prompt on the next turn,
  and the harness's own refusal of an unexpected destination.
- **[`.e2e-tauri/lib/atlas-db.mjs`](../../../.e2e-tauri/lib/atlas-db.mjs)** is the shared read-only
  reader for `ai_conversations` / `ai_operations_log`, used by the fixture harness.
- **[`.e2e-tauri/one-atlas-cloud-fixture-acceptance.mjs`](../../../.e2e-tauri/one-atlas-cloud-fixture-acceptance.mjs)**
  is the reusable deterministic counterpart to the real-cloud journey. It runs the production chat
  path against the existing fake model server and proves selection, consent, dispatch, tool call,
  execution, continuation, final reply, durable persistence, restart, attribution, denial,
  revocation, project isolation and explicit Local. It makes no external request.

No production source file was changed. No consent state is written directly; no gate is disabled.

## 3. Results

### 3.1 Fixture native acceptance — PASS

`node .e2e-tauri/one-atlas-cloud-fixture-acceptance.mjs` — **34/34 assertions**, isolated
`GUNNARS_DATA_DIR`, no external provider:

| Proof | Result |
|---|---|
| Cloud provider/model selection in effect | PASS (`openrouter` / `openai-compatible` / fixture model) |
| Real consent prompt names provider, model, endpoint, project scope | PASS |
| No provider request while the prompt is open | PASS (0) |
| Approval causes dispatch | PASS (2 cloud requests: primary + `follow_up`) |
| Tool call received | PASS (`list_tasks`) |
| Tool executed once against real SQLite | PASS (1 row, correct project) |
| Tool result continues to a second model call | PASS (second request carried the real list result) |
| Final assistant reply rendered and persisted | PASS |
| Durable attribution | PASS (`model=fixture-cloud-model`, `route=cloud`, `provider=openai-compatible`, provider-reported model recorded) |
| Consent denial sends nothing | PASS (0 requests, "Nothing was sent to the cloud model") |
| Denial writes nothing | PASS |
| Conversation grant covers the next turn | PASS (no second prompt, 1 dispatch) |
| Clear-chat requires fresh consent | PASS |
| Restart preserves the conversation and attribution | PASS (same content/model after a real process restart) |
| Restart does not inherit consent | PASS (fresh prompt) |
| No decoy project data in any request | PASS |
| Explicit Local: no prompt, no cloud request | PASS (local seam received 1; cloud 0) |

Evidence: [`fixture-native-acceptance.json`](fixture-native-acceptance.json).

Note: the custom-endpoint URL/model are renderer state, not SQLite columns. The harness re-asserts
the same fixture configuration after restart (configuration is not consent) and tests consent
memory separately. The durable conversation, metadata and provider key survived the restart.

### 3.2 Existing native suites — PASS

- `GNN_E2E_ONLY="Part 4"` (the cloud working-set path): **PASS**, with `cloud_route` and
  `follow_up` prompts answered through the real UI.
- `GNN_E2E_ONLY="Part 10"` (cloud tool-policy): **PASS**, 14 assertions.
- `GNN_E2E_ONLY="Part 30"` (new denial scenario): **PASS**, 10 assertions.
- `atlas-b2-consent-closure.mjs`: **16/16**, production data root unchanged
  (`dataChanged:false`, `localChanged:false`).

### 3.3 Full legacy `atlas-e2e.mjs` — consent path PASS, remaining failures classified

The full suite now passes its cloud turns (Part 4 and Part 10, including `cloud_route` and
`follow_up` consent), so the reported blocker is gone. It still aborts at **Part 22** with
`Approve button not found`.

A bounded correction (left **uncommitted** for review) fixes the two cases that are genuinely stale
TEST DATA:

- **Part 14 (positive control):** the "id and name genuinely agree" create is now asked from the
  named project's page. The chat is project-scoped, so asking for a row in another project from the
  Active Page conversation is refused by design.
- **Part 16:** the request now names `deadline_review`, so it no longer collides with the
  deterministic `get_project_overview` route (which is intentional B2 behaviour and intercepts
  "Run deadline review for this project").

Both corrected parts pass in isolation. The remaining failures are **not** stale ids, and were
deliberately not rewritten to hide them:

- **Parts 6, 9, 11 — task update by title is not authorisable through a chat grant.** A task has no
  reference number, and `entityPreflight` deliberately excludes task titles (short, duplicated
  across projects). `resolveChatMutationAuthority` therefore issues no binding grant, and the
  executor's `resolveWriteTarget` name tier is never reached. Supplying the canonical id in the
  model call does not help: the grant is never created. This is an authority-coverage gap, not
  fixture drift.
- **Parts 12, 13 — the HTTP bridge fails every write closed.** `/v1/notebook/chat/completions` and
  `/v1/notebook/analyze` execute through `renderer_bridge`, which deliberately supplies NO
  `mutationAuthority` (2b-1). Their project-resolution positives cannot pass until the bridge
  carries the originating user message (2b-3).
- **Part 18 — `watch_for_event` has no chat grant family.** It is advertised and gated but has no
  `REGISTER_GRANTS` entry, so the grant resolver cannot authorise it; the watch is never created.
- **Parts 19–22 — `create_mission` has no chat grant family.** The same gap prevents Mission
  creation, so the Mission lifecycle/activity/proposal scenarios cannot run.

The consent-correct path is covered by the focused Parts 4/10/30 and by the fixture harness above.
The legacy suite verdict is **PARTIAL**: consent and provider routing are proven; the remaining
failures are application/authority coverage gaps recorded for a separate remediation.

### 3.4 New deterministic tests — PASS

- `src/renderer/tests/cloudConsentProviders.test.tsx` — 6/6. The real `CloudConsentBar` renders the
  actual provider label, model, endpoint, project/portfolio scope, fallback list and the three real
  buttons for OpenRouter, DeepSeek Direct, Gemini Direct and a custom endpoint; "Keep local" closes
  the prompt and creates no grant.
- `src/renderer/tests/geminiTransportChannelComparison.test.ts` — 4/4. Gemini's textual channel
  (no `tools`, action fence) and the adapter's native channel (`functionDeclarations` →
  `functionCall`) produce the **same** canonical `{ name, args }` call; production policy remains
  textual (`nativeToolCapabilityForRequest('gemini', …) === 'unknown'`); an omitted `tools` sends no
  tools.

### 3.5 Focused verification — PASS

- `npx tsc --noEmit` — **0 errors**.
- Focused Vitest: `defaultCloudRoute`, `cloudProviders`, `cloudFallback`, `cloudConsent`,
  `turnAttribution`, `providerIdentityCapture`, `atlasRuntime`, `cloudConsentProviders` and
  `geminiTransportChannelComparison` — **235 passed / 0 failed** (9 files).
- `atlas-b2-consent-closure.mjs` — **16/16**, production root unchanged. The rerun evidence is
  preserved at [`b2-consent-closure-rerun-2026-11-02.json`](b2-consent-closure-rerun-2026-11-02.json).

## 4. Provider matrix — fixture vs contract

| Route | Selection | Consent disclosure | Native dispatch | Tool path | Real model |
|---|---|---|---|---|---|
| Custom OpenAI-compatible endpoint | NATIVE VERIFIED | NATIVE VERIFIED | NATIVE FIXTURE (this harness) | NATIVE FIXTURE (textual action block) | NOT VERIFIED (fixture) |
| Explicit Local (`qwen3.5:4b`) | NATIVE VERIFIED | N/A (no prompt — correct) | NATIVE FIXTURE (local seam) | Local path unchanged | NOT VERIFIED (fixture) |
| Pinned OpenRouter `deepseek/deepseek-v4.1-flash-1017` | CONTRACT VERIFIED | CONTRACT VERIFIED (component) | NOT EXERCISED — fixed host cannot be redirected to a fixture without changing production transport | CONTRACT VERIFIED (native metadata/adapters) | NOT VERIFIED |
| DeepSeek Direct `deepseek-flash` | CONTRACT VERIFIED | CONTRACT VERIFIED (component) | NOT EXERCISED — fixed host | CONTRACT VERIFIED (`openAiStyleCore`, native tools) | NOT VERIFIED live in this pass |
| Gemini Direct | CONTRACT VERIFIED | CONTRACT VERIFIED (component) | NOT EXERCISED — fixed host; no authorized test credential | Production policy = TEXTUAL; native adapter capability proven deterministically | **NOT VERIFIED — LIVE GEMINI AUTHORIZATION REQUIRED** |
| Alternative OpenRouter model | CONTRACT VERIFIED (explicit model preserved) | CONTRACT VERIFIED (component) | NOT EXERCISED — fixed host | CONTRACT VERIFIED where metadata supports tools | NOT VERIFIED |

Read this matrix literally: fixture tests establish the application contract, never model quality,
and never a live provider result.

## 5. Gemini textual/native comparison

Production keeps `nativeToolCapabilityForRequest('gemini', …) = 'unknown'` and therefore the
textual ```action channel. The adapter's native channel works when schemas are supplied, but a
working adapter is not a provider capability statement. The deterministic comparison proves both
channels converge on the same executor call shape, so a future gate change is a transport decision,
not a second execution path.

**Any change to that gate requires an authorized live Gemini Direct run first.** None was made.

## 6. Live boundary

No production Gemini credential, encrypted settings value or `.encryption_salt` was read, copied,
decrypted or exported. No external provider request was made. Live Gemini Direct remains
**NOT VERIFIED**; the next action is a separately authorized disposable test credential (or an
explicit one-time waiver) and one bounded synthetic scenario recording provider/model, latency,
usage, cost and outcome.

**Supported mechanism for an independently authorized credential.** The existing isolated override
is `GUNNARS_TEST_PROVIDER=gemini` with `GUNNARS_TEST_PROVIDER_KEY=<operator secret>` and
`GUNNARS_TEST_PROVIDER_MODEL=gemini-3.1-flash-lite`. The Rust `test_provider` path keeps it in
process memory only, refuses the production root, and never persists or logs it. The production
encrypted credential and encryption salt must still not be read, copied or decrypted.

**Bounded multi-tool test to run once authorized.** Start the isolated instance with the override and
a fresh `GUNNARS_DATA_DIR`, seed one project with one task and one RFI, then send one turn that
(a) lists the register, (b) updates one row by the canonical id the app resolved, and (c) continues
after the tool result. Approve through the real consent UI. Assert: `ai_model_performance` records
`gemini` and the configured model; the tool executed and the continuation ran; exactly one row
changed; the durable message carries the verified attribution; no OpenRouter or local call occurred;
the production root is byte-identical; and the AI ledger records latency, usage and cost. The
transport/credential half is already covered by `atlas-acceptance-ordinary-chat-live.mjs`; the
multi-tool half reuses the fixture harness's tool-continuation contract.

## 7. Limitations

- Fixed-host providers cannot be redirected to the local fixture without changing production
  transport; their native dispatch is therefore covered by selection/adapter/component tests, not a
  native fixture turn.
- The fixture harness proves the application contract only. It cannot establish model quality.
- The Gemini textual channel remains unproven against a live Gemini Direct endpoint.
- The real-cloud harness (`one-atlas-cloud-agent-acceptance.mjs`) still needs the configured
  provider credential for a live run; it now shares the same consent interaction contract.

## Verdict

**`MULTI-PROVIDER NATIVE HARNESS ACCEPTED`** — consent-correct native path established and
exercised; **LIVE GEMINI DIRECT NOT VERIFIED**.

Legacy suite: **`CLOUD HARNESS CLOSED — LEGACY E2E PARTIAL`** — the cloud consent path and the
provider-routing contract pass; the two genuinely stale fixtures were corrected (uncommitted), and
the remaining failures are application/authority coverage gaps recorded in §3.3 for a separate
remediation.
