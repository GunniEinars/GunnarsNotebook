# ONE ATLAS — active cloud-consent indicator and one-click revocation

**Status:** implemented and builder-accepted on the changed-source native binary. **Committed locally in this increment. No push, tag, installer, installation, deployment or production modification.**

| | |
|---|---|
| Baseline branch | `feat/atlas-b2-project-intelligence` |
| Baseline HEAD | `69bbdca666cbc3e405d22ba20abf90563cf3f97c` |
| Baseline tree | `ccf460e06168a1269d56482d2b50649411b86d34` |
| Installed production | **v3.79.38-rc.1 — unchanged** |
| Development binary | unbundled release build, SHA-256 `C183CA5F81007130275815EC9083FC455F638888256060DC337B991B0A6DBEAA` |
| Native verdict | **CLOUD CONSENT INDICATOR NATIVE ACCEPTED — 39/39** |

## 1. The product gap

A conversation-scoped cloud grant (30 minutes) existed only in memory and was visible only while its consent prompt was open. After choosing *Allow for this conversation (30 min)*, nothing on screen said Atlas still had that permission, how long remained, or how to withdraw it without clearing the chat. Clear Chat and a later denial were the only routes.

The fix is a **view** of the existing `cloudConsent.ts` store plus one **Revoke** action. No permission system, timer service, router, executor or authority was added.

## 2. Source of truth and the exact matching rule

`listActiveConversationGrants(scope, at?)` in `src/renderer/lib/cloudConsent.ts`:

- is **read-only** — it never creates, refreshes, extends or deletes a grant;
- calls the **same `matchesScope` predicate** `authorizeCloudDispatch` uses (the function signature was narrowed to a `CloudGrantScope`, a type-only change);
- returns only `scope === 'conversation'` grants — a one-request grant is never a standing permission;
- excludes expired grants (`expiresAt <= at`) without removing them from the store;
- returns identifiers and a deadline only: no content fingerprint, payload digest or credential;
- sorts by earliest expiry first;
- hands back defensive copies of the recipient list.

The query is the destination a real turn would use:

| Field | Source |
|---|---|
| `provider` | the surface's `aiProvider` (Global Atlas passes its own loaded value; the legacy panel passes the store value) |
| `cloudProvider`, `cloudModel`, `recipients` | `cloudDispatchRecipients()` — primary **plus every configured fallback** |
| `conversationId` | the conversation identity on screen |
| `projectId` | the project on screen, or explicit `null` for the portfolio scope |

Therefore a change to provider, model, endpoint, the recipient set, conversation or project makes an old grant **non-applicable**, exactly as it would at dispatch time.

## 3. Placement and design

`src/renderer/components/ai/CloudConsentStatus.tsx` renders a thin strip (not a card, banner or badge cluster) in the Atlas surface header:

- **`ChatInterface`** — Global Atlas and the unified Notebook surface (production default);
- **`EnhancedChatPanel`** — the legacy Notebook surface, for parity.

Visible copy, EN:

```
Cloud access active · 24 min left · OPENROUTER · <model> · this project · Revoke
```

IS:

```
Skýjaaðgangur virkur · 24 mín. eftir · OPENROUTER · <model> · þetta verkefni · Afturkalla
```

The project/portfolio scope is placed **before** the endpoint so it survives narrow-panel truncation. Endpoint is shown only when it differs from the provider (custom endpoint), and backup-destination count when fallbacks exist. The detail line carries a tooltip naming every applicable grant individually.

Data attributes used by the native harness: `data-cloud-grant-{count,expires-at,remaining-ms,provider,model,conversation,project,scope,recipients}`.

EN/IS keys live in `src/renderer/i18n/locales/{en,is}/ai.json` (`cloudConsentStatus*`).

## 4. Expiry behaviour

- `expiresAt` is the only authority. Rendering never extends or recreates a grant.
- `useActiveConversationGrants` (`src/renderer/lib/useActiveCloudConsent.ts`) re-reads on a consent-store notification and on **one view-only timeout** (15 s maximum, shortened to the exact expiry + 250 ms). The timeout is cleared on dependency change and unmount; no interval, no timer service.
- No applicable grant → no timer at all.
- Expired, revoked and denied grants simply stop matching; the strip disappears.
- The hook is a **separate module** from `useCloudConsent.ts` deliberately: the pending-prompt hook is imported by surfaces that partially mock AI settings/providers in tests, and the active view needs the live destination resolver. Keeping them apart prevents the indicator from dragging the provider factory into those surfaces.

## 5. Revoke semantics (existing contract, not broadened)

The button calls:

```ts
revokeCloudConsent({ conversationId, projectId: projectId ?? null })
```

That is the existing documented scope: **every grant — request-scoped and conversation-scoped — for that conversation identity in that project**. It does not touch another project's grant, another conversation's grant or any chat message/register row. `projectId: null` targets the explicit portfolio scope; it is never left `undefined`.

The toast says *"Cloud permission for this conversation and project was withdrawn. Future cloud requests will ask for your permission again."* It never says "this one 30-minute grant".

No per-grant revoke API exists, and none was invented. When several grants match, the UI shows a count and Revoke withdraws that conversation+project grant set.

A pending provider request cannot bypass a revoke: every dispatch still calls `authorizeCloudDispatch`, and the revoked entry is gone from the store.

## 6. Security boundaries (unchanged)

30-minute duration · per-request authorization · conversation authorization · provider/model/endpoint binding · project/conversation binding · payload restrictions · expiry · revocation · explicit fallback authorization · high-impact action approval · chat mutation authority · local-only mode · explicit provider selection.

The indicator reflects authority; it never grants it and is not itself consulted before dispatch.

## 7. Multiple-grant handling

The store can hold more than one live conversation grant for the same conversation and project (another provider, or a second identical approval). The indicator:

- filters to grants matching the **current destination**, so an old-provider grant is not shown as applicable;
- when more than one matches, shows `Active grants: N` and `Multiple providers` (when they differ), and never presents one grant's model as the whole permission;
- the tooltip lists each matching grant individually;
- Revoke withdraws the whole conversation+project grant set.

## 8. Native acceptance

Harness: `.e2e-tauri/one-atlas-cloud-consent-indicator.mjs` — real WebView2 app, real `ChatInterface`, real consent store, real Settings form, real IPC/SQLite, deterministic localhost fixture provider. Isolated disposable data root; the launcher guard refuses production paths. **39/39 assertions in 52.7 s.**

| Scenario | Result |
|---|---|
| A. No grant → no indicator | PASS |
| B. Per-request grant only → no standing indicator; exactly 1 prompt; 1 dispatch | PASS |
| C. Conversation grant → indicator visible, exactly one element, provider/model/project/scope correct, copy + Revoke present, real future expiry | PASS |
| D. After 16 s: stored expiry unchanged; remaining ms decreased | PASS |
| E. Another project shows no indicator; returning shows the **same** expiry | PASS |
| E2. Another conversation (Notebook `nb_` dock) shows no indicator; returning shows the **same** grant | PASS |
| F. Model change hides it; restoring the model revives the **same** grant | PASS |
| G. Revoke hides the indicator | PASS |
| H. Next cloud request after Revoke prompts; denial sends 0 provider requests | PASS |
| I. Clear Chat removes applicability; the seeded task row survives | PASS |
| J. Icelandic copy (`Skýjaaðgangur virkur · 30 mín. eftir … þetta verkefni · Afturkalla`) | PASS |
| K. Process restart → no indicator (memory-only grant) | PASS |
| L. Register count unchanged (1 seeded task) | PASS |

Screenshots (960 × 840 and 1280 × 900, EN and IS) are in `screenshots/`. The 960 px captures show provider, model and `this project` before the truncated endpoint.

Report: `consent-indicator-native.json` (contains the binary hash, all 39 checks and the limitations).

**Re-run 2026-11-04 (same binary, same harness):** **39/39** in 52.3 s, verdict unchanged. The
existing consent-mode harness `.e2e-tauri/one-atlas-cloud-consent-modes.mjs` also re-ran **45/45** on
the same binary.

## 9. Unit and regression results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full unit suite (after the final change) | **9,084 passed / 25 skipped / 532 files passed** |
| New pure selector tests (`cloudConsentStatus.test.ts`) | 9 passed |
| New component tests (`cloudConsentStatus.test.tsx`) | 11 passed |
| Existing `cloudConsent`, `cloudConsentProviders`, `cloudFallback`, `aiRouting`, `defaultCloudRoute`, `oneAssistant`, `cloudErrors` | passed |
| Chat-surface suites (`atlasSurfacePhaseA`, `atlasUiProvenanceFifthGate`, `b2GlobalChatClearLifecycle`, `b2Notebook*`, `b2StandaloneConversation`, `notebookPreDispatchLifecycle`, `verifiedConfirmation`) | passed |
| Discipline guards (`i18nDiscipline`, `sourceEncoding`, `uiDiscipline`, `noSelfRecursiveHelpers`, `localeDiscipline`) | passed |
| ESLint on changed files | **0 errors** (35 standing `no-explicit-any` / pre-existing hook warnings) |

During the first full-suite run, importing `cloudDestination` from `useCloudConsent.ts` broke `meetingTaskRouteRetirement.test.tsx`, which partially mocks `models`; splitting the active view into `useActiveCloudConsent.ts` fixed it. One component assertion also failed in that run from a stale transform; it passed after the split and in the final full run.

## 10. Exact source changes

| File | Change |
|---|---|
| `src/renderer/lib/cloudConsent.ts` | `CloudGrantScope` + `ActiveConversationGrant` types; `matchesScope` signature narrowed; read-only `listActiveConversationGrants` |
| `src/renderer/lib/useActiveCloudConsent.ts` | **new** read-only hook (store + settings subscriptions, one expiry-aware timeout) |
| `src/renderer/lib/useCloudConsent.ts` | unchanged behaviour, now documented as the pending-prompt hook only |
| `src/renderer/components/ai/CloudConsentStatus.tsx` | **new** strip component + Revoke |
| `src/renderer/components/ai/ChatInterface.tsx` | mount the strip after the header |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | mount the strip after the header |
| `src/renderer/i18n/locales/{en,is}/ai.json` | 11 new keys each |
| `src/renderer/tests/cloudConsentStatus.test.ts` | **new** pure selector tests |
| `src/renderer/tests/cloudConsentStatus.test.tsx` | **new** component tests |
| `.e2e-tauri/one-atlas-cloud-consent-indicator.mjs` | **new** native acceptance harness |
| `docs/acceptance-evidence/2026-11-03-cloud-consent-indicator/` | **new** report, JSON and four screenshots |
| `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `docs/ATLAS_RUNTIME_CURRENT_STATE.md` | canonical documentation |

No schema migration. No new table. No new IPC command. No new permission or timer service.

## 11. Limitations (implemented vs verified)

- **Implemented and verified:** the EN/IS indicator, countdown, scope matching, model/provider/endpoint/conversation/project binding, multiple-grant summary, one-click revoke, Clear Chat, restart behaviour, per-request non-indicator, no register writes.
- **Not waited out natively:** the full 30-minute wall-clock expiry. It is unit-tested with the consent clock seam; the native run proves the countdown and that the stored expiry never moves.
- **Fixture provider only:** no live-model quality claim, and fixed-host providers (OpenRouter / DeepSeek Direct / Gemini) cannot be redirected to the fixture.
- **Hidden grants:** a grant for another provider/model is intentionally not shown (it is not applicable); it remains in memory until it expires.
- **No per-grant revoke:** the existing API revokes the conversation+project grant set. A per-grant management UI was deliberately not invented.
- **Dev surfaces:** the legacy `EnhancedChatPanel` receives the same strip even though the unified surface is the production default.
- **Not a chat surface:** the meeting-proposal review dialog keeps the existing pending-consent bar
  but does not render this indicator. Its grant is bound to the distinct
  `meeting-extraction:<meetingId>` conversation identity, so a Revoke or Clear Chat in the chat
  surface cannot withdraw it; it expires after 30 minutes, and a later extraction does not prompt
  while it is live. A fix needs its own native acceptance and was deliberately out of scope.
- **Installed release:** untouched; this is development-tree work left uncommitted for review.
