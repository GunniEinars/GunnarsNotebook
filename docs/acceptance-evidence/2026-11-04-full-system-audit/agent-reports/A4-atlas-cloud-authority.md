# A4 — Atlas, cloud AI, tools, claims and authority (read-only source audit)

**Agent:** A4 · **Method:** source inspection at frozen HEAD. The subagent's shell
was denied, so no command was executed; every "VERIFIED" here means proven by
source reading at the cited lines. **Lead-Architect spot-checks:** A4-F1
(`getCloudService` has no consent call), A4-F2 (`repair.ts` uses
`getCloudServiceWithFallback` with no recipients), A4-F3 (JARVIS prefers
DeepSeek Direct), A4-F4 (legacy writers gated but not advertised) were re-read and
confirmed.

## Findings

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A4-F1 | P1 | VERIFIED (partial coverage) | The ONE consent gate covers chat, follow-up, communications analysis, meeting extraction and chat vision. **13+ feature services call `getCloudService()` directly with no consent/recipient binding**, including photo AI analysis and artifact repair. | `cloudConsent.ts:411-457`, `cloudProviderFactory.ts:446-510`, `photoDocumentationService.ts:357-368`, `atlasGanttService.ts:129`, `multiDocSynthesisService.ts:249,850,896`, `scaffoldService.ts:237`, `weeklyStatusService.ts:256`, etc. |
| A4-F2 | P1 | **VERIFIED (Lead spot-check)** | Artifact structure repair calls `getCloudServiceWithFallback()` with no `allowedRecipients` and no consent; a second provider request can reach a fallback provider the user never authorized, carrying document structure. | `artifacts/repair.ts:331-342,360,376`; callers `toolExecutor.ts:691,847` |
| A4-F3 | P2 | **VERIFIED (Lead spot-check)** | JARVIS workers prefer `createCloudServiceFor('deepseek')` whenever a DeepSeek key exists, regardless of the user's selected provider; no consent import in `lib/jarvis/`. Documented as "DeepSeek Direct preferred" but it is a recipient substitution. | `jarvis/engine.ts:187-211` |
| A4-F4 | P2 | **VERIFIED (Lead spot-check)** | advertised ⊆ gate ⊆ implemented holds, but the gate admits write-capable tools advertised to nobody: `analyze_and_create_tasks`, `delete_rfi`, `delete_risk`, `delete_submittal`, `delete_change_order`, `send_telegram_message`, `scaffold_project_comprehensive`, `refine_scaffold`, `link/unlink_knowledge_base_to_project`, and others. A textual action block naming them is dispatched. | `toolSchemas.ts` (128 schemas; none of these), `agentController.ts:8771,8819,8911` |
| A4-F5 | P3 | SUSPECTED | The write envelope's `targetNamedByUser` matches a name anywhere in `rawUserMessage`, including pasted content; mutation authority still runs first. | `writeEnvelope.ts:455-467`, `toolExecutor.ts:4780-4785` |
| A4-F6 | P3 | VERIFIED (design) | Envelope widens to `unrestricted` on compound/unknown turns by design; the grant is then the boundary. | `writeEnvelope.ts:327-340,563` |
| A4-F7 | P3 | VERIFIED (design) | `wasApplied()` treats an unknown non-empty result shape as applied; only reachable after a granted write; read-back is per-handler. | `toolOutcome.ts:44-59` |
| A4-F8 | P3 | VERIFIED | `cloudConsent.ts` comments contain double-encoded text (`â€”`); valid UTF-8, so the encoding guard cannot see it. Comments only. | `cloudConsent.ts:2,16,69` |

## Verified-strong controls (no finding)

- **Mutation authority:** private WeakSet/WeakMap, forged/cloned refused,
  project binding, single-use reservation, field/value binding, consumption only
  on applied outcome (`mutationAuthority.ts:926-1013,806-830,1097-1112`).
- **Executor ordering:** cancel → cloud egress scope → sandbox → project
  scope/policy → mutation authority → envelope → lifecycle (fresh read) → human
  approval → last cancel → handler (`toolExecutor.ts:4643-4915`).
- **Instruction boundary:** reliable split or write denial; binding on grants,
  envelope and turn policy (`instructionBoundary.ts:235-303`,
  `instructionWriteGate.ts:60-115`).
- **Target/project resolution:** uuid-or-exact-or-ambiguous, no fallback;
  preflight ambiguity dropped; lifecycle fails closed on failed read
  (`targetResolution.ts:168-198`, `entityPreflight.ts:443-474,638-736`,
  `projectAuthority.ts:136-155,219-232`).
- **Claims:** three verdicts, response-claim gating, app-owned text separated
  (`claimCheck.ts:66-78`, `agentController.ts:6036`).
- **Routing:** pinned default only for OpenRouter-with-no-model; explicit
  selection wins; fallback never appends DeepSeek; chat dispatch constrained by
  `allowedRecipients` (`defaultCloudRoute.ts:75-104`,
  `cloudProviderFactory.ts:459-478,540-555`).
- **Errors/identity:** cause classification never guesses; retry excludes
  401/402/403/404; reasoning bounded from live profile; empty stream is a failure;
  requested vs reported identity kept apart (`cloudErrors.ts:66-159`,
  `cloudModelCatalog.ts:173+`, `openAiStyleCore.ts:474-481`,
  `turnAttribution.ts:28-70`).
- **Streaming:** sampled exits yield before returning; only the documented
  cancelled path returns; fence suppression covers the provider-variable family
  (`agentController.ts:1476-1478`, `actionFence.ts:44-73`).

## Classification

| Area | Classification |
|---|---|
| Provider routing | Implemented, source-verified; live NOT TESTED |
| Cloud consent | **PARTIAL** (chat/comms/meeting/chat-vision gated; feature services not) |
| Tool catalogue | Implemented; one-directional invariant; legacy unadvertised writers |
| Mutation authority | Complete |
| Target/project resolution | Complete |
| Result verification | Mostly complete; `wasApplied` fail-open residual |
| Claim verification | Implemented; live-model quality NOT TESTED |
| Streaming/continuation | Sampled-verified |
| Errors/fallback/attribution | Implemented, source-verified |

## Not verified

No build, suite, provider call or native harness was run by this agent. All
runtime behaviour is NOT TESTED here; the Lead Architect's Phase 3 gates cover
the suites.
