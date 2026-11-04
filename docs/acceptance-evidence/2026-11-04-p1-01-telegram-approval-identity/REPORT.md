# P1-01 — Telegram approval identity and callback authority correction

**Date:** 2026-11-04
**Status:** Closed locally (`fix(atlas): bind Telegram approvals to authorized identities`). Not
installed, tagged, pushed or deployed. Independent adversarial review: PASS for the identity,
project and durability contracts; the full renderer suite is not green in one run (see §7).
**Installed production:** v3.79.38-rc.1 (unchanged, not launched by this increment).
**Scope:** P1-01 only. P1-02, P1-03, P1-04 and the P2 findings are untouched.

---

## 1. Baseline preserved

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `37112cbbf6019df7712862d7683fe61c4b92decc` |
| Tree | `ee3db8c4e693b2e07bf5c9e40643614734391a2e` |
| Installed release | v3.79.38-rc.1 |
| Stashes | `stash@{0}` `gn3796-prior-session-diagnostics`, `stash@{1}` `Teleport auto-stash` — both preserved |
| Audit evidence | `docs/acceptance-evidence/2026-11-04-full-system-audit/` preserved unmodified |

No reset, clean, overwrite or staging of unrelated work. Production SQLite, WebView2 data,
credentials, release archives and rollback archives were not touched.

---

## 2. The original verified issue

The audit's P1-01 / A6-F1 finding was source-verified at the frozen HEAD:

- `process_message` wrote `LAST_KNOWN_CHAT_ID` and persisted `telegramChatId` **before** calling
  `is_sender_allowed`. A non-allowlisted Telegram user could therefore redirect Atlas alerts.
- `handle_callback_query` enqueued `(approval_id, approved)` with **no sender, chat, approval-row or
  project check**. Any party able to press a delivered inline button resolved the approval.
- The allowlist matched an `@username` or a numeric **chat** id. In a group, a numeric group id
  admitted every participant; it was an access gate, not an individual approval identity.
- `send_approval_request` addressed `LAST_KNOWN_CHAT_ID`, so the hijacked chat received the
  approval keyboard.
- The renderer drained by approval id only; no project was carried with the result.

The audit record is preserved. This report is the superseding correction, not a rewrite.

---

## 3. Root cause

There was no durable **approval identity binding**. The approval flow had:

1. a push-target write that was not gated by the allowlist;
2. a chat-level allowlist mistaken for an individual approval identity;
3. a callback path that trusted the callback id alone;
4. no durable record of which person and chat the card was delivered to;
5. no replay/consumption state distinct from the renderer's in-memory queue.

The earliest incorrect state transition was the push-target write at message ingress. The earliest
unauthorized effect on persisted approval state was the unconditional callback enqueue.

---

## 4. Correction — the exact trust boundary

### 4.1 Inbound: one allowlisted operation

`register_inbound_identity(message)` now performs the allowlist decision and the durable write under
one connection guard. It is the only inbound side-effect function.

- A **blocked** sender changes nothing: no `telegramChatId`, no `telegramChatType`, no
  `telegramChatUsername`, no `telegramActorId`, and no in-memory `LAST_KNOWN_CHAT_ID`.
- An **allowed** sender updates the push target (existing behaviour, now gated).
- Only an **individually authorized** sender updates `telegramActorId` /
  `telegramActorUsername`.

`evaluate_inbound` keeps the existing chat-level semantics for ordinary messages:

- `@username` matches the sender's username (case-insensitive);
- a numeric entry matches the **chat** id (so a private chat's numeric entry still works);
- a numeric **group** id admits the group's messages.

It adds a separate individual question for approvals:

- a numeric entry must match the sender's **user** id (`from.id`), not the group chat id;
- or an `@username` entry must match the sender's username.

### 4.2 Approval delivery: bind before send

`send_approval_request` calls `bind_approval_for_current_operator(approval_id, project_id)` before
any HTTP send. It returns `None` (nothing sent, fail closed) when:

- no push chat or no individually authorized actor is known;
- the actor is no longer covered by the current allowlist;
- the approval already has a **different** binding (no re-aiming to another chat, user or project);
- the existing binding is consumed or expired.

A binding records:

```json
{
  "chatId": 555,
  "chatType": "private",
  "actorId": 555,
  "actorUsername": "owner",
  "projectId": "<project uuid>",
  "createdAt": 1760000000000,
  "expiresAt": 1760086400000,
  "consumedAt": null
}
```

Stored under `user_preferences(key='main')` in `telegramApprovalBindings`, keyed by approval id.
This is **not a new source of truth**: the approval row remains `agent_approvals`; the binding only
records delivery identity. No schema migration. Bindings are pruned after 7 days and capped at 100.

A failed HTTP send releases the exact binding **it created**, so a later retry can bind again. A
failed *resend* — which reuses the same live binding — releases nothing, so a transient resend
failure can never unbind a card that was already delivered.

**Legacy private-chat recovery.** Pre-P1-01 prefs have no `telegramChatType` or `telegramActorId`.
When the stored chat id is positive (a private chat/user id) and the allowlist individually
authorizes that id or the stored username, the actor is recovered from the existing fields and then
persisted. A group id is negative and never recovers — that is the case where the old data cannot
prove an individual identity, so it stays fail-closed.

### 4.3 Callback: validate, bind, consume durably

`take_callback_action` is the real authorization logic, separated from the network
acknowledgement. It:

1. parses `approve:<id>` / `reject:<id>` (malformed → refused);
2. reads the actor from `callback.from.id` / `username`;
3. reads the chat from `callback.message.chat.id` — **not** `from.id`;
4. calls `consume_approval_binding`, which refuses unless:
   - the binding exists (legacy unbound → refused);
   - it is not consumed (`already_resolved`);
   - it has not expired (`expired`, 24 h TTL);
   - `binding.actorId == from.id` (`wrong_sender`);
   - `binding.chatId == message.chat.id` (`wrong_chat`);
   - the actor is still individually authorized by the current allowlist
     (`sender_not_authorized`);
   - the `agent_approvals` row still exists (`not_pending`);
   - the row's project equals the bound project (`project_mismatch`);
5. atomically writes `consumedAt` **and the decision** (`approve` / `reject`) into the binding;
6. only then accepts the callback. `drain_approval_results` reads the persisted decision and writes
   `drainedAt` **before** returning it, so a decision made while the app is closing survives the
   restart and one decision is never delivered twice.

A refusal writes nothing, consumes nothing, deletes nothing and sends no success message. The
presser receives a callback alert; the approval remains pending in the app.

### 4.4 Renderer: the project is checked again

`telegram:drainApprovalResults` now returns `{ approvalId, approved, projectId }`. The dashboard
checks `telegramApprovalMatchesRequest(result, req)` before executing or rejecting: the id must
match and both project ids must be present, non-empty and exactly equal. A legacy or malformed
result without a project fails closed. `executionLayer` passes the approval's `projectId` when
requesting delivery.

This is defence in depth. The Rust binding is the authority; the renderer check prevents a
malformed/legacy drain from selecting another project's plan.

---

## 5. Identity and chat/group semantics

| Situation | Messaging | Approval delivery | Callback authority |
|---|---|---|---|
| Private chat, allowlisted `@owner` | allowed | bound to that user id + private chat | same user id only |
| Private chat, allowlisted numeric id | allowed | bound to that user id + private chat | same user id only |
| Group allowlisted by group id | allowed | **not delivered** unless an individual identity has messaged | no participant gains authority from the group id alone |
| Group allowlisted, `@owner` also present, owner messages | allowed | bound to owner's user id + group chat | owner's user id only; another participant is `wrong_sender` |
| Non-allowlisted sender | blocked | no push-target change | n/a |
| Legacy pending approval with no binding | n/a | in-app card only | callback refused `unbound`; a new properly bound approval is required |

The allowlist is unchanged in format. A group id no longer implies approval authority. The owner
must have messaged the bot from an individually identifiable identity (an `@username` entry or
their numeric user id) for approval cards to be delivered.

With more than one individually authorized person, the **most recent one to message** is the bound
operator for the next approval. The app has no separate "owner" notion; the allowlist is the trust
set. If a single operator must receive every approval, configure one individually identifiable
entry rather than several.

---

## 6. Authorized / unauthorized callback matrix

Original = source-verified at HEAD. Corrected = executed through the real functions on isolated
on-disk SQLite.

| Case | Original | Corrected |
|---|---|---|
| Allowed private user, bound approval | queued | accepted once |
| Callback from the bound sender | queued | accepted; binding consumed |
| Callback from another sender | queued | refused `wrong_sender`; nothing queued |
| Callback from another chat | queued | refused `wrong_chat` |
| Callback without a chat identity | queued (used `from.id`) | refused `callback_chat_missing` |
| Replayed callback | queued again | refused `already_resolved` |
| Callback after restart | no durable identity | accepted once from the persisted binding |
| Missing approval row | queued | refused `not_pending` |
| Already-resolved approval | queued | refused `already_resolved` / row deleted |
| Expired binding | no expiry | refused `expired` |
| Actor removed from allowlist after delivery | n/a | refused `sender_not_authorized` |
| Callback bound to another project | could execute the in-memory plan | refused `project_mismatch`; renderer also refuses |
| Legacy pending approval without a binding | queued | refused `unbound` |
| Non-allowlisted message | push target overwritten | no durable or in-memory change |
| Group-only allowlist | any group participant could press | no approval card is bound; callback refused |

---

## 7. What was actually executed

### Rust / native integration

The focused suite drives the production functions the polling loop calls:
`register_inbound_identity`, `bind_approval_for_current_operator`, `consume_approval_binding`,
`take_callback_action`, and the real durable drain, against a real temporary on-disk SQLite database
through `database::init_database`. The pending approval row is created through the real
`agent_approval_save` command, not a hand-written INSERT. It does not call Telegram and does not
require a bot token.

```text
cargo test telegram_approval_identity_tests -- --test-threads=1
32 passed; 0 failed
```

The restart test reopens the same database file, clears the in-memory state, and then accepts the
callback from the persisted binding — proving the binding is durable. A second restart test consumes
a decision, clears process memory, reopens the database and asserts that the decision is delivered
exactly once (and never again).

The full Rust suite was then run on the final source:

```text
cargo test -- --skip export_bindings --test-threads=1
739 passed; 0 failed; 11 ignored; 66 filtered out   (228.53 s)
```

### Non-vacuity (temporary mutations, restored)

- With the inbound allowlist guard removed (`if true` instead of `if identity.allowed`), the
  unauthorized-sender test **failed**: the attacker's chat `999` became the push target instead of
  the owner's `111`.
- With the callback binding checks removed (early `return Ok(existing)`), the missing-approval test
  **failed** by accepting a callback whose approval row did not exist. The remaining tests then
  failed on the poisoned test lock; that cascade is not independent evidence.
- Independently, the two review corrections were test-first: the memory-only decision test and the
  failed-resend test both **failed against the pre-review code** (`None` vs `Some("approve")`, `0`
  vs `1` delivered, and `None` vs `Some(555)` for the surviving binding) before the correction.

Both original mutations were reverted and the restored file matched the pre-mutation SHA-256. The
mutation logs are in `test-output/`.

### TypeScript / focused regression

```text
npx tsc --noEmit                         exit 0
npx vitest run <6 relevant files>        6 files, 103 tests passed
npx vitest run <9 approval/autonomy>     9 files, 198 tests passed
npx eslint <4 changed TS files>          exit 0, 0 errors, 5 standing warnings
sourceEncoding.test.ts                   4 passed
```

Relevant files: `telegramApprovalIdentity` (10), `telegramChatPath` (28), `oneAssistant` (17),
`atlasCapability` (31), `sandboxEnforcement` (13), `sourceEncoding` (4); and the
approval/autonomy/authority set `atlasMasterPhase01`, `playbookApproval`, `autonomySafety`,
`autonomyFailClosed`, `autonomyStartFailClosed`, `loopInvariants`, `missionStatusAuthority`,
`missionChatAuthority`, `commitmentRuntime`.

### Full renderer suite — why the 30 minutes were a slow workload, not a hang

The previous attempt used `vitest run --no-file-parallelism`. Under the repository's required
Windows `vmThreads` pool that runs 550 jsdom files through one worker; the default parallel run of
the same tree completes in **244.13 s**. The suite therefore does not hang and leaks no visible
handle — it is a slow serial configuration, plus the repository's documented load-sensitive
`toolExecutor` dynamic-import flake.

Bounded deterministic run (`npx vitest run --reporter=dot`, default parallelism):

```text
Test Files  7 failed | 526 passed | 17 skipped (550)
Tests       42 failed | 9,052 passed | 25 skipped (9,119)
Duration    244.13 s
```

Every one of the 42 failures is `TypeError: Cannot read properties of undefined (reading 'execute')`
from `await import('../lib/toolExecutor')` inside the test, under parallel load — the same class the
2026-11-04 audit recorded (4 files / 24 tests). The 7 affected files
(`artifactPreviewManifest`, `artifactTypeSelection3796`, `b2GlobalChatClearLifecycle`,
`missionStatusAuthority`, `projectBoundAuthorityConfine37923`, `quotedAndDeferredPersistence`,
`taskRequestedFields`) were re-run together and passed **102/102**. None of them asserts on the
P1-01 path. The full suite is **not** claimed green, and no claim is made that those flake failures
are unrelated to the environment beyond the evidence above.

---

## 8. Preserved behaviour and explicit exclusions

- **Telegram chat writes still fail closed.** `rendererToolBridge.handleRequest` supplies no
  mutation authority; no write grant was added. This correction does not give the Telegram chat
  turn renderer write authority.
- **Claim verification unchanged.** `renderer_bridge::verify_execution_claim`, the ONE renderer
  verifier, and the fail-closed rebuild are untouched; `telegramChatPath` passes.
- **The approval executor is unchanged.** A validated Telegram approval still resolves the same
  `pendingApprovals` entry and calls the same `executeApprovedAction` with the request's own tool
  and arguments. No new grant, no new executor, no new approval system.
- **Proactive notifications remain.** They still go to the last allowlisted chat; an unauthorized
  sender can no longer change that destination.
- **Read-only Telegram chat behaviour is unchanged.** The local backend, action parsing and bridge
  are untouched.
- **No new migration.** The binding rides in the existing `user_preferences` JSON.
- **No second agent, worker, scheduler or tool catalogue.**

---

## 9. Remaining risks and limitations

- **The binding store is app-internal, not cryptographically authenticated.** A local process that
  can edit the SQLite database can forge a binding or approval row. That is the same trust boundary
  as `agent_approvals`; no stronger claim is made.
- **Telegram `from.id` is an account identity.** A shared or compromised Telegram account is not
  solved here. The allowlist still decides which accounts are trusted.
- **24-hour TTL is policy.** A card older than 24 hours requires a new approval. The in-app card is
  unaffected.
- **Group approvals require an individual identity.** A group-only allowlist will not deliver an
  approval card. This is deliberate fail-closed behaviour, not a regression: the previous behaviour
  granted every group participant authority.
- **No live Telegram acceptance.** No real bot token, no live message and no callback were sent.
  This is Rust/native integration, not a live Telegram run. No WebView2 UI path was exercised; the
  only renderer changes are the drained-project check, the delivery `projectId`, and the log line.
- **No installer, installation, tag, push or production data change.** The commit is local.
- **Transport durability.** A validated decision is durable and claimed once. There is a narrow
  window between the drain's claim (`drainedAt`) and the renderer's execution: a crash there applies
  nothing and leaves the approval pending in the app. It cannot duplicate or authorise a write.
- **Full unit suite not green in one run.** The default parallel run completes in 244 s with
  42 load-sensitive `toolExecutor` dynamic-import failures; the 7 affected files pass 102/102
  together. The previous 30-minute non-completion was the serial configuration, not a hang.
- **Preference store is not transactional across writers.** The binding lives in the existing
  `user_preferences` main JSON. In-process writers hold the same database mutex, but a
  read-modify-write pair from the Settings UI could, in principle, drop a binding created between
  its read and write. That fails closed (the approval stays pending in the app); it cannot widen
  authority.

---

## 10. Files

Production:

- `src-tauri/src/telegram_bot.rs` — inbound identity, binding store, durable decision, callback
  authorization, drain result shape, tests.
- `src-tauri/src/commands/telegram.rs` — pass `projectId`; return `projectId` in the drain.
- `src/renderer/lib/autonomousAgent/executionLayer.ts` — send the approval project; log an
  undelivered binding instead of failing silently.
- `src/renderer/components/dashboard/AutonomousAgentPanel.tsx` — refuse a drained result bound to
  another project.
- `src/renderer/lib/telegramApprovalBinding.ts` — the renderer's fail-closed project matcher.
- `src/renderer/tests/telegramApprovalIdentity.test.ts` — 10 tests.

Evidence:

- `test-output/p1-01-focused-rust-review.log` — 32/32 (independent review run).
- `test-output/p1-01-rust-full-suite-review.log` — 739/0/11 (260.11 s).
- `test-output/p1-01-full-vitest-review-summary.log` — distilled full renderer run (244.13 s);
  the raw dot-reporter output was 31 MB of ANSI progress frames and is reproducible, not committed.
- `test-output/focused-rust-tests.log` — the builder's original 21/21.
- `test-output/rust-full-suite.log` — the builder's original 728/0/11.
- `test-output/focused-vitest.log`, `test-output/approval-autonomy-vitest.log`,
  `test-output/tsc.log`, `test-output/eslint.log`.
- `test-output/non-vacuity-inbound-mutation.log`,
  `test-output/non-vacuity-callback-mutation.log`.
- `SUMMARY.json` — machine-readable count summary.

Architecture record: `docs/architecture-decisions/ADR-05-telegram-approval-identity.md`.

---

## 11. Independent adversarial review (2026-11-04)

The review inspected the actual source and drove the real handler functions on isolated on-disk
SQLite; it did not rely on the builder report.

| Case | Result |
|---|---|
| Two approvals, same actor | both bound; accepted independently; correct project carried |
| Approvals in different projects | isolated; a cross-project bound callback is refused |
| Rapid repeated callback | first accepted; replay `already_resolved`; nothing queued |
| Two concurrent callbacks | database mutex serialises; exactly one accept, one refusal, one decision |
| Callback during expiry | `expired`; nothing consumed |
| Callback after in-app resolution | `not_pending`; nothing applied |
| Sender removed from allowlist | `sender_not_authorized`; nothing queued |
| Missing / corrupted binding | `unbound`; unknown decision dropped, never guessed |
| Restart with a consumed decision | delivered once after restart; second drain empty |
| Old callback vs newer approval | old `not_pending`; new accepted |
| Group-only allowlist | no binding/no card; callback refused |
| Individually allowlisted group participant | bound to that `from.id`; another member `wrong_sender` |
| Failed delivery (first send) | binding released; a retry can bind |
| Failed resend | binding of the delivered card is preserved |
| Failed SQLite binding persistence | not fault-injected; code path returns `None` and sends nothing |
| Callback consumption → renderer loss | decision is durable; claim-before-delivery window documented |
| Shutdown with a queued decision | survives restart and is delivered once |
| Legacy pending approval | `unbound`; in-app card remains the authority |

**Reproduced defects and exact corrections**

1. **Memory-only decision.** `take_callback_action` pushed the result into a process-memory vector;
   a decision made just before shutdown was lost. Fix: persist `decision` in the binding at consume
   time; `drain_approval_results` reads and claims (`drainedAt`) it. Pre-fix test failed with
   `left: None, right: Some("approve")` and `left: 0, right: 1` delivered.
2. **Failed resend unbound a delivered card.** `release_failed_binding(id, createdAt)` removed the
   binding by timestamp, which a resend reuses. Fix: `bind_approval_for_send` reports
   `newly_created`; only that send may release. Pre-fix test failed with `left: None, right:
   Some(555)`.

Also hardened: an empty project on either side of `telegramApprovalMatchesRequest` now fails closed;
an unknown persisted decision is dropped rather than interpreted as a reject.

**Authorization invariants re-proved:** authorized individual identity required; group id alone is
never individual authority; callback actor/chat/approval/project bindings must all match; unauthorized
messages cannot set notification destinations; revoked allowlist membership fails closed; replayed
callbacks cannot write; cross-project approvals are refused; expired/cancelled/unbound approvals are
refused; human approval does not replace original action authority; the renderer independently
validates the returned project; Telegram chat writes remain without register-write grants;
notification-only behaviour is intact.

**Verdict:** `P1-01 TELEGRAM IDENTITY CLOSED` (local commit; not installed or pushed).
