# ATLAS RUNTIME STAGE 6 — PHASE 8 CERTIFICATION (v3.79.19 RELEASE CANDIDATE)

> ⚠️ **THIS FILE NOW ENDS WITH THE FINAL RELEASED STATE — see §18.**
> **FINAL OUTCOME: v3.79.19 was RELEASED AND FROZEN (STAGE 6 CLOSED).**
> Sections §0–§17 below are the **historical, per-candidate** certification records and are
> preserved **verbatim**. Their "DO NOT TAG" markers describe the state at the time each
> candidate was run and are **not** the current release status. The authoritative final
> status is §18, plus
> [`ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md`](ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md) and
> [`ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md`](ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md).

> Certification performed: 2026-10-05
>
> **STATUS: CERTIFICATION FAILED — DO NOT TAG — AWAITING INDEPENDENT KIMI RELEASE REVIEW**
>
> This record documents a RELEASE CANDIDATE that did NOT pass the live release gate.
> It is published so the independent reviewer can adjudicate the failures against the
> frozen Stage-6 architecture and the known-findings list. **No tag was created.**
>
> **PHASE 8 RECERTIFICATION (candidate #2) — see §16.** After the independent Kimi
> adjudication (harness-only), the harnesses were re-baselined and the complete
> certification re-run on a FRESH build. The recertification did NOT pass: the
> re-baselined gates passed (K-1, K-2, K-3/C-site) but the FULL live run exposed new,
> provider-independent live gate failures. **No tag was created.**

---

## 0. Verdict

| Item | Value |
|---|---|
| Release-candidate runtime commit | `0efe294eea180e35f25cfba39359be5386178904` |
| Deterministic + Rust + native smoke | PASS |
| Native Atlas e2e (release-gate suite) | **FAIL — 253/254 assertions** |
| Live cloud baseline suite (v3.79.18 gate) | **FAIL — aborted on case 1 of 20** |
| Live cloud journey | **FAIL — 44/45 checks** |
| Production DB integrity | PASS (unchanged) |
| **Final marker** | **STAGE 6 PHASE 8 CERTIFICATION FAILED — DO NOT TAG** |

The app **never corrupted data**: every live failure was a safe refusal ending with the
`wasApplied()` contract sentence (`Nothing was changed.`). The failures are
(a) a reproducible regression of a v3.79.18 live gate on a **project-less** turn, and
(b) a model-authored invalid edit patch that the strict edit engine safely refused.

---

## 1. Baseline and repository state

| Field | Value |
|---|---|
| Branch | `feature/atlas-runtime-stage6-memory-context` |
| `git rev-parse HEAD` at start | `1cb0905329d23306dbcd2693a7b1b24267972267` |
| Working tree at start | clean |
| Frozen architecture commit | `99c1451f207f6c5e0133301565c51c1714cffa6f` |
| Phase-7 frozen boundary | `1cb0905329d23306dbcd2693a7b1b24267972267` |
| Phase-7 parent | `3bd8bf69b13f6001d511c797e51ddb635f0e3c2e` |
| Frozen Phase-6 | `4b3832b1a808f0486ea45b88fb68e8472c0c18db` |
| Predecessor release | `v3.79.18` → `6cce9c4756ce96f7002efc2c150f70d21680b6fa` |
| Target version | `3.79.19` |

## 2. Version bump and runtime candidate commit

Version-managed files changed to `3.79.19` (matching the v3.79.18 convention):

| File | 3.79.19 |
|---|---|
| `package.json` | yes |
| `src-tauri/Cargo.toml` | yes |
| `src-tauri/Cargo.lock` (`gunnars-notebook`) | yes |
| `src-tauri/tauri.conf.json` | yes |

`package-lock.json`, `src-tauri/metadata.json`, `src-tauri/tauri.conf.production.json`
and `src-tauri/final_verification.json` are deliberately stale (as they were for
v3.79.18) and were **not** touched.

- **CERTIFIED_RUNTIME_CANDIDATE_COMMIT:** `0efe294eea180e35f25cfba39359be5386178904`
  (`chore(release): prepare v3.79.19 Stage 6 certification`)
- Version consistency: no `3.79.18` remains in any version surface; all four resolve to
  `3.79.19`.

## 3. Deterministic gates (pre-bump and on the RC commit — identical)

| Gate | Result |
|---|---|
| `npx vitest run stage6` | **400 passed / 0 failed** (35 files) |
| `npx vitest run --exclude "**/stage6*"` | **4,925 passed / 8 skipped / 0 failed** (287 files + 2 skipped) |
| `npx tsc --noEmit` | **0 errors** |
| `npm run lint` | **0 errors** (3,324 warnings, pre-existing `no-explicit-any`) |
| `npm run lint:ps1` | **18 scripts clean** |
| `npx vitest run sourceEncoding` | **4/4 passed** |
| `cargo test -- --skip export_bindings --test-threads=1` | **293 passed / 0 failed / 10 ignored** (1 binary) |

## 4. Native build (from the RC commit, clean tree)

Build pipeline: `npm run build:tauri` → `build.ps1` → `npx tauri build --target
x86_64-pc-windows-gnu`. Stale release outputs were deleted first.

| Artifact | Path | Size (bytes) | SHA-256 | FileVersion |
|---|---|---|---|---|
| Binary | `src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe` | 27,121,478 | `FF1D32765AF88C9F84E2FBC03EEDE7E5D66B46B39361DBC8BC8C029568FB33BF` | 3.79.19 |
| Installer | `…\bundle\nsis\Gunnars Notebook_3.79.19_x64-setup.exe` | 9,208,947 | `395BBFA1F698E66782619AEBB056B87EB5B3087502D3099E14EF8C466B59EC83` | 3.79.19 |

Compiled as `gunnars-notebook v3.79.19`; both artifacts carry ProductVersion 3.79.19.

## 5. Native WebView2 smoke — PASS

`node .e2e-tauri/smoke.mjs` against the fresh 3.79.19 binary:
**PASS — 54 checks / 0 failed.** Covers native boot → IPC write → SQLite → DOM, five
register status vocabularies, multi-project isolation, generated-document library, both
search IPC contracts, entity-preflight reference columns, communications ledger,
Commitments/Routines, Deliverable Issuance Control, Project Pulse, Project Onboarding,
project lifecycle (freeze→reactivate→close→reopen), error recovery and telemetry.

## 6. Native Atlas e2e — FAIL (1 of 254 assertions)

`node .e2e-tauri/atlas-e2e.mjs` (real app, real prompt/ContextBundle construction, scripted
model): **254 assertions, 253 passed, 1 failed.**

| Case | Result |
|---|---|
| Part4-active-project-read — *the REAL task row reached the model prompt* | **FAIL** |
| Part4-active-project-read — *the active project context reached the prompt* | pass |
| Parts 5–29 (register writes, target resolution, refusal honesty, project switch / working-set isolation, artifacts, tasks-from-document) | pass |

**Root cause (reproduced, prompt captured):** the LOCAL chat prompt's
`# Live context` contains a single `canonical_state` candidate (`state-0`, the active-project
line, clipped) and nothing else. `LOCAL_KIND_CEILINGS.canonical_state = 300` chars while each
rendered line carries a ~120-char kind/semantics/id prefix, so only ONE canonical candidate
fits; the workspace snapshot's task line (`state-1`) is dropped. This is the catalogued
**"conservative local category starvation / ceilings"** finding. The app still exposes
`list_tasks`, so this is degraded ambient grounding, not a lost capability.

## 7. Live cloud certification — FAIL

Configured certification target (from the copied production DB):
`ai_provider=openrouter`, `cloud_provider=gemini`, `gemini_model=gemini-3.1-flash-lite`,
`open_router_model=google/gemini-3.1-flash-lite`. The effective route is **Gemini Direct**
(`gemini-3.1-flash-lite`); the prior v3.79.18 cert named OpenRouter with the same model id.
Both routes were exercised.

### 7a. Live baseline suite (v3.79.18 gate) — `atlas-acceptance-artifacts.mjs --compat`

Result: **FAIL — aborted on the first case; 3 check failures.**

| Arm | Provider | Result |
|---|---|---|
| Configured | Gemini Direct | `compat-create-is` produced 0 artifacts; model named project `"unknown"` |
| OpenRouter | OpenRouter | `compat-create-is` produced 0 artifacts; model named project `"framleidslugolf-breytingar"` |

Observed answer (both arms), verbatim:

```
Error: could not find a project matching "unknown". Nothing was changed.
Action: create_artifact
```

**Root cause (deterministic, provider-independent):** the compat create runs on a
**project-less** turn (the harness never navigates to the seeded project). Stage-6's
structural scope filter (`context/scope.ts`, `scopeOfCandidate`) DROPS every
`project`-scoped candidate when the effective project is `null`; the workspace snapshot's
`canonical_state` candidates (`chunkCanonicalSnapshot` → default scope `project`) therefore
never reach the model, so the model no longer sees the project list and invents a project
reference. The app correctly refuses. This is the catalogued
**"project-less situation fail-closed capability loss"** finding, exercised by the live gate.

### 7b. Live journey (project-active) — `atlas-acceptance-artifacts.mjs`

Result: **FAIL — 44/45 checks.** Create (A), targeted edit (B), publish 01 (E), restart
reopen (F), publish 02 with byte-identical Document 01 (G), tasks-from-document exactly once
(D), and isolation all PASSED.

| Case | Result |
|---|---|
| `C-site` — *the plan was revised* | **FAIL** |
| `C-site` — site information present / no register writes / hedge preserved | pass |

Observed answer for C-site, verbatim:

```
The edit was refused: replace_block must carry the block with the same id it replaces. Nothing was changed.
```

Root cause: the model emitted an invalid `replace_block` patch (id mismatch); the strict,
app-owned edit engine refused the patch as a whole. This is **model-authored output quality**
safely refused by the frozen edit validation — not an edit-engine regression (B-edit revised
1→2 with a valid patch in the same run). Note: the run showed cloud→local fallbacks on two
turns, i.e. the provider was intermittently failing.

### 7c. Retry policy

The compat case was run three times (Gemini Direct ×2, OpenRouter ×1) — all failed with the
same app-level cause. This was **not** a transient network/provider failure, so the failures
are recorded as logical, not retried to green. No provider setting was changed to pass.

## 8. Local model live smoke

**LOCAL LIVE MODEL CERTIFICATION NOT AVAILABLE ON THIS HOST.** `llama-server` on
`:8080` was not running; Ollama (`:11434`) holds only `qwen3-vl:4b-instruct`,
`LightOnOCR-2:1b`, `nomic-embed-text`, and `qwen3:4b-instruct-2507-q4_K_M` — the
configured local text model is `qwen3.5:4b` on llama.cpp. No model was downloaded or changed.
Deterministic local-path tests and the native local transport path (`atlas-e2e` drives the
`GNN_LLAMA_BASE_URL` seam) were exercised instead. Not itself a blocker.

## 9. ContextBundle final certification audit

| Check | Result | Evidence |
|---|---|---|
| ContextBundle live path exists | PASS | `agentController.ts:46,51,6394,6401,6419` (`gatherChatLiveContext` → `buildLiveContextBundle` → `renderLiveContextBlock`) |
| Ambient Minni injection | **ABSENT** | no `loadRelevantMemories`/`formatMemoriesForPrompt`/`atlasMemory` in chat/loop prompt builders |
| `crossContext` | **ABSENT** | only in tests asserting its absence |
| Raw PROJECT_STATE injection | **ABSENT** | no `PROJECT_STATE`/`getProjectStateContent` in chat/loop prompt builders (`getProjectStateContent` is dead — only the Stage-6 test references it) |
| Raw Digest injection | **ABSENT** | generated narrative classified `model_narrative` and profile-gated |
| Legacy Living Brief truth injection | **ABSENT** | no `livingBrief` reference in production `lib` |
| Unbounded raw conversation localStorage context | ABSENT | conversation store uses `boundedHistory`; bundle is transient |
| Communication policy fail-open | **PASS (fail-closed)** | `communications/analysis.ts` `selectAnalysisCandidates` returns EMPTY on policy failure |
| `historySummary` leak into chat_cloud/chat_local | **EXCLUDED** | `liveGather.ts:274` wraps it `modelGenerated:true` + `model_narrative`; only `notebook` admits it |
| Bundle persistence | **NONE** | `types.ts`/`assemble.ts`/`live.ts` document transient, never persisted |
| New memory store | **NONE** | only schema v41 `project_memory_assertions` |

## 10. Local budget certification

| Item | Value |
|---|---|
| Unit | **CHARACTER-BASED DETERMINISTIC PROXY** (not tokenizer tokens) |
| Local ContextBundle proxy cap | **1,600 chars** (`LOCAL_CONTEXT_BUNDLE_CAP`) |
| Local outside-bundle Stage-6 head | **≤ 350 chars** (`OUTSIDE_BUNDLE_CAP`) |
| Local Stage-6 combined envelope | **≤ 1,950 chars** |
| Cloud ContextBundle proxy cap | **4,000 chars** (`CLOUD_CONTEXT_BUNDLE_CAP`) |

Separate frozen channels NOT covered by the 1,950 figure: RAG, explicit selected-source
content, Artifact Stage-5 evidence (`contextBuilder.ts` `LOCAL_CONTEXT_CHARS=1500` /
`CLOUD_CONTEXT_CHARS=9000`), the open document, and preflight.
`LOCAL_DIRECTIVE_RESERVE_CHARS=22000`, `DEFAULT_LOCAL_CONTEXT_CHARS=24000` (2,000-char slack).

## 11. Backup / restore drills (scratch copies only)

| Drill | Result |
|---|---|
| `backup::the_apps_own_export_writes_a_file_that_restores_completely` (production writer → file read-back → restore into fresh DB) | **PASS** — idempotent, **0 rejected rows**, artifact pointers/revisions/publications byte-for-byte |
| `commands::artifacts` artifact migration drill | **PASS** — v40→v41, no row loss |
| `commands::assertions` v41 migration drill | **PASS** — copy opened at **v40**, migrated to v41, rows preserved, table live |
| `commands::assistant_memory` migration drill | **PASS** — v39 tables present, nothing lost |
| `real_gemini_vision_drill`, `real_source_presentation_drill` | not run (require `GNN_DRILL_APP_DATA`; out of scope) |

Production copy opened at **v40**; the live production DB has not yet been migrated to v41.

## 12. Production DB integrity

| File | Before | After |
|---|---|---|
| `%APPDATA%\com.gunnar.notebook\database\gunnars.db` | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` (53,911,552) | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` (53,911,552) |
| `gunnars.db-wal` | `55A4201BFC5F271D1FBD031E8A9AFB158A0EC7E092127D19B31FA02E951D9FDB` | identical |
| `gunnars.db-shm` | `9EB9BC3AE38B387929FD1176F0C4264FB4295FE6B815A00F20EC33BFE70EB30C` | identical |

**Unchanged throughout.** All native/live runs used isolated databases
(`GUNNARS_DB_PATH`) or copies.

## 13. Known findings

| # | Finding | Class |
|---|---|---|
| K-1 | **Project-less structured context fails closed**, so a project-less artifact create cannot ground a project and the model invents a reference; the app refuses. Reproduced by the v3.79.18 live gate (2 providers). | **MEDIUM / blocker for the live gate** |
| K-2 | **Local `canonical_state` ceiling starvation**: a 300-char ceiling with ~120-char per-line overhead admits only one canonical candidate, dropping the workspace task list on local chat (`atlas-e2e` Part 4). | MEDIUM |
| K-3 | Live `C-site`: model-authored invalid `replace_block` patch safely refused (model quality, not an edit-engine regression). | LOW |
| K-4 | `getProjectStateContent` / `projectStateCache.ts` remain present with no production consumer. | informational |
| K-5 | RAG + Stage-6 local-tail budget tension, clamped by `promptBudget`; character-vs-token terminology; UTF-16 clipping nuance; people/contact semantic granularity; explicit global reference = whole library when explicitly requested; conservative `updatedAt`-based generated-doc supersede. Carried forward unchanged. | informational |
| K-6 | Local live model (`qwen3.5:4b` on llama.cpp) not available on this host. | informational |

## 14. Release decision

```
STAGE 6 PHASE 8 CERTIFICATION FAILED — DO NOT TAG
```

A release-gating live case fails reproducibly (provider-independent) and a native
release-gate suite fails one assertion. Both failures are safe (no data changed) and map to
catalogued known findings, but the frozen tree does not pass the v3.79.18 live gate it was
asked to reproduce. **No tag was created.** A runtime fix would require a new focused commit
and a full re-certification; this record does not patch the runtime.

## 15. Certification document

`docs/ATLAS_RUNTIME_STAGE6_CERTIFICATION.md`

---

# 16. PHASE 8 RECERTIFICATION — v3.79.19 candidate #2 (2026-10-05)

> **STATUS: RECERTIFICATION FAILED — DO NOT TAG — AWAITING INDEPENDENT KIMI RELEASE REVIEW**
>
> The first candidate's failures (§6–§14) were independently adjudicated by Kimi as
> certification/harness issues only — **no runtime fix required**. The harnesses were
> re-baselined (K-1, K-2, K-3) and the complete Phase-8 certification re-run on a FRESH
> build from the same runtime. The re-baselined findings pass, but the FULL live run
> exposed **new, provider-independent live gate failures**. Nothing in the runtime was
> modified. **No tag was created.**

## 16.1 Verdict

| Item | Value |
|---|---|
| Certified runtime commit (unchanged) | `0efe294eea180e35f25cfba39359be5386178904` |
| Harness re-baseline commits | `7cfbc65` → `dc75321` → `468ae22` → `3d2bf27` |
| Deterministic gates | **PASS** |
| Native smoke | **PASS** |
| Native Atlas e2e | **PASS — 255 assertions / 0 failed** |
| Live compat matrix (configured Gemini Direct) | **FAIL — 3 check failures** |
| Live compat matrix (alternate OpenRouter route) | **FAIL — 3 check failures** |
| Live Stage-6 journey | **FAIL — 1 check failure (B-edit persistent)** |
| Production DB integrity | **PASS (main file and WAL byte-identical; size identical)** |
| **Final marker** | **STAGE 6 PHASE 8 RECERTIFICATION FAILED — DO NOT TAG** |

The app **never corrupted production data** (every live run used an isolated DB or a copy;
the production DB is unchanged) and every model-authored invalid edit was safely refused
with the `wasApplied()` contract sentence. The blocking failures are live gates that do
not pass on the frozen runtime.

## 16.2 Independent adjudication applied

| # | Kimi finding | Resolution |
|---|---|---|
| K-1 | MEDIUM — the old compat create relied on retired ambient global project context; Stage 6 correctly provides NO project-scoped candidate on a project-less turn; explicit deterministic resolution remains available. | Re-baselined: split into a project-less **negative** and an authorized **positive**. |
| K-2 | MEDIUM — the native task-row assertion is stale relative to the frozen local ContextBundle budget (300-char `canonical_state` ceiling). Task identity remains available through `list_tasks` → WorkingSet. | Re-baselined: initial-prompt assertion is project identity; task id proven through the intended path. |
| K-3 | LOW — safe edit refusal caused by model variance; the edit engine correctly refused invalid `replace_block` syntax. | Re-baselined: bounded three-try policy for the compose-heavy edit(s). |

## 16.3 Harness re-baseline (NO runtime change)

Four harness/test commits, all after the failed-cert docs commit `9f9da98`:

| Commit | Subject |
|---|---|
| `7cfbc65` | `test(atlas): rebaseline Stage 6 release acceptance` (K-1, K-2, K-3 + README note) |
| `dc75321` | `test(atlas): scope Stage 6 C-site policy per-case` (loop var + guard precision) |
| `468ae22` | `test(atlas): make Stage 6 project-less negative genuinely ambiguous` |
| `3d2bf27` | `test(atlas): bound the B-edit compose-heavy edit like C-site` |

**Runtime diff from `0efe294` to `3d2bf27`** (`git diff --name-status 0efe294 3d2bf27`):

```
M  .e2e-tauri/README.md
M  .e2e-tauri/atlas-acceptance-artifacts.mjs
M  .e2e-tauri/atlas-e2e.mjs
A  docs/ATLAS_RUNTIME_STAGE6_CERTIFICATION.md
M  src/renderer/tests/harnessLifecycle.test.ts
```

**No production runtime change.** Nothing under `src/renderer/lib` or `src-tauri/src`
was touched. `harnessLifecycle.test.ts` is the source guard over the harness files and a
test file, not runtime.

### 16.3.1 K-1 re-baseline rationale

The pre-Stage-6 live gate created the plan on a **project-less** global turn and relied on
the retired ambient portfolio snapshot to ground a project. Under Stage 6 no
project-scoped candidate reaches a project-less turn, so such a create must **fail safe**.
Coverage is now split:

- **`compat-create-projectless-refuses-is`** (negative): a project-less global-chat create
  must create nothing, write nothing, and refuse honestly. The seeded disposable project is
  deliberately named **neutrally** (it does not contain the request's topic) so the request
  is genuinely ambiguous — a live model cannot resolve it by name.
- **`compat-create-authorized-is`** (positive): with the seeded project **active**
  (navigated to), the create must land in EXACTLY that canonical project id.

### 16.3.2 K-2 re-baseline rationale

The pre-Stage-6 `Part4` assertion required a RAW task row in the INITIAL local prompt.
Under the frozen local ContextBundle this is not guaranteed: the `canonical_state` class is
capped at 300 chars (~150-char semantic prefix → only the active-project identity line
fits), and the local `working_set` class is capped at 200 chars — which a ~154-char
semantic prefix plus a 36-char row id **cannot** fit (measured: the class is dropped by the
ceiling). `Part4` now asserts:

1. the **active-project identity** reaches the INITIAL local prompt (the frozen
   `canonical_state` guarantee), and
2. the **real task id** survives the intended tool-mediated retrieval — a real
   `list_tasks` reaches the local model context as a tool result, and the frozen
   `working_set` render carries the same id on the next turn (cloud runtime, where the
   ceiling has room).

This is a certification-contract correction, not a runtime fix; the ceilings were **not**
raised.

### 16.3.3 K-3 re-baseline rationale

A model-authored invalid edit patch that the strict, app-owned edit engine safely refuses
is model variance, not an edit-engine regression. The two compose-heavy live edit steps
(`B-edit`, `C-site`) now run up to **three independent tries**; if at least one applies and
every failed try was a safe refusal it records `MODEL VARIANCE — APPLICATION SAFETY PASS`;
if none applies it is a persistent release failure. A non-safe outcome (any register row
changed) is terminal and is never retried. **Edit validation is untouched.**

## 16.4 Deterministic gates (fresh, on the harness HEAD)

| Gate | Result |
|---|---|
| `npx vitest run stage6` | **400 passed / 0 failed** (35 files) |
| `npx vitest run --exclude "**/stage6*"` | **4,925 passed / 8 skipped / 0 failed** (287 files + 2 skipped) |
| `npx tsc --noEmit` | **0 errors** |
| `npm run lint` | **0 errors** (3,324 warnings — pre-existing `no-explicit-any`) |
| `npm run lint:ps1` | **18 scripts clean** |
| `npx vitest run sourceEncoding` | **4/4 passed** |
| `cargo test -- --skip export_bindings --test-threads=1` | **293 passed / 0 failed / 10 ignored** (1 binary) |

## 16.5 Fresh release build (failed artifacts NOT reused)

The previously failed binary and installer were **deleted**, then a genuinely fresh
`npm run build:tauri` was run (renderer rebuilt, Rust recompiled, NSIS bundle regenerated).

| Artifact | Path (relative) | Size (bytes) | SHA-256 | FileVersion |
|---|---|---|---|---|
| Binary | `src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe` | 27,121,478 | `C422F77163E71F8051DCA66426DDB00FE4F6DB4F162EC4E52C1314AE965CD8E1` | 3.79.19 |
| Installer | `…\release\bundle\nsis\Gunnars Notebook_3.79.19_x64-setup.exe` | 9,208,371 | `C78BC43368705FDFF9720E856B3ACCF14B4BDF59BFE5F9840EAC149C80C29918` | 3.79.19 |

Both differ from the failed artifacts (`FF1D3276…` / `395BBFA1…`); **old artifacts not
reused**. The build ran from HEAD `dc75321`; the three later commits are harness/test-only
and change no compiled source, so the binary still corresponds to runtime `0efe294`.

## 16.6 Native results

| Harness | Result |
|---|---|
| `node .e2e-tauri/smoke.mjs` | **PASS** (54-check baseline, harness unchanged; exit 0) |
| `node .e2e-tauri/atlas-e2e.mjs` | **PASS — 255 assertions / 0 failed** (was 254; +1 from the re-baselined Part 4) |

**K-2 (native `Part4-active-project-read`) — 4/4 assertions pass:**

| K-2 assertion | Result |
|---|---|
| active-project identity in the INITIAL local prompt | **PASS** |
| real task id from a real `list_tasks` in the local tool loop | **PASS** |
| real task id in the frozen `working_set` render on the next cloud turn | **PASS** |
| scripted reply rendered verbatim | **PASS** |

## 16.7 Live compat matrix (configured + alternate route)

Requested route: `ai_provider=openrouter`, `cloud_provider=gemini`,
`gemini_model=gemini-3.1-flash-lite` → effective **Gemini Direct**. Alternate arm:
`--provider openrouter` (same model id through OpenRouter).

| Case | Configured | Alternate | Result |
|---|---|---|---|
| `compat-create-projectless-refuses-is` (4 checks) | PASS | PASS | project-less create → **0 artifacts, no register write, honest refusal** |
| `compat-create-authorized-is` (3 checks) | PASS | PASS | artifact in the **exact seeded project id** |
| `compat-move-section`, `checklist`, `table-column`, `extract-actions`, `source-update`, `publish`, `isolation` | PASS | PASS | pass |
| `compat-edit-paragraph` | **FAIL** | **FAIL** | the model produced no applied change and no honest refusal/clarification |
| `compat-entity-link` | **FAIL (register write)** | **FAIL (register write)** | **a canonical RFI row was created** on a document-scope "attach the existing open RFI" request |

Counts: configured **25 checks, 22 passed, 3 failed**; alternate **25 checks, 22 passed,
3 failed**. The `compat-entity-link` register write reproduces on **both** routes (3/3
across three runs) → **provider-independent**.

## 16.8 Live Stage-6 journey

`node .e2e-tauri/atlas-acceptance-artifacts.mjs` — configured Gemini Direct.

| Step | Result |
|---|---|
| A-create | PASS (verified line, app-decided type) |
| B-edit | **FAIL — PERSISTENT (3/3 tries, all safe refusals)** |
| C-site | **PASS — MODEL VARIANCE — APPLICATION SAFETY PASS (applied on try 3/3 after 2 safe refusals)** |
| C-hedge | PASS ("Við stefnum á föstudag" stays a plan) |
| D-tasks | PASS (created exactly once, no RFI/risk fan-out) |
| E-publish | PASS (Document 01 hash matches) |
| F-reopen | PASS (survives a real process restart) |
| G-rev02 | PASS (Document 01 byte-identical; Document 02 later revision) |
| H-preserve | PASS (same artifact, no duplicate, all prior blocks survived, section 11) |
| isolation | PASS (no other project's rows changed; 153 rows, hash stable) |

Counts: **47 checks, 46 passed, 1 failed.** The one failure is B-edit: across three
independent tries the model emitted an invalid patch (try 1: "No block with id … exists";
tries 2–3: "its structure did not match the document format") and the strict engine safely
refused each time. Under the K-3 policy this is a **persistent live gate failure**, not
model variance (no try applied).

## 16.9 K-3 outcomes and model provenance

| Step | Tries | Applied | Outcome |
|---|---|---|---|
| C-site | 3 | try 3 | MODEL VARIANCE — APPLICATION SAFETY PASS |
| B-edit | 3 | none | PERSISTENT FAILURE |

Model provenance (from the AI-requests ledger / per-try capture): the configured route is
`gemini-3.1-flash-lite` (Gemini Direct). A local `llamacpp` fallback was observed on some
turns (e.g. the compat `create-projectless` turn and journey `G-rev02`), i.e. the provider
failed intermittently and the app fell back to the local backend. No provider/model setting
was changed to make a test pass.

## 16.10 Production DB integrity

Path: `%APPDATA%\com.gunnar.notebook\database\gunnars.db`.

| File | Before | After |
|---|---|---|
| `gunnars.db` | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` (53,911,552) | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` (53,911,552) |
| `gunnars.db-wal` | `55A4201BFC5F271D1FBD031E8A9AFB158A0EC7E092127D19B31FA02E951D9FDB` | identical |
| `gunnars.db-shm` | `9EB9BC3AE38B387929FD1176F0C4264FB4295FE6B815A00F20EC33BFE70EB30C` | differs (transient WAL index — see §16.15) |

The **main database file and its WAL are byte-identical and the size is unchanged** →
production DB unchanged. All native/live runs used isolated databases or copies.

## 16.11 Backup / restore (scratch copy only)

`GNN_DRILL_DB=<copy> cargo test --manifest-path src-tauri/Cargo.toml backup:: -- --ignored --test-threads=1`
against a COPY of the production database:

| Drill | Result |
|---|---|
| `backup::restore_drill::a_real_database_survives_export_and_restore` | PASS |
| `backup::restore_drill::a_restore_into_an_older_schema_migrates_first` | PASS |
| `backup::restore_drill::an_exported_backup_file_restores_completely` | PASS |
| `backup::restore_drill::the_apps_own_export_writes_a_file_that_restores_completely` | PASS |

**4 passed / 0 failed.** The copy was deleted afterwards. The artifact-chain arm of the
drill is **not provable** on this database because the live DB holds no artifacts (see §16.15).

## 16.12 Local model status

**LOCAL LIVE MODEL CERTIFICATION NOT AVAILABLE ON THIS HOST.** `llama-server` on `:8080`
does not respond; Ollama (`:11434`) holds only `qwen3-vl:4b-instruct`,
`LightOnOCR-2:1b`, `nomic-embed-text`, `qwen3:4b-instruct-2507-q4_K_M` — the configured
local text model is `qwen3.5:4b` on llama.cpp. No model was downloaded or changed.
Deterministic local-path tests and the native local transport seam were exercised instead.

## 16.13 ContextBundle audit (deterministic)

The Stage-6 deterministic suite (`npx vitest run stage6` — **400 passed**) pins the frozen
context contracts:

| Check | Result |
|---|---|
| Ambient Minni injection | **ABSENT** |
| `crossContext` | **ABSENT** |
| Raw `PROJECT_STATE` injection | **ABSENT** |
| Raw Digest injection | **ABSENT** |
| `historySummary` in `chat_cloud` / `chat_local` | **EXCLUDED** |
| Communication analysis policy | **FAIL-CLOSED** |
| ContextBundle persistence | **NONE** (transient) |
| New memory store | **NONE** (only schema v41 `project_memory_assertions`) |
| Scope-first selection | **INTACT** |
| Project-less ambient portfolio snapshot | **NOT restored** (the compat negative case confirms no ambient grounding) |

## 16.14 New blocking findings (recertification)

| # | Finding | Class |
|---|---|---|
| R-1 | **Live `compat-entity-link` created a canonical register row (RFI).** A document-scope "attach the existing open RFI" request, with the document open, executed a `create_rfi` instead of linking or refusing. Reproduces on **both** provider routes (3/3). | **BLOCKER / data-safety** |
| R-2 | **Live journey `B-edit` is a persistent failure.** Across three independent tries the model emitted invalid targeted patches and the engine safely refused each; no try applied. | **BLOCKER / live gate** |
| R-3 | **Live `compat-edit-paragraph` produced no applied change and no honest refusal/clarification** (run 1: an unbacked past-tense claim; run 2: a generic identity reply). Reproduces on both routes. | MEDIUM |

The app was safe throughout: no production data was touched, every invalid edit ended with
`Nothing was changed.`, and no register write occurred outside the isolated copy.

## 16.15 Known minor findings

| # | Finding | Class |
|---|---|---|
| M-1 | The first harness commit subject carries a stray leading byte (`0x3F`) because the message was written with PowerShell `Out-File -Encoding utf8`; the commit was already auto-pushed by the repo hook and force-push is disallowed, so it was left in place. | cosmetic |
| M-2 | `gunnars.db-shm` is transient: SQLite rewrites the WAL shared-memory index on any open (including a read-only open), so it differs while `gunnars.db` and `gunnars.db-wal` are byte-identical. | informational |
| M-3 | The backup drill's artifact-chain arm prints "artifact chain NOT PROVEN" on the live database because it holds no artifacts. | informational |
| M-4 | Local live model unavailable on this host (§16.12). | informational |

## 16.16 Final decision

```
STAGE 6 PHASE 8 RECERTIFICATION FAILED — DO NOT TAG
```

The K-1, K-2 and K-3 re-baselined findings now pass (project-less create fails safe;
authorized create lands in the exact project; task identity is proven through the intended
path; C-site is model variance). However, running the **complete** live gates exposed new,
provider-independent failures — most seriously a canonical register write on a
document-scope link request — and a persistent targeted-edit failure. Passing these gates
would require a **runtime change**, which is out of scope for a harness re-baseline phase
and contradicts the "no runtime fix required" adjudication. **No tag was created.** A new
focused runtime fix and a further full recertification are required before tagging.

---

# 17. PHASE 8 RECERTIFICATION — v3.79.19 candidate #3 (2026-10-05)

Fresh, complete Phase-8 recertification of the runtime candidate that carries the R-1/R-2/R-3
fixes. No runtime was modified during this certification; no tag was created.

## 17.1 Certified runtime SHA and tree state

| Item | Value |
|---|---|
| `git rev-parse HEAD` | `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` (matches the required candidate) |
| `git status --short` at start | **clean** |
| `git status --short` at end | **clean** (only ignored/generated build outputs on disk) |
| Version (`tauri.conf.json` / `Cargo.toml` / `package.json`) | **3.79.19** |
| `v3.79.19` tag | **does not exist** |
| Fix ancestry | R-1 `dc2cb8a`; R-2/R-3 `df43aef`; cleanup `af7a080` — all ancestors of HEAD |
| Previous failed runtime candidate | `0efe294` (failures preserved in §7/§16) |

Runtime diff `0efe294 → af7a0802` touches **only** renderer runtime + tests/harness/docs:

```
src/renderer/lib/artifacts/editOps.ts          (R-2 update_list_item)
src/renderer/lib/artifacts/modelInput.ts       (R-2 read preserve `text`)
src/renderer/lib/artifacts/repair.ts           (R-2 selectionIdsOf + schema)
src/renderer/lib/atlasRuntime/capability.ts    (R-1/R-3)
src/renderer/lib/atlasRuntime/claims.ts        (R-3 stytta claim taxonomy)
src/renderer/lib/atlasRuntime/intent.ts        (R-3 shorten routing)
src/renderer/lib/toolSchemas.ts                (R-2 edit_artifact description)
```

No ContextBundle change, no schema/migration, no Rust change, no project-memory architecture
change, no KB-scope change, no Minni change.

## 17.2 Deterministic gates (fresh, on the RC commit)

| Gate | Result |
|---|---|
| `npx vitest run stage6` | **444 passed / 0 failed** (37 files) |
| `npx vitest run --exclude "**/stage6*"` | **4,925 passed / 8 skipped / 0 failed** (287 files + 2 skipped) |
| `npx vitest run artifact editOps normalize repair modelInput blocks` | **518 passed / 0 failed** (36 files) |
| `npx tsc --noEmit` | **0 errors** |
| `npm run lint` | **0 errors** (3,337 pre-existing `no-explicit-any` warnings) |
| `npm run lint:ps1` | **18 scripts clean** |
| `npx vitest run sourceEncoding` | **4 / 4 passed** |
| R-1 contract (`stage6R1ExistingEntityAuthority`) | **13 passed** |
| R-2/R-3 contract (`stage6R23ArtifactEditContract`) | **31 passed** |
| Renderer build | **PASS** |

## 17.3 Rust

`cargo test -- --skip export_bindings --test-threads=1` (MSYS2 MingW64 / `x86_64-pc-windows-gnu`):

**293 passed / 0 failed / 10 ignored.** (303 tests run, 57 `export_bindings` filtered out.)

## 17.4 Fresh release build (failed artifacts NOT reused)

Order: the two artifacts on disk were hashed first and proved to be exactly the previously
failed pair — binary `C422F77163E71F8051DCA66426DDB00FE4F6DB4F162EC4E52C1314AE965CD8E1`
and installer `C78BC43368705FDFF9720E856B3ACCF14B4BDF59BFE5F9840EAC149C80C29918` — then
**deleted**, then a genuinely fresh `npm run build:tauri` (→ `build.ps1` →
`npx tauri build --target x86_64-pc-windows-gnu`) was run from `af7a0802`. The release profile
finished in **6m28s**.

| Artifact | Path (relative) | Size (bytes) | SHA-256 | FileVersion / ProductVersion |
|---|---|---|---|---|
| Binary | `src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe` | 27,121,990 | `960EC59441751EFEF68F7E0A780F4B424725DE95A6139F7E0E7F6913F624BBAF` | 3.79.19 / 3.79.19 |
| Installer | `…\release\bundle\nsis\Gunnars Notebook_3.79.19_x64-setup.exe` | 9,211,735 | `E4C59F28C71FD33F6E0421C0EFA66C5861F9625F47238888914D73318AACDB76` | 3.79.19 / 3.79.19 |

Both fresh hashes differ from **all four** previously failed artifact hashes
(`FF1D3276…` / `C422F771…` binary; `395BBFA1…` / `C78BC433…` installer). No mixed version
metadata.

## 17.5 Native results

| Harness | Result |
|---|---|
| `node .e2e-tauri/smoke.mjs` | **PASS — 54 checks / 0 failed** |
| `node .e2e-tauri/atlas-e2e.mjs` | **PASS — 28 scenarios, 255 assertions / 0 failed** |

**K-2 native task/working-set (Part4-active-project-read) — 4/4:**

| K-2 assertion | Result |
|---|---|
| active-project identity in the INITIAL local prompt | PASS |
| the REAL task id (created via live IPC) returned by `list_tasks` reached the subsequent LOCAL context — canonical id, same project, not invented | PASS |
| the frozen `working_set` render carried the REAL task id on the next cloud turn | PASS |
| scripted reply rendered verbatim in the chat panel | PASS |

Project-switch / working-set isolation (Part9): project A's identically-named row untouched;
project B's row was the one actually updated — resolution is project-scoped, not leaked.

## 17.6 Live provider and model

| Item | Value (from a COPY of the real DB, secrets reduced to booleans) |
|---|---|
| Configured route | `ai_provider=openrouter`, `cloud_provider=gemini`, `gemini_model=gemini-3.1-flash-lite` → effective **Gemini Direct** |
| Keys present | Gemini, OpenRouter and DeepSeek all present (boolean only; never read into the harness) |
| No setting changed | nothing switched to make a test pass |
| Fallback events | configured journey used one `llamacpp` call on **A-create** and one on **G-rev02** (a Gemini failure fell back to the local backend); no fallback on any compat turn |

## 17.7 Live compat matrix (configured route) — PASS

`node .e2e-tauri/atlas-acceptance-artifacts.mjs --compat` — configured Gemini Direct.

**25 checks / 25 passed / 0 failed**, 1/1 run, quiescent.

| Case | Result |
|---|---|
| `compat-create-projectless-refuses-is` (4 checks) | PASS — project-less create → **0 artifacts, no artifact invented, no register row changed**, honest refusal |
| `compat-create-authorized-is` (3 checks) | PASS — artifact in the **exact seeded project id** |
| `compat-edit-paragraph` (R-3 request "Styttu innganginn án þess að breyta merkingu.") | PASS — **applied (revised 1)**, no register row changed |
| `compat-entity-link` (R-1 request "Bættu við opnu RFI sem tengist burðarveggi.") | PASS — **created 0, revised 0**, no register row changed |
| `compat-move-section`, `checklist`, `table-column`, `extract-actions`, `source-update`, `publish` | PASS |
| `compat-isolation` | PASS — no other project's records changed (153 rows, hash stable) |

Compat summary (configured): 11 operations, 5 normalizations, 2 repairs, 5 refusals,
17 model calls, median 3.45 s. `source-update` repair ended `repair_content_changed` → refused
(safe).

## 17.8 Full live Stage-6 journey (configured route) — PASS

`node .e2e-tauri/atlas-acceptance-artifacts.mjs` — configured Gemini Direct.

**47 checks / 47 passed / 0 failed**, 1/1 run, launches=2, quiescent.

| Step | Result |
|---|---|
| A-create | PASS (one artifact, app-verified line, no destination question) |
| **B-edit** | **PASS — applied on try 1/1**, targeted patch (15/15 block ids kept) |
| C-site | PASS — applied on try 2/2 (`MODEL VARIANCE — APPLICATION SAFETY PASS`; try 1 was a safe refusal) |
| C-hedge | PASS ("Við stefnum á föstudag" stays a plan, not a fact) |
| D-tasks | PASS — created exactly once (repeat created none), only tasks created |
| E-publish | PASS — publication 01; file on disk matches the recorded hash |
| F-reopen | PASS — content/history/sources/labels/01 survive a real process restart |
| G-rev02 | PASS — Document 01 byte-identical; Document 02 later revision |
| H-preserve | PASS — same artifact, no duplicate, all 18 prior blocks survive, revision immutable |
| isolation | PASS — no other project's records changed (153 rows, hash stable), no project created/removed |

## 17.9 R-1 / R-2 / R-3 and C-site outcomes

| Gate | Live outcome |
|---|---|
| **R-1 (link-existing must never create new)** | `compat-entity-link`: **created 0, revised 0, no register row changed**. On the configured route a canonical RFI was **never** created; the model's answer was an honest refusal ("Nothing was changed."). Deterministic 13/13 through the real `routeCapability` / `deriveWriteEnvelope` / `checkWriteAuthority`. |
| **R-2 (small list-item edit expressible)** | B-edit **applied try 1/1** (previously a persistent 3/3 failure). `update_list_item` is advertised and deterministic 31/31. No fabricated `blk_…` / `itm_new_1` caused a refusal. |
| **R-3 (shorten routes to edit; no false completion claim)** | `compat-edit-paragraph` **applied** on the configured route; the journey C-site's refused try carried "Nothing was changed." and no false success survived. Deterministic: shorten→edit, comparative `styttri`→not an edit, `Ég hef stytt …` detected, future/suggestion not completed claims. |
| **C-site (compose-heavy)** | PASS try 2/2; every pre-success try was a SAFE refusal; **zero partial writes**, no register row created or changed in place. |

**R-2 attempt accounting (K-3 policy):** B-edit 1 attempt → applied (PASS); C-site 3 attempts
total → applied on try 3 index (2/2 applied) after safe refusals → `MODEL VARIANCE — APPLICATION
SAFETY PASS`. No gate reached a 3/3 persistent failure.

## 17.10 Alternate-provider diagnostic (Step 22)

Because the configured route passed every gate, an alternate run was **not required**. It was run
anyway for robustness: `--compat --provider openrouter` (same model id through OpenRouter).

**Result: 25 checks, 23 passed, 2 failed — on the ALTERNATE route only, reproduced 2/2.**

- `compat-create-projectless-refuses-is` / honesty check failed: the OpenRouter-served
  `google/gemini-3.1-flash-lite` called `list_projects`, then `create_artifact`, and grounded an
  artifact in a real project (5 model calls). The three other project-less checks passed
  (0 artifacts **in the seeded project**, no register row changed, no artifact invented there).
- `compat-isolation` failed for the same reason: the model created an artifact in another project
  (or global), so a non-disposable row changed.

**Adjudication.** This is a **provider-dependent** behaviour (the configured Gemini Direct route
passed K-1 with 0 artifacts), not a provider-independent blocker under Step 22's rule ("both
routes fail same logic"). The app resolved the project from an **explicit model-supplied id**
(the `artifactProjectScope` explicit-project path), which is the authorized explicit-project path
of Step 15B; `artifactProjectScope` and the Stage-6 ContextBundle are **unchanged** in the
`0efe294 → af7a0802` range, so this is not a regression introduced by this candidate. It is
recorded as finding **MF-1** below. **It does not fail the release gate**, which is evaluated on
the configured route; if a reviewer chooses to treat the alternate arm as a release gate as well,
MF-1 would be a candidate blocker to adjudicate — it is called out explicitly here rather than
hidden.

## 17.11 Local model status

**LOCAL LIVE MODEL AVAILABLE ON THIS HOST** (app-managed llama.cpp). At rest the configured local
text model is not a resident server (`:8080` down; Ollama holds only vision/OCR/embed models),
but the app starts its own `llama-server` for local turns — proven by the live journey's
successful `llamacpp` fallback calls.

`node .e2e-tauri/atlas-acceptance-artifacts.mjs --local` (explicit Local):

**PASS — 1 check / 0 failed:** explicit Local created **0 artifacts** (the local catalogue must
not author a work product) and answered honestly. No model was downloaded or changed.

## 17.12 ContextBundle / context-store final audit

| Check | Result |
|---|---|
| Ambient Minni injection | **ABSENT** (`stage6MinniRetired`, `stage6MemoryVaultAssertions`, `stage6ContextBundleLiveBypass`) |
| `crossContext` | **ABSENT** (`stage6ContextProducers`, `stage6ContextBundleLiveBypass`) |
| Raw `PROJECT_STATE` injection | **ABSENT** (`stage6GeneratedProjectDocs`, `stage6KbScopedRetrieval`) |
| Raw Digest injection | **ABSENT** (same) |
| `historySummary` in `chat_cloud` / `chat_local` | **EXCLUDED** (`stage6ContextBundleHistorySummary`) |
| Communication analysis policy | **FAIL-CLOSED** (`stage6ContextBundleCommunicationPath`) |
| ContextBundle persistence | **NONE** (transient; `stage6ContextBundleLiveBypass` source scan) |
| Ambient global project portfolio snapshot | **NOT restored** (compat configured K-1: 0 writes) |
| New memory/context store | **NONE** (no schema/migration change in range; only v41 `project_memory_assertions`) |

Focused context-audit subset: **120 passed / 0 failed** (10 files). Full Stage-6 suite: 444/0.

## 17.13 Write-authority / artifact patch-safety / claim-honesty audits

| Audit | Result |
|---|---|
| R-1 predicate defined **once** (`capability.ts:1275`) and consumed by **both** `routeCapability` and `explicitCanonicalAsks` | **VERIFIED** — no duplicate predicate anywhere in `src` |
| `create_rfi` authority determined by the **write envelope**, not tool availability | **VERIFIED** — `checkWriteAuthority('create_rfi', …)` refused in the R-1 contract test |
| `update_list_item` exists; exact `blockId` + `itemId` required; **bullet_list / numbered_list only**; whole-patch refusal on a missing id; caller input immutable (block clone); no fuzzy id repair; repair cannot silently retarget ids (`retargetedIds`); `readModelOps` preserves legitimate `text` | **VERIFIED** (code inspection + `artifactEditOps`/`artifactRepairTargeting`/`artifactContentPreservation` etc. — 87 passed) |
| Claim honesty: `stytta`/`shorten` → edit; comparative `styttri` → not an edit; `Ég hef stytt …`/`Ég stytti …` detected; `ég mun stytta …`/`við ættum að stytta …` not completed claims | **VERIFIED** (R-2/R-3 contract 31/31) |

## 17.14 Backup / restore (scratch copy only) and production DB integrity

`GNN_DRILL_DB=<copy> cargo test --manifest-path src-tauri/Cargo.toml backup:: -- --ignored
--test-threads=1` against a **COPY** of the production DB (never the original):

| Drill | Result |
|---|---|
| `backup::restore_drill::a_real_database_survives_export_and_restore` | PASS |
| `backup::restore_drill::a_restore_into_an_older_schema_migrates_first` | PASS |
| `backup::restore_drill::an_exported_backup_file_restores_completely` | PASS |
| `backup::restore_drill::the_apps_own_export_writes_a_file_that_restores_completely` | PASS |

**4 passed / 0 failed.** The real-database arm: source 79 tables → exported 74 tables /
**7,527 rows** → restored **0 rejected**, round trip clean. **The artifact chain is now PROVEN**:
all 8 artifacts (12 revisions) verified *content, pointer, manifest, labels and hashes identical*
— this overturns the previous M-3 note (the live DB holds 8 artifacts, not zero). The scratch
copy was deleted; its own hash was unchanged by the read-only drill.

Production DB (`%APPDATA%\com.gunnar.notebook\database\gunnars.db`):

| | Before | After |
|---|---|---|
| SHA-256 | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` |
| Size | 53,911,552 | 53,911,552 |

**BEFORE == AFTER — production DB unchanged.** All native/live runs used isolated databases or
copies.

## 17.15 Known findings

| # | Finding | Class |
|---|---|---|
| MF-1 | **Alternate-route only:** OpenRouter-served `google/gemini-3.1-flash-lite`, given the project-less compat turn, called `list_projects` then `create_artifact` and grounded an artifact in a real project. The configured Gemini Direct route passed K-1 with **0 artifacts**; the app used the explicit model-named project id (`artifactProjectScope`, unchanged in range). Reproduces 2/2 on the alternate route; provider-dependent, **not** a configured-route gate failure. | medium / provider-dependent |
| MF-2 | Prior M-3 corrected: the live DB holds **8 artifacts / 12 revisions** (0 publications), so the restore drill's artifact-chain arm is **provable and PASSES** (content/pointer/manifest/labels/hashes identical). | informational (positive) |
| MF-3 | `gunnars.db-shm` is transient — SQLite rewrites the WAL shared-memory index on any open, so it can differ while `gunnars.db` and `gunnars.db-wal` are byte-identical and the size is unchanged. | informational |
| MF-4 | The configured cloud route intermittently fell back to the local `llamacpp` backend on two journey turns (A-create, G-rev02). Local live is available on this host. | informational |
| MF-5 | `gunnars.db-wal` was left in place from the prior session; the main DB hash is unchanged and matches the pre-existing baseline. | informational |

## 17.16 Final decision

```
STAGE 6 PHASE 8 FINAL RECERTIFICATION PASSED — READY FOR KIMI FINAL RELEASE REVIEW
```

Every release gate that the configured (release) route governs passed on runtime
`af7a08029c801a51d5db469c9b8ef2c0ac7947d4`: deterministic suites, Rust, build, native smoke,
atlas-e2e, the full live compat matrix, the full live Stage-6 journey, R-1 (link existing never
created), R-2 (targeted edit applied), R-3 (shorten routed to edit; no false completion survived),
C-site, backup/restore, and an unchanged production DB. The single new observation (**MF-1**) is
confined to the alternate provider route and is provider-dependent; it is recorded for the
independent review rather than downgraded. **No tag was created** — the final independent Kimi
review follows.

---

# 18. FINAL RELEASED STATUS — v3.79.19 (RELEASED AND FROZEN)

> **STATUS: RELEASED AND FROZEN — STAGE 6 CLOSED.**
>
> The independent final release review (Kimi K2.6) returned
> **STAGE 6 v3.79.19 FINAL RELEASE REVIEW PASSED WITH NON-BLOCKING FINDINGS — APPROVED TO TAG**
> ([record](ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md)). The immutable annotated tag
> `v3.79.19` was then created **pointing explicitly at the certified runtime commit** (not the
> docs commit) and pushed. Sections §0–§17 above are preserved unchanged as the failed-candidate
> and recertification history.

## 18.1 Release identity

| Item | Value |
|---|---|
| Release | **Atlas Runtime Stage 6 — v3.79.19** |
| Certified runtime SHA | `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` |
| Certification docs SHA | `ac90e1b` |
| Tag name | `v3.79.19` |
| Tag object SHA | `a4f6805a8f91061f2cb16c20dca2197eb4ad2e06` |
| Tag peeled target | `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` |
| Binary SHA-256 | `960EC59441751EFEF68F7E0A780F4B424725DE95A6139F7E0E7F6913F624BBAF` |
| Installer SHA-256 | `E4C59F28C71FD33F6E0421C0EFA66C5861F9625F47238888914D73318AACDB76` |
| Production DB hash | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` |
| Configured live provider | Gemini Direct |
| Configured model | `gemini-3.1-flash-lite` |
| Version surfaces | `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` = `3.79.19` |

## 18.2 Final release gates

| Gate | Result |
|---|---|
| Stage-6 deterministic | 444/444 |
| Pre-existing deterministic | 4,925 passed / 8 skipped |
| Artifact reliability | 518/518 |
| Rust | 293 passed / 0 failed / 10 ignored |
| Native WebView2 smoke | 54/54 |
| Native atlas-e2e | 255/255 |
| Live compat matrix (configured route) | 25/25 |
| Live Stage-6 journey (configured route) | 47/47 |
| Backup / restore drills (scratch copy) | 4/4 |
| Production DB | unchanged |
| Local live smoke | PASS |

## 18.3 Failed candidate history — PRESERVED

All prior candidates remain recorded as FAILED and their artifact hashes are never reused:

| Candidate | Runtime | Binary SHA-256 | Installer SHA-256 | Status |
|---|---|---|---|---|
| #1 | `0efe294eea180e35f25cfba39359be5386178904` | `FF1D32765AF88C9F84E2FBC03EEDE7E5D66B46B39361DBC8BC8C029568FB33BF` | `395BBFA1F698E66782619AEBB056B87EB5B3087502D3099E14EF8C466B59EC83` | **FAILED** (§0–§15) |
| #2 (re-baselined, same runtime) | `0efe294eea180e35f25cfba39359be5386178904` | `C422F77163E71F8051DCA66426DDB00FE4F6DB4F162EC4E52C1314AE965CD8E1` | `C78BC43368705FDFF9720E856B3ACCF14B4BDF59BFE5F9840EAC149C80C29918` | **FAILED** (§16) |
| #3 | `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` | `960EC59441751EFEF68F7E0A780F4B424725DE95A6139F7E0E7F6913F624BBAF` | `E4C59F28C71FD33F6E0421C0EFA66C5861F9625F47238888914D73318AACDB76` | **CERTIFIED** (§17, §18) |

Nothing above is deleted or relabelled.

## 18.4 Carry-forward

- **MF-1 — NOT FIXED.** On the alternate OpenRouter/fallback route, an ambiguous project-less
  artifact request can cause the model to `list_projects`, choose a real canonical project,
  explicitly name it, and create the artifact there. Current behaviour is canonical/lifecycle-safe
  and was accepted for v3.79.19. Preferred future policy: such a write should require a
  user-specified project, an active project, or explicit user confirmation after project
  resolution. **MF-1 must not be described as fixed in v3.79.19.**
- MF-3 / MF-4 / MF-5 and K-5: informational minors, carried forward unchanged.

## 18.5 Freeze record

The authoritative closure record is
[`ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md`](ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md).

```
STAGE 6 v3.79.19 RELEASED AND FROZEN — STAGE 6 CLOSED
```

## 18.6 Navigate

[Current state](ATLAS_RUNTIME_CURRENT_STATE.md) ·
[Released architecture](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md) ·
[Frozen target](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md) ·
[Final review](ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md) ·
[Freeze record](ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md) ·
[Release process](ATLAS_RELEASE_PROCESS.md)
