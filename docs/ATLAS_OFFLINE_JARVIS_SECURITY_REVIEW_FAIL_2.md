# Offline JARVIS - Second Independent Review (FAIL), preserved

**Verdict: FAIL - REMEDIATION REQUIRED**

- Target: the offline JARVIS development working tree (read-only local worker
  transport plus the Phase A/B control plane).
- Installed production at review time: **v3.79.36**, unchanged.
- This file preserves the second independent review's confirmed findings as
  supplied to the builder. It is not the builder's assessment and must not be
  read as a pass. The first review is preserved separately in
  [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md).

## Confirmed findings

1. **N1 - production model identity mismatch.** The real production llama.cpp
   build 10453 reports the full path
   `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` in
   `/props.model_path`, `/v1/models` and the chat response `model`. Identity
   checks must accept that exact path shape, normalise Windows/POSIX separators,
   require exact filename equality, reject traversal/encoded separators/alternate
   filenames/legacy names, require `/props.model_path` to agree with the
   configured production path, preserve strict build 10453 verification, require
   preflight/chat-response identity consistency, and never accept an arbitrary
   remote-provided basename as proof of ownership.

2. **N2 - instruction/content boundary.** The authoritative instruction must be
   separated from pasted documents, quoted text, attachments and retrieved
   source content. All action authority (document creation/editing, task
   creation, project selection, workflow action steps and mutation intent) must
   be derived only from the instruction. A 240-character prefix is not a
   security boundary. If reliable separation cannot be established, writes must
   fail closed.

3. **N3 - persisted execution steps versus the plan.** On load and before resume,
   planned step ids and executable run step ids must be exactly equal with exact
   kinds; missing, extra or duplicate steps, altered dependencies and altered
   action parameters must be rejected. An action step absent from the validated
   authoritative plan must be rejected, never reconstructed. A partially
   restored run must never be marked completed. Rejected state must be preserved.

4. **N4 - unauthenticated durable intent.** The user-message digest is not
   authentication. An unauthenticated persisted record must not acquire cloud or
   write authority merely by containing self-consistent fields. Write-capable
   cloud workflows must not automatically resume after a process restart; fresh
   explicit operator authorization and a workflow re-derived from trusted current
   input are required. A restored or edited offline-looking run must never be
   downgraded to cloud. Legacy state with missing provenance must not gain new
   privileges. Legitimate completed historical runs may be preserved as history.

5. **N5 - stored evidence revalidation.** On load and before rendering as
   reference-validated, source membership and project scope, quote length and
   word count, and actual quote presence must be checked. Findings whose source
   is missing or altered must be rejected; verified evidence counts must be
   recomputed; stored validation counters must not be trusted; local synthesis
   must be recomposed from validated findings; hand-edited local summaries and
   coverage lines must not be trusted. Uncertainty and incomplete-coverage
   indicators must remain visible.

6. **N6 - timeout versus cancellation.** A worker deadline must produce
   `local_timeout`; operator cancellation must produce `cancelled`. The real
   `createLocalWorkerTransport` wrapper must be tested with a request that never
   resolves. Failed-attempt accounting, cancellation tokens, late-response
   suppression and the rule that the shared llama-server is never terminated must
   be preserved.

7. **N7 - unread document coverage.** When document content retrieval fails, a
   placeholder must not count as supplied evidence. The unread document count
   and reason must be recorded, coverage marked PARTIAL or UNKNOWN, the user told,
   and an unread document must never be claimed as analysed. A mixed collection
   of readable, unreadable and foreign-project documents must be tested.

8. **N8 - legitimate workflow phrases.** Every advertised workflow phrase must be
   accepted, including `samhliða greiningu`,
   `analyze these documents in parallel` and
   `analyze these documents separately`, alongside the existing explicit JARVIS
   and workflow wording. The same words inside pasted/retrieved documents must
   not trigger a workflow.

9. **N9 - remaining integrity and quality corrections.** Recompute or
   conservatively bound stored usage and cost budgets; test the 16,000-token
   local run limit; bound stored steps, actions, stages and text; distinguish
   malformed responses from oversized responses; rename the UI label
   "Verified runtime" to "Matched runtime identity (server-reported)"; correct
   outdated cancellation and Rust test counts; preserve production cloud
   workflows without weakening approval or mutation authority.

The independent review's remediation expectations are recorded separately in
[`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).
