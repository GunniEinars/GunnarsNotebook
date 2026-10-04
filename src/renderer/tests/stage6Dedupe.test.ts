/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0I: THE DETERMINISTIC CONTEXT-CANDIDATE DEDUPE DOES NOT EXIST YET.
 *
 * FROZEN FUTURE CONTRACT (architecture §17, Correction 17):
 *   Context-candidate deduplication is deterministic, content/source-addressed
 *   and idempotent — never semantic similarity (no Jaccard/cosine/embeddings).
 *   A nullable source is a stable sentinel, not an omitted field, so the key
 *   cannot drift. `dedupe_key` has a UNIQUE constraint; the database is the
 *   final guard.
 *
 * At Phase 0 there is no `ContextCandidate` and no candidate dedupe contract.
 * The assertions below encode the FUTURE contract, so they are RED.
 * They are SOURCE-CONTRACT probes (a static import would break `tsc`).
 *
 * Expected green phase: Phase 1 (dedupe contracts), resolved across Phase 7.
 */

import { describe, it, expect } from 'vitest';
import { sourceFiles, fileText, relOf, RENDERER } from './stage6SourceTree';

const PRODUCTION = sourceFiles(RENDERER);

function filesMatching(predicate: (text: string) => boolean): string[] {
  return PRODUCTION.filter((f) => predicate(fileText(f))).map((f) => relOf(f, RENDERER));
}

describe('Stage-6 context-candidate dedupe (RED — Phase 1)', () => {
  it('references ContextCandidate at all', () => {
    expect(
      filesMatching((t) => t.includes('ContextCandidate')),
      'no ContextCandidate type exists yet'
    ).not.toEqual([]);
  });

  it('declares a deterministic dedupe contract for context candidates', () => {
    // The candidate dedupe must live with the candidate model, be deterministic
    // (a key/function), and must NOT be a similarity metric.
    const owner = filesMatching(
      (t) => t.includes('ContextCandidate') && /dedupe/i.test(t)
    );
    expect(
      owner,
      'no deterministic ContextCandidate dedupe contract exists yet'
    ).not.toEqual([]);
  });
});
