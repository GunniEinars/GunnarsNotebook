---
paths:
  - "src/renderer/lib/*loudConsent*.ts"
  - "src/renderer/lib/visionInput.ts"
  - "src/renderer/lib/cloudDestination.ts"
  - "src/renderer/lib/cloudProviderFactory.ts"
  - "src/renderer/lib/artifacts/repair.ts"
  - "src/renderer/lib/autonomousAgent/planningLayer.ts"
  - "src/renderer/lib/jarvis/engine.ts"
  - "src/renderer/components/ai/CloudConsent*.tsx"
  - "src/renderer/components/email/EmailImportDialog.tsx"
  - "src/renderer/tests/p1Cloud*.test.ts"
  - "src-tauri/src/ingest_worker.rs"
  - "src-tauri/src/api_server.rs"
---

# Cloud consent and egress

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

Any file that constructs a cloud service is in this area: gate it and classify it in `p1CloudEgressCoverage.test.ts`.

## Key files

| File | Purpose |
|---|---|
| `src/renderer/lib/cloudConsent.ts` | The ONE cloud-content authorization boundary (grants, `matchesScope`, `revokeCloudConsent`) |
| `src/renderer/lib/featureCloudConsent.ts` | The ONE non-chat authorization seam; `FeatureCloudFeature` union, `featureCloudService()` |
| `src/renderer/components/ai/CloudConsentBar.tsx` | The ONE consent prompt; exports `CloudConsentHost`. "Keep local" also revokes a broader grant |
| `src/renderer/components/ai/CloudConsentStatus.tsx`, `src/renderer/lib/useActiveCloudConsent.ts` | Indicator and read-only hook |
| `src/renderer/lib/cloudProviderFactory.ts` | `getCloudServiceWithFallback()`; unwrapped `getCloudService()` only for single-provider tests/diagnostics |
| `src/renderer/tests/p1Cloud*.test.ts` | Coverage, background-authority and egress guards |

## Rules

### The gate (every Atlas cloud dispatch)

- Never call a cloud adapter on any path without the consent gate. Every Atlas cloud dispatch (Hybrid route, TTF/error fallback, follow-up tool loop, history compression, vision pre-pass) asks `lib/cloudConsent.ts` before constructing a provider request. (§ STACK: Cloud content is permissioned)
- A provider selection is NOT consent.
- A one-request grant is bound to provider/model, conversation, project, content fingerprint and prepared-payload digest. The only broad scope is the explicit "Allow for this conversation (30 min)", bound to provider + cloud provider + model + recipient list + conversation + project.
- Missing, mismatched, expired, revoked or headless authorization fails closed with a notice that says nothing was sent.
- A follow-up is a new provider request and re-checks the live grant. Per-request mode prompts once per provider request (`cloud_route` + each `follow_up`); by design.
- A change of project, model, endpoint or recipient set invalidates the old grant and raises a fresh prompt naming the new destination. Clear Chat withdraws the grant. A denial sends nothing; a scoped denial leaves another project's grant alive. No provider request while a prompt is open. (§ 2026-11-03 cloud conversation consent & outcome accuracy)

### Consent prompt UI

- Add no second consent component or consent logic; `CloudConsentBar` is the one prompt.
- Both choices stay present; per-request approval stays primary. Only on a follow-up (`trigger === 'follow_up'`) render this paragraph above the buttons. Keep EN/IS parity (`i18n/locales/{en,is}/ai.json`):
  - EN: "Allow this request only, or allow cloud requests in this conversation for 30 minutes to avoid repeated prompts. The 30-minute grant is limited to this provider, model, endpoint and project."
  - IS: "Leyfa aðeins þessa beiðni, eða leyfa beiðnir til skýsins í þessu samtali í 30 mínútur til að sleppa endurteknum leyfisbeiðnum. Leyfið gildir aðeins fyrir þennan veitanda, þetta líkan, þennan endapunkt og þetta verkefnasvið."
- Consent copy never implies the conversation grant covers another provider, model, endpoint or project, authorises database writes, or survives revocation or expiry. (§ 2026-11-03 cloud consent UI clarity)

### Active-consent indicator and revocation

- `CloudConsentStatus` is a VIEW of the `cloudConsent.ts` store: no new permission system, timer service, router or authority.
- `listActiveConversationGrants(scope)` stays read-only and calls the SAME `matchesScope` predicate `authorizeCloudDispatch` uses. Only `scope === 'conversation'` qualifies; a one-request grant is never shown as standing permission. It returns identifiers + `expiresAt` only, never content or credentials.
- Query the live destination a real turn would use: `aiProvider` plus `cloudProvider`/`cloudModel`/`recipients` from `cloudDispatchRecipients()` (primary + fallbacks), conversation id, and project (or explicit portfolio `null`). Any change makes the old grant non-applicable, as at dispatch.
- Mounted by `ChatInterface`/`EnhancedChatPanel`. Copy: "Cloud access active · N min left · provider · model · this project/all projects · Revoke". Multiple matching grants show a count, never one as the whole permission.
- `expiresAt` is the only expiry authority; rendering never extends or recreates a grant. `useActiveConversationGrants` re-reads on a consent notification and one view-only timeout (`CLOUD_GRANT_STATUS_TICK_MS` 15 s, shortened to the exact expiry), cleared on unmount. Keep it in `useActiveCloudConsent.ts`, apart from the pending-prompt hook.
- Revoke calls `revokeCloudConsent({ conversationId, projectId })`: every grant (request AND conversation) for that conversation identity in THAT project; another project/conversation is untouched. The toast names conversation and project, never "this one 30-minute grant". Do not broaden the API; dispatch asks the store, so stale consent cannot bypass revocation. (§ Active cloud-consent indicator and one-click revocation)

### Feature (non-chat) cloud consent seam

- `featureCloudConsent.ts` is the ONE seam: `buildCloudDispatchRequest` -> `authorizeCloudDispatchWithConsent` -> `getCloudServiceWithFallback({ allowedRecipients })`. Add no consent store, router, executor, agent or provider architecture. Add new features to the `FeatureCloudFeature` union.
- A feature call is allowed in exactly two ways:
  1. Operation-scoped reuse of the enclosing turn's live `TurnCloudAuthorization` (artifact repair, a Skill inside a turn). It must still be live AND name the same project; it inherits only the turn's project + recipients.
  2. Its own interactive grant with conversation id `feature:<feature>:<subject>` (`featureConsentConversationId`).
- A feature prompt offers a PER-REQUEST grant only; a chat conversation grant never covers a feature (different conversation id, `matchesScope` refuses it).
- A headless caller with no applicable grant fails closed; a background subsystem never invents consent.
- `CloudConsentHost` is mounted once in `Layout`, renders only `feature:` requests (chat prompts stay in their chat surface), and keeps `pointer-events-auto` (clickable above a Radix modal).
- `featureCloudService()` re-checks the grant before every `chat`/`streamChat`, so revocation or expiry stops a multi-request operation. Never widen recipients: a grant with no recipient list is refused.
- Artifact repair requires a live turn authorization AND a matching project and uses the recipient-constrained wrapper; otherwise `repair_unavailable` sends nothing. `ExecutionContext.cloudAuthorization` threads the turn grant into the ONE executor. (§ 2026-11-04 P1-02 cloud-egress consent coverage)

### Background cloud authority (loop and JARVIS)

- Loop planning (`autonomousAgent/planningLayer.ts`) may transmit only with a live, project-and-recipient-bound authorization supplied by its caller (`backgroundCloudPlanningAllowed`). The timer never mints one, so production plans locally (keep the code comment and app-log line saying so); a loop set to "cloud" is intentionally local until a background-cloud policy exists.
- JARVIS (`jarvis/engine.ts`): a cloud run obtains its OWN per-run interactive feature grant `feature:jarvis_workflow:<runKey>`, held in memory only and never in the persisted run. Every worker/synthesis dispatch resolves a recipient-constrained `featureCloudService` that re-checks the grant. A restart loses it, so resume is refused rather than resurrecting consent. Never reuse the chat turn's grant.
- Headless JARVIS/loop callers fail closed; explicit Local stays local. Add no background permission, scheduler or prompt.
- Rust paths outside the renderer gate stay local: `api_server.rs` follow-ups use local `chat_completion(follow_up_messages…)` (no `call_ai_chat`); `ingest_worker.rs` keeps `INGEST_CLOUD_VISION_AUTHORIZED = false` (both asserted by `p1CloudEgressCoverage.test.ts`). Guard: `p1CloudBackgroundAuthority.test.ts`. (§ P1-02a background cloud authority)

### Non-chat vision egress

- `describeImagesForChat` is OPT-IN. Cloud image description requires ALL of: `allowCloud === true`, a non-empty `allowedRecipients` list, and the recipient-constrained `cloudService` a live grant produced. Anything else reads the image locally with `qwen3-vl`. Never restore a default `allowCloud: true`.
- `getCloudService()` stays in `visionInput.ts` only inside `cloudNativeVisionAvailable()` as an `isConfigured` identity read.
- Chat vision passes its already-obtained `cloudConsent` grant through `featureCloudService` (re-checked at dispatch, recipients pinned).
- Email import obtains an interactive `vision_import` feature grant (bound to the selected project, provider/model/endpoint set and screenshot set) before cloud image description; denial or no grant falls back to local vision. The `email_import` analysis request stays separately gated.
- Explicit Local stays local; a chat conversation grant does not authorize a vision import; a restart inherits no grant (memory-only store). (§ P1-02 final closure: non-chat vision)

### P1-02 coverage guard

- `p1CloudEgressCoverage.test.ts` classifies every production file under `src/renderer` (`lib`, `components`, `pages`, `store`, `hooks`, `directives`, `experiments`, `types`) that calls `getCloudService`, `getCloudServiceSync`, `getCloudServiceWithFallback`, `createCloudServiceFor`, `getCloudServicesInOrder` or `featureCloudService`. An unclassified call site fails the suite, as does a stale row; a new row needs a written reason.
- Every `feature-gate` file must reference `authorizeFeatureCloudDispatch`, `authorizeCloudDispatchWithConsent`, `featureCloudService` or `backgroundCloudPlanningAllowed`. `visionInput.ts` and `artifacts/repair.ts` are `constrained-authorization`. `diagnostic` rows (Test Model, probes) may send no project or document content.
- The `residual` list must stay empty: never add a `residual` row to ship a cloud call; gate it.
- Native consent checks use fixture providers (`GUNNARS_TEST_PROVIDER` seam); fixed-host providers are never contacted. After changing consent UX or dispatch re-run `.e2e-tauri/one-atlas-cloud-consent-{modes,indicator}.mjs` and `one-atlas-vision-import-consent.mjs`. (§ P1-02 final closure)

## Known limitations

- A grant for another provider/model is hidden from the indicator by design but stays in memory until expiry. Identical-scope grants are summarised and Revoke withdraws the whole conversation+project set; no per-grant revoke API exists.
- The meeting-proposal review dialog mounts the pending-consent bar but not the indicator. Its grant is bound to `meeting-extraction:<meetingId>`, so Revoke or Clear Chat in the chat surface cannot withdraw it; it expires after 30 minutes and a later extraction does not prompt while it is live.
- 30-minute expiry is unit-tested with the consent clock, not waited out natively. Fixed-host provider consent UX (OpenRouter / DeepSeek Direct / Gemini), photo cloud vision and artifact repair are not natively driven with the localhost fixture; native evidence is fixture-only (contract, not model quality).
