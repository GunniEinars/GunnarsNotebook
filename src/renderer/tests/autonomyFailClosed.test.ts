/**
 * A11 (v3.79.21) — autonomy fails CLOSED on an unreadable settings store, AND
 * an explicit persisted `false` survives the one-time migration.
 *
 * As of v3.79.33 the autonomous loop and both Outlook watchers default OFF: a
 * fresh install (no persisted key) must do no background AI work until the user
 * turns it on. An unreadable/corrupt persisted value must be indistinguishable
 * from "not permitted", and zustand's persist middleware swallowing the parse
 * error used to leave a permissive default in place. The store records the
 * failure AND the merge sanitises every permission field fail-closed.
 *
 * Separately, the original v27 migration rewrote a stored `false` to `true` for
 * these three toggles. That is a DEFAULT overriding USER INTENT and is not
 * acceptable for an autonomous, side-effect-capable feature; the regression
 * below fails against the old migration.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';

const KEY = 'gunnars-ai-settings';

describe('the settings store reports an unreadable persisted value', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it('a corrupt JSON value is detected as a hydration failure', async () => {
    localStorage.setItem(KEY, '{not valid json');
    const mod = await import('../store/useAiSettingsStore');
    expect(mod.hasAiSettingsHydrationFailed()).toBe(true);
  });

  it('a fresh install (no stored key) starts with background autonomy OFF', async () => {
    const mod = await import('../store/useAiSettingsStore');
    expect(mod.hasAiSettingsHydrationFailed()).toBe(false);
    expect(mod.AI_SETTINGS_DEFAULTS.autonomousAgentEnabled).toBe(false);
    expect(mod.AI_SETTINGS_DEFAULTS.inboxWatchEnabled).toBe(false);
    expect(mod.AI_SETTINGS_DEFAULTS.calendarWatchEnabled).toBe(false);
    expect(mod.useAiSettingsStore.getState().aiTrustLevel).toBe('supervised');
  });

  it('a valid persisted value is honoured (an explicit off stays off)', async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ state: { autonomousAgentEnabled: false }, version: 32 })
    );
    const mod = await import('../store/useAiSettingsStore');
    expect(mod.hasAiSettingsHydrationFailed()).toBe(false);
    expect(mod.useAiSettingsStore.getState().autonomousAgentEnabled).toBe(false);
  });
});

/**
 * RED-FIRST: the v27 migration rewrote `false` → `true`. A pre-v27 install
 * carrying an explicit `false` must keep it. These cases fail against the old
 * migration (which set all three to `true`).
 */
describe('v27 migration preserves an explicit persisted false', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it('stored false at a pre-v27 version stays false for all three toggles', async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        state: {
          autonomousAgentEnabled: false,
          inboxWatchEnabled: false,
          calendarWatchEnabled: false,
        },
        // Pre-v27 install: the migration runs (26 < 27).
        version: 26,
      })
    );
    const mod = await import('../store/useAiSettingsStore');
    const st = mod.useAiSettingsStore.getState();
    expect(mod.hasAiSettingsHydrationFailed()).toBe(false);
    expect(st.autonomousAgentEnabled).toBe(false);
    expect(st.inboxWatchEnabled).toBe(false);
    expect(st.calendarWatchEnabled).toBe(false);
  });

  it('the autonomy start decision REFUSES after a preserved false', async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ state: { autonomousAgentEnabled: false }, version: 26 })
    );
    const mod = await import('../store/useAiSettingsStore');
    const { decideAutonomyStart } = await import('../lib/autonomousAgent/startDecision');
    const d = decideAutonomyStart(
      mod.useAiSettingsStore.getState().autonomousAgentEnabled,
      mod.hasAiSettingsHydrationFailed()
    );
    expect(d).toEqual({ start: false, reason: 'disabled' });
  });

  it('an explicit stored true at a pre-v27 version stays true', async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        state: {
          autonomousAgentEnabled: true,
          inboxWatchEnabled: true,
          calendarWatchEnabled: true,
        },
        version: 26,
      })
    );
    const mod = await import('../store/useAiSettingsStore');
    const st = mod.useAiSettingsStore.getState();
    expect(st.autonomousAgentEnabled).toBe(true);
    expect(st.inboxWatchEnabled).toBe(true);
    expect(st.calendarWatchEnabled).toBe(true);
  });

  it('a pre-v27 install MISSING the keys initialises them fail-closed (OFF)', async () => {
    localStorage.setItem(KEY, JSON.stringify({ state: { aiProvider: 'hybrid' }, version: 26 }));
    const mod = await import('../store/useAiSettingsStore');
    const st = mod.useAiSettingsStore.getState();
    expect(st.autonomousAgentEnabled).toBe(false);
    expect(st.inboxWatchEnabled).toBe(false);
    expect(st.calendarWatchEnabled).toBe(false);
    expect(st.aiTrustLevel).toBe('supervised');
  });

  it('a corrupt/corruptly-typed permission value can never grant autonomy', async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        state: {
          autonomousAgentEnabled: 'true',
          inboxWatchEnabled: 1,
          calendarWatchEnabled: {},
          aiTrustLevel: 'omnipotent',
        },
        version: 34,
      })
    );
    const mod = await import('../store/useAiSettingsStore');
    const st = mod.useAiSettingsStore.getState();
    expect(st.autonomousAgentEnabled).toBe(false);
    expect(st.inboxWatchEnabled).toBe(false);
    expect(st.calendarWatchEnabled).toBe(false);
    expect(st.aiTrustLevel).toBe('supervised');
  });

  it('a corrupt store fails closed rather than starting autonomy', async () => {
    localStorage.setItem(KEY, '{"state": {"autonomousAgentEnabled": false}, "ver');
    const mod = await import('../store/useAiSettingsStore');
    const { decideAutonomyStart } = await import('../lib/autonomousAgent/startDecision');
    const d = decideAutonomyStart(
      mod.useAiSettingsStore.getState().autonomousAgentEnabled,
      mod.hasAiSettingsHydrationFailed()
    );
    expect(mod.hasAiSettingsHydrationFailed()).toBe(true);
    expect(d).toEqual({ start: false, reason: 'hydration_failed' });
  });

  it('SOURCE CONTRACT: the v27 migration no longer rewrites a stored false', () => {
    const src = fs.readFileSync(
      join(process.cwd(), 'src', 'renderer', 'store', 'useAiSettingsStore.ts'),
      'utf8'
    );
    // The old migration logged these three rewrites; none may return.
    expect(src).not.toContain('Migrated to v27: autonomousAgentEnabled');
    expect(src).not.toContain('Migrated to v27: inboxWatchEnabled');
    expect(src).not.toContain('Migrated to v27: calendarWatchEnabled');
    // The fail-closed default, and the validator that enforces it on every load.
    expect(src).toMatch(/autonomousAgentEnabled:\s*false/);
    expect(src).toContain('sanitizeAutonomySettings');
  });
});
