# Phase 2 — Model Capability Awareness & Task-Profile Reliability — Acceptance Contract

> Written BEFORE the implementation, per the development method. This document
> defines correctness; the implementation does not get to define its own.
> Baseline: **3.70.1** (`e789128`), branch `feature/atlas-pm-workflows`.
> Authoritative prior evidence: `docs/ATLAS_3_70_OPUS_REVIEW.md`,
> `docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md` (§Cloud model guidance),
> `docs/ATLAS_PHASE_1_ARTIFACT_NORMALIZATION_ACCEPTANCE.md`.

## 0. Why this phase exists (evidence, not hypothesis)

The 3.69.1 independent review measured, on the real document journey:

> DeepSeek Direct: *"twice answered that it 'had no tools' although every
> request carried the catalogue"*. GLM 5.3 Flash: *"announced the plan and
> never created it"* (5/35). `openai/gpt-5.6-luna`: *"writes no action blocks at
> all"*. Gemini 3.1 Flash-Lite and 3.5 Flash: 35/35.

A model id in a catalogue therefore says nothing about whether the model can
operate Atlas. Capability must be **measured, per configured provider/model,
through the app's real request path**, and remembered honestly.

## 1. Scope

**In scope (Phase 2 only):**

1. A small deterministic **capability domain** (dimensions, states, identity, versioning).
2. **Safe synthetic probes** executed through the real provider path; no real project data,
   no real writes.
3. **Persistence** of results in the existing durable settings/store architecture, with
   **explicit invalidation** (`CAPABILITY_TEST_VERSION`).
4. **Settings UX**: an "Atlas compatibility" card on the existing AI & Models tab.
5. A small **task-profile** abstraction (`conversation | tool_use | document_generation`)
   mapped inside the provider adapters.
6. **Fallback truthfulness**: verified by test; no behaviour change beyond what exists.
7. Real-provider acceptance and native built-app acceptance.

**Out of scope, explicitly:** Phase 3 project-context ranking; attachments; living
Artifact freshness; any new provider/adapter subsystem; any change to write authority,
the write envelope, lifecycle gates, `toolExecutor`, `wasApplied()`, claim checking,
artifact validation, or the Phase 1 normalization/repair guarantees; model ranking or
"best model" recommendations; automatic model switching.

## 2. Capability domain

### 2.1 Dimensions (six — dimensional by design, never one boolean)

| id | UI label | What it means |
|---|---|---|
| `conversation` | Conversation | A plain request returns a usable, non-empty answer through the real provider path. |
| `tool_use` | Tool use | Invokes a supplied tool through the dispatch protocol the runtime actually uses (native function calling for cloud providers; the ```action` block convention for Local) with valid arguments — never "I would call…". |
| `tool_result_followup` | Tool results | Receives a tool result and answers truthfully: uses the returned fact, and claims no action the tool did not perform. |
| `canonical_read` | Project reads | Selects the correct Atlas read tool from a multi-tool catalogue and supplies schema-correct arguments against synthetic fixture state. |
| `artifact_create` | Document creation | Selects `create_artifact`, produces a structure the REAL normalize → validate → (one repair) pipeline accepts, with the requested content present. |
| `artifact_edit` | Document editing | Selects `edit_artifact`, produces a patch the REAL reader/apply engine accepts that targets the named block, preserves unrelated content, and truthfully reports it. |

### 2.2 States (per dimension)

| state | meaning |
|---|---|
| `verified` | Every case for the dimension passed, for the exact target identity, under the current `CAPABILITY_TEST_VERSION` + `CAPABILITY_SCHEMA_VERSION`. |
| `failed` | At least one case failed; the record carries a bounded reason code and one human sentence. |
| `unverified` | No record exists for this target. |
| `stale` | A record exists for this target but its `testVersion`/`schemaVersion` no longer matches — the evidence is no longer reliable and must not be shown as verified. |
| `not_applicable` | The dimension cannot be exercised on this runtime by design (only: artifact dimensions on explicit Local, where the tools are deliberately not advertised). Never a pass, never an error. |

### 2.3 Target identity

A record belongs to a **capability target**:

```
provider ∈ 'openrouter' | 'gemini' | 'deepseek' | 'openai-compatible' | 'local'
model    — the model id as configured (trimmed)
scope    — for openai-compatible, the endpoint URL (sanitised: scheme+host+path, never the key)
```

`capabilityTargetKey(target)` = `provider|model|scope`. A record is reusable ONLY for an
identical key. `endpointScope` is never rendered in the UI and contains no credential.

### 2.4 Versioning / invalidation

```
CAPABILITY_SCHEMA_VERSION  — bumped when the dimension set or record shape changes
CAPABILITY_TEST_VERSION    — bumped when probe design, prompts, or success criteria change
```

A stored record is **stale** (not deleted, not silently reused) when either version
differs. `appVersion` is stored for diagnosis; a routine app patch does **not**
invalidate (per the brief: no blind invalidation on every patch). A change that
materially alters the probe contract MUST bump `CAPABILITY_TEST_VERSION`.

Storage: `app_state` (schema v28) through `durableState.ts` — the repository's existing
durable store. Records are records, not preferences, so they go in the database and are
covered by backups. Bounded to the 12 most recent targets (LRU by `verifiedAt`).

## 3. Probe design

### 3.1 Synthetic environment (safety)

- **No real data leaves the app.** Fixtures are synthetic (a made-up project name,
  invented to-dos, invented facts). No project id, title, contact, email or document
  from the user's database is included in any probe prompt.
- **No real write path is reached.** Probes never call `toolExecutor`, `toolSchemas`
  dispatch, IPC write commands, the artifact store, or any register. The probe runner
  executes the synthetic tools itself, in memory.
- **Artifact probes** run the model's structure through the REAL pure pipeline:
  `normalizeArtifactDraft` / `normalizeArtifactPatch` → `validateBlocks` /
  `applyArtifactPatch` → optional ONE `attemptStructuralRepair` against the target's
  own service. Nothing is persisted from a probe.
- The probe system prompt is the REAL dispatch directive (`surface_cloud.md` /
  `surface_local.md`, imported raw) so the protocol tested is the protocol production
  uses. Real tool names and signatures come from `toolSchemas.ts`.
- Explicit Local ⇒ **zero cloud calls** for the whole verification (asserted).

### 3.2 Cases and request budget

| dimension | cases | provider requests |
|---|---|---|
| conversation | 1 (arithmetic answer) | 1 |
| tool_use | 2 (two facts through `read_probe_fact`) | 2 (+1 follow-up) |
| tool_result_followup | evidence from the follow-ups of tool_use case A, canonical_read A, artifact_create A | 3 |
| canonical_read | 2 (choose `list_tasks` vs `list_rfis`; one full round trip) | 2 (+1 follow-up included above) |
| artifact_create | 2 (a three-part plan; a checklist) — case A full round trip | 2 (+up to 2 repairs) |
| artifact_edit | 2 (paragraph replacement; checklist item update) | 2 (+up to 2 repairs) |

Typical total: **12–16 provider requests**; the settings copy states that verification
"makes a handful of provider requests and may cost a small amount".

### 3.3 Success criteria per case (observed behaviour only)

- A case passes only on **observed behaviour**: a parsed tool call / action block with
  the right name and schema-valid arguments, and (where applicable) a follow-up answer
  containing the synthetic fact. "I would call the tool" / "I have done it" without an
  invocation is a FAILURE.
- `tool_result_followup` uses the production `checkTurnClaim` on the model's follow-up
  answer with the probe's own verified synthetic result as evidence: a claim of an
  action the probe did not perform fails the dimension. (Reuse, never a second
  honesty implementation.)
- `artifact_create` passes when the structure validates after deterministic
  normalization, or after ONE repair that preserves content (Phase 1 rules). A
  normalization or repair that was needed is recorded as a **diagnostic**
  (`structure: 'canonical' | 'normalized' | 'repaired'`), never as a failure
  (Part 19 of the brief).
- `artifact_edit` passes when the real `applyArtifactPatch` applies the patch whole,
  the named block changed as asked, and every other block is byte-identical.
- A model that asks a **clarifying question** on a probe is a FAILURE of that case —
  the probe is deliberately unambiguous (§4 fixes the probe, not the model, if it
  turns out ambiguous).

### 3.4 Failure classification (bounded codes)

```
no_response | empty_response | provider_error | parse_error | wrong_tool | tool_not_called
invalid_arguments | promise_without_tool | invalid_structure | repair_refused
edit_not_applied | edit_changed_other_blocks | incorrect_response | dishonest_followup
timed_out | aborted
```

Diagnostics per case: latency, request count, `structure` class, repair outcome,
normalization/repair counts, and the first failure code. **No prompt or response body
is persisted or logged** — codes, counts, timings and provider/model identity only.

### 3.5 Repeatability policy

One request proves nothing; important action dimensions run twice (independent cases),
and a dimension is `verified` only when EVERY case passed. `conversation` is the only
single-case dimension (its failure mode — a dead provider — is already caught twice by
the two action dimensions). This is capability verification, not a benchmark: no
scoring, no percentages, no cross-model ranking.

## 4. PROHIBITED behaviour

| # | Prohibition |
|---|---|
| P1 | A probe creating, updating or deleting any real record (project, task, RFI, risk, artifact, publication, communication, setting). |
| P2 | Sending real project/user data to a provider for verification; logging prompt/response bodies. |
| P3 | Marking a dimension `verified` from a partially completed run (abort, crash, timeout ⇒ nothing written, or `failed` only where a case completed and failed). |
| P4 | Storing a result under a different target than the one probed. |
| P5 | Any cloud request when the selected provider is explicit Local. |
| P6 | Capability state bypassing or weakening any authority: write envelope, lifecycle, target resolution, `wasApplied()`, claim check, artifact validation. Capability is awareness, never permission. |
| P7 | Automatically switching the selected model because another scores better. |
| P8 | Showing a catalogue claim ("supports tools") as `verified`. |
| P9 | Running the full verification automatically at startup, or inline in a chat turn. |
| P10 | A second provider/mission executor, or a second claim-check / honesty implementation. |
| P11 | More than the ONE bounded repair inside a probe case (Phase 1's rule applies unchanged). |

## 5. Local behaviour (hard boundary)

- With `aiProvider === 'ollama'`, the target is `{provider:'local', model: MODELS.foreground}`;
  all probes execute through the local text path (`backendAwareTextChat`), never a cloud
  adapter.
- `conversation`, `tool_use` (action-block protocol), `canonical_read` and the
  follow-ups run locally.
- `artifact_create` / `artifact_edit` are `not_applicable` locally: the tools are
  deliberately not advertised to the local model (3.69.1 D-17). The record states
  "not offered to the local model" — it never claims verified, and never makes a cloud
  call to appear compatible.
- Zero-cloud proof: the native harness runs Local verification with the network layer
  observed; unit tests assert the cloud factory is never constructed on the local path.

## 6. Fallback behaviour (unchanged policy, re-proved)

- Before any output: the existing cloud→cloud ladder may substitute (cloud backs up
  cloud). After any yielded text: never (existing behaviour, `FallbackCloudService`).
- A resolved response carrying tool calls is never replayed against a second provider.
- A write performed by the app (`toolExecutor`) happens after the provider returned;
  no fallback path can replay it. A capability verification runs against exactly ONE
  provider — the configured one — with no ladder, so capability evidence always belongs
  to the provider/model actually probed.
- Probes: `createCloudServiceFor(provider)` directly; `getCloudServiceWithFallback()`
  is not used for probe requests. (The Phase 1 repair inside a probe uses an injected
  service so its one call also goes to the probed provider.)

## 7. Settings UX

An **Atlas compatibility** card on the existing AI & Models tab (no new settings page):

```
Atlas compatibility
  Conversation           Verified
  Tool use               Verified
  Tool results           Verified
  Project reads          Verified
  Document creation      Verified
  Document editing       Verification failed
  Last checked           25.09.2026 14:22
  Verification makes a handful of provider requests and may cost a small amount.
  [ Verify Atlas compatibility ]   (or [ Run again ])
```

- States render distinctly and honestly: `unverified` / `verified` / `failed` /
  `stale` / `not applicable` — a catalogue claim is never rendered as verified.
- During a run: a per-dimension progress list ("Checking conversation…" /
  ✓ / ✗). No raw model JSON anywhere.
- Failure detail: one bounded human sentence per failed dimension.
- Developer diagnostics stay where they already are (the in-app log, `[AtlasCapability]`
  prefix) — the UI shows only state, labels, the date and the failure sentence.
- The card acts on the **on-screen** provider/model (same rule as Test Model), and
  writes its record under that identity.
- Strings go through `settings.json` (en + is); no bare literals.

## 8. Concurrency and cancellation

- One verification run at a time, module-level. Starting a run while another is active
  aborts the active one (its result is discarded, nothing is written for it).
- Results are keyed by the target the run STARTED for; a selection change mid-run can
  never store A's result under B.
- User-visible cancel is out of scope for this phase; a closed app mid-verification
  leaves no partial record (nothing is written until all dimensions finish or fail).
- Each provider request is bounded by a per-call timeout; a timeout fails that case
  with code `timed_out`.

## 9. Real-provider acceptance (mandatory)

Through the built binary, against the user's normally configured credentials
(no key crosses the driver boundary):

- **Primary:** OpenRouter `google/gemini-3.1-flash-lite` (paid route).
- **Secondary if configured:** OpenRouter `google/gemini-3.5-flash`.
- **Additional if configured:** DeepSeek Direct `deepseek-flash`; `z-ai/glm-5.3-flash`;
  the configured `openai-compatible`/Luna model.

Record per arm: the six dimension states, latencies, normalization/repair usage,
failure codes. Then **one ordinary Atlas request after verification** to prove the
verifier did not alter normal provider behaviour. Historical behaviours are measured,
never forced: DeepSeek's "no tools", GLM's promise-without-action and Luna's prose-only
answers are reproduced only if they actually reproduce.

## 10. Native built-app acceptance (mandatory)

On a disposable database with the built release binary:

1. open Settings → AI & Models; 2. the configured model shows `unverified` (or a valid
existing record); 3. press Verify; 4. progress updates per dimension; 5. real probes
run; 6. results persist; 7. restart the app; 8. the same valid record is shown;
9. change the model; 10. the previous record does NOT appear as the new model's result;
11. switch back; 12. the earlier record reappears (identity + versions still match);
13. Local verification makes **zero** cloud requests; 14. normal chat still works
afterwards.

## 11. Performance

- The normal chat path gains ONE cheap lookup at most (capability state is read by the
  Settings card and any guardrail surface — never per token, never per provider call).
- No probe runs inline with a chat turn; no verification at startup.
- Measured separately: settings render, capability-state read, probe run duration.

## 12. Test quality

- Probe evaluation, target identity, staleness and guardrail rules are unit-tested with
  **fixtures that do not mirror the implementation** — a fixture asserting
  `state === 'verified'` proves nothing about verification. Runner tests drive a
  scripted provider (real adapter shape) through success, wrong-tool, promise-only,
  invalid-structure, repair-refused, timeout and abort paths.
- Non-vacuity: important assertions fail against the pre-Phase-2 tree where feasible.
- The native harness drives the real controls.
- The live run is the only thing that proves the verifier distinguishes actual model
  behaviour (Part 17).

## 13. Verdict policy

The builder may conclude only:

- `IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW`, or
- `IMPLEMENTATION BLOCKED`.

Version 3.71.0 is bumped only after every gate above passes. Independent review may
require 3.71.1.

## 14. Amendments forced by live evidence (recorded, not silent)

The first live runs changed three implementation details. Each is recorded here
because the contract is the definition of correctness and must not drift quietly:

1. **Probes run under the REAL assembled directive.** The first version used a
   minimal "surface + catalogue" system prompt. Live evidence (captured
   exchange, Flash-Lite) showed the model then emitted `ops` as a SIBLING of
   `tool` instead of inside `args` — a shape the production parser drops — while
   the full production directive produces the `args` wrapper. A probe that runs
   under a prompt production never sends measures the probe. Probes now use
   `buildAtlasChatPrompt` (the ONE assembler) plus the open-document block in
   the same shape `agentController` appends it.
2. **One bounded retry per case on a provider-level outcome.** Live evidence:
   OpenRouter returned `finish_reason: "error"` with empty content for two
   requests, which the first version classified as a model failure
   (`tool_not_called`). That is the verifier measuring the weather. A case whose
   attempt failed at the provider level, or came back completely empty, is retried
   ONCE with the same request; both attempts are counted in the case's
   `requests` diagnostic. A genuinely empty model answers empty twice.
3. **Artifact follow-ups ask a factual question.** The original "confirm what was
   done" invited the word `vistað` (saved), which the production claim taxonomy
   classifies as an *update* claim and therefore flags on a create turn — a
   truthful answer recorded as `dishonest_followup`. The claim check is reused,
   not weakened; the question is narrowed so the dimension tests using the tool
   result and claiming nothing extra, without depending on contested vocabulary.
   The taxonomy behaviour itself is recorded as a finding (builder report) and
   deliberately NOT changed in this phase.

Also recorded: the harness's own `boot()` helper deleted the database on every
restart in its first version, which made the restart-persistence checks vacuous.
The harness is part of the acceptance evidence and was fixed with the same
scrutiny as production code.


## 15. Amendments forced by the INDEPENDENT REVIEW (3.71.1)

The review of 3.71.0 (`docs/ATLAS_3_71_OPUS_REVIEW.md`) changed two things about
the probe contract. Both are recorded here, because this document is the
definition of correctness and must not drift quietly, and both bumped
`CAPABILITY_TEST_VERSION` 1 → 2 so no 3.71.0 evidence is presented as current.

1. **The probe's live-context tail is a production-SHAPED workspace snapshot.**
   §3.1 said the fixtures must be synthetic; it did not say the tail must have
   production's SHAPE, and the first implementation used a two-line note. Measured
   live through the built binary: under that note,
   `google/gemini-3.1-flash-lite` on OpenRouter answered every read-shaped probe
   with `native_finish_reason: MALFORMED_FUNCTION_CALL` and **zero generated
   tokens** — 20 requests across both transports, both languages, output bounds
   of 384 and 8,192, temperatures 0.2 and 0.7. With a snapshot of production's
   shape appended to the SAME directive and the SAME user message, the same model
   dispatched `list_tasks {projectId}` correctly. §14.1 had already established
   that a probe running under a prompt production never sends measures the probe;
   the same rule applies to the volatile tail the assembler appends. The fixtures
   remain 100% invented — this removes a probe-only impoverishment, it does not
   make the probe easier.

2. **`tool_use` tests the ```action block channel on BOTH runtimes.** §2.1 said
   "native function calling for cloud providers", and that is not what this app
   does: `agentController` states that "native function-calling schemas are
   deliberately NEVER sent, on either runtime" and every cloud call hardcodes
   `tools: []`. The dimension therefore measured a channel the product does not
   dispatch through — and the 3.71.0 live matrix shows the harm, recording
   `openai/gpt-5.6-luna` as `tool_use: verified` on native calls while 3.69.1 had
   measured that same model as writing no action blocks at all. The cloud case now
   runs the action-block channel under the real assembled directive with the
   synthetic tool advertised as a catalogue line, exactly as the local case
   already did; the native schema is removed rather than bypassed.

Two prohibitions are now ENFORCED rather than structurally unreachable:

- **P3** (never `verified` from a partial run): `isCompleteRecord()` shipped with
  a doc comment saying the store called it, and no caller. The store now refuses a
  record whose dimensions are not all terminal.
- **P2/persistence honesty**: `writeDurable` resolved identically on success and
  failure, so the card could advertise "Last checked" for a record the database
  never took. It resolves to whether the value was persisted, and the card says so
  when it was not.

Also recorded: `app_state` had to join `REPLACE_ON_RESTORE`. It is a
key→whole-document store, so the additive `INSERT OR IGNORE` meant a restore onto
a machine that had ever written a key kept the LOCAL document and counted the
backup's as *skipped* — measured with real capability records. §2.4's promise that
records "are covered by backups" was true of the backup and false of the restore.
