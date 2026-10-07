/**
 * Capability-verification HARNESS regression coverage (3.79.22 harness fix).
 *
 * These tests pin the properties the live-harness fix exists for, WITHOUT a
 * driver: the credential preflight classifies decrypt failures distinctly from
 * missing credentials and provider rejections, a copied database + copied salt
 * decrypts while a wrong salt does not, provider attribution cannot be satisfied
 * by a local fallback row, a six-failed arm can never certify, and the harness
 * cleans up its temp roots. Where a property lives in the SCRIPT rather than a
 * pure function, it is asserted against the harness source so the wiring cannot
 * silently regress.
 *
 * Non-vacuity: the wrong-salt case is the exact condition of the adjudicated
 * failure (a copied DB with no matching salt → `__DECRYPTION_FAILED__:` →
 * flattened to `provider_error`). It is asserted to classify as
 * `CREDENTIAL_DECRYPT_FAILED` — never `provider_error`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';

import {
  ENCRYPTION_PREFIX,
  MACHINE_KDF_PEPPER,
  REQUIRED_GEMINI_MODEL,
  PBKDF2_ITERATIONS,
  credentialStateOf,
  classifyAppCredential,
  classifyCredentialVerdict,
  classifyStoredCredential,
  evaluateArmCertification,
  evaluateOrdinaryChat,
  probeProviderAuth,
  requiredDimensionsFor,
  selectAttribution,
} from '../../../.e2e-tauri/lib/capability-preflight.mjs';
import {
  cleanupStaleCapabilityTemp,
  copyDatabaseIntoRoot,
  copySaltIntoRoot,
  createIsolatedRoot,
  fileIdentity,
  productionUnchanged,
  removeIsolatedRoot,
} from '../../../.e2e-tauri/lib/capability-isolation.mjs';
import { credentialStateOf as runtimeCredentialStateOf } from '../lib/credentialState';

const HERE = process.cwd();
const HARNESS_SRC = join(HERE, '.e2e-tauri', 'capability-verification.mjs');
const MACHINE = { machineId: 'PC-TEST', username: 'tester', userProfile: 'C:\\Users\\tester' };

const created: string[] = [];
afterEach(() => {
  for (const p of created.splice(0)) {
    try {
      rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      /* best effort */
    }
  }
});

/** Mirror of `encryption.rs::encrypt` for the current `enc:v2:` format. */
function encryptEnvelope(plaintext: string, salt: Buffer, machine = MACHINE): string {
  const combined = `${machine.machineId}:${machine.username}:${machine.userProfile}:${MACHINE_KDF_PEPPER}`;
  const key = pbkdf2Sync(Buffer.from(combined, 'utf8'), salt, PBKDF2_ITERATIONS, 32, 'sha256');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ENCRYPTION_PREFIX + Buffer.concat([nonce, ct, cipher.getAuthTag()]).toString('base64');
}

const DIMS = ['conversation', 'tool_use', 'tool_result_followup', 'canonical_read', 'artifact_create', 'artifact_edit'];
const verifiedAll = () => Object.fromEntries(DIMS.map((d) => [d, { state: 'verified' }]));
const failedAll = () => Object.fromEntries(DIMS.map((d) => [d, { state: 'failed', code: 'provider_error', stage: 'provider_error' }]));
const geminiAttribution = { matchingRequests: 3, provider: 'gemini', model: REQUIRED_GEMINI_MODEL };

describe('credential classification is distinct (missing / decrypt-failed / usable)', () => {
  it('an encrypted credential with the MATCHING salt classifies usable and round-trips', () => {
    const salt = randomBytes(32);
    const envelope = encryptEnvelope('AIza-not-a-real-key', salt);
    const c = classifyStoredCredential(envelope, { salt, machine: MACHINE });
    expect(c.state).toBe('usable');
    expect(c.encryptedPresent).toBe(true);
    expect(c.plaintext).toBe('AIza-not-a-real-key');
    expect(classifyCredentialVerdict(c).code).toBe('OK');
  });

  it('an encrypted credential with the WRONG salt is CREDENTIAL_DECRYPT_FAILED — never provider_error', () => {
    const salt = randomBytes(32);
    const wrong = randomBytes(32);
    const envelope = encryptEnvelope('AIza-real-key', salt);
    const c = classifyStoredCredential(envelope, { salt: wrong, machine: MACHINE });
    expect(c.state).toBe('decrypt_failed');
    const verdict = classifyCredentialVerdict(c);
    expect(verdict.ok).toBe(false);
    expect(verdict.code).toBe('CREDENTIAL_DECRYPT_FAILED');
    expect(verdict.code).not.toBe('provider_error');
  });

  it('an absent credential is CREDENTIAL_MISSING (distinct from decrypt failure)', () => {
    const verdict = classifyCredentialVerdict(classifyStoredCredential(null, { salt: randomBytes(32), machine: MACHINE }));
    expect(verdict.ok).toBe(false);
    expect(verdict.code).toBe('CREDENTIAL_MISSING');
  });

  it('a stored __DECRYPTION_FAILED__: marker and the app-side read both classify decrypt-failed', () => {
    expect(classifyStoredCredential('__DECRYPTION_FAILED__:boom', { salt: randomBytes(32), machine: MACHINE }).state).toBe('decrypt_failed');
    // The app's own decrypted read (post-boot) is classified the same way.
    const appVerdict = classifyAppCredential('__DECRYPTION_FAILED__:decryption failed');
    expect(appVerdict.ok).toBe(false);
    expect(appVerdict.code).toBe('CREDENTIAL_DECRYPT_FAILED');
    // A usable app-side value passes.
    expect(classifyAppCredential('AIza-working').code).toBe('OK');
  });

  it('the harness credentialStateOf stays byte-identical to the runtime vocabulary', () => {
    const values = [null, '', '   ', 'AIza-live', '__DECRYPTION_FAILED__:x', '__ENCRYPTION_FAILED__:y', 'enc:v2:abc'];
    for (const v of values) {
      expect(credentialStateOf(v)).toBe(runtimeCredentialStateOf(v));
    }
  });
});

describe('provider auth rejection is distinct', () => {
  it('a rejected decrypted credential classifies CREDENTIAL_REJECTED_BY_PROVIDER', async () => {
    const fetchImpl = async () => ({ status: 403, text: async () => 'PERMISSION_DENIED' });
    const auth = await probeProviderAuth({ provider: 'gemini', model: REQUIRED_GEMINI_MODEL, apiKey: 'AIza-whatever', fetchImpl });
    expect(auth.reached).toBe(true);
    expect(auth.code).toBe('CREDENTIAL_REJECTED_BY_PROVIDER');
  });

  it('400 with an invalid-key body is also a rejection; a 200 is OK', async () => {
    const badKey = await probeProviderAuth({
      provider: 'gemini',
      model: REQUIRED_GEMINI_MODEL,
      apiKey: 'x',
      fetchImpl: async () => ({ status: 400, text: async () => 'API key not valid. Please pass a valid API key.' }),
    });
    expect(badKey.code).toBe('CREDENTIAL_REJECTED_BY_PROVIDER');
    const ok = await probeProviderAuth({
      provider: 'gemini',
      model: REQUIRED_GEMINI_MODEL,
      apiKey: 'x',
      fetchImpl: async () => ({ status: 200, text: async () => '{}' }),
    });
    expect(ok.code).toBe('OK');
  });

  it('an unreachable provider is PROVIDER_UNREACHABLE, not a credential verdict', async () => {
    const auth = await probeProviderAuth({
      provider: 'gemini',
      model: REQUIRED_GEMINI_MODEL,
      apiKey: 'x',
      fetchImpl: async () => {
        throw new Error('fetch failed');
      },
    });
    expect(auth.reached).toBe(false);
    expect(auth.code).toBe('PROVIDER_UNREACHABLE');
  });
});

describe('arm certification reflects the required dimensions AND provider attribution', () => {
  it('six FAILED dimensions can never certify', () => {
    const result = evaluateArmCertification({ provider: 'gemini', model: REQUIRED_GEMINI_MODEL, dimensions: failedAll(), attribution: geminiAttribution });
    expect(result.ok).toBe(false);
    expect(result.attestation).toBe('NOT_CERTIFIED');
    for (const d of DIMS) {
      const f = result.failures.find((x: any) => x.dimension === d);
      expect(f?.code).toBe('DIMENSION_NOT_VERIFIED');
      expect(f?.stage).toBe('provider_error');
    }
  });

  it('six VERIFIED dimensions certify only with a real provider request record', () => {
    const ok = evaluateArmCertification({ provider: 'gemini', model: REQUIRED_GEMINI_MODEL, dimensions: verifiedAll(), attribution: geminiAttribution });
    expect(ok.ok).toBe(true);
    expect(ok.attestation).toBe('CAPABILITY_VERIFIED');

    const noRequest = evaluateArmCertification({ provider: 'gemini', model: REQUIRED_GEMINI_MODEL, dimensions: verifiedAll(), attribution: { matchingRequests: 0 } });
    expect(noRequest.ok).toBe(false);
    expect(noRequest.failures.some((f: any) => f.code === 'NO_PROVIDER_REQUEST')).toBe(true);
  });

  it('a cloud arm requires the artifact dimensions (only Local drops them)', () => {
    expect(requiredDimensionsFor('gemini')).toEqual(DIMS);
    expect(requiredDimensionsFor('local')).not.toContain('artifact_create');
  });
});

describe('provider attribution cannot be faked by a local fallback', () => {
  const now = 1_000_000;
  const rows = [
    { provider: 'ollama', model_name: 'qwen3.5:4b', request_type: 'chat', success: true, timestamp: now + 1 },
    { provider: 'llamacpp', model_name: 'qwen3.5:4b', request_type: 'chat', success: true, timestamp: now + 2 },
  ];

  it('a Gemma/Gemini proof is NOT satisfied by a local llamacpp/ollama chat row', () => {
    const proof = evaluateOrdinaryChat(rows, { provider: 'gemini', model: REQUIRED_GEMINI_MODEL, since: now });
    expect(proof.ok).toBe(false);
    expect(proof.targetProvider).toBe('gemini');
    expect(proof.localRowsPresent).toBe(true);
  });

  it('attribution selects only rows matching BOTH provider and model', () => {
    const attr = selectAttribution(
      [
        ...rows,
        { provider: 'gemini', model_name: 'gemini-3.5-flash', request_type: 'chat', success: true, timestamp: now + 3 },
        { provider: 'gemini', model_name: REQUIRED_GEMINI_MODEL, request_type: 'chat', success: true, timestamp: now + 4 },
      ],
      { provider: 'gemini', model: REQUIRED_GEMINI_MODEL, since: now },
    );
    expect(attr.matchingRequests).toBe(1);
    expect(attr.providersInWindow).toContain('ollama');
  });

  it('a Gemini chat row SATISFIES the proof', () => {
    const geminiRow = [{ provider: 'gemini', model_name: REQUIRED_GEMINI_MODEL, request_type: 'chat', success: true, timestamp: now + 5 }];
    expect(evaluateOrdinaryChat(geminiRow, { provider: 'gemini', model: REQUIRED_GEMINI_MODEL, since: now }).ok).toBe(true);
    expect(selectAttribution(geminiRow, { provider: 'gemini', model: REQUIRED_GEMINI_MODEL, since: now }).matchingRequests).toBe(1);
  });
});

describe('isolated root is self-contained and production-safe', () => {
  it('copied DB + matching copied salt decrypts; the salt is carried into the root', () => {
    const salt = randomBytes(32);
    const envelope = encryptEnvelope('AIza-copied-secret', salt);

    const root = createIsolatedRoot('gn_capability_test_');
    created.push(root);
    // A minimal stand-in for the on-disk database + its salt source.
    const sourceDir = createIsolatedRoot('gn_capability_test_src_');
    created.push(sourceDir);
    const sourceDb = join(sourceDir, 'gunnars.db');
    writeFileSync(sourceDb, 'not-a-real-sqlite-file');
    const saltSource = join(sourceDir, '.encryption_salt');
    writeFileSync(saltSource, salt);

    const copy = copyDatabaseIntoRoot({ root, sourceDb });
    expect(copy.dbPath).toBe(join(root, 'database', 'gunnars.db'));
    expect(existsSync(copy.dbPath)).toBe(true);
    const saltCopy = copySaltIntoRoot({ root, saltSource });
    expect(saltCopy.copied).toBe(true);

    // The COPIED salt decrypts the copied ciphertext (context is correct) …
    const copiedSalt = readFileSync(saltCopy.path);
    expect(classifyStoredCredential(envelope, { salt: copiedSalt, machine: MACHINE }).state).toBe('usable');
    // … and a wrong salt does not (the adjudicated failure).
    expect(classifyStoredCredential(envelope, { salt: randomBytes(32), machine: MACHINE }).state).toBe('decrypt_failed');
  });

  it('reports a missing salt source rather than throwing', () => {
    const root = createIsolatedRoot('gn_capability_test_');
    created.push(root);
    const result = copySaltIntoRoot({ root, saltSource: join(root, 'does-not-exist') });
    expect(result.copied).toBe(false);
  });

  it('production unchanged is detected from identity snapshots', () => {
    const before = { db: { exists: true, size: 10, mtimeMs: 5 } };
    expect(productionUnchanged(before, { db: { exists: true, size: 10, mtimeMs: 5 } }).unchanged).toBe(true);
    const after = productionUnchanged(before, { db: { exists: true, size: 11, mtimeMs: 5 } });
    expect(after.unchanged).toBe(false);
    expect(after.changed[0]).toContain('db');
    expect(fileIdentity(join(os.tmpdir(), 'gn-no-such-file-xyz')).exists).toBe(false);
  });

  it('temp cleanup removes the root on both success and failure paths', () => {
    // success path
    const okRoot = createIsolatedRoot('gn_capability_test_');
    mkdirSync(join(okRoot, 'database'), { recursive: true });
    writeFileSync(join(okRoot, 'database', 'gunnars.db'), 'x');
    expect(removeIsolatedRoot(okRoot)).toBe(true);
    expect(existsSync(okRoot)).toBe(false);

    // failure path — cleanup in a finally after a thrown body
    const failRoot = createIsolatedRoot('gn_capability_test_');
    let threw = false;
    try {
      writeFileSync(join(failRoot, 'database', 'gunnars.db'), 'x');
      throw new Error('probe failed');
    } catch {
      threw = true;
    } finally {
      removeIsolatedRoot(failRoot);
    }
    expect(threw).toBe(true);
    expect(existsSync(failRoot)).toBe(false);
  });

  it('cleanupStaleCapabilityTemp removes only gn_capability_* leftovers', () => {
    const tmp = createIsolatedRoot('gn_capability_test_'); // mkdtemp dir to hold our fixtures
    created.push(tmp);
    const stale = join(tmp, 'gn_capability_a_999.db');
    const staleDir = join(tmp, 'gn_capability_b_999');
    const keep = join(tmp, 'important-other-file.txt');
    writeFileSync(stale, 'x');
    mkdirSync(staleDir);
    writeFileSync(keep, 'x');
    const removed = cleanupStaleCapabilityTemp({ tmpDir: tmp });
    expect(removed.sort()).toEqual(['gn_capability_a_999.db', 'gn_capability_b_999']);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(staleDir)).toBe(false);
    expect(existsSync(keep)).toBe(true);
  });
});

describe('the harness source wires the fix (structural, non-vacuous)', () => {
  const src = readFileSync(HARNESS_SRC, 'utf8');

  it('copies the salt and launches with BOTH GUNNARS_DATA_DIR and GUNNARS_DB_PATH', () => {
    expect(src).toContain('copySaltIntoRoot');
    expect(src).toContain('copyDatabaseIntoRoot');
    expect(src).toContain('GUNNARS_DATA_DIR');
    expect(src).toContain('GUNNARS_DB_PATH');
    expect(src).toContain('dataDir');
  });

  it('runs a credential preflight and never flattens it to provider_error', () => {
    expect(src).toContain('preflightLiveArm');
    expect(src).toContain('classifyAppCredential');
    expect(src).toContain('probeProviderAuth');
    expect(src).toContain('CREDENTIAL_');
  });

  it('exit code is driven by live-arm certification, not by "completed"', () => {
    expect(src).toContain('liveFailures');
    expect(src).toMatch(/process\.exit\(ok \? 0 : 1\)/);
    expect(src).toMatch(/const ok = failures\.length === 0 && liveFailures\.length === 0/);
  });

  it('PART C cleans up its isolated root (try/finally) and there are no leaked temp files', () => {
    expect(src).toMatch(/finally \{[\s\S]*removeIsolatedRoot\(root\)/);
    expect(src).not.toMatch(/gn_capability_live_\$\{[^}]+\}_\$\{process\.pid\}\.db/);
  });

  it('does not print "ALL CHECKS PASSED" unconditionally', () => {
    // The label may only appear in the ok-branch of the summary.
    expect(src).toMatch(/\[capability\] \$\{ok \? 'ALL CHECKS PASSED' : 'HARNESS COMPLETED WITH FAILURES'\}/);
  });

  it('persists CASE-LEVEL diagnostics from the durable record into the report', () => {
    // The report used to expose dimensions only; a `repair_refused` or a tool_use
    // `empty_response` cannot be diagnosed without the case. The harness reads the
    // persisted capability record and carries every case diagnostic through.
    // It must use the MAPPED Rust command name (tauriAdapter maps `appState:get`
    // -> `app_state_get`); the raw channel name fails at runtime (measured).
    expect(src).toContain("invokeInPage(driver, 'app_state_get'");
    expect(src).not.toContain("invokeInPage(driver, 'appState:get'");
    expect(src).toContain('gunnars_notebook_capability_results');
    expect(src).toContain('armResult.cases = cases');
    // The case fields the report must be able to show.
    for (const field of ['expectedTool', 'finishReason', 'blockReason', 'repairCode', 'executionReached']) {
      expect(src, field).toContain(field);
    }
  });

  it('never reads a credential into the report — only the capability record', () => {
    // The case-level read is scoped to the capability durable key and never
    // requests a credential column or the settings API key.
    expect(src).not.toMatch(/appState:get[^\n]*api[_-]?key/i);
    expect(src).not.toMatch(/armResult\.cases[\s\S]{0,200}(ApiKey|api_key|secret|token)/i);
  });
});
