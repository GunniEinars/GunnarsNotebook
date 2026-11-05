/**
 * The in-memory ref-tree cache must obey a deletion tombstone.
 *
 * The SQLite `ref_trees` row is purged by Rust, but `refTreeService` keeps a
 * module-level Map and an in-flight parse. A parse that finishes after the
 * delete must not repopulate the cache or re-save the row.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (...args: unknown[]) => invoke(...args) },
}));

const { refTreeService } = await import('../lib/refTreeService');

const SOURCE = 'Deletion lifecycle source\n\nA short paragraph about the source.';

beforeEach(() => {
  invoke.mockReset();
});

describe('ref-tree deletion tombstone', () => {
  it('does not cache or save a tree that finishes after the delete', async () => {
    let releaseLoad: (value: unknown) => void = () => {};
    const loadGate = new Promise((resolve) => {
      releaseLoad = resolve;
    });
    invoke.mockImplementation((command: string) => {
      if (command === 'ref_tree_load') return loadGate;
      return Promise.resolve(undefined);
    });

    const parse = refTreeService.getOrParse('race-tree', SOURCE, 'Race');
    // The delete lands while the DB load is still pending.
    await refTreeService.evict('race-tree');
    releaseLoad(null);

    await expect(parse).rejects.toThrow(/deleted/i);
    expect(refTreeService.getTree('race-tree')).toBeNull();
    const saveCalls = invoke.mock.calls.filter(([command]) => command === 'ref_tree_save');
    expect(saveCalls).toHaveLength(0);
  });

  it('refuses a cached tree after eviction', async () => {
    invoke.mockResolvedValue(null);
    await expect(refTreeService.getOrParse('evicted-tree', SOURCE, 'Evicted')).resolves.toBeTruthy();
    await refTreeService.evict('evicted-tree');
    await expect(refTreeService.getOrParse('evicted-tree', SOURCE, 'Evicted')).rejects.toThrow(
      /deleted/i
    );
  });
});
