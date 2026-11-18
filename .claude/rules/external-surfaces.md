---
paths:
  - "src-tauri/src/telegram_bot.rs"
  - "src-tauri/src/api_server.rs"
  - "src-tauri/src/renderer_bridge.rs"
  - "src-tauri/src/commands/telegram.rs"
  - "src/renderer/lib/rendererToolBridge.ts"
  - "src/renderer/lib/telegramApprovalBinding.ts"
  - "src/renderer/lib/routedChat.ts"
  - "src/renderer/tests/telegram*.test.ts"
---

# External surfaces: Telegram bot, HTTP/loopback API, renderer bridge, approval identity, ZeroClaw/AOG removal

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

| File | Purpose |
|---|---|
| `src-tauri/src/telegram_bot.rs` | Bot polling, two-way approval callbacks, allowlist/identity, approval bindings, `/status` + `/projects` read path |
| `src-tauri/src/commands/telegram.rs` | Tauri commands over the bot (status, test token, start) |
| `src-tauri/src/api_server.rs` | Local Notebook API (localhost:9001): `/v1/notebook/chat/completions`, Catch-Up analyze, direct integration routes, operator `/atlas/turn` |
| `src-tauri/src/renderer_bridge.rs` | Rust hands tool calls (`execute_via_renderer`) and claim checks (`verify_execution_claim`) to the renderer. **One assistant** - never add a second executor |
| `src/renderer/lib/rendererToolBridge.ts` | Renderer half: runs the call, returns `metadata` whole, attaches `metadata.outcome`, publishes the tool catalogue |
| `src/renderer/lib/telegramApprovalBinding.ts` | `telegramApprovalMatchesRequest` - the renderer's project re-check of a drained approval |
| `src/renderer/lib/routedChat.ts` | One routed chat turn (cloud if configured, else local). DORMANT, see Known limitations |
| `src/renderer/lib/autonomousAgent/atlasMessenger.ts` | Where Atlas decides how an outbound message reaches the user (chat / OS toast / Telegram by presence); every alert-class message goes through `deliverAtlasMessage()` |

## Rules

### One assistant, one executor, one claim verifier
- Route every Telegram/API/Catch-Up tool call through `renderer_bridge::execute_via_renderer` into the renderer's ONE executor (`toolExecutor`). Never add a Rust-side executor or a Rust copy of a guard (`targetResolution.ts` etc.); two copies of a safety rule drift. The three call sites are the Telegram action loop, the follow-up loop and Catch-Up (`catchup` source). (§ There is ONE assistant, and now ONE executor)
- Keep the `ToolResult` travelling whole. `metadata.notApplied` is how Rust tells "done" from "declined"; stripping it makes every refusal read as a success. `rendererToolBridge` attaches `metadata.outcome` beside the untouched `metadata.notApplied`. (§ There is ONE assistant; § Stage 4)
- A bridge timeout fails loudly and is never retried against another executor or silently repeated. `recovery` is advice, never authority. (§ There is ONE assistant; § Stage 4)
- The tool catalogue is published UP by the renderer from `toolSchemas.ts`; never hand-write a tool list in Rust. (§ There is ONE assistant)
- Telegram reply text is claim-verified: `renderer_bridge::verify_execution_claim` emits `atlas:claim-verify-request`, the ONE verifier (`claimVerification.ts`, rules in `claimCheck.ts`) returns the correction, with a fail-closed rebuild from application truth. The bridge may accept/correct/append; it never executes, retries or authorises. No verified application result means no verified execution claim, on every surface. (§ External chat authority; § 3.79.16 Stage 4)
- Guards: `oneAssistant.test.ts` (metadata survives, no live `execute_crud_action` on that path, both channels registered, bridge started at boot), Rust `renderer_bridge::tests`, `telegramChatPath.test.ts` (local-backend turn, `parse_action_blocks_rust`, `execute_via_renderer("telegram")`, `verify_execution_claim`), `executionOutcome.test.ts`, `claimVerification.test.ts`. (§ ONE assistant; § ZeroClaw / AOG removed)

### External chat authority (HTTP / Telegram)
- Telegram and `POST /v1/notebook/chat/completions` run a Rust `NOTEBOOK_SYSTEM_PROMPT` plus the local backend (`backend.chat_completion`); only their tool calls reach `toolExecutor`. Global/Notebook Atlas and `POST /atlas/turn` run `agentController.processMessageStream`. (§ External chat authority)
- Telegram writes fail closed by construction: `rendererToolBridge.handleRequest` supplies NO `mutationAuthority`, sets `isolateWorkingSet: true`, `cloudConsentSurface: 'headless'` and a synthetic `bridge:<source>` conversation id. Every write refuses with `NO_MATCHING_GRANT`; reads work. Never mint a `system`/`deterministic`/`playbook` authority there and never derive one from message text: there is no conversation/project binding, no proof of the originating user and no approval channel. External chat stays read-only for writes until the safe contract (see Known limitations) is implemented. (§ External chat authority)
- Legacy Parts 12/13 positive cases (a Notebook-API action block writes) are expected to be refused by the bridge, not regressions; Part 23 is a stale state-report fixture correctly refused by the status authority. Do not "fix" them by granting the bridge authority. (§ External chat authority)
- The operator endpoint `POST /atlas/turn` is the one external surface with full renderer authority: mandatory `GUNNARS_OPERATOR_TOKEN` (404 until set), loopback `Host`, constant-time compare; the caller's `message` becomes `userMessage`. Keep all of that. Its high-impact `ApprovalCard` renders in the app window. (§ External chat authority)
- Direct integration routes (`/v1/tasks`, `/v1/notes`, `/v1/transmittals`, `/v1/email-register`) write through Rust commands with no Atlas authority, approval or claim check; they are protected by loopback/CORS/JSON checks and an optional Bearer API key. Do not present them as authenticated or as Atlas writes. (§ External chat authority)
- Keep every loopback/Host/CORS/Bearer middleware layer in its existing order. (§ ZeroClaw / AOG removed)

### Telegram approval identity
- Inbound is one allowlisted operation: `register_inbound_identity` writes `telegramChatId`/`telegramChatType` only after the allowlist accepts the message; a blocked sender changes nothing. `telegramActorId`/`telegramActorUsername` are written only for an individually authorized sender. The allowlist denies by default and is an access gate, not an app-user mapping. (§ Telegram approval identity; § External chat authority)
- Chat authorization is not individual approval authority. An `@username` entry matches the sender; a numeric entry matches the CHAT id for messages but only `from.id` for approvals. A group id admits the group, never its participants as approvers. (§ Telegram approval identity)
- `send_approval_request` binds approval + actor + chat + project under `telegramApprovalBindings` in the main `user_preferences` JSON (no migration): TTL 24 h, pruned at 7 days, capped at 100. Send nothing when there is no individually authorized actor, the actor left the allowlist, a different binding exists, or the binding is consumed/expired. A failed send releases only the binding it created. The in-app card remains the authority. (§ Telegram approval identity)
- `take_callback_action` refuses unbound, already-resolved, expired, wrong-sender, wrong-chat, de-authorized, missing-approval and project-mismatch callbacks. Only a valid callback writes `consumedAt` and the decision into the binding; a refusal changes no approval and consumes nothing. Concurrent duplicate callbacks are accepted exactly once. (§ Telegram approval identity)
- `drain_approval_results` reads persisted decisions (never a process-memory queue) and writes `drainedAt` before returning them, so a decision is delivered after a restart and never twice. A decision older than the TTL is not applied; an unknown value in a corrupted binding is dropped, never guessed. (§ Telegram approval identity)
- The renderer re-checks with `telegramApprovalMatchesRequest`: id plus a non-empty exact project match; a legacy/malformed drain result fails closed. A pending approval with no binding cannot be resolved from Telegram. Approval identity adds no Telegram write authority. (§ Telegram approval identity)
- Guards: `telegramApprovalIdentity.test.ts`, Rust tests in `telegram_bot.rs` (group-only allowlist cannot bind, removed actor refused, etc.). The inline approve/reject keyboard belongs to the autonomous loop (`executionLayer.ts`), not chat writes. (§ Telegram approval identity; § External chat authority)

### Telegram boot behaviour
- `auto_start_if_configured` retries `start()` 4 times with backoff, stops immediately on a 401/unauthorized (a rejected token is rejected every time), and reports which of "token rejected" or "api.telegram.org unreachable" actually happened. Never blame the token for a transient DNS/connect failure. (§ Telegram auto-start retries)

### ZeroClaw / AOG removal
- The ZeroClaw/AOG integration stays removed: no `/aog` page or nav/route entries, no `zeroclaw_gateway_health`/`zeroclaw_gateway_chat` commands, no `POST /v1/chat/completions` route or `AOG_SYSTEM_PROMPT`, no `~\.zeroclaw\config.toml` hints. The surviving chat route is `/v1/notebook/chat/completions` (Atlas's, not a generic OpenAI surface). Guards: `zeroclawRemoval.test.ts` (scans `src/` and `src-tauri/src/`) and `api_server::security_tests` (removed route 404s, notebook route stays routed). (§ ZeroClaw / AOG removed)
- Present the server in Settings as the **Local Notebook API** (`Staðbundið Notebook API`), not an "OpenAI-compatible API". (§ ZeroClaw / AOG removed)
- Chat generation for Telegram and the notebook endpoint is local-only by design (ignores `aiProvider`: no cost, works offline). Do not wire it through `chat_via_renderer`/`routedChat` without an explicit architecture decision; it is a PM-critical surface. (§ One assistant means one ROUTER too; § ZeroClaw / AOG removed)

## Known limitations
- Telegram chat-turn generation is local-backend only and does not use `routedChat`/`chat_via_renderer`; a cloud-primary user still gets the local model from site. (§ One assistant means one ROUTER too)
- `chat_via_renderer`, `ChatRequest`, `CHAT_TIMEOUT`, `tool_catalog`, `is_ready` and `routedChat` are dormant deferred debt, kept in place; a later cleanup decides reuse, redesign or removal. Do not delete them as incidental dead-code cleanup. (§ ZeroClaw / AOG removed)
- `POST /atlas/turn` uses a single shared machine credential, a purely headless caller cannot approve a high-impact tool, and there is no idempotency key or cancellation channel. (§ External chat authority)
- Direct integration routes have no UI to set the API key (empty by default, env/DB preference only). (§ External chat authority)
- The minimum safe contract for external-chat writes is proposed, NOT implemented (ADR-04): per-client identity, validated project/conversation binding, trusted `userMessage`, one-shot grants, headless approval or refusal of high-impact tools, fail-closed cloud consent, idempotency, `wasApplied`/outcome read-back, the ONE claim verifier, audit logging, cancellation, read-only fallback; then adopt Telegram onto the operator contract. See `docs/architecture-decisions/ADR-04-external-chat-authority-boundary.md` and `ADR-05-telegram-approval-identity.md`. (§ External chat authority)
- Telegram identity is an access gate only: no project/conversation binding and no app-user mapping beyond the approval bindings above. (§ External chat authority)
