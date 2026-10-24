# Offline JARVIS - Third-Gate Remediation (N1-N9)

**Status: development working tree only. Not installed, not launched, not
native-accepted, not pushed, not production-certified.**

- Installed production remains **v3.79.36**, unchanged.
- First independent review: **FAIL** - preserved in
  [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md).
- Second independent review: **FAIL - REMEDIATION REQUIRED** (N1-N9) - preserved
  in [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).
- This document is the builder's remediation record. It does not claim an
  independent pass.

---

## 1. Remediation matrix

| Finding | Source fix | Adversarial test | Result |
|---|---|---|---|
| **N1** production model identity | `jarvis_local.rs` adds `EXPECTED_LOCAL_MODEL_PATH` (the exact production build 10453 path), `path_components` / `model_path_matches`, requires an exact `/props.model_path`, and accepts that exact path in `/v1/models` and the chat `model`. `transport.ts` mirrors the normaliser and requires `modelPath` in `localIdentityAccepted`. | Rust `expected_model_identity_is_exact_and_pinned` (production fixture plus traversal/encoded/alternate/UNC/relative refusals); TS `N1 - production model path identity` (production path accepted, basename/traversal/encoded/alternate rejected, basename-only identity refused). | PASS (focused) |
| **N2** instruction/content boundary | New `instructionBoundary.ts`; `plan.ts` workflow detection and `toolAuthority.ts`/`engine.ts` authority use the INSTRUCTION half only. Pasted content becomes a read-only `pasted-content` source. A long structurally ambiguous message plans no action (`writesAuthorized: false`). | TS `N2 - instruction/content boundary`: pasted `JARVIS: create a task`, pasted project id/name, repeated pasted block, analysis-only instruction, legitimate task request. | PASS (focused) |
| **N3** persisted step/plan reconciliation | New `runIntegrity.ts` `reconcilePlanAndSteps` plus `planIntegrityDigest`; `store.ts` applies it on every load. Exact ids/kinds/dependencies/tools/targets/args; extra, missing, duplicate, altered and unplanned action steps are refused. | TS `N3 - persisted step/plan reconciliation`: injected action, deleted analysis, missing synthesis, altered action args, altered dependencies, duplicate ids, digest mismatch, intact checkpoint. | PASS (focused) |
| **N4** unauthenticated durable intent | `runIntegrity.applyRestoredAuthorityPolicy`; `engine.ts` reconciliation/finalisation and `resume(..., {reauthorize})`. Restored write-capable runs fail closed and their pending approval card is withdrawn; restored read-only CLOUD runs require fresh explicit re-authorisation; local read-only runs resume normally. | TS `N4 - unauthenticated durable intent`: a fully self-consistent rewritten write run with zero cloud calls and zero writes; read-only cloud without re-auth; offline-looking flip; missing provenance. Phase B restart tests updated to the fail-closed contract. | PASS (focused) |
| **N5** stored evidence truthfulness | `runIntegrity.revalidateEvidence` reuses the production `validateWorkerFindings` quote/source/project checks, recomputes accepted counts, recomposes local synthesis, re-verifies cloud answer ids and coverage. Stored counters are ignored. | TS `N5`: invented quote, missing source, foreign-project source, hand-edited local summary, stored counter 99. | PASS (focused) |
| **N6** timeout vs cancellation | `worker.ts` deadline race rejects with `JarvisTransportError('local_timeout')`; operator abort remains `cancelled`. The shared server is never killed. | TS `N6`: real `createLocalWorkerTransport` with a never-resolving `jarvis_local_worker_chat` yields `local_timeout` and calls `jarvis_local_worker_cancel`; operator abort yields `cancelled`; malformed vs oversized codes are distinct. | PASS (focused, 5 s deadline) |
| **N7** unread document coverage | `engine.collectSources` records `unreadDocuments`/`unreadReasons`, does not store a placeholder as text, excludes unread sources from worker prompts and analysis steps, reports refused foreign documents, and marks coverage PARTIAL. `synthesis.ts` and the UI disclose it. | TS `N7`: mixed readable + unreadable + foreign collection; no unread/foreign id reaches a worker; synthesis says NOT read. | PASS (focused) |
| **N8** legitimate workflow phrases | `plan.ts` accepts `samhliða greiningu`, `analyze ... in parallel` and `analyze ... separately`; detection still runs only on the instruction half. | TS `N8`: three accepted phrases; same phrases in pasted content do not trigger. | PASS (focused) |
| **N9** integrity/quality corrections | `runIntegrity.recomputeUsage` + bounds; `store.normalizeActions`/`normalizeStages`/text bounds; Rust `local_malformed_response` distinct from `local_response_too_large`; UI label changed to "Matched runtime identity (server-reported)". | TS N9 usage recompute, 16,000-token ceiling before a request, action/stage/text bounds, malformed/oversized mapping. Rust `malformed_response_body_is_distinct_from_oversized`. | PASS (focused) |

---

## 2. Production identity compatibility evidence

The production llama.cpp build 10453 reports:

```
C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf
```

in `/props.model_path`, `/v1/models[0].id` and the chat response `model`.

- Rust fixture: `EXPECTED_LOCAL_MODEL_PATH` and the test
  `expected_model_identity_is_exact_and_pinned` accept that exact string and its
  `C:/...` separator form.
- TypeScript fixture: `PRODUCTION_MODEL_PATH` in
  `jarvisThirdGateRemediation.test.ts`.
- The same basename at another location (`C:\models\...`, `/tmp/...`) is refused;
  traversal, `%2e`, alternate data streams, UNC paths, relative paths, legacy
  names and alternate filenames are refused.
- `/props.model_path` is REQUIRED. `/v1/models` alone is not accepted as proof.
- `buildVerified === true` for build 10453 is still required; `null` is refused.
- The chat response model must agree with the preflight identity
  (`identityConsistent` + `responseModelVerified`).

**Limitation:** `/props` and `/v1/models` are self-reported by the server. This
is configuration agreement, not cryptographic authentication.

---

## 3. Instruction/content authority evidence

`splitInstructionAndContent` finds a structural boundary (delimiter line, fenced
block, labelled document/source section, "here is the document", blockquote).
Only the instruction half is passed to `describeJarvisRequest`,
`resolveRequestedWorkerRuntime`, project preflight and the planner. Pasted content
is supplied to read-only workers as a `<SOURCE>`.

- A pasted `JARVIS: create a task` does not set `wantsTaskCreate`.
- A pasted project id/name does not change the app-resolved project.
- A long, structurally ambiguous message is `writesAllowed: false` and
  `isJarvisWorkflowRequest` returns false.
- A short, explicit user request remains authorised.
- The 240-character lead is no longer the security boundary; the structural split
  is. (A repeated-content heuristic additionally refuses an unseparated block that
  repeats the same three words six or more times.)

**Limitation:** this is a deterministic boundary, not a proof about what the user
typed. It fails closed for writes when the boundary is unreliable.

---

## 4. Persisted state and restart safety

- Every loaded stored run is reconciled against its validated plan. Plan structure
  digest, exact step ids, kinds, dependencies, tool lists, targets and action
  arguments are compared. Rejected state is kept in `integrityIssues` and the run
  error; it is never silently repaired.
- A restored write-capable run is `failed` with
  `recoveryStatus: 'reauthorization-required'`. Its pending approval card is
  removed, so a later click cannot execute the write the recovery refused.
- A restored read-only CLOUD run is `paused` and
  `requiresReauthorization: true`. `resume(id, { reauthorize: true })` is the
  fresh operator action; without it, no provider call is made.
- A restored local read-only run resumes normally after the restart pause.
- A restored/edited offline-looking run is never downgraded to cloud.
- Legacy state with missing provenance gains no new privileges.
- Completed historical runs remain completed, unless integrity/evidence
  revalidation proves they cannot be presented as verified.

**Limitation:** `app_state` is not authenticated. A person who rewrites the entire
record can also recompute its digest; arbitrary full-file rewrite cannot be
detected without trusted provenance. No DPAPI, credential export, secret-file or
ad-hoc key scheme was added.

---

## 5. Evidence and coverage truthfulness

- Stored findings are revalidated against the stored source text using the same
  production validator as a live worker: source membership, project scope, quote
  length and word count, quote presence, and completion claims.
- A finding with an invented quote, missing source or foreign-project source is
  dropped; a completed step with no surviving finding is failed, and the run is
  not presented as verified.
- `acceptedFindings`, `rejectedReferences`, `rejectedCompletionClaims` and
  `verifiedEvidence` are recomputed. Stored counters are ignored.
- Local synthesis is recomposed from validated findings and recomputed coverage;
  a hand-edited local summary is not trusted.
- Cloud synthesis id references are re-verified; removed ids are disclosed.
- Unread documents are recorded with a reason, excluded from analysis steps and
  worker prompts, and disclosed. A foreign document is refused, not read and not
  supplied.

**Limitation:** quote presence proves text is present, not that it entails the
model's interpretation. Coverage can be PARTIAL/UNKNOWN and says so.

---

## 6. Verification

Focused adversarial suites (run first):

- `jarvisThirdGateRemediation.test.ts` - 32 tests.
- `jarvisOfflineSecurity.test.ts` - 39 tests.
- `jarvisLocalTransport.test.ts` - 17 tests.
- `jarvisWorkerReliability.test.ts` - 16 tests.
- `jarvisPhaseB.test.ts` - 25 tests.
- Rust `commands::jarvis_local::tests` - 21 tests.

Full gates:

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Full TypeScript unit suite | **7,382 passed / 22 skipped / 0 failed** (424 files passed, 15 skipped) |
| Full Rust suite (`--skip export_bindings --test-threads=1`) | **569 passed / 0 failed / 10 ignored** |
| Targeted JARVIS suites | 129 passed (32 + 39 + 17 + 16 + 25) |
| Rust `jarvis_local` | 21 passed / 0 failed |
| ESLint | 0 errors (standing `no-explicit-any` warnings) |
| `lint:ps1` | unchanged (no PowerShell script changed) |
| Native application acceptance | **NOT RUN** (not authorised in this pass) |
| Live production llama.cpp `/props` observation | **NOT OBSERVED** in this pass (server not started) |
| Installed / first launch | **NOT DONE** (v3.79.36 preserved) |

---

## 7. Remaining limitations

1. **Server-reported identity is not authentication.** The loopback boundary and
   exact path/build/model agreement are configuration checks.
2. **Durable state is not authenticated.** Full-record rewrite cannot be detected
   without trusted provenance; write-capable restored runs therefore fail closed
   and must be started again from current input.
3. **Restored read-only cloud runs require an explicit click.** They do not
   auto-resume, by design.
4. **Quote presence is not semantic entailment.**
5. **Coverage can be PARTIAL or UNKNOWN** and is disclosed as such.
6. **Cancellation is client-side.** The shared llama-server is never killed; a
   slot it already accepted may finish server-side.
7. **No native or live-provider acceptance was run in this pass.** The production
   build 10453 path fixture is exercised in unit tests only.
8. **Existing cloud workflows are unchanged in-session.** Their approval and
   mutation authority are untouched; only restoration policy is stricter.

---

## 8. Repository state

Scoped local commits only; no push. Installed v3.79.36, release archives,
rollback backups and benchmark evidence were not modified. No installer, launch,
Settings mutation, credential/DPAPI operation, model download or cloud AI call was
performed.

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
