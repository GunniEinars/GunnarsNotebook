# ATLAS RUNTIME STAGE 6 — PHASE 8 CERTIFICATION (v3.79.19 RELEASE CANDIDATE)

> Certification performed: 2026-10-05
>
> **STATUS: CERTIFICATION FAILED — DO NOT TAG — AWAITING INDEPENDENT KIMI RELEASE REVIEW**
>
> This record documents a RELEASE CANDIDATE that did NOT pass the live release gate.
> It is published so the independent reviewer can adjudicate the failures against the
> frozen Stage-6 architecture and the known-findings list. **No tag was created.**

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
