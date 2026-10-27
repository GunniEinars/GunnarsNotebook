# ATLAS B2 — FINAL AUTHORIZATION BOUNDARY CORRECTION

**Status: implementation complete in the development working tree; independent review requested.**
**Recommendation: CONDITIONAL — the two remaining HIGH findings are closed in code and covered by
regressions, but this report is not an independent certification.**

- Date: 2026-10-26
- Base: the B2 working tree (uncommitted, includes the prior B2 layer)
- Installed production: **v3.79.36 — untouched**
- Frozen v3.79.37 installer / RC: **untouched** (no build, install or launch)
- No Git commit, push, clean or discard was performed.

---

## 1. Finding → root cause → correction

### HIGH-1 — a one-request grant silently authorized later cloud requests

**Finding.** The follow-up tool loop reused the initial request grant. The initial grant is bound to
the initial content and prepared payload; the follow-up sends **new tool results** and may include
another project's rows. The grant was checked only for liveness and provider/model identity, not for
the new payload or the project scope of the tool calls.

**Root cause.** Two separate gaps on the same path:

1. `agentController` decided the follow-up with
   `isTurnCloudAuthorizationActive(turnCloudAuthorization)` — a liveness check, not an authorization
   decision about the second payload.
2. Tool execution had no cloud-egress project boundary. A project-scoped cloud turn could run a
   `list_*` call with no project argument (portfolio-wide) or with another project's id, and its
   result flowed into the follow-up cloud request.

**Correction.**

- The follow-up now runs the **same gate** with its **exact follow-up messages**:
  `authorizeTurnCloudDispatch('follow_up', { requestOverrides: { payload, content, toolResultCount } })`
  in `agentController.processMessageStream`. A request grant for the first payload cannot match the
  expanded payload; an explicit **conversation** grant (same conversation/project/provider/model)
  can. Headless execution fails closed to the local follow-up. The refusal is logged and, when it is
  not a deliberate Stop, a truthful app-owned notice says the step ran locally.
- The cloud-egress project is carried into every tool context as
  `cloudEgressProjectId: turnCloudAuthorization.projectId`.
  `toolExecutor.enforceCloudEgressScope()` runs **before any handler**:
  - an explicit project id/name must resolve to the authorized project, else refusal;
  - a project-scoped read with no project argument is bound to the authorized project;
  - tool calls that inherently span the portfolio (for example `list_projects`, `fetch_inbox`,
    `check_calendar`, `list_reminders`, `list_knowledge_bases`) are refused under a project-scoped
    grant;
  - a post-handler check (`cloudEgressResultMismatch`) refuses a result whose own metadata names a
    different project.
- The initial cloud prompt is also scoped: `getContextSnapshot(activeProjectId, { scopeToProject: true })`
  on the cloud path renders only the active project's projects/tasks/events, instead of the whole
  portfolio, so Project B records cannot be transmitted under a Project A grant in the first request
  either.
- Every actual dispatch is constrained by the grant's recipient list
  (`dispatchCloudService(...)` → `getCloudServiceWithFallback({ allowedRecipients })`), so a fallback
  leg or a changed endpoint cannot be used because the initial grant said "cloud".

### HIGH-2 — `review_communications` sent mailbox content and candidates with no consent

**Finding.** `toolExecutor → reviewCommunicationsNow → runCommunicationIntelligence → analyzePending
→ analyzeCommunication → getCloudServiceWithFallback().chat(...)` had **no consent gate at all**.
Every trusted message body and every project candidate row reached the cloud whenever the configured
provider was cloud — from an interactive chat, from Telegram, or from the watcher.

**Root cause.** The communications pipeline is a second, independent cloud dispatch path that was
never brought under `cloudConsent.ts`. Its only "permission" was an unrelated watcher setting, and
even that was not checked at dispatch.

**Correction.**

- `authorizeAnalysisBatch()` in `pipeline.ts` builds ONE batch request from the **exact packets**
  (bodies **and** the project candidate labels) and authorizes it with the shared gate:
  - **interactive** (real chat surfaces): the shared `CloudConsentBar` asks. The batch is
    `projectId: null` — a mailbox review spans projects, and a Project-A chat grant must not cover
    Project B's mail. The prompt names the message count and project names.
  - **background** (the opt-in watcher): the pipeline re-checks the relevant watcher opt-in **per
    message kind** at dispatch — mail requires `inboxWatchEnabled`, a meeting requires
    `calendarWatchEnabled` — and mints a bounded (5 min), request-scoped, content-bound
    grant. It never prompts and never borrows a chat grant.
  - **headless** (Telegram/operator/future callers): only an already-live grant for that conversation
    can match; otherwise the queue is untouched, `analysisNotAuthorized` is reported, and
    `CLOUD_CONSENT_HEADLESS_NOTICE` says nothing was sent.
- `analyzeCommunication(input, authorization)` now **requires** a live `TurnCloudAuthorization`
  with recipients, and dispatches only through a recipient-constrained service. A missing, expired
  or revoked grant returns a retryable failure without constructing a provider request.
- `reviewCommunicationsNow` passes the surface/conversation/signal from the executor context. The
  renderer bridge supplies `headless`; both chat surfaces supply `interactive` with the conversation
  id and cancellation signal. The autonomous loop supplies `background`.
- The review result now carries `analysisNotAuthorized`, `analysisAuthorizationOutcome` and
  `analysisAuthorizationNotice`, and the rendered review says which messages were **not** analysed
  and that they remain queued.

### Provider / endpoint authorization (Phase 3)

**Finding.** `FallbackCloudService` could dispatch to any configured cloud provider; the consent
grant was bound to the primary provider/model only. A changed custom-endpoint URL also inherited the
old grant.

**Correction.**

- A grant now carries `recipients: [{ provider, model, endpoint }]` — primary first, plus every
  configured fallback the request may use. The recipient list is part of the content fingerprint and
  the scope match.
- `getCloudServiceWithFallback({ allowedRecipients })` returns a constrained wrapper. Before **each**
  attempt it re-reads the live provider/model/endpoint identity; a service that is not in the grant
  is skipped, and if nothing remains the call throws before any request is sent. A changed custom
  endpoint therefore fails closed.
- `cloudEndpoint.ts` is the one endpoint-identity implementation; `cloudProviderFactory` and
  `cloudDestination` share it.
- The consent bar shows provider, model and endpoint (or the fixed endpoint identity), the fallback
  providers, message/tool-result counts and the project context.
- Settings copy now says cloud use is permissioned per content, project, provider, model and
  endpoint, and that a backup provider is used only when it was part of that permission.

### Consent / status consistency (Phase 4)

- Hybrid/local-timeout and local-error notices no longer claim Atlas is "switching to cloud" before
  authorization. They state the local failure first; only after the gate allows the dispatch does the
  answer say the prepared request is being sent to the authorized destination.
- `clearContext` calls `clearCloudConsentForConversation(conversationId)`, which revokes that
  conversation's grants **and** cancels a pending prompt. A stale bar can no longer mint a grant for a
  thread that was just cleared.
- History compression requires `mayCompressHistoryInCloud()` — an explicit **conversation** grant,
  because compression sends the whole thread. A one-request grant that happens to match the payload is
  refused.
- The consent presentation and Settings distinguish the **B2 interactive chat boundary** from the
  separately authorized JARVIS, autonomous/background, ingest and document pipelines. Those engines
  were not refactored.

### Native harness reliability (Phase 5)

- `atlas-b2-local-wait-status.mjs` no longer requires one exact label at one arbitrary timestamp. It
  records the observed states, accepts any truthful state (loading, processing/first-token, consent,
  cancelling), still rejects invented percentages/rotating activities, and still requires Stop to be
  available and functional on both chat surfaces.
- `atlas-b2-timeout-reliability.mjs` waits for the llama.cpp server to be idle before sending, then
  correlates the task by **order** (first new task; llama log timestamps are server-relative, not
  wall-clock) and adopts the task named by llama.cpp's own `stop: cancel task` line. It still proves
  the actual backend cancel and release, not just UI settlement. The stale "may take a moment to free
  the model" assertion now accepts the current truthful wording ("may still be finishing that task").

---

## 2. Architecture reuse and impacted execution paths

No second authorization system, executor, agent, scheduler or memory store was added.

| Existing primitive | Reused for |
|---|---|
| `lib/cloudConsent.ts` | request/conversation grants, content + payload digests, headless fail-closed, background batch grant, clear-chat cancellation |
| `lib/cloudProviderFactory.ts` | `FallbackCloudService` remains the ONE fallback path; constrained by recipients |
| `lib/cloudDestination.ts` / `lib/cloudEndpoint.ts` | one live recipient/endpoint identity |
| `components/ai/CloudConsentBar.tsx` / `lib/useCloudConsent.ts` | the ONE interactive prompt (both chat surfaces) |
| `toolExecutor` | the ONE tool execution boundary, now with the cloud-egress project gate |
| `communications/pipeline.ts` | the ONE ingest/association/analysis pipeline, now authorized |
| `rendererToolBridge` | headless surface classification; no second executor |
| `atlasRuntime` / `agentController` | existing routing, write authority/envelope, claim check; unchanged in purpose |

Impacted dispatch paths:

1. Initial cloud chat leg (global and Notebook).
2. Local-timeout and local-error cloud retries.
3. Follow-up tool loop (native and textual).
4. History compression.
5. Vision pre-pass.
6. Legacy `processRequest` cloud path.
7. Communications analysis (interactive, background, headless).
8. Every cloud attempt inside `FallbackCloudService`.

Reads remain available on Frozen/Closed/unknown projects; only mutation/analysis authority is
unchanged from the prior B2 layer.

---

## 3. File / function evidence

### New or extended policy

- `src/renderer/lib/cloudConsent.ts`
  - `CloudRecipient`, `recipients` on request/grant/authorization
  - `buildCloudDispatchRequest` (recipient-aware, v2 digests)
  - `normalizeRecipients`, `sameRecipients` (order-insensitive set)
  - `isTurnCloudAuthorizationActive` (project + recipients)
  - `clearCloudConsentForConversation`
  - `grantBackgroundCloudConsent` (background surface only, 5 min)
  - `mayCompressHistoryInCloud`
- `src/renderer/lib/cloudDestination.ts`
  - `cloudDispatchRecipients`, `recipientForService`, `primaryCloudRecipient`,
    `recipientStillCurrent`
- `src/renderer/lib/cloudEndpoint.ts`
  - `cloudEndpointIdentity`

### Provider fallback / endpoint

- `src/renderer/lib/cloudProviderFactory.ts`
  - `serviceRecipient`, `allowedRecipients`
  - `FallbackCloudService.authorizedServices()` / `assertAuthorized()`
  - `getCloudServiceWithFallback({ allowedRecipients })`

### Chat / follow-up / project egress

- `src/renderer/lib/agentController.ts`
  - `buildTurnCloudConsentRequest(trigger, overrides)`
  - `authorizeTurnCloudDispatch`
  - `dispatchCloudService`
  - follow-up gate: `authorizeTurnCloudDispatch('follow_up', { requestOverrides: … })`
  - cloud-egress context: `cloudEgressProjectId`, `conversationId`, `cloudConsentSurface`, `signal`
  - `getContextSnapshot(activeProjectId, { scopeToProject: true })`
  - hybrid timeout/error notices
  - compression scope/recipients
  - legacy cloud path recipients
- `src/renderer/lib/toolExecutor.ts`
  - `enforceCloudEgressScope` (exported for tests)
  - `cloudEgressResultMismatch` (exported for tests)
  - `toolAcceptsProjectId` (derived from the live tool schema; no hand list)
  - `EGRESS_PORTFOLIO_TOOLS`, `EGRESS_SELF_GATED_TOOLS`
  - `review_communications` passes the surface/conversation/signal
- `src/renderer/lib/visionInput.ts`
  - `describeImagesForChat({ allowedRecipients })`, live identity check
- `src/renderer/components/ai/ChatInterface.tsx`
  - vision request includes recipients; dispatch passes them
- `src/renderer/lib/rendererToolBridge.ts`
  - `cloudConsentSurface: 'headless'`, conversation id

### Communications

- `src/renderer/lib/communications/pipeline.ts`
  - `CommunicationsAnalysisAuthorization`
  - prepare-before-authorize loop
  - `authorizeAnalysisBatch`
  - `analysisNotAuthorized`, `analysisAuthorizationOutcome`, `analysisAuthorizationNotice`
- `src/renderer/lib/communications/analysis.ts`
  - required `TurnCloudAuthorization`; no provider call without it; recipient-constrained dispatch
- `src/renderer/lib/communications/reviewNow.ts`
  - `analysisAuthorization` forwarded; truthful not-authorized reporting
- `src/renderer/lib/autonomousAgent/AutonomousAgent.ts`
  - `analysisAuthorization: { source: 'background' }`

### Consent UI / copy

- `src/renderer/components/ai/CloudConsentBar.tsx` — model, endpoint, fallbacks, message/tool-result
  counts, follow-up and communications titles.
- `src/renderer/i18n/locales/en|is/ai.json`, `settings.json` — new keys and corrected disclosure.
- `src/renderer/lib/agentController.ts` — clear-chat cancellation.

### Tests / harnesses

- `src/renderer/tests/b2AuthorizationCorrection.test.ts` (new) — the adversarial matrix.
- `src/renderer/tests/cloudConsentTestUtils.ts` — `seedBatchCloudAuthorization`.
- `src/renderer/tests/communicationAnalysisCause.test.ts`, `stage6ContextBundleCommunicationPath.test.ts`
  — direct analysis now requires a real grant.
- `src/renderer/tests/communicationIntelligence.e2e.test.ts` — E2E-23/24/25 (interactive, headless,
  background-off) plus the existing pipeline.
- `src/renderer/tests/cloudConsent.test.ts`, `cloudCertificationFixes.test.ts`, `claimCheck.test.ts`,
  `atlasRuntime.test.ts`, `historyCompression369.test.ts` — updated to the corrected contracts.
- `.e2e-tauri/atlas-b2-consent-closure.mjs`, `atlas-b2-local-wait-status.mjs`,
  `atlas-b2-timeout-reliability.mjs`, `atlas-b2-final-remediation-scripted.mjs`.

---

## 4. Verification results

| Gate | Result | Evidence |
|---|---|---|
| TypeScript | **0 errors** (`npx tsc --noEmit`) | local run |
| Unit suite | **7,810 passed / 23 skipped / 0 failed** (473 files) | `npx vitest run --reporter=dot` |
| Rust | **580 passed / 0 failed / 10 ignored** (`--skip export_bindings --test-threads=1`) | local run |
| ESLint | **0 errors** (4,394 standing warnings) | `npm run lint` |
| PowerShell lint | **19 clean** | `npm run lint:ps1` |
| Native B2 scripted regression | **19/19 PASS** | `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-scripted.json` |
| Native consent acceptance | **13/13 PASS** | `…/atlas-b2-consent-closure.json` |
| Native local-wait | **13/13 PASS** | `…/report-local-wait-native.json` |
| Native timeout/cancel | **19/19 PASS** | `…/report-timeout-native.json` |
| Production data roots | unchanged before/after in every native run | harness snapshots |
| Frozen installer / RC | untouched | no build/install/launch |

The native runs used an isolated `GUNNARS_DATA_DIR`, a throwaway WebView2 profile and a localhost
scripted provider where a provider was needed. The timeout and local-wait runs used the real
Qwen3.5-4B / llama.cpp runtime.

### Adversarial cases covered by the new unit/integration tests

1. Request-grant reuse after changed tool results — refused; conversation grant allowed.
2. Cross-project tool request and result egress — refused before execution; project-scoped read with
   no argument is bound to the authorized project; portfolio read refused; result metadata mismatch
   refused.
3. Communications review via interactive Atlas — zero provider calls before the user answers; the
   batch is portfolio-scoped; then exactly one call.
4. Communications review via headless execution — zero calls, queue stays pending, truthful outcome.
5. Provider fallback to a different provider/model — the constrained wrapper refuses before dispatch.
6. Custom endpoint change — identity changes; the old grant does not match.
7. Conversation grant expiry and revocation — refused on the next dispatch.
8. History compression authorization — a matching **request** grant is still refused; conversation
   scope is required.
9. Clear chat while consent is pending — the prompt is cancelled and the grant cannot be minted.
10. No external content request before authorization — `analyzeCommunication` refuses without a live
    grant and makes no provider call.

---

## 5. Explicitly unverified

- **Live cloud fallback.** The constrained fallback was tested through the real wrapper with local
  mocks; no real second-provider request was made (no external cloud inference was authorised).
- **Live Outlook review.** `review_communications`, the watcher and the association pipeline were
  exercised with synthetic mailbox content and a localhost provider. No live mailbox was read in
  this pass.
- **Real background watcher end-to-end.** The background branch is tested with synthetic data and
  the watcher settings; no live Outlook poll was run.
- **JARVIS, autonomous loop, ingest worker and document workflows.** They were not re-run on-device;
  this correction deliberately did not refactor them. Their existing unit/Rust suites pass, but
  their live behaviour is not re-certified here.
- **Icelandic consent bar rendering.** `i18nDiscipline`/`settingsCoverage` pass; the native consent
  run used the English UI.
- **A real alternate provider's model list / pricing UI** is outside this correction.

---

## 6. Remaining risks and limitations

1. **Egress classification is a maintained boundary.** Project-spanning tools are identified by a
   schema-derived `projectId` check plus an explicit portfolio set. A future read tool that returns
   cross-project rows without a `projectId` parameter and is not added to `EGRESS_PORTFOLIO_TOOLS`
   would not be caught. The reviewer should treat this as a living invariant.
2. **Non-UUID project ids.** The egress injection only injects a canonical (UUID) project id; a
   non-UUID project id cannot be safely injected because handlers treat a non-UUID `projectId` as a
   name. Production project ids are UUIDs. Legacy/test ids rely on the trusted context.
3. **Conversation grants are intentionally broad** within their declared conversation, project,
   provider, model and endpoint. Content changes inside that scope do not re-prompt; that is the
   user's explicit "allow for this conversation (30 min)" choice.
4. **Communications batch consent is portfolio-scoped** (`projectId: null`) because one review spans
   projects. It is still content-bound (all packets) and one-shot unless the user chooses the
   conversation scope. A conversation-scoped communications grant is therefore broad across the
   mailbox for that conversation; the prompt says so.
5. **Background analysis permission is the watcher opt-in**, not a per-message decision. The pipeline
   re-checks it at dispatch and mints only a 5-minute, request-scoped grant, but it is a settings
   permission rather than a per-run prompt.
6. **Follow-up UX cost.** A one-request grant now requires a second prompt for a cloud follow-up that
   carries tool results. Choosing "Allow for this conversation" avoids the repeat. This is the safe
   direction; it may feel more deliberate than before.
7. **Snapshot scoping changes project-page chat.** A cloud chat opened on Project A now sees only
   Project A's ambient snapshot. Portfolio questions need global chat (no open project) or a new
   authorization. This is intentional for the boundary, but it is a behaviour change.
8. **Unconfigured primary.** The primary recipient is listed even if its credential is missing; the
   call then fails truthfully rather than silently using another provider.
9. **Native harness assumptions.** The timeout harness depends on the llama.cpp log format
   (`launch_slot_`, `stop: cancel task`, `release:`); a runtime log change requires a harness update.

---

## 7. Source / build reproducibility

- Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
  - size **27,692,189 bytes**
  - SHA-256 **6D0B6A9A712DB20D5155A46BFFE1026A290D1E2953F8C98C8A7F2FAF593926EF**
- Build command (unbundled, no installer):
  `npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu`
  with MSYS2 MingW64, Node and Cargo on PATH.
- No NSIS installer was built by this pass. The frozen v3.79.37 installer in
  `release-archive/v3.79.37/` was not modified or executed.
- The exact source/acceptance manifest, hashes and commit plan are in
  `docs/ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md`.

---

## 8. Production integrity evidence

Every native harness compared the production data and local roots before/after and reported them
byte-identical:

- `%APPDATA%\com.gunnar.notebook`: 1,460 files / 800,029,989 bytes,
  digest `25e91fa54ce0713b67ae90c20171ea41d8f12ef65c7c8bbcf70bc40bd6ff16ab`
- `%LOCALAPPDATA%\com.gunnar.notebook`: 5,508 files / 264,027,823 bytes,
  digest `efc06b60bb0c992bcfead4ada69c8b6598ace17963643076f5848354b9efdca6`

No production application launch, installation, database migration, credential/DPAPI operation,
Windows security change, external cloud inference or Git push was performed.

---

## 9. Independent reviewer handoff

Review these first:

1. `cloudConsent.ts` (recipient scope, background grant, clear-chat, compression policy).
2. `cloudProviderFactory.ts` (`authorizedServices`, per-attempt identity).
3. `agentController.ts` (initial gate, follow-up gate, egress context, compressor, legacy path).
4. `toolExecutor.ts` (`enforceCloudEgressScope`, `cloudEgressResultMismatch`, portfolio set).
5. `communications/pipeline.ts` / `analysis.ts` / `reviewNow.ts` (batch authorization, no-call-before-auth).
6. `b2AuthorizationCorrection.test.ts` and E2E-23/24/25.
7. The four native harnesses and their evidence JSON.

Suggested independent checks:

- Attempt a cloud follow-up after a request grant with a tool result from another project; verify a
  prompt or local fallback, and zero provider egress.
- Run `review_communications` from interactive chat, Telegram/headless and the watcher; verify
  prompt/no-prompt/fail-closed and queue preservation.
- Change `customEndpointUrl` after a grant; verify the next dispatch is refused.
- Add a fallback provider/model; verify it is used only if it was in the grant.
- Clear chat while a prompt is open; verify no stale bar and no grant.
- Re-run the native harnesses sequentially (shared WebView2 profile lock).

Commands used: `npx tsc --noEmit`, `npx vitest run`, `cargo test -- --skip export_bindings
--test-threads=1`, `npm run lint`, `npm run lint:ps1`, and the four `.e2e-tauri/atlas-b2-*.mjs`
harnesses.

---

## 10. Recommendation

**CONDITIONAL — READY FOR INDEPENDENT REVIEW.**

- The two remaining HIGH findings are closed in code and covered by focused regressions plus native
  consent/local-wait/timeout runs.
- Provider and endpoint authorization cannot silently change the recipient set; the fallback is
  constrained to the grant's recipients and re-checks the live identity per attempt.
- The complete B2 source is identifiable in the manifest, but the working tree also contains
  pre-existing unrelated untracked files (release archives, benchmark JSONs, prior B2 docs) that must
  not be swept into a commit.

Not claimed here: independent review, native acceptance of a new installer, live cloud fallback, live
Outlook review, or re-certification of JARVIS/autonomous/ingest/document workflows. Those remain for
the reviewer and the subsequent release-control step.
