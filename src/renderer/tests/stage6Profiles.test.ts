/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0I: THE STAGE-6 ContextBundle PROFILE MATRIX DOES NOT EXIST YET.
 *
 * FROZEN FUTURE CONTRACT (architecture §15.2, §16, Correction 8):
 *   A transient `ContextBundle` whose unit is a `ContextCandidate` with a
 *   `ContextCandidateKind` vocabulary that includes `durable_user_memory`, and a
 *   capability profile matrix: CHAT CLOUD, CHAT LOCAL, LOOP, ARTIFACT, NOTEBOOK,
 *   COMMUNICATION ANALYSIS.
 *
 * At Phase 0 the generic Stage-6 bundle does not exist (only the unrelated
 * Stage-5 `ArtifactContextBundle`). The assertions below encode the FUTURE
 * contract, so they are RED today.
 *
 * They are SOURCE-CONTRACT probes, not static imports: importing a module that
 * does not exist would break `tsc`, which Phase 0 must keep green.
 *
 * Expected green phase: Phase 1 (types/profiles), resolved across Phase 7.
 */

import { describe, it, expect } from 'vitest';
import { sourceFiles, fileText, readAll, relOf, RENDERER } from './stage6SourceTree';

const PRODUCTION = sourceFiles(RENDERER);

function filesContaining(token: string): string[] {
  return PRODUCTION.filter((f) => fileText(f).includes(token)).map((f) => relOf(f, RENDERER));
}

describe('Stage-6 ContextBundle profile matrix (RED — Phase 1)', () => {
  it('declares the ContextCandidateKind vocabulary with a durable_user_memory member', () => {
    const all = readAll(PRODUCTION);
    expect(all, 'no ContextCandidateKind vocabulary exists yet').toContain('ContextCandidateKind');
    expect(all, 'no durable_user_memory candidate kind exists yet').toContain(
      'durable_user_memory'
    );
  });

  it('declares the six capability profiles', () => {
    // Distinctive profile identifiers the architecture fixes; none exist today.
    for (const token of ['chat_cloud', 'chat_local', 'communication_analysis']) {
      expect(filesContaining(token), `no source declares the ${token} profile`).not.toEqual([]);
    }
  });
});
