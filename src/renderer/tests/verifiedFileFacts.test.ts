/**
 * Verified file facts — the app receipt wins over model prose (2026-11-10).
 *
 * The live DeepSeek Direct PDF run produced a correct file and a correct app
 * receipt ("Verified: page 1190 x 842 pt") in the same answer as model prose
 * that said "síðustærð 190 × 842 pt" and never settled on the right number.
 * The file operation was NOT the defect; the operator-facing result was.
 */
import { describe, expect, it } from 'vitest';
import {
  reconcileVerifiedFileMeasurements,
  verifiedFileFactsFromCalls,
} from '../lib/atlasRuntime/verifiedFileFacts';

const META = {
  documentId: 'out-1',
  sourceDocumentId: 'src-1',
  sourceName: 'G9 - Burðarveggur - teikning 001.pdf',
  outputName: 'Annotated - G9 - Burðarveggur - teikning 001.pdf',
  libraryPath: 'C:/lib/Annotated.pdf',
  page: 1,
  pageCount: 2,
  pageRect: { width: 1190, height: 842 },
  checks: { annotationInsidePage: true },
};

const FACT = {
  tool: 'annotate_pdf' as const,
  documentId: 'out-1',
  sourceDocumentId: 'src-1',
  sourceName: 'G9 - Burðarveggur - teikning 001.pdf',
  outputName: 'Annotated - G9 - Burðarveggur - teikning 001.pdf',
  libraryPath: 'C:/lib/Annotated.pdf',
  page: 1,
  pageWidth: 1190,
  pageHeight: 842,
  pageCount: 2,
  checks: { annotationInsidePage: true },
};

describe('verifiedFileFactsFromCalls', () => {
  it('reads an applied annotate_pdf result from metadata only', () => {
    const facts = verifiedFileFactsFromCalls([{ name: 'annotate_pdf', resultMetadata: META }]);
    expect(facts).toHaveLength(1);
    expect(facts[0].pageWidth).toBe(1190);
    expect(facts[0].pageCount).toBe(2);
  });

  it('ignores a refusal and a partial result', () => {
    expect(
      verifiedFileFactsFromCalls([
        { name: 'annotate_pdf', resultMetadata: { ...META, notApplied: true } },
        { name: 'annotate_pdf', resultMetadata: { ...META, partial: true } },
      ])
    ).toHaveLength(0);
  });

  it('ignores any other tool, even with the same metadata shape', () => {
    expect(verifiedFileFactsFromCalls([{ name: 'list_tasks', resultMetadata: META }])).toHaveLength(0);
  });
});

describe('reconcileVerifiedFileMeasurements', () => {
  it('corrects the live contradiction from 190 × 842 to 1190 × 842', () => {
    const live =
      'Staðsetning: 72 pt frá vinstri brún, 200 pt frá efri brún, á blaðsíðu 1 ' +
      '(síðustærðin 190 × 842 pt… nánar tiltekið 190? — nei: **190 x 842** er ekki rétt, síðan er **190?**)';
    const result = reconcileVerifiedFileMeasurements(live, [FACT]);
    expect(result.changed).toBe(true);
    expect(result.text).not.toMatch(/(?<!\d)190\s*[×x]\s*842/i);
    expect(result.text).toMatch(/1190\s*[×x]\s*842/i);
    expect(result.text).not.toContain('190?');
    expect(result.corrections[0].kind).toBe('page_size');
  });

  it('leaves a correct page size untouched', () => {
    const text = 'Síðustærðin er 1190 × 842 pt og skjalið er óbreytt.';
    const result = reconcileVerifiedFileMeasurements(text, [FACT]);
    expect(result.changed).toBe(false);
    expect(result.text).toBe(text);
  });

  it('never rewrites a placement coordinate that names no page size', () => {
    const text = 'Athugasemdin er sett við 72 × 200 pt á blaðsíðu 1.';
    const result = reconcileVerifiedFileMeasurements(text, [FACT]);
    expect(result.changed).toBe(false);
    expect(result.text).toBe(text);
  });

  it('corrects a page count on a document statement', () => {
    const text = 'PDF-skjalið hefur 3 blaðsíður að því er virðist.';
    const result = reconcileVerifiedFileMeasurements(text, [FACT]);
    expect(result.text).toContain('2 blaðsíður');
    expect(result.corrections.some((c) => c.kind === 'page_count')).toBe(true);
  });

  it('does nothing without a verified fact', () => {
    const text = 'Síðustærðin er 190 × 842 pt.';
    const result = reconcileVerifiedFileMeasurements(text, []);
    expect(result.changed).toBe(false);
    expect(result.text).toBe(text);
  });

  it('does not rewrite an unrelated pair when neither side matches', () => {
    const text = 'Teikningin sýnir 500 × 300 mm í skýringu.';
    const result = reconcileVerifiedFileMeasurements(text, [FACT]);
    expect(result.changed).toBe(false);
    expect(result.text).toBe(text);
  });
});
