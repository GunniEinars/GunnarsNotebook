# ADR-06 - Feature-level cloud egress uses the ONE consent authority

**Status:** accepted in the development tree (2026-11-04); uncommitted; native acceptance
NOT RUN.
**Context:** P1-02 of the 2026-11-04 full-system audit.

## Decision

Every external AI dispatch that is not an Atlas chat turn goes through
`authorizeFeatureCloudDispatch` in `src/renderer/lib/featureCloudConsent.ts`. That seam
reuses the existing authority and adds no new consent store, router, executor, agent or
provider architecture:

```
buildCloudDispatchRequest
  -> authorizeCloudDispatchWithConsent
  -> getCloudServiceWithFallback({ allowedRecipients })
```

A feature may be permitted in exactly two ways:

1. **Its own interactive grant.** A foreground feature action opens the ONE existing
   consent prompt with a feature-scoped conversation id
   (`feature:<feature>:<subject>`), `trigger: 'feature_operation'`. The ONE
   `CloudConsentHost` in `Layout` renders it. It offers a PER-REQUEST grant only: a
   30-minute feature scope would be a standing permission for unrelated feature work.
2. **Operation-scoped reuse.** A sub-step of an already-authorized cloud turn (artifact
   structure repair, a `run_skill` inference) passes the turn's
   `TurnCloudAuthorization`. It is accepted only while the grant is live, only when it
   names the same project, and only when it names its recipients. It never widens to
   "whatever is configured now".

Anything else is refused with a truthful notice and sends zero requests. A headless or
background operation must not invent consent.

## Consequences

- A provider/model/endpoint selection is not consent.
- The recipient-constrained wrapper refuses a fallback provider, model or custom
  endpoint outside the grant.
- `featureCloudService()` re-checks the grant before every `chat`/`streamChat`, so
  revocation or expiry stops the remaining requests of a multi-request operation.
- An operation-scoped grant covers every request that ONE operation issues; the payload
  is not re-fingerprinted per sub-call. This is deliberate for repair, Skill retries and
  multi-document extraction.
- Cloud transmission permission remains separate from database mutation authority and
  human approval.
- A new production file that can construct a cloud service must be classified in
  `p1CloudEgressCoverage.test.ts`.

## Background paths (P1-02a)

- **Autonomous loop planning** (`lib/autonomousAgent/planningLayer.ts`) never creates a
  grant. `generatePlan` accepts an optional live authorization from its caller; with none
  (the production timer) it plans locally and logs that cloud planning was skipped. A loop
  configured for "cloud" is therefore intentionally local until a background-cloud policy
  exists. This is a deliberate, recorded capability block, not a silent provider change.
- **JARVIS** (`lib/jarvis/engine.ts`) acquires an interactive per-run feature grant
  (`feature:jarvis_workflow:<runKey>`) before creating the run, keeps it in memory only,
  and re-checks it through `featureCloudService` at every worker and synthesis dispatch.
  A restart loses the grant, so resume is refused rather than resurrecting consent. Headless
  callers fail closed. JARVIS does not reuse the chat turn's grant because the worker prompt
  set is a different (larger) payload than the chat grant authorized.
- **Not implemented:** a persisted background-cloud permission. That would be a new
  user-facing policy and needs its own design decision; none was added here.

## Vision (P1-02 final closure)

Image bytes are content and follow the same rule.

- `describeImagesForChat` is **opt-in**. Cloud image description requires
  `allowCloud === true`, a NON-EMPTY `allowedRecipients` list, and the
  recipient-constrained `cloudService` a live grant produced. With no explicit
  grant it reads with local `qwen3-vl` and sends nothing. There is no
  "the user clicked something" default.
- **Chat vision** passes the `cloudConsent` grant it already obtained through
  `featureCloudService`, so the same provider/model/endpoint binding and
  per-dispatch liveness check apply.
- **Non-chat vision import** (`EmailImportDialog`) obtains its own interactive
  `vision_import` feature grant bound to the selected project and the screenshot
  set. Denial or no grant is a local read. The separate `email_import` analysis
  request remains its own gate.
- A chat conversation grant does not authorize a `vision_import` operation
  (different feature conversation id), and the grant store is memory-only.

## Remaining residual

None within the audited application scope. `p1CloudEgressCoverage.test.ts`'s residual
list is empty and `lib/visionInput.ts` is classified `constrained-authorization`.
Fixed-host providers are never contacted by acceptance harnesses; the native evidence
uses the isolated `GUNNARS_TEST_PROVIDER` seam.

## References

- `docs/acceptance-evidence/2026-11-04-p1-02-cloud-egress/REPORT.md`
- `docs/acceptance-evidence/2026-11-04-p1-02-cloud-egress/INDEPENDENT_REVIEW.md`
- `docs/acceptance-evidence/2026-11-04-full-system-audit/P1-02-STATUS.md`
