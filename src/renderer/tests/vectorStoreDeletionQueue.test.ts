/**
 * Deletion must beat the vector store's DEBOUNCED save, not just its in-memory
 * cache.
 *
 * `vectorStore.addBatch` queues entries and schedules a 500 ms flush. A delete
 * that removes the in-memory entries but leaves that queue intact still writes
 * the deleted document's embeddings to SQLite afterwards — and they are loaded
 * again at the next startup. `deleteBySource` now tombstones the source, drops
 * the queued entries, and a flush whose durable write landed after the delete
 * removes those rows again. The Rust writer independently refuses a source with
 * no live document (see `a_late_embedding_batch_cannot_recreate_a_deleted_sources_index`).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (...args: unknown[]) => invoke(...args),
  },
}));

interface TestVectorStore {
  addBatch: (entries: Array<Record<string, unknown>>) => Promise<string[]>;
  add: (entry: Record<string, unknown>) => Promise<string>;
  deleteBySource: (source: string) => Promise<number>;
  clear: () => Promise<void>;
}

let store: TestVectorStore;

beforeEach(async () => {
  // The real vector store chooses the SQLite path only when the Tauri global
  // exists; the IPC itself is mocked above.
  (window as unknown as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke } };
  const module = await import('../lib/vectorStore');
  store = module.vectorStore as unknown as TestVectorStore;
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  await store.clear();
  invoke.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

function chunk(source: string): Record<string, unknown> {
  return {
    embedding: [0.1, 0.2, 0.3],
    metadata: { source, chunkIndex: 0, contentPreview: `preview of ${source}` },
  };
}

describe('vector store deletion queue', () => {
  it('drops a queued save when the source is deleted before the debounce', async () => {
    vi.useFakeTimers();
    await store.addBatch([chunk('doc-queued')]);
    await store.deleteBySource('doc-queued');
    await vi.advanceTimersByTimeAsync(700);

    const upserts = invoke.mock.calls.filter(([command]) => command === 'embedding_upsert_batch');
    expect(upserts).toHaveLength(0);
  });

  it('revokes an upsert that was already in flight when the delete landed', async () => {
    vi.useRealTimers();
    let releaseUpsert: () => void = () => {};
    const upsertGate = new Promise<void>((resolve) => {
      releaseUpsert = resolve;
    });
    invoke.mockImplementation(async (command: string) => {
      if (command === 'embedding_upsert_batch') {
        await upsertGate;
        return 1;
      }
      return undefined;
    });

    await store.addBatch([chunk('doc-inflight')]);
    // Let the 500 ms debounce fire; the flush is now awaiting the upsert.
    await new Promise((resolve) => setTimeout(resolve, 550));
    await store.deleteBySource('doc-inflight');
    releaseUpsert();
    await new Promise((resolve) => setTimeout(resolve, 30));

    const deleteCalls = invoke.mock.calls.filter(
      (call) =>
        call[0] === 'embedding_delete_by_source' &&
        (call[1] as { source?: string } | undefined)?.source === 'doc-inflight'
    );
    // One from deleteBySource (before the upsert committed), one from the
    // post-write re-check (after it committed).
    expect(deleteCalls.length).toBeGreaterThanOrEqual(2);

    const upsertIndex = invoke.mock.calls.findIndex(
      ([command]) => command === 'embedding_upsert_batch'
    );
    expect(upsertIndex).toBeGreaterThanOrEqual(0);
    const lastDeleteIndex = invoke.mock.calls.reduce(
      (last, [command], index) => (command === 'embedding_delete_by_source' ? index : last),
      -1
    );
    expect(lastDeleteIndex).toBeGreaterThan(upsertIndex);
  });

  it('refuses to index a source that was already deleted', async () => {
    await store.deleteBySource('doc-dead');
    const ids = await store.addBatch([chunk('doc-dead'), chunk('doc-live')]);
    expect(ids).toHaveLength(1);
    await expect(store.add(chunk('doc-dead'))).rejects.toThrow(/deleted/i);
  });
});
