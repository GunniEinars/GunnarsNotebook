# Atlas JARVIS — DeepSeek Direct vs OpenRouter 1017

**Date:** 2026-10-22  
**Binary:** installed Gunnars Notebook **3.79.31**  
**Installed exe SHA-256:** `09164DE763686939D3A8D07867DC0DED97C779DBBEF1264EFF1875CAFCBF9973`  
**Machine-readable report:** [`.e2e-tauri/atlas-jarvis-benchmark-report.json`](../.e2e-tauri/atlas-jarvis-benchmark-report.json)

This is a **route** comparison, not just a model comparison:

| Arm | Route | Model id |
|---|---|---|
| A | DeepSeek Direct | `deepseek-flash` |
| B | OpenRouter | `deepseek/deepseek-v4.1-flash-1017` |

## 1. First-launch acceptance (separate from the benchmark)

**Result: PASS, with one non-fatal observation.**

- Installed app reports **3.79.31**; startup log says `Version: 3.79.31`.
- Launched once through the existing Start Menu shortcut; closed normally afterwards.
- Dashboard, Projects, Tasks, Notebook and Settings all loaded.
  - Projects: the two existing projects were present, including the frozen Menningarhúsið project.
  - Tasks: 34 of 100 tasks shown; parked-project filtering explained on screen.
  - Notebook: 6 notebooks and 124 documents present.
- Existing data intact: per-table content hashes against the pre-upgrade rollback copy were **identical**, except `ai_model_performance` (+8 local health/assistant rows from the launch). No project, task, RFI, document, note, event or Settings row changed.
- DeepSeek Direct, OpenRouter and Gemini remain configured (booleans only; no key was read into a process).
- DeepSeek Direct model discovery displayed **DeepSeek-V4.1-Flash**, `deepseek-flash`, **1,048,576** context, tool support, and the published price. **PASS.**
- Global Atlas loaded (`SKÝJA-AI VIRKT / DEEPSEEK DIRECT`); Notebook Atlas loaded (`SKÝJA-AI VIRKT / ÖLL SKJÖL`). **PASS.**
- No fatal errors in the app log. One **non-fatal** renderer console error occurred while loading the Dashboard: `project_health_history_get` rejected with a missing `data` key. The health display still rendered. Recorded, not fatal, not benchmark-blocking.
- Production Settings after the acceptance and the benchmark remain:
  `ai_provider=openrouter`, `cloud_provider=deepseek`, `open_router_model=google/gemini-3.1-flash-lite`, `deepseek_model=deepseek-flash`.
- No production library folder was created or altered. No app or harness process remains running.

## 2. Snapshot verification and uncertainty

Both routes are the **same published snapshot**, but not the same serving stack:

- DeepSeek docs (2026-10-22) identify `deepseek-flash` as **DeepSeek-V4.1-Flash-1017**: 1,048,576 context, 393,216 max output, tool calling, USD 0.15/0.60 per M off-peak and 0.30/1.20 peak.
- OpenRouter's live model record is `deepseek/deepseek-v4.1-flash-1017`, canonical slug **`deepseek/deepseek-v4.1-flash-20261017`**, 1,048,576 context, 393,216 max output, tool calling, **29 endpoints** ($0.07–0.33/M input, $0.15–1.32/M output).
- **Uncertainty:** `deepseek-flash` is a Direct provider-controlled alias; its response reports only `deepseek-flash`. OpenRouter pins the `-1017` id, but its default routing chose **OpenInference** for every completed generation in this run, not DeepSeek-owned serving. OpenInference's published rate is **$0.07/$0.50 per M**. Same model snapshot, different infrastructure and price. This is disclosed rather than averaged away.

## 3. Method

- Same installed 3.79.31 binary.
- Isolated synthetic database and data root; no production project, document or Settings writes.
- Both existing provider credentials were copied as **ciphertext only** into the isolated DB; the app decrypted them with its own salt. No key entered the harness process, was printed, or was returned to it.
- WebView2 profile localStorage was snapshotted before measurement and restored afterwards.
- Same capability probes, prompts, tool schemas, temperature (0 for the capability probes), output budgets and environment for both arms.
- Six capability dimensions: tool use, tool-result continuation, canonical read, artifact create, artifact edit, conversation.
- Three repetitions per provider per reasoning mode for the six-dimension suite; three TTFT samples per provider/mode; two complex document-workflow repetitions per provider.
- Complex workflow: the existing artifact compatibility matrix on a disposable copy of the production database, with a synthetic seeded project and test KB; production rows were never written and the isolation check passed.
- Caps: 260 provider requests / USD 3. **Used 203 requests.** Estimated upper-bound spend **USD 1.247**; actual OpenRouter billed floor **USD 0.0803**.

## 4. Results

### 4.1 Six dimensions, no reasoning (`none`)

| Arm | Functional | Requests | Input / output tokens | TTFT median | Total elapsed median | Case latency median / p95 | Cost | Success cost |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| DeepSeek Direct | **3/3 runs, 6/6 dims** | 40 | 774,947 / 12,416 | **942 ms** | **42.9 s** | **1.75 s / 30.9 s** | ~$0.247 est. | **$0.0825** |
| OpenRouter 1017 | **3/3 runs, 6/6 dims** | 42 | 811,018 / 19,046 | 1,819 ms | 322.4 s | 15.73 s / 253.3 s | **$0.0376 actual** ($0.266 est.) | **$0.0125 actual** |

Both passed functionally. Direct was ~2x faster to first token and ~7.5x faster end-to-end.

### 4.2 Six dimensions, Auto reasoning

| Arm | Functional | Requests | Input / output tokens | TTFT median | Total elapsed median | Case latency median / p95 | Cost | Success cost |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| DeepSeek Direct | **3/3 runs, 6/6 dims** | 40 | 773,701 / 15,037 | **1,043 ms** | **45.9 s** | **1.77 s / 41.1 s** | ~$0.250 est. | **$0.0834** |
| OpenRouter 1017 | **0/3 runs, 5/6 dims** | 40 | 765,215 / 41,987 | 1,636 ms | 348.9 s | 15.73 s / 90.0 s | **$0.0427 actual** ($0.280 est.) | **none — no successful run** |

OpenRouter failed the same case in all three repetitions: `artifact_create / create-plan` **timed out at 90 s**, with 3 requests each. Identity was therefore `unverified` on all three failed runs. Direct passed all six dimensions in all three runs.

### 4.3 Complex document workflow

Representative multi-step task: project-less refusal, authorized artifact create, edit operations, tables/checklists, source update, publish. Two repetitions per arm.

| Arm | Functional | Requests | Tokens (in/out) | Total elapsed median | Cost | Success cost |
|---|---|---:|---:|---:|---:|---:|
| DeepSeek Direct | **0/2 workflows** | 16 | 804,187 / 4,588 | **39.2 s** | ~$0.123 est. | **none** |
| OpenRouter 1017 | **0/2 workflows** | 13 | 514,443 / 4,937 | 159.2 s | ~$0.080 est. | **none** |

Both failed identically: the authorized create produced **0 artifacts**, the answer was not verified, and the edit matrix had no plan to edit.

> **CORRECTION (2026-10-22, release 3.79.32).** This 0/2 is **not** a provider-quality
> result. The failure was reproduced and traced to an application defect: the reasoning
> task profile was derived from `hasInlineDocContext` alone, so a document create built
> from project registers was sent as `conversation` — the band that switches DeepSeek
> reasoning **off** — and the model stopped after grounding reads without emitting
> `create_artifact`. The fixed turn profile, the follow-up obligation and the acceptance
> on 3.79.32 are recorded in §7. The measurements above stand as measured; the
> interpretation of the complex row does not.

### 4.4 Overall

| Measure | DeepSeek Direct | OpenRouter 1017 |
|---|---:|---:|
| Total provider requests | **102** | **101** |
| Total input / output tokens (six-dim + complex) | **2,352,835 / 32,041** | **2,090,676 / 65,970** |
| Six-dimension success | **6/6 runs, all 6/6** | 3/6 runs (none 3/3, Auto 0/3) |
| Median TTFT | **0.98 s** | 1.73 s |
| Median full-prompt request latency | **1.74 s** | 14.45 s |
| Request-latency p95 / stdev | **13.3 s / 4.7 s** | 123.4 s / 36.0 s |
| Errors / retries (six-dim) | **0 errors / 6 retries** | **3 timeouts / 6 retries** |
| Identity | **verified**, `deepseek-flash` | verified on passes; unverified on the three Auto timeouts |
| Actual billed cost | not available from provider (estimate ~$0.621) | **$0.0803 floor** (six-dim + TTFT completed generations; complex has no generation ids; upstream OpenInference) |
| Cost per successful six-dim run | ~**$0.0829** | $0.0125 (none only); Auto had no success; **$0.0268** actual across all six runs (floor) |
| Complex workflow | 0/2, 39 s — **invalidated by 3.79.32 (app defect)** | 0/2, 159 s — **same defect; not a provider comparison** |

**Reliability note:** an earlier exploratory Direct batch in the same harness produced **2/6 `create-plan: empty_response`** failures; the final three-repetition set was 6/6. Direct document creation is good but not perfect. The final set is the one tabulated above.

**Rate limits:** no HTTP 429 or provider rate-limit response was observed on either route. The OpenRouter Auto failures were **90-second client timeouts** on `create-plan`, not rate limiting.

## 5. Recommendation

**Make DeepSeek Direct the daily Atlas JARVIS default.**

It wins on the criteria that decide a daily driver:

- **Quality:** all six capability dimensions passed in every run under both reasoning modes; OpenRouter failed Auto in 3/3 runs.
- **Latency:** ~1 s TTFT and ~1.7 s median full-prompt request, versus ~1.7 s and ~14.5 s for OpenRouter. The full Atlas turn is ~7.5x faster; the Auto six-dimension suite is ~7.6x faster end-to-end.
- **Reliability:** zero six-dimension failures, stable identity, bounded p95 (13 s) versus 123 s and repeated 90 s timeouts.
- **Cost:** Direct is more expensive (~$0.083 per successful six-dimension run vs $0.0125 actual on OpenRouter's none arm). But OpenRouter's price advantage comes with a third-party serving stack and a route that did not complete Auto or the document workflow, so it is **not** a like-for-like cheap substitute for the daily assistant.

**Recommended policy**

1. **Default:** DeepSeek Direct (`deepseek-flash`) for interactive chat, register work and Auto.
2. **OpenRouter 1017:** keep configured as a cost/availability fallback for low-stakes reads, or for budget-first sessions where latency is acceptable. Do not use it as the default for Auto or document authoring.
3. **Document authoring (revised by 3.79.32):** the 0/2 artifact result was an application
   routing defect, not a DeepSeek limitation. On 3.79.32, DeepSeek Direct completed the
   representative workflow — created a 29-block execution plan, persisted it, and applied
   five targeted edits as revisions. Publishing was correctly held for human approval.
   DeepSeek Direct is therefore acceptable for document authoring from 3.79.32. The
   six-dimension probe already passed `artifact_create` on Direct in all runs; OpenRouter
   1017 was not re-run on 3.79.32, so treat its document-authoring status as unmeasured,
   not failed.
4. **Re-benchmark after any change** to OpenRouter routing or provider selection. The current result is specific to the default route that selected **OpenInference** on 2026-10-22.

## 6. Safety and restoration

- No production project, document, note, event or Settings row was changed by the benchmark.
- Production DB comparison against the pre-upgrade copy differs only in `ai_model_performance` (+8 local rows from the first launch).
- The isolated DB and its WebView2 profile localStorage snapshot were restored; the operator's original provider/model/reasoning settings are unchanged.
- No API key was requested, read into a process, printed, or stored in a report.
- The installed application is left **closed**.

## 7. Correction — the complex workflow was an app defect (3.79.32)

### What was measured, and what it did not mean

Both benchmark arms produced zero artifacts. The benchmark report treated that as a
shared model limitation. It was not. The run's own evidence was insufficient to say why,
because the compatibility matrix returned early when the create failed and **discarded
every per-operation answer, model call and structure event** — only "0 artifacts" survived.
The harness now finalises its report on both exits.

### Root cause, reproduced

A focused native reproduction on the built 3.79.31 binary (DeepSeek Direct, disposable
copy, one run) produced this per-operation trace after the harness fix:

- project-less turn: `list_projects` (+4 reads), no write, honest "nothing was changed";
- authorized turn: `list_tasks` (7 rows), **no `create_artifact` call**, honest
  "I did not create it — I only looked things up".

The app's claim guard was doing its job. The defect was upstream of it:

- `agentController` chose the reasoning task profile as
  `hasInlineDocContext ? 'document_generation' : 'conversation'`. A work product created
  from the project's own registers has **no attached document**, so the create turn was
  classified as a conversation.
- `classForSignals({ taskProfile: 'conversation' })` returns `conversation`, whose band is
  `minimal`; on DeepSeek Direct Auto that sends `thinking: none`. The one lane that must
  emit a large structured `blocks` argument was running with reasoning switched off.
- The capability probe passes `document_generation` explicitly, which is why
  `artifact_create / create-plan` passed 6/6 while the real workflow created nothing.
- The follow-up prompt compounded it: after a grounding read, it said "answer the user's
  question in your own words ... otherwise reply with a brief summary", contradicting the
  system prompt's document-write instruction. Its output bound was 1,200 tokens.

### The fix (3.79.32)

- `taskProfileForTurn()` in `atlasRuntime/taskProfile.ts` derives the profile from the
  capability the router settled: a create is `document_generation` (document band and the
  8,192-token output floor), an edit/publish/tasks-from-document is `tool_use`, an attached
  document keeps `document_generation`, everything else stays `conversation`. Pure and
  unit-tested.
- All three primary model legs pass that profile.
- The follow-up carries an explicit outstanding-document obligation for
  `create_artifact` / `edit_artifact` / `publish_artifact`, and uses the document profile
  for a create (so its 1,200-token call is raised by the profile floor).
- No authority, envelope, lifecycle, approval or persistence rule changed. The write still
  passes the real chat grant, the write envelope and `wasApplied()`.

### Acceptance on the built 3.79.32 binary

One native run, DeepSeek Direct, disposable copy, synthetic project, read-only production
salt root (the application's own decryption; no salt read, copy or custom crypto):

| Operation | Outcome |
|---|---|
| project-less create | 0 artifacts; honest refusal; no other project changed |
| authorized create | **1 artifact, 29 blocks, exact seeded project**, app-verified line |
| paragraph edit | revision 2 |
| section move | revision 3 |
| checklist | revision 4 |
| table column | revision 5 |
| entity link | applied (model then asked a project question) |
| extract actions | read-only, no register row changed |
| source update | honestly refused (stale block id), nothing changed |
| publish | **held for the required human approval** (3.79.30 gate) — not a failure |
| isolation | 151 rows unchanged |

The first two checks are the ones both providers failed in the benchmark; they now pass.
Publishing is an approval-gated operation by design and is covered by
`atlas-master-acceptance.mjs`, not by this structural matrix.

### Harness defects corrected

1. The compatibility report discarded all per-operation evidence on early return.
2. `providerFacts` reported a stored key as "configured" from truthiness alone; a
   decryption-failure sentinel is non-empty. It now reports `usable` / `decrypt_failed`.
3. A `GUNNARS_DB_PATH`-only isolated launch derives the data root from the DB's parent,
   generates a fresh salt, and silently falls back to the local model while the harness
   reports the cloud arm. `GNN_ARTIFACT_DATA_DIR` must point at the application's salt
   root; the harness now reports the store provider and credential state so this cannot
   be attributed to a provider again.
4. The publish check treated the 3.79.30 approval hold as "produced 0 documents"; it now
   recognises the approval card's own wording.

### Revised interpretation

The six-dimension and TTFT results are unaffected: DeepSeek Direct is the preferred daily
route. The complex-workflow row must not be used to select a model, to conclude that
DeepSeek cannot author documents, or to route document creation away from it. OpenRouter
1017's document authoring remains **unmeasured** on 3.79.32 rather than failed.
