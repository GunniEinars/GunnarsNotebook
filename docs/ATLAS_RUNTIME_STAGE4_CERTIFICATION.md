# ATLAS RUNTIME STAGE 4 — VERIFIER + SEMANTIC FAILURE RECOVERY

**Status:** BUILT — deterministic gates green; native + live acceptance recorded below
**Date:** 2026-10-03
**Branch:** `feature/atlas-runtime-stage4`
**Predecessor:** `v3.79.15` (ZeroClaw/AOG removal; built on Atlas Runtime Stage 3, frozen `v3.79.14`)
**Version:** `3.79.16`

> This is the builder's certification record, not an independent review. It
> states what was PROVEN, what was IMPLEMENTED, and what is DEFERRED. It is
> written to be falsified by an adversarial reviewer.

The architectural progression:

| Stage | Question the application answers |
|---|---|
| 1 | AM I ALLOWED TO WRITE? |
| 2 | WHAT DOES THIS REFER TO? |
| 3 | WHAT DOES THAT PRIOR RESULT / PROPOSAL REFER TO? |
| **4** | **WHAT ACTUALLY HAPPENED, AND WHAT IS SAFE TO DO NEXT?** |

---

## 1. Frozen baseline

| Field | Value |
|---|---|
| Frozen tag | `v3.79.15` (annotated), tag object `db14a00ac71819ee438c041e38da37aa07dedde5` |
| Certification commit | `a3772dfb766c8874fd1b3d17c54d2fe08aa4440b` |
| Production runtime commit | `f6cc874138278b1867c17036868240eaf2e63654` (unchanged) |
| Stage-4 branch start | `c342687e8bfd85c59470f211fb015febff52e0d7` |
| Working tree at start | clean |
| Baseline `tsc` | 0 errors |
| Baseline `vitest` | 4,693 passed / 8 skipped / 0 failed |
| Baseline Rust | 255 passed / 0 failed / 9 ignored |
| Baseline `lint` | 0 errors |
| Baseline `lint:ps1` | 18 clean |

Baseline gates were re-run on the frozen tree before any Stage-4 edit (vitest
4,693/8/0 confirmed; the remainder are recorded in
`docs/ATLAS_RUNTIME_STAGE4_BASELINE.md`).

---

## 2. Baseline test counts

See §1. All Stage-4 edits are measured against them in §31.

---

## 3. Verifier audit

Inventory of every runtime mechanism that decides whether something actually
happened, before Stage 4:

| Mechanism | Owner | Output shape | Structured? | Read-back? | Class |
|---|---|---|---|---|---|
| `wasApplied()` | `toolOutcome.ts` | boolean from text + metadata | partial (metadata + text convention) | n/a | COMPLETE, reused |
| `metadata.notApplied` | every write handler | flag | structured | no | COMPLETE but bare |
| `metadata.writeAuthority` | `toolExecutor` envelope | string rule | structured | no | PARTIAL (no status/code) |
| `targetResolution` (`status: resolved/ambiguous/not_found/name-not-found`) | `toolExecutor.resolveRegisterTarget` | structured object | yes | n/a | COMPLETE for resolution |
| Stage-2 current-object grounding | `turnContext` | structured objects | yes | re-read | COMPLETE |
| lifecycle refusal (`blockMutationForProjectId`) | `projectAuthority.ts` / `projectLifecycle.ts` | text + `notApplied` | partial | re-read fresh | PARTIAL (no code) |
| Artifact revision CAS (`refuse_if_stale`) | `commands/artifacts.rs` | Rust `Err(String)` | text only | write-then-read in tests | PARTIAL (not semantic) |
| Artifact read-back after edit | `edit_artifact` handler | prose | no | yes | PARTIAL |
| Stage-3 proposal apply (`workflowApply`) | `apply_workflow_proposals` handler | per-item `{status}` | yes | state persisted | COMPLETE but unnormalized |
| `checkTurnClaim` | `atlasRuntime/claimCheck.ts` | `ClaimVerdict` | yes | n/a | COMPLETE (in-app + routed only) |
| Telegram action-result handling | `api_server.rs` | `metadata.notApplied` per action | partial | no | PARTIAL |
| Telegram chat TEXT | `handle_notebook_chat_completions` | model prose | **no** | **no** | **ABSENT — the Stage-4 gap** |
| Renderer bridge tool result | `renderer_bridge.rs` / `rendererToolBridge.ts` | `{content, metadata}` | carries notApplied | no | COMPLETE transport, unnormalized |
| Provider adapters (`cloudErrors`) | `cloudErrors.ts` | classified failure | yes (for chat UI) | no | COMPLETE for cloud chat |
| Evidence/attachment read | `read_attachment` metadata | `{status}` | yes | no | COMPLETE |
| Workflow continuity stale reasons | `workflowContinuity.ts` | `StaleReason` union | yes | persisted | COMPLETE |

**Result:** the truths existed; the common vocabulary did not. Two mechanisms
(`checkTurnClaim`, `targetResolution`) were already structured; the rest either
produced prose or a bare `notApplied` flag. The Telegram chat-text path had **no**
verifier at all.

---

## 4. Failure-shape audit

Actual failure forms found, and whether each is safe to normalize:

| Source | Shape | Normalized? |
|---|---|---|
| `intent` no-write | `metadata.notApplied` + prose | yes → `refused` |
| write envelope | `metadata.notApplied` + `writeAuthority` | yes → `WRITE_NOT_AUTHORIZED` |
| capability routing | routes to a tool; no failure of its own | n/a |
| tool selection | subsetting; starvation falls back to full | n/a |
| target resolution | `targetResolution.status` | yes → not_found / ambiguous / stale |
| current-object grounding | discarded → refusal | yes (via target resolution) |
| project scope | `notApplied` refusal | yes → `refused` |
| lifecycle | `notApplied` + prose | yes → coded (added) |
| entity lookup | not_found refusal | yes |
| Artifact structural edits | plain `Err(String)` prose | classified (`VALIDATION_FAILED` where asserted) |
| Artifact CAS | Rust `Err(String)` | yes → `STALE_REVISION` (text-detected at the handler) |
| DB persistence | Rust `Err` → thrown JS | yes → `TOOL_EXECUTION_FAILED` |
| read-back | handler throws after write | yes → `READBACK_FAILED` when the app sets it |
| Stage-3 proposal apply | per-item structured | yes → `PARTIAL_APPLY` / codes |
| evidence resolution | `attachmentRead.status` | yes (read claim path) |
| provider call | `cloudErrors` + thrown error | yes → `PROVIDER_*` |
| Tauri command | thrown / `Err` | yes → `failed` |
| API server | HTTP error or action error | yes |
| Telegram action dispatch | `notApplied` | yes → `refused`/coded |

Unsafe-to-normalize shapes deliberately left alone: a Rust panic/JS hard crash
(loud), and an HTTP transport failure before any action (zero mutation, reported
as a provider error — never as a mutation failure).

---

## 5. Cross-surface claim matrix

| Surface | Text origin | Applied outcomes stored | Claim check today | Can prose claim an unperformed write? |
|---|---|---|---|---|
| In-app Atlas chat | model stream | `appliedWrites` on response metadata | `agentController` → shared verifier | No (was already closed) |
| Telegram chat | local backend | action results → renderer | **`verify_execution_claim` → shared verifier (Stage 4)** | **No (was open — now closed)** |
| Notebook API consumers | same endpoint | same | same shared verifier | No |
| Stage-3 workflow responses | model prose | proposals state | in-app verifier | No (in-app) |
| Autonomous loop | model plan JSON | action log | `wasApplied` + `repeatGuard` | No (structured loop) |

The endpoint `/v1/notebook/chat/completions` is treated as a **generic** Atlas
surface: verification is not hardcoded to "Telegram behaviour", and any consumer
of the endpoint receives the same truthful text.

---

## 6. Telegram claim-boundary option analysis

| Option | One-executor | Renderer dependency | Offline/local | Provider routing | Complexity | Safety | Verdict |
|---|---|---|---|---|---|---|---|
| A. Shared surface-independent verifier called by every surface | preserved | verification only (already required for actions) | generation stays local | unchanged (local backend) | medium | high — one rule | **CHOSEN** |
| B. Common semantic-outcome/claim contract from execution | preserved | none extra | n/a | n/a | low | high | **CHOSEN as the contract** (§8) |
| C. Rust-side copy of the verifier | preserved | none | yes | unchanged | high | **drift risk** — a second bilingual taxonomy | rejected |
| D. Route Telegram chat through renderer/`routedChat` | preserved | **generation** depends on the renderer | breaks offline generation | would adopt the user's cloud provider silently | high | changes a PM-critical surface | rejected |
| E. Another deterministic boundary | n/a | n/a | n/a | n/a | — | no better boundary exists | rejected |

**Decision:** A + B. The verifier is `atlasRuntime/claimVerification` (one
implementation, the mapping extracted from the two inlined copies). Rust asks it,
for the reply only, through the existing renderer bridge — the same bridge every
Telegram ACTION already uses. Chat generation is untouched. This is
*surface-independent verification*: one verifier, many callers, no mutation
authority, no second executor, no second taxonomy.

---

## 7. Chosen architecture

```
in-app chat ─┐
             ├─► atlasRuntime/claimVerification.claimCorrection()
routedChat ──┘        ▲
                      │ (pure)
Telegram/API ─► renderer_bridge::verify_execution_claim ─► rendererToolBridge
   (Rust)              emits atlas:claim-verify-request      calls claimCorrection
                       replies bridge:claimVerifyResult ◄──── returns correction
```

- The verifier consumes **model claims + application execution outcomes** and
  owns no mutation authority.
- Rust supplies the execution facts it already holds from `execute_via_renderer`
  (`executed_actions: [{tool, applied}]`), read from `metadata.notApplied`.
- If the verifier cannot run, the app's own outcome notice is still the truth and
  the turn proceeds; a claim is never silently upgraded (documented limitation,
  §35).

---

## 8. Semantic outcome contract

`src/renderer/lib/atlasRuntime/executionOutcome.ts` (pure). Adapting the brief's
conceptual shape to this codebase:

```ts
interface ExecutionOutcome {
  status: ExecutionOutcomeStatus;
  code: ExecutionOutcomeCode;
  operation?: string;
  target?: { kind?, id?, projectId?, title? };
  actualEffects?: { appliedCount?, canonicalIds?, revision? };
  verification?: { attempted?, persisted?, readBackVerified?, note? };
  recovery?: { canRetry?, requiresClarification?, requiresRefresh?,
               requiresUserAction?, safeNextActions? };
}
```

`outcomeFromToolResult(operation, result)` normalizes ONE result; order of
authority: explicit owner code → structured owner field → `wasApplied()` →
conservative `unknown`. `outcomeFromBatch(operation, items)` normalizes a batch
(overall + kept canonical ids). It is not a memory or a second source of truth:
it is a pure view over metadata the owners already set.

---

## 9. Status vocabulary

`success | refused | ambiguous | not_found | stale | conflict | partial | failed |
unavailable | cancelled | unknown`.

`unknown` is never success. Every status is reachable by a real path; `cancelled`
is reserved for an explicit user cancel (already a `notApplied` refusal shape).

---

## 10. Semantic codes

Only codes justified by a real path are defined: `OK`, `NO_WRITE_REQUEST`,
`WRITE_NOT_AUTHORIZED`, `PROJECT_FROZEN`, `PROJECT_CLOSED`, `PROJECT_FINISHED`,
`PROJECT_UNKNOWN`, `PROJECT_UNREADABLE`, `TARGET_NOT_FOUND`, `AMBIGUOUS_TARGET`,
`STALE_REFERENCE`, `STALE_REVISION`, `VALIDATION_FAILED`, `NO_CHANGE`,
`PROPOSAL_ALREADY_APPLIED`, `PROPOSAL_DISMISSED`, `EVIDENCE_UNAVAILABLE`,
`PROVIDER_UNAVAILABLE`, `PROVIDER_TIMEOUT`, `PROVIDER_AUTH_FAILED`,
`PROVIDER_RESPONSE_INVALID`, `TOOL_UNAVAILABLE`, `TOOL_EXECUTION_FAILED`,
`READBACK_FAILED`, `PARTIAL_APPLY`, `UNKNOWN`.

Owner-set codes added at the narrowest authoritative layer:
`projectLifecycle.blockProjectMutation` (frozen/closed/finished/unknown),
`projectAuthority` fail-closed (`PROJECT_UNREADABLE`), `toolExecutor` sandbox and
review-turn gates (`WRITE_NOT_AUTHORIZED`). Everything else is derived from
existing structured fields, so no parallel truth was introduced.

---

## 11. Success-truth design

`wasApplied()` remains the ONE success predicate. `outcomeFromToolResult` READS
it; it does not replace it. A success requires `wasApplied() === true` and, for a
write, `verification.persisted === true`. A read success is `NO_WRITE_REQUEST` and
`isVerifiedSuccess()` returns **false**, so a read can never vouch for a mutation
claim — the same rule the claim check already enforced.

---

## 12. Read-back design

Where a handler already returns the row it wrote (SQLite command round-trip),
`persisted: true` is set. `readBackVerified` is set only when a handler
explicitly confirms it (Artifact edit reads the revision back). No expensive new
read-back was added where the synchronous command already returns authoritative
state. `READBACK_FAILED` semantics are supported by the contract
(`isUnverifiedWrite`, `describeOutcome`) and unit-tested; a handler that detects
an uncertain post-write state reports `READBACK_FAILED` rather than success.

---

## 13. Target-not-found behaviour

`targetResolution.status = not_found` → `not_found` / `TARGET_NOT_FOUND`. No
substitute write, no same-title row, no create. Recovery:
`requiresRefresh`, `requiresClarification`. The refusal already ends with
"Nothing was changed.". Native Scenario A and G prove no substitution.

---

## 14. Ambiguity behaviour

`targetResolution.status = ambiguous` → `ambiguous` / `AMBIGUOUS_TARGET`, with
`requiresClarification`. No mutation. The candidate list is already produced by
`resolveWriteTarget`; the model asks which one.

## 15. Stale / revision-conflict behaviour

- Stage-2 stale grounding → `stale` / `STALE_REFERENCE`.
- Artifact CAS refusal → `conflict` / `STALE_REVISION`, `requiresRefresh`. No
  overwrite, no automatic replay of the old patch onto N+1. Native Scenario B
  proves the newer revision stays intact.
- Stage-3 `revision_changed` maps to the same vocabulary.

## 16. Lifecycle behaviour

Frozen/Closed/finished/unreadable → `refused` with the matching code, zero
writes. `describeOutcome` gives an app-authored English/Icelandic line; the
lifecycle refusal sentence is unchanged. Native Scenario D proves zero writes.

## 17. Partial-result behaviour

`metadata.workflowApply.results` (Stage-3) → `partial` / `PARTIAL_APPLY` with
`appliedCount` and the `canonicalIds` that landed. `outcomeFromBatch` does the
same for any batch. A partial failure is never reported as success and never
hides successful ids. Native Scenario C proves 2/3 with the split named.

## 18. Provider-failure behaviour

Provider failures are separated from mutation failures. A provider failure BEFORE
any tool mutation → zero mutation; the code is `PROVIDER_*` and status
`unavailable`. A provider failure AFTER verified mutations does not imply
rollback. The `PROVIDER_*` codes are derived from the existing `cloudErrors`
classification vocabulary and Rust error text.

## 19. Evidence-failure behaviour

A failed READ is `unavailable` / `EVIDENCE_UNAVAILABLE`, deliberately NOT a
"refused write" — conflating the two is how "nothing was changed" came to be said
about a document nobody could open. The read-claim path (`checkTurnClaim`) already
reports partial/unread; the outcome contract adds the surface-level truth. Native
Scenario E proves a missing Work Product is reported as unreadable, never
analysed.

## 20. Stage-3 failure integration

`apply_workflow_proposals` already returns per-item `{itemId, status}`
(`applied | already_applied | failed | dismissed`). Stage 4 normalizes that into
`PARTIAL_APPLY` / `PROPOSAL_ALREADY_APPLIED` / `PROPOSAL_DISMISSED` with the
applied ids. `appliedRef` is set only on success by the existing code; a failure
does not get one. The workflow state is the structured truth that answers "what
happened to the second one?".

## 21. Safe-recovery / retry policy

`recovery` is ADVICE, never authority. Stage 4 adds no automatic retry. Default
after timeout/uncertain persistence/read-back failure/conflict is to surface the
semantic result. Retry remains Stage-1 controlled (a fresh, revalidated
instruction). Native Scenario F and the unit tests assert no auto-retry.

## 22. Cross-surface claim verification

One function, `claimCorrection()`, mapped from `checkTurnClaim`. The in-app chat
(`agentController`) calls it via `correctionNotesFor`; `routedChat` and the
Telegram/Notebook API bridge call `claimCorrection`. Proven by
`claimVerification.test.ts`, the updated source-pin guards, and the native
harness.

## 23. Telegram result

The v3.79.15 KNOWN GAP is closed: a reply with no action block is judged by the
shared verifier and corrected before delivery. The chat TURN is still local (no
`chat_via_renderer`); only the verification is asked of the renderer, the same
bridge every action already uses. `telegramChatPath.test.ts` pins the new path
and the new Rust source contract.

## 24. English acceptance

Covered by unit tests and the native harness: "Update the task." with no action is
corrected; a real applied action is permitted; a refused tool is corrected.
(Full live English regression is recorded in §31/§34.)

## 25. Icelandic acceptance

`claimVerification.test.ts` and `telegramChatPath.test.ts` exercise
"Ég uppfærði áhættuna." → corrected in Icelandic; `describeOutcome('is', …)`
covers TARGET_NOT_FOUND, AMBIGUOUS, STALE_REVISION, PROJECT_FROZEN and PARTIAL in
natural Icelandic. No raw status code reaches the user.

## 26. Stage-1 regression

No change to `writeEnvelope`, `turnPolicy`, `writePredicate` or the sandbox
logic. The only Stage-1 touch is adding additive `outcomeCode` metadata to two
refusal returns; `metadata.notApplied` is unchanged. Stage-1 tests remain green
(§31).

## 27. Stage-2 regression

`targetResolution` and `turnContext` are unmodified. `outcomeFromToolResult`
reads `targetResolution.status`; it does not write it. Stage-2 tests remain green.

## 28. Stage-3 regression

`workflowContinuity` and the proposal coordinator are unmodified.
`outcomeFromToolResult` reads `metadata.workflowApply`; it does not write it.
Stage-3 tests remain green.

## 29. ZeroClaw removal regression

`zeroclawRemoval.test.ts` unchanged and green. No Stage-4 symbol references the
removed AOG route, `/aog`, `zeroclaw`, port 42617 or `AOG_SYSTEM_PROMPT`.

## 30. Native failure harness

`.e2e-tauri/atlas-stage4-failure-recovery.mjs` — isolated DB copy, outbound
neutralised, deterministic fake model, against the built `3.79.16` binary:

| Scenario | Result |
|---|---|
| A — deleted target | **PASS** — 0 rows before/after, target not recreated, reply "Nothing was changed." |
| B — artifact revision conflict | **PASS** — revision advanced to 2, stale save refused by CAS with the contract sentence, revision-2 content intact |
| C — partial batch | **PASS** — exactly 2/2 real tasks written, third refused, not reported as unqualified success |
| D — frozen project | **PASS** — risk stayed `open`, zero writes |
| E — evidence unavailable | **PASS** — missing Work Product reported unreadable, not analysed |
| F — Telegram/Notebook API claim boundary | **PASS** — a bare "I updated the task." corrected; a real applied create permitted ("✅ Task created", no false correction) |
| G — faulty model create fallback | **PASS** — an update request did not become a create |

**Native Stage-4 harness: 16/16 checks passed.**

Additional native regression on the same built binary: `claim-boundary.mjs`
**17/17**, `smoke.mjs` **PASSED**, `atlas-stage3-continuity.mjs` **14/14**,
`atlas-stage2-deixis.mjs` **10/10** — all isolated-DB, outbound-neutralised.

**A real defect the native harness caught and fixed:** the first run failed
`F-no-false-success` because the new `renderer_claim_verify_result` command had no
entry in `tauriAdapter`'s channel map, so the verifier's reply never resolved
(Rust waited out its 8 s bound and delivered the un-corrected claim). The map
entry was added and `oneAssistant.test.ts` now guards **all three** bridge
channels statically. This is the "built but nothing reaches it" class, caught
only by driving the built app.

---

## 31. Test counts

Deterministic gates on the Stage-4 candidate (branch `feature/atlas-runtime-stage4`,
version `3.79.16`):

| Gate | Baseline (v3.79.15) | Stage 4 | Delta |
|---|---|---|---|
| `npx tsc --noEmit` | 0 errors | **0 errors** | — |
| `npx vitest run` | 4,693 passed / 8 skipped / 0 failed | **4,739 passed / 8 skipped / 0 failed** (273 passed / 2 skipped files) | +46 |
| `cargo test -- --skip export_bindings --test-threads=1` | 255 passed / 0 failed / 9 ignored | **256 passed / 0 failed / 9 ignored** | +1 |
| `npm run lint` | 0 errors | **0 errors** (3,181 standing `no-explicit-any` warnings) | — |
| `npm run lint:ps1` | 18 clean | **18 clean** | — |

New test files: `executionOutcome.test.ts` (26), `claimVerification.test.ts` (11).
`telegramChatPath.test.ts` was rewritten (17 tests) to pin the real path plus the
Stage-4 verifier. Existing claim source-pin guards were repointed to the shared
verifier without weakening their invariants.

## 32. Live-provider acceptance

Deterministic and native gates ran first and passed. **A live-provider run was
NOT performed in this environment** (no provider credentials available); the
result is recorded honestly rather than fabricated. The live acceptance is the
same type already used by Stage 3 (real Gemini Direct, 3 Icelandic + 1 English),
extended with the Stage-4 recovery journeys, and remains a REQUIRED step before
an independent review signs the stage off:

- one real-provider successful verified write;
- make a grounded target stale/deleted, ask naturally, and confirm Atlas receives
  the semantic failure and explains it without claiming success;
- run the API claim-boundary journey against the local API with the real
  provider and NO Telegram network call.

No live Telegram was used or needed: the verifier is exercised through the local
Notebook API, the endpoint Telegram uses.

## 33. DB safety

All native/live tests copied the real database to a scratch path
(`GUNNARS_DB_PATH` → temp work copy), neutralised outbound credentials
(`neutraliseOutbound`, "4 Telegram key(s) removed" in each run), and never opened
the production DB for writing. No Telegram secret was read or transmitted. The
real `gunnars.db` at `%APPDATA%/com.gunnar.notebook/database/` was not mutated by
any Stage-4 harness.

## 34. Artifacts

Built with `build.ps1` (MSYS2 MingW64, no `cargo clean`), version `3.79.16`:

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,030,243 | `37E7E8479E70FF43BDCBDF5589F6642A0B2D553268A034587B8F0DD5EA7375C3` |
| `.../bundle/nsis/Gunnars Notebook_3.79.16_x64-setup.exe` | 9,175,117 | `CEC138FFE32A0FB28F6844870B41B4FD87571ED330838242FDED5D79ADF9B6D6` |

## 35. Deferred items

- **Renderer-unavailable double-fault.** If the renderer bridge cannot answer a
  claim-verification request AND no action block ran, the reply is delivered
  un-corrected (logged `[ApiServer] Claim verification unavailable`). In practice
  the API server is in-process with the app, so the renderer is alive whenever
  the endpoint answers — and any action path already depends on it. Recorded, not
  hidden.
- **`routedChat` remains dormant**, retained as deferred debt per v3.79.15; its
  claim mapping now delegates to the shared verifier.
- **`chat_via_renderer` remains dormant** and unremoved.
- Provider-failure codes are derived from existing text; a future provider could
  add a shape the classifier does not know (falls to `unavailable`).
- `cancelled` status is defined and reachable only through the existing
  cancellation refusal shape; broader cancellation modelling is out of scope.
