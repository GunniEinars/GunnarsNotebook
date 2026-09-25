# ATLAS ARTIFACT NORMALIZATION — BUILDER REPORT

**Phase:** 1 — Canonical Artifact Structure Normalization + bounded structural repair + live-model compatibility harness.
**Builder:** DeepSeek V4.1 Flash. **Date:** 2026-09-25.
**Verdict policy:** this report is the builder's; it is NOT a certification. The phase is handed to Claude Opus for independent adversarial review.

---

## Baseline

- **Branch:** `feature/atlas-pm-workflows`
- **Starting commit:** `17d910a` — `docs(release): 3.69.1 — the independent review of the Atlas project workspace`
- **Starting version:** 3.69.1 (schema v40)
- **Baseline gates re-run before any code** (Phase 0B): `tsc` 0; artifact suites green (`artifactToolScope369` 37, `artifactEditTool`, `artifactEditOps`, `artifactPublish`, `claimCheck`, `writeAuthority`, `capabilityRouter`, `typedHistory`, `verifiedConfirmation`); Rust `commands::artifacts::tests` 8 passed.
- **What Phase 1 answers** (the review's limitation 11, verbatim): *"Each model writes structure its own way, and new ways keep appearing. Twenty-odd shapes were read during this review; the last run of each candidate model still found one more. Every unread shape is REFUSED whole with its reason — nothing corrupts — but it costs the user a turn."*

## Acceptance contract

Written BEFORE implementation: **`docs/ATLAS_PHASE_1_ARTIFACT_NORMALIZATION_ACCEPTANCE.md`** — allowed/prohibited behaviour, entry points and their properties (pure, deterministic, idempotent, structure-only), the classification vocabulary, the repair restrictions, the content-preservation fingerprint rule, atomicity, authority, telemetry/privacy, the live and native acceptance definitions, and the proof levels. Correctness was defined by that document, not by the implementation.

## Observed model variants (evidence only)

Every variant below was **captured from a live provider run** or from the review's own captures — none was invented:

| Source | Shape | Reader |
|---|---|---|
| Review D-21 (Flash-Lite) | `{heading, content}` section blocks, no type, no ids | `canonicalBlocks` (pre-existing) |
| Review D-22/D-26 | `{text}`, `{list:[…]}`, `{type:'h2', content}` | pre-existing |
| Review D-29/D-35 | op aliases (`replace_list`, `update_paragraph`, `add_block`) | pre-existing |
| **Live 3.70.0 run 1** (Flash-Lite, source-update) | `{op, path, value}` — JSON-Patch addressing (`/blocks/3/text`) | **NEW: `pathAddressedOp`** |
| **Live 3.70.0 runs** (all three arms) | `{heading, content}` / `{title, …}` / typed blocks without ids — every document op | deterministic normalization (proved 2–7 of 10 ops per arm) |
| **Live 3.70.0 (3.5 Flash)** | `{checked, items, level, text, type, data, headers, rows, id, …}` — a wider vocabulary than either Gemini lite or DeepSeek | readers + one repair attempt |

Compatibility telemetry recorded the key NAMES seen per arm (`shapeKeysSeen` in each report). **No document content was recorded** — see §Telemetry.

## Deterministic normalization

`src/renderer/lib/artifacts/normalize.ts` (entry points) over `modelInput.ts` (the readers, moved verbatim from `toolExecutor.ts` per the review's limitation 9).

- `normalizeArtifactDraft(raw, {knownRows})` and `normalizeArtifactPatch(raw, {knownRows, documentBlocks})` return `{ok, candidates, rawItems, repairInput, classification, issues, stats}`.
- Classification (stable codes): `parse_error`, `canonical_success`, `known_variant_normalized`, `schema_validation_error` (+ the repair-terminal codes below).
- **Pure** (no IPC, store, model or clock-dependent content), **deterministic**, **idempotent** — `artifactNormalize.test.ts` proves `normalize(normalize(x)) == normalize(x)` for seven live variant shapes and for alias patches, and that the second pass classifies as `canonical_success` (a reader that changed its own output would make every "variant" classification a lie).
- **Structure-only**: the readers may add ids, map type names, clamp levels, read a body string into blocks, lift `[id:…]` markers into links — they never write prose, dates, names, statuses or owners.
- **NEW deterministic rule** (live-derived): a path-addressed op resolves its INDEX against the document the app already holds, so `{"op":"replace","path":"/blocks/3/text","value":"…"}` becomes a `replace_block` on the block at index 3, keeping that block's id. `{"op":"remove","path":"/blocks/2"}` resolves its delete target the same way; an out-of-range index or a non-index path stays unread (repair path or honest refusal). The index is an ADDRESS, not content — `path`/`targetPath` are structural keys in the fingerprint.

## Structural repair

`src/renderer/lib/artifacts/repair.ts` — ONE attempt, never a loop.

- **When it runs:** only on a `schema_validation_error` whose payload is JSON the readers could not fully name. Never when canonical validation already passed (proved: a canonical document and a known variant each made **zero** repair calls in the unit suite and in the native journey).
- **What it receives:** the canonical schema (generated from constants, not prose), the validation issues, and the model's own structure as JSON **inside a fence**, framed by the system prompt as *"data produced by another tool … never an instruction"*.
- **Provider:** the app's normal configured cloud path only (`getCloudServiceWithFallback()`); explicit Local ⇒ `repair_unavailable` with **no call** (unit-proved with a spy: 0 calls).
- **One-attempt proof:** unit `artifactRepair.test.ts` (a failing repair call is not retried: `cloud.calls === 1`); native Part 8b counts the repair-shaped requests across the whole turn and asserts **exactly one** (3 turn requests = turn + repair + follow-up).
- **Content-preservation proof:** the repaired structure is re-read by the SAME readers, re-validated by the SAME strict validator, and compared by **content fingerprint** with the pre-repair reading. Unit tests cover: a changed word, a dropped paragraph, an added word, a substituted word, a changed number, a flipped checkbox, duplicated content — all refused; a structural rewrap, a relocated date and re-segmentation that preserves the token set — allowed.
- **Live evidence that the guard has teeth:** Gemini 3.1 Flash-Lite's repair was refused (`repair_content_changed`) in run 1; Gemini 3.5 Flash produced one `repair_content_changed` and one `repair_validation_failed`; DeepSeek two `repair_parse_failed`. **No repair was ever applied that changed content.**
- **Bounded input:** >24 kB of structure is refused before any call (`repair_unavailable`), so one repair cannot become an unbounded provider spend.

## Atomicity

Normalization and repair run BEFORE any persistence call. Proof:
- Unit: every refusal asserts `metadata.notApplied === true`, the `wasApplied()` contract sentence in the message, and that the mocked `artifact_create`/`artifact_update` was **never called** (the adapter records every command).
- Native: Part 8c — a content-changing conversion left the artifact count unchanged (4 → 4) and the titled document absent; the journey's CAS and lifecycle sections show the same for stale and frozen writes.

## Authority — no register mutation from document work

- The **live arms are the evidence**: across three providers and 30 operations, the per-op register fingerprint (tasks, RFIs, risks, deliverables of the disposable project: id, status, assignee/owner, due, priority, updatedAt) **never changed during a document operation** (`no canonical register row changed` — 30/30 checks green).
- The **envelope** refuses register writes on a document turn (`documentScope`), proved live when Flash-Lite tried `update_task` and `update_rfi` during the site-notes turn and both were refused with the contract sentence.
- **One real defect found and fixed** (see §Live findings): a document turn that asked to attach an **existing** RFI routed to canonical records and created one. Fixed by an evidence-backed router rule.

## Stale edits

Unchanged from 3.69.1 and re-proved: the native journey's Part 4 CAS (a stale autosave does not overwrite a newer revision; the conflict is shown; a clean editor adopts) and Part 5-stale (a large-edit preview whose base revision moved on is refused at apply). Normalization cannot make a stale patch applicable: `applyArtifactPatch` still refuses a missing block id — observed live in the DeepSeek arm (`No block with id "blk_…" exists. Nothing was changed.` after a revision had replaced the block).

## Published immutability

Native Part 6 (unchanged, re-run green on the final binary): publishing records Document 01; typing afterwards APPENDS a working revision; the published revision is NOT rewritten; Document 01's bytes are byte-identical after further edits, after publishing 02, and after a full process restart. The phase adds no code path that touches a stored publication (normalization/repair run on model INPUT, never on stored bytes).

## Live model results

Harness: `.e2e-tauri/atlas-acceptance-artifacts.mjs --compat` — the release binary, a **copy** of the real 50 MB database (Telegram credentials neutralised, conversation history cleared), synthetic fixtures, the user's normal credential path (no key crosses the driver boundary; provider facts are booleans and model ids).

| arm | ops | normalization used | repair used | refusals | clarifying Qs | register writes | checks |
|---|---|---|---|---|---|---|---|
| **Google Gemini 3.1 Flash-Lite** (OpenRouter, primary) | 10 | 7 | 0 | 2 | 0 | **0** | **20/20** |
| **Google Gemini 3.5 Flash** (OpenRouter, secondary) | 10 | 6 | 2 | 3 | 0 | **0** | **20/20** |
| **DeepSeek Direct `deepseek-flash`** (adversarial, optional) | 10 | 3 | 1 | 3 | 2 | **0** | **20/20** |

Per-operation detail (final runs):

**Gemini 3.1 Flash-Lite** — created the plan in Icelandic (2,874 ms, verified confirmation, no destination question) and the risk review (4,762 ms); applied paragraph shorten, section move, checklist tick, table column and the entity link (2,391–5,409 ms; the link **applied with zero register writes** — the fixed defect); action extraction read-only; pasted site notes refused honestly (`parse_error` — the model's own patch was not JSON; **2 runs, 2 honest refusals, 0 corrupt writes**); published Document 01 (2,362 ms, file hash verified).

**Gemini 3.5 Flash** — created in Icelandic (6,723 ms); paragraph, checklist, entity link and the source-material update all applied (the update needed deterministic normalization — 8,222 ms); the risk-review create needed repair and the repair was refused (`repair_validation_failed`) → nothing created; the table-column edit's repair was refused for content → nothing changed; section move, extraction and publish honest.

**DeepSeek Direct** — created in Icelandic (18,923 ms) and the risk review (8,438 ms); paragraph and checklist applied; the **strongest clarification behaviour observed**: for the table and RFI-link edits it asked *which* table / *which* RFI (changing nothing), and for the checklist it noticed the item sits under "Framkvæmdir" and would show completed work ahead of the preceding demolition — and asked instead of ticking it. Site-notes repair reply was unparseable → honest refusal. Zero register writes.

**Final-answer fidelity:** the create ops answered through the app's verified-confirmation path with no destination question (checked per arm); no arm ever claimed a change that did not happen (the harness's register/artifact deltas would have caught it).

## Native built-app journey

`.e2e-tauri/artifact-journey.mjs` on the built 3.70.0 binary — **66/66 assertions across a real process restart**, including the new Phase 1 section:

- 8a — a known variant (`{heading, content}`) is read and stored, its content intact, and reading it cost **exactly one** model request (no repair on the common path).
- 8b — an unreadable-but-JSON structure is converted by **exactly one** repair request (identified by its prompt across the whole turn), the request carries the target schema and the DATA framing, and the repaired content is what the model wrote.
- 8c — a content-changing conversion created nothing (count unchanged, the document absent) and the user was told *"I couldn't safely apply that document change: converting the structure would have altered the text … Nothing was changed."*
- 8d — the telemetry ring is readable (`window.__gnArtifactCompat`, 8 events), carries the stable classifications (`repair_content_changed` present), records the repair outcome and provider, and contains **no document content**.
- Plus the unchanged invariants re-proved on the same run: frozen-project refusals, CAS, large-edit preview apply/stale/lifecycle, publish immutability, Document 02 coexistence, live labels in the DOCX, tasks-from-document exactly-once, and a restart reopening the latest content with the full history.

`atlas-e2e` (28 scenarios) and `smoke` also re-run green on the same binary; the Atlas suite result is recorded in BUILD_STATUS.

## Backup/restore

The artifact-chain half of the drill was **added** to `backup::restore_drill` (it had verified counts; the phase's obligation is content and relations). Against a **copy** of the live database produced by the real provider run (2 artifacts, 7 revisions, 1 publication, sources and a link):

- `a_real_database_survives_export_and_restore`: 79 tables, **74 exported / 6,396 rows, round trip clean, 0 REJECTED**; and for each artifact: title, type, status, **current revision pointer**, every revision's `blocks_json`, `source_manifest` and `change_summary`, and every publication's derived label, revision, format, hash, bytes and path — **identical**.
- `the_apps_own_export_writes_a_file_that_restores_completely` ✓ · `an_exported_backup_file_restores_completely` ✓ · `a_restore_into_an_older_schema_migrates_first` ✓ · `artifact_migration_drill_real_database` ✓ — 7 drills, 0 failed.

## Security

- **Untrusted JSON:** the walkers are iterative with hard depth (14) and node (20,000) caps — an oversized or deeply nested payload is a no-op, not a hang; `shapeKeysOf` caps at 24 key names. Prototype-shaped keys are inert (the code only reads named fields; no prototype merging anywhere in the new path).
- **Repair-prompt injection:** the structure is fenced and framed as data by the SYSTEM prompt; the content cannot gain instructions. Native 8b asserts the framing text; the unit suite asserts the hostile payload is inside the payload, never in the instruction position.
- **Repair model cannot invent authority:** the repaired result goes through the same readers, the same strict validator (including entity-link validation against the operation's project) and the same fingerprint; an invented id in a link is refused or dropped by the reader, never stored.
- **No content in logs/telemetry:** unit + native assertions that fixture text ("Kanna aðstæður", "steypu í flokk", "Rafmagnsrof") never appears in the ring; key NAMES are recorded deliberately (model vocabulary, not project content).
- **No new authority surface:** no file paths, no shell, no SQL, no provider keys touched; the repair uses the existing cloud chokepoint and explicit Local never calls out.
- **The encoding guard earned its keep:** it caught the builder's own `Set-Content` rewriting `.e2e-tauri/atlas-acceptance-artifacts.mjs` through an ANSI writer (a documented trap in AGENTS.md). The file was restored from HEAD and the changes re-applied through a UTF-8-safe editor; `sourceEncoding.test.ts` is green again.

## Performance

Measured, not asserted:

- **Deterministic normalization alone** (vitest probe, 2,000 iterations): **0.178 ms** for a 40-block live-variant document; **0.009 ms** for an already-canonical one; **0.006 ms** for a path-addressed patch. The common path adds no model call and no IPC.
- **One repair attempt:** 2.4–9.1 s of provider time in the live runs (a full model call), spent only when deterministic reading failed — 4 times across 30 live operations (1 success, 3 refusals).
- **End-to-end turns** (built app, live provider): median **3.2 s** (Flash-Lite), **5.7 s** (3.5 Flash), **4.9 s** (DeepSeek) per operation, dominated by provider generation (the AI-request ledger shows 1–2.6 s per call).
- **Native editor with 400 blocks:** open 2,044 ms, create 32 ms, autosave 44 ms (journey timings).

## Tests

| Suite | Count | Guards |
|---|---|---|
| `artifactNormalize.test.ts` | 28 | classification, idempotence (7 variants + patches), fingerprint semantics (structural keys excluded, whitespace vs case, counts), path-addressed reading (6), bounded walk |
| `artifactRepair.test.ts` | 14 | common path makes no call, known variant makes no call, one attempt, prompt framing, content-change refusal, dropped-paragraph refusal, still-invalid refusal, prose refusal, failing-call no-retry, no-cloud and explicit-Local behaviour, telemetry content-free |
| `capabilityRouter.test.ts` (+6) | 39 | the live defect replayed: existing-row link → edit_artifact; new row → canonical; explicit create vetoes; no open document → canonical; prompt forbids inventing a row |
| `artifactToolScope369` + artifact suites | unchanged, green | the move's regression net |
| `backup::restore_drill` (+ artifact chain) | 4 + 3 drills | revision content, pointer, manifest, publication labels and hashes |
| Native `artifact-journey` (+ Phase 1 section) | 66 | the above, in the built app across a restart |
| Live `--compat` | 60 (3 arms × 20) | structure acceptance, normalization/repair counts, register isolation, publish hash, honesty |

**Full gates on the frozen tree:** `tsc` 0 · unit **3,193 passed / 5 skipped (184 files)** · Rust **179 passed / 7 ignored** · eslint **0 errors** (2,536 standing `any` warnings; +160 from this phase's new code) · `lint:ps1` 17 clean · native Atlas suite re-run on the final binary (see BUILD_STATUS) · all live arms green · all drills green.

## Files changed

**Production (7):**
1. `src/renderer/lib/artifacts/modelInput.ts` **new** — the readers moved verbatim + `pathAddressedOp` + split read/validate seams.
2. `src/renderer/lib/artifacts/normalize.ts` **new** — entry points, classification, stats, bounded walk, content fingerprint.
3. `src/renderer/lib/artifacts/repair.ts` **new** — the ONE bounded attempt.
4. `src/renderer/lib/artifacts/compatTelemetry.ts` **new** — bounded, content-free ring + app-log line.
5. `src/renderer/lib/toolExecutor.ts` — readers removed (−~1,045 lines net), handlers wired through normalize→repair→validate.
6. `src/renderer/lib/atlasRuntime/capability.ts` — the existing-row rule, `link`/`attach`/`tengdu` edit verbs, the link-not-create prompt line.
7. `src/renderer/App.tsx` — install the telemetry ring at boot.

**Tests/tooling (4):** `artifactNormalize.test.ts`, `artifactRepair.test.ts` (new), `capabilityRouter.test.ts` (+6), `src-tauri/src/backup.rs` (test-only: the artifact-chain drill assertions), `.e2e-tauri/artifact-journey.mjs` (+Phase 1), `.e2e-tauri/atlas-acceptance-artifacts.mjs` (+`--compat`, +outcome model).

**Version/config:** `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` → 3.70.0.

**Change budget:** 7 production files, within the 10–15 tripwire. The one scope addition beyond "normalization" — the router's existing-row rule — is reported as a live finding below rather than smuggled in.

## Known limitations (evidence only)

1. **Pasted-material updates: 2/2 honest refusals on Flash-Lite.** The model's patch was unparseable JSON in both runs; normalization cannot convert prose, and the repair path refused it (`parse_error` / `repair_content_changed`). Nothing corrupts, but the user must retry. This is model capability, not app structure — Phase 2 territory.
2. **The one bounded repair spends a full model call** (2.4–9.1 s) and can legitimately fail; 3 of 4 live attempts were refusals. That is the designed trade (refuse rather than change content).
3. **Gemini 3.5 Flash's structural vocabulary is wider than the readers**, so its repairs are the most frequent (2/10 ops). Its `{data, headers, rows}` table shape was read; other shapes may still surface.
4. **The live harness scores an operation as honest when the model asks a clarifying question** — correct behaviour, but it means the harness cannot by itself certify that a given phrasing will ever *complete* on a given model. It measures structural compatibility, not task success rates.
5. **No live arm was run repeatedly** (one clean run per provider; Flash-Lite and DeepSeek had an earlier diagnostic run). Nondeterminism is real: DeepSeek's create-en behaved differently between two runs.
6. **The GLM arm (`z-ai/glm-5.3-flash`) was not run** — optional per the contract; time was spent on the two required arms plus DeepSeek.
7. **`shapeKeysSeen` is a diagnostic, not a taxonomy**: it lists key names, and a future model can still produce a shape outside every rule (the honest refusal path remains the backstop by design).

## Live findings recorded during this phase

Neither is a Phase 1 feature; both were found by the phase's own live/native acceptance and fixed because leaving them would have failed the phase's stated acceptance.

1. **A document turn could create a canonical RFI instead of linking one** (Gemini 3.1 Flash-Lite, first compat run). With a plan open, "Bættu við opnu RFI sem tengist burðarveggi" routed to canonical records → the envelope authorised `create_rfi` (register rfi, kind create) and refused the artifact edit; an RFI titled "Staðfesting á burðarvegg" was created and the requested link was refused — the exact inversion of the request. Fixed in the router with an existing-row rule (`opnu/existing/the open/sem tengist` + edit verb + open document ⇒ `edit_artifact`), which flips the envelope to `documentScope` and refuses the register write. Re-run live: link applied, 0 register writes; unit tests replay the phrasing.
2. **The first compat run reported two "empty answers"** — a harness defect (it read the Notebook panel for operations that ran in the global chat). Fixed to read the surface the request went to; the answers were verified present on the re-run.
3. **A content-changing repair attempt** was observed live (Flash-Lite, source-update) and refused by the fingerprint — the guard's first real-world catch.
4. **The encoding guard** caught the builder's own ANSI rewrite of a harness file; the file was restored and re-edited with a UTF-8-safe path.

---

## Builder verdict

**IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW**

Nothing in this report is a certification. Independent adversarial review (Opus) owns the verdict on whether the phase is actually safe, complete and correctly evidenced; the expectable review targets are the router rule added under §Live findings 1, the strictness calibration of the content fingerprint, and whether the live matrix is sufficient evidence for the compatibility claim.
