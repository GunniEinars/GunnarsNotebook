# Offline JARVIS — P0/P1 Security Remediation

**Status:** P0/P1 remediation and the later third-gate remediation are implemented
in the development tree. **Not installed, not launched, not pushed.**
Installed production remains **v3.79.36** and was not modified.

- Implementation under the first review: `9bd8b8c8319c8097faf003edcb8a2dd86b587755`
- First independent review verdict: **FAIL — REMEDIATION REQUIRED** (preserved below)
- Second independent review verdict: **FAIL — REMEDIATION REQUIRED** (N1–N9),
  preserved in [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md)
- Third-gate remediation matrix and evidence:
  [`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md)
- This document is the builder's remediation report, not an independent review.
  It does not claim PASS.

---

## 1. Original FAIL review (preserved, not rewritten)

The independent review returned `FAIL — REMEDIATION REQUIRED` and confirmed one
BLOCKER, four HIGH and four MEDIUM findings, plus LOW quality/UI corrections:

1. **BLOCKER — loopback-only network boundary.** String-based URL checks; no
   structured parsing; redirects/proxy variables could carry content off
   loopback; userinfo/query/path/port not rejected; no request-body bound.
2. **HIGH — local runtime/model identity.** `buildVerified: null` counted as
   verified; legacy/substring model matches; chat-response identity not required
   to agree with preflight.
3. **HIGH — durable offline intent.** A stored local run could be downgraded to
   cloud by editing `workerRuntime`; resume/restart did not revalidate intent.
4. **HIGH — workflow goal/project authority.** `start_jarvis_workflow` accepted a
   model-supplied `goal` and `projectId` as independent authority.
5. **HIGH — evidence integrity.** Bare source ids and one-word quotes passed;
   completion claims in summary/contradictions/uncertainties were not scanned;
   uncertainties were not persisted; terminology overstated verification.
6. **MEDIUM — project-scoped source collection.** Document content was read by
   id with no project-membership check; absent `projectId` was treated as
   permission.
7. **MEDIUM — source coverage disclosure.** No persisted coverage metadata;
   partial analyses could read as complete.
8. **MEDIUM — cancellation/timeouts/late responses.** TS abort did not stop the
   Rust HTTP request; late responses could be committed; cancellation, timeout,
   transport and parse failures were not cleanly separated.
9. **MEDIUM — resource/accounting limits.** Failed/timed-out attempts were not
   counted against the local ceiling; request/response bytes, message fields,
   evidence arrays and source excerpts were not all bounded; measured vs
   estimated tokens were not recorded separately.
10. **LOW — quality/UI.** Inconsistent error-code mapping, local mode labelled
    "parallel", hard-coded model name in the summary, surrogate-unsafe clipping,
    unescaped prompt delimiters, unbounded persisted plan fields, and unclear
    distinction between explicit Offline JARVIS and ordinary chat routing.

The rest of this document maps each finding to the remediation.

---

## 2. Remediation matrix

| # | Severity | Finding | Changed source | Adversarial regression tests | Evidence | Remaining caveat |
|---|---|---|---|---|---|---|
| 1 | BLOCKER | Loopback-only network boundary | `src-tauri/src/commands/jarvis_local.rs` (`validate_local_endpoint`, `ValidatedEndpoint`, `local_client`, `read_bounded_body`, request registry) | Rust `endpoint_is_structurally_loopback_only`, `redirect_is_not_followed_and_the_body_is_not_forwarded`, `permanent_redirect_308_is_also_not_followed`, `proxy_environment_does_not_route_loopback_content`, `oversized_response_body_is_refused` | Structured `reqwest::Url` parse; HTTP only; exact `127.0.0.1`/`[::1]` or `localhost` normalised to `127.0.0.1`; no userinfo/query/fragment/path; configured port enforced; `redirect(Policy::none())`; `no_proxy()`; bounded body; all requests built from the validated origin | `/props` and `/v1/models` remain self-reported. No cryptographic server authentication is claimed. |
| 2 | HIGH | Runtime/model identity | `jarvis_local.rs` (`EXPECTED_LOCAL_MODEL_ALIAS/FILE`, exact `model_id_matches`, `build_identity`, `accepted`, response-model agreement); `src/renderer/lib/jarvis/transport.ts` (`localIdentityAccepted`, `localModelIdMatches`); `engine.ts` (`localPreflightOk`) | Rust `expected_model_identity_is_exact_and_pinned`, `build_identity_is_reported_honestly_and_null_is_refused`, `legacy_model_is_refused_before_any_content_is_sent`, `missing_build_is_refused_before_any_content_is_sent`, `chat_response_model_mismatch_is_refused`; TS `refuses a null build at the transport preflight`, `refuses a chat response whose model does not agree…`, `never accepts a model-name substring…` | Pinned `qwen3.5:4b` / `Qwen3.5-4B-Q4_K_M.gguf`; exact matching only; `buildVerified === true` required; preflight + chat response must agree; `identityConsistent` required | The production build must expose a build string through `/props`. If build 10453 does not, offline JARVIS refuses (fail closed). This is a live-acceptance compatibility gate, not a code relaxation. |
| 3 | HIGH | Durable offline intent | `types.ts` (`JarvisRuntimeIntent`); `plan.ts` (`digestUserMessage`, `runtimeIntegrityIssue`); `store.ts` (load-time integrity, fail closed); `engine.ts` (`start` persists intent; `resume`/`drive`/every worker revalidate) | `jarvisOfflineSecurity.test.ts` durable-intent block: runtime flip, all-fields flip, missing intent, changed goal, conflicting declarations, corrupted state, unavailable local resume | Any local marker (including the goal's offline wording) forces the local runtime; conflicting/missing intent fails the run; cloud is never consulted on a local failure | `app_state` is user-editable and has no run-bound key. The digest detects flips/partial edits, not a full rewrite by a person with file access. This is documented as consistency, not tamper-proof authentication. |
| 4 | HIGH | Goal/project authority | `src/renderer/lib/jarvis/toolAuthority.ts` (new pure authority decision); `index.ts` uses it; `plan.ts` (`isJarvisWorkflowRequest` instruction-lead rule); `engine.ts` derives plan/offline/project from the authoritative user message and rejects added write intentions | `jarvisOfflineSecurity.test.ts` tool-authority block (7 cases, including a JARVIS marker buried in pasted text) | The user's own turn must carry an explicit JARVIS marker in its first 240 characters; a model goal cannot add a document/task write; a model project cannot create a scope or conflict with the app-resolved project; offline is decided from the user's words | Direct chat (`startJarvisFromChat`) supplies the same authoritative message. A compound request that genuinely asks for both remains allowed. A user who puts the marker after a long lead must restate it in the lead. |
| 5 | HIGH | Evidence integrity and truthful results | `worker.ts` (quote required and meaningful, caps, completion scan of every model field, uncertainty sanitisation, prompt escaping); `synthesis.ts` (synthesis completion refusal, `Reference-validated (model-authored)`, uncertainties); `types.ts` (`JarvisStep.uncertainties`); UI panel | `jarvisOfflineSecurity.test.ts` evidence block: bare id, one-word quote, quote absent, valid quote, bounds, fabricated summary, state-vs-claim, synthesis claim, terminology | No evidence ref without a quote; ≥12 chars and ≥3 words; quote present in the supplied text; completion claims withheld from claims/summary/uncertainties/contradictions; worker uncertainties persisted; local output labels presence, not entailment | Quote matching proves textual presence, not semantic entailment. The UI and synthesis say so explicitly. |
| 6 | MEDIUM | Project-scoped source collection | `engine.ts` (`allowedDocumentIds`, `collectSources`) | `jarvisOfflineSecurity.test.ts` source-scope block: foreign document refused, no-project document refused; real collector path exercised through the engine | Document ids must be members of a knowledge base linked to the resolved project; absent project refuses document text; content is never read before membership resolves | Membership is derived from `project_knowledge_bases` + `knowledge_base_documents`, the application's canonical link. A document in no linked notebook is refused. |
| 7 | MEDIUM | Coverage disclosure | `types.ts` (`JarvisSourceCoverage`); `engine.ts` (`computeCoverage`); `synthesis.ts`; `store.ts`; UI panel | `jarvisOfflineSecurity.test.ts` coverage test (66 relevant, 40 retrieved, ≤5 supplied, PARTIAL); UI `data-jarvis-coverage` | Coverage persisted on the run; reports potentially relevant, retrieved, supplied, omitted, collector/per-worker caps, clipping limit, partial flag, and UNKNOWN + reason when a register could not be read | The collector cap (40) and per-worker local cap (5) are reported. Upstream commands return their full row set today; if that changes, `unknownReason` is the fail-safe path. |
| 8 | MEDIUM | Cancellation/timeouts/late responses | `jarvis_local.rs` (`jarvis_local_worker_cancel`, request registry, polled cancellation, distinct `cancelled`/`local_timeout`/`local_http_error`); `transport.ts` (request id + cancel invoke); `engine.ts` (post-await liveness, synthesis liveness) | Rust `cancellation_stops_the_client_request`, timeout/http tests; TS real-wrapper abort test, late-response test | Cancelling flips the Rust flag; the waiting future is dropped, aborting the client request; a late response is never committed; cancelled/timeout/transport/parse are distinct codes | The shared llama-server is never killed or restarted. Dropping the client request stops the client; the server may finish the slot it already accepted. |
| 9 | MEDIUM | Resource/accounting limits | `types.ts` (`JARVIS_LIMITS`); `engine.ts` (attempt counter persisted before each local call, conservative 3-char/token estimate, measured vs estimated usage); `worker.ts` (caps); `jarvis_local.rs` (message fields, 300 kB request, 2 MiB response, 4,096 tokens) | TS attempt-count and persisted-ceiling tests; Rust oversized request/response/field tests | Attempts (including failures/timeouts) are counted and checkpointed; repeated resume cannot bypass the ceiling; request/response bytes, messages, findings, evidence, quotes capped; measured provider tokens and estimates recorded separately | The token estimate is deliberately conservative and is not a tokenizer. It is labelled as an estimate; measured counts are recorded separately. |
| 10 | LOW | Quality/UI | `transport.ts` (`mapJarvisTransportErrorCode`, `endpoint_*` codes); `plan.ts` (local mode forced sequential); `synthesis.ts`/UI (actual verified identity); `worker.ts` (`clipPromptText`, escaped delimiters); `store.ts`/`plan.ts` (plan bounds); UI label "explicit offline · read-only · sequential" | TS error-code mapping, identity label, delimiter escaping, surrogate-safe clipping, plan-bound tests | Codes map one-to-one; local never claims parallel; summary names the verified model/build; clipping is code-point safe; delimiters are escaped; persisted plan fields are bounded; explicit Offline JARVIS is distinct from ordinary chat | Ordinary chat routing is unchanged. No global offline mode was introduced. |

---

## 3. Source changes

- `src-tauri/src/commands/jarvis_local.rs` — structured endpoint validation,
  no redirects/proxies, pinned model identity, build-null refusal, response
  identity agreement, cancellation registry, bounded request/response, new
  error codes, 19 Rust tests.
- `src-tauri/src/llama_server_manager.rs` — `owned_child_pid()` lifecycle
  signal (not authentication).
- `src-tauri/src/main.rs` — registers `jarvis_local_worker_cancel`.
- `src/renderer/lib/jarvis/types.ts` — runtime intent, coverage, usage
  attempts/estimates, step uncertainties, pinned model constants, hard bounds.
- `src/renderer/lib/jarvis/plan.ts` — digest, runtime integrity, local
  sequential mode, persisted-plan bounds.
- `src/renderer/lib/jarvis/store.ts` — fail-closed load-time intent validation,
  bounded persisted structures, coverage normalisation.
- `src/renderer/lib/jarvis/engine.ts` — authoritative user message, project
  resolution/conflict refusal, offline intent persistence, per-worker integrity
  and preflight, project-scoped document collection, coverage, attempt
  accounting, late-response suppression, identity/uncertainty summary.
- `src/renderer/lib/jarvis/worker.ts` — evidence requirements, caps,
  completion scans, uncertainty persistence, prompt escaping, code-point-safe
  clipping.
- `src/renderer/lib/jarvis/transport.ts` — pinned identity checks, request-id
  cancellation, error-code mapping, pre-send bounds.
- `src/renderer/lib/jarvis/toolAuthority.ts` — new pure tool-authority decision.
- `src/renderer/lib/jarvis/index.ts` — uses the authority decision.
- `src/renderer/lib/agentController.ts` — passes the authoritative user message.
- `src/renderer/components/ai/JarvisWorkflowPanel.tsx` — truthful terminology,
  coverage, verified identity, attempts/estimates, explicit offline label.
- Tests: `src/renderer/tests/jarvisOfflineSecurity.test.ts` (new, 39 cases),
  `jarvisLocalTransport.test.ts`, `jarvisPhaseB.test.ts` fixtures updated for the
  project-membership policy.

---

## 4. Test and evidence status

| Gate | Status |
|---|---|
| `npx tsc --noEmit` | PASS (0 errors) |
| JARVIS targeted suites (`jarvisOfflineSecurity`, `jarvisLocalTransport`, `jarvisWorkerReliability`, `jarvisPhaseB`) | PASS (97 tests: 39 + 17 + 16 + 25) |
| Rust `commands::jarvis_local::tests` | PASS (20 tests, `--test-threads=1`) |
| Full renderer unit suite (`npx vitest run`) | PASS — 423 files passed / 15 skipped; **7,350 tests passed / 22 skipped / 0 failed** |
| Full Rust suite (`cargo test -- --skip export_bindings --test-threads=1`) | PASS — **568 passed / 0 failed / 10 ignored / 59 filtered out** |
| Playbook quarantine / approval suites | PASS as part of the full renderer suite |
| Autonomy / mutation-authority suites | PASS as part of the full renderer suite |
| ESLint (`npm run lint`) | 0 errors (4,225 standing warnings) |
| `npm run lint:ps1` | 19 scripts parse clean and are encoding-safe |
| Native acceptance on a built binary | **NOT RUN** (no installer/build/launch authorized) |
| Live production llama.cpp `/props` build identity | **NOT OBSERVED** in this environment (production server was not started) |
| Installed / first launch | **NOT DONE** (v3.79.36 preserved) |

---

## 5. Security decisions and known limitations

1. **Self-reported identity is configuration agreement, not authentication.**
   `/props` and `/v1/models` are what the server says about itself. The boundary
   is the validated loopback origin plus exact identity/build agreement, not a
   cryptographic attestation.
2. **`app_state` is not authenticated.** `runtimeIntent` and its digest make a
   flipped or partially edited run fail closed, and any local marker keeps the
   run local. A person who rewrites the entire record (goal, intent, digest) can
   still produce a self-consistent cloud record; no run-bound key exists in the
   current store. This limitation is explicit, not papered over.
3. **Cancellation is client-side.** It aborts the HTTP request and discards the
   response. The shared llama-server is never killed or restarted, so a slot it
   already accepted may finish server-side.
4. **Quote presence is not entailment.** "Reference-validated — model-authored"
   means the quoted text exists in the supplied source; it does not mean the
   model's interpretation is true.
5. **Coverage is bounded.** The collector cap (40) and local per-worker cap (5)
   are reported. A run that could not establish the full relevant count says
   UNKNOWN rather than claiming completeness.
6. **Build metadata is a live gate.** If production build 10453 does not expose
   a build string via `/props`, the offline path refuses. That is the required
   fail-closed direction; native acceptance must observe the real `/props`.

---

## 6. Commit identity

Local commits (no push):

- `bafb380` — Rust loopback boundary, identity, cancellation, limits.
- `4686573` — renderer runtime intent, authority, evidence, coverage.
- `fe37db3` — adversarial tests and Phase B fixture updates.
- `65b0ae5` — remediation record, preserved FAIL review and documentation updates.
- `da4bc87` — instruction-lead marker rule, pasted-document test and count updates.

## 7. Preserved evidence and restrictions honoured

- Installed **v3.79.36** was not modified, launched, rebuilt or reinstalled.
- No installer was built.
- No production database, Settings or credentials were changed.
- No llama.cpp executable, DLL or Qwen model was changed; no model was
  downloaded.
- No cloud AI service was invoked.
- Proactive monitoring and Playbooks were not enabled.
- Human approval was not disabled.
- `.encryption_salt` was not read, hashed, copied or modified.
- No DPAPI operation was run.
- No unrelated process was killed.
- Rollback backups and benchmark evidence under `release-archive/` were not
  modified.
- No Git push was performed.

---

## 8. Third-gate remediation (N1-N9, 2026-10-24)

A second independent review returned **FAIL - REMEDIATION REQUIRED** with nine
findings: production model path identity (N1), instruction/content separation
(N2), persisted step/plan reconciliation (N3), unauthenticated durable intent
(N4), stored evidence revalidation (N5), timeout versus cancellation (N6),
unread document coverage (N7), legitimate workflow phrases (N8), and remaining
accounting/bounds/UI corrections (N9).

The implementation is recorded in
[`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md)
with the per-finding source fix, adversarial test and result. The second review is
preserved in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).
The first review remains preserved in this document and in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md).

Changed in the third-gate pass:

- `jarvis_local.rs` now requires the exact production model path and reports
  malformed response bodies separately from oversized bodies.
- `instructionBoundary.ts` separates the instruction from pasted content; only the
  instruction authorises a runtime, project, document operation, task or action.
- `runIntegrity.ts` reconciles every stored run with its validated plan,
  revalidates stored evidence, recomputes coverage/usage and applies a fail-closed
  restoration authority policy.
- `engine.ts`, `store.ts`, `worker.ts`, `transport.ts`, `plan.ts`,
  `toolAuthority.ts`, `synthesis.ts` and `JarvisWorkflowPanel.tsx` implement N2-N9.
- Tests: `jarvisThirdGateRemediation.test.ts` (32 cases), updated Phase A/B
  suites, and 21 Rust `jarvis_local` tests.

Verification for this pass: tsc 0; full TypeScript suite **7,382 passed / 22
skipped / 0 failed** (424 files); full Rust suite **569 passed / 0 failed / 10
ignored**; ESLint 0 errors; native and live `/props` acceptance NOT RUN. Installed
v3.79.36 was preserved; no installer, launch, Settings mutation, credential/DPAPI
operation, model download, cloud AI call or push was performed.

**The earlier test counts in sections 4-5 of this document are historical.** Use
the counts in this section and in
`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md` for the current development tree.

---

## Fourth-gate targeted remediation (development tree, 2026-10-24)

**Installed production remains v3.79.36. This work is NOT installed, launched,
native-accepted, live-provider accepted or pushed. No independent review PASS is
claimed.**

The third review's Notebook prompt-authority BLOCKER and restored-state findings
are addressed in
[`ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md).
Verdict preserved verbatim:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md).

- The trusted surface supplies the operator message separately; document text
  is never authority. A legacy composed prompt is no-write and cannot start
  JARVIS.
- Restored synthesis applies the live completion-claim rule.
- Restored writes are credited only from durable `agent_action_log`
  attestations, never from editable `app_state`, an existing publication or an
  existing artifact.
- Usage is `max(stored, summed steps)`, clamped and never lowered; untrusted
  consumption stops automatic continuation.
- Run, plan and source project scope must agree before a provider request.
- Gates for this pass: tsc 0; renderer 7,400 passed / 22 skipped; Rust 570 passed
  / 10 ignored; ESLint 0 errors; lint:ps1 19 clean; fourth-gate suite 18/18.
  Native, live-provider and installer acceptance NOT RUN. No production
  DB/Settings/credential/DPAPI/model/cloud operation and no push.

---

## Fifth-gate continuation (2026-10-24)

The fourth independent review returned **FAIL** with three authority-provenance
BLOCKERS and one HIGH restored action-attribution defect. The fixes are recorded
in
[`ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md);
the verdict is preserved in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md).
Installed production remains v3.79.36; nothing was installed, launched,
native/live accepted or pushed, and no independent PASS is claimed.

---

## Sixth-gate H1/H2/M1 continuation (2026-10-24)

The fifth independent review returned **FAIL — REMEDIATION REQUIRED** with two
HIGH findings and one MEDIUM finding. The fixes are recorded in
[`ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md);
the verdict is preserved in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).

- Extract Tasks binds the selected canonical project; a conflicting id or display
  name is refused before the executor.
- Icelandic pasted email labels and embedded workflow directives fail closed.
- Restored runs are not published before attribution/integrity validation.
- Ledger limitations are unchanged: ordinary SQLite, not cryptographically
  authenticated, forgeable/deletable by a compromised renderer or DB editor,
  removable by `agent_log_clear`, conservative failure on lost attestation.
- Gates: tsc 0; renderer 7,447 passed / 22 skipped / 0 failed; Rust 571 passed /
  0 failed / 10 ignored; ESLint 0 errors; lint:ps1 19 clean. Native and live
  acceptance NOT RUN.

### Update 2026-10-24 — final H2 write authority (development tree)

The focused H1/H2/M1 review kept H2 at HIGH. Write-capable JARVIS workflows now
require an explicit directive at the **lead** of the authoritative instruction
that also requests a mutation. `jarvisWriteAuthority()` is the ONE decision used
by the controller, the tool authority and the engine. The boundary recognises
Icelandic/English headers (colon and colon-less), Markdown emphasis,
Unicode/case/whitespace variants and analysis/greeting prefaces; five reproduced
bypasses now start no workflow, create no create/task grant and write no row.
This is a deterministic heuristic that fails closed for writes, **not proof of
operator intent**. A typed `extract_tasks` operation skips continuity; an
unexpected restore exception clears and withholds unverified runs. Record:
[`ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md).
Gates: tsc 0; renderer 7,497 passed / 22 skipped / 0 failed; Rust 571 passed / 0
failed / 10 ignored; focused H2 46/46, H1 3/3, M1 1/1. Native and live acceptance
NOT RUN.
