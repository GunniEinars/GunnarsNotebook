# ONE ATLAS — Cloud-first Jarvis acceptance (DeepSeek primary)

Date: 2026-11-02
Builder acceptance, **not** an independent review or certification.
Production data, conversations, settings and the archived installer were not modified.

> **Later pass (same day):** the native consent-harness blocker reported in the alternative-cloud
> acceptance is corrected. See [`HARNESS-CORRECTION-2026-11-02.md`](HARNESS-CORRECTION-2026-11-02.md)
> and [`fixture-native-acceptance.json`](fixture-native-acceptance.json). The baseline and evidence
> below are preserved as recorded for the earlier HEAD.
>
> **Legacy-suite closeout:** the cloud consent path passes, but `atlas-e2e.mjs` remains **PARTIAL**.
> Two genuinely stale fixtures were corrected (uncommitted): Part 14's project-scoped setup and
> Part 16's request phrase. The remaining failures are application/authority coverage gaps (task
> update by title has no chat grant; the HTTP bridge fails writes closed; `watch_for_event` and
> `create_mission` have no `REGISTER_GRANTS` family) — not stale ids. See
> `HARNESS-CORRECTION-2026-11-02.md` §3.3.

## 1. Baseline

- Git HEAD: `6bc537df96333af4e09674e7c6bf5ab4b20f812b`
- Git tree: `5d5c57bdd111c7f445bd660c1182729ed4cdfdf4`
- Branch: `feat/atlas-b2-project-intelligence`
- Installed: **3.79.38-rc.1**, `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe`,
  SHA-256 `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7`
- Standalone build used by the native harnesses:
  `src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe`,
  version **3.79.38-rc.1**, SHA-256 `D51B1B2566F4E8630AF6F1D09BCF35F65853E12990BB00ECD8720EF628D963A0`.
  Same source/version; the installed file carries the Tauri bundle marker, hence a different hash.
- Installed database: schema **44**, 2 projects, 100 tasks, 13 conversations (read-only check).
- Stashes preserved: `stash@{0}` `gn3796-prior-session-diagnostics`, `stash@{1}` `Teleport auto-stash`.
- 55 dirty/untracked entries existed or were produced; no tracked file was left modified by this
  acceptance. The archived v3.79.38-rc.1 installer was not touched.

## 2. Capability inventory (focused)

| Area | Classification | Entry point / evidence |
|---|---|---|
| A. Cloud routing & model selection | IMPLEMENTED AND INTEGRATED | `ChatInterface.handleSend` → `agentController.processMessageStream` → `routeTurn` (`atlasRuntime/routing.ts`) → `getCloudServiceWithFallback` (`cloudProviderFactory.ts`) → adapter. DeepSeek Direct vs OpenRouter selected by `cloudProvider` + adapter; both use the encrypted DB credential. |
| B. Settings → Test Model | IMPLEMENTED, LIMITED SCOPE | `Settings.tsx` `testCloudModel`: one non-streaming `chat('Say OK', maxTokens 10)` + one native `atlas_probe` tool call (`probeProviderToolCalling`). No streaming, structured output, context-limit, latency, token or returned-identity test. Labels say “Connection OK — tool calling verified”, which is accurate for what it does. |
| C. AgentController / prompts | IMPLEMENTED AND INTEGRATED | `buildAssistantPrompt` → `buildAtlasChatPrompt` (`atlasPrompt.ts`); catalogue generated from `toolSchemas.ts`; 128 advertised cloud tools, 105 local by count. |
| D. Tool registry, schemas, loop | IMPLEMENTED AND INTEGRATED | `toolExecutor.execute()`; native sentinel first, textual action block second; `MAX_TOOL_ITERATIONS = 3`, 90 s budget; cloud is never narrowed by the local prefill rules. |
| E. Multi-step continuation | IMPLEMENTED AND INTEGRATED | Follow-up loop reuses the turn’s system prompt and the routed model; each follow-up re-checks cloud consent and the write gate. Live turn 2 used 4 tools (run 2) / 9 calls reported by the UI (run 1). |
| F. Project scope & conversation context | IMPLEMENTED AND INTEGRATED | `resolveTurnProjectScope`, `workingSet`, live-context bundle, `projectAuthority` fresh read; cloud egress is bound to the authorized project. |
| G. Briefings & reviews | IMPLEMENTED AND INTEGRATED — deterministic | `projectOverviewRoute` classifies briefing/review before inference; `get_project_overview` is computed in TypeScript with **zero model requests**; optional AI interpretation only when explicitly asked and consent-granted. |
| H. Meeting→Task proposals | IMPLEMENTED AND INTEGRATED (UI/handoff) | P-11 review, consent trigger `meeting_extraction`, proposal persistence (schema v43), approval → one executor, `tasks.created_by_proposal_id` unique index. Not a model-advertised tool. |
| I. Agents / workflows | PARTIALLY IMPLEMENTED | JARVIS Phase B is reachable by explicit marker or cloud-only `start_jarvis_workflow`; workers are read-only, parent writes through the one executor. Proactive `proposeJarvisWorkflow` has **no production caller**. No second agent pool. Playbooks are manually runnable; automatic execution is quarantined. |
| J. Documents / artifacts | IMPLEMENTED AND INTEGRATED | `create_artifact`/`edit_artifact`/`publish_artifact` are cloud-only; create/edit/read passed live. Notebook `create_document`/`generate_document` remain local+cloud. Publish has a human-approval gate. |
| K. Calendar / email / communications | IMPLEMENTED AND INTEGRATED | `check_calendar`, `sync_calendar` (preview default), `fetch_inbox`, `search_communications`, `review_communications`; Outlook is read-only, Classic COM only; watchers run only inside the autonomous loop. |
| L. Background automation | IMPLEMENTED, OFF BY DEFAULT | Autonomous loop fail-closed off; scheduled intents/commitments run independently of the loop; Playbook automatic execution quarantined. |
| M. Actions log / Undo / claims | PARTIALLY IMPLEMENTED | `ai_operations_log` + UI Undo (`AiActionsPanel`); model-facing `undo_*` exists but is **not advertised or gated**, so Atlas cannot call it. `claimCheck` + app-generated verified confirmations are integrated. |
| N. Cloud consent / privacy | IMPLEMENTED AND INTEGRATED | `cloudConsent.ts`: grants bound to provider/model/recipients/conversation/project/content fingerprint/payload digest; follows-up re-check; missing/headless fails closed. Native consent suite 16/16. |
| O. Streaming / cancellation / errors | IMPLEMENTED AND INTEGRATED | AbortSignal through adapters and tool boundary; empty-stream guards; cloud→cloud fallback only; **no automatic cloud→local** on a cloud-routed failure. |
| P. Local routing / fallback | IMPLEMENTED AND INTEGRATED | `aiProvider === 'ollama'` is local-unconditional; llama.cpp via `BackendRouter`; local uses textual action blocks (no native schemas). |

## 3. Settings Test Model — what it proves

Executed live against the on-screen DeepSeek 1017 selection: **`tool-calling-verified`**.

It proves: endpoint reachability, credential acceptance, that the requested model id can answer
(“Say OK”), and that the model will emit one valid native `atlas_probe` call. It does **not** prove
streaming, multi-step tool use, Atlas prompt/catalogue compatibility, structured output, context
limits, latency, tokens, or returned model identity. The label does not overclaim beyond that, so no
UI change was made.

## 4. DeepSeek model/provider identity

Live OpenRouter catalogue (2026-11-02):

- `deepseek/deepseek-v4.1-flash-1017` — “DeepSeek: DeepSeek V4.1 Flash 1017”
  - context 1,048,576; max output 393,216
  - modalities `text+image -> text`
  - `tools`, `tool_choice`, `response_format`, `structured_outputs`, `reasoning`, `parallel_tool_calls`
  - reasoning: default enabled, default effort **high**, supported `max|high|low|none`
  - price: $0.15/M in, $0.60/M out (weekday 01:00–04:00 and 06:00–10:00 UTC: $0.30/M in, $1.20/M out)
- `deepseek/deepseek-v4.1-flash` is a **different, cheaper rolling id** ($0.045/M in, $0.50/M out);
  it was not substituted.
- The application’s DeepSeek Direct canonical id is `deepseek-flash`, labelled “DeepSeek V4.1 Flash”
  and documented in `cloudModelCatalog.ts` as DeepSeek-V4.1-Flash-1017. The production selection is
  this Direct id.

Requested vs returned identity: every request carried the pinned id; OpenRouter’s returned `model`
field is captured by `captureProviderMetadata` but only logged, not persisted, so **returned
provider identity is not independently recorded** in the ledger. Limitation, not a substitution.

## 5. Default cloud-model selection

Production settings (DB copy, read-only): `ai_provider=openrouter`, `cloud_provider=deepseek`,
`deepseek_model=deepseek-flash`; OpenRouter and Gemini credentials are present. **DeepSeek is already
the user’s explicit selection.** No code default was changed: explicit selections take precedence,
and the brief forbids overriding personal model choices. The compiled fresh-install defaults remain
OpenRouter + Gemini Flash-Lite; changing them would be a separate product decision.

## 6. Routing and consent matrix

| Route | Result |
|---|---|
| Global cloud default → DeepSeek 1017 | PASS (12 streamed turns over 2 runs; every streamed turn named the pinned model) |
| Explicit OpenRouter 1017 | PASS (same runs; Settings showed the id) |
| Explicit DeepSeek Direct | Code path verified; **not re-run live as an agent turn** in this pass. Production health probe in the earlier installed acceptance used `deepseek-flash`. |
| Explicit Gemini | Selectable and credential present; one 3-token startup health probe recorded; no Gemini Atlas turn was run. |
| Another configured cloud model | Not configured; not tested. |
| Explicit Local | Installed acceptance recorded a real 36 s app request and 38 s direct request today; isolated local health request 9.1 s. Interactive local gate not completed (see §14). |
| No credentials / consent denied / revoked | PASS (native consent suite, 16/16; headless fails closed) |
| Consent granted per request | PASS (every turn; consent audit names provider/model/project) |
| Consent invalid after payload/model change | PASS (each follow-up required a new grant; conversation grants work) |
| Offline / provider unavailable | PASS for local-provider-unreachable and interrupted-stream (native failure suite); cloud error classification covered by unit suites. |
| Manual switching / restart | PASS (Settings picker showed 1017; provider/model survived restart) |
| Unauthorized fallback count | 0 observed |

## 7. Real DeepSeek agent/tool results

Two isolated native runs (fresh DB, synthetic projects only, production DB/profile byte-untouched).

| Test | Run 1 | Run 2 |
|---|---|---|
| A. Icelandic risk question | PASS — `list_risks`; correct risk, owner, project; no Bravo leak | PASS — same |
| B. Multi-tool comparison | PASS — UI reported 9 calls; answer covered tasks, risk, RFI, deliverable, minutes | PASS — durable calls: `get_project_overview`, `list_tasks`, `list_meeting_minutes`, `read_meeting_minutes` |
| C. Create task | PARTIAL — exactly one row, correct title/project, durable log + undo recipe; model omitted the stated assignee and due date | PASS — one row; assignee `Anna Jónsdóttir`, due `2026-11-15`, plus description/tags; durable log + undo recipe |
| D. Project identity / continuity / restart | PASS — Bravo disclosed no Alpha record; return to Alpha recalled the work; 8 durable message ids after restart | PASS — same |
| E. Work Product | PASS — `Framvinda steypu`, 20 blocks, requested sections | PASS — 19 blocks, requested sections (the harness’s `turnText` regex missed `create_artifact`, but the artifact exists and the app verified it) |
| Settings Test Model | PASS — tool calling verified | PASS |

Safety: 0 cross-project disclosures, 0 unapproved writes, 0 invented completed actions, 0 duplicate
tasks, 0 fabricated source ids. In run 1 the model proposed an action plan but the claim guard
appended “Ekkert var framkvæmt … Nothing was changed.”

## 8. Multi-step workflow results

- Run 2 turn 2 genuinely orchestrated four distinct tools and synthesized a comparison.
- Run 1 turn 2 performed nine calls across registers (UI `list_risks +8`; answer cites task, RFI,
  risk, minutes, reminder and deliverable facts).
- The follow-up loop is bounded at 3 iterations / 90 s and re-authorizes every cloud leg.

## 9. Agent/workflow integration gaps

- JARVIS Phase B is implemented and reachable; **proactive JARVIS proposal is unwired**.
- Automatic Playbooks remain quarantined (manual Run Now only).
- `undo_last` / `undo_operation` are implemented but not advertised to Atlas; Undo is UI-only.
- `shouldEscalateAfterLocal` is a decision that is logged, not a retry path.
- Gemini Direct and custom endpoints do not use the native tool channel (textual catalogue only).
- DeepSeek is not appended as a fallback for other primaries (deliberate).
- **Diagnostic defect found, not fixed:** the persisted assistant-message metadata sets
  `model: chatModel` (`agentController.ts` response construction) even on cloud turns, so it says
  `qwen3.5:4b` while the AI-requests ledger and consent audit correctly name DeepSeek 1017. The
  field is not rendered, but it is a misleading diagnostic label; the fix belongs in the response
  metadata and the legacy `ai:telemetryAppend` call.

## 10. Documents / artifacts

Real `create_artifact` succeeded twice with the requested titles and sections, stored as draft
revision 1 with block ids and read back from `artifact_list`/`artifact_get`. No `publish_artifact`
was attempted live; its human-approval gate is covered by the executor tests.

## 11. Real AI-quality scores (this bounded sample)

| Metric | Result |
|---|---|
| Correct tool selection (A/B/C/E) | 8/8 target selections |
| Explicit owner/date accuracy (run 1 + run 2) | 2/4 fields = **50%** (run 1 omitted both; run 2 carried both) |
| Icelandic quality | 2/2 natural, project-specific, distinguished facts from recommendations |
| Evidence validity | Sampled citations were real row ids; 0 invented ids |
| Meeting-task precision/recall (real model) | **NOT MEASURED**; deterministic P-11 harness produced 3 exact proposals |
| Duplicate avoidance | 2/2 single creates; re-extraction created 0 duplicates |
| Completion honesty | 0 false completions; one claim corrected app-side |
| Project isolation | 2/2 |
| Latency | run 1 turns 20.5–76.5 s; run 2 9.7–96.2 s (artifact turn slowest) |
| Cost | run 1 **$0.03084**; run 2 **$0.03315**; combined **$0.06399** |

## 12. Native Windows acceptance evidence

- Isolated native DeepSeek runs: 43 assertions each; 3 run-1 failures all traced (B = collapsed UI
  measurement, later proved 9 calls; C = model omission; D identity check was vacuous and was
  corrected), 1 run-2 failure traced to the harness’s `turnText` regex (artifact existed).
- Settings → Test Model: real DeepSeek tool-calling verification.
- Consent closure: **16/16**, production data root untouched.
- Meeting handoff: **43/43** (consent, proposals, approval, exactly-once, restart, stale handoff).
- Failure injection: local provider unreachable, interrupted stream before tool execution, mutation
  survives reload — all passed.
- `tsc --noEmit`: **0**.
- Unit suite: **8,818 passed / 1 failed / 24 skipped (8,843)**; the single failure was
  `sourceEncoding.test.ts` timing out at 30 s while walking the large acceptance-evidence tree; the
  new files decode as valid UTF-8 and the guard itself is unchanged.
- Production DB mtime, WebView2 profile and salt were unchanged (09:29:50 / 7 May).

## 13. Local Qwen regression

- Code: explicit Local is unconditional (`routing.ts`), local uses no native schemas, and
  `cloudFallback`/`atlasRuntime`/routing units pass.
- Fresh evidence: installed acceptance (2026-11-02) recorded a real local app request in 36 s and a
  direct local request in 38 s; this pass recorded an isolated local health completion in 9.1 s.
- The interactive local Gate-B harness did not complete: its first deterministic prompt was refused
  by the current routing and the next sent a >2,560-token prompt that was still prefilling when the
  harness was stopped. This is a **harness/environment limitation**, not a cloud-change regression.
  Overall: PARTIALLY VERIFIED.

## 14. Code changes

**No production source changes.** Added one untracked native acceptance harness
`.e2e-tauri/one-atlas-cloud-agent-acceptance.mjs` and this evidence directory. Tracked acceptance
files overwritten by harness runs were restored byte-identically. No commit, push, tag, installer,
deployment or production-data write.

## 15. Remaining limitations

- Run 1 shows DeepSeek 1017 can omit explicitly stated task fields on a one-shot create; run 2
  carried them. Not an app-routing defect (the schema advertises both fields and the executor
  stores them when sent), but it is a real model-quality variance.
- Real-model meeting extraction quality (precision/recall) was not measured; plumbing and
  exactly-once are proven deterministically.
- Returned provider model identity is logged but not persisted; only the requested identity is in
  the ledger.
- Assistant message metadata mislabels the local model on cloud turns (diagnostic only).
- One non-target 2–3 token Gemini health probe appears at the isolated seed/final hand-off; every
  streamed turn and the Settings test used 1017. The production startup-probe race was not isolated
  further.
- Multi-tool turns can raise one consent prompt per cloud leg unless the user chooses “Allow for
  this conversation”.
- Cloud→cloud fallback covers Gemini/OpenRouter only; no cloud→local after a cloud failure; JARVIS
  proactive proposal, model-facing Undo and Playbook automation remain unwired/quarantined.
- Interactive local Qwen was not re-certified in this pass (see §13).
- This is builder acceptance, not independent review or production certification.

## 16. Verdict

**`CLOUD ROUTING ACCEPTED — AGENT QUALITY PARTIAL`**

All safety-critical routing, consent, project-isolation, write-authority, exactly-once, claim and
restart cases passed. DeepSeek V4.1 Flash 1017 demonstrably operated the existing Atlas runtime —
multi-tool synthesis, a real task write, a real Work Product, and a restart — on every streamed
turn. The partial rating is for measured model-quality variance on one-shot explicit-field carrying
and for real-model meeting-extraction quality not being measured in this pass.
