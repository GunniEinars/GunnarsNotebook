/**
 * 3.77.1 — a page whose native text merely FAILED A QUALITY SIGNAL keeps its own
 * exact characters.
 *
 * Independent review of 3.77.0 found the highest-impact defect of the release
 * here. `mergeVisualChunks` dropped the native chunks of EVERY page the visual
 * reader recovered, including pages that had perfectly extracted text and were
 * only sent to the reader because they failed the alphabetic-density signal.
 * Measured on realistic engineering pages, that signal fires on exactly the
 * pages whose content matters most:
 *
 *   Icelandic prose page              ratio 0.819   good
 *   quantity schedule (magnskrá)      ratio 0.191   SUSPICIOUS
 *   drawing title block / dimensions  ratio 0.172   SUSPICIOUS
 *   kostnaðaráætlun summary           ratio 0.264   SUSPICIOUS
 *
 * So a PDF page of exact figures had them replaced by a 4B CPU vision model's
 * reading of the same page, the app then told the model the text layer had been
 * corrupt, and the document status said `complete`. Numbers and money are the
 * one thing this codebase never derives from a model (`costEstimate/`,
 * `currencyFormat.ts`).
 *
 * A page that had NO extractable text still takes its content from the visual
 * transcription — there was nothing to keep.
 */

import { describe, expect, it } from 'vitest';
import { mergeVisualChunks, describeCoverage, charCountPhrase } from '../lib/attachments/read';
import type { VisualReadResult } from '../lib/vision/types';

const SCHEDULE_ROW = '3.2  Gólf C30/37   410   m2   18.900   7.749.000';
const SUMMARY_ROW = '3  Burðarvirki   486.500.000';

const native = [
  { index: 0, text: SCHEDULE_ROW, pageNumber: 1 },
  { index: 1, text: SUMMARY_ROW, pageNumber: 2 },
];

const visualResult = (
  pages: VisualReadResult['pages'],
  chunks: VisualReadResult['chunks']
): VisualReadResult => ({
  attempted: true,
  status: 'complete',
  pages,
  chunks,
  warnings: [],
  metrics: {
    pagesRendered: pages.length,
    pagesRead: pages.length,
    pagesFailed: 0,
    pagesSkipped: 0,
    calls: pages.length,
    renderMs: 1,
    visionMs: 1,
    chars: 1,
    observations: 0,
  },
  backend: 'local',
});

describe('a recovered page that HAD native text keeps it (3.77.1)', () => {
  it('a numeric-dense page keeps its exact figures and gains the visual reading beside them', () => {
    const visual = visualResult(
      [{ pageNumber: 1, quality: 'visual_recovered', nativeQuality: 'native_suspicious', modality: 'vision_transcription' }],
      [{ index: 0, text: '3.2 Golf C30/37 410 m2 18.900 7.749.OOO', pageNumber: 1, modality: 'vision_transcription' }]
    );
    const { chunks, replacedPages, supplementedPages } = mergeVisualChunks([native[0]], visual);

    // The exact extraction survives — this is what 3.77.0 discarded.
    expect(chunks.map((c) => c.text)).toContain(SCHEDULE_ROW);
    // …and the model can tell the two apart by modality. The native chunk below
    // carries NO writer stamp, so STAGE 5 fail-closed gives it `unknown` — it is
    // never silently promoted to `native_text`, and it still precedes the
    // derived visual reading on the page.
    expect(chunks.map((c) => c.modality)).toEqual(['unknown', 'vision_transcription']);
    expect(replacedPages).toEqual([]);
    expect(supplementedPages).toEqual([1]);
  });

  it('a page with NO extractable text still hands its content to the visual transcription', () => {
    const visual = visualResult(
      [{ pageNumber: 2, quality: 'visual_recovered', nativeQuality: 'visual_required', modality: 'vision_transcription' }],
      [{ index: 0, text: 'scanned page text', pageNumber: 2, modality: 'vision_transcription' }]
    );
    const { chunks, replacedPages, supplementedPages } = mergeVisualChunks([native[1]], visual);
    expect(chunks.map((c) => c.text)).toEqual(['scanned page text']);
    expect(replacedPages).toEqual([2]);
    expect(supplementedPages).toEqual([]);
  });

  it('both kinds in one document, in page order', () => {
    const visual = visualResult(
      [
        { pageNumber: 1, quality: 'visual_recovered', nativeQuality: 'native_suspicious', modality: 'vision_transcription' },
        { pageNumber: 2, quality: 'visual_recovered', nativeQuality: 'visual_required', modality: 'vision_transcription' },
      ],
      [
        { index: 0, text: 'page one, read visually', pageNumber: 1, modality: 'vision_transcription' },
        { index: 1, text: 'page two, read visually', pageNumber: 2, modality: 'vision_transcription' },
      ]
    );
    const { chunks, replacedPages, supplementedPages } = mergeVisualChunks(native, visual);
    expect(chunks.map((c) => [c.pageNumber, c.modality])).toEqual([
      [1, 'unknown'],
      [1, 'vision_transcription'],
      [2, 'vision_transcription'],
    ]);
    expect(chunks.map((c) => c.text)).toContain(SCHEDULE_ROW);
    expect(chunks.map((c) => c.text)).not.toContain(SUMMARY_ROW);
    expect(replacedPages).toEqual([2]);
    expect(supplementedPages).toEqual([1]);
  });

  it('the app-authored coverage line does not call a clean page corrupt', () => {
    const visual = visualResult(
      [
        { pageNumber: 1, quality: 'visual_recovered', nativeQuality: 'native_suspicious' },
        { pageNumber: 2, quality: 'visual_recovered', nativeQuality: 'visual_required' },
        { pageNumber: 3, quality: 'native_good' },
      ],
      []
    );
    const coverage = describeCoverage(visual, 'pdf');
    expect(coverage).toContain('pages 3 read as native text');
    expect(coverage).toContain('pages 2 read visually (no extractable text layer)');
    expect(coverage).toContain('pages 1 read BOTH ways');
    expect(coverage).toContain("the file's own text is the exact extraction");
    // The 3.77.0 sentence asserted a corrupt text layer for BOTH pages.
    expect(coverage).not.toMatch(/pages 1(-|, )?[^;]*corrupt text layer/);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 3.77.1 — the header's character count, when a visual pass contributed.
//
// The live acceptance produced `pdf, 1 page(s), 0 characters … STATUS: complete
// read`: Rust reports the NATIVE count, which for a scan is 0, and both halves
// were true while reading together as a contradiction.
// ════════════════════════════════════════════════════════════════════════════

describe('charCountPhrase names both sources (3.77.1)', () => {
  const withChars = (chars: number): VisualReadResult => ({
    ...visualResult([], []),
    metrics: { ...visualResult([], []).metrics, chars },
  });

  it('a scan reports what was read visually instead of a bare 0', () => {
    expect(charCountPhrase(0, withChars(1_240))).toBe('1240 characters read visually');
  });

  it('a page read both ways names both counts', () => {
    expect(charCountPhrase(310, withChars(900))).toBe('310 characters of native text plus 900 read visually');
  });

  it('a clean document is unchanged', () => {
    expect(charCountPhrase(4_200, null)).toBe('4200 characters');
    expect(charCountPhrase(4_200, withChars(0))).toBe('4200 characters');
  });
});
