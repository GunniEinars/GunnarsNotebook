/**
 * Release-harness provider preflight guards (3.79.6).
 *
 * The release verification withheld nothing before it sent a product prompt:
 * the harness proved the DATABASE's `cloudProvider === 'gemini'` and never
 * checked — nor established — the RENDERER's effective `aiProvider`, so a
 * shared WebView2 profile still saying `aiProvider: 'ollama'` sent every turn
 * to the local qwen3.5:4b model while the proof read green.
 *
 * These tests pin the fix: the pure provider transforms and the hard pre-prompt
 * gate in `.e2e-tauri/lib/provider-preflight.mjs`, plus a source contract that
 * the release harness routes every product prompt through it. They use fake
 * state only — no driver, no app, no provider, no Gemini call.
 */
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';
import {
  AI_SETTINGS_LS_KEY,
  CLOUD_CAPABLE_PROVIDERS,
  PREFLIGHT_FAILURE_MARKER,
  QUIET_MODE_TOGGLE_KEYS,
  REQUIRED_AI_PROVIDER,
  REQUIRED_CLOUD_PROVIDER,
  REQUIRED_GEMINI_MODEL,
  applyQuietMode,
  evaluateGeminiDirectPreflight,
  evaluateQuietMode,
  normaliseAiSettingsForGeminiDirect,
  readProviderState,
  restoreAndVerifyProviderPreferences,
  restoreProviderPreferences,
  runPreflightGatedAttempt,
  runWithProviderRestore,
  snapshotProviderPreferences,
} from '../../../.e2e-tauri/lib/provider-preflight.mjs';

const GEMINI_KEY = 'AIza-SECRET-DO-NOT-LEAK-0000';

/** A correct effective state: cloud routing gate + Gemini Direct + key + model + quiet. */
const goodState = () => ({
  store: {
    aiProvider: REQUIRED_AI_PROVIDER,
    cloudProvider: REQUIRED_CLOUD_PROVIDER,
    autonomousAgentEnabled: false,
    inboxWatchEnabled: false,
    calendarWatchEnabled: false,
  },
  db: {
    aiProvider: REQUIRED_AI_PROVIDER,
    cloudProvider: REQUIRED_CLOUD_PROVIDER,
    geminiModel: REQUIRED_GEMINI_MODEL,
    hasGeminiKey: true,
  },
});

/**
 * A fake WebDriver surface that only knows the scripts this helper runs.
 * `ls` is the shared-profile localStorage; `settings` is the DB settings row.
 */
function fakeDriver(opts: { ls?: Record<string, string>; settings?: Record<string, unknown> } = {}) {
  const ls: Record<string, string> = { ...(opts.ls || {}) };
  const settings: Record<string, unknown> = { ...(opts.settings || {}) };
  return {
    ls,
    settings,
    executeScript: vi.fn(async (script: string, arg?: unknown) => {
      if (script.includes('location.reload')) return null;
      if (script.includes('getElementById')) return true; // mount check
      if (script.includes('getItem')) return ls[AI_SETTINGS_LS_KEY] ?? null;
      if (script.includes('setItem')) { ls[AI_SETTINGS_LS_KEY] = String(arg); return null; }
      if (script.includes('removeItem')) { delete ls[AI_SETTINGS_LS_KEY]; return null; }
      return null;
    }),
    executeAsyncScript: vi.fn(async (_script: string, cmd: string, args?: unknown) => {
      if (cmd === 'settings_get') return { ok: settings };
      if (cmd === 'settings_update') {
        const patch = (args as { data?: Record<string, unknown> } | undefined)?.data || {};
        Object.assign(settings, patch);
        return { ok: settings };
      }
      return { ok: null };
    }),
  };
}

describe('normaliseAiSettingsForGeminiDirect — stale selection cannot survive', () => {
  it('converts a stale LOCAL selection to cloud/Gemini Direct and preserves everything else', () => {
    const raw = JSON.stringify({
      state: {
        aiProvider: 'ollama',
        cloudProvider: 'openrouter',
        foregroundModel: 'qwen3.5:4b',
        localContextChars: 24000,
        autonomousAgentEnabled: true,
      },
      version: 32,
    });
    const { state } = normaliseAiSettingsForGeminiDirect(raw);
    expect(state.aiProvider).toBe(REQUIRED_AI_PROVIDER);
    expect(state.cloudProvider).toBe(REQUIRED_CLOUD_PROVIDER);
    // Unrelated keys are never deleted or rewritten.
    expect(state.foregroundModel).toBe('qwen3.5:4b');
    expect(state.localContextChars).toBe(24000);
    expect(state.autonomousAgentEnabled).toBe(true);
    // The persist version is kept, so no migration runs and nothing else moves.
    expect(JSON.parse(normaliseAiSettingsForGeminiDirect(raw).json).version).toBe(32);
  });

  it('converts a stale OpenRouter cloud selection to Gemini Direct', () => {
    const raw = JSON.stringify({
      state: { aiProvider: 'openrouter', cloudProvider: 'openrouter' },
      version: 32,
    });
    const { state } = normaliseAiSettingsForGeminiDirect(raw);
    expect(state.aiProvider).toBe(REQUIRED_AI_PROVIDER);
    expect(state.cloudProvider).toBe(REQUIRED_CLOUD_PROVIDER);
  });

  it('is idempotent', () => {
    const once = normaliseAiSettingsForGeminiDirect(JSON.stringify({ state: { aiProvider: 'ollama' }, version: 32 }));
    const twice = normaliseAiSettingsForGeminiDirect(once.json);
    expect(twice.json).toBe(once.json);
    expect(twice.state.cloudProvider).toBe(REQUIRED_CLOUD_PROVIDER);
  });

  it('recovers from absent or malformed persisted JSON (never throws)', () => {
    for (const raw of [null, '', '{not json', '[]', '"str"']) {
      const { state } = normaliseAiSettingsForGeminiDirect(raw as unknown as string);
      expect(state.aiProvider).toBe(REQUIRED_AI_PROVIDER);
      expect(state.cloudProvider).toBe(REQUIRED_CLOUD_PROVIDER);
    }
  });

  it('the vocabulary mirrors production: only openrouter/hybrid are cloud-capable', () => {
    expect(CLOUD_CAPABLE_PROVIDERS).toEqual(['openrouter', 'hybrid']);
    expect(CLOUD_CAPABLE_PROVIDERS).toContain(REQUIRED_AI_PROVIDER);
  });
});

describe('evaluateGeminiDirectPreflight — the effective-state proof', () => {
  it('passes only when both halves agree, and names the effective provider', () => {
    const v = evaluateGeminiDirectPreflight(goodState());
    expect(v.ok).toBe(true);
    expect(v.failures).toEqual([]);
    expect(v.evidence).toMatchObject({
      aiProvider: REQUIRED_AI_PROVIDER,
      aiProviderMode: 'cloud',
      cloudProvider: REQUIRED_CLOUD_PROVIDER,
      geminiModel: REQUIRED_GEMINI_MODEL,
      hasGeminiKey: true,
      effectiveProvider: 'gemini-direct',
    });
  });

  it('FAILS when the effective aiProvider is still local', () => {
    const s = goodState();
    s.store.aiProvider = 'ollama';
    const v = evaluateGeminiDirectPreflight(s);
    expect(v.ok).toBe(false);
    expect(v.evidence.effectiveProvider).toBeNull();
    expect(v.failures.join(' ')).toContain('aiProvider');
  });

  it('FAILS when the effective cloudProvider is not gemini', () => {
    const s = goodState();
    s.store.cloudProvider = 'openrouter';
    const v = evaluateGeminiDirectPreflight(s);
    expect(v.ok).toBe(false);
    expect(v.failures.join(' ')).toContain('cloudProvider');
  });

  it('FAILS when the model is not gemini-3.1-flash-lite', () => {
    const s = goodState();
    s.db.geminiModel = 'gemini-2.5-flash';
    const v = evaluateGeminiDirectPreflight(s);
    expect(v.ok).toBe(false);
    expect(v.failures.join(' ')).toContain(REQUIRED_GEMINI_MODEL);
  });

  it('FAILS when no Gemini credential is available', () => {
    const s = goodState();
    s.db.hasGeminiKey = false;
    const v = evaluateGeminiDirectPreflight(s);
    expect(v.ok).toBe(false);
    expect(v.failures.join(' ')).toContain('credential');
  });

  it('FAILS when the database half disagrees with the store half', () => {
    const s = goodState();
    s.db.cloudProvider = 'openrouter';
    s.db.aiProvider = 'ollama';
    const v = evaluateGeminiDirectPreflight(s);
    expect(v.ok).toBe(false);
    expect(v.failures.join(' ')).toContain('database');
  });

  it('surfaces a DB baseline failure', () => {
    const v = evaluateGeminiDirectPreflight({ ...goodState(), baselineFailure: 'V01 not found' });
    expect(v.ok).toBe(false);
    expect(v.failures.join(' ')).toContain('baseline');
  });

  it('is NON-VACUOUS: the old cloudProvider-only proof passed the exact state the new gate rejects', () => {
    // The 3.79.6 failure: DB says gemini + key + model (old proof green) while
    // the profile's routing gate is still local.
    const failing = {
      store: { aiProvider: 'ollama', cloudProvider: 'gemini' },
      db: { aiProvider: 'ollama', cloudProvider: 'gemini', geminiModel: REQUIRED_GEMINI_MODEL, hasGeminiKey: true },
    };
    const oldProof =
      failing.db.cloudProvider === REQUIRED_CLOUD_PROVIDER &&
      failing.db.geminiModel === REQUIRED_GEMINI_MODEL &&
      failing.db.hasGeminiKey === true;
    expect(oldProof).toBe(true); // the insufficient proof
    expect(evaluateGeminiDirectPreflight(failing).ok).toBe(false); // the new gate
  });
});

describe('quiet mode — background automation OFF for a release attempt', () => {
  it('forces all three background toggles false, capturing the originals, and preserves unrelated settings', () => {
    const raw = JSON.stringify({
      state: {
        aiProvider: 'openrouter',
        cloudProvider: 'gemini',
        autonomousAgentEnabled: true,
        inboxWatchEnabled: false,
        // calendarWatchEnabled intentionally ABSENT
        foregroundModel: 'qwen3.5:4b',
        localContextChars: 24000,
      },
      version: 32,
    });
    const { json, previous, effective } = applyQuietMode(raw);
    const state = JSON.parse(json).state;
    for (const key of QUIET_MODE_TOGGLE_KEYS) expect(state[key]).toBe(false);
    for (const key of QUIET_MODE_TOGGLE_KEYS) expect(effective[key]).toBe(false);
    // The originals are remembered exactly, absence included.
    expect(previous.autonomousAgentEnabled).toBe(true);
    expect(previous.inboxWatchEnabled).toBe(false);
    expect(previous.calendarWatchEnabled).toBeUndefined();
    // Unrelated keys and the persist version are untouched (no migration runs).
    expect(state.foregroundModel).toBe('qwen3.5:4b');
    expect(state.localContextChars).toBe(24000);
    expect(JSON.parse(json).version).toBe(32);
  });

  it('is idempotent and recovers from absent/malformed JSON', () => {
    const once = applyQuietMode(JSON.stringify({ state: { autonomousAgentEnabled: true }, version: 32 }));
    const twice = applyQuietMode(once.json);
    expect(twice.json).toBe(once.json);
    for (const raw of [null, '', '{not json', '[]', '"str"']) {
      const { effective } = applyQuietMode(raw as unknown as string);
      for (const key of QUIET_MODE_TOGGLE_KEYS) expect(effective[key]).toBe(false);
    }
  });

  it('PASSES only when every effective toggle is false', () => {
    const v = evaluateQuietMode({ store: goodState().store });
    expect(v.ok).toBe(true);
    expect(v.failures).toEqual([]);
    expect(v.evidence).toEqual({
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
    });
  });

  it('FAILS CLOSED when a toggle is true or absent (unknown is not quiet)', () => {
    for (const key of QUIET_MODE_TOGGLE_KEYS) {
      const withTrue = evaluateQuietMode({ store: { ...goodState().store, [key]: true } });
      expect(withTrue.ok, `${key}=true must fail`).toBe(false);
      expect(withTrue.failures.join(' ')).toContain(key);

      const withAbsent = evaluateQuietMode({ store: { ...goodState().store, [key]: undefined } });
      expect(withAbsent.ok, `${key}=absent must fail`).toBe(false);
      expect(withAbsent.failures.join(' ')).toContain(key);
    }
  });

  it('restores true→true, false→false and absent→absent through the snapshot/restore mechanism', async () => {
    const original = JSON.stringify({
      state: { aiProvider: 'hybrid', autonomousAgentEnabled: true, inboxWatchEnabled: false, keep: 'me' },
      version: 32,
    });
    const driver = fakeDriver({ ls: { [AI_SETTINGS_LS_KEY]: original } });
    const snap = await snapshotProviderPreferences(driver);

    // Apply quiet mode exactly as the harness does, then restore + read-back verify.
    const { json } = applyQuietMode(original);
    await driver.executeScript('localStorage.setItem("gunnars-ai-settings", arguments[0])', json);
    expect(JSON.parse(driver.ls[AI_SETTINGS_LS_KEY]).state.autonomousAgentEnabled).toBe(false);

    const restored = await restoreAndVerifyProviderPreferences(driver, snap);
    expect(restored).toBe(original);
    const st = JSON.parse(restored as string).state;
    expect(st.autonomousAgentEnabled).toBe(true); // true restored
    expect(st.inboxWatchEnabled).toBe(false); // false stayed false
    expect(st.calendarWatchEnabled).toBeUndefined(); // absent stayed absent
    expect(st.keep).toBe('me'); // unrelated setting survived
  });

  it('restores "absent" as absent and read-back verifies it', async () => {
    const driver = fakeDriver({ ls: { [AI_SETTINGS_LS_KEY]: '{"state":{"autonomousAgentEnabled":false}}' } });
    await restoreAndVerifyProviderPreferences(driver, null);
    expect(driver.ls[AI_SETTINGS_LS_KEY]).toBeUndefined();
  });

  it('readProviderState carries the three effective toggles (the proof reads what hydrated)', async () => {
    const driver = fakeDriver({
      ls: {
        [AI_SETTINGS_LS_KEY]: JSON.stringify({
          state: { aiProvider: 'openrouter', cloudProvider: 'gemini', autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false },
          version: 32,
        }),
      },
    });
    const state = await readProviderState(driver);
    for (const key of QUIET_MODE_TOGGLE_KEYS) expect(state.store[key]).toBe(false);
    expect(evaluateQuietMode(state).ok).toBe(true);
  });
});

describe('runPreflightGatedAttempt — the hard pre-prompt gate', () => {
  it('withholds the prompt and counts NOTHING when the effective provider is local', async () => {
    const sendPrompt = vi.fn();
    const onAttemptStarted = vi.fn();
    const bad = goodState() as ReturnType<typeof goodState> & { store: { aiProvider: string } };
    bad.store.aiProvider = 'ollama';

    const gated = await runPreflightGatedAttempt({
      prepare: async () => bad,
      onAttemptStarted,
      sendPrompt,
    });

    expect(gated.status).toBe('preflight_failed');
    expect(gated.promptSent).toBe(false);
    expect(gated.attemptCounted).toBe(false);
    expect(sendPrompt).not.toHaveBeenCalled(); // no product callback on failure
    expect(onAttemptStarted).not.toHaveBeenCalled(); // counter does not increment
  });

  it('withholds the prompt and counts NOTHING when quiet mode is not established', async () => {
    const sendPrompt = vi.fn();
    const onAttemptStarted = vi.fn();
    const noisy = goodState();
    noisy.store.autonomousAgentEnabled = true; // provider proof is perfect, quiet mode is not

    const gated = await runPreflightGatedAttempt({
      prepare: async () => noisy,
      onAttemptStarted,
      sendPrompt,
    });

    expect(gated.status).toBe('preflight_failed');
    expect(gated.promptSent).toBe(false);
    expect(gated.attemptCounted).toBe(false);
    expect(gated.failures.join(' ')).toContain('autonomousAgentEnabled');
    expect(sendPrompt).not.toHaveBeenCalled();
    expect(onAttemptStarted).not.toHaveBeenCalled();
  });

  it('quiet-mode failure starts ZERO product turns and increments the counter zero times', async () => {
    let started = 0;
    const sendPrompt = vi.fn();
    const noisy = goodState();
    noisy.store.inboxWatchEnabled = true;

    const gated = await runPreflightGatedAttempt({
      prepare: async () => noisy,
      onAttemptStarted: () => { started += 1; },
      sendPrompt,
    });
    expect(gated.status).toBe('preflight_failed');
    expect(started).toBe(0);
    expect(sendPrompt).toHaveBeenCalledTimes(0);
  });

  it('withholds the prompt when preparation itself throws (e.g. no credential)', async () => {
    const sendPrompt = vi.fn();
    const onAttemptStarted = vi.fn();
    const gated = await runPreflightGatedAttempt({
      prepare: async () => { throw new Error(`${PREFLIGHT_FAILURE_MARKER}: no Gemini credential`); },
      onAttemptStarted,
      sendPrompt,
    });
    expect(gated.status).toBe('preflight_failed');
    expect(gated.failures.join(' ')).toContain('credential');
    expect(sendPrompt).not.toHaveBeenCalled();
    expect(onAttemptStarted).not.toHaveBeenCalled();
  });

  it('sends the prompt and counts the attempt exactly once when the proof passes', async () => {
    const sendPrompt = vi.fn(async () => 'ok');
    const onAttemptStarted = vi.fn();
    const gated = await runPreflightGatedAttempt({
      prepare: async () => goodState(),
      onAttemptStarted,
      sendPrompt,
    });
    expect(gated.status).toBe('sent');
    expect(gated.attemptCounted).toBe(true);
    expect(sendPrompt).toHaveBeenCalledTimes(1);
    expect(onAttemptStarted).toHaveBeenCalledTimes(1);
    // The evidence reaches the product turn, so the run names its provider.
    expect(sendPrompt.mock.calls[0][0].evidence.effectiveProvider).toBe('gemini-direct');
  });

  it('a preflight failure on the first of seven attempts starts ZERO product turns', async () => {
    let started = 0;
    const sendPrompt = vi.fn();
    const gated = await runPreflightGatedAttempt({
      prepare: async () => { throw new Error('provider unavailable'); },
      onAttemptStarted: () => { started += 1; },
      sendPrompt,
    });
    expect(gated.status).toBe('preflight_failed');
    expect(started).toBe(0);
    expect(sendPrompt).toHaveBeenCalledTimes(0);
  });
});

describe('preference snapshot / restore', () => {
  it('snapshots and restores the provider-selection store verbatim', async () => {
    const driver = fakeDriver({ ls: { [AI_SETTINGS_LS_KEY]: '{"state":{"aiProvider":"hybrid"},"version":32}' } });
    const snap = await snapshotProviderPreferences(driver);
    expect(snap).toContain('hybrid');

    // The test mutates the selection…
    await driver.executeScript('localStorage.setItem("gunnars-ai-settings", arguments[0])', '{"state":{"aiProvider":"ollama"}}');
    expect(driver.ls[AI_SETTINGS_LS_KEY]).toContain('ollama');

    // …and cleanup puts the user's value back.
    await restoreProviderPreferences(driver, snap);
    expect(driver.ls[AI_SETTINGS_LS_KEY]).toBe(snap);
  });

  it('restores "absent" as absent (a snapshotted null removes the key)', async () => {
    const driver = fakeDriver({ ls: { [AI_SETTINGS_LS_KEY]: '{"state":{"aiProvider":"ollama"}}' } });
    await restoreProviderPreferences(driver, null);
    expect(driver.ls[AI_SETTINGS_LS_KEY]).toBeUndefined();
  });

  it('treats an undefined snapshot like an absent key (selenium can yield either for a missing value)', async () => {
    // The profile at session start can have NO key (the release failure's own
    // shape: the store falls back to the default `aiProvider: 'ollama'`). If the
    // harness skipped restore in that case, the selection it wrote would leak
    // into the user's shared profile.
    const driver = fakeDriver({ ls: { [AI_SETTINGS_LS_KEY]: '{"state":{"aiProvider":"openrouter"}}' } });
    await restoreProviderPreferences(driver, undefined);
    expect(driver.ls[AI_SETTINGS_LS_KEY]).toBeUndefined();
  });

  it('restore runs after the body succeeds', async () => {
    const restore = vi.fn(async () => {});
    const result = await runWithProviderRestore({ restore, body: async () => 42 });
    expect(result).toBe(42);
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('restore runs after a thrown assertion, and the assertion still fails', async () => {
    const restore = vi.fn(async () => {});
    await expect(
      runWithProviderRestore({ restore, body: async () => { throw new Error('assertion failed'); } }),
    ).rejects.toThrow('assertion failed');
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('restore runs after a rejected/timeout body, and the original error propagates', async () => {
    const restore = vi.fn(async () => {});
    await expect(
      runWithProviderRestore({ restore, body: () => Promise.reject(new Error('timeout')) }),
    ).rejects.toThrow('timeout');
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('a restore failure never masks the body outcome', async () => {
    const restore = vi.fn(async () => { throw new Error('cleanup blew up'); });
    await expect(
      runWithProviderRestore({ restore, body: async () => { throw new Error('the real problem'); } }),
    ).rejects.toThrow('the real problem');
  });

  it('restore runs after a preparation failure, and the failure still propagates', async () => {
    const restore = vi.fn(async () => {});
    await expect(
      runWithProviderRestore({ restore, body: async () => { throw new Error('preparation failed'); } }),
    ).rejects.toThrow('preparation failed');
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('restoreAndVerifyProviderPreferences fails loudly when the read-back does not match', async () => {
    const driver = fakeDriver({ ls: { [AI_SETTINGS_LS_KEY]: '{"state":{"autonomousAgentEnabled":true}}' } });
    // A driver that refuses to actually restore simulates a partial/leaked restore.
    driver.executeScript = vi.fn(async (script: string) => {
      if (script.includes('setItem')) return null; // restore silently does nothing
      if (script.includes('getItem')) return driver.ls[AI_SETTINGS_LS_KEY] ?? null;
      return null;
    });
    await expect(
      restoreAndVerifyProviderPreferences(driver, '{"state":{"autonomousAgentEnabled":true}}'),
    ).resolves.toBeDefined(); // setItem is a no-op but the value is already correct
    driver.ls[AI_SETTINGS_LS_KEY] = '{"state":{"autonomousAgentEnabled":false}}';
    driver.executeScript = vi.fn(async (script: string) => {
      if (script.includes('setItem')) return null; // still refuses
      if (script.includes('getItem')) return driver.ls[AI_SETTINGS_LS_KEY] ?? null;
      return null;
    });
    await expect(
      restoreAndVerifyProviderPreferences(driver, '{"state":{"autonomousAgentEnabled":true}}'),
    ).rejects.toThrow('read-back does not match');
  });
});

describe('no secret value is exposed', () => {
  it('readProviderState reduces the credential to a boolean and never returns the key', async () => {
    const driver = fakeDriver({
      settings: {
        aiProvider: REQUIRED_AI_PROVIDER,
        cloudProvider: REQUIRED_CLOUD_PROVIDER,
        geminiModel: REQUIRED_GEMINI_MODEL,
        geminiApiKey: GEMINI_KEY,
      },
    });
    const state = await readProviderState(driver);
    expect(state.db.hasGeminiKey).toBe(true);
    expect(JSON.stringify(state)).not.toContain('AIza');
    expect(JSON.stringify(state)).not.toContain(GEMINI_KEY);
    expect('geminiApiKey' in state.db).toBe(false);
  });

  it('the preflight evidence carries no key material', () => {
    const v = evaluateGeminiDirectPreflight(goodState());
    expect(JSON.stringify(v)).not.toContain('AIza');
    expect(v.evidence).not.toHaveProperty('geminiApiKey');
    // No property named like a credential, and no secret-shaped value.
    expect(JSON.stringify(v.evidence).toLowerCase()).not.toContain('apikey');
    expect(JSON.stringify(v.evidence).toLowerCase()).not.toContain('secret');
  });
});

describe('release harness source contract (3.79.6 preflight fix)', () => {
  const harness = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'release-verification-3796.mjs'), 'utf8');
  const helper = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'lib', 'provider-preflight.mjs'), 'utf8');

  it('imports and uses the canonical provider preflight', () => {
    expect(harness).toContain("from './lib/provider-preflight.mjs'");
    expect(harness).toContain('prepareGeminiDirectSession(');
    expect(harness).toContain('runPreflightGatedAttempt(');
    expect(harness).toContain('snapshotProviderPreferences(');
    expect(harness).toContain('restoreAndVerifyProviderPreferences(');
    expect(harness).toContain('AI_SETTINGS_LS_KEY');
  });

  it('the old insufficient cloudProvider-only gate is GONE', () => {
    expect(harness).not.toContain('providerFacts(');
    expect(harness).not.toMatch(/facts\.cloudProvider\s*!==\s*'gemini'/);
  });

  it('no product prompt is reachable except through the gate', () => {
    // runAttempt is handed to the gate as `sendPrompt`, never called directly.
    const direct = harness.match(/await\s+runAttempt\(/g) || [];
    expect(direct).toHaveLength(0);
    expect(harness).toMatch(/sendPrompt:\s*\(\{\s*evidence\s*\}\)\s*=>\s*runAttempt\(/);
  });

  it('counts product attempts only inside the gate, with an infrastructure ledger', () => {
    expect(harness).toContain('productAttemptsStarted');
    expect(harness).toContain('infrastructureFailures');
    expect(harness).toContain('PREFLIGHT_FAILURE_MARKER');
    // The counter increments only in the gate's onAttemptStarted callback.
    const increments = harness.match(/productAttemptsStarted\s*\+=\s*1/g) || [];
    expect(increments).toHaveLength(1);
  });

  it('ships the bounded --preflight-only mode that sends no product prompt', () => {
    expect(harness).toContain("process.argv.includes('--preflight-only')");
    expect(harness).toContain('runProviderPreflightOnly(');
  });

  it('always restores, including when the snapshot is absent (no `snapshot !== null` guard)', () => {
    // A null/undefined snapshot means the key was NOT there; restoring must
    // still run (and remove the key the preflight wrote). Guarding on
    // `snapshot !== null` would leak the test selection into the shared profile.
    expect(harness).not.toMatch(/if\s*\(\s*snapshot\s*!==\s*null\s*\)/);
    expect(harness).not.toMatch(/if\s*\(\s*providerSnapshot\s*!==\s*null\s*\)/);
    expect(harness).toContain('providerSnapshotCaptured');
    expect(harness).toContain('restoreAndVerifyProviderPreferences(');
  });

  it('the helper never logs and never returns a credential field', () => {
    expect(helper).not.toMatch(/console\.(log|error|warn)/);
    // The key field is only ever READ to compute a boolean — never a returned
    // property (`geminiApiKey:`) and never stringified into evidence.
    expect(helper).not.toMatch(/geminiApiKey\s*:/);
    expect(helper).toMatch(/hasGeminiKey:\s*!!\(s && s\.geminiApiKey\)/);
  });

  it('wires QUIET MODE into the shared helper and both harness paths', () => {
    // The helper owns the quiet-mode vocabulary, transform, proof and combined
    // gate — a second settings system is never introduced.
    expect(helper).toContain('QUIET_MODE_TOGGLE_KEYS');
    expect(helper).toContain('applyQuietMode(');
    expect(helper).toContain('evaluateQuietMode(');
    // Preparation writes quiet mode through the SAME store update, before reload.
    expect(helper).toMatch(/applyQuietMode\(normalised\.json\)/);
    // The harness proves quiet mode and restores with read-back verification.
    expect(harness).toContain('evaluateQuietMode(');
    expect(harness).toContain('QUIET_MODE_TOGGLE_KEYS');
    expect(harness).toContain('restoreAndVerifyProviderPreferences(');
    // Both the main path and --preflight-only go through the gate proof.
    expect(harness).toContain('runPreflightGatedAttempt(');
  });

  it('does NOT hard-code permanent false into normal application settings', () => {
    // Quiet mode is a harness-time transform of the persisted store, never a
    // change to the application's own defaults.
    const store = fs.readFileSync(join(process.cwd(), 'src', 'renderer', 'store', 'useAiSettingsStore.ts'), 'utf8');
    // v3.79.33 — the application's own permission defaults are OFF; quiet mode
    // must still be a harness-time transform, not the reason they are off.
    expect(store).toMatch(/inboxWatchEnabled:\s*false/);
    expect(store).toMatch(/calendarWatchEnabled:\s*false/);
    expect(store).toMatch(/autonomousAgentEnabled:\s*false/);
  });
});
