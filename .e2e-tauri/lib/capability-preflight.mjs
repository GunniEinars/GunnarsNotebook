/**
 * Capability-verification harness — credential preflight, provider attribution
 * and per-arm certification. PURE + one bounded network probe; no driver, no
 * app state.
 *
 * WHY THIS EXISTS
 * ---------------
 * The 3.79.22 `--live --arm gemini-direct` run reported all six dimensions
 * `failed / provider_error` in ~276 ms. No Gemini request ever left the app: the
 * harness copied the production database into a temp root but did NOT carry the
 * production `.encryption_salt`, so the isolated instance derived a DIFFERENT
 * PBKDF2 key, `decrypt_field` returned the `__DECRYPTION_FAILED__:` marker for
 * the copied `gemini_api_key`, and `GeminiService.setApiKey` refused to install
 * it — `chat()` threw "Gemini API key not configured" before any fetch. The
 * runner flattens that throw to `provider_error`, and the harness had no
 * credential preflight, so a local, un-runnable condition was indistinguishable
 * from a provider failure.
 *
 * This module makes the credential state and the provider attribution explicit
 * and machine-readable, and decides certification from them. It NEVER prints,
 * logs, returns in an evidence object, or otherwise exposes key material: only
 * booleans, status codes and identifiers cross its boundary.
 *
 * The decryption mirror (`deriveCredentialKey` / `classifyStoredCredential`)
 * reproduces `src-tauri/src/encryption.rs` exactly for the current `enc:v2:`
 * envelope, so the harness can classify a COPIED database + salt BEFORE booting
 * anything — which is also how the "copied salt matches the copied ciphertext"
 * property is proved. The runtime's own `credentialStateOf` vocabulary
 * (`src/renderer/lib/credentialState.ts`) is mirrored byte-for-byte here; the
 * prefixes are a cross-boundary contract.
 */

import { createDecipheriv, pbkdf2Sync } from 'node:crypto';

// ── Cross-boundary constants (must stay byte-identical to the Rust + TS sides) ─

export const ENCRYPTION_PREFIX = 'enc:v2:';
export const DECRYPTION_FAILED_PREFIX = '__DECRYPTION_FAILED__:';
export const ENCRYPTION_FAILED_PREFIX = '__ENCRYPTION_FAILED__:';

/** `encryption.rs`: PBKDF2-HMAC-SHA256, OWASP iteration count, 256-bit key. */
export const PBKDF2_ITERATIONS = 600_000;
export const PBKDF2_KEY_LENGTH = 32;
export const NONCE_LENGTH = 12;
/** `encryption.rs`'s `SALT` constant (the machine-KDF pepper, not the file salt). */
export const MACHINE_KDF_PEPPER = 'GunnarsNotebook-v1-salt-2026';

/** The one Gemini target the live gate accepts. */
export const REQUIRED_GEMINI_PROVIDER = 'gemini';
export const REQUIRED_GEMINI_MODEL = 'gemini-3.1-flash-lite';

/** Provider → the settings column that holds its encrypted credential. */
export const PROVIDER_CREDENTIAL_COLUMN = {
  gemini: 'gemini_api_key',
  openrouter: 'open_router_api_key',
  deepseek: 'deepseek_api_key',
};

/** Provider → the settings column that holds its model id. */
export const PROVIDER_MODEL_COLUMN = {
  gemini: 'gemini_model',
  openrouter: 'open_router_model',
  deepseek: 'deepseek_model',
};

/**
 * The dimensions a live arm must have VERIFIED to certify. Cloud arms must pass
 * every dimension — including the two artifact dimensions, which are
 * `not_applicable` only on the fully-local stack.
 */
export function requiredDimensionsFor(provider) {
  const all = ['conversation', 'tool_use', 'tool_result_followup', 'canonical_read', 'artifact_create', 'artifact_edit'];
  if (provider === 'local') return all.filter((d) => d !== 'artifact_create' && d !== 'artifact_edit');
  return all;
}

// ── Credential state (mirror of src/renderer/lib/credentialState.ts) ──────────

/**
 * Classify a DECRYPTED stored credential exactly as the renderer does. Returns
 * `unset | usable | decrypt_failed | encrypt_failed`.
 */
export function credentialStateOf(value) {
  if (value == null || String(value).trim() === '') return 'unset';
  const v = String(value);
  if (v.startsWith(DECRYPTION_FAILED_PREFIX)) return 'decrypt_failed';
  if (v.startsWith(ENCRYPTION_FAILED_PREFIX)) return 'encrypt_failed';
  return 'usable';
}

/** The Rust derivation inputs, from the environment, with the same fallbacks. */
export function machineProfileFromEnv(env = process.env) {
  return {
    machineId: env.COMPUTERNAME || env.HOSTNAME || 'unknown',
    username: env.USERNAME || env.USER || 'user',
    userProfile: env.USERPROFILE || env.HOME || '',
  };
}

/**
 * Reproduce `encryption.rs::derive_key_from_machine_pbkdf2` for the CURRENT
 * (PBKDF2) format. `combined` is the Rust `format!("{}:{}:{}:{}", …)` string and
 * is used as the PBKDF2 PASSWORD against the file `salt`, exactly as Rust does.
 */
export function deriveCredentialKey({ machineId, username, userProfile, salt }) {
  const combined = `${machineId}:${username}:${userProfile}:${MACHINE_KDF_PEPPER}`;
  return pbkdf2Sync(Buffer.from(combined, 'utf8'), Buffer.from(salt), PBKDF2_ITERATIONS, PBKDF2_KEY_LENGTH, 'sha256');
}

/**
 * Decrypt one `enc:v2:` envelope: base64(nonce[12] || ciphertext || tag[16]).
 * Throws on any malformed/undecryptable input; the caller classifies.
 */
export function decryptEnvelope(storedValue, key) {
  const raw = String(storedValue).slice(ENCRYPTION_PREFIX.length);
  const combined = Buffer.from(raw, 'base64');
  if (combined.length < NONCE_LENGTH + 16) throw new Error('ciphertext too short');
  const nonce = combined.subarray(0, NONCE_LENGTH);
  const tag = combined.subarray(combined.length - 16);
  const ciphertext = combined.subarray(NONCE_LENGTH, combined.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/**
 * Classify a RAW stored credential against a salt WITHOUT the app.
 *
 * Returns `{ state, encryptedPresent, plaintext? }`, where `state` is the
 * renderer vocabulary (`unset | usable | decrypt_failed | encrypt_failed`):
 *
 *   • empty / null                      → `unset`
 *   • `enc:v2:` that decrypts           → `usable` (+ plaintext, in memory only)
 *   • `enc:v2:` that will not decrypt   → `decrypt_failed`
 *   • already a `__DECRYPTION_FAILED__:` marker → `decrypt_failed`
 *   • already a `__ENCRYPTION_FAILED__:` marker → `encrypt_failed`
 *   • anything else (legacy / plaintext)→ `usable` (the app re-encrypts on read;
 *     the legacy DefaultHasher fallback in `encryption.rs` is deliberately not
 *     mirrored — this is not the harness's confirmed failure mode)
 */
export function classifyStoredCredential(storedValue, { salt, machine = machineProfileFromEnv() }) {
  const present = storedValue != null && String(storedValue).length > 0;
  if (!present) return { state: 'unset', encryptedPresent: false };
  const v = String(storedValue);
  if (v.startsWith(DECRYPTION_FAILED_PREFIX)) return { state: 'decrypt_failed', encryptedPresent: true };
  if (v.startsWith(ENCRYPTION_FAILED_PREFIX)) return { state: 'encrypt_failed', encryptedPresent: true };
  if (!v.startsWith(ENCRYPTION_PREFIX)) return { state: 'usable', encryptedPresent: false, plaintext: v };
  try {
    const key = deriveCredentialKey({ ...machine, salt });
    return { state: 'usable', encryptedPresent: true, plaintext: decryptEnvelope(v, key) };
  } catch {
    return { state: 'decrypt_failed', encryptedPresent: true };
  }
}

/**
 * The stable, distinct preflight verdict for one arm. `code` is the
 * CapabilityFailureStage-style classification the brief requires; anything not
 * `ok` blocks the six dimensions and forces a non-zero exit.
 */
export function classifyCredentialVerdict({ state, encryptedPresent }) {
  switch (state) {
    case 'unset':
      return { ok: false, code: 'CREDENTIAL_MISSING', reason: 'no credential is stored for this provider' };
    case 'decrypt_failed':
      return {
        ok: false,
        code: 'CREDENTIAL_DECRYPT_FAILED',
        reason: encryptedPresent
          ? 'the stored credential could not be decrypted with the copied salt'
          : 'the stored credential is a decryption failure marker',
      };
    case 'encrypt_failed':
      return { ok: false, code: 'CREDENTIAL_DECRYPT_FAILED', reason: 'the stored credential is an encryption failure marker' };
    case 'usable':
      return { ok: true, code: 'OK', reason: 'credential decrypted' };
    default:
      return { ok: false, code: 'CREDENTIAL_DECRYPT_FAILED', reason: `unrecognised credential state: ${state}` };
  }
}

/** A decrypted credential classified by the RUNTIME vocabulary (post-boot, app path). */
export function classifyAppCredential(decryptedValue) {
  const state = credentialStateOf(decryptedValue);
  return classifyCredentialVerdict({ state, encryptedPresent: state !== 'unset' });
}

// ── Provider auth probe (bounded, read-only) ─────────────────────────────────

/** Map an HTTP outcome to the app's cloud-failure vocabulary. */
export function classifyAuthResponse({ provider, status, body = '' }) {
  const text = String(body).toLowerCase();
  if (status === 200) return { reached: true, status, code: 'OK' };
  if (status === 401 || status === 403) return { reached: true, status, code: 'CREDENTIAL_REJECTED_BY_PROVIDER' };
  if (status === 400 && /api[_ ]?key|api_key_invalid|invalid.*key|key.*invalid/.test(text)) {
    return { reached: true, status, code: 'CREDENTIAL_REJECTED_BY_PROVIDER' };
  }
  if (status === 404) return { reached: true, status, code: 'MODEL_UNAVAILABLE' };
  if (status === 429) return { reached: true, status, code: 'RATE_LIMITED' };
  if (status >= 500) return { reached: true, status, code: 'PROVIDER_ERROR' };
  return { reached: true, status, code: 'PROVIDER_ERROR' };
}

/**
 * One bounded provider AUTH probe. Read-only, never mutates anything, and
 * returns NO key material — only `{ reached, status?, code }`.
 *
 * It exists so a rejected key is classified as `CREDENTIAL_REJECTED_BY_PROVIDER`
 * BEFORE the six-dimensional run — distinct from a decryption failure and from
 * an unreachable provider. `fetchImpl` is injectable for tests.
 */
export async function probeProviderAuth({ provider, model, apiKey, timeoutMs = 15_000, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') return { reached: false, code: 'PROVIDER_UNREACHABLE', error: 'no fetch implementation' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let url;
    const headers = {};
    if (provider === 'gemini') {
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || REQUIRED_GEMINI_MODEL)}`;
      headers['x-goog-api-key'] = apiKey;
    } else if (provider === 'openrouter') {
      url = 'https://openrouter.ai/api/v1/auth/key';
      headers.Authorization = `Bearer ${apiKey}`;
    } else if (provider === 'deepseek') {
      url = 'https://api.deepseek.com/models';
      headers.Authorization = `Bearer ${apiKey}`;
    } else {
      return { reached: false, code: 'UNKNOWN', error: `no auth probe for provider ${provider}` };
    }
    const res = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
    let body = '';
    try {
      body = await res.text();
    } catch {
      /* body is only a hint for the 400-invalid-key case */
    }
    return classifyAuthResponse({ provider, status: res.status, body });
  } catch (e) {
    const aborted = e && (e.name === 'AbortError');
    return { reached: false, code: aborted ? 'TIMEOUT' : 'PROVIDER_UNREACHABLE', error: aborted ? 'auth probe timed out' : 'provider unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

// ── Ledger attribution + arm certification ───────────────────────────────────

/**
 * Select the ledger rows that PROVE this arm's provider was actually exercised.
 * A row matches only when BOTH provider and model id equal the target — which is
 * what stops a local (`ollama` / `llamacpp`) fallback row from being read as a
 * Gemini proof.
 */
export function selectAttribution(rows, { provider, model, since }) {
  const inWindow = (rows || []).filter((r) => Number(r.timestamp) >= Number(since));
  const matching = inWindow.filter(
    (r) => String(r.provider) === String(provider) && (!model || String(r.model_name) === String(model)),
  );
  return {
    provider,
    model: model ?? null,
    windowRows: inWindow.length,
    matchingRequests: matching.length,
    successfulRequests: matching.filter((r) => r.success === true).length,
    providersInWindow: [...new Set(inWindow.map((r) => String(r.provider)))],
    modelsInWindow: [...new Set(inWindow.map((r) => String(r.model_name)))],
  };
}

/**
 * Does the post-verification ordinary chat prove the TARGET provider answered?
 *
 * The old check accepted any successful `chat` row, so a local llamacpp fallback
 * satisfied a "Gemini verified" claim. This requires provider = target provider
 * AND model = target model, and reports whether a local row was present (it can
 * never satisfy the proof, but its presence is worth reporting).
 */
export function evaluateOrdinaryChat(rows, { provider, model, since }) {
  const inWindow = (rows || []).filter((r) => Number(r.timestamp) >= Number(since));
  const matchesTarget = (r) =>
    String(r.provider) === String(provider) &&
    String(r.model_name) === String(model) &&
    String(r.request_type || '').includes('chat');
  const targetChat = inWindow.filter((r) => matchesTarget(r) && r.success === true);
  const localChat = inWindow.filter(
    (r) => ['ollama', 'llamacpp', 'local'].includes(String(r.provider)) && String(r.request_type || '').includes('chat') && r.success === true,
  );
  return {
    ok: targetChat.length > 0,
    targetProvider: provider,
    targetModel: model,
    matchingRows: targetChat.length,
    localRowsPresent: localChat.length > 0,
    localRows: localChat.length,
  };
}

/**
 * The certification decision for one live arm. `ok` is true ONLY when every
 * REQUIRED dimension is `verified` AND the ledger proves at least one request
 * to the target provider/model actually left the application. Any failure
 * carries the exact dimension, its failure code and its `CapabilityFailureStage`.
 */
export function evaluateArmCertification({ provider, model, dimensions, attribution }) {
  const failures = [];
  for (const dimension of requiredDimensionsFor(provider)) {
    const result = dimensions?.[dimension];
    if (!result || result.state !== 'verified') {
      failures.push({
        code: 'DIMENSION_NOT_VERIFIED',
        dimension,
        state: result?.state ?? 'missing',
        failureCode: result?.code ?? null,
        stage: result?.stage ?? null,
      });
    }
  }
  if (!attribution || Number(attribution.matchingRequests) < 1) {
    failures.push({
      code: 'NO_PROVIDER_REQUEST',
      detail: `no ${provider}${model ? ` / ${model}` : ''} request appears in the run window — the result cannot be attributed to the target provider`,
    });
  }
  const ok = failures.length === 0;
  return {
    ok,
    provider,
    model: model ?? null,
    verifiedDimensions: requiredDimensionsFor(provider).filter((d) => dimensions?.[d]?.state === 'verified'),
    attestation: ok ? 'CAPABILITY_VERIFIED' : 'NOT_CERTIFIED',
    failures,
  };
}
