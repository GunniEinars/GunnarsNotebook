# Offline JARVIS — Independent Review (FAIL), preserved

**Verdict: FAIL — REMEDIATION REQUIRED**

- Implementation under review: `9bd8b8c8319c8097faf003edcb8a2dd86b587755`
- Installed production at review time: `v3.79.36`
- This file preserves the review's conclusions. It is not modified by the
  remediation report and must not be read as a pass.

## Confirmed findings

1. **BLOCKER — enforce a real loopback-only network boundary.**
   The transport used string-based URL checks instead of structured parsing.
   Userinfo, query/fragment, arbitrary paths, redirects and proxy variables were
   not proven refused; a redirected POST could carry a body to another
   destination.
2. **HIGH — strengthen local runtime/model identity.**
   `buildVerified: null` counted as verified; model identity allowed substring
   and legacy matches; the chat-response model was not required to agree with
   the preflight identity.
3. **HIGH — durable offline intent must be non-downgradable.**
   A stored local run could be moved to cloud by editing `workerRuntime`;
   restart/resume did not revalidate the originating offline intent.
4. **HIGH — correct workflow goal and project authority.**
   A model-supplied `goal` or `projectId` could independently authorise a scope
   or mutation in `start_jarvis_workflow`.
5. **HIGH — evidence integrity and truthful results.**
   Bare source ids and one-word quotes were accepted; completion claims in the
   summary/contradictions/uncertainties were not scanned; uncertainties were not
   persisted; UI terminology overstated verification.
6. **MEDIUM — enforce project-scoped source collection.**
   Documents were read by id without a project-membership check; an absent
   `projectId` was treated as permission.
7. **MEDIUM — disclose source coverage and clipping.**
   No persisted coverage metadata; a five-record analysis could read as a
   complete review.
8. **MEDIUM — cancellation, timeouts and late responses.**
   Renderer abort did not stop the Rust HTTP request; a late response could be
   committed; failure classes were not cleanly distinguished.
9. **MEDIUM — resource and accounting limits.**
   Failed/timed-out attempts were not counted against the local ceiling;
   request/response bytes, message fields, evidence arrays and excerpts were not
   all bounded; measured and estimated tokens were not recorded separately.
10. **LOW — quality and UI corrections.**
    Inconsistent error-code mapping, a local run labelled "parallel", a
    hard-coded model name in the summary, surrogate-unsafe clipping, unescaped
    prompt delimiters, unbounded persisted plan fields, and an unclear
    distinction between explicit Offline JARVIS and ordinary chat routing.

The remediation and its evidence are recorded separately in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md).
