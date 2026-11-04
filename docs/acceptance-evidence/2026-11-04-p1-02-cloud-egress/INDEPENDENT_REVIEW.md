# P1-02 - independent source-and-test review

**Reviewer:** a separate review agent (no shared task context), source inspection only.
**Verdict returned:** `PASS-WITH-RESIDUALS`.
**Native/live verification:** none claimed.

The reviewer was asked to falsify the implementation: find a feature dispatch with no
grant, a reuse that crosses project/feature/payload boundaries, a fallback outside the
grant, a weakened guard, or an unclassified egress path.

## Confirmed findings and disposition

| # | Finding | Severity | Disposition |
|---|---|---|---|
| F1 | `autonomousAgent/planningLayer.ts` and `jarvis/engine.ts` still transmit with no consent grant. | Medium | **Open by design.** Both remain named residuals; the verdict is PARTIAL. The product decision (explicit background-cloud permission vs force-local) is not made in this increment. |
| F2 | `routedChat.ts` was classified dead, but `rendererToolBridge.ts` registers a live listener that calls it. | Medium | **Fixed.** `routedChat` now calls `authorizeFeatureCloudDispatch` as a headless feature; without a live grant it fails closed into local. Reclassified `feature-gate` in the coverage inventory. |
| F3 | One grant covered a multi-request pipeline and was not re-checked; revocation/expiry mid-operation did not stop later requests. | Low-Medium | **Fixed.** `featureCloudService()` now re-checks `isTurnCloudAuthorizationActive` before EVERY `chat`/`streamChat`, so the remaining requests stop. Covered by a new revocation-mid-operation test. The report states that an operation-scoped grant covers every request that operation issues (this is intentional for repair/skills/multi-doc) and that the payload is not re-fingerprinted per sub-call. |
| F4 | The repair `service` injection seam is reachable from Settings -> Atlas Compatibility with synthetic probes. | Low | **Accepted, documented.** No project data is sent (synthetic capability fixtures). Production `toolExecutor` passes only `authorization`/`projectId`; the seam is the qualification harness. |
| F5 | Double-encoded Icelandic in five test fixtures and one new comment. | Low | **Fixed.** Restored the original UTF-8 strings and made the new comment ASCII. Verified no `BÃ`/`â€` remains in the changed fixtures except the intentional mojibake assertion. |
| F6 | Coverage regex omitted `getCloudServiceSync`; scan roots omitted `store`, `hooks`, `directives`, `experiments`, `types`. | Low | **Fixed.** Regex and roots extended. |
| F7 | The global host may be unclickable while a Radix modal is open (`pointer-events: none` on body). | Suspected functional | **Mitigated.** The host wrapper now sets `pointer-events-auto`. Not verified in a running app (native acceptance NOT RUN). |
| F8 | Feature dialogs throw instead of falling back to local on "Keep local". | Functional | **Accepted.** The refusal is truthful and sends zero requests; the local fallback exists in photo/scaffold/catch-up/Gantt/risk/report paths, not in the four paste dialogs. Documented as a UX inconsistency, not an egress defect. |

## Suspected gaps and disposition

- **Reuse checked before explicit Local** - Fixed: `isLocalOnly()` is now checked first.
- **Missing `recipients` widened to all configured recipients** - Fixed: a grant with no recipients is refused.
- **Unused `FeatureCloudFeature` values advertised coverage** - Fixed: removed `artifact_repair`, `vision_import`, `jarvis_worker`; `routed_chat` added and used.
- **Duplicate prompt on a Skill retry** - Accepted UX; no bypass.
- **`isLocalOnly` ignores the isolated test-provider override** - Not changed; isolated test instances should be revisited with the native harness.

## Residual list completeness

The reviewer agreed the three named residuals are real but required the `routedChat`
correction, which was applied. The final residual set is:

1. `lib/autonomousAgent/planningLayer.ts` - background cloud planning, no consent grant.
2. `lib/jarvis/engine.ts` - cloud workers, no turn cloud grant.
3. `lib/visionInput.ts` - non-chat explicit import surfaces keep the documented
   user-action default.

No other production file with a factory call is unclassified
(`p1CloudEgressCoverage.test.ts`).

## Guard/authority integrity

The reviewer confirmed that no write-authority, mutation-envelope, human-approval or
project-lifecycle code was changed, that existing tests were strengthened (real grants
minted through the production store), and that three suites deliberately mock the gate
to isolate unrelated behaviour, with comments saying so.

## Conclusion

`PASS-WITH-RESIDUALS`. This is not a certification and not a native acceptance. The
increment remains `P1-02 PARTIAL - REMAINING EGRESS GAPS` because of the named
background paths and the absence of native request-count evidence.
