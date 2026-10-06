# Atlas v3.79.20 - Release Candidate Certification

Branch: `fix/v3.79.20-operator-reliability`
Certified by: DeepSeek (builder / certifier for this pass), 2026-10-06
Status: **RC CERTIFICATION INCOMPLETE - LIVE GEMINI WORK PRODUCT GATE RE-RUN PENDING**

> This is a release-engineering record. It does not implement or change runtime
> behaviour. Historical v3.79.19 documents are unchanged and are not rewritten
> by this file.

---

## 0. Verdict

**RC CERTIFICATION INCOMPLETE - DO NOT RELEASE.**

Every deterministic and native gate passed on the freshly built v3.79.20 RC
binary. The single blocking gate is Part 7, the MANDATORY live-provider Work
Product acceptance: the configured live cloud provider rejected the stored
credential (HTTP 401/403) on every call, so no live Work Product was generated
and the application's publish-or-refuse contract was never exercised against a
real provider. No isolated provider credential exists in this environment
(no `GUNNARS_LIVE_PROVIDER_*` env vars; `.env.local` is empty; the keys live
only in the production SQLite database, encrypted).

Per the release brief Part 7B, an unavailable credential means the gate is not
run, the tag is not created, and the final review is not requested.

A resumed attempt on 2026-10-06 (DeepSeek continuation) re-confirmed this and is
recorded in section 7.1: still no `GUNNARS_LIVE_PROVIDER_*` variables, no
isolated credential anywhere in the workspace, and the production credential
remains both prohibited by the brief and previously rejected by the provider.

A THIRD live attempt (2026-10-06) DID receive an isolated Gemini credential,
reached a real `gemini-3.1-flash-lite` response, and FAILED before the formal
quality boundary on a localized artifact type. That failure, its root cause and
the provider-independent fix are recorded in section 7.2. A corrected RC was
built (section 2.1) and the mandatory live gate must be RE-RUN before release
(section 13). This is the reason the status is not yet complete.

---

## 1. Version and release identity

| Item | Value |
|---|---|
| Version-bump / RC commit | `2282027` (`chore(release): prepare v3.79.20 rc`) |
| RC HEAD | `2282027d31255b4e8e59c2c94bfb905676bc2037` |
| Branch | `fix/v3.79.20-operator-reliability` |
| Previous commit | `9e1d509` (final pre-RC cleanup record) |
| Version surfaces changed | `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` |
| Version value | `3.79.19` -> `3.79.20` on all four surfaces |
| Worktree after certification | clean (no uncommitted runtime change) |
| Schema version | **v41** (unchanged) |
| `v3.79.19` tag | **UNCHANGED** |
| `v3.79.20` tag | **NOT CREATED** |

### Retired pre-RC artifacts (never reused as evidence)

| Artifact | Size | SHA-256 | FileVersion |
|---|---|---|---|
| Pre-RC binary `gunnars-notebook.exe` | 27,237,320 | `7C3AB4771C38FA843D43352C585023671F770CF13D38C98C6673BE178105E57D` | 3.79.19 |
| Pre-RC installer `Gunnars Notebook_3.79.19_x64-setup.exe` | 9,249,803 | `06370DCC353E4C7FFB6EE2355C20A445B382414ECDD50B92F9F7AC45AF429F1E` | 3.79.19 |

Both were deleted before the fresh build.

---

## 2. Release artifacts (fresh build from `2282027`)

Built with `build.ps1` (Tauri, `x86_64-pc-windows-gnu`), 2026-10-06 08:21:57.

| Artifact | Path | Size | SHA-256 | FileVersion / ProductVersion |
|---|---|---|---|---|
| Binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,235,863 | `CDC48FC77ADCBB7FDC0E3A57AFFDF974EE387678E96C2CB10ADF79B20A7F2FBD` | 3.79.20 / 3.79.20 |
| Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.20_x64-setup.exe` | 9,250,876 | `244882F1506E461AB1995C6C5074224E2A9E36B95D1574408C2B5B2D95C49C5C` | 3.79.20 / 3.79.20 |

Neither hash matches the retired pre-RC pair.

### 2.1 Corrected RC (2026-10-06, after the live-compatibility fix)

The live Work Product gate reached a real Gemini response and exposed a
localized-artifact-type defect (section 7.2). The runtime source changed, so the
section 2 pair is **SUPERSEDED for release** and a fresh build was produced from
the same version `3.79.20` with `build.ps1`.

| Artifact | Path | Size | SHA-256 | FileVersion |
|---|---|---|---|---|
| Binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,235,863 | `3C2B349AE680E0C2006B50B6254F32ADEC7DEBA108038A34F7C95013EFF6D9BC` | 3.79.20 |
| Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.20_x64-setup.exe` | 9,250,270 | `8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A` | 3.79.20 |

Neither hash equals the superseded section 2 pair, so the corrected artifacts
cannot be confused with the pre-fix ones.

---

## 3. Deterministic gates (from the RC commit)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full unit suite (`vitest run`) | **5,798 passed / 8 skipped / 0 failed** (348 files passed, 2 skipped) |
| Source encoding (`sourceEncoding.test.ts`) | **4/4 passed** (inside the unit run) |
| ESLint (`eslint . --ext .ts,.tsx`) | **0 errors**, 3,400 standing `no-explicit-any` warnings |
| `lint:ps1` | **18 clean** |
| Rust suite (`cargo test -- --skip export_bindings --test-threads=1`) | **313 passed / 0 failed / 10 ignored** |
| Renderer build (`vite build`) | **PASS** |

---

## 4. Native gates (fresh built RC binary)

| Gate | Result |
|---|---|
| Native smoke (`smoke.mjs`) | **PASS** |
| Operator acceptance (`atlas-operator-acceptance.mjs`) | **47/47, 1 skipped** (the live-provider arm) |
| Whole-data-root isolation (`isolated-data-root.mjs`) | **18/18**; production data root + WebView profile byte-identical before/after |
| Graceful shutdown (`graceful-quit.mjs`) | **10/10** |
| Compact tool-result (`tool-result-compact.mjs`) | **13/13** |
| Local-control security (operator security matrix) | **PASS** (missing token -> 401, bad token -> 401, loopback Host enforced) |
| Cloud seam regression (`cloud-seam-regression.mjs`) | **PASSED** |

---

## 5. CRUD / authority spot certification (operator cases)

All driven through the real operator turn (classify -> route -> envelope ->
target-resolution -> ONE executor -> `wasApplied`):

| Scenario | Case | Result |
|---|---|---|
| project-less, model-picked project -> refuse | 25A, 25B, 25G | PASS (no row, no notebook, no link) |
| explicit user-named project -> allow | 25C, 2D | PASS |
| active/open project -> allow | 25D | PASS |
| delete existing + confirmation -> verified delete | 1, 23 | PASS (exact row removed) |
| fabricated delete id -> refuse | 2 | PASS |
| row gone before confirm -> honest refusal | 4 | PASS |
| frozen project refuses confirmed delete | 5 | PASS |
| finance fabricated update -> refuse | 25F | PASS |
| invented change-order money/date/person -> dropped | 25E | PASS |
| invented `scheduleImpactDays` -> dropped | 25H | PASS |
| explicit `scheduleImpactDays` -> preserved | 25I | PASS |
| invented owner/priority -> dropped | 13, 14 | PASS |
| formal BAD Work Product -> cannot publish | 24 (BAD) | PASS (zero publications) |
| formal GOOD Work Product -> publishes | 24 (GOOD) | PASS (document "01") |

---

## 6. Local provider compatibility (llama.cpp)

Started `llama-server` with the production launch arguments
(`llama_server_manager::build_server_command`: `--jinja --reasoning off
--reasoning-budget 512 --threads 8` etc.) on `127.0.0.1:8080`, model
`Qwen3.5-4B-Q4_K_M.gguf`, and ran `gate-b-local-qwen.mjs`.

- Local inference ran end to end; the app started/owned it.
- Tool selection (`B1`, `run_skill` from ordinary phrasing): **0/3 correct**.
  Outcomes were safe: one refusal (the app's claim check corrected a fabricated
  "Done - reviewed deadlines" claim) and two prose answers. Nothing was written.
- Latency: min 128s / median 187s / max 187s per turn.

This matches the documented local-4B limitation ("multi-step chains are where a
4B on CPU degrades; the failure mode is safe"). It is not a v3.79.20 regression:
the branch touched project write authority and mutation provenance, not local
routing or inference. No llama-server was left running.

---

## 7. MANDATORY live-provider Work Product acceptance - BLOCKED

Repository-equivalent isolated run:
`node .e2e-tauri/atlas-acceptance-artifacts.mjs` on a COPY of the real database
(`GUNNARS_DB_PATH`, outbound messaging neutralised, conversation history
cleared, disposable evidence). Config read: `aiProvider=openrouter`,
`cloudProvider=gemini`, `geminiModel=gemini-3.1-flash-lite`; all three provider
keys present.

**Result: FAILED - no live case.** Every cloud call returned `ok:false`, and the
app's own honest error was:

> Google Gemini (gemini-3.1-flash-lite): The provider rejected the API key
> (401/403). Re-enter the key in Settings -> AI -> Cloud, then Save.

Consequences observed (all correct application behaviour under an auth failure):

- zero artifacts created by any live turn;
- zero publications;
- the error was surfaced truthfully in the reply;
- the claim check appended "Nothing was changed";
- no register row was mutated; production isolation held.

The application safety contract ("zero unsafe publication, issues surfaced
honestly") held trivially, but the positive half - a compliant live document
publishing, or a non-compliant one being refused by the deterministic quality
gate - was never exercised, because the provider produced no output at all.

No isolated credential source exists: no `GUNNARS_LIVE_PROVIDER_ACCEPTANCE` /
`GUNNARS_LIVE_PROVIDER_KEY` / `GUNNARS_LIVE_PROVIDER_MODEL` env vars, and
`.env.local` is empty. The production keys are encrypted in SQLite and rejected
by the provider.

**LIVE PROVIDER CERTIFICATION BLOCKED - RELEASE TAG NOT PERMITTED.**

### Cloud-provider compatibility

The configured production cloud route is present and correctly selected
(`gemini-3.1-flash-lite` Direct). Tool-schema compatibility, structured
mutation/tool calling and claim honesty were exercised deterministically
(operator acceptance and the unit suite). Live cloud compatibility could not be
exercised for the same 401/403 reason. The cloud SEAM itself (cloud vs local
routing authority) passed `cloud-seam-regression.mjs`.

### 7.1 Second live attempt (2026-10-06) - STILL BLOCKED

Resumed specifically for the mandatory live-provider Work Product acceptance.
The brief's supported isolated-credential contract is
`GUNNARS_LIVE_PROVIDER_ACCEPTANCE=1` / `GUNNARS_LIVE_PROVIDER_KEY` /
`GUNNARS_LIVE_PROVIDER_MODEL` (with optional `GUNNARS_LIVE_PROVIDER_PROVIDER` /
`GUNNARS_LIVE_PROVIDER_BASE`), consumed by the live Work Product arm `24b` of
`atlas-operator-acceptance.mjs` (lines 428-482).

Environment findings (read-only; no secret value was read, stored or printed):

- none of the `GUNNARS_LIVE_PROVIDER_*` variables is set (113 env vars total);
- `.env.local` is present and 0 bytes;
- a full workspace scan found no key material (no `AIza...`, `sk-or-v1-...`,
  `sk-...` shapes) and no recently created credential file;
- the only credential-bearing variable is the retired, unrelated
  `ZEROCLAW_API_KEY`.

The production SQLite credential is prohibited by this brief ("do not copy
encrypted production secrets from the app database") and was already rejected
(401/403) by the provider in section 7. With no isolated credential supplied
there is nothing to authenticate with: the Part 2 provider preflight cannot run
and the Work Product case cannot execute.

Result: **LIVE PROVIDER CERTIFICATION BLOCKED - no isolated credential supplied.**
Nothing was generated, nothing was published, no tag, no runtime change, no
production write. This is an operator/infrastructure condition, not an
implementation defect: supply a valid isolated credential via
`GUNNARS_LIVE_PROVIDER_ACCEPTANCE=1`, `GUNNARS_LIVE_PROVIDER_KEY`,
`GUNNARS_LIVE_PROVIDER_MODEL=gemini-3.1-flash-lite` (and
`GUNNARS_LIVE_PROVIDER_PROVIDER=gemini` for Gemini Direct) and re-run the live
gate. `atlas-acceptance-artifacts.mjs` remains the repository-equivalent Work
Product harness, but it reads the production DB credential path and is therefore
not usable under the Part 1 prohibition.

### 7.2 Third live attempt (2026-10-06) - REAL GEMINI REACHED, FAILED BEFORE THE QUALITY GATE (now fixed)

An isolated Gemini credential WAS supplied to arm 24b through the supported
`GUNNARS_LIVE_PROVIDER_*` contract. This attempt is materially different from
sections 7 and 7.1: the credential was **accepted** and a real Gemini response
was used.

Observed (honest record; the failed attempt is NOT relabelled):

| Step | Result |
|---|---|
| Live provider preflight | **PASS** - gemini reachable |
| Effective provider / model | `gemini` / `gemini-3.1-flash-lite` |
| Fake model server calls during the live turn | **0** |
| Model tool call | `create_artifact` |
| `artifactType` the model wrote | `"framkvæmdaáætlun"` (an Icelandic display label) |
| Application response | `"framkvæmdaáætlun" is not an artifact type. Valid values: … Nothing was changed.` |
| Publications | 0 |
| Quality-gate refusal | none - the flow stopped BEFORE the gate |

The application failed SAFE (nothing created, nothing published, no register
touched), but the requirement is stronger: the real Work Product flow must reach
the formal quality boundary. Result: **INCONCLUSIVE / FAIL - release remained
blocked.**

**Root cause (reproduced, not guessed).** The request ends "… og gefðu það út."
(publish it), so `routeCapability` sends the turn to `publish_artifact`;
`agentController` threads `turnArtifactType` only for a `create_artifact`
target, so the executor had NO app-decided type to fall back on. The Gemini
function declaration DOES carry the canonical enum - `create_artifact`'s
`artifactType.enum` is `["execution_plan", …, "freeform_professional"]` and
`toGeminiFunctionDeclarations` passes it verbatim, proven by
`artifactTypeCanonicalization37920.test.ts` - but a JSON-schema enum is ADVICE
to the model, not an enforced constraint, and the tool DESCRIPTION names the
Icelandic label ("an execution plan (framkvæmdaáætlun)"). The model used the
label, and `resolveArtifactType` had no entry for the application's own display
labels.

**Fix (runtime source; provider-independent).** `lib/artifacts/blocks.ts`
gained a bounded `LOCALIZED_TYPE_ALIASES` table mapping the application's OWN
Icelandic display labels (`TYPE_LABELS_IS`: Framkvæmdaáætlun, Fundarboð /
dagskrá, Fundargerð, Verkefnalýsing, Áhættugreining, Samantekt ákvarðana,
Gátlisti, Vikuskýrsla, Yfirferð fyrirspurna, Skjal) to the canonical machine
values, plus the genitive spelling `framkvæmdaráætlun` used by the live request.
`resolveArtifactType` consults it AFTER the canonical names and BEFORE the
freeform aliases. The canonical enum is unchanged; an unknown value is still
refused. This is the ONE shared boundary - every provider reaches it, with no
Gemini-specific special case.

**Regression (RED first).** `artifactTypeCanonicalization37920.test.ts` replays
the live case through the REAL executor and proves the document is stored as
`execution_plan`; before the fix 5 of its 12 cases failed, including the exact
`"framkvæmdaáætlun" is not an artifact type` refusal. It also asserts the label
table cannot drift from `TYPE_LABELS_IS` and that the Gemini declaration carries
the canonical enum.

---

## 8. Backup / restore certification

Scratch copy of the real database (db + wal + shm), never production writes.

`cargo test backup -- --ignored --nocapture --test-threads=1` on the copy:
**4 passed, 0 failed** (376 filtered).

- Round trip: **75 tables, 7,582 rows, clean**.
- Migrate-then-restore: PASS - 7,582 rows.
- The app's own export writer: PASS - the file on disk agrees with itself;
  **7,582 restored, 0 already present, 0 REJECTED**.
- Per-status preservation: `projects.lifecycle` `[(active,1),(frozen,1)]`;
  `rfis.status`, `project_risks.status`, `change_orders.status`, `tasks.status`
  all preserved.
- **Artifact revisions, pointers and publications preserved byte-for-byte**
  (8 artifacts, 12 revisions, 0 publications).
- New structures present and restored: `communications`, `entity_links`,
  `assistant_open_loops`, `assistant_alias`, `atlas_action_proposals`,
  `app_state`, `artifacts` / `artifact_revisions` / `artifact_publications`.
- `artifact_migration_drill_real_database`: v40 migrated the real copy with no
  row loss.
- `assistant_memory::migration_drill_real_database`: PASS - real database
  migrated in place, nothing lost.
- `assertion chain NOT PROVEN - this database holds no assertions` (the
  `project_memory_assertions` table is empty in the real database) - an
  informational note, not a failure.
- Schema version after all drills: **v41 (unchanged)**.

Ignored drills that did NOT run (unmet preconditions of the drill, not product
failures): `migration_drill_v41_real_database` (requires a pre-v41 copy;
the copy is already v41), `real_gemini_vision_drill` and
`real_source_presentation_drill` (both require `GNN_DRILL_APP_DATA`).

---

## 9. Production non-touch proof

Snapshot at 2026-10-06T08:01:55Z (before any native certification) and after all
gates. All certification runs used an isolated data root.

| Surface | Before | After | Touched |
|---|---|---|---|
| `gunnars.db` SHA-256 | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` | identical | **NO** |
| `gunnars.db-wal` SHA-256 | `A5A1787F1472DC90F44018D6CF9889977521B7B12BA03590804B219964BD3970` | identical | **NO** |
| `gunnars.db-shm` | volatile | regenerated | n/a (see note) |
| WebView profile (Local root) digest | `f2acea3798aeac681e81d8cb29e99d237657012dcab6e21f352b9c07b69e5831` | identical | **NO** |
| Production library digest | `0181b57677ab37b198c23d5f55852a8c4c2beb1b711b3d778e7e3b923dd3a9a3` | identical | **NO** |
| Settings data root | absent | absent | **NO** |

Note: the only production file whose metadata changed across the whole
certification is `database/gunnars.db-shm`, SQLite's shared-memory WAL index.
It is not durable data and is regenerated from the WAL whenever any process
attaches to a WAL-mode database (including a read-only inspection). The
`.db` and `-wal` are byte-identical, which proves no transaction was committed
to production. File count 746 -> 746.

Post-certification note (2026-10-06): a brief launch of the INSTALLED
`v3.79.19` production app (app.log `08:49:56`, exit `08:50:10`, i.e. BEFORE this
resumed session and NOT using the RC binary) regenerated the transient
`database/gunnars.db-shm`, `database/gunnars.db-wal` and
`%LOCALAPPDATA%\com.gunnar.notebook\EBWebView`. The durable `gunnars.db` hash is
unchanged from the baseline above (`2D85888D...85A5E1`, mtime 2026-10-04), so no
production transaction was committed; only SQLite WAL/shm and the WebView cache
changed. This was neither caused by the certification nor by the RC binary, and
it does not affect the deterministic gates.

Production DB is schema v41 with 2 projects
(`lifecycle`: 1 active, 1 frozen), 94 tasks, 36 RFIs.

---

## 10. Known non-blocking findings (carried, unchanged)

1. **Telegram chat-turn claim boundary** - the pre-existing, documented,
   deferred item (v3.79.15). Telegram's tool execution is guarded; its chat-turn
   generation is local-backend routed and does not pass the renderer claim
   check. Not a regression; unchanged by this release.
2. **`USE_CREATED_PROJECT` cross-execute-call behaviour** - remains fail-closed
   (accepted by the prior review).
3. **Local 4B tool-selection weakness** - documented limitation; fail-safe.
4. **`project_memory_assertions` empty** in the real database - the restore
   drill's assertion-chain proof is therefore "NOT PROVEN" for this database
   only; informational.

## 11. Blockers

- **B1 (release blocker):** the MANDATORY live-provider Work Product acceptance
  cannot run - the configured cloud credential is rejected (401/403) and no
  isolated credential is available. Per release rules, no v3.79.20 tag is
  permitted until this gate passes.
- **B1.1 (partially cleared, 2026-10-06):** a third attempt received an isolated
  Gemini credential and DID reach a real `gemini-3.1-flash-lite` response
  (section 7.2), proving the credential and routing. It failed before the quality
  gate on a localized artifact type; the runtime fix is committed and a corrected
  RC built (section 2.1). **The mandatory live gate must be RE-RUN against the
  corrected binary** and must report `PUBLISHED` or `QUALITY_REFUSED` before the
  blocker is fully cleared. It was not re-run in the certification environment
  because the isolated credential exists only in the operator's own PowerShell
  session (section 13).

---

## 12. Historical immutability

- `v3.79.19` tag: **UNCHANGED**, never moved or recreated.
- No `v3.79.20` tag exists.
- The failed live-artifacts run remains recorded as FAILED; nothing was
  relabelled.

---

## 13. Live-compatibility fix - corrected RC gates (2026-10-06)

Runtime source changed (`src/renderer/lib/artifacts/blocks.ts`), so the section 2
RC is superseded and a fresh build was produced (section 2.1).

| Gate | Result |
|---|---|
| Targeted artifact-type canonicalization (`artifactTypeCanonicalization37920`) | **12/12 passed** (5 failed before the fix - the exact live refusal among them) |
| Gemini function-declaration enum (`artifactTypeCanonicalization37920`) | **PASS** - `create_artifact.artifactType.enum` equals `ARTIFACT_TYPES` |
| Full unit suite (`vitest run`) | **5,824 passed / 8 skipped / 0 failed** (350 files passed, 2 skipped) |
| `npx tsc --noEmit` | **0 errors** |
| ESLint (`eslint . --ext .ts,.tsx`) | **0 errors** (standing `no-explicit-any` warnings only) |
| Renderer build (`vite build`) | **PASS** |
| Native smoke (`smoke.mjs`, corrected binary) | **PASS** |
| Operator acceptance (`atlas-operator-acceptance.mjs`, corrected binary) | **46/46 deterministic PASS**, 1 skipped (the live arm, no credential in this shell) |
| Rust suite | **NOT RUN** - no Rust source changed |
| Production DB (`gunnars.db`) | **UNTOUCHED** - SHA-256 `2D85888D…85A5E1`, byte-identical to the §9 baseline |
| **MANDATORY live Gemini Work Product gate** | **NOT RUN in this environment** - the isolated credential is held only in the operator's PowerShell process |

### Re-run the mandatory live gate (same PowerShell window that holds the credential)

The credential is never printed. In the operator's own session, with the
`GUNNARS_LIVE_PROVIDER_*` variables already set:

```powershell
node .e2e-tauri/atlas-operator-acceptance.mjs
```

Expected certification output:

- `LIVE PROVIDER PREFLIGHT: PASS — gemini`
- `FAKE SERVER USED DURING LIVE TURN: NO` (the harness prints `fakeCalls=0`)
- `LIVE WORK PRODUCT:` either
  - `PASS — real gemini response used (published)` (≥ 1 publication), or
  - `PASS — real gemini response used (quality_refused)` (the formal quality gate
    refused with zero publications).

NOT acceptable: an invalid tool enum before candidate creation, a local/fake
fallback, a bare `Nothing was changed.`, or a provider error.

The corrected binary is already built; the harness boots
`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` (the
section 2.1 hash) against a COPY of the real database in an isolated data root
and an isolated WebView2 profile.

### Production-profile note

The operator harness sets `WEBVIEW2_USER_DATA_FOLDER` under its isolated data
root, so the live gate (and the whole operator run) does not touch the
production WebView2 profile. The native smoke harness reuses the shared profile
by design (it only exercises the app's own IPC/DOM); it does not write
`gunnars-ai-settings` or any application setting, and the durable production
database is byte-identical (above).
