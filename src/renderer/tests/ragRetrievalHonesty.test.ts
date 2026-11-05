import { describe, expect, it } from 'vitest';
import { mapBackendSemanticResult } from '../lib/ragService';

/**
 * A restored backup carries the document chunks but NOT the derived vectors,
 * so `knowledgebase_semantic_search` falls back to keyword scoring. The label
 * that reaches the model's `[Source: …]` line must describe what actually ran;
 * "backend-semantic" for a keyword hit is a claim the app cannot support.
 */
describe('RAG retrieval honesty', () => {
  it('labels a keyword fallback as keyword, never semantic', () => {
    const result = mapBackendSemanticResult(
      { chunk_id: 'c1', asset_id: 'a1', score: 2, text: 'restored text', match_type: 'keyword' },
      'kb-1'
    );
    expect(result.metadata.source).toBe('backend-keyword');
    expect(String(result.metadata.source)).not.toContain('semantic');
  });

  it('labels a real cosine hit as semantic', () => {
    const result = mapBackendSemanticResult(
      { chunk_id: 'c2', asset_id: 'a1', score: 0.81, text: 'vector text', match_type: 'semantic' },
      'kb-1'
    );
    expect(result.metadata.source).toBe('backend-semantic');
  });

  it('defaults an unknown or missing match_type to keyword, never to semantic', () => {
    // An older backend, a future third value, or a mock that omits the field
    // must not be described as a vector hit. The app may under-claim here; it
    // must never over-claim semantic retrieval.
    const result = mapBackendSemanticResult({ chunk_id: 'c3', score: 0.5 }, 'kb-1');
    expect(result.metadata.source).toBe('backend-keyword');
    const future = mapBackendSemanticResult({ chunk_id: 'c4', match_type: 'hybrid' }, 'kb-1');
    expect(future.metadata.source).toBe('backend-keyword');
  });
});
