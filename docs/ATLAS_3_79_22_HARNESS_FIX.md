# ATLAS 3.79.22 — Capability-Verification Harness Hardening (post-adjudication)

> **Harness/test/docs only.** No runtime, parser, provider or product source was
> changed. No rebuild. No tag. v3.79.21 remains RELEASED AND FROZEN; the v3.79.22
> runtime commit `6c1351d12c59d7b00e7ba6aa50dd09bfc118c863` and its build
> artifacts (`9EF31D37…`, installer `E562F035…`, installed `F278B0CD…`) are
> untouched.

## 1. The adjudicated failure

`node .e2e-tauri/capability-verification.mjs --live --arm gemini-direct` reported
all six dimensions `failed / provider_error` in ~276 ms. **No Gemini request ever
left the application.**

Root cause: the harness copied the production database to a temp file and set
only `GUNNARS_DB_PATH`. Because `GUNNARS_DATA_DIR` was unset, the app resolved
its `.encryption_salt` under the temp root — a different (or absent) salt than the
one the copied `gemini_api_key` ciphertext was produced under. `decrypt_field`
therefore returned the `__DECRYPTION_FAILED__:` marker; `GeminiService.setApiKey`
refuses a marker (correctly), so `chat()` threw *"Gemini API key not configured"*
before any fetch. The runner flattens that throw to `provider_error`, and the
harness had **no credential preflight** — so a purely local decrypt failure was
indistinguishable from a provider failure.

Three harness defects compounded it:

1. the DB copy did not carry the encryption context;
2. the live arm exited `0` and printed **ALL CHECKS PASSED** whenever a record
   existed for every dimension and none was left `unverified` — i.e. **six
   `failed` dimensions still exited 0**;
3. the post-verification ordinary-chat check accepted *any* successful
   `request_type=chat` row, so a local `llamacpp` fallback satisfied a "Gemini
   verified" claim. Parts A/B also leaked `%TEMP%\gn_capability_a_*` /
   `gn_capability_b_*`.

## 2. What changed (harness only)

### `.e2e-tauri/lib/capability-isolation.mjs` (new)

Builds ONE self-contained temp root per arm:

```
<tmp>/gn_capability_live_<arm>_XXXX/
  database/gunnars.db  (+ -wal / -shm)
  .encryption_salt
```

It copies the SQLite database **and the matching production `.encryption_salt`**,
and removes the whole root in a `finally` with retries (WebView2/SQLite release
handles asynchronously). Also provides `cleanupStaleCapabilityTemp()` (removes
only `gn_capability_*` names), `fileIdentity()` and `productionUnchanged()` for
the read-only production guarantee.

### `.e2e-tauri/lib/capability-preflight.mjs` (new)

- A byte-faithful mirror of `encryption.rs` for the current `enc:v2:` envelope
  (`deriveCredentialKey` / `decryptEnvelope` / `classifyStoredCredential`), so the
  COPIED database + COPIED salt can be classified **before booting anything**.
- The renderer credential vocabulary, mirrored exactly
  (`credentialStateOf` ↔ `src/renderer/lib/credentialState.ts`).
- Distinct verdicts: `CREDENTIAL_MISSING` / `CREDENTIAL_DECRYPT_FAILED` (never
  flattened to `provider_error`).
- `probeProviderAuth()` — ONE bounded, read-only provider auth call that turns a
  rejected key into `CREDENTIAL_REJECTED_BY_PROVIDER` before the six dimensions.
  It never returns or logs key material.
- `selectAttribution()` / `evaluateOrdinaryChat()` require **both** provider and
  model to match, so a local `ollama`/`llamacpp` row can never satisfy a Gemini
  proof.
- `evaluateArmCertification()` — an arm is `CAPABILITY_VERIFIED` only when every
  required dimension is `verified` **and** the app's own ledger proves ≥1 request
  to the target provider/model; otherwise `NOT_CERTIFIED` with the exact
  dimension, failure code and `CapabilityFailureStage`.

### `.e2e-tauri/capability-verification.mjs` (reworked)

- `boot()` accepts a data dir and launches with **both** `GUNNARS_DATA_DIR` and
  `GUNNARS_DB_PATH`.
- Parts A and B build isolated roots and remove them in `finally`.
- PART C, per arm: copy DB + salt → neutralise outbound → credential preflight →
  boot → **app-side decrypt confirmation** via `settings_get` → bounded provider
  auth probe → six dimensions → provider attribution from `ai_performance_list` →
  certification → ordinary-chat attribution (provider+model).
- Exit code `= 0` only when every harness assertion held **and** every requested
  live arm certified. A focused `--live --arm <name>` skips Parts A/B so the one
  clean live attempt is not delayed by a ~25-minute local run.
- A startup sweep removes stale `gn_capability_*` temp artefacts.
- The report (`capability-live-report.json`) now records the credential preflight,
  provider auth, per-dimension code/stage, attribution and certification.

### `src/renderer/tests/capabilityHarnessPreflight.test.ts` (new)

24 tests over the pure rules and the isolation helpers, plus structural
assertions against the harness source: wrong-salt → `CREDENTIAL_DECRYPT_FAILED`
(never `provider_error`), missing → `CREDENTIAL_MISSING`, provider rejection →
`CREDENTIAL_REJECTED_BY_PROVIDER`, six-failed cannot certify, six-verified
certifies only with a target-provider request, a local chat row cannot satisfy
Gemini attribution, copied DB + copied salt decrypts, production unchanged
detection, temp cleanup on success and failure, and the credential vocabulary
staying identical to the runtime's.

## 3. Credential inspection (safe; no key printed or logged)

Against the live production database and its real salt:

```
cloud_provider     = gemini
gemini_model       = gemini-3.1-flash-lite
encryptedPresent   = true
decrypt state      = usable
verdict            = OK
provider auth      = reached=true status=200 code=OK
```

The persisted Gemini credential decrypts under the production salt and the
provider **accepts it** (`GET /v1beta/models/gemini-3.1-flash-lite` → 200).

## 4. The live run (ONE clean attempt; not retried)

```
node .e2e-tauri/capability-verification.mjs --live --arm gemini-direct
```

| Dimension | State | Code | Stage |
|---|---|---|---|
| Conversation | **verified** | — | — |
| Tool use | failed | `empty_response` | `empty_response` |
| Tool results | **verified** | — | — |
| Project reads | **verified** | — | — |
| Document creation | failed | `repair_refused` | `document_not_created` |
| Document editing | **verified** | — | — |

- Credential preflight: `usable / OK`; salt copied; provider auth `200`.
- Attribution: **14** `gemini` / `gemini-3.1-flash-lite` requests recorded in the
  run window (the app's own ledger) — the result IS Gemini-tested.
- Ordinary chat after verification: answered by
  `gemini / gemini-3.1-flash-lite`, `localRows=0`.
- Production database and salt: **unchanged** (identity snapshot before/after).
- Exit code: **non-zero** — `LIVE ARM(S): NOT CERTIFIED`.
- `NOT_CERTIFIED`: `tool_use: empty_response`, `artifact_create: repair_refused`.

The harness fix is proven: the run reached Gemini, recorded it, and did **not**
false-pass. The two failures are a genuine capability result of this attempt (the
probes run at temperature 0; the runner is the unchanged 3.79.22 runtime). The
app's autonomous loop also ran on the copied instance (the run window carries a
few `llamacpp` / `openrouter` rows) — reported, not hidden; certification used
only target-provider rows.

## 5. Status

- Harness: fixed and self-contained.
- Credential: valid and provider-accepted.
- Live arm: executed once; **NOT CERTIFIED** (2 of 6 required dimensions failed,
  exact stages above).
- No runtime change is implied or made here. Whether `tool_use: empty_response`
  and `artifact_create: repair_refused` are model nondeterminism or a probe-design
  issue is a runtime question and is explicitly **out of scope** for this
  harness fix — it must be decided by a separate, authorized runtime pass.
