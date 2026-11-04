# P1-02a — independent source review

**Reviewer:** a separate fresh-context review agent (no shared task context), source inspection only.
**Verdict returned:** `PASS-WITH-RESIDUALS`.
**Native/live verification by the reviewer:** none claimed.

The reviewer was asked to falsify the P1-02a claims: an unclassified provider path, a JARVIS
gate bypass available to an ordinary caller, a loop cloud dispatch with no authorization, a
fallback recipient outside the grant, a vacuous regression test, an unintended write, or a
false completion/attribution claim.

## Confirmed findings and disposition

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | MEDIUM | `visionInput.ts` / `EmailImportDialog` have a fail-open `allowCloud` default on a non-chat image path; pre-existing and already the named `visionInput` residual. | **Recorded, not changed.** P1-02a scope is the loop + JARVIS. The file remains the one named residual in the coverage guard. |
| 2 | MEDIUM | JARVIS recorded the configured PRIMARY provider/cost after an authorized fallback, not the provider that answered. | **Fixed.** `jarvis/transport.ts` and `jarvis/engine.ts` now prefer `response.provider` (the fallback wrapper's real answerer) and only fall back to `getProviderName()`. Routing was already truthful; the label/cost is now truthful too. |
| 3 | MEDIUM | `backgroundCloudPlanningAllowed` did not compare the grant's project with the observation's project. Not reachable today (the loop passes no grant). | **Fixed.** The helper now accepts the observation project and refuses a mismatch; a test covers it. |
| 4 | MEDIUM | The feature-gate header claimed a feature "never inherits a chat conversation grant", while the operation-scoped reuse path accepts the enclosing turn's grant. | **Fixed (comment).** The header now distinguishes the feature's OWN grant from the deliberate same-turn sub-step reuse. |
| 5 | MEDIUM | Regression-net gaps: no worker/synthesis success test through `cloudForRun`; the no-recipients case was not exercised; the coverage guard is textual. | **Partially fixed.** A structural guard asserts both dispatch sites resolve through `cloudForRun`; the project-mismatch case is tested. The remaining textual/file-level limits are recorded below. |
| 6 | LOW | Operation reuse skips the project check when `input.projectId` is undefined. | **Recorded.** Every current caller passes an explicit project or `null`; fail-closed tightening would change callers outside this increment. |
| 7 | LOW | `featureCloudService` pinned `gate.recipients` rather than the grant's own recipients. | **Fixed.** The authorization's recipient list now wins, and an empty list refuses. |
| 8 | LOW | The JARVIS consent content is representative, not a per-worker payload fingerprint. | **Documented.** The input type now says so; liveness + recipient scope are re-checked per dispatch. |
| 9 | LOW | A terminal run keeps its in-memory grant until TTL/prune. | **Accepted.** No dispatch path for a terminal run; the map is bounded by `maxRunsKept`. |
| 10 | LOW | Grant revocation is re-checked at each stream START, not mid-stream. | **Recorded.** The wrapper cannot abort an already-open provider stream; `signal` abort remains the caller's path. |
| 11 | LOW | `agentController.dispatchCloudService` falls back to the unconstrained service when an authorization has no recipients. | **Recorded.** All app-minted grants carry recipients; this is a pre-existing fail-open shape on the chat path, outside P1-02a's two background files. |
| 12 | LOW | `cloudDestination` exports two unused helpers. | **Recorded.** Dead code, not reachable. |

## Answers to the security questions (reviewer's summary)

- **Production JARVIS bypass:** none found. The singleton is `new JarvisEngine()` (no injected
  `cloud`), so `cloudInjected === false`, the real gate runs, and every worker/synthesis resolves
  through `cloudForRun`. The only bypass is the explicit DI seam (`cloud` injected), used by tests
  and the qualification harness, never by a production importer.
- **Loop cloud dispatch:** none. `AutonomousAgent` calls `generatePlan` with no authorization; the
  gate is false and `planViaLocal` runs. `planViaCloud` is not exported and has no other caller.
- **Grant checked before the run:** yes. A refusal throws before `runs.set`, before the grant is
  stored and before any checkpoint; no partial durable run.
- **Restart:** grants live only in module memory; `JarvisRun` has no authorization member and the
  serializer persists run objects only. A restart empties the map, and `resume` refuses before the
  `reauthorize` flag can be cleared.
- **Fallback recipients:** both background paths build `featureCloudService` from the grant; the
  fallback wrapper filters each attempt to a live authorized recipient and throws when none remain.
- **Writes/completion:** no new write path and no new success text. The only writes remain the
  existing `toolExecutor` actions under the existing authority/approval gates.

## Residual risks the reviewer could not rule out from source alone

1. The non-chat vision path's fail-open default under the isolated test-provider override (pre-existing).
2. Fallback attribution outside JARVIS (digest/repair) still uses `getProviderName()`; JARVIS was fixed
   in this increment.
3. The loop's cloud-planning branch is production-dead but retained for a future authorized caller;
   a future caller must pass a project-matched grant (now enforced by the helper).
4. The coverage guard is a file-level textual inventory, not a network proxy; provider transports
   (`openRouterService`, `geminiService`, `openAiStyleCore`) are not themselves classified.
5. A revoked/expired grant does not abort an already-open stream.
6. The reviewer did not run tests, native acceptance or a live provider exchange.

## Conclusion

`PASS-WITH-RESIDUALS`. No BLOCKER or HIGH live bypass was found. The MEDIUM findings were either
fixed in this increment (2, 3, 4, 7, part of 5) or recorded with a reason (1, 6, 8-12). This is a
source review, not a certification and not a substitute for the native acceptance recorded in
`REPORT.md`.
