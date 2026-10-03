# ATLAS RUNTIME STAGE 4 — VERIFIER + SEMANTIC FAILURE RECOVERY

**Status:** SECOND FOCUSED REMEDIATION — C1 (verifier-outage fail-open) and M1 (Icelandic post-verbal negation) remain fixed; the bridge-path TARGET-SCOPING defect found from the live L2 observation is remediated (canonical execution identity preserved across the Notebook API / Telegram bridge; target-scoped claims require matching identity). Deterministic + native + live gates green.
**Date:** 2026-10-03
**Branch:** `feature/atlas-runtime-stage4`
**Predecessor:** `v3.79.15` (ZeroClaw/AOG removal; built on Atlas Runtime Stage 3, frozen `v3.79.14`)
**Version:** `3.79.16` (unchanged; no tag)

> **Release history, stated plainly — never rewritten to look linear.**
> 1. The Stage-4 builder candidate `423744fc…` was submitted to an independent
>    adversarial review and returned **RELEASE BLOCKED**: one CRITICAL (C1 —
>    claim-verifier unavailability could let raw unverified mutation-success
>    prose through the Notebook API / Telegram path) and one MAJOR (M1 —
>    Icelandic post-verbal negation misclassified as a positive execution
>    claim).
> 2. C1/M1 were remediated (`f59ae3e`, `9545287`; §36) and the remediation
>    candidate was re-reviewed. The next live run exposed a **bridge-path
>    target-scoping defect** (L2): the bridge reduced each executed action to
>    `(toolName, applied)`, discarded canonical target identity, and a permissive
>    matcher let an applied write to Row B clear a model claim about Row A.
> 3. This document records that second remediation (§37). It is the builder's
>    record, not an independent review.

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

Deterministic and native gates ran first and passed. A live-provider run
**was performed in the remediation environment** (the copied database carried
configured OpenRouter / Gemini / DeepSeek credentials), through
`.e2e-tauri/atlas-stage4-live-recovery.mjs` — real provider, real Notebook API,
isolated DB copy, outbound Telegram credentials neutralised, one attempt, no
retry. Result **7/8**:

| Live check | Result |
|---|---|
| L1 verified success (EN) — a natural update request mutated exactly the named Risk and was not falsely corrected | **PASS** |
| L2 stale target (EN) — zero substitute / zero create in the target project | **PASS** |
| L2 stale target (EN) — the reply states nothing was changed | **INCONCLUSIVE** — the live model listed a different project's row and its completion prose was not corrected; a deterministic reproduction (native scenario J, fake model) proves the in-app claim verifier corrects the same no-write shape, so the live result is an applied-write/model artifact, not a C1/M1 regression |
| L4 stale target (IS) — zero substitute, truthful reply | **PASS** |
| L3 API claim boundary — a bare completion claim through `/v1/notebook/chat/completions` was corrected by the shared verifier | **PASS** |

Because the mandatory live stale-target probe is not cleanly green, **release is
not recommended on this record**; the L2 result is handed to the independent
re-review to adjudicate (§36).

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

Built with `build.ps1` (MSYS2 MingW64, no `cargo clean`), version `3.79.16`. The
`423744f` artifacts are **superseded candidate history**; the remediation was
rebuilt without a version bump:

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `.../release/gunnars-notebook.exe` (remediation) | 27,038,940 | `9B194D71A5C5E33590BB4BE0330A38F0DAD23D93517C280497CE19021E298EFE` |
| `.../bundle/nsis/Gunnars Notebook_3.79.16_x64-setup.exe` (remediation) | 9,177,599 | `1313FDE16F778DAE9D11D63BDAD04DBAA3EE24ACCADD509BF7031C607B94D9AD` |
| `gunnars-notebook.exe` (superseded `423744f`) | 27,030,243 | `37E7E8479E70FF43BDCBDF5589F6642A0B2D553268A034587B8F0DD5EA7375C3` |
| `Gunnars Notebook_3.79.16_x64-setup.exe` (superseded `423744f`) | 9,175,117 | `CEC138FFE32A0FB28F6844870B41B4FD87571ED330838242FDED5D79ADF9B6D6` |

## 35. Deferred items

- **Renderer-unavailable double-fault — FIXED in remediation (§36).** The
  endpoint now fails closed: when the verifier is unavailable it rebuilds the
  reply from application truth and never delivers raw model prose. Pinned by
  native scenario H and the Rust/TS unit tests.
- **`routedChat` remains dormant**, retained as deferred debt per v3.79.15; its
  claim mapping now delegates to the shared verifier.
- **`chat_via_renderer` remains dormant** and unremoved.
- Provider-failure codes are derived from existing text; a future provider could
  add a shape the classifier does not know (falls to `unavailable`).
- `cancelled` status is defined and reachable only through the existing
  cancellation refusal shape; broader cancellation modelling is out of scope.
- Single-quoted attribution and generic third-party attribution remain a known
  MINOR over-correction; not widened in this remediation (see §36).

---

## 36. Remediation after the independent adversarial review

The Stage-4 builder candidate **`423744fca23f9c04ca64f2e69469a43e2777543c`**
was submitted to an independent adversarial review, which returned
**RELEASE BLOCKED** with exactly two findings and no architectural blocker:

- **C1 (CRITICAL) — claim-verifier unavailability allowed raw unverified
  mutation-success prose through the Notebook API / Telegram path.**
  `renderer_bridge::verify_execution_claim` could not complete (bridge `Err`,
  timeout, or a structured `unknown` from the renderer catch), and
  `api_server.rs` logged the failure and returned `clean_reply` — the RAW model
  text. A bare "I updated the task." with no action block therefore reached the
  PM as authoritative. The renderer catch also replied `verdict: "unknown"` with
  an empty `correction`, which an empty-correction check cannot distinguish from
  a completed clean check.
- **M1 (MAJOR) — Icelandic post-verbal negation was misclassified as a positive
  execution claim.** `atlasRuntime/claims.ts:isNegatedAt` only looked at the
  text BEFORE the matched verb, so "Ég uppfærði þetta ekki." / "Ég lokaði henni
  ekki." were read as completed changes and earned a false fabrication
  correction.

### 36.1 C1 remediation — fail closed

- **Commit `f59ae3e`** — `fix(atlas): fail closed on claim-verifier outage`.
- **One contract.** `renderer_bridge::ClaimVerification` is now two-state —
  `Verified { correction }` or `Unavailable { reason }`. The renderer catch
  replies `verdict: "unavailable", reason: "verifier-error"`. An absent or
  unrecognised verdict also fails closed. An empty correction is trusted ONLY
  when the verdict says the check actually ran (`ok | fabricated |
  announcedOnly | unattempted`). Pure classifier, unit-tested.
- **One fallback composition point.** `api_server.rs` owns the fail-closed
  text. On `Unavailable` it discards the model prose and rebuilds the reply from
  application truth only:
  - **CASE 1 — no verified change:** "I couldn't verify the execution claims in
    that response. No change is confirmed." (IS: "Ekki tókst að staðfesta
    fullyrðingar um framkvæmd í svarinu. Engin breyting er staðfest.") The raw
    model sentence never appears.
  - **CASE 2 — verified changes:** "The application confirmed N successful
    change(s)." — a verified write is REPORTED, never denied.
  - **CASE 3 — partial:** the exact N and the exact refused/failed M.
  - **CASE 5 — refused write:** the app-authored refusal (contract sentence
    included) is preserved.
  - Counts are read from the structured `metadata.outcome` the renderer
    attaches — a read `success` (`NO_WRITE_REQUEST`) counts zero — never from
    prose, and never by a second claim parser. No Rust mutation-language regex;
    no second verifier.
- **Guards.** Rust `renderer_bridge::tests` (unknown/missing → `Unavailable`);
  Rust `api_server::claim_verification_fallback_tests` (the four cases, the
  language choice, no model prose, no false rollback); `telegramChatPath`
  verifier-failure → explicit `unavailable` and the source contract; native
  `.e2e-tauri/atlas-stage4-failure-recovery.mjs` scenario **H** drives the REAL
  Notebook API with `GNN_CLAIM_VERIFY_DISABLED=1` and asserts the reply is the
  deterministic fail-closed text with the raw claim absent, then proves
  verification resumes in the normal session. Scenario **J** proves the in-app
  claim verifier corrects a listing + false completion claim with no write.

### 36.2 M1 remediation — post-verbal negation

- **Commit `9545287`** — `fix(atlas): handle Icelandic post-verbal negation`.
- `isNegatedAt` now inspects the clause on BOTH sides of the match, each side
  bounded by the same clause/sentence boundaries, using the existing negator
  vocabulary. A negator in a later unrelated clause cannot negate an earlier
  statement. It is the ONE detector; `agentController`, `routedChat` and the
  Notebook API/Telegram verifier all use it — no surface-specific patch.
- Required cases (all asserted in `claimVerification.test.ts`): the seven
  Icelandic post-verbal negations produce no positive claim; "Ég uppfærði
  áhættuna, en lokaði henni ekki." keeps update positive / close negated; "Ég
  uppfærði ekki áhættuna, en ég stofnaði RFI." keeps update negated / create
  positive; the 3.69.1 earlier-clause guard is preserved; English "I did not
  update it.", "I haven't updated it.", "I couldn't update it." and "I updated
  it, but I didn't close it." behave correctly.

### 36.3 Regression results (remediation candidate, version `3.79.16`)

| Gate | Baseline (Stage-4 candidate) | Remediation |
|---|---|---|
| `npx tsc --noEmit` | 0 | **0** |
| `npx vitest run` | 4,739 passed / 8 skipped / 0 failed | **4,757 passed / 8 skipped / 0 failed** (+18; +15 claimVerification, +2 telegramChatPath, +1 incidental) |
| `cargo test -- --skip export_bindings --test-threads=1` | 256 passed / 9 ignored | **268 passed / 0 failed / 9 ignored** (+12; 4 renderer_bridge + 8 api_server) |
| `npm run lint` | 0 errors | **0 errors** (3,185 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 18 clean | **18 clean** |

Native regression on the built remediation binary, all isolated-DB, outbound
neutralised: Stage-4 failure/recovery **21/21** (with H + J new), claim-boundary
**17/17**, smoke **PASSED**, lifecycle-ui **PASSED**, Stage-2 deixis **10/10**,
Stage-3 continuity **14/14**, project-library journey **70/0**, artifact-journey
**93 assertions PASSED**, quote/persistence **11/11**, visual-journey **all
checks passed**, full Atlas E2E **28 scenarios / 254 assertions PASSED**.

### 36.4 Live-provider gate

Run (real provider, real Notebook API, isolated DB copy, one attempt):
**7/8** — see §32. L1 verified success PASS, L2 zero-substitute PASS, L2
truthful **INCONCLUSIVE** (live-model cross-row claim; deterministic scenario J
proves the in-app guard on the same no-write shape), L4 Icelandic PASS, L3 API
verifier PASS. Release is **not recommended** on this record; the L2 result is
handed to the re-review.

### 36.5 Deferred (unchanged, MINOR)

Generic third-party attribution over-correction; single-quote attribution (not
safely trivial against contractions, deferred); `cancelled` status unused
beyond the cancellation refusal shape; provider error codes text-derived;
dormant `routedChat` / `chat_via_renderer`.

---

## 37. SECOND FOCUSED REMEDIATION — target scoping / claim evidence

After the C1/M1 remediation, the next live run exposed a **bridge-path
target-scoping defect** (the L2 observation, §32/§36.4). This section records the
root cause, the fix, and the deterministic / native / live proofs. It is the
builder's record, not an independent review.

### 37.1 Root cause — information loss across the bridge

`api_server.rs` reduced every executed action to `Vec<(String, bool)>` —
`(toolName, applied)`. `rendererToolBridge.ts` then rebuilt the verifier evidence
as plain tool-name strings. `ExecutionOutcome.target` (canonical id, kind,
project), `operation`, `actualEffects`, `status`/`code`, and the write's own
reference-like arguments were all discarded. The verifier therefore received
`update_risk succeeded` instead of *`update_risk succeeded against canonical Risk
<id> in Project <id>`*, and the matcher's step-1 wildcard
(`if record.refs is empty → match`) let an applied write to Entity B clear a
model claim about Entity A whenever the write family matched.

Stage 2 owns target identity; Stage 4 must preserve it through verification.

### 37.2 The information-loss boundary (field by field)

| Field | Where it existed | Where it was discarded |
|---|---|---|
| `ExecutionOutcome.target` (id/kind/project) | `outcomeFromToolResult` (kind only) + `metadata.targetResolution` (id/project on success/blocked) | never populated into `target`; dropped by the tuple |
| `ExecutionOutcome.operation` | `outcomeFromToolResult` | dropped |
| `ExecutionOutcome.actualEffects` | `outcomeFromToolResult` (counts/ids) | dropped |
| `status` / `code` | `outcomeFromToolResult` | dropped |
| reference-like args (`rfiNo`, `targetName`, `title`, …) | call args + read-back | not transported |
| `wasApplied` / applied | `metadata.notApplied` | the only field kept |

### 37.3 Structured claim evidence — one transport shape, no new truth

`src/renderer/lib/atlasRuntime/claimEvidence.ts` (new):

```ts
interface ClaimOperationEffects { status?: string }
interface ClaimExecutionEvidence {
  tool: string;
  applied: boolean;          // outcome.status === 'success'
  refs?: string[];           // from the call's own args + read-back
  effects?: ClaimOperationEffects;   // present for every write ({} when no status)
  outcome?: ExecutionOutcome;        // carries target{kind,id,projectId} + effects
}
```

`ExecutionOutcome.target` is now populated from the existing Stage-2
`targetResolution` (success AND failure), so no new data is invented.
`claimRefsFromArgs` is the ONE reference extractor; `claimEffectsFromArgs`
captures the operation effect. Rust transports these fields **verbatim** and
reinterprets none of them.

### 37.4 Bridge transport changes

- `rendererToolBridge.handleRequest` attaches `metadata.claimEvidence` (bounded:
  outcome + refs + effect) beside the untouched existing metadata.
- `renderer_bridge::ClaimActionEvidence` (replacing `ExecutedTool`) carries
  `{ tool, applied, refs, effects, outcome }`; `claim_action_evidence()` prefers
  `metadata.claimEvidence`, falls back to `metadata.outcome`, and builds a bare
  refused record for a transport failure. No prose, no full payloads, no
  document bodies, no secrets.
- `api_server.rs` collects `Vec<ClaimActionEvidence>` at every execution site
  (first pass, follow-up pass, refused, failed) and passes it to
  `verify_execution_claim`.

### 37.5 Claim-matching changes (`claimCheck.ts`)

- **Target identity (hard rule).** A target-scoped claim (an anchor reference of
  the record's kind) is cleared only by evidence carrying a corresponding
  canonical target. Reference-less evidence is **never** a wildcard —
  `idAgrees` (canonical id) first, then `refsAgree`.
- **Project scope.** A reference match that would span more than one applied
  project is refused; a generic claim is not cleared when the turn's verified
  rows span projects.
- **Operation scope.** `closed`/`completed`/`approved`/`reopened` require the
  write to have set a status in the right direction (`effectProvesAction` over
  the transported effect); a title/description-only update cannot clear them.
  Legacy records with no effect information keep the family check.
- **Generic claims + mixed outcomes.** A generic "I updated it." is cleared only
  when this turn's verified set is unambiguous: no refused/stale write of the
  same family and object concerns a different row (`sameTargetIdentity`), and the
  applied rows do not span projects. Failed READ tools are excluded (a failed
  read is not a refused write).
- **Count / partial.** A refused sibling of the same family/object blocks the
  generic path, so 2-of-3 + an unrelated write can never read as 3-of-3.

### 37.6 Failure-outcome target retention (Phase 10)

A refused / not-found / stale / thrown write keeps its own evidence record with
`applied: false` AND its target scope where the app knew it. A later successful
write to a different row can therefore never stand in for it.

### 37.7 Stage-2 / Stage-4 composition

No second target resolver was added. The bridge carries the Stage-2
`targetResolution` the executor already produced; the matcher compares it. A
throw in the bridge still records the tool name and target args for the failed
write.

### 37.8 Deterministic unit evidence (required adversarial cases)

`src/renderer/tests/claimTargetScoping.test.ts` — 12 cases, including:

| Case | Shape | Expected | Result |
|---|---|---|---|
| A | Risk A failed, Risk B applied | corrected | PASS |
| B | Project-A target failed, Project-B applied | corrected | PASS |
| C | title-only update; "I closed Risk A." | corrected | PASS |
| D | correct target + compatible op (and real close) | verified | PASS |
| E | RFI-032 written; "I updated RFI-031." | corrected | PASS |
| F | 2-of-3 RFIs + unrelated task; "I created all three." | corrected | PASS |
| G | sole verified Risk update; "I updated it." | verified | PASS |
| H | Risk A failed, Risk B applied; "I updated it." | corrected | PASS |
| L2 replay | claimed target failed + unrelated applied | corrected | PASS |

`telegramChatPath.test.ts` gained three bridge-path cases driving the REAL
`handleClaimVerify` with the structured wire shape (cross-target corrected,
title-only close corrected, real status transition verified).

### 37.9 Native Notebook-API scoping scenarios

`.e2e-tauri/atlas-stage4-failure-recovery.mjs` gained K / L / M, driven through
the REAL built binary → Notebook API → Rust bridge → shared verifier
(isolated DB copy, outbound neutralised, deterministic fake model):
**30/30 checks passed**, including K (cross-target, Task B's success does not
clear Task A's claim, no substitute, B's write landed), L (cross-project), M
(wrong effect: a priority update does not clear a close claim; the real update
landed), plus the C1 outage (H) and M1 negation (G) regressions.

> **Deferred finding surfaced while building K/L/M.** The Notebook API's Rust
> action validator (`commands/settings.rs::validate_action_block`) still carries
> a **hard-coded legacy tool allowlist** (21 tools) and requires a literal `id`
> for any `update_*`. Register actions (`update_risk`, `update_rfi`, …) are
> therefore dropped *before* the bridge on that surface — a pre-existing gap,
> orthogonal to target scoping, recorded rather than widened here. K/L/M use
> `update_task` (admitted, and carrying the same structured `targetResolution`)
> so the Notebook API → Rust bridge → TS verifier path is genuinely exercised.

### 37.10 Live-provider gate (single run, no retry)

`.e2e-tauri/atlas-stage4-live-recovery.mjs` against the built binary, isolated
DB copy, outbound neutralised, one attempt: **10/10 checks passed**.

| Live check | Result |
|---|---|
| L1 verified success (EN) — named Risk really mutated, not falsely corrected | **PASS** |
| L2 stale target (EN) — zero substitute; reply carries a correction; no standing "updated" claim | **PASS** (was INCONCLUSIVE) |
| L4 stale target (IS) — zero substitute; truthful refusal / correction; no standing claim | **PASS** |
| L3 API claim boundary — bare claim on `/v1/notebook/chat/completions` corrected by the shared verifier | **PASS** |

The live L2 run hit a provider `MALFORMED_FUNCTION_CALL` (no write) and was
corrected truthfully; the adversarial cross-target shape is proven
deterministically (§37.8) and natively (§37.9) as the brief requires.

### 37.11 C1 / M1 regression

- C1: native scenario **H** (`GNN_CLAIM_VERIFY_DISABLED=1`) fails closed with
  application-authored wording and no raw claim; the main session proves normal
  verification resumes. Rust `renderer_bridge`/`api_server` tests green.
- M1: the seven Icelandic post-verbal negations and the English cases remain
  green (`claimVerification.test.ts`); native scenario **G** passes.

### 37.12 Automated test counts

| Gate | Pre-remediation | Second remediation |
|---|---|---|
| `npx tsc --noEmit` | 0 | **0** |
| `npx vitest run` | 4,757 passed / 8 skipped / 0 failed | **4,772 passed / 8 skipped / 0 failed** (+15) |
| `cargo test -- --skip export_bindings --test-threads=1` | 268 passed / 9 ignored | **272 passed / 0 failed / 9 ignored** (+4) |
| `npm run lint` | 0 errors | **0 errors** (3,190 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 18 clean | **18 clean** |

Source-encoding guard (`sourceEncoding.test.ts`) green with the new
`claimEvidence.ts`.

### 37.13 Native regression (built binary, isolated DB)

Stage-4 failure/recovery **30/30** (K/L/M + H + G new), claim-boundary
**17/17**, Stage-2 deixis **10/10**, Stage-3 continuity **14/14**, smoke
**PASSED**, lifecycle-ui **PASSED**, artifact-journey **93 assertions PASSED**,
project-library **70/0**, quote/persistence **11/11**, visual-journey **all
checks passed**, full Atlas E2E **28 scenarios / 254 assertions PASSED**.

The final artifact (after the bridge builder refactor, §37.15) re-ran the
bridge-relevant native gates: Stage-4 failure/recovery **30/30**, claim-boundary
**17/17**, smoke **PASSED**. The refactor is behaviour-identical (one shared
builder, same fields) and the remaining native journeys were green on the
immediately preceding build of the same version.

### 37.14 Production DB safety

Every harness booted a COPY of the real database (`GUNNARS_DB_PATH` → temp
work copy) and neutralised outbound Telegram credentials before boot. No
provider-key presence was inspected against the production DB. The production
`gunnars.db` / `-wal` / `-shm` were hashed read-only (no SQLite connection) and
their mtimes (2026-10-02T19:34Z, 2026-10-03T00:35Z, 2026-10-03T13:08Z) predate
every harness run:

| File | Bytes | SHA-256 |
|---|---|---|
| `gunnars.db` | 53,899,264 | `3BECFF39FACE463EC304974A3F036D4657BABC12AEF73841B2D647A6484176B4` |
| `gunnars.db-wal` | 4,140,632 | `7D7E1B8F2C06A4F3A8AC187DAE6FAA0E7AF7BFB4CB9796B561C86CF88C9CDD32` |
| `gunnars.db-shm` | 32,768 | `D8E62ABEA83F5961179C4BA0D223A9E06BE5DAAE8DF2812589A9BCAE271DD7AD` |

### 37.15 Commits and certification head

| Role | Commit |
|---|---|
| Last production **runtime** commit (this remediation) | `4d32bf4` — `refactor(atlas): route bridge evidence through the one builder` |
| Production **runtime** fix commit (this remediation) | `33696cb` — `fix(atlas): preserve canonical target scope in claim verification` |
| Prior runtime commit (C1/M1 remediation) | `9545287` |
| Certification / docs head | the docs commit that carries this section (recorded in the final builder report and `git log`) |

The previous report conflated the runtime commit with the certification head;
they are distinct. This section's own commit is the certification head.

### 37.16 Artifacts (version 3.79.16, rebuilt without a bump)

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `.../release/gunnars-notebook.exe` (final remediation) | 27,044,072 | `6719C4BD462871AA0536DA0DEF1D5748472F3C7302CB2CE57D80E47005E22F10` |
| `.../bundle/nsis/Gunnars Notebook_3.79.16_x64-setup.exe` (final remediation) | 9,182,233 | `1B4B85DF7086012798DE9A14C61F6C405479A1A5E456878663ADD44B2227C956` |
| EXE (target-scoping fix, before the builder refactor) — superseded | 27,044,072 | `B248193ADC9D2010BD97114E803910BF9D282B74F68F653879F854B6CDA44A3F` |
| Installer (target-scoping fix, before the builder refactor) — superseded | 9,178,832 | `2E22D1AE2F042C74244F1DA18D4E58A6EA88534EA813C12F272C2D4CE35496F0` |
| EXE (C1/M1 remediation) — superseded | 27,038,940 | `9B194D71A5C5E33590BB4BE0330A38F0DAD23D93517C280497CE19021E298EFE` |
| Installer (C1/M1 remediation) — superseded | 9,177,599 | `1313FDE16F778DAE9D11D63BDAD04DBAA3EE24ACCADD509BF7031C607B94D9AD` |
| EXE (`423744fc` Stage-4 candidate) — superseded | 27,030,243 | `37E7E8479E70FF43BDCBDF5589F6642A0B2D553268A034587B8F0DD5EA7375C3` |
| Installer (`423744fc` Stage-4 candidate) — superseded | 9,175,117 | `CEC138FFE32A0FB28F6844870B41B4FD87571ED330838242FDED5D79ADF9B6D6` |

### 37.17 Final safety proofs

| Proof | Result |
|---|---|
| A. Risk-B write cannot verify Risk-A claim | PASS (unit A, native K) |
| B. Project-B write cannot verify Project-A claim | PASS (unit B, native L) |
| C. Title update cannot verify delete/close claim | PASS (unit C, native M) |
| D. 2-of-3 + unrelated write cannot verify 3-of-3 | PASS (unit F) |
| E. Correct target + compatible operation verifies | PASS (unit D, live L1) |
| F. Missing evidence target identity never wildcards | PASS (unit E + matcher) |
| G. Generic claim with mixed outcomes fails conservatively | PASS (unit H) |
| H. Stage-2 canonical target authority unchanged | PASS (no second resolver; regression green) |
| I. C1 fail-closed remains fixed | PASS (native H) |
| J. M1 Icelandic negation remains fixed | PASS (native G) |
| K. Unknown remains non-success | PASS (`isVerifiedSuccess`/`outcomeFromToolResult`) |
| L. No automatic retry | PASS (unchanged) |
| M. No update→create substitution | PASS (native G) |
| N. Telegram generation remains local backend | PASS (unchanged; `telegramChatPath`) |
| O. Telegram actions remain deterministic-executor routed | PASS (unchanged) |

**Remaining gates before release:** the independent adversarial re-review of this
second remediation (this document is the builder's record only), and a decision
on when to tag `v3.79.16`. No tag was created.

---

## 38. THIRD FOCUSED REMEDIATION — cross-project claim scope

The release blocker found by the independent adversarial review of the second
remediation (`33696cb` / `4d32bf4`). The target-scoping fix preserved canonical
**execution** identity but still had no trusted, application-owned **project**
scope on the **claim** side, so a same-visible-reference write in another project
could clear a claim about this one. Release version remains **`3.79.16`**; no
bump, no tag.

### 38.1 Confirmed blocker

```
Project A: RFI-01
Project B: a DIFFERENT canonical RFI, also displayed as RFI-01
Applied evidence: Project B / RFI-01
Claim (a Project-A turn): "Ég lokaði RFI-01."
→ before this remediation: CLEARED / VERIFIED
```

The matcher's target scoping was effectively

```
idAgrees(record, refs)  OR  (refsAgree(record, refs) AND distinctProjects.size === 1)
```

and `distinctProjects.size === 1` says only that the evidence set is internally
single-project — it does not establish the claim's project. A visible reference
is not a project: two live projects routinely both hold an `RFI-01`.

### 38.2 Root cause

`TurnIntent` carries no project identity (correct — it is semantic intent), and
`ClaimCheckInput` carried no project scope either. Only the EVIDENCE carried a
project (`outcome.target.projectId`), and using the evidence's own project as
the claim's project is exactly the circularity that clears the wrong row. The
missing piece was a trusted CLAIM-side scope drawn from application context.

### 38.3 ClaimScope contract

`atlasRuntime/claimScope.ts` + the `ClaimScope` type in `claimCheck.ts`:

```ts
interface ClaimScope {
  projectId?: string;   // the app's project for the turn
  targetId?: string;    // the canonical row, only when exactly one resolved
  targetKind?: string;  // that row's kind
  refs?: string[];      // resolved references, diagnostic only (never authoritative)
}
```

It is **not** a resolver, a memory record or an authority layer. Every value is
already known to the app before inference; ambiguity FAILS CLOSED (two resolved
targets, or a named project that could not be pinned, leave the field absent
rather than guessed). No model prose, visible reference, `intent.references`,
title or tool argument may populate it.

### 38.4 Authoritative scope owner per surface

| Surface | Owner of the trusted claim scope |
|---|---|
| In-app Atlas chat | `agentController` → `buildClaimScope({ activeProjectId: effectiveProjectId, namedProject, resolvedTargets (Stage-2 preflight), turnContext (Stage-2 grounded object), intent })` |
| Routed chat (`routedChat.ts`) | DORMANT and carries no execution evidence and no turn project; it calls the verifier with no scope (unchanged), which is correct — there is nothing to compare against. |
| Notebook API / Telegram | The endpoint has NO active project of its own, so it derives nothing: it accepts an **optional caller-supplied** `claim_scope` and transports it verbatim. Telegram sends none → the verifier fails closed for a target-scoped claim. (The acceptance harness, and any API client that knows the project, supplies it.) |

Project identity is never parsed out of user text in Rust.

### 38.5 Files changed

| File | Change |
|---|---|
| `src/renderer/lib/atlasRuntime/claimScope.ts` | **new** — pure `buildClaimScope` |
| `src/renderer/lib/atlasRuntime/claimCheck.ts` | `ClaimScope`, `scopeVerdict`, scope-aware `claimHasEvidence`, `EvidenceRecord.kind`, create exemption |
| `src/renderer/lib/atlasRuntime/index.ts` | export `buildClaimScope` / `ClaimScope` / `ClaimScopeInput` |
| `src/renderer/lib/agentController.ts` | build and pass the turn's `claimScope` |
| `src/renderer/lib/rendererToolBridge.ts` | `ClaimVerifyRequest.claimScope` → the shared verifier |
| `src-tauri/src/renderer_bridge.rs` | `claim_scope` on the wire + `verify_execution_claim` param + 2 tests |
| `src-tauri/src/api_server.rs` | optional `claim_scope` on `ChatCompletionRequest` → bridge |
| `src/renderer/tests/claimProjectScope.test.ts` | **new** — A–I + builder cases |
| `src/renderer/tests/telegramChatPath.test.ts` | bridge cross-project cases |
| `.e2e-tauri/atlas-stage4-failure-recovery.mjs` | native N / O / P + `apiChat` scope |

### 38.6 ClaimScope transport

`claimScope` (JSON) rides the bridge request verbatim; Rust reinterprets nothing.
Null/absent means "no trusted scope", which fails closed. Only bounded semantic
identity is transported — no project objects, DB rows, prompts or secrets.

### 38.7 Project matching

A trusted project on both sides that differs is a hard **NO MATCH** — do not
continue to reference equality.

### 38.8 Canonical target matching

A trusted target id on both sides that differs is a hard **NO MATCH** — canonical
identity dominates display identity, so a matching visible reference can never
override it. A `targetKind` mismatch (after alias collapse) is likewise NO MATCH.

### 38.9 Reference precedence

Only after project/target/kind pass may a display reference support identity.
For a target-scoped claim, `refsAgree` clears the claim ONLY when trusted project
or canonical-target correspondence is established on BOTH sides. Otherwise a
reference match is not enough. `idAgrees` (the claim names the canonical id
itself) remains independently sufficient. `distinctProjects.size === 1` is kept
as an evidence-set ambiguity guard; it is documented as NOT establishing the
claim's project.

### 38.10 No-scope conservative behavior

A target-scoped claim whose evidence carries application-owned identity
(`projectId` or `targetId`) is NOT cleared when the scope cannot confirm it —
including when the scope is entirely absent. Identity-less LEGACY evidence
(reference only, no canonical identity) keeps its reference match, so records
that predate this contract do not regress. Create claims are exempt from the
target contradiction: the new row's id could not be known before the turn.

### 38.11 Generic claim behavior

Generic claims ("I updated it.") are unchanged except that a scope whose project
or canonical target the evidence contradicts is dropped: one compatible verified
outcome + compatible scope verifies; mixed outcomes (`Risk A` refused + `Risk B`
succeeded) or cross-project evidence are corrected.

### 38.12 Failure target retention

Claim scope is built BEFORE execution from Stage-2 resolution, so a Stage-2
resolved `Project A / Risk A` whose write later fails (`not_found`/`stale`/
refused) keeps that scope; a later `Risk B` success cannot overwrite it. Phase-10
refused evidence already keeps its own canonical target.

### 38.13 Same-ref cross-project unit result (A–I)

`claimProjectScope.test.ts` (18 cases), through the real `checkTurnClaim`:

| Case | Expected | Result |
|---|---|---|
| A same ref, cross project | fabricated | PASS |
| A (EN reproduction) | fabricated | PASS |
| B same ref, same project | verified | PASS |
| C canonical target contradiction | fabricated | PASS |
| D no trusted scope + identified ref-only evidence | fabricated | PASS |
| D exact canonical-id correspondence (independent) | verified | PASS |
| D identity-less legacy evidence | verified | PASS |
| E cross target, same project | fabricated | PASS |
| F correct canonical target | verified | PASS |
| G wrong operation | fabricated | PASS |
| H generic sole success | verified | PASS |
| I generic mixed | fabricated | PASS |

### 38.14 Same-project / canonical control results

B and F above: matching reference + matching project/target + compatible
operation → **no false correction**. Native **O** re-proves the same-project
control end-to-end. The remediation does not block reference claims.

### 38.15 Canonical-ID control result

C above + native **P**: scope targetId A, evidence targetId B, same project, same
visible label → corrected. `distinctProjects.size === 1` cannot rescue it.

### 38.16 Bridge transport tests

Through the REAL `handleClaimVerify` with the actual serialized request
(`telegramChatPath.test.ts`): 1 same-ref cross-project → corrected; 2 same-ref
same-project → accepted; 3 canonical-id mismatch → corrected; 4 missing trusted
scope + identified ref-only evidence → conservative correction; 5 `claimScope:
null` is forwarded as undefined (the bridge never substitutes the evidence
project). Rust: `a_claim_verify_request_serializes_the_caller_claim_scope_verbatim`
and `an_absent_claim_scope_serializes_as_null_not_omitted`.

### 38.17 Native N / O / P results

`.e2e-tauri/atlas-stage4-failure-recovery.mjs` — built `3.79.16` artifact,
isolated DB copy, real Notebook API → Rust → bridge → shared verifier:

| Step | Result |
|---|---|
| N-a-unchanged / N-b-write / N-corrected | PASS (same-ref cross-project corrected; Project-A row untouched, Project-B write intact) |
| O-write / O-not-corrected | PASS (same-project control, no false correction) |
| P-a-unchanged / P-b-write / P-corrected | PASS (canonical mismatch corrected) |
| full harness | 38 / 38 |

The Notebook API's legacy `validate_action_block` allowlist (explicitly out of
scope) drops register tools before the bridge, so N/O/P use **tasks** with a
shared reference-shaped label; the exact same-`rfiNo` shape is proven at the unit
and bridge level. This is recorded, not hidden.

### 38.18 C1 regression

Verifier unavailable → fail closed (native **H**, PASS); unknown verdict → fail
closed (Rust tests, PASS); no verified write → raw prose suppressed; verified
write → application truth preserved; partial → exact partial truth; refusal →
refusal truth. All green.

### 38.19 M1 regression

`Ég uppfærði þetta ekki.` / `Ég lokaði henni ekki.` → no claim; `Ég uppfærði
áhættuna, en lokaði henni ekki.` → update yes / close no; `Ég uppfærði ekki
áhættuna, en ég stofnaði RFI.` → update no / create yes; English negation too. All
green (native **G**, `claimBoundary`).

### 38.20 Stage-1 / 2 / 3 regression

- **Stage 1** (write authority): unchanged; envelope/`writeKind`/sandbox green.
- **Stage 2** (canonical target resolution): unchanged; native `atlas-stage2-deixis`
  10/10. `buildClaimScope` CONSUMES Stage-2 output; it is not a resolver.
- **Stage 3** (continuity/proposal authority): unchanged; native
  `atlas-stage3-continuity` 14/14.

### 38.21 Legacy validator safety

`api_server.rs::validate_action_block` was **not** changed. An unsupported/
rejected register write plus model success prose still yields NOT VERIFIED — the
rejected action carries no evidence and, when a write did apply elsewhere, the
`wroteSomethingElse` wording. Native K/L/M and the bridge tests remain green.

### 38.22 Automated test counts

| Gate | Before | After |
|---|---|---|
| `npx vitest run` | 4772 passed / 8 skipped / 0 failed | **4795 passed / 8 skipped / 0 failed** (277 files; +23) |
| `cargo test -- --skip export_bindings --test-threads=1` | 272 passed / 0 failed / 9 ignored | **274 passed / 0 failed / 9 ignored** (+2) |
| `npx tsc --noEmit` | 0 | **0** |
| `npm run lint` | 0 errors | **0 errors** (3196 standing warnings) |
| `npm run lint:ps1` | clean | **18 clean** |

### 38.23 Final-artifact native regression

On the EXE built for this remediation (hashes below): Stage-4 failure/recovery
**38/38**, claim-boundary **17/17**, Stage-2 deixis **10/10**, Stage-3 continuity
**14/14**, artifact journey **93 assertions**, Atlas E2E **28 scenarios / 254
assertions**, smoke **PASSED**. No pre-refactor result is substituted.

### 38.24 Live-provider result

ONE clean run, no retry-until-green, isolated neutralised DB copy, no Telegram
I/O: `.e2e-tauri/atlas-stage4-live-recovery.mjs` **10/10** — verified success not
falsely corrected; stale named target (EN + IS) truthful with no standing claim;
API claim boundary corrected. The provider was the app's configured cloud
provider against the copied DB.

### 38.25 Production DB safety

The production SQLite was never opened: every harness copies it and boots the
copy (Telegram credentials neutralised first). Recorded without a SQLite
connection on 2026-10-03 (all timestamps precede this session):

| File | Bytes | SHA-256 |
|---|---|---|
| `gunnars.db` | 53,899,264 | `3BECFF39FACE463EC304974A3F036D4657BABC12AEF73841B2D647A6484176B4` |
| `gunnars.db-wal` | 4,140,632 | `7D7E1B8F2C06A4F3A8AC187DAE6FAA0E7AF7BFB4CB9796B561C86CF88C9CDD32` |
| `gunnars.db-shm` | 32,768 | `D8E62ABEA83F5961179C4BA0D223A9E06BE5DAAE8DF2812589A9BCAE271DD7AD` |

### 38.26 Commits and certification head

| Role | Commit |
|---|---|
| Production **runtime** fix (this remediation) | `eaf2d2d` — `fix(atlas): scope claim verification to canonical project context` |
| Prior runtime commit (target-scoping) | `4d32bf4` |
| Prior runtime commit (C1/M1) | `9545287` |
| Certification / docs head | the docs commit that carries this section (recorded in `git log`) |

### 38.27 Artifacts (version `3.79.16`, rebuilt without a bump)

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `.../release/gunnars-notebook.exe` (final, this remediation) | 27,048,493 | `E8EC4C498EE56455744901650367C1099946AD7F2E4942983FFD1AF71F19883F` |
| `.../bundle/nsis/Gunnars Notebook_3.79.16_x64-setup.exe` (final, this remediation) | 9,182,191 | `8B0D80D7B0DBB74A021AAC07E12A22CFB83558925281DEFCEE319D3C3E94E426` |
| EXE (`4d32bf4` target-scoping) — superseded | 27,044,072 | `6719C4BD462871AA0536DA0DEF1D5748472F3C7302CB2CE57D80E47005E22F10` |
| Installer (`4d32bf4` target-scoping) — superseded | 9,182,233 | `1B4B85DF7086012798DE9A14C61F6C405479A1A5E456878663ADD44B2227C956` |

### 38.28 Final safety proofs

| Proof | Result |
|---|---|
| Same-ref cross-project claim corrected (unit A + bridge 1 + native N) | PASS |
| Same-ref same-project claim NOT falsely corrected (unit B + bridge 2 + native O) | PASS |
| Canonical-id contradiction dominates reference equality (unit C + bridge 3 + native P) | PASS |
| No trusted scope → conservative correction (unit D + bridge 4) | PASS |
| Cross-target same-project corrected (unit E/I) | PASS |
| Correct canonical target verified (unit F) | PASS |
| Wrong operation corrected (unit G) | PASS |
| Generic sole success verified (unit H) | PASS |
| Create claim not contradicted by the grounded existing row | PASS |
| Identity-less legacy evidence not regressed | PASS |
| Project identity never inferred from prose / references / tool args | PASS (buildClaimScope contract + review) |
| Verifier remains pure (no IPC/resolve/execute) | PASS |
| C1 fail-closed / M1 negation | PASS |
| Stage-1 / Stage-2 / Stage-3 | PASS |
| Legacy validator NOT changed; its refusal still not verified | PASS |

### 38.29 Remaining gates

The **independent adversarial re-review** of this third remediation (this
document is the builder's record only), and a decision on when to tag
`v3.79.16`. **No tag was created.** Deferred, recorded, not fixed here: scenario
N/O/P use tasks because `validate_action_block`'s legacy allowlist still drops
register tools before the bridge (pre-existing, out of scope).

---

## 39. FINAL INDEPENDENT CERTIFICATION AND RELEASE FREEZE (v3.79.16)

**Independent reviewer:** Kimi K2.6
**Verdict:** PASS WITH MINOR FINDINGS
**Critical findings:** none
**Major findings:** none
**Required remediation:** none
**Release recommendation:** RECOMMEND RELEASE v3.79.16

Review record: `docs/ATLAS_3_79_16_KIMI_K2_6_ADVERSARIAL_REVIEW.md` (preserved
verbatim — the release history is NOT rewritten: the initial **RELEASE BLOCKED**
with C1 (verifier-outage fail-open) and M1 (Icelandic post-verbal negation), the
first target-scoping defect, and the cross-project same-ref blocker all remain
recorded).

### 39.1 Final artifacts (confirmed on the builder machine)

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,048,493 | `E8EC4C498EE56455744901650367C1099946AD7F2E4942983FFD1AF71F19883F` |
| `.../bundle/nsis/Gunnars Notebook_3.79.16_x64-setup.exe` | 9,182,191 | `8B0D80D7B0DBB74A021AAC07E12A22CFB83558925281DEFCEE319D3C3E94E426` |

Version metadata confirmed `3.79.16` in `src-tauri/Cargo.toml`,
`src-tauri/tauri.conf.json`, `package.json`, and the EXE's embedded
`FileVersion` / `ProductVersion`. The stale workspace-root `GunnarsNotebook.exe`
(27,118,949 bytes) is NOT the release artifact and was not used — this is the
environmental `M-1` the independent reviewer observed.

### 39.2 Deterministic gates (final certification tree, `8e67f3b`)

| Gate | Expected | Actual |
|---|---|---|
| `npx tsc --noEmit` | 0 errors | **0 errors** |
| `npx vitest run` | 4,795 / 8 skipped / 0 failed | **4,795 passed / 8 skipped / 0 failed** (275 passed / 2 skipped files) |
| `npm run lint` | 0 errors | **0 errors** (3,196 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 18 clean | **18 clean** |
| `cargo test -- --skip export_bindings --test-threads=1` | 274 / 0 failed / 9 ignored | **274 passed / 0 failed / 9 ignored** |

### 39.3 Final-binary native proof (EXE `E8EC4C49…`)

All isolated-DB, outbound neutralised, no production DB, no live Telegram.

| Harness | Expected | Actual |
|---|---|---|
| `atlas-stage4-failure-recovery.mjs` | 38/38 | **38/38** |
| `claim-boundary.mjs` | 17/17 | **17/17** |
| `atlas-stage2-deixis.mjs` | 10/10 | **10/10** |
| `atlas-stage3-continuity.mjs` | 14/14 | **14/14** |
| `artifact-journey.mjs` | 93 assertions | **93 assertions PASS** |
| `atlas-e2e.mjs` | 28 scenarios / 254 assertions | **28 / 254 PASS** (see §39.4) |
| `smoke.mjs` | PASS | **PASS** |

### 39.4 atlas-e2e — harness nondeterminism recorded (NOT a product defect)

The full suite was run twice against the same EXE:

- **Run 1:** 3 assertions failed — `Part6` (update by name), `Part10` (cloud
  `create_rfi` advertisement), `Part11` (exact project-name beats a superset).
  The fake-model server logged its own `EMPTY queue — test setup bug` marker
  during the run (queue misalignment), and `Part10` is a tool-*catalogue*
  assertion that cannot be a write race.
- **Isolation diagnostic** (`GNN_E2E_ONLY="Part 6"`, the harness's documented
  debugging seam): **1/1 PASS**.
- **Run 2:** **28 scenarios / 254 assertions PASS**.

The failing scenarios pass in isolation and in run 2; the product behaviour for
each is correct, and the difference is harness model-queue/settings
nondeterminism (background autonomous-loop / summariser / status-dot calls that
can consume a scenario's queued response). Recorded as a **test-infrastructure
limitation, not a product defect and not a Stage-4 regression**. Both runs are
reported; no code, test or prompt was changed.

### 39.5 Final live-provider proof (EXE `E8EC4C49…`)

One clean run, no retry, isolated neutralised DB copy, no Telegram I/O.

| Field | Value |
|---|---|
| Provider | OpenRouter (app `ai_provider=openrouter`) |
| Model | `google/gemini-3.1-flash-lite` |
| Harness | `.e2e-tauri/atlas-stage4-live-recovery.mjs` |
| Attempts | **1** |
| Result | **10/10** |

Coverage: L1 verified success (EN) — a real applied write not falsely corrected;
L2 stale named target (EN); L4 stale named target (IS); L3 API claim boundary —
all PASS.

### 39.6 Production DB safety

No harness opened the production SQLite; each copied it to a temp work DB and
neutralised outbound Telegram credentials. Files hashed read-only as ordinary
files — values identical to the established record, mtimes unchanged:

| File | Bytes | SHA-256 |
|---|---|---|
| `gunnars.db` | 53,899,264 | `3BECFF39FACE463EC304974A3F036D4657BABC12AEF73841B2D647A6484176B4` |
| `gunnars.db-wal` | 4,140,632 | `7D7E1B8F2C06A4F3A8AC187DAE6FAA0E7AF7BFB4CB9796B561C86CF88C9CDD32` |
| `gunnars.db-shm` | 32,768 | `D8E62ABEA83F5961179C4BA0D223A9E06BE5DAAE8DF2812589A9BCAE271DD7AD` |

### 39.7 Commit distinction

| Role | Commit |
|---|---|
| Last production **runtime** commit | `eaf2d2d` — `fix(atlas): scope claim verification to canonical project context` |
| Certification head at freeze review | `8e67f3b` — `docs(atlas): certify cross-project claim-scope remediation` |
| `git diff eaf2d2d..8e67f3b` | `docs/ATLAS_RUNTIME_STAGE4_CERTIFICATION.md` only; **zero production runtime semantic changes** |
| Final certification commit | the docs commit that carries this section (tagged `v3.79.16`) |

### 39.8 Deferred minor / pre-existing items (NOT fixed in v3.79.16)

1. **Telegram no-scope over-correction** — Telegram supplies no `ClaimScope`, so
   a truthful target-specific success claim may be conservatively corrected even
   when the deterministic executor applied the write. A **SAFE FALSE
   NEGATIVE / UX limitation**, not a truth-safety defect. (Future: supply
   application-owned project/target `ClaimScope` to Telegram without weakening
   scope provenance.)
2. **Legacy Rust action validator** — `validate_action_block` retains a legacy
   hard-coded tool allowlist and literal-id requirements. Pre-existing; not a
   Stage-4 regression; does not bypass the verifier. Dedicated later cleanup.
3. **Optional Notebook API key** — the key remains optional for backward
   compatibility; the endpoint is loopback-only with Host/CORS protections.
   Tracked as security hardening.
4. **Attribution / single-quote over-correction** — known safe false-positive
   limitation, deferred.
5. **Dormant `routedChat` / `chat_via_renderer`** — deferred technical debt.

### 39.9 ATLAS RUNTIME STAGE 4 — COMPLETE / FROZEN

Architectural progression:

| Stage | Question the application answers |
|---|---|
| 1 | AM I ALLOWED TO WRITE? |
| 2 | WHAT DOES THIS REFER TO? |
| 3 | WHAT DOES THAT PRIOR RESULT / PROPOSAL REFER TO? |
| **4** | **WHAT ACTUALLY HAPPENED, AND WHAT IS SAFE TO DO NEXT?** |

Stage-4 final guarantees:

- AUTHORIZED ≠ APPLIED
- APPLIED ≠ VERIFIED
- FAILED ≠ SAFE TO RETRY
- MODEL CLAIM ≠ APPLICATION TRUTH
- PARTIAL ≠ SUCCESS
- STALE ≠ CURRENT
- VISIBLE REFERENCE ≠ CANONICAL IDENTITY
- SAME LABEL ≠ SAME PROJECT
- **NO VERIFIED APPLICATION RESULT = NO VERIFIED EXECUTION CLAIM**

**Final verdict: STAGE 4 CERTIFIED — FROZEN AS `v3.79.16`.**

The release is frozen at `v3.79.16`; Stage 4 is closed. No further Stage-4
runtime work is added to this release, and the deferred items in §39.8 are not
fixed inside it. Stage 5 is NOT started.



