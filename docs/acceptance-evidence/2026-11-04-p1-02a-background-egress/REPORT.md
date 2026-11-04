# P1-02a — background cloud authority and native egress acceptance

**Status:** builder acceptance. Uncommitted development-tree increment. Installed production
remains **v3.79.38-rc.1**; no installer, installation, tag, push or production data change.
**Verdict:** `P1-02 CLOUD EGRESS CONSENT ACCEPTED` (for the audited scope; see *Remaining
blockers*).

---

## 1. Verified Git baseline

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `bb88d821954a56ab0e75969340717d2e7e45d399` |
| Tree | `6351f9dd73a2ed4d4b53837ac8e302177be22645` |

The P1-02 increment is **uncommitted**. Both stashes, unrelated dirty documentation, the
full-system audit evidence, release archives, installed application, production database,
encrypted settings and credentials were left untouched. No production credential was read,
copied or moved.

---

## 2. Background and JARVIS egress contract inventory

| Path | Trigger | User watching? | Live turn grant? | Pre-P1-02a behaviour | P1-02a behaviour |
|---|---|---|---|---|---|
| Autonomous loop planning | 35 min–3 h timer | No | No | `planViaCloud` → `getCloudServiceWithFallback()` unconditionally | Requires a caller-supplied live, project/recipient-bound grant; production supplies none → local plan |
| JARVIS cloud workers | Explicit chat marker or the `start_jarvis_workflow` tool | Yes (interactive) | No (the chat trigger runs before the turn grant) | `defaultCloud()` (DeepSeek Direct/fallback) with no grant | Interactive per-run feature grant, memory-only, re-checked per worker |
| JARVIS synthesis | Same run | Yes | No | `defaultCloud()` with no grant | Same per-run grant, re-checked |
| JARVIS resume | User click | Yes | No | `reauthorize` click cleared the flag and dispatched | Requires the original live in-memory grant; restart → refuse, tell the user to start a new workflow |
| JARVIS headless start | Tool bridge without an interactive surface | No | No | Dispatched | Fails closed before a run is created |
| Communications watcher | Opt-in `inboxWatchEnabled`/`calendarWatchEnabled` timer | No | No | Pre-existing explicit opt-in batch grant | **Unchanged** (existing user-facing opt-in, content/project/recipient-bound) |
| Chat turn | User message | Yes | Yes | Consent gate | **Unchanged** |
| Feature operations | UI button/modal | Yes | Sometimes (repair/Skills) | Per-feature grant | **Unchanged** |

---

## 3. Exact authority decisions

1. **Interactive user-initiated work** uses the existing cloud-consent mechanism. DeepSeek remains
   the intended primary; explicit Gemini/OpenRouter/DeepSeek/model choices are preserved.
2. **A background loop cycle** may transmit only with a live authorization **supplied by its
   caller**, naming the same `projectId` and at least one recipient. A timer cannot mint one. With
   no grant, the cycle plans locally and logs the skip.
3. **A JARVIS cloud run** obtains its OWN interactive feature grant
   (`feature:jarvis_workflow:<runKey>`) before the run exists. It is held in a private
   **in-memory** map, never on the serialized `JarvisRun`. Every worker and the synthesis resolve
   the provider through `featureCloudService`, which re-checks liveness and pins the recipient
   list. A refusal starts nothing and sends nothing.
4. **No reuse of a chat-turn grant by JARVIS.** A chat grant authorized a chat payload; the worker
   prompt set is a different, larger payload. JARVIS always asks for its own per-run grant.
5. **Restart/resume** loses the memory-only grant. Resume refuses before the `reauthorize` flag can
   be cleared; the user is told to start a new workflow. No short-lived grant is persisted.
6. **Headless** callers (`surface` omitted or `headless`) fail closed for cloud.
7. **Explicit Local** remains local; no cloud prompt and no cloud request.
8. **Permission to use cloud AI is not mutation authority.** JARVIS actions still run through the
   ONE `toolExecutor` with the existing authority, lifecycle, approval and read-back gates.
9. **No persisted background-cloud permission was implemented.** That would be a new user-facing
   policy and needs its own design decision.

---

## 4. Reproduced unauthorized dispatch paths (pre-fix)

- `planningLayer.planViaCloud` called `getCloudServiceWithFallback()` with no grant; a loop
  configured for cloud could transmit the project observation.
- `JarvisEngine.executeAnalysis`/`executeSynthesis` called `defaultCloud()` with no grant; a cloud
  run transmitted worker prompts and received a synthesis.
- `JarvisEngine.resume({reauthorize:true})` cleared `requiresReauthorization` on a click and could
  dispatch after restart, when no content-bound grant existed.

---

## 5. Source corrections

| File | Change |
|---|---|
| `lib/autonomousAgent/planningLayer.ts` | Optional `cloudAuthorization` param; `backgroundCloudPlanningAllowed()` requires a live grant, matching project and ≥1 recipient; cloud planning otherwise falls back to the local model with a truthful app-log line; `planViaCloud` uses `featureCloudService`. |
| `lib/jarvis/engine.ts` | Per-run interactive feature grant acquired before the run; private memory-only `runAuthorizations` map; `cloudForRun()` resolves the provider and refuses without a live grant/recipients; `resume()` refuses without one; grant dropped on cancel/prune/start-failure; provider/cost attribution uses the real answerer. |
| `lib/jarvis/transport.ts` | Records the provider that actually answered (`response.provider`) rather than the configured primary. |
| `lib/jarvis/index.ts` / `types.ts` | Adds `surface` (`interactive`/`headless`); the chat trigger sets `interactive`, the tool path derives it from the execution context; headless is the default. |
| `lib/featureCloudConsent.ts` | Adds `jarvis_workflow`; recipient list derives from the grant (empty refuses); header distinguishes the feature's own grant from same-turn sub-step reuse. |
| `tests/p1CloudEgressCoverage.test.ts` | Classifies both background files `feature-gate`; residual list is now only `lib/visionInput.ts`; the gate-reference check accepts `featureCloudService`/`backgroundCloudPlanningAllowed`. |
| `tests/p1CloudBackgroundAuthority.test.ts` | New 11-case guard. |
| `.e2e-tauri/one-atlas-feature-consent-acceptance.mjs` | New native harness (33 assertions). |

---

## 6. Native interactive feature-consent results

Built from the changed source, **unbundled** (`tauri build --no-bundle`), no NSIS.

- Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
- Size: 28,386,080 bytes
- SHA-256: `9CE8DB740B20F5F55DCC17C29069B69BDB5047CA8BF8B2DA2FF23044FACB0153`
- Runtime: Windows WebView2, disposable `GUNNARS_DATA_DIR`, deterministic localhost
  OpenAI-compatible fixture (`127.0.0.1:18094`), one task-filled synthetic project.
- Provider selection: custom OpenAI-compatible endpoint, model `fixture-feature-model`.
- **No external provider was contacted.**

**Result: 33/33 assertions, 0 failures.**

| Check | Result |
|---|---|
| A1 feature prompt raised by Risk Assessment | PASS |
| A2 prompt is request-only (no 30-min conversation button) | PASS |
| A3 no dispatch while the prompt is open | PASS |
| A4 denial → **0 cloud requests** | PASS |
| A5 denial → local result or truthful failure | PASS (supported local route used) |
| A6 denial → local request observed | PASS (1) |
| B1 second prompt after denial | PASS |
| B2 approval → exactly **1** cloud request | PASS |
| B3 request carried the authorized project | PASS |
| B4 narrative rendered | PASS |
| B5 global feature prompt rendered **over a Radix dialog** | PASS |
| B6 modal denial → **0 cloud requests** (the real click succeeded) | PASS |
| C1 a chat conversation grant is issued | PASS |
| C2 the chat grant does **not** authorize the feature | PASS |
| C3 feature denial → 0 cloud | PASS |
| C4 honest outcome after denial | PASS |
| D1 restart requires fresh consent | PASS |
| D2 restart denial → 0 cloud | PASS |
| D3 honest outcome | PASS |
| E1 JARVIS raises its OWN prompt | PASS |
| E2 JARVIS prompt is request-only | PASS |
| E3 JARVIS denial → **0 cloud** | PASS |
| E4 truthful refusal ("Nothing was sent… Nothing was changed") | PASS |
| F1 JARVIS prompt again after denial | PASS |
| F2 JARVIS approval reaches the authorized route | PASS (**2** cloud requests) |
| G1 Explicit Local raises no prompt | PASS |
| G2 Local → **0 cloud** | PASS |
| G3 Local request observed | PASS (1) |
| H1 provider failure produces a truthful error | PASS |
| J1 no register write | PASS (tasks 3→3, risks 0→0, RFIs 0→0) |

**Not native, and why:**

- **Artifact repair** — only reached after the model emits an unreadable artifact structure inside
  an authorized cloud turn. Blocked by the fixture's inability to drive a full artifact-authoring
  turn deterministically in this pass. Covered by `p1CloudEgressConsent` (no turn grant →
  `repair_unavailable`, 0 calls; live turn grant → one bound call; revoked/wrong project → 0).
- **Photo cloud vision** — only attempted when `cloudProvider` is OpenRouter or Gemini, whose fixed
  host cannot be redirected to this fixture. Covered by `p1CloudEgressConsent` (headless → local,
  0 cloud; denial → local, 0; interactive grant → one bound request; wrong project → local, 0).

These are labelled blockers, not replaced by unrelated passing tests.

---

## 7. Native background/JARVIS results

- **Authorized JARVIS** (F2): after the explicit per-run feature approval, **2** cloud requests
  reached the authorized route (worker + synthesis). No action step was planned because the goal
  was analysis-only; no register row changed.
- **Unauthorized JARVIS** (E3): denial sent **0** cloud requests, created no run, and the chat
  showed a truthful refusal.
- **Restart** (D): the feature grant did not survive; the next feature operation prompted again.
  JARVIS's memory-only grant/resume refusal is unit-verified (`p1CloudBackgroundAuthority`,
  `cloudForRun`/`resume`); the native D case proves the consent store is memory-only.
- **Autonomous loop**: proactive monitoring is OFF by default and was not enabled. The
  production path passes no grant, so it plans locally; the unit suite proves zero cloud requests
  and the local fallback. Enabling proactive monitoring to manufacture a native pass would violate
  the increment's scope.

---

## 8. Cloud request counts

| Scenario | Cloud requests | Local requests |
|---|---|---|
| Risk narrative denied | 0 | 1 |
| Risk narrative approved | 1 | 0 |
| Modal feature denied | 0 | (local fallback) |
| Chat conversation turn | 1 (chat) | 0 |
| Feature after a chat grant, denied | 0 | 1 |
| Restart, denied | 0 | 1 |
| JARVIS denied | 0 | 0 |
| JARVIS approved | 2 | 0 |
| Explicit Local | 0 | 1 |
| Provider failure | 0 completed | 0 completed |

Status-dot health probes are excluded by a payload marker; they are diagnostic, not feature
dispatch.

---

## 9. Provider/project/fallback isolation

- The feature grant binds provider + cloud provider + model + recipient list + project (and the
  operation's content). A different provider/model/endpoint/project yields a fresh prompt or
  refusal; it never widens the grant.
- `featureCloudService` re-checks the grant before every `chat`/`streamChat` and passes
  `allowedRecipients`; `FallbackCloudService` tries only a live authorized recipient and throws
  when none remain.
- A grant with no recipients is refused in `authorizeFeatureCloudDispatch`, `featureCloudService`,
  `backgroundCloudPlanningAllowed` and `cloudForRun`.
- The JARVIS run does not reuse the chat turn's grant.
- JARVIS provider/cost attribution now prefers `response.provider` (the real answerer).

---

## 10. Local-only behaviour

- Explicit Local (`aiProvider='ollama'`) raises no feature prompt and sends **0** cloud requests.
- The feature falls back to the supported local route (`ollamaService.executeChatRequest` →
  llama.cpp) and renders a local result.
- Local execution is never labelled as cloud: the JARVIS/feature attribution uses the provider
  that answered, and local requests are counted separately.
- When local inference is unavailable and cloud is not authorized, the UI shows the truthful
  failure; it does not claim success.

---

## 11. Regression results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Focused P1-02/P1-02a suites | **28/28** (`p1CloudBackgroundAuthority` 11, `p1CloudEgressConsent` 17, coverage guard) |
| JARVIS + cloud fallback suites | **88/88** (6 files, including Phase B, attempt accounting, worker reliability) |
| `localRequestOutcome.test.ts` alone | **10/10** |
| Full renderer suite (single run) | **9,117 passed / 5 failed / 25 skipped (553 files)** |
| └ unrelated pre-existing | `markdownIntegrity.test.ts` — U+000C in `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52` |
| └ known load-sensitive | `localRequestOutcome.test.ts` — 4 timeouts; **10/10 when run alone**; same class as the documented parallel-load flake |
| Changed-file ESLint | **0 errors** (42 standing `no-explicit-any`/unused warnings in the new test) |
| `sourceEncoding` + `i18nDiscipline` | **13/13** |
| `markdownIntegrity` | 1 failure, the unrelated audit doc above |

No assertion was weakened. The audit document was **not** modified or deleted to force the suite
green. A safe targeted cleanup for review: replace the single U+000C at
`RELEASE_GO_NO_GO.md:122:52` with a space or a form-feed-free separator, then re-run
`markdownIntegrity`. That file is unrelated dirty audit evidence and was deliberately left alone.

---

## 12. Independent review results

A separate fresh-context review agent performed a read-only source review and returned
**`PASS-WITH-RESIDUALS`** (no BLOCKER, no HIGH live bypass). Full record:
[`INDEPENDENT_REVIEW.md`](INDEPENDENT_REVIEW.md).

Disposition:
- Fixed: project-bound loop grant; recipient list derived from the grant; JARVIS provider/cost
  attribution; header wording; structural guard for both `cloudForRun` dispatch sites.
- Recorded with reasons: non-chat vision fail-open default (pre-existing, the named residual);
  operation-reuse project omission; representative-not-fingerprinted JARVIS payload; terminal-run
  grant retention; per-stream-start (not mid-stream) revocation; chat-path `dispatchCloudService`
  empty-recipient fallback; dead `cloudDestination` exports.

---

## 13. Documentation changes

- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` — P1-02a section; P1-02 verdict preserved as history.
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` — §45.
- `docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md` — P1-02a addendum.
- `docs/architecture-decisions/ADR-06-feature-cloud-egress-consent.md` — background paths and the
  remaining residual.
- `docs/acceptance-evidence/2026-11-04-full-system-audit/P1-02-STATUS.md` — P1-02a addendum
  (original finding preserved).
- This report + `INDEPENDENT_REVIEW.md` + `native-feature-consent-acceptance.json`.

The new P1-02a doc sections were normalised to LF to match the repository's dominant convention;
the prior uncommitted P1-02 sections in those three files were normalised with them. No source file
was mass-reformatted.

---

## 14. Remaining blockers / limitations

1. **Non-chat vision import** (`lib/visionInput.ts`, `EmailImportDialog`) keeps the documented
   user-action default and a fail-open `allowCloud` option; it is the only named coverage
   residual. Not changed in P1-02a.
2. **Artifact repair and photo cloud vision were not natively driven** in this pass (blockers
   above); both are unit-verified through the real gate.
3. **No persisted background-cloud permission exists.** A loop configured for cloud runs locally
   until a user-facing background policy is designed. This is intentional and recorded.
4. **Fallback attribution outside JARVIS** (digest, artifact repair) still uses
   `getProviderName()`; JARVIS was fixed. Pre-existing.
5. **Revocation is checked at each request start, not mid-stream**; an open stream can only be
   stopped by abort.
6. **Live provider quality is not claimed.** The native run used a deterministic fixture.
7. The installed application was not launched; the isolated build was.

---

## 15. Git/worktree status

- P1-02 + P1-02a remain **uncommitted** for final review.
- No push, tag, installer, installation or production modification.
- `git diff --check` is clean for every P1-02a source/test/doc file. Two **prior P1-02**
  test files (`artifactContentPreservation.test.ts`, `artifactRepairTargeting.test.ts`) still
  warn: they are stored CRLF at HEAD (388 CRLF lines each; `core.autocrlf=false`, no
  `.gitattributes`), and the P1-02 additions preserve that file convention. Rewriting them to LF
  would be a 300+ line whitespace-only diff of unrelated files, so they were left as-is. A safe
  targeted cleanup is a separate whitespace-only normalization (or `core.whitespace=cr-at-eol`)
  for owner review.
- New files: `featureCloudConsent.ts`, `p1CloudEgressCoverage.test.ts`,
  `p1CloudBackgroundAuthority.test.ts`, `one-atlas-feature-consent-acceptance.mjs`, this evidence
  directory.
- The unrelated dirty audit document and release archives are untouched.

---

## 16. One recommended next correction

**Close the non-chat vision egress residual** by routing `describeImagesForChat`/`EmailImportDialog`
through `featureCloudConsent` (`vision_import`), defaulting `allowCloud` to false and requiring an
explicit grant for image bytes. That removes the last named residual and makes the coverage
inventory honest end to end. It needs its own native check (the fixed-host limitation applies), so
it is a separate increment, not a silent extension of P1-02a.
