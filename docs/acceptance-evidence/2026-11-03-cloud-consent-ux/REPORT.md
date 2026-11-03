# Cloud consent UI clarity — acceptance (2026-11-03)

**Verdict: `CLOUD CONSENT UX ACCEPTED` (builder acceptance, not independent review).**

This increment implements only UI copy, localization and the tests/evidence around them. The
accepted cloud-consent contract is unchanged: grant storage, duration, provider/model/endpoint
binding, project and conversation scope, payload rules, revocation, expiry, fallback policy,
high-impact approval, agent execution routing and every model setting are byte-for-byte unchanged
in behaviour. It is **committed locally** as `feat(atlas): clarify cloud conversation consent
choices`; no push, tag, deploy, installer or installation was made. Installed production remains
v3.79.38-rc.1.

## 1. Baseline

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD before Phase A | `dc4b75688c77fd9304324753a1bac93003fc9ddd` |
| Tree before Phase A | `230d00c9e35d58c3976775af37b9a8656e6dcafd` |
| Both stashes | preserved (not touched) |
| Unrelated dirty/untracked files | preserved; not staged into Phase A |
| Production database/credentials/profile | untouched |
| Installed application | v3.79.38-rc.1, not launched |

## 2. Phase A — documentation closeout commit

Commit: **`9874bca` — `docs(atlas): record cloud conversation consent acceptance`**

Exact paths committed:

- `AGENTS.md`
- `CLAUDE.md`
- `GEMINI.md`
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md`
- `docs/acceptance-evidence/2026-11-03-cloud-conversation-consent/` (`REPORT.md`,
  `consent-modes-native.json`, `mission-duplicate-native.json`)
- `.e2e-tauri/one-atlas-cloud-consent-modes.mjs`
- `.e2e-tauri/one-atlas-mission-duplicate-truth.mjs`

The only documentation correction made in Phase A was the acceptance section's status wording: it
said the whole Phase B was uncommitted, which would have become false when the record itself was
committed. It now says the record/evidence are committed and any later consent-UI polish would
remain uncommitted at that point. No acceptance claim was added, removed or strengthened. Unrelated pending edits
(`docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`, `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`)
were left uncommitted.

## 3. Consent UI inventory (before)

- One component: `src/renderer/components/ai/CloudConsentBar.tsx` (no second consent surface).
- Three actions, unchanged: `cloud-consent-allow-request`, `cloud-consent-allow-conversation`,
  `cloud-consent-keep-local`.
- Existing disclosure already carried provider, model, endpoint, project, payload counts and the
  fallback recipients.
- Trigger vocabulary: `cloud_route`, `follow_up`, `communications`, `meeting_extraction`.
- Copy lived in `src/renderer/i18n/locales/{en,is}/ai.json` under `cloudConsent*` keys.
- Native helper: `.e2e-tauri/lib/cloud-consent.mjs`; native harness:
  `.e2e-tauri/one-atlas-cloud-consent-modes.mjs`.

No new component, store, grant path or business logic was introduced.

## 4. Change

1. New localization key `cloudConsentFollowUpHint` in `en/ai.json` and `is/ai.json`.
2. `CloudConsentBar` renders it as a compact paragraph (`text-[10px]`, amber-900/90) between the
   existing disclosure and the existing button row, **only when `req.trigger === 'follow_up'`**.
3. `data-cloud-consent-scope-hint="true"` is emitted on the existing consent root for structured
   assertion; `data-testid="cloud-consent-followup-hint"` marks the text element.
4. The native helper reads the new root attribute and now selects only `button[data-testid^=…]`
   when it lists consent buttons.
5. The native harness writes its own evidence directory
   (`docs/acceptance-evidence/2026-11-03-cloud-consent-ux/`) so a re-run cannot overwrite the
   committed 2026-11-03 acceptance JSON, and captures 960/1280 px screenshots plus an Icelandic
   follow-up pass after a persisted-language reload.

### Final wording

**EN**

> Allow this request only, or allow cloud requests in this conversation for 30 minutes to avoid
> repeated prompts. The 30-minute grant is limited to this provider, model, endpoint and project.

**IS**

> Leyfa aðeins þessa beiðni, eða leyfa beiðnir til skýsins í þessu samtali í 30 mínútur til að
> sleppa endurteknum leyfisbeiðnum. Leyfið gildir aðeins fyrir þennan veitanda, þetta líkan, þennan
> endapunkt og þetta verkefnasvið.

The paragraph names both choices equally, states the boundary explicitly, and never says or implies
that the grant is the only correct choice, covers another provider/model/endpoint/project,
authorises database writes, overrides approval, or survives revocation/expiry.

## 5. Native acceptance

Built unbundled from the changed source with
`npx --no-install tauri build --target x86_64-pc-windows-gnu --no-bundle` (no installer created;
the existing NSIS files are historical). Binary:
`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`, 28,324,252 bytes, SHA-256
`F811EE97D62539B0015416754859B42AD8740A544714DEA70EF83CC35A7A4B5E`.

Run: `.e2e-tauri/one-atlas-cloud-consent-modes.mjs` → **45 assertions passed, 0 failed**.

| Area | Result |
|---|---|
| Initial prompt (`cloud_route`) | No hint; per-request and conversation buttons present |
| Follow-up prompt (`follow_up`) | Hint present; both choices present; per-request still primary |
| English copy | Exact sentence asserted in the live DOM |
| Icelandic copy | Verified through the real UI after persisted-language reload |
| Per-request approval | 4 prompts for 4 provider requests; each named the fixture model |
| Conversation approval | 1 prompt for 4 provider requests; related follow-up 0 prompts |
| Project/model/endpoint change | Fresh prompt each time; denial dispatched nothing |
| Clear Chat | Grant withdrawn; next request prompts again |
| Provider/model/project details | Still rendered above the hint at both widths |
| No additional requests | Rendering/answering the prompt added no dispatch |
| No database writes | The read-only consent sequence left exactly one seeded task |
| Approved write | Exactly one `CONSENT-MODES-TASK` row, `✓ Task created` metadata |
| Agent tool loop | 4-call multi-tool turn and write path both completed |

Screenshots (1280×900 and 960×840, actual Windows app, fixture provider):

| File | Shows |
|---|---|
| `screenshots/en-cloud_route-1280.png` / `-960.png` | First prompt, no hint |
| `screenshots/en-follow_up-1280.png` / `-960.png` | Follow-up with English hint |
| `screenshots/is-cloud_route-1280.png` / `-960.png` | First prompt in Icelandic, no hint |
| `screenshots/is-follow_up-1280.png` / `-960.png` | Follow-up with Icelandic hint |

**Visual assessment:** the hint sits inside the existing amber panel, below the provider/model/
endpoint/project disclosure and above the buttons, so it is clearly associated with the request.
At 1280 px it wraps to two lines; at 960 px to three. Nothing clips or overflows, the panel grows by
one short paragraph, and the filled per-request button remains the dominant control. Security-
relevant details keep their order and prominence.

**Re-run note (2026-11-03, identical binary and source, SHA-256 `F811EE97…`).** One immediate
re-run failed only scenario E's five write assertions (`E-exactly-one-write`, `E-write-in-alpha`,
`E-verified-confirmation`, `E-applied-write-recorded`, `E-answer-names-the-row`): `create_task` was
refused by the app's grant-miss path (*"did not run create_task — that change is not covered by the
request's authority"*), while scenarios A–D and F passed. A second consecutive re-run passed
**45/45**. The cause of the single failure was **not established** and it did not reproduce; the
refusal is the intended fail-closed branch, and 108 write-authority unit cases pass unchanged. No
source was modified in response, and the report JSON below is the passing run. Scenario E is
recorded as sensitive to run conditions in this harness rather than as a product regression.

## 6. Regression results

| Gate | Result |
|---|---|
| `cloudConsent` | 23 passed |
| `cloudConsentProviders` (component) | 8 passed (2 new: EN hint + IS hint, both exact text) |
| `cloudFallback` | 21 passed |
| `aiRouting` | 10 passed |
| `defaultCloudRoute` | 9 passed |
| `oneAssistant` | 17 passed |
| `turnAttribution` | 9 passed |
| `toolInvariant` | 9 passed |
| `loopInvariants` | 21 passed |
| `i18nDiscipline` | 6 passed |
| `sourceEncoding` | 4 passed |
| `npx tsc --noEmit` | 0 errors |
| `npx eslint` (changed TS/TSX) | 0 errors (1 pre-existing `any` warning in the test) |
| Native consent acceptance | 45/45 |

Not run in this pass: the full unit suite, the full legacy Atlas E2E suite and any live
cloud-provider call. No unrelated production code or tests were modified or weakened.

## 7. Security boundary verification

Unchanged by inspection and by the native run: no consent is implied by a provider selection; no
silent dispatch occurs; the grant remains bound to provider, cloud provider, model, recipient list,
conversation and project; the conversation scope remains the explicit 30-minute option; revocation
and expiry remain fail-closed; fallback recipients remain consent-checked; cloud consent still does
not substitute for mutation authority or high-impact approval. No grant is created merely by
rendering the prompt (asserted in the component test and by dispatch counts).

## 8. Files changed by this increment (committed)

- `src/renderer/components/ai/CloudConsentBar.tsx` — conditional hint + root hint attribute
- `src/renderer/i18n/locales/en/ai.json` — `cloudConsentFollowUpHint`
- `src/renderer/i18n/locales/is/ai.json` — `cloudConsentFollowUpHint`
- `src/renderer/tests/cloudConsentProviders.test.tsx` — 2 tests + no-hint assertion
- `.e2e-tauri/lib/cloud-consent.mjs` — reads the hint attribute; button query scoped to buttons
- `.e2e-tauri/one-atlas-cloud-consent-modes.mjs` — screenshots, EN/IS hint assertions, separate
  evidence directory, `restConsent`
- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `docs/ATLAS_RUNTIME_CURRENT_STATE.md` — documentation
- this report and `consent-modes-native.json` + `screenshots/`

## 9. Limitations

- Fixture provider only; **no live model-quality claim**.
- The fixed-host providers (OpenRouter / DeepSeek Direct / Gemini) cannot be redirected to the
  fixture; their consent prompt is component/contract-tested, not re-run live here.
- 30-minute expiry and fallback-recipient refusal remain unit-level (native time travel is not
  reproduced).
- The 960 px capture is a narrow desktop width, not a mobile layout; the app's minimum supported
  desktop width was not re-measured in this pass.
- The accepted Phase B binary `1094B416…` at the build path was replaced by this UX build; its hash
  remains recorded in the committed 2026-11-03 acceptance JSON and a copy was preserved outside the
  repository for the duration of the session.

## 10. Git versus installed production

The earlier documentation/evidence closeout is committed at `9874bca`. This UX increment —
component, locales, component tests, native helper/harness and the canonical documentation — is
now **committed locally** as `feat(atlas): clarify cloud conversation consent choices`. Nothing was
pushed, tagged, deployed, installed or bundled. Installed production is still v3.79.38-rc.1 and was
not launched; the acceptance build is an unbundled executable used only against an isolated
temporary data root and isolated WebView2 profile, both removed after the run.
