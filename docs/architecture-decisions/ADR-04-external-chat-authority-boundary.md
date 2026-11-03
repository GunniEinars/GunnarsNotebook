# ADR-04 — External chat authority boundary (HTTP / Telegram)

**Status:** ASSESSMENT — **no production bridge write-authority change was made.**
**Date:** 2026-11-03
**Scope:** the existing renderer, HTTP/Notebook API, operator API and Telegram chat surfaces.
**Related:** [`ATLAS_RUNTIME_CURRENT_STATE.md`](../ATLAS_RUNTIME_CURRENT_STATE.md) §35,
[`ATLAS_MISSION_CHAT_AUTHORITY.md`](../ATLAS_MISSION_CHAT_AUTHORITY.md),
[`architecture-discovery/03-atlas-execution-pipeline.md`](../architecture-discovery/03-atlas-execution-pipeline.md),
[`ATLAS_B2_FINAL_CONSENT_CLOSURE.md`](../ATLAS_B2_FINAL_CONSENT_CLOSURE.md),
[`ATLAS_3_79_20_OPERATOR_RELIABILITY.md`](../ATLAS_3_79_20_OPERATOR_RELIABILITY.md).

> **This document is evidence and a proposed contract.** Anything under
> “Proposed contract” is **not implemented**. Current-state claims are marked
> PROVEN (read from source or reproduced natively) and NOT VERIFIED where no run
> was made.

---

## 1. The question

ONE ATLAS is cloud-first, and its renderer chat is governed by a layered write
authority: trusted message provenance, an instruction/content boundary, a
per-turn mutation grant, a write envelope, project lifecycle, target resolution,
human approval for high-impact actions, cloud consent, `wasApplied`, and the
claim verifier. Telegram and the HTTP endpoints are **outside** that surface.

The question is not “can Telegram reach the executor?” — it can. It is:

> **Can an external chat surface establish the facts the renderer authority
> depends on well enough to let a MODEL-originated write proceed?**

Passing a raw user-message string into an authority resolver is not sufficient.
A caller must prove that the instruction came from the authenticated user, that
the project/conversation is the one the user meant, that the target is canonical,
and that a person approved a high-impact act if one was asked for.

---

## 2. Execution-path inventory (PROVEN)

| Surface | Transport → entry | Chat runtime | Tool execution | Write authority today |
|---|---|---|---|---|
| Global Atlas | `ChatInterface.tsx:1844` → `agentController.processMessageStream` | **Same Atlas runtime** (`classifyTurn`, capability, envelope, grants, prompt, follow-up, claim check) | `toolExecutor` with the turn’s `mutationAuthority`, `mutationPolicy`, `writeEnvelope`, `projectScope` | Full, via the renderer contracts |
| Notebook Atlas | `EnhancedChatPanel.tsx:1278` → `processMessageStream` | Same Atlas runtime | Same executor contracts | Full (typed `extract_tasks` is a narrower path) |
| Operator API | `POST /atlas/turn` (`api_server.rs:2719`) → `renderer_bridge::run_turn_via_renderer` (`renderer_bridge.rs:563`) → `rendererToolBridge.handleTurnRequest` (`rendererToolBridge.ts:333`) → `processMessageStream` | **Same Atlas runtime** | Same executor contracts | Full renderer authority, but headless: no interactive consent, high-impact approval renders in the app window |
| Notebook API / Telegram chat | `telegram_bot.rs:handle_text` (`:1361`) → `POST /v1/notebook/chat/completions` (`api_server.rs:366`) | **NOT the Atlas runtime**: `NOTEBOOK_SYSTEM_PROMPT` + the local inference backend | `execute_via_renderer` (`rendererToolBridge.handleRequest`, `:120`) | **None**: the bridge supplies no `mutationAuthority`; every write fails closed |
| Catch-Up analyze | `POST /v1/notebook/analyze` (`api_server.rs:1041`) | Catch-Up prompt + local backend | `execute_catchup_actions` → `execute_via_renderer` | **None** for the same reason |
| Direct integration writes | `POST /v1/tasks`, `/v1/notes`, `/v1/transmittals`, `/v1/email-register` (`api_server.rs:1599-1837`) | No model | Direct Rust commands (`task_create`, `note_create`, `transmittal_create`) | **No Atlas authority at all**; validated project reference only |
| Autonomous loop / Playbooks / JARVIS / Workflow Rules | own runtimes | Not `processMessageStream` | `toolExecutor` directly with a bounded origin | Existing bounded authorities; out of scope here |

**PROVEN consequence:** the “one assistant” rule is a **tool-executor** statement,
not a prompt statement. Telegram uses the ONE executor and the ONE reply claim
verifier; it does **not** use the Atlas identity/prompt, the Atlas conversation,
or the Atlas mutation authority.

---

## 3. Where the authority is actually built (PROVEN)

The renderer path builds everything before inference:

1. **Provenance.** `resolveTurnAuthorityInput` (`agentController.ts:1556`) separates
   the model prompt from the operator’s own `userMessage`. A legacy caller with no
   `userMessage` gets an empty authority message; document text cannot authorise a write.
2. **Instruction/content boundary.** `splitInstructionAndContent` +
   `instructionWriteGate` (`agentController.ts:1579-1624`) decide `writesAllowed`.
   The gate is applied last to grants, the write envelope, turn mutation policy,
   direct CRUD and confirmations.
3. **Project scope.** `resolveTurnProjectScope` (`turnProjectScope.ts:104`) resolves
   exactly one project from the typed operation, the named project, the route, or
   the surface — and a supplied-but-unverifiable project becomes `invalid`, never
   a portfolio fallback.
4. **Entity preflight.** `preflightEntities` (`entityPreflight.ts`) resolves a
   reference or full title to a canonical row **as a hint**, scoped to the
   authority project.
5. **Grants.** `resolveChatMutationAuthority` (`chatAuthority.ts`) returns
   per-operation, one-shot grants; `createChatMutationAuthority`
   (`mutationAuthority.ts:305`) stamps `origin: 'chat'`.
6. **Executor.** `toolExecutor.execute` (`toolExecutor.ts`) checks lifecycle,
   cancellation, cloud egress scope, human approval, sandbox/turn policy, then the
   handler; `wasApplied` and the outcome contract are the truth.
7. **Human approval.** `requiresHumanApprovalForOrigin` (`humanApproval.ts:197`)
   gates every `delete_*`, `folder_*` write, `publish_artifact`, and a real
   `sync_calendar` for model origins (`chat`, `autonomous`, `playbook`,
   `workflow-rule`). It stores a durable `agent_approvals` row and renders the ONE
   `ApprovalCard`; nothing executes from the request itself.
8. **Cloud consent.** `authorizeCloudDispatchWithConsent` (`cloudConsent.ts:687`)
   fails closed for a non-interactive surface with no existing grant
   (`:728-735`).
9. **Claim verification.** `checkTurnClaim` (`agentController.ts:6014`) corrects a
   completed-change claim with no applied write.

---

## 4. Current trust boundaries, surface by surface (PROVEN)

| # | Question | In-app chat | Operator `/atlas/turn` | Notebook API (Telegram) | Direct integration routes |
|---|---|---|---|---|---|
| 1 | Caller authenticated? | Local UI/IPC user | **Yes**: mandatory `GUNNARS_OPERATOR_TOKEN` Bearer, loopback `Host`, 404 when unset, constant-time compare (`api_server.rs:2805`) | **Optional**: `GUNNARS_API_KEY` or `user_preferences.api_key`; empty key = allow (`:2159-2234`, `:2323`). Loopback `Host`, JSON content type, rate limit, local CORS | Same optional auth as the Notebook API |
| 2 | Originating user identified? | The local operator | The token holder (one shared identity) | Telegram sender (`from.username` / `chat.id`) for the allowlist; no app user record | None |
| 3 | Mapped to an application user? | Already the local user | Machine operator; no per-user mapping | Implicit “allowlisted sender = owner’s permitted device”; no mapping | No |
| 4 | Active project established? | Typed operation → named → route → surface, all validated | Caller `projectId` validated against live rows; or a project named in the message; else none | **None**; the model may name a `projectId` inside a tool call, but no authority exists | `project_id` resolves by name/UUID; required for task/transmittal/email |
| 5 | Conversation scope? | `conversationId` + `conversationProjectId`; a mismatch is refused | Caller-supplied `conversationId`, or `operator:<requestId>`; no project-conversation binding | **None** | None |
| 6 | Proof the instruction came from the authenticated user? | The surface supplies `userMessage`; document text is content only | The token holder supplies `message`; it is passed as `userMessage`. The token is the caller proof | **No proof is carried into execution**: the API server extracts `user_message` for claim verification only, and `execute_via_renderer` receives no message | N/A (raw fields) |
| 7 | Quoted/document/tool output separated from instruction? | Yes: boundary + write gate | Yes: same pipeline | No write authority to separate; the prompt is Rust-composed | N/A |
| 8 | Who authorises a specific write? | The user’s own instruction + app grants; high-impact → a person clicks the card | The same grants; high-impact → a person clicks the card **in the app** | Nobody: no grant is issued | The caller, directly; no Atlas authority |
| 9 | Approval without a renderer UI? | In-app card | **No headless approval channel**; the card exists only in the app dashboard | None | None |
| 10 | Grants bound to the originating request? | Per-turn, one-shot, project/row/value bound | Same (`origin: 'chat'`) | No grants | None |
| 11 | Tool results/completion verified? | `wasApplied`, structured outcome, `verifiedConfirmations`, claim check | Same | `notApplied` + outcome; reply claim-verified by the ONE verifier (`verify_execution_claim`, `renderer_bridge.rs:417`; `api_server.rs:842`) | Rust success/error only; no claim layer (no model) |
| 12 | Retries/replays prevented? | No idempotency key; `repeatGuard` is the loop only; `updateDiff` prevents no-op updates; undo exists for created/deleted rows | Same; `GET /atlas/turn/:id` is read-back, not replay protection | No idempotency; the bot’s update offset prevents normal re-processing; writes fail closed anyway | No idempotency |
| 13 | App offline / cloud unavailable? | App must run; cloud consent gates dispatch; local fallback | App must run; headless cloud fails closed without a live grant; local may run | App must run; **local backend only** | App must run; no cloud |
| 14 | Identity/authority/approval unknown? | Fail closed | 404/401/403 before the handler; empty grants refuse writes | Auth may be off; writes still fail closed | Auth may be off; project must resolve |

### The two facts that matter most

1. **The Notebook API and Telegram have no write authority by construction.**
   `rendererToolBridge.handleRequest` (`rendererToolBridge.ts:120-154`) deliberately
   passes **no** `mutationAuthority`, `isolateWorkingSet: true`,
   `cloudConsentSurface: 'headless'`, and a synthetic
   `conversationId: bridge:<source>`. The comment is explicit: “every WRITE from
   this bridge therefore FAILS CLOSED at the mutation-authority gate… the fix is a
   coordinated Rust+TypeScript change to carry the user message (2b-3).”
2. **The operator API is the one existing external surface with the full pipeline.**
   It is authenticated (env token), loopback-only, and hands the turn to
   `processMessageStream`. It is the correct anchor for a future external client
   contract — but it is a **single shared machine-operator credential**, not a
   per-client identity, and it has no headless approval, idempotency or
   cancellation channel.

---

## 5. Legacy Parts 12 and 13 — reproduced (PROVEN)

Run on the built binary with the isolated harness:

```
GNN_E2E_ONLY="Part 12" node .e2e-tauri/atlas-e2e.mjs
GNN_E2E_ONLY="Part 13" node .e2e-tauri/atlas-e2e.mjs
```

- **Part 12:** Case A (exact `_projectName` create) and Case B (dash-variant create)
  **fail**; Cases C/D/E (ambiguous / no-project / alphabetical-trap) **pass**.
- **Part 13:** the positive dash-variant write **fails**; the ambiguous and
  missing-project cases **pass**.

**Root cause (source-proven, not inferred):**

- Both endpoints execute model action blocks through
  `execute_via_renderer(..., "telegram"/"catchup")`.
- `rendererToolBridge.handleRequest` supplies no `mutationAuthority`.
- `toolExecutor` therefore refuses every WRITE with `NO_MATCHING_GRANT`; reads are
  untouched.
- The tests were written when the Rust side had its own executor
  (`execute_crud_action`) and expected a model action block to mutate rows. That
  executor was removed when the ONE executor became the only writer; the positive
  cases now assume authority the external interface **intentionally does not
  possess**.

**Classification:** the positive assertions describe a capability the external
interface does not have **by design**; the negative assertions are still valid and
pass. Do not change the expected assertions, and do **not** grant bridge authority
to make them pass. The legitimate write path for an external caller is the
authenticated operator surface (`/atlas/turn`), not a raw action block on the
Notebook API.

**Also note:** `/v1/tasks`, `/v1/notes`, `/v1/transmittals` and `/v1/email-register`
**do** write directly through Rust commands. They are a separate integration
surface with no Atlas authority, no claim check and no approval. Their existence
does not make the chat/analyze write paths authorized.

---

## 6. Telegram-specific assessment (PROVEN unless marked)

- **Provider/model:** local only. `handle_notebook_chat_completions` resolves
  `inference_backend::get_backend_router()` with `AI_BACKEND` and
  `default_foreground_model()` (`api_server.rs:440-470`); it explicitly ignores
  cloud settings. Vision uses Ollama `qwen3-vl:4b-instruct`. Telegram chat
  generation **does not** use the renderer router, cloud consent, or the Atlas
  cloud-first policy.
- **Tool registry:** the renderer publishes `renderToolCatalog('cloud')` to Rust
  (`set_tool_catalog`), and every model action runs through the ONE
  `toolExecutor`. The **prompt** is Rust’s `NOTEBOOK_SYSTEM_PROMPT`, not
  `buildAtlasChatPrompt`. Same executor, different assistant surface.
- **Project/conversation context:** none in the request. The Rust prompt lists
  every project and its UUID; the model may place a `projectId` in tool args.
  There is no conversation id, no project binding and no working set.
- **Claim verification:** **implemented and fail-closed.** The reply is judged by
  the ONE renderer verifier via `verify_execution_claim` with the model text,
  app-authored notices, the user message and the executed-action evidence. If the
  verifier is unavailable, the reply is rebuilt from application truth and the raw
  model prose is not delivered (`api_server.rs:842-881`); the pinned contract is
  `telegramChatPath.test.ts`. Telegram sends `claimScope: null`, which the
  verifier treats as fail-closed for a target-scoped claim.
- **Sender allowlist:** `is_sender_allowed` (`telegram_bot.rs:2190`) denies by
  default, matches `@username` (case-insensitive) or a numeric chat id. In a group
  chat, a numeric **group** id entry admits any member of that group; a username
  is not a stable cryptographic identity. It is an access gate, not an
  application-user identity.
- **Approvals:** the inline ✅/❌ keyboard exists
  (`telegram_bot.rs:49-88`, callbacks `:490-535`, drained by
  `telegram_drain_approval_results`) but is wired only to the **autonomous loop’s**
  approval gate (`executionLayer.ts:194`). It is not a channel for a chat-turn
  write, because chat-turn writes fail closed before approval.
- **Authorized mutation path today:** **none for chat.** Reads work; writes refuse.
  This is a functional limitation, not a safety hole.

---

## 7. Legacy Part 23 — fixture classification (PROVEN)

Part 23 (`scenarioApprovalScopeAuthority`) sends:

```
'AF-303 er í vinnslu'        (line 2232)
'AF-304 er í vinnslu'        (line 2300)
'AF-304 hefur verið afhent'  (line 2321)
```

and expects an `update_deliverable` write to raise a Mission proposal. The
accepted status authority has an explicit negative test for exactly this wording
(`missionStatusAuthority.test.ts:242`, “a state report is not a command”), so no
write is authorised, no proposal is raised, and the scenario waits for an Approve
button that never appears. Reproduced: `pending.length === 0`, then
“Approve button not found.”

**Classification: stale positive-control fixture.** The product behaviour is
correct. The assertions about approval scope and stale-proposal refusal are still
valid; only the setup’s instruction is stale.

**Proposed exact fixture correction (NOT implemented in Phase B):**

| Line | Current | Proposed |
|---|---|---|
| 2232 | `await sendChatMessage(driver, 'AF-303 er í vinnslu');` | `await sendChatMessage(driver, 'Settu AF-303 í vinnslu');` |
| 2300 | `await sendChatMessage(driver, 'AF-304 er í vinnslu');` | `await sendChatMessage(driver, 'Settu AF-304 í vinnslu');` |
| 2321 | `await sendChatMessage(driver, 'AF-304 hefur verið afhent');` | `await sendChatMessage(driver, 'Settu AF-304 sem afhenta');` |

Add a **separate negative assertion** (a new scenario or an explicit block) that
`AF-303 er í vinnslu` and `AF-304 hefur verið afhent` change no deliverable and
raise no proposal, so the original state-report behaviour stays protected rather
than merely deleted. No production authority changes.

---

## 8. Minimum safe integration contract (PROPOSED — not implemented)

The smallest change that lets an external client use ONE ATLAS without creating a
second executor or a separate authority system is to **formalise and harden the
existing operator turn contract**, then adopt surfaces onto it one at a time.
Read-only external access remains until each requirement is satisfied.

### 8.1 The contract

1. **Caller identity.** A named client (`clientId`) with its own secret, stored
   encrypted (not only in `GUNNARS_OPERATOR_TOKEN`), rotated independently,
   compared in constant time, and recorded on every turn. A single shared token is
   acceptable only as the bootstrap for the one local operator.
2. **Project and conversation binding.** The request carries `projectId` and
   `conversationId`; the app validates the project against live rows and lifecycle,
   and the conversation against the client’s own scope. A project conversation may
   only hold turns about its project; the mismatch rule already exists in
   `agentController.ts:1796-1845`.
3. **Trusted instruction.** The request has one `message` field containing the
   operator’s own words. Documents, tool output and composed prompts are never
   placed in it. The renderer passes it as `userMessage`; provenance stays
   `trustedUserMessage` (or a future explicit `external` provenance) and never
   parses it.
4. **Exact action and target.** No new resolver. The existing
   `resolveChatMutationAuthority`, `preflightEntities`, `targetResolution` and
   register resolvers decide the target and refuse ambiguity. The model cannot
   choose a different row/project/event.
5. **Existing grant semantics.** `createChatMutationAuthority` with the existing
   one-shot grants. A future `origin: 'external'` may be added **only** if it maps
   to the same approval and lifecycle rules; do not add a second grant system.
6. **Approval and cloud consent.** High-impact tools must either (a) be refused for
   a headless client, or (b) expose the existing `agent_approvals` row over the
   authenticated channel and require a second, bound approval call with an
   app-minted approval id (the same one-shot `HumanApprovalGrant`). Cloud dispatch
   stays fail-closed for a non-interactive surface unless a live conversation grant
   exists; an external `consent` call may be added later, never an implicit
   “provider selected = consent”.
7. **Idempotency and replay.** Require a caller `idempotencyKey`; persist
   `(clientId, key)` with the turn’s outcome and, once a write has been verified,
   the canonical target. A replay returns the stored result and executes nothing.
   Telegram’s `update_id` is the natural key for that surface.
8. **Verified execution.** Return the existing `metadata.outcome`,
   `metadata.notApplied` and `metadata.verifiedConfirmations`; success is only
   claimed after a read-back. Never derive success from prose.
9. **Verified final claims.** Reuse `verify_execution_claim` (or the in-renderer
   `checkTurnClaim` when the turn runs through `processMessageStream`) with
   `claimScope` supplied by the app, not the caller. Fail closed on a verifier
   outage.
10. **Logging and auditability.** Record `clientId`, `turnId`, conversation,
    project, tool, target and approval id in the existing Activity/operation log.
    Do not add a parallel log.
11. **Failure and cancellation.** Keep `GET /atlas/turn/:id` as the read-back, add a
    cancellation signal and a durable turn record if an external client must
    survive a restart. A timeout must not be retried against an older executor.
12. **Read-only fallback.** If any of the above cannot be established, the surface
    is read-only: it may answer reads and must refuse writes with the existing
    `wasApplied()` contract sentence. That is exactly what Telegram does today.

### 8.2 Telegram adoption (proposed order)

Do **not** give `rendererToolBridge` a mutation authority derived from a Telegram
message. Instead:

1. Keep `/v1/notebook/chat/completions` read-only (today’s behaviour).
2. Map an allowlisted Telegram sender to a `clientId` and a conversation scope
   owned by the app (`telegram:<chat_id>`), not by the model.
3. Route the Telegram chat turn through the same operator turn contract
   (`run_turn_via_renderer`), with the user’s text as `userMessage`.
4. Require an app-resolved project (named in the message and resolvable, or an
   explicit per-chat setting); otherwise the turn is read-only.
5. Deliver high-impact approvals through the existing inline keyboard, bound to
   the same `agent_approvals` row; the callback is the person’s approval.
6. Keep cloud dispatch off for Telegram unless an explicit grant exists; Telegram
   is local-only today and that is a defensible default.
7. Use `update_id` as the idempotency key so a Telegram redelivery cannot repeat a
   verified write.

### 8.3 Rejected alternatives

- **Grant the bridge authority from the message text.** No conversation/project
  binding, no proof of the originating user, no approval channel, and the Rust
  endpoint composes its own prompt. This is precisely the bypass the current
  fail-closed design prevents.
- **Port the renderer guards into Rust.** Two copies of target resolution, grants,
  approval and claim logic drift; the codebase already paid for that with the
  second executor.
- **A separate Telegram authority system.** Forbidden by the ONE ATLAS invariants.
- **Make a state report authorise a write.** This is the Part 23 fixture defect;
  it would silently corrupt the accepted status contract.

---

## 9. What is NOT verified

- No live Telegram message was sent or received in this assessment.
- No live cloud provider call was made.
- The operator endpoint’s full native acceptance
  (`.e2e-tauri/atlas-operator-acceptance.mjs`) was **not** re-run here; its prior
  recorded result is 38/38 (1 skipped) on an older binary. Approval behaviour for
  headless clients is source-proven, not re-run natively.
- The exact `update_id`/redelivery behaviour of the Telegram Bot API was not
  exercised.
- Parts 12/13 and 23 were reproduced on the current built binary; the other legacy
  parts were not re-run for this ADR.

---

## 10. Recommendation

**Design is ready; implementation is not authorized.** Adopt the operator turn as
the ONE external client contract (identity, binding, idempotency, headless
approval, cancellation, audit), then move Telegram onto it. Until then, retain
read-only external chat and keep every external write fail-closed. The current
architecture is safe against accidental privilege escalation; it is not yet
sufficient for external writes because four of the twelve contract items
(per-client identity, conversation/project binding for Telegram, headless
approval, and idempotency) are missing.

The next implementation unit should be **the external turn identity +
idempotency envelope on `/atlas/turn`** — no new executor, no new authority
system, no Telegram write path until that unit is accepted.
