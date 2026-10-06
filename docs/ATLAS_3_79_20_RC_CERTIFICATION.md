# Atlas v3.79.20 - Release Candidate Certification

Branch: `fix/v3.79.20-operator-reliability`
Certified by: DeepSeek (builder / certifier for this pass), 2026-10-06
Status: **RC CERTIFICATION INCOMPLETE - DO NOT RELEASE**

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

---

## 12. Historical immutability

- `v3.79.19` tag: **UNCHANGED**, never moved or recreated.
- No `v3.79.20` tag exists.
- The failed live-artifacts run remains recorded as FAILED; nothing was
  relabelled.
