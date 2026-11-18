# A6 — Telegram, HTTP/Notebook API, operator endpoint, renderer bridge, Outlook (read-only source audit)

**Agent:** A6 · **Method:** source inspection at frozen HEAD. No live bot/API run.
**Lead-Architect spot-check:** **A6-F1 re-read and CONFIRMED** in
`telegram_bot.rs:604-641` (push target persisted before allowlist) and
`telegram_bot.rs:490-536` (callback has no allowlist/identity check). A6-F2
re-read and confirmed in `api_server.rs:1599-1628`.

## Capability classification

| Surface | Path | Write authority |
|---|---|---|
| Global/Notebook chat | `agentController.processMessageStream` | full renderer authority |
| Operator `/atlas/turn` | `api_server.rs:2719` → `renderer_bridge.rs:563` → `rendererToolBridge.ts:333` | full renderer authority; approval renders in app window |
| Telegram chat | `telegram_bot.rs:1296,1502` → `/v1/notebook/chat/completions` (`api_server.rs:366`) | **none** (no `mutationAuthority` → `NO_MATCHING_GRANT`) |
| Catch-Up analyse | `api_server.rs:1041,1210` | **none** (same bridge) |
| `/v1/tasks|notes|transmittals|email-register` | `api_server.rs:1599-1837` | direct Rust commands, **no Atlas authority/lifecycle/approval** |

## Findings

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A6-F1 | **P1** | **VERIFIED (source; Lead spot-check; NOT TESTED live)** | Any Telegram user who messages the bot — even one rejected by the allowlist — overwrites `LAST_KNOWN_CHAT_ID`/the persisted push target **before** the allowlist check. The inline ✅/❌ approval keyboard is delivered to that chat, and `handle_callback_query` enqueues `(approval_id, true/false)` with **no sender verification**. A blocked sender can receive and approve a high-impact action. | `telegram_bot.rs:604-641`, `:490-536`, `:49-92`, `:2190-2234` |
| A6-F2 | P2 | **VERIFIED (source)** | `/v1/tasks|transmittals|email-register` write through Rust commands with no lifecycle check, approval, `wasApplied` or claim layer. A frozen project can receive rows from a local script. | `api_server.rs:1599-1837`, `commands/entities.rs` |
| A6-F3 | P2 | VERIFIED (source) | Telegram's own POST to the Notebook API sends no `Authorization` header; with an API key configured the middleware returns 401 and Telegram shows "AI service error". No key setter exists today, so latent. | `telegram_bot.rs:1488-1526`, `api_server.rs:2200-2233` |
| A6-F4 | P3 | VERIFIED (code/doc mismatch) | `claim_scope` is caller-supplied on the unauthenticated loopback endpoint; ADR-04 says it must be app-supplied. Cannot manufacture success (needs a real applied write), but can turn `undetermined` into `match`. | `api_server.rs:41-51,842-853`, `claimCheck.ts:591-611,955` |
| A6-F5 | P3 | VERIFIED (source) | No durable Telegram update dedup (offset in memory only). A crash can redeliver; writes fail closed, but duplicate photo/document ingest is possible. | `telegram_bot.rs:419-465,2170-2176` |
| A6-F6 | P3 | VERIFIED (intentional) | `/v1/dashboard`, `/health`, `/v1/models` are outside auth/Host middleware (read-only split); loopback+CORS limit browser reads. | `api_server.rs:2853-2856,2401-2520` |
| A6-F7 | P3 | SUSPECTED | `/v1/email-register` creates a `note` with `metadata.type="email_intel"` rather than an `email_intel` row; consumers may not see it. | `api_server.rs:1780-1837` |
| A6-F8 | P3 | VERIFIED | Callback acknowledgement is addressed to `from.id`, not the chat; in a group it can fail silently. | `telegram_bot.rs:495,518,527` |

## Verified expected behaviour (not defects)

- **Bridge fail-closed writes:** `rendererToolBridge.ts:120-155` supplies no
  `mutationAuthority`; the executor refuses with `WRITE_NOT_AUTHORIZED` /
  `notApplied:true`. Telegram and Catch-Up are read-only by construction.
- **Metadata preserved whole:** `rendererToolBridge.ts:165-177`.
- **Timeouts fail loudly, never retried:** `renderer_bridge.rs:46-125,340,560`.
- **Claim verifier fail-closed:** two-state contract, verdicts
  `ok|fabricated|announcedOnly|unattempted`, outage rebuilds from app truth
  (`renderer_bridge.rs:355-400`, `api_server.rs:842-881,972-1021`).
- **Operator endpoint:** mandatory `GUNNARS_OPERATOR_TOKEN`, 404 when unset,
  constant-time compare, loopback Host, JSON content type.
- **Outlook readers:** random `create_new` staging, absolute PowerShell, 90 s
  ceiling, `-Param:value` binding, Private/Confidential filtered before a page
  slot, `Restrict()` re-checked, total order + complete/truncated/incomplete.

## Not verified (needs live/native)

A6-F1 end to end; renderer-side approval re-validation; `/v1/email-register`
consumers; `GUNNARS_API_KEY` + Telegram combination; the Telegram/oneAssistant
native suites; exact HEAD (git denied to the subagent).

## Classification

External surfaces: **PARTIAL**. Telegram/Catch-Up writes are fail-closed and
claim-verified; the approval channel has a **P1 identity binding defect**
(A6-F1). Direct API routes are documented as a non-Atlas integration surface but
lack lifecycle enforcement (A6-F2).
