/**
 * Restoration failure observability — engine half.
 *
 * The independent review confirmed restoration is SAFE (unverified runs are
 * cleared and never re-executed) but the surface went empty after an error,
 * which reads as "no workflow". The engine records a truthful reason; these
 * tests pin that it does, that nothing is published, and that no saved run can
 * appear as completed.
 */
import { describe, expect, it } from 'vitest';
import { JarvisEngine } from '../lib/jarvis/engine';

const SENSITIVE = 'ENOENT C:/Users/someone/secret/database.db';

function failingEngine(): JarvisEngine {
  return new JarvisEngine({
    load: async () => {
      throw new Error(SENSITIVE);
    },
    persist: async () => true,
    invoke: async () => null,
    cloud: () => null,
    cloudAllowed: () => ({ ok: false, reason: 'synthetic' }),
  } as any);
}

describe('JARVIS restoration failure — truthful, withheld, never replayed', () => {
  it('records a restore error, publishes nothing and reports no completed run', async () => {
    const engine = failingEngine();
    await engine.ensureLoaded();

    expect(engine.getRestorePhase()).toBe('ready');
    expect(engine.isRestoring()).toBe(false);
    expect(engine.getRestoreError()).toContain('ENOENT');
    expect(engine.list()).toHaveLength(0);

    const snapshots: any[][] = [];
    const unsubscribe = engine.subscribe((runs) => snapshots.push(runs));
    expect(snapshots.every((runs) => runs.length === 0)).toBe(true);
    expect(
      snapshots.some((runs) => runs.some((run) => run.status === 'completed'))
    ).toBe(false);
    unsubscribe();
  });
});
