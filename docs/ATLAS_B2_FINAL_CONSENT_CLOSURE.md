> **SUPERSEDED FOR FINAL CLOSURE (2026-10-26).** The independent final closure audit found the
> follow-up authorization and communications-analysis findings still open. The correction is
> [ATLAS_B2_FINAL_AUTHORIZATION_CORRECTION.md](ATLAS_B2_FINAL_AUTHORIZATION_CORRECTION.md); this
> record describes the earlier pass and is kept for history.

# ATLAS B2 — final consent and cross-surface closure

**Status: builder work complete; ready for independent B2 closure review.**
This is not a claim of independent acceptance, release certification, installation or push.
Installed production remains **v3.79.36**; no installer, DB migration, DPAPI/credential
operation, Windows security change or Git push was performed.

This closes the two remaining findings from the B2 Independent Final Reliability Acceptance:

1. Hybrid cloud egress could occur without a content-bound authorization, including a silent
   TTF fallback from a locally-routed turn.
2. Notebook Atlas still displayed rotating invented activity while the local model was preparing
   its first token; Global Atlas had been fixed in R4 and the two surfaces disagreed.

---

## 1. Consent policy — the ONE boundary

`src/renderer/lib/cloudConsent.ts` is the complete policy. It is deliberately small, pure and
in-memory; there is no second consent framework, no second store and no route duplication.

- **A provider selection is not consent.** A cloud-capable provider causes the gate to ask; it
  never authorizes content by itself.
- **One visible decision per scope.** The gate returns `allowed` only when it matches a live
  grant; otherwise an interactive surface opens the shared bar and the turn is suspended.
- **A one-request grant** is bound to the configured provider, cloud provider, model,
  conversation, project, the operator's content fingerprint and the exact prepared-payload
  digest. It covers the retries and fallback legs of the same turn; a different message,
  document set, project, conversation or provider/model does not match.
- **A conversation grant** (explicit "Allow for this conversation (30 min)") is bound to
  provider, cloud provider, model, conversation and project. It is the user's deliberate broad
  scope, not a provider default.
- **A denial is a revocation.** "Keep local" withdraws any broader grant for that exact
  provider/project/conversation, so a later turn cannot inherit it.
- **Clearing the chat revokes** every grant for that conversation (`agentController.clearContext`).
- **Grants are in memory only.** A restart/reload clears them; consent is never silently
  inherited across sessions.
- **Missing, mismatched, expired, revoked or headless** fail closed with an app-authored notice
  that says nothing was sent. A headless caller never receives an unanswerable prompt.
- **No request is constructed before the decision.** The decision is synchronous
  (`authorizeCloudDispatch`); the visible wait only holds the already-prepared payload.

The module stores no message, document or image bytes: a pending request carries only hashes,
counts and the project label.

### Enforcement boundaries

| Path | Enforced before | Notes |
|---|---|---|
| Primary cloud leg (Hybrid/Cloud, forced document analysis) | `_runCloudStream` | `cloud_route` / `force_cloud` |
| Local TTF fallback | the fallback cloud stream | `local_timeout`; the prepared payload is held, never re-prepared |
| Local-error fallback | the fallback cloud stream | `local_error` |
| Follow-up tool loop | every follow-up provider call | `isTurnCloudAuthorizationActive`; revoked/expired → local follow-up |
| Rolling history compression | the compression provider call | cloud only under a live **conversation** grant; otherwise local |
| Global vision pre-pass | `describeImagesForChat` | same shared bar; a refusal reads the image with local vision |
| Notebook vision/text turn | the primary cloud leg | images and document text are part of the payload digest |
| Notebook doc analysis | the primary cloud leg | the model context is ephemeral (`doc_analysis_<ts>`); the grant and bar are bound to the stable `nb_<kb>` panel via `cloudConsentConversationId` |
| Legacy `processRequest` | the cloud `chat` | headless: conversation grant only, otherwise local |
| Telegram/operator bridge | renderer `processMessageStream` | headless: fails closed with a truthful notice |

`Settings → AI` now discloses, for Hybrid and Cloud, that content is permissioned before egress,
what is included, that a configured backup provider may be used on failure, and that the header
status check sends no project content (EN + IS).

### Explicitly out of the chat boundary

These are separately triggered, opt-in subsystems and are **not** authorized by a chat grant:
the autonomous/proactive loop (OFF by default since v3.79.33, engine chosen explicitly), JARVIS
workers (the user explicitly starts a run; workers are cloud-only), the communications analysis
(proactive watchers are opt-in and default OFF), and explicit data-import actions such as the
email-screenshot importer. They remain a residual review surface; see Limitations.

---

## 2. Cross-surface truthfulness

- `localModelStatus.ts` now accepts `consentPending` and returns
  `ai:cloudConsentWaiting` for every provider while a prompt is open; Stop wins over the prompt.
- Both `ChatInterface` and `EnhancedChatPanel` removed the rotating invented activity and the
  fabricated-percentage shape. They render the same derived label:
  local/loading/consent/cancelling, else a real `thinkingStep`, else a neutral
  "thinking" indicator.
- Notebook Stop now has a real `cancelling` state and uses the same `localModelWaitLabelKey`.
- The shared bar (`CloudConsentBar`) is the only consent prompt on both surfaces.

---

## 3. Targeted reliability refinements (Phase 3)

- **Timeout wording**: the settled message now says the local backend stopped streaming and the
  model may still be finishing; it does not claim release. The unsettled message says the cancel
  was not confirmed within 3 s.
- **Rust registration race**: `commands/ai.rs` now has ONE `StreamRegistry` mutex covering both
  the active map and the pre-cancel map. Cancel lookup/arm and registration check/insert are
  atomic, so "cancelled" and "registered" are mutually exclusive for an id. The new
  `cancel_and_registration_are_atomic_for_one_id` test races both operations 500 times.
- **Test robustness**: the R2 timing test now asserts event ORDER (`cancel` → backend settled →
  timeout sentinel) instead of a wall-clock lower bound, with explicit generous test timeouts.
  The race test is deterministic under the one-lock design.

---

## 4. Verification

Repository state: uncommitted working tree on `main`; see `git status` in the handoff. No commit
or push.

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Full unit suite | **7,791 passed / 23 skipped / 0 failed** |
| Full Rust suite (`--test-threads=1 --skip export_bindings`) | **580 passed / 0 failed / 10 ignored** |
| ESLint | **0 errors** (standing warnings only) |
| Native consent (`atlas-b2-consent-closure.mjs`) | **13/13 PASS** |
| Native local wait, both surfaces (`atlas-b2-local-wait-status.mjs`) | **13/13 PASS** |
| Native B2 regression scripted (`atlas-b2-final-remediation-scripted.mjs`) | **19/19 PASS** |
| Production data root | byte-identical before/after every native run |

### Native consent evidence (built binary, isolated root, localhost provider)

- Prompt appears with the correct project, provider and scope; **0 probe requests** before the
  decision.
- "Use cloud for this request" → exactly 1 request, answer delivered.
- Clear withdraws the grant; the next content asks again.
- "Allow for this conversation (30 min)" → the next distinct turn dispatches with no prompt.
- Project B returns the prompt; "Keep local" sends nothing and the answer says so.
- Stop while the prompt is open sends nothing and clears the prompt.
- Settings shows the permissioned-egress disclosure.

### Native cross-surface evidence

Global Atlas and Notebook Atlas both show the literal local preparation label, no rotating
activity, no percentage, with Stop available and working, while the real Qwen3.5-4B prepares the
first token.

Artifacts:
`docs/acceptance-evidence/2026-10-26-b2-final-remediation/atlas-b2-consent-closure.json`,
`report-local-wait-native.json`, `report-scripted.json`, `build-identity.json`.

**Build identity (native evidence):** `gunnars-notebook.exe`, 27,688,605 bytes,
SHA-256 `82E7E00F69F72EE4D29AAC9BC806E8D1D9A65242EC6BD48698B107D72948C4BF`,
FileVersion 3.79.37, unbundled. No installer was built or executed.

---

## 5. Limitations and residual risk

1. **Renderer-enforced boundary.** The gate lives in the Atlas runtime. A compromised renderer or
   a new code path that calls a cloud adapter directly bypasses it. The policy is one module and
   the paths are enumerated above; a future cloud caller must use it.
2. **Separately triggered background engines** (autonomous loop, JARVIS, communications analysis)
   are not covered by a chat content grant. They have their own explicit opt-in/trigger
   authorization. A content-bound grant for those engines was not designed in this pass.
3. **Provider failure fallback** may use another configured cloud provider; the user is told this
   in Settings. The grant is bound to the selected provider/model.
4. **Grants are in memory**; a reload requires a new decision. A pending prompt survives at most
   five minutes, then fails closed.
5. **The header connectivity check** still makes a content-free `"Say OK"` request when a cloud
   provider is configured; it is not a project-content dispatch.
6. **No live external provider was used** in this acceptance. The consent native run used a
   localhost OpenAI-compatible mock; the local-wait run used the real Qwen3.5-4B on llama.cpp.
7. **The two live harnesses** (image/ordinary) were updated to click the new bar but were not
   re-run against real providers in this pass.

A B2 closure reviewer should try to defeat the gate with: a new conversation, a different
project, an edited message, a changed document selection, an expired clock, a revoked grant, a
Stop during the prompt, and a headless caller.

---

## 6. Addendum — active-grant visibility (2026-11-04)

The consent contract above is unchanged. `CloudConsentStatus` now surfaces a live
conversation-scoped grant in the Atlas header and offers one Revoke action. It is a **read-only
view** of this store: `listActiveConversationGrants` applies the same `matchesScope` predicate as
`authorizeCloudDispatch`, shows only conversation-scoped grants, and never creates, refreshes or
extends one. A one-request grant is never presented as a standing permission; a provider/model/
endpoint/recipient/conversation/project change makes an old grant non-applicable, exactly as at
dispatch. See `docs/ATLAS_RUNTIME_CURRENT_STATE.md` §41 and
`docs/acceptance-evidence/2026-11-03-cloud-consent-indicator/`.

Known UI limitation: the meeting-proposal review dialog does not render this indicator. Its grant
is bound to the distinct `meeting-extraction:<meetingId>` conversation identity, so chat Revoke or
Clear Chat cannot withdraw it; it expires after 30 minutes.
