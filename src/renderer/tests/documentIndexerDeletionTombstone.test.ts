/**
 * Deletion must beat an in-flight renderer indexing turn.
 *
 * The Notebook upload path calls `ragService.indexDocument` fire-and-forget. A
 * delete that lands while that index is still being built used to be undone by
 * the late `vectorStore.addBatch`, leaving `document_embeddings` rows for a
 * deleted source that survive restart. `DocumentIndexer.removeDocument` now
 * records a tombstone that `indexDocument` checks before AND after its batch.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { addBatch, deleteBySource } = vi.hoisted(() => ({
  addBatch: vi.fn(),
  deleteBySource: vi.fn(),
}));

vi.mock('../lib/vectorStore', () => ({
  vectorStore: {
    addBatch: (...args: unknown[]) => addBatch(...args),
    deleteBySource: (...args: unknown[]) => deleteBySource(...args),
    clear: vi.fn(),
    getStats: () => ({ documents: 0, totalChunks: 0, memoryUsage: 0 }),
  },
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    generateEmbedding: vi.fn().mockResolvedValue([0.1, 0.2, 0.3]),
  },
}));

vi.mock('../lib/tokenManager', () => ({
  tokenManager: {
    estimateTokens: (text: string) => Math.ceil(text.length / 4),
  },
}));

const { documentIndexer } = await import('../lib/documentIndexer');

const CONTENT = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');

beforeEach(() => {
  addBatch.mockReset();
  addBatch.mockResolvedValue(undefined);
  deleteBySource.mockReset();
  deleteBySource.mockResolvedValue(undefined);
});

describe('renderer index deletion tombstone', () => {
  it('refuses to re-index a source that was deleted', async () => {
    await documentIndexer.removeDocument('deleted-doc');
    await expect(documentIndexer.indexDocument('deleted-doc', CONTENT)).rejects.toThrow(
      /deleted/i
    );
    expect(addBatch).not.toHaveBeenCalled();
  });

  it('still indexes a source that was not deleted', async () => {
    await documentIndexer.indexDocument('live-doc', CONTENT);
    expect(addBatch).toHaveBeenCalledTimes(1);
    expect(addBatch.mock.calls[0][0].every((e: any) => e.metadata.source === 'live-doc')).toBe(true);
  });

  it('revokes a batch that was persisted while the delete landed', async () => {
    let releaseBatch: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseBatch = resolve;
    });
    addBatch.mockImplementationOnce(async () => {
      await gate;
    });

    const indexing = documentIndexer.indexDocument('race-doc', CONTENT);
    await vi.waitFor(() => expect(addBatch).toHaveBeenCalledTimes(1));

    // The delete commits while the batch is in flight.
    await documentIndexer.removeDocument('race-doc');
    releaseBatch();

    await expect(indexing).rejects.toThrow(/deleted/i);
    // One delete from removeDocument, one after the late batch was persisted.
    const deletes = deleteBySource.mock.calls.filter((c) => c[0] === 'race-doc');
    expect(deletes.length).toBeGreaterThanOrEqual(2);
    const lastDelete = deleteBySource.mock.invocationCallOrder.at(-1)!;
    expect(lastDelete).toBeGreaterThan(addBatch.mock.invocationCallOrder[0]);
  });
});
