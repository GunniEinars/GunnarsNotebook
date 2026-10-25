# Atlas Offline JARVIS Transport Foundation

**Status:** implemented, tested and **native-synthetic-acceptance PASS** (2026-10-25 closeout;
the earlier CONDITIONAL report is preserved unchanged and superseded). Its post-acceptance
pause/recovery delta is **PASS** (45/45) and the independent release preflight is **PASS for
preparation only**. **Not installed. Not pushed. Not production-certified. Not an autonomous
offline agent.** The installed release remains **v3.79.36**, unchanged; v3.79.37 preparation
authorises only an isolated unbundled executable — no installer, installation, production launch,
schema migration or push.

This release adds a narrowly scoped, read-only local-worker transport over the
existing production llama.cpp build **10453** and the production **Qwen3.5-4B**
GGUF. It preserves the Phase B JARVIS engine and every Phase A control.

---

## 1. What was built

A local worker can now perform the same bounded read-only analysis a cloud worker
performs:

- extract facts from supplied context;
- summarise supplied evidence;
- identify possible discrepancies between supplied sources;
- return structured findings with source references.

The application, not the model, decides the plan, the sources, the budgets, the
validity of a reference, and whether a run completes. A local response is
untrusted model output and is never authorisation.

A local run **cannot**:

- execute a tool;
- create or update a task, document, RFI, risk or any other record;
- send a communication;
- claim a write occurred (such a finding is rejected);
- generate an executable action envelope;
- bypass the parent executor.

An offline run plans **zero action steps**. Even a stored plan that has been
tampered to include one is refused by validation, and the executor contains a
second runtime refusal.

---

## 2. The transport seam

`src/renderer/lib/jarvis/transport.ts` is the bounded provider abstraction:

| Implementation | Runtime | Behaviour |
|---|---|---|
| `createCloudWorkerTransport` | `cloud` (default) | Wraps the existing `CloudService.chat` call. Same prompt, reasoning signals, token budget and timeout as Phase B. |
| `createLocalWorkerTransport` | `local` (explicit) | Calls the dedicated read-only Rust command `jarvis_local_worker_chat`. No cloud, no Ollama, no fallback. |

`resolveWorkerTransport` selects one implementation and **never falls back**:

- `local` → the local transport or a clear failure. Cloud is not consulted.
- `cloud` → the cloud transport or a clear failure. Local is not silently used.

A configured API key is not consulted in offline mode and is not evidence that
cloud access is available.

### Stage accounting

Every worker outcome records three independent gates:

```ts
stages: {
  transport: { ok, attempts, latencyMs, runtime, error?, errorCode?, identity? },
  parse:     { ok, attempts, error? },
  evidence:  { ok, acceptedFindings, rejectedReferences, rejectedCompletionClaims, error? }
}
```

A 200 response is therefore not a parsed reply, and a parsed reply is not a
verified finding. The stages are persisted on the step and survive a checkpoint.

---

## 3. Local runtime integration

Rust command surface (`src-tauri/src/commands/jarvis_local.rs`):

| Command | Purpose |
|---|---|
| `jarvis_local_worker_status` | Read-only identity preflight. Returns the endpoint, reachability, reported model(s), reported build, expected model and expected build. |
| `jarvis_local_worker_chat` | One bounded chat completion. Re-verifies identity, then posts to `/v1/chat/completions`. Returns content, model, finish reason, usage and the verified identity. |

Properties enforced in Rust, not in the renderer:

- **Configured loopback endpoint only.** The endpoint is parsed structurally
  with `reqwest::Url`: `http://127.0.0.1:<port>`, `http://[::1]:<port>` and
  `http://localhost:<port>` (normalised to `127.0.0.1`) are accepted. Userinfo,
  query, fragment, any path beyond `/`, non-HTTP schemes and any other host are
  refused before content is sent. Redirects are not followed and environment
  proxies are ignored.
- **Expected model identity.** `/props.model_path` must name the PINNED
  production GGUF file (`Qwen3.5-4B-Q4_K_M.gguf`), or `/v1/models` must report
  the exact alias/file/stem. Matching is exact: no substring, no legacy
  fallback. A different model is refused **before** `/v1/chat/completions` is
  called.
- **Production build.** A reported build that is not `10453` is refused. A
  server that reports **no** build string is REFUSED (`local_build_unverified`);
  `buildVerified: null` is not a pass. The chat-response model must also agree
  with the preflight identity.
- **No cloud, no Ollama, no fallback.** The command does not call
  `ai_text_chat_blocking`, `BackendRouter`, any cloud adapter or any other
  runtime.
- **No lifecycle side effects.** The command never starts, stops, replaces or
  kills the production server. It uses the existing configured endpoint only.
- **Bounded request.** Completion tokens are clamped to 1–4,096; wall clock is
  clamped to 1–300 s (raised from 180 s after the native closeout measured the
  verified production model answering the risk worker in 187 s). The server
  itself is not reconfigured.

### Why not reuse `ai_text_chat_blocking`

That command silently falls back to Ollama when the primary backend fails. In
offline mode that fallback would violate the guarantee that the selected runtime
is the one that answered, and model identity would not be verified. A dedicated
command keeps the offline contract enforceable in one place.

---

## 4. Offline selection

Offline is **explicit**, never inferred from:

- a configured cloud provider;
- a stored API key;
- a failed cloud call;
- a global AI setting;
- a saved model preference.

The user's own message must contain an offline marker (`offline`,
`local only`, `no cloud`, `without the cloud/network/internet`,
`án nettengingar`, `án nets`, `ekki nota ský/cloud/net`,
`staðbundin greining/vinnsla/keyrsla`).

Two entry points respect the same rule:

- **Chat trigger:** `agentController` sets `workerRuntime: 'local'` only when the
  user's message qualifies.
- **Tool trigger:** `start_jarvis_workflow` accepts `workerRuntime` but
  `resolveRequestedWorkerRuntime` refuses a model-requested local run when the
  user did not ask for it. If the user *did* ask for offline and the model says
  cloud, the user's words win.

The global AI Settings and the default routing are unchanged. There is no
"offline" switch in Settings; this is a per-run selection.

---

## 5. Budgets, concurrency and cancellation

| Control | Local behaviour |
|---|---|
| Attempts per worker | **1** (a slow CPU prefill is not repeated with the same request) |
| Worker calls per run | `JARVIS_LIMITS.localMaxWorkerCalls` = **3**, persisted in the plan |
| Total tokens per run | `JARVIS_LIMITS.localMaxTotalTokens` = **16,000**, checked before each prefill against persisted usage |
| Per-request timeout | step timeout, default **300 s**, clamped in Rust to 1–300 s (measured: risk worker 187 s) |
| Source count | `localMaxSources` = **5** |
| Source excerpt | `localMaxSourceChars` = **2,000** per source |
| Concurrency | **sequential**; the production llama.cpp server has one slot |
| Cancellation | the existing `AbortController`/`CancellationToken` is checked immediately before each request; the worker stops and records `cancelled`. The Rust request is bounded by its own timeout. |
| Budget exhaustion | a failed step with the ceiling named; no further request is made |

No latency improvement is claimed. The local 4B on CPU is slow; this foundation
is designed to be **safe and bounded**, not fast.

### Deterministic summary, not a second model pass

`executeLocalSynthesis` does **not** call a model. It renders the findings the
application already validated, with their source labels and quotes, and states
plainly that no action was executed. This avoids a second slow prefill and gives
the model no second chance to assert a change.

---

## 6. Evidence and claim checks

`validateWorkerFindings` now enforces:

- **nonexistent reference** → rejected;
- **cross-project reference** → rejected when the run has a project and the
  source belongs to another;
- **quote absent from the supplied source text** → rejected;
- **completion claim** → rejected. The shared `detectChangeClaims` taxonomy is
  used first, then a copula-state sentence without a first-person agent is
  exempted, so "the RFI is closed according to the register" remains a valid
  extraction while "Task created", "I closed it" and "successfully updated"
  are refused.
- **no verifiable finding** → the worker fails; it never produces a finding with
  no evidence.

Counts for each refusal are recorded in `stages.evidence`.

---

## 7. Tests

New file: `src/renderer/tests/jarvisLocalTransport.test.ts` (17 cases) drives
the real engine, planner, worker and validator with fake transports at the HTTP
boundary. It covers:

1. cloud transport backward compatibility (local transport untouched);
2. explicit local selection (cloud never consulted, zero actions);
3. no cloud fallback when local fails;
4. local runtime unavailable before a run is created;
5. wrong model identity;
6. timeout;
7. cancellation;
8. malformed structured output (transport ok / parse failed);
9. nonexistent evidence reference;
10. unsupported completion claim;
11. cross-project evidence;
12. checkpoint/restart honesty (`workerRuntime`, `stages`, pending retry);
13. tampered offline plan with an action step;
14. Phase A/B safety defaults (proactive OFF, Playbook quarantine);
15. deterministic summary;
16. copula state description is not a completion claim;
17. explicit offline selection from the user's own words.

Rust unit tests in `commands::jarvis_local` (10 cases) cover loopback validation,
model identity, build identity, a real in-process fake llama-server (health,
props, models, chat), wrong model, isolated build, unavailable runtime, HTTP
error, timeout and an oversized request refused before content is sent.

Existing suites re-run and passing: `jarvisPhaseB` (25), `jarvisWorkerReliability`
(16), `autonomySafety`, `atlasAutoPause`, `playbookQuarantine`,
`playbookApproval`, `playbookResume`, `sandboxEnforcement`, `toolInvariant`,
`atlasRuntime`, `sourceEncoding`, `noSelfRecursiveHelpers`, `i18nDiscipline`.

---

## 8. What is NOT implemented

- **Autonomous offline execution.** The proactive loop and Playbooks are
  unchanged; no watcher starts an offline run. A proactive proposal can only be a
  paused run, as before.
- **Local writes.** A local run never plans or executes an action.
- **Local model synthesis.** The summary is app-composed, not model-composed.
- **Local tool calling.** No tool schema is sent to the local worker and it has
  no executor.
- **A live llama-server acceptance run in this environment.** The production
  server was not running and the installed application was not launched for this
  development pass, so the live `/props` identity and build of the production
  server were not observed here. The Rust transport is tested against an
  in-process fake server that implements the same contract; the real identity
  check is `NOT VERIFIED LIVE`.
- **Cancellation of the underlying HTTP request from the renderer.** The JS
  worker aborts and stops using the result; the Rust request has its own bounded
  timeout. A future transport can add a request-id cancel command.
- **A migration or schema change.** `app_state` is used as before; no new table,
  no migration, no startup change.
- **Documentation of live model quality.** The 4B's measured quality remains the
  benchmark record in `OFFLINE_JARVIS_MODEL_BENCHMARK.md`; this transport does
  not change the model.

---

## 9. Changed files

**New**

- `src-tauri/src/commands/jarvis_local.rs`
- `src/renderer/lib/jarvis/transport.ts`
- `src/renderer/tests/jarvisLocalTransport.test.ts`
- `docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`

**Modified**

- `src-tauri/src/commands/mod.rs`
- `src-tauri/src/main.rs`
- `src/renderer/lib/jarvis/types.ts`
- `src/renderer/lib/jarvis/plan.ts`
- `src/renderer/lib/jarvis/worker.ts`
- `src/renderer/lib/jarvis/engine.ts`
- `src/renderer/lib/jarvis/synthesis.ts`
- `src/renderer/lib/jarvis/store.ts`
- `src/renderer/lib/jarvis/startBridge.ts`
- `src/renderer/lib/jarvis/index.ts`
- `src/renderer/lib/agentController.ts`
- `src/renderer/lib/toolSchemas.ts`
- `src/renderer/components/ai/JarvisWorkflowPanel.tsx`
- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`
- `docs/APP_STATUS.md`, `docs/BUILD_STATUS.md`, `docs/ATLAS_JARVIS_PHASE_B.md`
- `OFFLINE_JARVIS_MODEL_BENCHMARK.md`

---

## 10. Release boundary

This is an **implementation and development-testing** change.

- No installer build.
- No installation or production first launch.
- No Git push.
- No model download, provider change or production model change.
- No DPAPI, encryption-salt or credential operation.
- The installed v3.79.36 release and every rollback archive are preserved.

The next step is an **independent security review**, not production
certification.

---

## Offline JARVIS P0/P1 security remediation (development working tree, 2026-10-24)

**Installed production remains v3.79.36. Not installed, not launched, not pushed.**
The offline JARVIS local transport at `9bd8b8c8319c8097faf003edcb8a2dd86b587755` received an
independent **FAIL — REMEDIATION REQUIRED** review (1 BLOCKER, 4 HIGH, 4 MEDIUM, plus LOW
corrections). The remediation is implemented in the working tree; it has **not** been
independently re-reviewed, native-accepted or installed.

What changed, and what must not be undone:

- **Structured loopback boundary.** `commands/jarvis_local.rs` parses the endpoint with
  `reqwest::Url`: HTTP only, exact `127.0.0.1` / `[::1]` / validated `localhost` (normalised to
  `127.0.0.1`), no userinfo, query, fragment or path beyond `/`, configured port only. The client
  uses `redirect(Policy::none())` and `no_proxy()`; request and response bodies are byte-bounded.
  A redirected POST is never forwarded.
- **Pinned identity.** The expected model is pinned to `qwen3.5:4b` /
  `Qwen3.5-4B-Q4_K_M.gguf`; matching is exact (no substring, no legacy fallback).
  `buildVerified: null` is a REFUSAL. The preflight identity and the chat-response model must
  agree. `/props` is self-reported: this is configuration agreement, not cryptographic
  authentication.
- **Offline intent is durable and non-downgradable.** A run persists its originating intent and
  a consistency digest. Any local marker (including the goal's own offline wording) keeps the run
  local; load, resume, each drive iteration and every worker revalidate it. Conflicting, missing
  or edited state fails closed. `app_state` is not authenticated: a full record rewrite cannot be
  detected, and this is documented rather than claimed tamper-proof.
- **Goal/project authority is the user's, not the model's.** `start_jarvis_workflow` requires an
  explicit JARVIS marker in the user's own turn; a model-supplied goal cannot add a write, and a
  model-supplied project cannot create or conflict with the app-resolved scope.
- **Evidence and truthfulness.** A verified finding requires a quote that is present in the
  supplied source and is meaningful (not a bare id or one word). Completion claims are scanned in
  the claim, summary, contradictions and uncertainties. The output says
  **“Reference-validated — model-authored”**; quote presence is not semantic entailment.
- **Project-scoped documents.** Document text is read only when the document belongs to a
  knowledge base linked to the resolved project; no project means no document text.
- **Coverage disclosure.** The run persists and renders potentially relevant / retrieved /
  supplied / omitted counts, the collector and per-worker caps, the clipping limit, and a PARTIAL
  flag; an unestablished total is reported as UNKNOWN.
- **Cancellation and accounting.** A request id cancels the Rust HTTP request; the shared
  llama-server is never killed or restarted. Attempts (including failures/timeouts) are counted
  and checkpointed, so repeated resumes cannot bypass the local ceiling. Request/response bytes,
  messages, findings, evidence and quotes are bounded; measured and estimated tokens are
  recorded separately.
- **No global offline mode.** Explicit Offline JARVIS is still selected only by the user's own
  words; ordinary chat routing is unchanged.

Evidence: `docs/ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md` (matrix, test counts, limitations and
the preserved FAIL verdict). Native acceptance and a live `/props` build check remain **NOT RUN**.

---

## Offline JARVIS third-gate remediation (development tree, 2026-10-24)

**Installed release remains v3.79.36.** The offline JARVIS read-only transport and
the Phase A/B control plane were remediated after a second independent
**FAIL - REMEDIATION REQUIRED** review (N1-N9). This is development-tree work:
**not installed, not launched, not native-accepted, not pushed and not
production-certified.**

- N1: the exact production model path
  `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` is now required and
  normalised; a basename, traversal, encoded separators, alternate filename or
  legacy name is refused.
- N2: a structural instruction/content boundary means pasted or quoted material
  never authorises a runtime, project, document operation, task or action.
- N3/N4: every loaded run is reconciled against its validated plan; restored
  write-capable runs fail closed with `reauthorization-required`, and restored
  read-only cloud runs require a fresh explicit re-authorisation.
- N5/N7: stored evidence is revalidated against its sources, local synthesis and
  coverage are recomputed, and unread documents are disclosed rather than counted
  as supplied evidence.
- N6: a worker deadline is `local_timeout`; operator cancellation remains
  `cancelled`.
- N8: `samhliða greiningu`, `analyze ... in parallel` and
  `analyze ... separately` are accepted, but not from pasted content.
- N9: stored actions/stages/text are bounded, usage is recomputed conservatively,
  the 16,000-token local ceiling is enforced, malformed and oversized responses
  have distinct codes, and the UI says "Matched runtime identity
  (server-reported)".

Evidence and the per-finding matrix:
[`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).
Both independent FAIL reports are preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md)
and
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).

Gates for this development pass: `npx tsc --noEmit` 0 errors; full TypeScript
unit suite **7,382 passed / 22 skipped / 0 failed** (424 files); full Rust suite
**569 passed / 0 failed / 10 ignored**; ESLint 0 errors; native and live
provider 'props' acceptance **NOT RUN**. No installer, application launch,
Settings mutation, credential/DPAPI operation, model download, cloud AI call or
Git push was performed.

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

## Sixth-gate H1/H2/M1 fixes (development tree, 2026-10-24)

**Installed production remains v3.79.36. NOT installed, launched, native-accepted,
live-provider accepted or pushed. No independent PASS is claimed.** The fifth
independent review verdict is preserved in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md);
the remediation record is
[`ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md).

- Notebook Extract Tasks binds the selected canonical project and refuses another
  id or display name before execution.
- Icelandic pasted content and embedded workflow directives are content, not
  authority.
- Restored run state is withheld until durable attribution validation finishes.
- Offline JARVIS remains read-only: zero actions, no local synthesis, no local
  tool calling, and no live provider/server acceptance in this pass.
- Gates: tsc 0; renderer 7,447 passed / 22 skipped / 0 failed; Rust 571 passed /
  0 failed / 10 ignored; ESLint 0 errors; lint:ps1 19 clean. Native and live
  acceptance NOT RUN.

### Update 2026-10-24 — final H2 write authority (development tree)

A focused H1/H2/M1 review kept H2 at HIGH. Write-capable JARVIS workflows now
require the explicit directive to be the **lead** of the authoritative
instruction and to request a mutation; `jarvisWriteAuthority()` is the ONE
decision shared by the controller, tool authority and engine. Icelandic/English
headers (colon and colon-less), Markdown emphasis, Unicode/case/whitespace
variants and analysis/greeting prefaces are recognised, and five reproduced
bypasses start no workflow and write nothing. The boundary is a deterministic
heuristic that fails closed for writes, not proof of operator intent. Offline
JARVIS remains read-only. Record:
[`ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md).
Gates: tsc 0; renderer 7,497 passed / 22 skipped / 0 failed; Rust 571 passed / 0
failed / 10 ignored; focused H2 46/46, H1 3/3, M1 1/1. Native and live acceptance
NOT RUN.
