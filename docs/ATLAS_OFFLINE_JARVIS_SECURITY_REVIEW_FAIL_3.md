# Offline JARVIS — third independent security review

**Verdict: FAIL — REMEDIATION REQUIRED.**

> This file preserves the verdict, the confirmed BLOCKER, and the finding
> statements supplied to the builder for the fourth-gate remediation. It is not
> a reconstruction of any detail that was not supplied. The earlier reports are
> preserved in
> [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md)
> and
> [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).

## Verdict

FAIL — REMEDIATION REQUIRED.

The original network and model identity findings are fixed, but a new BLOCKER
was confirmed:

> Untrusted Notebook document content can hijack the application's
> `User request:` marker, become the authoritative user instruction, and
> authorize `create_task` or `create_artifact` without a human approval card.

The review required this blocker and the confirmed stored-state
truthfulness/integrity defects to be resolved without rebuilding the Offline
JARVIS architecture, and required installed production v3.79.36 to remain
unchanged.

## Confirmed findings

| ID | Finding |
|---|---|
| **P0** | Notebook document content can provide the `User request:` / `JARVIS:` text that the application treats as the authoritative user instruction, authorising `create_task` / `create_artifact` without human approval. |
| **P0** | The same prompt-authority failure must be audited at every parallel entry point (Global Atlas, Notebook Atlas, document Q&A, CatchUp, `start_jarvis_workflow`, chat-to-tool dispatch, workflow resume/retry, other JARVIS entry points), not patched in `EnhancedChatPanel` alone. |
| **M1** | Restored cloud synthesis is not checked for completion claims. A completed run without a valid synthesis can remain falsely completed and render unsupported assertions. |
| **M2** | Restored write attribution trusts editable `app_state` fields (`approvalRequestedAt`, `approvalTargetRevisionId`, an existing publication, an existing artifact). A crafted record can be credited as an applied write. Approval deletion failures are not handled truthfully. |
| **M3** | Usage recomputation double-counts stored totals with summed step usage; malformed or negative step values can reduce a consumed budget; repeated restore inflates usage; a restored run can reset local call/token ceilings. |
| **M4** | `run.projectId`, `plan.projectId`, trusted project context and source scope are not required to agree before content is sent to cloud or local workers. A cross-project source can reach a provider even though findings would later be rejected. |

## Required regression probes

The review named probes **A** and **H** for restored synthesis truthfulness and
probes **B** and **C** for usage accounting, plus the real Notebook prompt
shape for the P0 BLOCKER. The remediation reproduces all of them in
[`src/renderer/tests/jarvisFourthGateRemediation.test.ts`](../src/renderer/tests/jarvisFourthGateRemediation.test.ts).

## What this report does NOT claim

- No independent review PASS.
- No installer build, installation, first launch or Git push.
- No native or live-provider run for this remediation pass.
- Installed production remains **v3.79.36**.
