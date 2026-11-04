# ADR-05 — Telegram approval identity and callback authority

**Status:** Implemented in the working tree, 2026-11-04. Not installed, tagged or pushed.
**Context:** P1-01 of the 2026-11-04 full-system audit.
**Supersedes:** the approval-channel portion of ADR-04 ("External chat authority"), not its chat
write boundary. Telegram chat writes remain fail-closed.

---

## Problem

The Telegram approval path had no durable identity binding:

- the push target was written before the allowlist decision;
- a numeric group id in the allowlist admitted every participant;
- the inline-keyboard callback enqueued `(approval_id, approved)` with no sender check;
- the renderer drained by approval id only.

An unlisted user could redirect alerts, receive an approval card and resolve it. A group
participant could do the same without ever being the intended operator.

## Decision

### 1. Push-target registration is an allowlisted side effect

`register_inbound_identity` evaluates the existing allowlist and writes `telegramChatId` /
`telegramChatType` / `telegramChatUsername` only when the message is allowed. A blocked message
changes no durable or in-memory state. It updates `telegramActorId` /
`telegramActorUsername` only when the sender is **individually** authorized.

### 2. Chat authorization is not individual approval authority

Two questions are answered separately:

- **May this chat message the bot?** `@username`, or a numeric entry equal to the chat id.
- **May this person resolve an approval?** `@username`, or a numeric entry equal to `from.id`.

A numeric group id therefore authorizes the group's messages but never an individual participant's
approval. A group approval is delivered only when an individually authorized person has established
the actor, and it remains bound to that person's `from.id`.

### 3. Delivery binds approval, identity, chat and project

Before send, `bind_approval_for_current_operator` records:

```
chatId, chatType, actorId, actorUsername, projectId, createdAt, expiresAt, consumedAt
```

under `telegramApprovalBindings` in the existing `user_preferences(key='main')` JSON, keyed by
approval id. No schema migration. Bindings are pruned after seven days and capped at 100.

- An existing different binding is never overwritten. An approval cannot be re-aimed at another
  chat, actor or project.
- A resend is allowed only for the same live binding.
- A failed HTTP send removes only the binding **that send created**. A failed *resend* must not
  remove the binding of a card that was already delivered.
- No individually authorized actor, or an actor no longer in the allowlist, means **nothing is
  sent**; the in-app approval card remains the authority.

TTL is 24 hours. It is a policy boundary, not a model decision.

**Legacy private-chat recovery.** Pre-P1-01 prefs have no actor or chat type. A positive stored chat
id is a private chat/user id; if the allowlist individually authorizes that id or the stored
username, the actor is recovered and persisted. A negative group id is never recovered.

### 4. Callback validation consumes and persists the decision

`take_callback_action` refuses a callback unless all of the following hold:

- well-formed `approve:<id>` / `reject:<id>`;
- a `callback.message.chat.id` is present;
- a binding exists for the approval id;
- the binding is not consumed and not expired;
- `from.id` equals the bound actor;
- the callback chat equals the bound chat;
- the actor is still individually authorized by the current allowlist;
- the `agent_approvals` row still exists;
- the row's project equals the bound project.

Only then is `consumedAt` written, **the decision (`approve` / `reject`) is persisted in the same
binding**, and the callback is accepted. A refusal writes nothing and changes no approval state. The
presser receives a callback alert; the approval stays pending in the app.

### 4a. Delivery is durable, claimed once

`drain_approval_results` reads the persisted decisions, not a process-memory queue. For each
undelivered decision it writes `drainedAt` **before** returning the result, so a decision is
delivered at most once even across a restart. A decision consumed while the app is closing (or
before the Dashboard's next poll) therefore survives the restart instead of being lost. A decision
older than the 24-hour TTL is not applied. Only `approve` / `reject` are executable; an unknown
value in a corrupted binding is dropped, never guessed.

Delivery is therefore **effectively exactly-once for one decision**: one validated callback produces
one durable decision, one drain claims it, and the renderer's one-shot approval execution plus the
pending-approval row guard a repeat. The remaining window is a crash between the claim and the
renderer's execution; in that case nothing is applied and the approval row remains pending in the
app.

### 5. Renderer verifies the project again

The drain carries `projectId`. The dashboard refuses a result whose id or project is missing,
empty or different from the pending request. The Rust binding is authoritative; this is defence in
depth against a malformed or legacy drain shape.

### 6. Legacy approvals fail closed

A pending approval with no binding (all approvals created before this correction) cannot be
resolved from Telegram. The in-app card still works. The user must create a new, properly bound
approval if they want Telegram resolution.

## Explicit non-goals

- No Telegram chat-turn write authority. Telegram's tool calls still reach the renderer bridge
  without a mutation authority and are refused for writes.
- No second approval system, executor, agent, scheduler or bot.
- No change to `agent_approvals`, `executeApprovedAction`, the human-approval gate or the claim
  verifier.
- No broad group approval privilege.

## Consequences

- Existing private-chat approvals keep working when the allowlist identifies the sender by
  `@username` or by the private chat's numeric id.
- A group-only allowlist no longer receives approval cards. This is intentional; the previous
  behaviour granted every group participant authority.
- A valid Telegram approval is single-use. A replay, a resolved row or an expired card is refused.
- The binding and the decision survive a process restart because they are stored in SQLite, not in
  memory.
- The binding is not cryptographically authenticated. A local process able to edit the database can
  forge it, exactly as it could forge an `agent_approvals` row. No stronger claim is made.
- With more than one individually authorized person, the **most recent one to message** becomes the
  bound operator for the next approval. There is no separate owner record; the allowlist is the
  trust set. A deployment that requires one approval recipient should configure one individually
  identifiable allowlist entry.

## Independent review (2026-11-04)

A separate adversarial pass reviewed the source rather than the builder report and reproduced two
durability defects, both now corrected:

1. **A consumed decision lived only in process memory.** An approve/reject pressed just before
   shutdown (or before the Dashboard's next 10 s poll) was lost; the card remained pending, but the
   user had already been told it was executing. The decision is now persisted in the binding and
   drained after a restart.
2. **A failed RESEND deleted an already-delivered binding.** The release-on-failure path removed
   the binding by `createdAt`, which a resend reuses, so a transient resend failure unbound a card
   that had been delivered successfully. A send now records whether it created the binding, and
   only that send may release it.

Both regressions have Rust tests that fail against the pre-review implementation. The concurrent
duplicate-callback case (two callbacks racing for one approval) is accepted exactly once because the
database mutex serializes consume, and the second sees `consumedAt`. Two approvals for the same
actor in different projects stay project-isolated; a corrupted/unknown decision is dropped.

## Residual risks

- Telegram account compromise is outside this boundary; the allowlist decides trust.
- Wall-clock TTL and allowlist changes are enforced at callback time, not by a background job. A
  periodic prune exists only as a bounded write-time housekeeping step.
- A callback refusal is visible to the presser as a Telegram alert; it is not a durable audit row.
  The existing action log and approval row remain the durable record of an applied decision.
- There is a narrow window between the drain's durable claim and the renderer's execution. A crash
  there applies nothing and leaves the approval pending in the app; it does not duplicate or
  authorise anything.
- The 24-hour TTL also bounds delivery of a decision made while the app stayed closed.
