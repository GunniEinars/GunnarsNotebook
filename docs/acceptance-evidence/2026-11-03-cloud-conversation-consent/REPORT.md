# ONE ATLAS — Cloud Conversation Consent & Outcome Accuracy (2026-11-03)

**Status:** Phase B builder acceptance on the **uncommitted working tree**. Not an independent
review, not a release, not an installer. **Phase B contains NO production source change** — two new
harnesses, this report and the documentation notes are the whole increment.
**Verdict:** `JARVIS CLOUD CONVERSATION EXPERIENCE ACCEPTED`
**Binary under test:** the changed-source unbundled release build, SHA-256
`1094B416F03E3CF9D7C14D0077F3592B0EB2E1F595B6BB0FB893A7B49B4E8E21` (28,324,252 bytes), built
after the Phase A source edits. No installer was built, nothing was installed, pushed or tagged.
**Installed production:** v3.79.38-rc.1 — untouched.

---

## 1. Baseline and scope

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD after the Phase A commit | `dc4b75688c77fd9304324753a1bac93003fc9ddd` |
| Tree after the Phase A commit | `230d00c9e35d58c3976775af37b9a8656e6dcafd` |
| Phase A commit | `fix(atlas): finalize integrated DeepSeek Jarvis workday` (17 files) |
| Phase B working-tree change | 2 new harnesses + this report + documentation; **no source** |
| Production data / credentials / installed app | not read, not launched, not modified |

The question this phase answers: the accepted workday made **10 consent prompts across 6 turns**
(4 of them inside the multi-tool Stage B turn). Was that a defect in the existing consent
infrastructure, or the expected cost of per-request approval?

## 2. What the consent system actually does (verified in source, then in the app)

- Every cloud dispatch asks `authorizeCloudDispatchWithConsent` **before** a provider request is
  constructed (`agentController.ts` — primary leg, local-timeout/error fallback, and the follow-up).
- A **one-request** grant is bound to provider + cloud provider + model + the full recipient list +
  conversation + project + the user content fingerprint + the prepared payload digest.
- A **conversation** grant is bound to provider + cloud provider + model + the full recipient list +
  conversation + project, for 30 minutes. **Content is deliberately not part of its binding** — that
  is what the user is explicitly choosing when they pick it.
- The follow-up is a **new provider request carrying new content** (the tool results), so a
  per-request grant does not cover it and the gate asks again. That is the documented design, not a
  bug.
- A denial **sends nothing**, revokes a broader grant for the scope it was asked about, and a
  project-scoped denial does not touch another project's grant.
- Grants live in memory only: a restart, a reload, or a Clear Chat withdraws them.

## 3. Native acceptance — `.e2e-tauri/one-atlas-cloud-consent-modes.mjs`

Drives the **real** app through WebDriver: real `CloudConsentBar`, real consent store, real
controller follow-up loop, real tool executor, real IPC and SQLite — against the existing
deterministic fake model server. No external request is made.

**35/35 assertions.** Same turn shape in both modes: a four-provider-request turn
(`list_tasks` → `list_projects` → `list_rfis` → final answer).

| Scenario | Prompts | Provider requests | Prompt triggers |
|---|---|---|---|
| A — per-request | **4** | 4 | `cloud_route`, `follow_up`, `follow_up`, `follow_up` |
| B — conversation ("Allow for this conversation (30 min)") | **1** | 4 | `cloud_route` |
| B2 — related question, same conversation/project | **0** | 1 | — |
| C1 — same conversation, **other project** | **1** | 0 (denied) | `cloud_route` |
| C1b — back in the first project | **0** | 1 | — |
| C2 — **model changed** in Settings | **1** | 0 (denied) | `cloud_route` |
| C3 — **endpoint changed** in Settings | **1** | 0 (denied) | `cloud_route` |
| D — after **Clear Chat** | **1** | 0 (denied) | `cloud_route` |
| E — a write under a conversation grant | **1** | 1 | `cloud_route` |

Non-negotiable properties asserted in every case:

- **No provider request while a prompt is open.** The harness counts dispatches on both sides of a
  300 ms settle window at each prompt; the per-request run records `preApprovalDispatch = [0,1,2,3]`
  — i.e. each prompt appears when exactly the previously approved legs have been sent.
- **Each prompt names the real destination** (provider, model, endpoint, project scope) and the
  harness refuses to click a prompt that does not match the fixture.
- **Every provider request in Scenario A has its own prompt** (four distinct prompt ids).

The existing `one-atlas-cloud-fixture-acceptance.mjs` (2026-11-02, 34/34) already proved the prompt
disclosure, approval-before-dispatch, denial, "conversation grant covers the next turn" and
"restart inherits no consent". It was **not re-run here** because it writes its report into the
historical `2026-11-02-one-atlas-cloud-agent` evidence directory; this harness covers the same path
and adds the follow-up chain and the invalidation matrix.

## 4. The workday's 10 prompts: explained, not a defect

The workday turn table is one prompt per provider request, because the run chose per-request
approval:

| Turn | Provider requests | Prompts |
|---|---|---|
| B workday plan (8 read tools, 4 model calls) | 4 | 4 |
| C create task | 1 | 1 |
| D explain | 2 | 2 |
| D create Mission | 1 | 1 |
| D duplicate | 1 | 1 |
| E follow-up | 1 | 1 |
| **Total** | **10** | **10** |

The identical four-call turn costs **one** prompt under the existing conversation grant (Scenario
B). **No consent defect was reproduced, so the security contract was NOT modified.**

## 5. Duplicate-Mission truthfulness — `.e2e-tauri/one-atlas-mission-duplicate-truth.mjs`

**19/19 assertions**, including a full process restart.

1. An authorised Mission (`Fylgdu RFI-313 eftir …`) creates exactly one durable row, bound to the
   canonical RFI in the project, `mission_status=active`, with the app-generated confirmation
   `✓ Mission created`.
2. The identical request again creates **no second row**; the turn's final text is the HANDLER's
   refusal — `Already monitoring RFI-313 — Frágangur á klæðningu — no second responsibility was
   created.` — not model prose.
3. That refusal names the existing target, carries no "created" confirmation, and is not recorded
   as an applied write.
4. The model-facing read tool now hands the follow-up provider request the Mission's
   `MISSION [active]` status, its objective and its canonical target id.
5. After a real restart the Mission survives; the duplicate is refused again with the same text.

**Finding:** the application-side duplicate outcome is truthful. The earlier workday run that said
"no Mission is on record" did so in a turn where the model did not call the duplicate tool; the
executor refused in both runs and never created a duplicate. That is model prose, and this phase did
**not** add a denial-of-existence checker (that would be a second claim checker). The Phase A read-tool
fix reduces the chance of it: the model is now given the facts it previously had to guess.

## 6. AI-audit visibility — evidence only

| Question | Answer |
|---|---|
| Are chat-created rows logged? | **Yes, durably.** `agentController.logToolOperation` writes `ai_operations_log` for every chat tool call (a refusal is not recorded). Proven by the existing native fixture harness (`durable-operation` → `create_task`). |
| Is there another durable record? | **Yes.** The assistant message metadata carries `appliedWrites` and `verifiedConfirmations`. |
| What is `useAiAuditStore` for? | The header **Actions** panel (`AiActionsPanel`) with per-item undo, ring-buffered in localStorage. Its documented scope is items the AI created **autonomously** — chat is not autonomous, and the chat already shows an app-authored confirmation. |
| Does `ExecutionContext.aiSource` get set on the chat path? | **No.** It is set by the autonomous loop, Workflow Rules, JARVIS, Playbooks, the Telegram bridge and the scaffold services. |
| Would adding it duplicate a log? | It would duplicate the **UI** record of an action already durably logged, and would put user-requested writes into an "autonomous actions" panel. |

**Recommendation (not implemented):** only if chat-created rows should be undoable from the ONE
Actions panel, set `aiSource: 'atlas_chat'` in the chat executor context and decide explicitly
whether that panel should show requested writes at all. This is a product decision, not a logging
gap. No audit-store redesign is proposed.

## 7. Verification run for this phase

- `npx tsc --noEmit` — **0 errors** (no source changed).
- Consent / routing / attribution regression batch — **76 passed** (`cloudConsent`,
  `cloudConsentProviders`, `cloudFallback`, `oneAssistant`, `turnAttribution`).
- Routing / Mission / claim batch — **383 passed** (15 files), including `aiRouting`,
  `defaultCloudRoute`, `cloudFallback`, `missionChatAuthority`, `missionStatusAuthority`,
  `missionOutcomeOrdering`, `delivery6Missions`, `delivery8MissionTypes`, `claimCheck`,
  `universalClaimCheck`, `claimVerification`, `telegramChatPath`.
- Workday authority tests — **221 passed** (Phase A batch, re-run).
- `sourceEncoding` + `i18nDiscipline` — **10 passed** (the new harnesses are valid UTF-8).
- Native: consent modes **35/35**; Mission duplicate **19/19** (both with a restart in the latter);
  Phase A native smoke re-run and passed.

## 8. What is implemented vs tested vs unverified

| Claim | Status |
|---|---|
| Per-request mode prompts once per provider request | **NATIVE VERIFIED** (4/4) |
| Conversation grant covers follow-ups and later turns in scope | **NATIVE VERIFIED** (1 prompt, 4 + 1 requests) |
| Project / model / endpoint changes require fresh consent | **NATIVE VERIFIED** (Settings-driven, no reload) |
| Clear Chat withdraws the grant | **NATIVE VERIFIED** |
| Denial sends nothing; scoped denial keeps another project's grant | **NATIVE VERIFIED** |
| 30-minute expiry | **UNIT VERIFIED** (`cloudConsent` clock seam) — not wall-clock native |
| Fallback recipient cannot inherit a grant | **UNIT VERIFIED** (`cloudFallback.test.ts`) — the fixture has one destination |
| Duplicate Mission is refused and narrated truthfully | **NATIVE VERIFIED** (19/19, restart) |
| Live DeepSeek/OpenRouter/Gemini consent UX | **NOT VERIFIED LIVE IN THIS PASS** — fixed hosts cannot be redirected to the fixture; the workday's live DeepSeek Direct run is the live evidence for the prompt UI |

## 9. Limitations

- Fixture model only: this proves the consent/authorization contract and the application's own
  outcome text, never model quality.
- 30-minute expiry and fallback-recipient behaviour are unit-level, not native.
- A model that answers a read question **without calling any tool** can still write a false sentence.
  The application cannot prove a negative it was never asked about; the claim guard covers
  completed-change claims, not denials of existence.
- Consent remains memory-only (a restart asks again) — by design.
- The conversation grant deliberately covers **different content** in the same conversation,
  project, provider, model and recipient set. That is the user's explicit choice, and it is the
  reason the mode is not the default.

---

**Final verdict: `JARVIS CLOUD CONVERSATION EXPERIENCE ACCEPTED`.** The existing consent system
behaves as documented; the workday's prompt count was the cost of choosing per-request approval; the
conversation grant gives one prompt for the same work without widening the recipient, project,
provider or model boundary; and the duplicate-Mission outcome is application-truthful across a
restart.
