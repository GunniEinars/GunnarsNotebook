# P1-02 - Cloud egress consent coverage and authority hardening

**Date:** 2026-11-04
**Status:** implementation complete in the development tree; unit-verified; **native acceptance NOT RUN**.
**Verdict:** `P1-02 PARTIAL - REMAINING EGRESS GAPS` (residual paths listed in section 11).

This is a builder report, not an independent security certification. The changes are
uncommitted. Nothing was installed, pushed, tagged or deployed.

---

## 1. Verified baseline

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `bb88d821954a56ab0e75969340717d2e7e45d399` |
| Tree | `6351f9dd73a2ed4d4b53837ac8e302177be22645` |
| Installed production | v3.79.38-rc.1 (untouched) |
| Production SQLite / WebView2 | untouched |
| Stashes | both preserved (`stash@{0}`, `stash@{1}`) |

The three files that were already dirty before this task
(`docs/ATLAS_B2_FINAL_CONSENT_CLOSURE.md`, `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`,
`release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`) were not modified by P1-02.

---

## 2. The defect

The 2026-11-04 audit found (A4-F1/A4-F2, register P1-02) that the ONE cloud-consent
gate covered chat, follow-up, communications analysis, meeting extraction and chat
vision, while feature services called `getCloudService()` /
`getCloudServiceWithFallback()` directly. Two sites were confirmed:

1. **Artifact structure repair** (`lib/artifacts/repair.ts`) called
   `getCloudServiceWithFallback()` with **no `allowedRecipients` and no consent**. A
   second provider request could reach a fallback provider the user never authorized,
   carrying document structure.
2. **Photo AI analysis** (`lib/photoDocumentationService.ts`) sent image bytes to the
   cloud with only an `aiProvider`/`cloudProvider` check. A provider selection is not
   consent.

Source inspection for this correction found the same shape in additional
feature-level paths (schedule analysis, risk narrative, weekly status, digest,
kickoff, scaffold, multi-document synthesis, catch-up, Playbook AI steps, two
bounded Skills, change-notification extraction, meeting-minutes analysis, email
import and finance time parsing). All are itemised below.

---

## 3. Cloud-AI dispatch inventory (current HEAD, after correction)

Legend: **Boundary** = what decides permission; **Headless** = can it run with no
interactive UI.

| # | Call site | Trigger | Destination | Payload / scope | Boundary | Headless | Status |
|---|---|---|---|---|---|---|---|
| 1 | `lib/agentController.ts` (chat/follow-up/vision/review/legacy) | user turn | configured cloud + fallbacks | messages, RAG, images | `authorizeCloudDispatchWithConsent` / `authorizeCloudDispatch` + `allowedRecipients` | fails closed | COVERED (existing) |
| 2 | `lib/artifacts/repair.ts` | `create_artifact` / `edit_artifact` sub-step | turn's authorized recipients only | document structure | live turn authorization + project match + `allowedRecipients` | refuses repair | **FIXED** |
| 3 | `lib/photoDocumentationService.ts` | Photo Documentation "Analyze" | configured cloud + fallbacks | image bytes + prompt | `authorizeFeatureCloudDispatch` (`photo_analysis`) | local qwen3-vl | **FIXED** |
| 4 | `lib/atlasGanttService.ts` | Gantt "Atlas schedule" | configured cloud + fallbacks | task list + project name | `authorizeFeatureCloudDispatch` (`gantt_analysis`) | local fallback | **FIXED** |
| 5 | `lib/atlasRiskNarrativeService.ts` | risk narrative button | configured cloud + fallbacks | project snapshot | `authorizeFeatureCloudDispatch` (`risk_narrative`) | local fallback | **FIXED** |
| 6 | `lib/weeklyStatusService.ts` | weekly report dialog | configured cloud + fallbacks | project week snapshot | `authorizeFeatureCloudDispatch` (`weekly_status`) | local fallback | **FIXED** |
| 7 | `lib/digestService.ts` | Digest modal | configured cloud + fallbacks | selected document text | `authorizeFeatureCloudDispatch` (`digest`) | local fallback | **FIXED** |
| 8 | `lib/kickoffWizardService.ts` | New Project with AI | configured cloud + fallbacks | project description | `authorizeFeatureCloudDispatch` (`kickoff`) | local fallback | **FIXED** |
| 9 | `lib/scaffoldSessionService.ts` | scaffold refine (UI and tool) | configured cloud + fallbacks | extracted structure | `authorizeFeatureCloudDispatch` (`scaffold`) | local fallback | **FIXED** |
| 10 | `lib/multiDocSynthesisService.ts` | scaffold from documents | configured cloud + fallbacks | per-doc text + summaries | ONE `authorizeFeatureCloudDispatch` (`multi_doc_synthesis`) then constrained service | local pipeline | **FIXED** |
| 11 | `lib/catchup/CloudCatchUpHandler.ts` | Catch-Up "Analyze" | configured cloud + fallbacks | pasted content + images | `authorizeFeatureCloudDispatch` (`catch_up`) | truthful failure / local handler chosen by router | **FIXED** |
| 12 | `lib/playbooks/PlaybookEngine.ts` | manual Run Now | configured cloud + fallbacks | step content | `authorizeFeatureCloudDispatch` (`playbook`); automatic runs quarantined | fails truthfully | **FIXED** |
| 13 | `lib/playbooks/modelRouter.ts` | `executeWithRouting` (no production caller) | configured cloud + fallbacks | prompt | `authorizeFeatureCloudDispatch` (`playbook`, headless) | fails closed | **FIXED** |
| 14 | `lib/skills/rfiImpactReview.ts` | `run_skill` / Routine | configured cloud + fallbacks | RFI/task rows | `authorizeFeatureCloudDispatch` (`rfi_impact`) + turn authorization | local | **FIXED** |
| 15 | `lib/skills/projectPulse.ts` | Run Pulse / Routine | configured cloud + fallbacks | bounded evidence packet | `authorizeFeatureCloudDispatch` (`project_pulse`) + turn authorization | deterministic fallback | **FIXED** |
| 16 | `components/changeorder/ChangeNotificationDialog.tsx` | Tilkynning paste analysis | configured cloud + fallbacks | pasted source text | `authorizeFeatureCloudDispatch` (`change_notification`) | local | **FIXED** |
| 17 | `components/meetings/MeetingMinutesDialog.tsx` | meeting paste analysis | configured cloud + fallbacks | meeting text | `authorizeFeatureCloudDispatch` (`meeting_minutes`) | local | **FIXED** |
| 18 | `components/email/EmailImportDialog.tsx` | email import analysis | configured cloud + fallbacks | email text + screenshots | `authorizeFeatureCloudDispatch` (`email_import`) | local | **FIXED** |
| 19 | `components/project/FinanceTracker.tsx` | paste Business Central summary | configured cloud + fallbacks | pasted time summary | `authorizeFeatureCloudDispatch` (`finance_parse`) | local | **FIXED** |
| 20 | `lib/communications/analysis.ts` | watcher / review | configured cloud + fallbacks | message batch | pipeline authorization + `allowedRecipients` (background opt-in) | fails closed | COVERED (existing) |
| 21 | `lib/meetingMinutesTaskExtraction.ts` | meeting proposal review | configured cloud + fallbacks | meeting record | `authorizeCloudDispatchWithConsent` + active re-check + `allowedRecipients` | fails closed | COVERED (existing) |
| 22 | `lib/projectIntelligence/reviewAnalysis.ts` | project review | configured cloud + fallbacks | evidence packet | controller authorization + `allowedRecipients` | fails closed | COVERED (existing) |
| 23 | `components/ai/ChatInterface.tsx` | chat image pre-pass | configured cloud + fallbacks | image bytes | `authorizeCloudDispatchWithConsent` | local vision | COVERED (existing) |
| 24 | `lib/autonomousAgent/planningLayer.ts` | background loop cycle | configured cloud + fallbacks | observed project data | `autonomousAgentEnabled` only | no prompt | **RESIDUAL** |
| 25 | `lib/jarvis/engine.ts` | JARVIS workflow | DeepSeek Direct preferred, then fallbacks | supplied sources | user turn authority, but no cloud-content grant | no prompt | **RESIDUAL** |
| 26 | `lib/visionInput.ts` | explicit import surfaces (non-chat) | configured cloud + fallbacks | image bytes | documented "user action is the request" default | local | **RESIDUAL (documented)** |
| 27 | `lib/catchup/index.ts`, `lib/cloudDestination.ts`, `lib/cloudProviderFactory.ts` | routing / recipient resolution / factory | none by themselves | none | n/a | n/a | NOT EGRESS (identity only) |
| 28 | `lib/scaffoldService.ts` | none (no production caller) | n/a | n/a | n/a | n/a | DEAD |
| 29 | `lib/routedChat.ts` | renderer bridge listener (Rust emitter dormant) | configured cloud + fallbacks | chat prompt | `authorizeFeatureCloudDispatch` (headless) | local fallback | **GATED** |
| 30 | `lib/atlasCapability/runner.ts` | provider qualification | direct provider | capability probes | qualification harness | n/a | NOT A PRODUCT PATH |
| 31 | `components/ai/AiStatusDots.tsx`, `pages/Settings.tsx`, `components/settings/AtlasCompatibilityCard.tsx` | health / Test Model | configured provider | "Say OK" / probe, no project content | operator-initiated diagnostic | n/a | DIAGNOSTIC |

The inventory is enforced by `src/renderer/tests/p1CloudEgressCoverage.test.ts`:
a new production file that constructs a provider service without a classification
fails the suite, and a named residual cannot silently disappear.

---

## 4. Reproduced bypasses (source/unit level)

The reproduction is `src/renderer/tests/p1CloudEgressConsent.test.ts` (13 cases).
Against the pre-fix code these cases observe the pre-fix behaviour; against the
fixed code they pass because the dispatch is refused.

| Scenario | Pre-fix | Fixed |
|---|---|---|
| Artifact repair, no authorization | 1 provider call | `repair_unavailable`, **0 calls**, "nothing was sent" |
| Artifact repair, revoked authorization | 1 provider call | `repair_unavailable`, **0 calls** |
| Artifact repair, grant for another project | reached a provider | refused before dispatch, **0 calls** |
| Photo analysis, headless with no grant | image bytes sent | **0 cloud calls**, local qwen3-vl |
| Photo analysis, user denies | image bytes sent | **0 cloud calls**, local qwen3-vl |
| Photo analysis, interactive grant | n/a | **1** bound call, grant recipients attached |
| Photo analysis, grant for another project | reached a provider | **0 cloud calls**, local qwen3-vl |
| Feature gate reuses a same-project live turn grant | n/a | allowed, `operation-authorization` |
| Feature gate with a different project | n/a | refused |
| Feature gate with a chat grant only | n/a | refused (feature conversation id differs) |
| Explicit Local | n/a | refused without opening a prompt |

No live provider was contacted for these assertions; the provider seam is a
deterministic fixture. **This is not a claim that live model output is correct.**

---

## 5. Authorization contract

The correction reuses the existing authority, not a new one:

```
buildCloudDispatchRequest
  -> authorizeCloudDispatchWithConsent
  -> getCloudServiceWithFallback({ allowedRecipients })
```

- **Interactive feature operation:** a feature-scoped conversation id
  (`feature:<feature>:<subject>`), `trigger: 'feature_operation'`, `surface:
  'interactive'`. The ONE `CloudConsentBar` renders it through the new
  `CloudConsentHost` mounted once in `Layout`. A feature prompt deliberately
  offers **only a per-request grant** (no 30-minute conversation scope).
- **Operation-scoped reuse:** a sub-step of an already-authorized cloud turn
  (artifact repair, a `run_skill` inference) passes the turn's
  `TurnCloudAuthorization`. It is accepted only while the grant is live and only
  when it names the same project. There is no new prompt for a request the user
  already authorized.
- **Headless operation:** no prompt. It is allowed only by a live applicable grant
  (e.g. the turn authorization threaded through a tool); otherwise it is refused
  with a truthful notice and no request.
- **A chat grant is not a feature grant:** the feature conversation id differs, so
  `matchesScope` refuses the chat grant. A 30-minute chat permission cannot silently
  become permission for photo analysis or a report.

---

## 6. Exact code changes

New:

- `src/renderer/lib/featureCloudConsent.ts` - the ONE feature-level seam.
  `authorizeFeatureCloudDispatch`, `featureCloudService`,
  `featureConsentConversationId`, refusal notices.
- `src/renderer/tests/p1CloudEgressConsent.test.ts` - reproduction and regression.
- `src/renderer/tests/p1CloudEgressCoverage.test.ts` - classified inventory guard.
- `src/renderer/tests/helpers/testCloudAuthorization.ts` - mints a live grant
  through the REAL store for authorized-path tests.

Changed:

- `cloudConsent.ts` - new `feature_operation` trigger; `listPendingCloudConsents`.
- `useCloudConsent.ts` - `useAnyPendingCloudConsent`.
- `CloudConsentBar.tsx` - feature title, `allowConversationScope` (false for
  features), `CloudConsentHost`.
- `Layout.tsx` - mounts the ONE global consent host.
- `artifacts/repair.ts` - repair requires a live turn authorization and a matching
  project; uses the recipient-constrained wrapper; refuses otherwise.
- `toolExecutor.ts` - `ExecutionContext.cloudAuthorization`; artifact repair and
  `run_skill` receive it; scaffold tool calls pass it.
- `agentController.ts` - threads `cloudAuthorization` into tool execution.
- The feature services and dialogs listed in section 3, each replacing a direct
  factory call with the gate + constrained service.
- `routedChat.ts` - the renderer bridge listener is live even though the Rust emitter is
  dormant; it is now a headless feature and fails closed to local without a grant.
- i18n `cloudConsentFeatureTitle` in `en`/`is`.
- Test fixtures for the authorized paths (artifact repair/echo/diagnostic/
  preservation/targeting, catchup, project pulse, RFI impact, meeting paste).

No schema migration, no new table, no new provider, no new executor/router/agent.
Cloud transmission permission remains separate from database mutation authority.

---

## 7. Interactive and headless behaviour

| Surface | No grant | Denial | Grant | Notes |
|---|---|---|---|---|
| Photo Documentation | local qwen3-vl | local qwen3-vl | one bound cloud call | global host prompt |
| Gantt / risk / weekly / digest / kickoff / scaffold / catch-up / Tilkynning / meeting / email / finance | local fallback or truthful error | same | one bound cloud call | prompt shown by the global host |
| Artifact repair (inside a cloud turn) | `repair_unavailable`, no request | n/a | bound to the turn recipients | no second prompt |
| Artifact repair (local turn) | `repair_unavailable`, no request | n/a | n/a | the turn was never cloud-authorized |
| `run_skill` inside a cloud turn | local inference | n/a | bound to the turn recipients | no second prompt |
| Routine / headless skill | local inference | n/a | only with a live grant | never invents consent |
| Playbook manual run | truthful failure | truthful failure | bound cloud call | automatic execution remains quarantined |

A refusal never creates a partial user-facing artifact and never writes a register
row: the repair returns `notApplied`, the service throws a notice, and the existing
caller error paths surface it.

---

## 8. Provider and project isolation

- The recipient list is the configured primary plus every configured fallback;
  the grant is bound to the exact `(provider, model, endpoint)` set
  (`normalizeRecipients`/`sameRecipients`).
- `getCloudServiceWithFallback({ allowedRecipients })` filters every attempt
  against the live identity, so a fallback provider the user did not authorize is
  refused at dispatch. A changed model or custom-endpoint URL also fails.
- A feature grant is bound to its project. The operation-scoped reuse path
  additionally compares the authorization's project with the operation's project
  and refuses a mismatch.
- The feature conversation id is per-feature/per-subject, so grants do not leak
  between features or between photos/reports.

---

## 9. Denial, revocation and fallback results

Unit-verified (`p1CloudEgressConsent.test.ts`, `cloudConsent.test.ts`,
`cloudFallback.test.ts`):

- Denial and revocation produce zero provider requests.
- An expired grant is not reused (the store's clock seam).
- A grant for provider A does not authorize provider B.
- A fallback recipient is only used when it is in the grant's recipient list.
- A request after `revokeCloudConsent` fails closed.
- **Mid-operation revocation:** `featureCloudService()` re-checks the grant before every
  `chat`/`streamChat`; a multi-request pipeline stops at the next request after a revoke
  or expiry. Verified by the revocation-mid-operation case in
  `p1CloudEgressConsent.test.ts` (the first request succeeds, the second refuses, and the
  provider call count stays at one).
- A feature request cannot reuse a chat conversation grant.
- Restart does not preserve memory-only grants (the store is in memory; the test
  process clears it).

An operation-scoped grant (turn reuse) intentionally covers every request that ONE
operation issues (repair, a Skill retry, multi-document extraction). It is not a
per-request content grant; the report states this explicitly rather than implying the
payload is re-fingerprinted per sub-call.

---

## 10. Native request-count evidence

**NOT RUN.** This pass did not build a native binary, start the WebView2 harness or
contact a live provider. No native request counts are claimed. The evidence here is
deterministic unit-level fixture evidence; it proves the application contract, not
live provider quality or a native network trace.

---

## 11. Residual egress gaps (why this is PARTIAL)

1. **Autonomous loop cloud planning** (`lib/autonomousAgent/planningLayer.ts`).
   The loop is OFF by default and gated by `autonomousAgentEnabled`, but its cloud
   planning call is not yet bound to a content/recipient consent grant. A background
   operation must not invent consent; the product decision (an explicit
   background-cloud permission, or force local) is not made in this increment.
2. **JARVIS cloud workers** (`lib/jarvis/engine.ts`). JARVIS starts from a user turn
   and its writes remain parent-only, but the worker fleet still resolves DeepSeek
   Direct / the fallback ladder without the turn's cloud authorization. The correct
   fix is to thread the initiating turn's grant into the run and re-check it at each
   worker dispatch; that is a larger change than this bounded correction.
3. **Non-chat vision import surfaces** (`lib/visionInput.ts`). Chat vision is gated.
   The explicit import surfaces keep the documented "user action is the request"
   default; they are not a chat-turn bypass but they are not a content grant either.
4. Live-model and native verification of the new feature prompts (the global host)
   were not run.

These are named in `p1CloudEgressCoverage.test.ts`; a new unclassified call site
fails the suite.

---

## 12. Regression results (actual)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer unit suite (`npx vitest run`) | **9,110 passed / 1 failed / 25 skipped** (535 passed files / 1 failed / 17 skipped) |
| The one failure | `markdownIntegrity.test.ts`: a **pre-existing** form-feed (U+000C) at `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52`, an untracked audit file preserved by instruction. Not caused by P1-02 and not modified. |
| Focused P1-02 suite | 13/13 |
| Coverage inventory | 4/4 |
| Artifact repair/echo/diagnostic/preservation/targeting | 60/60 |
| Catch-up, project pulse, RFI impact, meeting paste | pass |
| Cloud consent / fallback / providers | pass |
| Source encoding + i18n discipline | 10/10 |
| Changed-file ESLint | **0 errors**, 743 standing `no-explicit-any` warnings |
| `lint:ps1` | not run (no PowerShell changed) |
| Native harnesses | **NOT RUN** |
| Rust suite | **NOT RUN** (no Rust changed) |

The previously reported full-suite import/load failure is **not** hidden: this run
completed in 88 s with one real assertion failure (the pre-existing Markdown control
character). No assertions were weakened to obtain this result.

---

## 13. Independent review

A separate source-and-test review was requested and returned
`PASS-WITH-RESIDUALS`; it is recorded in `INDEPENDENT_REVIEW.md`. It is not a
certification and it did not run native acceptance. Its confirmed findings were
dispositioned: `routedChat` was reclassified and gated; the per-dispatch grant re-check,
no-widen rule and explicit-Local precedence were added; the five double-encoded test
fixtures and the new comment were re-encoded; the coverage regex/roots were extended; and
the global host now sets `pointer-events-auto` for modal dialogs. The background-loop and
JARVIS egress remain open, so the increment is **PARTIAL**, not ACCEPTED.

`README.md` is not affected: P1-02 changes the internal cloud-egress boundary, not a
user-facing feature or install step.

---

## 14. Git/worktree state

- All P1-02 changes are **uncommitted**.
- No push, tag, installer, installation, deployment or production modification.
- Pre-existing dirty and untracked files and both stashes are preserved.
- The three pre-existing dirty docs were not touched by P1-02.

---

## 15. Recommended next correction

1. **P1-02a - background cloud authority.** Decide and implement the background
   contract for the autonomous loop and JARVIS: either an explicit persisted
   background-cloud permission bound to project/recipients, or force those paths
   local. Do not mint a grant merely because the loop is enabled.
2. **Native acceptance** of the global feature-consent host with a fixture provider:
   photo, artifact repair, one report, denial, revocation, restart.
3. Then return to the release-readiness sequence (baseline correction, version bump,
   unbundled audit build) recorded in
   `docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md`.

---

**Verdict:** `P1-02 PARTIAL - REMAINING EGRESS GAPS`.
