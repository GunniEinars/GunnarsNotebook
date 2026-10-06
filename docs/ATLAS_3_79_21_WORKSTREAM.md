# ATLAS v3.79.21 — Operator Reliability Workstream

> Status: **candidate** (implementation done; version NOT bumped; v3.79.20 tag untouched).
> Source of truth for current behaviour: [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md).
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

## K. Addendum status: adaptive drawing detail is NOT yet implemented

The addendum asks for an overview + high-resolution tile/region strategy so a vision
model can read small annotations on a construction drawing that the single 1600 px
presentation derivative blurs. That is a genuine new subsystem:

- the resolver (`resolve_visual_source_in`, `build_presentation`) yields ONE bounded
  derivative and has no notion of a tile, a region or its coordinates;
- both the chat/native vision path (`describeImagesForChat`) and ingest
  (`process_image`) attach exactly one image;
- every result would need source-region coordinates added to its provenance.

This is a major architectural expansion (new tile generation, region identity, multi-
image model payloads, provenance fields, and a photo-vs-drawing decision). Per the
release discipline, it is **recorded as an OPEN BLOCKER, not half-implemented**. The
deterministic photo-vs-drawing decision (A5) and the tile generation/region
traceability (A4/A11) remain to be built; the live drawing-detail acceptance (A11)
therefore cannot pass yet.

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

Deterministic gates (run on the `fix/v3.79.21-operator-retest-reliability` branch, version bumped
to **3.79.21**):

- `npx tsc --noEmit` → **0 errors**.
- Unit suite → **5,887 passed / 8 skipped / 0 failed** (360 files: 358 passed, 2 skipped).
- Rust suite → **332 passed / 0 failed / 10 ignored** (`--test-threads=1`, `--skip export_bindings`;
  the test profile compiles as `gunnars-notebook v3.79.21`).
- ESLint → **0 errors** (3,422 standing `no-explicit-any` warnings; not suppressed).
- `lint:ps1` → **18 scripts clean**.
- `sourceEncoding.test.ts` → **4 passed**.
- Renderer build (`npm run build`) → **exit 0**; the Tauri release build's pre-bundle renderer step
  also succeeded.

### Fresh v3.79.21 RC (built from commit `1964779`)

| Artifact | SHA-256 | Size |
|---|---|---|
| Standalone build output (`release/gunnars-notebook.exe`, pre-bundle, `UNK`) | `7CB258203295B8CDA1E18F331373EFE2B1B7256C32C59B4E4EEAF27A6717190A` | 27,276,940 |
| Installer (`Gunnars Notebook_3.79.21_x64-setup.exe`) | `1C82975D2ED78D4F3AFE327987D6482EBD13D521341A5B23F9504DBE5E3BB882` | 9,264,788 |
| Installed executable (what the installer produces) | `1CD3A7BD0789A7C277F9B6C734D21F676513D7ACFB8660D4505214B974BE8887` | 27,276,940 |

`verify-installed-hash.mjs` against this installer: `onlyBundleTypeMarkerDiffers: true`, same
size, **exit 0** — the installed executable differs from the standalone ONLY by Tauri's bundle-type
marker. FileVersion / ProductVersion = `3.79.21`.

### Native acceptance on the fresh RC

- **smoke** (`npm run test:e2e:tauri`) → **PASSED** (native boot → IPC → SQLite → DOM).
- **isolation** (`.e2e-tauri/isolated-data-root.mjs`) → **18/18**, production DB and WebView
  profile untouched.
- **graceful quit** (`.e2e-tauri/graceful-quit.mjs`) → **10/10** (both quit paths; WAL checkpointed,
  no orphan `llama-server`).

### Blockers to RC certification (honest)

- **Adaptive drawing overview + high-resolution tile strategy (addendum A4/A5/A11)** is designed
  but NOT implemented — see §K. Without it the live drawing-detail acceptance cannot pass, and the
  addendum's drawing-detail requirement is uncovered.
- **Live provider acceptance (addendum A10, Parts 15/16)** was not performed: no
  operator-supplied isolated provider credential was available in this environment, so no live
  Gemini chat or vision result exists. The test-provider override path is unit/Rust-proven, not
  live-proven.
- Native operator-acceptance / cloud-health / autonomy-migration / update-by-title / credential
  diagnostics acceptance have unit and (where applicable) Rust coverage, but were not all re-run
  natively on this RC in this session.

See the final report for the current verdict.
