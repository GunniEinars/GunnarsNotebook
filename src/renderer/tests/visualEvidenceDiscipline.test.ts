/**
 * 3.78.1 — the visual evidence contract the Notebook analysis path never had.
 *
 * Reported live: two photographs were synthesised (by the text model, from the
 * vision captions) into a demolition survey asserting service identities
 * ("cable ladder", "junction box", "process pipe"), structural role ("wall is
 * primary support", "shear wall") and treatment advice ("must be drained and
 * isolated"). The raw `qwen3-vl` output contained none of it — the reader was
 * disciplined; the synthesis layer had no contract at all.
 *
 * This suite pins the contract's clauses and its application decision. The
 * model's OUTPUT is proved by the live journey; what is deterministic here is
 * that the contract is stated, and only where a visual source is in play.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  hasVisualSource,
  isVisualSource,
  VISUAL_EVIDENCE_DISCIPLINE,
} from '../lib/vision/evidenceDiscipline';

describe('the discipline states each required distinction', () => {
  it('keeps observation, inference and required verification apart', () => {
    expect(VISUAL_EVIDENCE_DISCIPLINE).toContain('OBSERVATION');
    expect(VISUAL_EVIDENCE_DISCIPLINE).toContain('INFERENCE');
    expect(VISUAL_EVIDENCE_DISCIPLINE).toContain('REQUIRED VERIFICATION');
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/never as a fact/);
  });

  it('unknown stays unknown', () => {
    expect(VISUAL_EVIDENCE_DISCIPLINE).toContain('UNKNOWN — IDENTIFICATION REQUIRED');
    expect(VISUAL_EVIDENCE_DISCIPLINE).toContain('Óstaðfest — þarf að bera kennsl á');
  });

  it('proximity is not connectivity, and continuity needs evidence', () => {
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/Proximity is not connectivity/);
    expect(VISUAL_EVIDENCE_DISCIPLINE).toContain('POSSIBLE RELATIONSHIP — VERIFY ON SITE');
  });

  it('a wall is not declared structural from a photograph', () => {
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/Never state load-bearing, shear wall, primary support/);
  });

  it('service treatment advice is conditional on identifying the service', () => {
    expect(VISUAL_EVIDENCE_DISCIPLINE).toContain('drain, purge, isolate gas, de-energise');
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/stays conditional on identifying it first/);
  });

  it('incomplete coverage is not negative evidence', () => {
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/Incomplete coverage is not negative evidence/);
  });

  it('enumerates distinct items without splitting or double-counting', () => {
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/Enumerate visually distinct items/);
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/Never split one physical item/);
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/same physical item twice/);
  });

  it('attributes every observation to its source', () => {
    expect(VISUAL_EVIDENCE_DISCIPLINE).toMatch(/Attribute every observation to its source/);
  });
});

describe('the application decision is deterministic', () => {
  it('an image document is visual; a text document is not', () => {
    expect(isVisualSource({ type: 'image/png' })).toBe(true);
    expect(isVisualSource({ type: 'image' })).toBe(true);
    expect(isVisualSource({ type: 'application/pdf', metadata: { needsOcr: true } })).toBe(true);
    expect(isVisualSource({ type: 'application/pdf', metadata: { needsOcr: false } })).toBe(false);
    expect(isVisualSource({ type: 'text/markdown' })).toBe(false);
    expect(isVisualSource({})).toBe(false);
  });

  it('one visual source in the selection is enough', () => {
    expect(
      hasVisualSource([
        { type: 'text/markdown' },
        { type: 'image/jpeg', metadata: { size: 2210483 } },
      ])
    ).toBe(true);
    expect(hasVisualSource([{ type: 'text/markdown' }, { type: 'application/pdf' }])).toBe(false);
    expect(hasVisualSource([])).toBe(false);
  });
});

describe('the Notebook panel applies it exactly where the defect was proven', () => {
  const src = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'components', 'notebook', 'EnhancedChatPanel.tsx'),
    'utf8'
  );

  it('appends the discipline to an analysis turn over a visual source', () => {
    expect(src).toContain('hasVisualSource(selectedDocuments)');
    expect(src).toContain('VISUAL_EVIDENCE_DISCIPLINE');
  });

  it('and does not burden a text-only or plain-chat turn', () => {
    expect(src).toMatch(/hasSelectedDocuments && hasVisualSource\(selectedDocuments\) && queryIntent !== 'plain_chat'/);
  });

  it('passes the sources it showed, so the artifact can cite them', () => {
    expect(src).toContain('sourceDocuments: selectedDocuments.map((d) => ({ id: d.id, name: d.name, type: d.type }))');
    expect(src).toContain('documentsSelected: hasSelectedDocuments');
  });
});
