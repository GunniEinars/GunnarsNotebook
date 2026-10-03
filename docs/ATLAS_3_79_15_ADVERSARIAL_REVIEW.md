# ATLAS 3.79.15 — Independent Adversarial Review (ZeroClaw / AOG removal)

- **Target:** Gunnars Notebook v3.79.15
- **Branch:** `chore/remove-zeroclaw-aog`
- **Delta reviewed:** `de700108..f6cc874` (candidate production commit `f6cc874138278b1867c17036868240eaf2e63654`)
- **Frozen prior release:** `v3.79.14` (annotated tag object `24b20737`, commit `edcde69517fd0cc794efb210356fdb85d309fdee`)
- **Reviewer role:** independent adversarial certifier, read-only
- **Final verdict:** **REMEDIATION REQUIRED**

This document is preserved as historical release evidence. It is **not** rewritten to
make the candidate appear to have passed initially. The removal itself passed; the
remediation concerns documentation and test honesty only.

---

## 1. What passed

The ZeroClaw / AOG removal is **complete and correctly scoped**:

- Repo-wide search for `zeroclaw`, `zero_claw`, `zeroClaw`, `AOG`, `/aog`, `42617`,
  `zeroclaw_gateway`, `zeroclaw:`, `ChatAOGBot` across `src/`, `src-tauri/src/`,
  `src-tauri/capabilities/`, `.e2e-tauri/`, `scripts/`, `.claude/` returns hits only in
  the new `zeroclawRemoval.test.ts` guard and historical docs/archives.
- `/aog` route, nav entry, smart-router alias and i18n removed; `Aog.tsx` deleted.
- `AOG_SYSTEM_PROMPT`, `handle_aog_chat_completions` and the `POST /v1/chat/completions`
  route removed from the Notebook API server; the two `zeroclaw_gateway_*` Rust commands
  and the `commands/ai.rs` gateway bridge removed; `main.rs` registration removed.
- `/v1/notebook/chat/completions`, `/v1/notebook/analyze`, `/health`, `/v1/models`,
  `/v1/dashboard` and the direct-integration routes retained.
- Security middleware (loopback Host check, rate limit, optional Bearer, CORS local-origin
  predicate, layer order) **unchanged** — the diff is comments only.
- `telegram_bot.rs` has **zero diff**. No DB/schema change, no migration.
- Gates reproduced: tsc 0; vitest 4685 passed / 8 skipped / 0 failed; Rust 255 passed /
  9 ignored / 0 failed; lint 0 errors; lint:ps1 18 clean.
- Artifacts hash-matched the builder's claim exactly (EXE 27,010,012 /
  `1F394FDF…E4DE`; installer 9,166,844 / `F592CF35…C3C3`). Native: smoke PASS,
  claim-boundary 17/17, day-in-the-life PASS, atlas-e2e 28 scenarios / 254 assertions.

## 2. MAJOR findings (the reason for REMEDIATION REQUIRED)

### M-1 — Telegram is NOT claim-guarded through the renderer; docs and surviving tests said it was

`renderer_bridge::chat_via_renderer` has **zero callers**. Its only historical caller was
`handle_aog_chat_completions`, removed in this delta. The Telegram handler
`handle_notebook_chat_completions` calls `backend.chat_completion` (local) directly, which
`git log -L` shows it has done since `ba454ba` (v3.12.7) and **never** via
`chat_via_renderer`. `git log -S'chat_via_renderer'` lists only `ee16848` (added, wired to
the AOG handler) and `f6cc874` (removed).

The documentation (`CLAUDE.md`/`AGENTS.md`/`GEMINI.md`, `renderer_bridge.rs`,
`routedChat.ts`, `rendererToolBridge.ts`) and surviving test titles asserted Telegram chat
turns pass through `routedChat`/`claimCheck`. They do not. The removal commit even renamed
tests from *"the Telegram / ZeroClaw path carries the same guard"* →
*"the Telegram path carries the same guard"*, re-affirming a claim the code does not
support.

### M-2 — A no-action-block textual change claim reaches Telegram uncorrected

`handle_notebook_chat_completions` has no Rust-side claim check. A model reply that claims a
change with zero action blocks is returned verbatim. Only a tool that **ran and refused**
(`metadata.notApplied`) is appended as an error notice. This is a real, pre-existing gap on
the surface a PM uses from site.

## 3. Minor findings

- Dormant renderer chat router (`chat_via_renderer`, `ChatRequest`, `CHAT_TIMEOUT`,
  `tool_catalog`, `is_ready`) — harmless dead code; defer.
- `oneAssistant.test.ts` still exercised the dormant `handleChatRequest`.
- `routedChat.ts` header claimed it replaced five hand-written copies; those services never
  imported it.

## 4. Final verdict

**REMEDIATION REQUIRED** — the removal code is complete and safe, but the release cannot be
documented as "Telegram intact and guarded" while its own documentation and surviving tests
assert a routing and claim guard that do not exist, and the AOG-driven test renaming
re-affirmed that false claim.

---

## 5. Remediation record (follow-up commit)

Remediated in commit on branch `fix/telegram-chat-path-truth` (docs/comments/tests only;
**zero runtime behaviour change**):

- Corrected `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` (kept byte-identical where required) to
  state the real Telegram path and the **KNOWN PRE-EXISTING TELEGRAM CLAIM-BOUNDARY GAP**.
- Corrected the `renderer_bridge.rs`, `routedChat.ts` and `rendererToolBridge.ts` comments.
- Retitled the surviving mislabelled tests to describe exactly what they exercise.
- Added `telegramChatPath.test.ts`, which pins the real Telegram path
  (`backend.chat_completion` → `parse_action_blocks_rust` →
  `execute_via_renderer("telegram")` → `toolExecutor`) and asserts the documented absence of
  a renderer claim check.
- Recorded the release decision: **Telegram runtime UNCHANGED**; the dormant renderer chat
  router is retained as deferred technical debt; runtime claim-verification alignment is
  deferred to Stage 4.

## 6. Independent adversarial re-review of the remediation

- **Re-review target:** the `094deda` remediation on `fix/telegram-chat-path-truth`,
  confirmed against the final certification tree.
- **Runtime delta since the reviewed production commit `f6cc874`:** verified **ZERO**
  executable change. The only source-file edits after `f6cc874` are **comment / doc-comment
  only** (`renderer_bridge.rs`, `rendererToolBridge.ts`, `routedChat.ts`); everything else is
  documentation plus test retitles and additions.
- **Final verdict:** **PASS WITH MINOR FINDINGS**

| Field | Result |
|---|---|
| Critical findings | **none** |
| Major findings | **none** |
| Required remediation | **none** |
| Release recommendation | **CERTIFY v3.79.15** |

The re-review confirmed:

1. **Runtime remained unchanged.** No production runtime behaviour changed after `f6cc874`.
   The canonical artifacts correspond to `f6cc874` (see §7 and `ATLAS_RUNTIME_STAGE4_BASELINE.md`).
2. **Telegram architecture documentation and tests are now truthful.** `CLAUDE.md` /
   `AGENTS.md` / `GEMINI.md`, `renderer_bridge.rs`, `routedChat.ts` and
   `rendererToolBridge.ts` describe the real path, and `telegramChatPath.test.ts` pins it:
   Telegram chat **generation** runs on the Notebook API **local inference backend**;
   Telegram **action blocks** run through `execute_via_renderer(..., "telegram")` → the one
   deterministic `toolExecutor`.
3. **The known Telegram claim-boundary gap remains documented and deferred to Stage 4.**
   The M-2 gap is a real, pre-existing limitation, now stated rather than hidden.
4. **Artifact provenance was accepted.** The reviewer accepted the release model: the
   production binary is built from the unchanged runtime commit `f6cc874`, while the release
   tag is a docs/tests-only descendant; no rebuild is required to certify documentation-only
   descendants.
5. **ZeroClaw / AOG removal remained complete** — no removed surface returned;
   `zeroclawRemoval.test.ts` and `api_server::security_tests` hold.

---

## 7. Final release record

| # | Step | Commit / reference | Result |
|---|---|---|---|
| 1 | ZeroClaw / AOG removal implementation | `f6cc874138278b1867c17036868240eaf2e63654` | production runtime removal |
| 2 | First independent review | reviewed `de700108..f6cc874` | **REMEDIATION REQUIRED** (docs/tests honesty only; removal code sound) |
| 3 | Docs/tests honesty remediation | `094deda6dea2030455ab59427280f946f57fa983` | truthful Telegram docs/tests; zero runtime behaviour change |
| 4 | Independent re-review | this section | **PASS WITH MINOR FINDINGS** |
| 5 | Certification | final v3.79.15 certification docs commit + annotated tag (recorded in `docs/ATLAS_RUNTIME_STAGE4_BASELINE.md`) | **CERTIFY v3.79.15** |

**Minor findings carried (non-blocking):**

- The dormant renderer chat router (`chat_via_renderer`, `ChatRequest`, `CHAT_TIMEOUT`,
  `tool_catalog`, `is_ready`, and the dormant `routedChat` bridge) is retained as deferred
  technical debt; it must **not** be removed yet.
- The Telegram textual claim-boundary gap (M-2) is a **known pre-existing limitation**, deferred
  to Stage 4 as a first-class verification/recovery problem (see the Stage-4 baseline note's
  *CROSS-SURFACE CLAIM-VERIFICATION PARITY* item).

**Release decision:** Telegram runtime behaviour is **UNCHANGED**; runtime claim-verification
alignment is deferred to Stage 4. In-app chat, the autonomous loop and the Telegram **tool**
execution path are unaffected by this release.
