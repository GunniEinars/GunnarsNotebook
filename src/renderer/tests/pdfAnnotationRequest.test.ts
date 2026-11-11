/**
 * 2026-11-10 — a fully specified PDF annotation is settled in software.
 *
 * Two live DeepSeek Direct runs answered "I have no tool that writes an
 * annotation onto a PDF" and created nothing. A request that already names the
 * source, page, both coordinates and the text must not depend on the model
 * finding one schema; anything less must fall through (and may ask).
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { parseAnnotationRequest } from '../lib/atlasRuntime/pdfAnnotationRequest';

const DOC_ID = '922b93dd-7417-4fb6-bda4-507f9a868a1b';
const REQUEST =
  `Atlas, merktu PDF-teikninguna "G9 - Burðarveggur - teikning 001.pdf" (skjal ${DOC_ID}) á blaðsíðu 1. ` +
  'Settu textann "ATH: Staðfesting á burðarveggi" við x=72 og y=200 punkta frá efra vinstra horni. ' +
  'Ekki breyta upprunalega skjalinu.';

describe('parseAnnotationRequest', () => {
  it('parses the live request completely', () => {
    const parsed = parseAnnotationRequest(REQUEST, classifyTurn(REQUEST));
    expect(parsed.matched).toBe(true);
    expect(parsed.sourceDocumentId).toBe(DOC_ID);
    expect(parsed.sourceNameHint).toBe('G9 - Burðarveggur - teikning 001.pdf');
    expect(parsed.page).toBe(1);
    expect(parsed.x).toBe(72);
    expect(parsed.y).toBe(200);
    expect(parsed.unit).toBe('pt');
    expect(parsed.text).toBe('ATH: Staðfesting á burðarveggi');
  });

  it('supports millimetres and a filename-only source', () => {
    const message =
      'Merktu "G9 - Burðarveggur - teikning 001.pdf" á blaðsíðu 2 við x=10 mm og y=20 mm. ' +
      'Texti: "ATH: Burðarveggur".';
    const parsed = parseAnnotationRequest(message, classifyTurn(message));
    expect(parsed.matched).toBe(true);
    expect(parsed.sourceDocumentId).toBeUndefined();
    expect(parsed.sourceNameHint).toBe('G9 - Burðarveggur - teikning 001.pdf');
    expect(parsed.page).toBe(2);
    expect(parsed.unit).toBe('mm');
  });

  it('refuses to guess when page, x or y is missing', () => {
    for (const message of [
      'Merktu "G9 - Burðarveggur - teikning 001.pdf" á blaðsíðu 1. Texti: "ATH: x".',
      'Merktu "G9 - Burðarveggur - teikning 001.pdf" á blaðsíðu 1 við x=72. Texti: "ATH: x".',
      'Merktu "G9 - Burðarveggur - teikning 001.pdf" við x=72 og y=200. Texti: "ATH: x".',
    ]) {
      expect(parseAnnotationRequest(message, classifyTurn(message)).matched, message).toBe(false);
    }
  });

  it('does not shortcut a question, a no-write turn or a request without a source', () => {
    for (const message of [
      'Hvað segir PDF-teikningin á blaðsíðu 1 við x=72 og y=200? Texti: "ATH: x".',
      'Ekki merkja PDF-teikninguna á blaðsíðu 1 við x=72 og y=200. Texti: "ATH: x".',
      'Merktu PDF á blaðsíðu 1 við x=72 og y=200. Texti: "ATH: x".',
    ]) {
      expect(parseAnnotationRequest(message, classifyTurn(message)).matched, message).toBe(false);
    }
  });
});
