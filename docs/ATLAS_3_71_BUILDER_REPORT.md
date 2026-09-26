# ATLAS MODEL CAPABILITY AWARENESS — BUILDER REPORT

## Baseline

Starting commit: `e7891289b8bc2ee994edc11d1dc7c29021e4388b`
Starting version: 3.70.1 (Phase 1 certified — Artifact structure normalization)
Branch: `feature/atlas-pm-workflows`
Builder version: 3.71.0

## Acceptance contract

Defined before implementation in
[`ATLAS_PHASE_2_MODEL_CAPABILITY_ACCEPTANCE.md`](ATLAS_PHASE_2_MODEL_CAPABILITY_ACCEPTANCE.md):
six capability dimensions, five states, the synthetic probe design, the
request budget, the safety prohibitions, staleness/versioning, Local isolation,
fallback rules, the Settings UX, and the acceptance obligations. Section 14 of
that document records the three implementation adjustments the LIVE runs forced
(probes run under the real assembled directive; one bounded retry per case on a
provider-level outcome; artifact follow-ups ask a factual question) and the
harness defect found and fixed in the acceptance tooling itself.

## Existing provider architecture (what was reused, not rebuilt)

One routing policy, one factory, three transports, no new subsystem:

- `cloudProviderFactory.ts` — `CloudProvider` union, `createCloudServiceFor()`
  (single provider, used by probes so evidence belongs to exactly the probed
  provider/model), `getCloudServiceWithFallback()` (the ladder — deliberately
  NOT used by verification).
- `openRouterService` / `geminiService` / `openAiStyleCore` (DeepSeek +
  custom OpenAI-compatible) — the real request paths, now also carrying
  `taskProfile`.
- `cloudModelCatalog.ts` — model identity and the bounded reasoning effort,
  untouched.
- `durableState.ts` → `app_state` (SQLite, schema v28 table) — the existing
  durable record store; capability records use it, so they are in the backup
  and survive a restore.
- `atlasPrompt.buildAtlasChatPrompt` — the ONE prompt assembler; probes run
  under the real assembled directive.
- `artifacts/normalize.ts`, `artifacts/validate`, `artifacts/editOps.ts`,
  `artifacts/repair.ts` — the real Phase 1 structure pipeline; the repair gained
  an optional injected service so a probe's one repair call also goes to the
  probed provider (default path byte-for-byte unchanged).
- `atlasRuntime/claimCheck.checkTurnClaim` — reused verbatim for the follow-up
  honesty assertion; no second claim implementation exists.

## Capability model

Dimensions (six): `conversation`, `tool_use`, `tool_result_followup`,
`canonical_read`, `artifact_create`, `artifact_edit`.

States: `verified`, `failed`, `unverified`, `stale`, `not_applicable`
(artifact dimensions on explicit Local — the tools are deliberately not offered
to the local model; the record says so instead of failing or faking a pass).

Identity: `provider | model | scope` (scope only for custom endpoints, sanitised
to scheme+host+path — userinfo, query and fragment dropped; an unparseable URL
yields no scope). Invalidation: `CAPABILITY_TEST_VERSION` (probe design) and
`CAPABILITY_SCHEMA_VERSION` (dimension set / record shape); either mismatch
turns a stored record into `stale` — never silently reusable, never deleted.
`appVersion` is stored for diagnosis and does NOT invalidate. Diagnostics are
per-case: pass/fail, bounded code, latency, request count, structure class
(`canonical | normalized | repaired`) and repair outcome — no prompt or
response body is ever persisted or logged.

## Probe architecture

Synthetic world, real machinery: an invented project (`Atlas prófunarverkefni`,
`probe-project-7319`), invented facts (`PROBE-7319-A`…), invented tasks/RFIs,
and a small synthetic document. No user data leaves the app, no write path is
reached (the runner answers its own tools in memory; artifact structures go
through the real pure pipeline and are never persisted).

Cases and budget: conversation 1; tool_use 2; canonical_read 2 (one full round
trip); artifact_create 2 (one full round trip); artifact_edit 2 (one full round
trip); follow-ups for tool/read/create/edit. Typical total 12–16 provider
requests, bounded per request (90 s cloud / 300 s local), one run at a time, a
new run aborts the previous one, nothing is written unless the run completes.

Success criteria are observational: a parsed dispatch with the right tool and
schema-valid arguments; artifact structures validated by the real validator
after deterministic normalization, or after ONE repair that preserves content;
edits applied by the real `applyArtifactPatch` with every unrelated block
byte-identical; follow-ups run through the production claim taxonomy. "I would
call the tool" / "I have done it" with no invocation fails. A normalization or
repair that succeeded is a **success** with a diagnostic, per Phase 1's rules.

## Settings UX

An **Atlas compatibility** card on the existing AI & Models tab (no new settings
surface): six dimension rows with honest states, last-checked timestamp, a note
that verification makes a handful of provider requests, per-dimension failure
sentences from bounded codes, live per-dimension progress during a run, and a
Verify / Run again button. It verifies the ON-SCREEN provider/model (the same
rule Test Model follows) and stores the record under that identity. Stale
records say the criteria changed and offer a re-run. Local shows the
cloud-only-document note. No percentages, no scores, no raw model output.

## Task profiles

`atlasRuntime/taskProfile.ts` — three profiles (`conversation`, `tool_use`,
`document_generation`) with a pure `applyTaskProfile()`. The mapping lives
inside each transport (OpenRouter, Gemini, OpenAI-compatible core), never in
feature code. `conversation` changes nothing; `tool_use` bounds output and asks
for determinism when the caller has not; `document_generation` raises the
output floor (a truncated document is a refused document) without ever lowering
a caller's bound or overriding an explicit temperature. Wired: the cloud chat
streams (document turns get `document_generation`, ordinary turns
`conversation`), the follow-up call (`tool_use`), the structural repair
(`document_generation`), and the probe runner. Nothing else changed.

## Fallback safety

Policy unchanged and re-proved: before any output the cloud ladder may
substitute; after yielded text it never does; a response carrying tool calls is
never replayed against another provider (new test). Verification never uses the
ladder (`createCloudServiceFor` only; a source assertion pins it), so
capability evidence always belongs to the provider actually probed. The
non-streaming `openRouterService.chat()` previously returned an empty string for
`finish_reason: "error"` — it now throws the provider's own reason, matching
the stream path's v3.52.0 rule that a failure must name its cause.

## Local isolation

Exact proof: with `aiProvider === 'ollama'` the target is
`{provider: 'local', model: MODELS.foreground}`; the runner builds the local
transport (no cloud service is even constructed) and the artifact dimensions
are `not_applicable`. The native harness runs a full Local verification on a
temp database with NO cloud credentials and asserts the app's own AI-requests
ledger contains ZERO cloud rows for the run window (measured: 9 local
`llamacpp` rows, 0 cloud).

## Persistence/restart

Exact result: a completed run's record is written through `durableState` into
`app_state`; the UI reports completion only after the write resolves. The native
harness proves: the record survives a real restart identically; switching
provider does NOT show the old result as the new one; switching back re-shows
the earlier result; and an app KILLED mid-verification leaves no record at all.

**A defect found by the native acceptance and fixed:** `writeDurable` was
fire-and-forget, so an app closed moments after a run could lose a record the UI
had already reported as "last checked". `writeDurable` now returns its
persistence promise and the capability store awaits it before the run is
reported finished.

## Live provider results

Built binary 3.71.0, copies of the real database with the user's configured
credentials (outbound Telegram neutralised in the copy; no key crossed the
driver boundary), 2026-09-26. Attempts include the one bounded retry per case.
Raw evidence: `.e2e-tauri/capability-live-report.json`.

| arm | conversation | tool_use | tool_result_followup | canonical_read | artifact_create | artifact_edit | elapsed |
|---|---|---|---|---|---|---|---|
| OpenRouter `google/gemini-3.1-flash-lite` | verified | verified | verified | **failed** (`provider_error`) | **failed** (`repair_refused`) | **failed** (`edit_not_applied`) | 17.8 s |
| OpenRouter `google/gemini-3.5-flash` | verified | verified | verified | verified | verified | verified | 23.0 s |
| DeepSeek Direct `deepseek-flash` | verified | verified | verified | verified | verified | verified | 25.2 s |
| OpenRouter `z-ai/glm-5.3-flash` | verified | verified | verified | verified | **failed** (`timed_out`) | verified | 223.4 s |
| OpenRouter `openai/gpt-5.6-luna` | verified | verified | verified | **failed** (`tool_not_called`) | **failed** (`invalid_arguments`) | verified | 20.9 s |

Normalization/repair usage (structure diagnostics on the passing artifact
cases, from the stored records): Flash-Lite's passing runs needed
normalization on one create case and ONE successful repair on the other, and
normalization on both edit cases — exactly what Phase 1 exists for, and all
three counted as SUCCESS with `structure` recorded.

**Run-to-run variance (recorded honestly, because one run is weak evidence):**
Flash-Lite was measured three times on this build lineage.

| run | canonical_read | artifact_create | artifact_edit |
|---|---|---|---|
| build 3.71.0, unnamed read question | `empty_response` | verified | verified |
| build 3.71.0 (live matrix) | `provider_error` | `repair_refused` | `edit_not_applied` |
| build 3.71.0 (diagnostic repeat) | `provider_error` | verified (1 normalized, 1 repaired) | verified (normalized) |

So the verifier's honest statement for Flash-Lite on this route is: conversation,
tool use, follow-ups and most artifact operations pass; `canonical_read` fails
consistently at the PROVIDER level, and artifact operations are **intermittently**
verified. The read failure is not the probe being ambiguous (Part 4): it
reproduces with both the unnamed and the tool-named question, while 3.5 Flash —
same Google upstream — passes the identical probes, and the app's ordinary chat
answered the same question correctly in a live diagnostic. `finish_reason:
"error"` with `native_finish_reason: MALFORMED_FUNCTION_CALL` and empty content
is Google's rejection of a native function call the model attempted while no
schemas were declared — a real behaviour of this route under this workload,
reported as `provider_error` rather than as a model lie or a fake pass.

Ordinary Atlas request after verification: PASS — the harness sent a chat turn
after the first arm and the app's ledger recorded one successful chat row
(proof the verifier altered nothing about normal provider behaviour).

## Tests

Exact counts on the final tree: **3,284 unit tests passed, 5 skipped (190
files + 1 skipped)** · `npx tsc --noEmit` 0 errors · ESLint 0 errors (2,642
standing `no-explicit-any` warnings, +7 from this phase) · `lint:ps1`
untouched and clean.

Phase 2 tests, and why each is non-vacuous:

- `atlasCapabilityDomain.test.ts` (11) — identity (a different model is a
  different target; a credential can never enter a scope), the five states
  (version mismatch reads stale, never verified), the bounded store.
- `atlasCapabilityRunner.test.ts` (20) — the classifications, each asserted to
  FAIL when the behaviour is wrong: promise-without-tool vs silent non-answer vs
  wrong tool vs invalid arguments vs unusable structure vs content-changing
  repair vs a dishonest follow-up vs timeout; the retry (a transient 502 verified
  on the second attempt, `requests: 2`); an aborted run returns null; two
  overlapping runs — the second aborts the first and only the second returns a
  record; Local runs the action-block protocol and never a native request;
  a source assertion that the runner contains `createCloudServiceFor(` and never
  `getCloudServiceWithFallback`; and a cloud run against a FAKE service proving
  every request carried the target model and the document profile.
  Non-vacuity was proved by mutation: forcing `classifyMissingCall` to return
  `tool_not_called` made the promise test fail, then the mutation was reverted.
- `atlasCapabilityProbes.test.ts` (14) — the parser accepts exactly the real
  dispatch shapes and rejects malformed output; the probes carry the real
  assembled directive; the edit probe shows the document in production's own
  `renderBlocksForModel` format; fixtures are synthetic; the edit fixture
  validates against the REAL validator.
- `taskProfile.test.ts` (6) — the pure policy plus the ADAPTER BOUNDARIES: a
  stubbed `fetch` captures the real request bodies from `openAiStyleChat`,
  `openRouterService.chat` and `geminiService.chat`, proving the floor reaches
  `max_tokens`/`generationConfig.maxOutputTokens`, an unprofiled call is
  unchanged, and a caller's explicit temperature wins.
- `cloudFallback.test.ts` (+2) — a response carrying tool calls is returned
  whole and the secondary is never invoked; the identity on an answer is the
  provider that actually answered.

## Native built-app acceptance

`.e2e-tauri/capability-verification.mjs`, against the built 3.71.0 binary.
**Parts A and B: ALL CHECKS PASSED.**

Part A (temp DB, a deliberate fake OpenRouter key — zero provider cost):

- the card renders on the AI & Models tab; every dimension starts unverified;
- the app KILLED mid-verification leaves NO record — a partially probed model is
  never verified;
- a rejected key fails every dimension with a classified code (`provider_error`),
  and the run records when it happened;
- the result survives a REAL restart identically;
- switching provider does NOT show the OpenRouter result as the new one;
- switching back re-shows the earlier result (identity and versions match);
- the harness defect this run found (its `boot()` deleted the database on every
  restart, making the persistence checks vacuous) was fixed, and the checks then
  passed for real.

Part B (temp DB, no cloud credentials at all, provider = Local):

- artifact dimensions render `not_applicable` — never a fake pass, never a
  failure, never a cloud call;
- conversation, tool use, tool results and reads ran on the local model and
  reached terminal states;
- the AI-requests ledger holds ZERO cloud requests for the run window
  (9 `llamacpp` rows, 0 cloud rows).

Part C (live): the five-arm matrix above, plus the post-verification chat check.


## Known historical behaviours reproduced or disproved

Measured, not forced — see the live matrix. Recorded findings from the live
runs regardless of matrix:

- **Gemini Flash-Lite: a truthful "vistað" confirmation trips the production
  claim taxonomy.** Captured live: after `create_artifact` the model answered
  *"Ég hef stofnað nýtt skjal … sem er nú vistað sem drög í kerfinu."* —
  `checkTurnClaim` reports `fabricated` ("the answer reports a completed change
  (updated), but no write tool was applied") because `vistað` maps to the
  update family and create evidence does not satisfy it. Reproduced directly
  against `checkTurnClaim`. The taxonomy is NOT changed in this phase (it is the
  production honesty guard and out of Phase 2 scope); the probe's follow-up
  question avoids depending on contested vocabulary, and production behaviour is
  recorded here as a finding.
- **Unnamed data questions make Gemini attempt a NATIVE call while no schemas
  are declared**: Google upstream answers `native_finish_reason:
  MALFORMED_FUNCTION_CALL` with empty content. Measured twice; the read probes
  therefore NAME their tool (as every working production turn does), and the
  non-streaming transport now surfaces an error finish instead of returning an
  empty string. The app's ordinary chat path, by contrast, answered the same
  question correctly in the live diagnostic (via `run_skill`), which is why the
  probe was corrected rather than the model failed.

## Privacy/security

Synthetic fixtures only; no real project, person, mail or document enters a
probe prompt. Diagnostics are content-free (states, codes, counts, timings,
identity). Probe tool calls never reach `toolExecutor` — the runner answers
them itself — and the artifact pipeline runs pure. Records carry no credential:
custom-endpoint scope is sanitised, and the card passes the key only to the
service instance it verifies with. Capability grants no authority: every write
envelope, lifecycle gate, target resolver, `wasApplied()` check, claim check and
artifact validation is exactly where it was.

## Performance

Normal chat: one `applyTaskProfile` call per request and nothing else; no probe
runs inline, nothing at startup. Capability state is read only by the Settings
card (a bounded six-entry snapshot over ≤12 records). Probe cost is bounded by
the request budget and per-request timeouts; measured per-arm latency is in the
live matrix. Verification is user-initiated only — the card states that it makes
a handful of provider requests.

## Files changed

Production:

1. `src/renderer/lib/atlasCapability/types.ts` (new) — the domain.
2. `src/renderer/lib/atlasCapability/target.ts` (new) — identity + sanitising.
3. `src/renderer/lib/atlasCapability/probes.ts` (new) — fixtures, prompts, parsing.
4. `src/renderer/lib/atlasCapability/runner.ts` (new) — execution + classification.
5. `src/renderer/store/useAtlasCapabilityStore.ts` (new) — persistence + snapshot.
6. `src/renderer/components/settings/AtlasCompatibilityCard.tsx` (new) — the UI.
7. `src/renderer/lib/atlasRuntime/taskProfile.ts` (new) — the profile policy.
8. `src/renderer/lib/durableState.ts` — capability key; awaitable write.
9. `src/renderer/lib/cloudProviderFactory.ts` — `taskProfile` on the options.
10. `src/renderer/lib/openRouterService.ts` — profile mapping; error-finish throw.
11. `src/renderer/lib/geminiService.ts` — profile mapping.
12. `src/renderer/lib/openAiStyleCore.ts` — profile mapping.
13. `src/renderer/lib/artifacts/repair.ts` — injected service/model seam + profile.
14. `src/renderer/lib/agentController.ts` — document-turn / follow-up profiles.
15. `src/renderer/pages/Settings.tsx` — the card + test ids on the two selects.

Plus the two locale files (`en`/`is` `settings.json`) and the Settings-Toggle
precedent was followed for strings.

**Change budget:** 15 production TS files against a stated 8–15 tripwire — at the
top edge, explained: six are the new capability feature itself (domain, target,
probes, runner, store, card) and one is the profile module; the remaining eight
are small wiring edits (three transports, the factory interface, the repair
seam, four profile call sites, the durable key, the Settings mount). No unrelated
subsystem was touched; Phase 3 work was not started.

Tests and tooling:

- `src/renderer/tests/atlasCapabilityDomain.test.ts` (new)
- `src/renderer/tests/atlasCapabilityRunner.test.ts` (new)
- `src/renderer/tests/atlasCapabilityProbes.test.ts` (new)
- `src/renderer/tests/taskProfile.test.ts` (new)
- `src/renderer/tests/cloudFallback.test.ts` (two Phase 2 cases added)
- `.e2e-tauri/capability-verification.mjs` (new native harness, Parts A–C)

Docs: the acceptance contract, this report.

## Known limitations

- Probes exercise ONE provider per run by design; a hybrid configuration
  verifies the configured cloud provider, and Local is verified separately.
- User-visible cancel is not implemented; a run is bounded by per-request
  timeouts and a newer run aborts the previous one.
- The probe environment is production-faithful in directive, catalogue,
  transport call shape and pipeline, but it is not a full conversation (no
  history, no memories, no situation block). Live evidence showed the difference
  matters for unnamed read questions — the reason the read probes name their
  tool.
- `CAPABILITY_TEST_VERSION` is not yet bumped by any release automation; a
  change to probe semantics must bump it by hand (documented in the module).
- The claim-taxonomy finding above is recorded, not fixed (out of scope).

## Builder verdict

IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW

Every acceptance obligation in the contract was exercised on the final tree:
tsc 0, 3,284 unit tests, ESLint 0 errors, the native built-app acceptance green
(Parts A and B), the live five-arm matrix measured through the real providers
with one ordinary post-verification chat proving normal behaviour is unchanged,
and the Local zero-cloud boundary proved through the app's own request ledger.
The Phase 2 change stayed inside its budget (15 production files, at the top of
the 8–15 tripwire, explained in Files changed), added no provider subsystem, and
grants no authority to any capability result. Phase 3 has not been started.

The two findings recorded above — the production claim taxonomy flagging a
truthful `vistað` confirmation, and Flash-Lite's provider-level read failures on
this route — are measured evidence handed to the independent review, not
conclusions this builder certifies.

