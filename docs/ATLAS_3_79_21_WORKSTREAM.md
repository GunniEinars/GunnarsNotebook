# ATLAS v3.79.21 — Operator Reliability Workstream

> Status: **RC CERTIFICATION EVIDENCE COMPLETE — AWAITING FINAL INDEPENDENT GLM 5.3 FLASH ADVERSARIAL RELEASE REVIEW.**
> Runtime candidate `9019cd3`; harness/test head `ff7c81f`; version surfaces `3.79.21` (built into the RC).
> Every deterministic, native and required live gate PASSES. The `v3.79.21` tag is **NOT created**,
> the `v3.79.20` release is untouched, and `v3.79.21` is **not released**.
> Source of truth for current behaviour: [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md)
> (see §0 candidate block and §23 for the canonical evidence summary).
> v3.79.20 release evidence is **not** rewritten by this document.

This workstream closes the reliability questions raised by an attempt to re-run the
2026-10-05 operator defects against the **installed v3.79.20** application on a copy of the
live database. The first chat request failed with a Gemini **401/403**; the app reported it
honestly, but the investigation exposed five defects. This file records the root cause and
the fix for each.

---

## A. Stored Gemini credential — decrypt failure vs rejected key

**Root cause: TWO distinct failures were collapsed into one 401/403.**

1. **Production root — decryption SUCCEEDS; the provider rejects the key.**
   The production ciphertext (`settings.gemini_api_key`, `enc:v2:`, 115 chars) decrypts
   cleanly under the production PBKDF2 salt (`%APPDATA%\gunnars-notebook\.encryption_salt`)
   and the machine context. The plaintext is 53 printable chars, **not** of a recognisable
   Google/Gemini key shape (`AIza…`). Verified with a read-only, secret-free diagnostic
   (decrypt-status + one-way SHA-256 prefix only, never the value).
   ⇒ **REVOKED / INVALID / not a valid Gemini key. Operator action: re-enter the key.**

2. **Isolated root — decryption FAILS, and the marker was sent as the key.**
   On a copied database under a fresh isolated data root there is no `.encryption_salt`
   (`encryption.rs::get_salt_file_path()` derives it under `paths::resolve_data_dir`), so a
   new random salt is generated, the PBKDF2 key differs, and
   `decrypt_field` returns `__DECRYPTION_FAILED__:<reason>`. That marker is **non-empty**, so
   the old `isConfigured()` (`!!key && key.length > 0`) accepted it and it was sent to
   Google as the API key → 401/403 with the real (local) cause hidden.

**Fix.** `lib/credentialState.ts` classifies a stored credential (`unset | usable |
decrypt_failed | encrypt_failed`) and `isUsableCredential()` refuses markers. Gemini /
OpenRouter / DeepSeek `setApiKey`/`setDeepSeekCredentials` refuse a marker, and
`initCloudServicesFromDB()` records the distinct `CREDENTIAL_DECRYPT_FAILED` state instead of
installing it. **No marker can reach the network.**

## B. Fail distinctly

`lib/cloudErrors.ts` now carries a machine-readable `CloudFailureCode`:
`CREDENTIAL_NOT_CONFIGURED`, `CREDENTIAL_DECRYPT_FAILED`,
`CREDENTIAL_REJECTED_BY_PROVIDER`, `PROVIDER_UNREACHABLE`, `MODEL_UNAVAILABLE`, plus
`RATE_LIMITED` / `BILLING` / `CONTEXT_OVERFLOW` / `PROVIDER_ERROR` / `TIMEOUT` / `UNKNOWN`.
A decryption marker is classified before the 401/403 branch so it can never be misreported as
a provider rejection.

## C. Cloud status chip must tell the truth

**Root cause: three compounding defects.**

1. The header dot read a single module-global test cache (`_cloudTestCache`) that was **keyed
   on nothing** — a success while testing provider A showed provider B as “Responding” for up
   to five minutes.
2. A real 401/403 on an ordinary turn **never updated** the cache; only the periodic probe
   and the Settings test wrote it.
3. The probe resolved the provider via `getCloudServiceSync()` (a module-global) while real
   turns used `getCloudService()`/`getCloudServiceWithFallback()` — the two could diverge.

**Fix.** `lib/cloudHealth.ts` is credential-scoped **by provider** and written by the
transport chokepoints (`trackAiPerformance` for chat, `recordStreamPerformance` for streams)
as well as the probe. A rejection stays unhealthy until a real request succeeds. `AiStatusDots`
renders the code (`Credential rejected (gemini)`, `Credential could not be decrypted`, …) and
redacts anything key-shaped from the stored detail. Saving a key runs the existing plain probe
so a rejected key is reflected immediately.

## D. Isolated test-provider override + external side-effect gate

`src-tauri/src/test_provider.rs` reads `GUNNARS_TEST_PROVIDER` / `_KEY` / `_MODEL`:
memory-only, **refused on the production data root**, never written to the DB/settings, never
logged (only `has_key`). While active, `main.rs` **suppresses Telegram auto-start and
scheduled backups**, and `initializeAutonomousAgent` refuses to start the loop
(`external_suppressed`) in the renderer. `IsolatedInstanceBanner` shows
“TEST PROVIDER CREDENTIAL OVERRIDE”. `system_test_provider_config` serves the credential only
on an isolated root.

## E. Update-by-title — already functionally fixed; now pinned end-to-end

Routing for the exact phrasings was already covered
(`capabilityRegisterRouting37920.test.ts`). Added the missing end-to-end pin
(`updateByTitleExact37921.test.ts`): the literal Icelandic and English sentences drive the
real executor through the v3.79.20 project-write-authority gate and update exactly one
canonical task (`priority=high`), keeping the quoted title, with the decoy untouched.

## F. Settings defaults + fail-closed autonomy

**Intended defaults are `true`** for `autonomousAgentEnabled`, `inboxWatchEnabled`,
`calendarWatchEnabled` (v3.38.0). `false` here means real side effects stop, so the contract is
that a persisted value is USER INTENT and a missing value is the only case a default may fill.
Three defects violated that; all three are now closed.

**F1 — an unreadable store failed open.** zustand `persist` swallows a malformed
`gunnars-ai-settings` value and leaves the store at those `true` defaults — so an unreadable
store was indistinguishable from a deliberate “on”. **Fix:** the store records a hydration
failure (`onRehydrateStorage`) and `decideAutonomyStart(enabled, hydrationFailed,
externalSuppressed)` refuses to start. A fresh install (no key) still uses the intended defaults;
the DB (`settings` row) carries none of these three toggles — they are renderer-localStorage only.

**F2 — the v27 migration rewrote an explicit persisted `false` to `true`.** The original v27
block did, for all three toggles:

```ts
} else if (persistedState.autonomousAgentEnabled === false) {
  state.autonomousAgentEnabled = true;   // <-- DEFAULT overriding USER INTENT
}
```

A persisted `false` cannot be distinguished from the pre-v27 (untouched) `false` default, and an
autonomous, side-effect-capable feature must never silently override a persisted off. **Fix:** the
v27 rewrite is removed. A MISSING key is still initialized to the current `true` default by the
spread at the top of `migrate` (the genuine fresh-install case); an EXPLICIT persisted value — `true`
or `false` — is preserved verbatim. **`DEFAULT VALUE != PERMISSION TO OVERRIDE STORED FALSE`.**

**F3 — the same rewrite applied to both watchers.** `inboxWatchEnabled` and
`calendarWatchEnabled` had identical `=== false → true` branches, removed by the same fix.
Their defaults are deliberately unchanged (`true`).

**Contract proven by `autonomyFailClosed.test.ts` / `autonomyStartFailClosed.test.ts`:**

| Case | Result |
|---|---|
| absent on a genuine fresh install | intended default (`true`) |
| explicit persisted `true` | preserved |
| explicit persisted `false` (pre-v27 state) | preserved → start decision REFUSES |
| corrupt/unreadable store | hydration failure → refuse (fail closed) |
| hydration not resolved | start site awaits the store module (synchronous hydration) before deciding |
| isolated test-provider mode | `external_suppressed` → refuse |
| migration uncertainty | no rewrite; persisted value wins |

Runs of the migration: it fires only when the stored `version < 32`; after it the stored version is
bumped so it does not re-run. A profile reset (localStorage cleared) is a fresh install; a copied
profile keeps its version and value; a parse failure is F1's fail-closed path. Every one of those
preserves the user's explicit `false`.

## G. Certified installer → installed executable hash

The certified standalone build output and the installed executable have different hashes at
identical size because **Tauri patches one 3-byte bundle-type marker** before bundling
(`__TAURI_BUNDLE_TYPE_VAR_UNK` → `_NSS`). Reproduced by
`.e2e-tauri/verify-installed-hash.mjs`. See
[`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) §18 for the contract and the
three recorded hashes.

## H. Cloud vision provider routing — the selected provider must be the one that runs

**Root cause: the ingest path branched on `ai_provider`, which cannot name a cloud provider.**

`ingest_worker::resolve_cloud_vision()` matched on `settings.ai_provider`, whose renderer union is
`'ollama' | 'openrouter' | 'hybrid'` — it has no `gemini`/`deepseek`/`openai-compatible` value. A
user configured for **cloud + `cloudProvider = gemini`** therefore fell into the
`"openrouter" | "hybrid"` arm: their image was ingested by **OpenRouter** when an OpenRouter key was
also present, or by the **local CPU vision model** when it was not. The gemini arm of the match was
dead. The chat/native-vision path (`visionInput.ts`) already honoured `cloudProvider`; ingest did
not, so the two disagreed.

### The contract (one provider selection, four surfaces)

| Surface | Route | Effective provider |
|---|---|---|
| Chat text | `agentController` → `cloudProviderFactory` | `cloudProvider` (via `getCloudService()`) |
| Notebook/native image | `EnhancedChatPanel` → `resolveDocumentsForVision` → `describeImagesForChat` | `cloudProvider` |
| Pasted chat image | `describeImagesForChat` | `cloudProvider` |
| Image ingest | `ingest_worker::process_image` → `resolve_cloud_vision` | **`cloudProvider`** (fixed) |

`ai_provider` decides only **cloud vs local** (`providerUsesCloud`), exactly as the renderer does.
Only `gemini` and `openrouter` accept image parts; `deepseek` / `openai-compatible` / an
unrecognised or empty value stay **local**, matching `cloudNativeVisionAvailable()`. A `gemini`
selection with no Gemini credential falls to **local**, never to OpenRouter — it never pretends to
be a provider the user did not select.

### The fix

- **`select_cloud_vision(settings, test_override)`** is a PURE selection function (no IO, no
  globals), so the routing rules are unit-tested exactly as they run; `resolve_cloud_vision()` is a
  thin IO wrapper. It mirrors `providerUsesCloud()` (`openrouter`/`hybrid` only) and rejects an
  encryption/decryption marker as a credential (`usable_credential`, the Rust twin of
  `credentialStateOf`) — a marker is non-empty and would otherwise travel to the provider as the
  key, producing a 401/403 whose true cause is local.
- **The isolated test-provider override wins for vision too.** `select_cloud_vision` consults
  `test_provider::active()` first, so `GUNNARS_TEST_PROVIDER=gemini` resolves cloud **vision** to
  Gemini Direct with the operator's in-memory credential (never persisted, never logged). The
  renderer vision path now does the same via `getTestProviderName()`: the override supersedes the
  stored `cloudProvider` for the image-capability gate, and `cloudEnabled()` counts an active
  override as cloud intent so a fresh isolated root (defaulting to the local stack) can exercise it.

### No silent cloud → local vision downgrade (chat)

A configured cloud provider that fails (401/403, empty reply, transport) used to fall back to the
local `qwen3-vl` model with only an `appWarn` the user never opens — the answer silently read as a
cloud result. `describeImagesForChat` now takes an optional `onCloudFallback` callback and raises a
`VisionCloudFallbackNotice` (attempted provider, **classified** non-secret reason, `usedProvider:
'local'`, local model). `ChatInterface` turns it into a visible toast
(`ai:visionFallbackTitle` / `ai:visionFallbackMessage`). The reason is `classifyCloudFailure`'s
already-redacted text, so no key material can ride out.

### Truthful ingest attribution

The background ingest has no immediate chat surface, so the fallback is surfaced two ways: the job
step reads `Vision analysis (local — Gemini vision failed)`, and `asset_vision` records the model
that **actually ran** (`vision_model`) plus the canonical **`visionProvider`** in `details_json`
(`"local"` / `"gemini"` / `"openrouter"`). A local fallback can never read as a cloud result in an
artifact's formal provenance.

### Deliberately unchanged

Presentation limits (60 MiB source, 80 MP source, 1600 px long edge, 1024 px fallback, 8 MiB
derivative) are untouched. No vision re-ingest UI, no `asset_vision` redesign, no crop/region
workflow is added.

## I. Provider-credential persistence and integrity (addendum B)

**Audit result: every persisted provider credential already round-trips, and no
provider save touches another provider's ciphertext.** The audited fields are
`open_router_api_key`, `anthropic_api_key`, `gemini_api_key`, `openai_api_key` (the
custom OpenAI-compatible endpoint) and `deepseek_api_key` — all `enc:v2:`-encrypted in
the `settings` row, decrypted only by `settings_get()`.

- **Ciphertext-safe save (the F6 rule).** `settings_update` reads the RAW row
  (`settings_get_raw`, never the decrypting `settings_get`) to fall back to the existing
  ciphertext for any key field the caller did not change. A `__DECRYPTION_FAILED__:`
  sentinel the frontend echoes back is treated as "unchanged" and never re-encrypted —
  proven by `secret_recovery_tests` in `commands/settings.rs`.
- **Cross-provider save isolation (B4).** New regression
  `saving_one_provider_never_touches_another_providers_ciphertext` saves four provider
  keys, then saves OpenRouter alone and Gemini alone, asserting the untouched
  providers' ciphertext is byte-for-byte unchanged and every saved value decrypts to
  exactly what was written.
- **Copied-DB decrypt failure (B9) is a LOCAL classification, never a 401.**
  `lib/credentialState.ts` classifies `unset | usable | decrypt_failed | encrypt_failed`
  and `credentialStateOf` refuses a marker; `initCloudServicesFromDB()` records
  `CREDENTIAL_DECRYPT_FAILED` and does NOT install the marker. The Rust twin
  (`encryption::is_encryption_sentinel`) is used by `select_cloud_vision`'s
  `usable_credential`, so a marker can never travel as a network key.
- **No secret crosses the boundary.** Only a boolean (`has_key`), a provider name, a
  classified code and a redacted reason ever leave the credential modules; the
  test-provider override is memory-only (`test_provider.rs`), applied after DB
  hydration, and never written to the database (`testProviderOverride.test.ts` G/H).
- **Provider state is not conflated with provider validity (B6).**
  `lib/cloudHealth.ts` is credential-scoped by provider; `AiStatusDots` renders
  `Credential rejected (gemini)` / `Credential could not be decrypted` /
  `Responding`, distinct from "stored".
- **Production Gemini current classification (B2/B3).** The production ciphertext
  decrypts cleanly under the production salt but Google rejects the plaintext and it
  does not match the expected `AIza…` shape ⇒ **STORED BUT INVALID / REJECTED**.
  Provenance of the bad value **cannot be established from the repository** ⇒
  **HISTORICAL ORIGIN UNKNOWN — CURRENT STORED VALUE INVALID**. (No plaintext is
  recorded anywhere.)

## J. Vision re-analysis (addendum A6/A7)

There was no supported way to re-run vision on an existing image, and no way to find
the images that needed it, without hand-written SQL. Two commands now provide both
(`commands/knowledge.rs`), reusing the upload path's `IMAGE_PREPROCESS` job:

- **`vision_reanalysis_candidates(project_id?, limit?)`** — read-only. Lists image
  assets with their current model/provider and flags the ones that need re-analysis:
  analysed by the local model, a legacy row with no recorded attribution, a failed
  analysis, or no analysis at all. It queries `assets`/`asset_vision` directly — Atlas
  never issues SQL.
- **`vision_reanalyze(asset_id, project_id?)`** — write. Verifies the asset is an
  image, enforces an exact `project_id` match (project isolation), refuses a missing
  original file, refuses to queue a second job while one is queued/running, and
  enqueues the ORIGINAL asset (never a derivative, never a duplicate row). It reports
  the attribution it is replacing. The worker records the model that actually runs.
- **Atlas tools** `list_vision_assets` (read) and `reanalyze_image` (write) expose the
  same path; `reanalyze_image` is classified as a write (`writePredicate` `reanalyze_`)
  and honours the Frozen/Closed project authority gate before queueing.
- **Architectural limit, stated honestly:** `asset_vision` keeps ONE current row per
  asset (INSERT OR REPLACE); it has no revision history, so re-analysis replaces the
  prior analysis rather than adding a revision. The previous model is reported in the
  response and the app log, not retained as a durable historical row. Adding revision
  history is a schema change and is deliberately NOT done here.
- Guards: `vision_reanalysis_tests` (Rust, real on-disk DB), plus
  `list_vision_assets`/`reanalyze_image` wired through `toolInvariant`,
  `sandboxEnforcement` and `atlasRuntime` (advertised ⊆ gate ⊆ implemented, and both
  classified).

## K. Adaptive drawing detail — IMPLEMENTED (Blocker 1)

The addendum asks for an overview + high-resolution tile/region strategy so a vision model can read
small annotations on a construction drawing that the single 1600 px presentation derivative blurs.
This is now built in `src-tauri/src/vision_pipeline.rs` as a deterministic, pure pipeline (see
[`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) §22 for the full contract):

- **Classification** is deterministic — dimensions, lossless-format signal and file-name tokens; no
  LLM decides whether tiling is needed. `photograph` / `drawing` / `document` / `overview_only`.
- **Overview** keeps the existing bounded presentation contract (1600 px / 1024 fallback / 8 MiB).
- **Tiles** are native-resolution crops, grid capped at 4×4 = 16 with 64 px overlap, each recording
  its coordinates back into the original.
- **Combined analysis**: ingest sends overview + labelled regions in ONE provider call (new
  `call_gemini_vision_multi` / `call_openrouter_vision_multi`); the local fallback analyses up to
  five parts and combines them in the app with region tags and de-duplication.
- **Traceability**: every tile carries its source coordinates, and the analysis records the region
  manifest in `asset_vision.details_json.analysisRegions`.

**Synthetic drawing regression (red-first, pipeline resolution — not OCR).** A 4000×3000 synthetic
drawing carries a 1-px checkerboard whose detail is exactly measurable. The overview (1600 px)
collapses its contrast below a third of the tile's; the native tile is **byte-identical** to the
source crop; a marker placed on the first interior tile boundary is **fully inside one tile** via the
overlap; a photograph is not tiled and is never upscaled. Proven in `vision_pipeline::tests` and,
natively through the real IPC, in `.e2e-tauri/vision-pipeline-native.mjs` (16/16).

## K2. Vision analysis history — IMPLEMENTED (Blocker 2)

`asset_vision` kept ONE current row (`INSERT OR REPLACE`), so re-analysis destroyed the previous
interpretation. Schema **v42** adds `asset_vision_revisions` (append-only) and
`asset_vision.latest_revision_id` (current). `store_vision_results` appends a revision then updates
the current row; `vision_analysis_history` returns the whole history with the current one flagged;
legacy rows are backfilled as revision 1; an artifact's visual manifest pins `analysisRevisionId`
alongside `contentSha256`. Re-analysis reuses the ORIGINAL asset and never deletes the prior
analysis. Guards: `vision_revision_tests`, `vision_reanalysis_tests`,
`v42_backfills_a_legacy_analysis_as_revision_one`, `visionRevisionTraceability37921.test.ts`, and the
native `vision-pipeline-native.mjs`.

## Tests added

| Area | Test |
|---|---|
| Credential states + codes + service refusal | `credentialDiagnostics.test.ts` |
| Credential-scoped health, rejection persists, success clears | `cloudHealth.test.ts` |
| Corrupt store detected (fail closed) | `autonomyFailClosed.test.ts` |
| Start decision refuses on corruption / suppression | `autonomyStartFailClosed.test.ts` |
| Exact IS/EN update-by-title through the executor | `updateByTitleExact37921.test.ts` |
| Installer → installed hash helpers + contract | `installedHashProvenance.test.ts` |
| Test-provider override (install / no-persist / no-log / gating) | `testProviderOverride.test.ts` |
| Rust override predicate + refusal + side-effect suppression | `src-tauri/src/test_provider.rs` |
| Ingest vision provider selection (A/B/C/D/G) | `src-tauri/src/ingest_worker.rs` `cloud_vision_selection_tests` |
| Ingest attribution = actual model + provider | `src-tauri/src/ingest_worker.rs` `vision_attribution_tests` |
| Chat/native vision routing + visible fallback notice | `visionProviderRouting37921.test.ts` |

## Gates

Deterministic gates (run on the `fix/v3.79.21-operator-retest-reliability` branch, version **3.79.21**):

- `npx tsc --noEmit` → **0 errors**.
- Unit suite → **5,891 passed / 8 skipped / 0 failed** (362 files: 360 passed, 2 skipped).
- Rust suite → **341 passed / 0 failed / 10 ignored** (`--test-threads=1`, `--skip export_bindings`).
- ESLint → **0 errors** (3,427 standing `no-explicit-any` warnings; not suppressed).
- `lint:ps1` → **18 scripts clean**.
- `sourceEncoding.test.ts` → **4 passed**.
- Renderer build (`npm run build`) → **exit 0**.

### Fresh v3.79.21 RC (built from runtime commit `9019cd3`)

| Artifact | SHA-256 | Size |
|---|---|---|
| Standalone build output (`release/gunnars-notebook.exe`, pre-bundle, `UNK`) | `91A7A982CA5A8DC573148252A714EB43A545DD8654B2FF9D1C9B460979A66D4D` | 27,372,903 |
| Installer (`Gunnars Notebook_3.79.21_x64-setup.exe`) | `011FD1716853D06539B5C9D0B1CF854D220D69ED110EB271181A55567945623E` | 9,294,166 |
| Installed executable (what the installer produces) | `C7E78BA97274C01D828A57B2E521F2817A4EFE1FF721AB4BD4EDBAE51D6306B7` | 27,372,903 |

`verify-installed-hash.mjs --version 3.79.21` against this installer: `onlyBundleTypeMarkerDiffers: true`, same
size, **exit 0** — the installed executable differs from the standalone ONLY by Tauri's bundle-type
marker. FileVersion / ProductVersion = `3.79.21`.

> Superseded RCs — do **not** reuse: `7CB25820…`/`1C82975D…`/`1CD3A7BD…` (built from `1964779`)
> and `B430E0E7…`/`9C1CA94C…`/`E92F7C70…` (built from `d14fef8`, before the tile-gating fix).

### Native acceptance on the fresh RC

- **smoke** (`npm run test:e2e:tauri`) → **PASSED** (native boot → IPC → SQLite → DOM, register
  vocabularies, multi-project isolation, lifecycle).
- **isolation** (`.e2e-tauri/isolated-data-root.mjs`) → **18/18**, production DB and WebView
  profile untouched.
- **graceful quit** (`.e2e-tauri/graceful-quit.mjs`) → **10/10** (both quit paths; WAL checkpointed,
  no orphan `llama-server`).
- **operator acceptance** (`.e2e-tauri/atlas-operator-acceptance.mjs`) → **47/47** deterministic
  (delete integrity, invented-field protection, project-less create, RFI numbering, IS confirmations,
  update-by-title, task/tool selection, artifact quality gate).
- **compact tool results** (`.e2e-tauri/tool-result-compact.mjs`) → **13/13**.
- **cloud seam** (`.e2e-tauri/cloud-seam-regression.mjs`) → **PASSED**.
- **vision pipeline + history** (`.e2e-tauri/vision-pipeline-native.mjs`) → **16/16** (drawing
  classification, overview + covering regions with coordinates, durable analysis history with the
  current revision flagged and the prior preserved, re-analysis reusing the original).
- **atlas-e2e** (`.e2e-tauri/atlas-e2e.mjs`) → **28 scenarios / 255 assertions / 0 failures**
  (was 15 failures; see the triage below).
- **live drawing / re-analysis** (`.e2e-tauri/atlas-acceptance-vision-drawing-live.mjs`, REAL
  Gemini) → **13/13**: initial job completed, a real analysis revision created, attributed to
  `provider=gemini` / `model=gemini-3.1-flash-lite`, re-analysis completed with the prior revision
  preserved unchanged, a new current revision created with the same attribution, source asset
  unchanged.
- **live site photo / notebook image** (`.e2e-tauri/atlas-acceptance-vision-image-type.mjs`) →
  **30/30** (source 4000×3000 production-style photograph discovered through a project-linked
  Notebook/KB source, original dimensions and original SHA logged, bounded presentation derivative,
  exactly ONE native image attached, no raw image bytes in logs, real visible observations, one
  canonical Artifact created on the correct project grounded in the photograph, source provenance
  retained, a revision appended, artifact read-back real, `data-verified=true`). The earlier,
  pre-strengthening run recorded **26/26**; the strengthened harness is the final result.
- **controlled cloud → local chat image fallback**
  (`.e2e-tauri/atlas-acceptance-chat-image-fallback.mjs`) → **8/8**: an isolated INVALID Gemini
  credential is written into a COPY of the real database; a synthetic image is attached through the
  REAL global chat file input; the cloud attempt is made and fails; the failure is classified; the
  LOCAL `qwen3-vl` reads the image instead; a VISIBLE warning names the attempted provider
  (`gemini`); the cloud health chip reads `Cloud AI: Not responding — check model/key (gemini)`,
  never `Responding (gemini)`.
- **test-provider credential integrity**
  (`.e2e-tauri/atlas-acceptance-test-provider-integrity.mjs`) → **5/5**: with
  `GUNNARS_TEST_PROVIDER_KEY` provably ACTIVE, every persisted credential ciphertext
  (`open_router_api_key`, `gemini_api_key`, `anthropic_api_key`, `openai_api_key`,
  `deepseek_api_key`) is byte-identical before/after, the override key plaintext is absent from the
  database bytes, and the PRODUCTION database file is unchanged.

### atlas-e2e — the 15 failures triaged to zero (harness/test only)

All 15 were harness/test defects; **no product defect** was found and no runtime source changed
(`git diff 9019cd3 HEAD -- src-tauri/src src/renderer/lib src/renderer/components` is empty).

| Group | Count | Classification | Cause |
|---|---|---|---|
| Parts 16 / 16c | 7 | HARNESS STALE | v3.79.20's compact tool results collapse a read-only `run_skill` result into `ToolCallSummary`; the harness read only the assistant body. It now reads the WHOLE rendered turn (expanding the summary). The Skill's single retry is now scripted so the incomplete case fails for the coverage gap, not an empty queue. |
| Parts 19 / 21 / 22 / 23 | 8 | TEST DATA / PRECONDITION | The user message must NAME the status the model writes. A bare statement ("RFI-777 er enn í vinnslu"; "AF-102 hefur verið gefin út" while the model writes `delivered`) carries no authority for `status`, so the app's own `dropModelInferredFields` guard correctly drops the model-invented value and the write is a no-op. The messages now name the state ("í drög" / "afhent"); product behaviour is unchanged. |
| Readiness (affects 18/19 in isolation) | — | HARNESS STALE | The autonomous agent owns the semantic-event triggers and initializes ~12 s after mount; an isolated `GNN_E2E_ONLY` run could mutate before the listener existed. The suite now waits for the app's own "Semantic event triggers started" line. |

Commits: `fa35ee6` (atlas-e2e + image-type actual-provider assertion + the drawing lifecycle wait)
and `ed0ae6d` (the two new chat-image harnesses + the test-provider integrity harness). Both are
harness/test-only.

### Final live certification (v3.79.21 RC) — ALL REQUIRED GATES PASS

Runtime candidate `9019cd3`; harness/test head `ff7c81f47785bfb6379e4d23a93ab2784631bc65`.
No runtime source changed after `9019cd3` (`git diff --name-only 9019cd3 HEAD -- src-tauri/src
src/renderer/lib src/renderer/components src/renderer/pages src/renderer/store` is empty); every
post-`9019cd3` commit is harness/test or docs.

| Live gate | Command | Result |
|---|---|---|
| Chat image (CLOUD-configured, isolated) | `node .e2e-tauri/atlas-acceptance-chat-image-live.mjs` | **16/16 — ALL PASSED** |
| Ordinary Gemini chat | `node .e2e-tauri/atlas-acceptance-ordinary-chat-live.mjs` | **9/9 PASS** |
| Notebook / site photo / artifact | `node .e2e-tauri/atlas-acceptance-vision-image-type.mjs` | **30/30 PASS** |
| Drawing + re-analysis | `node .e2e-tauri/atlas-acceptance-vision-drawing-live.mjs` | **13/13 PASS** |
| Controlled cloud → local chat-image fallback | `node .e2e-tauri/atlas-acceptance-chat-image-fallback.mjs` | **8/8 PASS** |
| Test-provider / credential integrity | `node .e2e-tauri/atlas-acceptance-test-provider-integrity.mjs` | **5/5 PASS** |

**Chat-image live — the final result (16 checks, 0 failures).** The whole turn is proven:
real image → Gemini Direct vision pre-pass → the app's OWN CLOUD routing → Gemini final streamed
answer → a visible non-empty response, with **no local model dependency and no OpenRouter
transport**. The isolated instance was configured CLOUD before submit
(`aiProvider=openrouter`, `cloudProvider=gemini`); the harness's `7-no-local` check requires
`ollama/llamacpp calls = none` — a local call during the cloud-configured image turn is a
**FAILURE**, not a permitted answer. Explicit proof lines: `0-isolated` (isolated data root =
true), `0-override` (isolated test-provider override ACTIVE; provider=gemini; hasKey=true),
`0-cloud-config`, `1-attached` (real image via the global chat file input),
`2-cloud-vision-attempted` (cloud-native vision via gemini), `3-routed-cloud` (the app routed the
turn to CLOUD), `4-no-fallback` (no cloud→local vision fallback),
`5-actual-provider=gemini`, `5-actual-model=gemini-3.1-flash-lite`, `6-no-openrouter` (no
OpenRouter transport call), `7-no-local`, `8-cloud-vision-telemetry` (Gemini vision pre-pass;
`request_type=chat`, 1 row), `9-cloud-answer-telemetry` (Gemini final answer;
`request_type=stream_chat`, 1 row), `10-no-consent` (no local timeout / cloud-consent recovery
dialog), `11-real-response` (483 chars), `12-no-bytes` (no raw image data-url, no key material).
Operator-local canonical report: `%TEMP%\gn_chat_image_live_out_16448\report.json` (not committed).

**Ordinary Gemini chat — 9/9 PASS.** Isolated root; isolated test-provider override active;
cloud-configured instance; the app routed CLOUD; actual provider = gemini; actual model =
`gemini-3.1-flash-lite`; no OpenRouter; no local model; real response (31 chars).

**Notebook / site photo / artifact — 30/30 PASS.** A real production-style 4000×3000 photograph
through a project-linked Notebook/KB source; original dimensions and original SHA logged; a single
bounded presentation derivative; exactly ONE image attached; no raw image bytes in logs; real
visible observations; one canonical Artifact created on the correct project; source provenance
retained; a revision appended; artifact read-back real and grounded in the photograph;
`data-verified=true`.

**Drawing + re-analysis — 13/13 PASS.** Real Gemini analysis; actual provider = gemini; actual
model = `gemini-3.1-flash-lite`; initial job terminal = completed; usable analysis returned;
re-analysis queued and completed; prior revision preserved; new revision created and current;
original source unchanged.

**Controlled cloud → local chat-image fallback — 8/8 PASS** and **test-provider credential
integrity — 5/5 PASS** (both described in full above).

**Production database — untouched.** Every live gate runs against an isolated data root or a COPY
of the database, and the test-provider override is memory-only (never written to the DB, never
logged). No run wrote to the production database.

**Production Gemini credential.** Classified **STORED BUT INVALID / REJECTED** — the stored
ciphertext decrypts cleanly under the production salt, so it is NOT a decrypt failure; Google
rejects the plaintext and it does not match the expected `AIza…` shape. Historical origin is
**UNKNOWN**. This does not affect the isolated test-provider runs. Post-release operator action:
enter a new valid production Gemini key through Settings. Do **not** replace unrelated healthy
provider credentials.

**v3.79.20 — unchanged.** Tag object `a132207ba5f89f00305491071072e25ff698ad7d` → peeled
`71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a`. No `v3.79.21` tag exists.

**Harness/test history (corrections only — NO runtime defect / no product fix).** All
post-`9019cd3` commits are harness/test or docs; none changed runtime source:

| Commit | What it corrected (harness/test only) |
|---|---|
| `fa35ee6` | The 15 atlas-e2e failures (stale compact-tool-result reads, test-data preconditions, the semantic-trigger readiness wait) plus the drawing re-analysis lifecycle race; asserts the ACTUAL vision provider. |
| `9acf9d6` | Attributes a local TEXT answer separately from a vision fallback; splits the ordinary-chat live concern into its own harness. |
| `21df1555ba92748a96bbaf48d453a71e26d8abec` | Lifecycle-safe assistant-response read-back: bounded state polling replaces an arbitrary answer read-back sleep. |
| `ff7c81f47785bfb6379e4d23a93ab2784631bc65` | Runs the final chat-image turn on a CLOUD-configured isolated instance; separates the Gemini vision telemetry from the Gemini final-answer telemetry; requires no local calls and no consent/recovery path. |

These are **acceptance/certification harness corrections, not product fixes**.

### Historical blockers (RESOLVED — preserved as history)

The blockers below were true when first recorded and are now closed by the final live runs above.
They are kept so the progression is not erased.

1. **"26/26 actual provider" — CLOSED.** The evidence proved Gemini Direct answered the vision
   turn; the harness now ASSERTS provider / `model_name` / `request_type` from
   `ai_model_performance` instead of the configured `cloudProvider`. The strengthened harness ran
   to **30/30 PASS**.
2. **"Live pasted chat image and live ordinary Gemini chat not performed" — CLOSED.** Both ran on
   a cloud-configured isolated instance with the operator's isolated test-provider credential:
   chat-image **16/16**, ordinary chat **9/9**.
3. **"Production Gemini credential INVALID" — CURRENT, not a blocker of the isolated runs.**
   Classification unchanged: **STORED BUT INVALID / REJECTED**; operator action is to re-enter a
   valid key. It does not affect the isolated test-provider certification.

### Remaining release blocker

**FINAL INDEPENDENT GLM 5.3 FLASH ADVERSARIAL RELEASE REVIEW.** Until that review APPROVES,
`v3.79.21` is **not released** and the annotated tag must **not** be created. After approval, and
only then, the operator may create the annotated `v3.79.21` tag on runtime commit `9019cd3`.
