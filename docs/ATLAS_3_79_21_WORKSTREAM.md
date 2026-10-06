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

---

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

## Gates

Deterministic gates (run on the `fix/v3.79.21-operator-retest-reliability` branch, version bumped
to **3.79.21**):

- `npx tsc --noEmit` → **0 errors**.
- Unit suite → **5,879 passed / 8 skipped / 0 failed** (359 files, 2 skipped).
- Rust suite → **318 passed / 0 failed / 10 ignored** (`--test-threads=1`; the test profile
  compiled as `gunnars-notebook v3.79.21`, confirming the version bump).
- ESLint → **0 errors** (3,413 standing `no-explicit-any` warnings; not suppressed).
- `lint:ps1` → **18 scripts clean**.
- `sourceEncoding.test.ts` → **4 passed**.
- Renderer build (`npm run build`) → **exit 0**.

**Not yet run (blockers to RC certification):** no v3.79.21 native build, native acceptance,
installed-hash provenance against the v3.79.21 installer, or live real-provider acceptance has
been performed. `verify-installed-hash.mjs` has only been exercised against the v3.79.20
installer; the v3.79.21 installer does not exist yet. See the final report for the current verdict.
