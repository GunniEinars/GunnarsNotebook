/**
 * A11 (v3.79.21) — autonomy fails CLOSED on an unreadable settings store, AND
 * an explicit persisted `false` survives the one-time migration.
 *
 * The v3.38.0 product decision is that the autonomous loop and both Outlook
 * watchers default ON, so a FRESH install (no persisted key) must keep them on.
 * But an unreadable/corrupt persisted value must NOT be indistinguishable from
 * "the user turned it on": zustand's persist middleware leaves the store at its
 * defaults (all true) and swallows the parse error, which used to silently start
 * autonomous work with real side effects. The store now records the failure.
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

  it('a fresh install (no stored key) uses the intended defaults and does NOT fail closed', async () => {
    const mod = await import('../store/useAiSettingsStore');
    expect(mod.hasAiSettingsHydrationFailed()).toBe(false);
    // Intended product defaults (v3.38.0) are unchanged.
    expect(mod.AI_SETTINGS_DEFAULTS.autonomousAgentEnabled).toBe(true);
    expect(mod.AI_SETTINGS_DEFAULTS.inboxWatchEnabled).toBe(true);
    expect(mod.AI_SETTINGS_DEFAULTS.calendarWatchEnabled).toBe(true);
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

  it('a pre-v27 install MISSING the keys is initialised to the intended default', async () => {
    localStorage.setItem(KEY, JSON.stringify({ state: { aiProvider: 'hybrid' }, version: 26 }));
    const mod = await import('../store/useAiSettingsStore');
    const st = mod.useAiSettingsStore.getState();
    expect(st.autonomousAgentEnabled).toBe(true);
    expect(st.inboxWatchEnabled).toBe(true);
    expect(st.calendarWatchEnabled).toBe(true);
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
    expect(src).toMatch(/autonomousAgentEnabled:\s*true/); // the default itself is unchanged
  });
});
