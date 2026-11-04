# P1-02 status addendum (2026-11-04)

This addendum records the correction status. The original discovery record
(`FINDINGS_REGISTER.md` P1-02 and `agent-reports/A4-atlas-cloud-authority.md`) is
preserved unchanged.

## Original finding (unchanged)

Feature-level cloud AI requests could bypass the ONE cloud-consent dispatch boundary.
Confirmed: artifact structure repair called `getCloudServiceWithFallback()` with no
grant and no `allowedRecipients`; photo AI analysis sent image content with only an
`aiProvider` check.

## Correction status

`P1-02 PARTIAL - REMAINING EGRESS GAPS`.

Implemented in the development tree (uncommitted, not installed):

- ONE feature-level seam: `src/renderer/lib/featureCloudConsent.ts`.
- Interactive per-request prompts through the existing `CloudConsentBar`, rendered by
  one global host; no conversation-scope grant for a feature.
- Operation-scoped reuse of an enclosing turn's live grant, with a project match.
- Headless fail-closed with a truthful notice.
- Recipient-constrained fallback and a per-dispatch grant re-check.
- Artifact repair requires a live turn authorization and a matching project.
- Coverage guard: `src/renderer/tests/p1CloudEgressCoverage.test.ts`.
- Regression: `src/renderer/tests/p1CloudEgressConsent.test.ts` (17 cases).

Covered egress families: artifact repair, photo analysis, Gantt, risk narrative,
weekly status, digest, kickoff, scaffold, multi-document synthesis, catch-up,
Playbook AI steps, RFI impact, project pulse, Tilkynning extraction, meeting-minutes
analysis, email import, finance parsing, the renderer chat bridge, plus the
pre-existing chat/follow-up/vision/review/communications/meeting paths.

## Remaining gaps (as recorded by P1-02)

1. `lib/autonomousAgent/planningLayer.ts` - background cloud planning with no
   content/recipient-bound grant.
2. `lib/jarvis/engine.ts` - cloud workers with no turn cloud grant.
3. `lib/visionInput.ts` - non-chat explicit import surfaces keep the documented
   user-action default.

Native request-count acceptance was NOT run. Live provider quality is not claimed.

---

# P1-02a addendum (2026-11-04) - background authority and native acceptance

The original finding and the P1-02 record above are preserved unchanged. P1-02a closes the
two background gaps; the third (non-chat vision import) is the only named residual left.

## Closed

- **Autonomous loop planning.** `generatePlan` accepts an optional live, project/recipient-
  bound authorization from its caller. The production loop has none, so it plans locally and
  logs "Cloud planning skipped — no live background cloud authorization; using the local
  model". `planViaCloud` now uses `featureCloudService`, which re-checks the grant and pins the
  recipient list. **A background timer cannot create a grant.**
- **JARVIS.** `JarvisEngine.start` acquires an interactive per-run feature grant before the run
  exists; the grant is held in memory only and re-checked at every worker/synthesis through
  `featureCloudService`. Restart loses it, so `resume` is refused rather than resurrecting
  consent. Headless callers fail closed. JARVIS does not reuse the chat turn's grant.
- **Coverage guard.** Both files are now classified `feature-gate`; the only residual is
  `lib/visionInput.ts`.

## Verified

- **Unit/native contract:** `p1CloudBackgroundAuthority.test.ts` 9 cases (no grant → local;
  revoked → local; live → cloud; headless JARVIS refused before a request; per-dispatch
  refusal; revocation stops the next dispatch; restart/resume sends nothing; allowed gate
  returns the constrained service).
- **Native (WebView2, localhost fixture, unbundled changed-source build):**
  `one-atlas-feature-consent-acceptance.mjs` — risk-narrative denial/approval, request-only
  prompt, chat-grant isolation, restart, Explicit Local, provider failure, JARVIS prompt
  denial/approval, and no register write. See
  `docs/acceptance-evidence/2026-11-04-p1-02a-background-egress/REPORT.md`.
- **Not native:** photo cloud vision (requires a fixed-host OpenRouter/Gemini selection) and
  artifact repair (requires a malformed model structure). Both remain unit-verified through
  the real gate; the blocker is recorded rather than worked around.

## Verdict

Recorded in the P1-02a report. This addendum does not rewrite the original P1-02 finding or
the historical PARTIAL verdict; it records the follow-up state.

## Evidence

- `docs/acceptance-evidence/2026-11-04-p1-02-cloud-egress/REPORT.md`
- `docs/acceptance-evidence/2026-11-04-p1-02-cloud-egress/INDEPENDENT_REVIEW.md`
- `docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md` P1-02 addendum
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` section 44

---

## Addendum 2026-11-04 - CLOSED (builder acceptance)

The original status above is preserved. The named residual (`lib/visionInput.ts` defaulting
`allowCloud` to true) is corrected:

- `describeImagesForChat` is opt-in: explicit `allowCloud`, a non-empty recipient list and the
  recipient-constrained service from a live grant are ALL required. Otherwise local `qwen3-vl`.
- `EmailImportDialog` obtains its own `vision_import` feature grant; chat vision reuses its
  `cloudConsent` grant through `featureCloudService`; a chat conversation grant does not cover a
  vision import; restart inherits nothing; Explicit Local stays local.
- Coverage guard residual list is empty.

Native on the changed-source unbundled binary (`5C748474...1A1E`): vision import 25/25, artifact
repair 10/10, photo cloud vision 11/11, feature consent 33/33, consent modes 45/45, indicator
39/39. Full renderer suite 9,132 passed / 25 skipped / 1 failed (known unrelated U+000C in
`RELEASE_GO_NO_GO.md`; not rewritten).

The independent egress review also found two production Rust paths outside the renderer gate.
Both are corrected fail-closed in this increment: notebook ingest cloud vision is disabled
(`INGEST_CLOUD_VISION_AUTHORIZED = false`; local vision only until a per-document grant exists),
and the Telegram / Notebook API chat turn is local-only again for the first turn AND every
follow-up (the unused `call_ai_chat` helper was removed).

Status: `P1-02 CLOUD EGRESS CONSENT CLOSED` for the audited application scope. See
`docs/acceptance-evidence/2026-11-04-p1-02-vision-import/REPORT.md`.
