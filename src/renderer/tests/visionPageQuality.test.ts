/**
 * Phase 3.77 — the deterministic page-quality policy.
 *
 * Rust reports the numbers; this module owns the thresholds. The test drives
 * every rule just-below / at / just-above so the classification cannot drift
 * silently, and it pins the SCAN shape (`empty`), the corrupt-layer shape
 * (`text` with no alphabetic content — what the /Encoding fixture produces) and
 * the unwalked-page shape (no stat at all).
 */

import { describe, expect, it } from 'vitest';
import {
  QUALITY_THRESHOLDS,
  assessPages,
  classifyPageStat,
  pagesToRead,
  requiredPages,
} from '../lib/vision/pageQuality';
import type { PageStatWire } from '../lib/vision/types';

const stat = (over: Partial<PageStatWire> = {}): PageStatWire => ({
  pageNumber: 1,
  status: 'text',
  textChars: 200,
  alphaChars: 160,
  replacementChars: 0,
  controlChars: 0,
  ...over,
});

describe('classifyPageStat — the six states from real parser numbers', () => {
  it('good text is native_good', () => {
    expect(classifyPageStat(stat())).toBe('native_good');
  });

  it('an empty page is visual_required, not "nothing there"', () => {
    expect(classifyPageStat(stat({ status: 'empty', textChars: 0, alphaChars: 0 }))).toBe('visual_required');
    expect(classifyPageStat(stat({ status: 'failed', textChars: 0, alphaChars: 0 }))).toBe('visual_required');
    expect(classifyPageStat(undefined)).toBe('visual_required');
  });

  it('the character floor: below is suspicious, at is good', () => {
    const below = stat({ textChars: QUALITY_THRESHOLDS.minGoodChars - 1, alphaChars: QUALITY_THRESHOLDS.minGoodChars - 1 });
    const at = stat({ textChars: QUALITY_THRESHOLDS.minGoodChars, alphaChars: QUALITY_THRESHOLDS.minGoodChars });
    expect(classifyPageStat(below)).toBe('native_suspicious');
    expect(classifyPageStat(at)).toBe('native_good');
  });

  it('the alphabetic-density floor: the corrupt-text-layer shape is suspicious', () => {
    // 100 chars, exactly at the ratio: good. One char under the ratio: suspicious.
    const chars = 100;
    const alphaAt = Math.ceil(chars * QUALITY_THRESHOLDS.minAlphaRatio);
    expect(classifyPageStat(stat({ textChars: chars, alphaChars: alphaAt }))).toBe('native_good');
    expect(classifyPageStat(stat({ textChars: chars, alphaChars: alphaAt - 1 }))).toBe('native_suspicious');
    // The real /Encoding fixture: text exists, zero letters.
    expect(classifyPageStat(stat({ textChars: 20, alphaChars: 0, status: 'text' }))).toBe('native_suspicious');
  });

  it('replacement and control characters are suspicious at one occurrence', () => {
    expect(classifyPageStat(stat({ replacementChars: 1 }))).toBe('native_suspicious');
    expect(classifyPageStat(stat({ controlChars: 1 }))).toBe('native_suspicious');
  });
});

describe('assessPages — every page, in document order', () => {
  it('pages without a stat entry are visual_required (never walked)', () => {
    const stats = [stat({ pageNumber: 1 }), stat({ pageNumber: 3 })];
    const pages = assessPages(stats, 3);
    expect(pages.map((p) => [p.pageNumber, p.quality])).toEqual([
      [1, 'native_good'],
      [2, 'visual_required'],
      [3, 'native_good'],
    ]);
  });

  it('requiredPages lists only the pages that cannot be trusted natively', () => {
    const pages = [
      { pageNumber: 1, quality: 'native_good' as const },
      { pageNumber: 2, quality: 'visual_required' as const },
      { pageNumber: 3, quality: 'native_suspicious' as const },
      { pageNumber: 4, quality: 'visual_recovered' as const },
    ];
    expect(requiredPages(pages)).toEqual([2, 3]);
  });
});

describe('pagesToRead — bounded, ordered, and never silent about the limit', () => {
  it('a clean PDF needs no visual pass at all', () => {
    const pages = assessPages([stat({ pageNumber: 1 }), stat({ pageNumber: 2 })], 2);
    expect(pagesToRead(pages, false, 12)).toEqual([]);
  });

  it('required pages are chosen first, in order, under the limit', () => {
    const pages = assessPages(
      [
        stat({ pageNumber: 1 }),
        stat({ pageNumber: 2, status: 'empty', textChars: 0, alphaChars: 0 }),
        stat({ pageNumber: 3 }),
        stat({ pageNumber: 5, status: 'empty', textChars: 0, alphaChars: 0 }),
      ],
      5
    );
    expect(pagesToRead(pages, false, 12)).toEqual([2, 4, 5]);
    expect(pagesToRead(pages, false, 2)).toEqual([2, 4]);
  });

  it('explicit visual intent adds good pages only when the whole document fits', () => {
    const small = assessPages([stat({ pageNumber: 1 }), stat({ pageNumber: 2 })], 2);
    expect(pagesToRead(small, true, 12)).toEqual([1, 2]);
    const large = assessPages(Array.from({ length: 40 }, (_, i) => stat({ pageNumber: i + 1 })), 40);
    // Too large to inspect whole: the explicit request inspects the first
    // bounded pages and the result says what was done (never silence).
    expect(pagesToRead(large, true, 12)).toEqual([1, 2, 3, 4]);
  });
});
