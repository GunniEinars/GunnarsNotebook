/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0I: THE STAGE-6 ContextBundle BUDGET ALLOCATOR DOES NOT EXIST YET.
 *
 * FROZEN FUTURE CONTRACT (architecture §18, Corrections 12 & 13):
 *   • LOCAL: the volatile tail fits the ≤2,000-char slack above the 22,000-char
 *     directive reserve; the ContextBundle hard render cap is 1,600 chars,
 *     outside-bundle material is ≤~350.
 *   • CLOUD: the ContextBundle hard cap is ~4,000 chars; no unlimited spillover.
 *   • One shared allocator owns the caps; trimming is deterministic and loud.
 *
 * At Phase 0 there is no generic `ContextBundle` and therefore no bundle budget
 * allocator. The assertions below encode the FUTURE contract, so they are RED.
 * They are SOURCE-CONTRACT probes (a static import would break `tsc`).
 *
 * Expected green phase: Phase 1 (budget contracts), resolved across Phase 7.
 */

import { describe, it, expect } from 'vitest';
import { sourceFiles, fileText, relOf, RENDERER } from './stage6SourceTree';

const PRODUCTION = sourceFiles(RENDERER);

/** Generic Stage-6 `ContextBundle` — NOT the Stage-5 `ArtifactContextBundle`. */
const GENERIC_BUNDLE = /(?<!Artifact)ContextBundle/;

function filesMatching(predicate: (text: string) => boolean): string[] {
  return PRODUCTION.filter((f) => predicate(fileText(f))).map((f) => relOf(f, RENDERER));
}

describe('Stage-6 ContextBundle budget (RED — Phase 1)', () => {
  it('a generic ContextBundle exists to own a budget', () => {
    expect(
      filesMatching((t) => GENERIC_BUNDLE.test(t)),
      'no generic Stage-6 ContextBundle exists yet'
    ).not.toEqual([]);
  });

  it('declares a hard local render cap of 1,600 chars inside the bundle', () => {
    const owner = filesMatching((t) => GENERIC_BUNDLE.test(t) && /\b1600\b/.test(t));
    expect(owner, 'no ContextBundle module owns the 1,600-char local hard cap yet').not.toEqual([]);
  });

  it('declares a hard cloud render cap of ~4,000 chars inside the bundle', () => {
    const owner = filesMatching((t) => GENERIC_BUNDLE.test(t) && /\b4000\b/.test(t));
    expect(owner, 'no ContextBundle module owns the ~4,000-char cloud hard cap yet').not.toEqual(
      []
    );
  });
});
