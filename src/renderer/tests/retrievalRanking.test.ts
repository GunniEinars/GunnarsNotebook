/**
 * One source, one result.
 *
 * Live G9 (2026-11-09): a chunked PDF could also be returned as its own legacy
 * whole-document row, so the same source read as two documents, and one long
 * document's chunks could fill every slot while a second linked Notebook
 * contributed nothing. The backend now labels every hit with `documentKey`;
 * this pins the renderer's reduction of that set.
 */
import { describe, expect, it } from 'vitest';
import {
  dedupeRetrievalMatches,
  MAX_RESULTS_PER_DOCUMENT,
  retrievalDocumentKey,
} from '../lib/retrievalRanking';

const chunk = (id: string, documentKey: string, score: number) => ({
  id,
  documentKey,
  source: 'semantic_chunk',
  score,
});
const legacy = (id: string, score: number) => ({
  id,
  documentKey: id,
  source: 'legacy_document',
  score,
});

describe('retrieval result reduction', () => {
  it('names the ONE source a hit belongs to', () => {
    expect(retrievalDocumentKey({ documentKey: 'asset-1', assetId: 'asset-1', id: 'chunk-9' })).toBe(
      'asset-1'
    );
    // No backend key (an older row): the id is the source identity.
    expect(retrievalDocumentKey({ id: 'doc-1' })).toBe('doc-1');
  });

  it('removes an exact duplicate without re-sorting', () => {
    const out = dedupeRetrievalMatches([
      chunk('c1', 'asset-1', 0.9),
      chunk('c1', 'asset-1', 0.9),
      chunk('c2', 'asset-2', 0.8),
    ]);
    expect(out.map((m) => m.id)).toEqual(['c1', 'c2']);
  });

  it('caps one source so it cannot fill the whole result set', () => {
    const matches = Array.from({ length: 8 }, (_, i) => chunk(`c${i}`, 'asset-1', 0.9 - i / 100));
    matches.push(chunk('other', 'asset-2', 0.5));
    const out = dedupeRetrievalMatches(matches, { maxTotal: 10, maxPerDocument: 3 });
    expect(out.filter((m) => m.documentKey === 'asset-1')).toHaveLength(3);
    expect(out.some((m) => m.documentKey === 'asset-2')).toBe(true);
  });

  it('keeps the total bound', () => {
    const matches = Array.from({ length: 40 }, (_, i) => chunk(`c${i}`, `asset-${i}`, 1 - i / 100));
    expect(dedupeRetrievalMatches(matches).length).toBe(10);
  });

  it('keeps a legacy row when it is the only representation of its source', () => {
    const out = dedupeRetrievalMatches([
      chunk('c1', 'asset-1', 0.9),
      legacy('doc-2', 0.4),
    ]);
    expect(out.map((m) => m.id)).toEqual(['c1', 'doc-2']);
  });

  it('does not drop a document merely because another document had chunks', () => {
    const out = dedupeRetrievalMatches([
      chunk('c1', 'asset-1', 0.9),
      legacy('doc-2', 0.4),
      legacy('doc-3', 0.3),
    ]);
    expect(out.map((m) => m.id)).toEqual(['c1', 'doc-2', 'doc-3']);
  });

  it('the per-document cap is small but not one', () => {
    // Evidence from a long document is legitimate; a dump is not.
    expect(MAX_RESULTS_PER_DOCUMENT).toBeGreaterThan(1);
    expect(MAX_RESULTS_PER_DOCUMENT).toBeLessThanOrEqual(5);
  });
});
