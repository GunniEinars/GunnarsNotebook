/**
 * Deterministic cross-source contradiction detection.
 *
 * These cases are the contract: the detector reports the SAME proposition
 * asserted and negated in two different documents, and it refuses to call
 * anything else a contradiction. A wrong "conflict" on a contract document is
 * worse than saying that none was established.
 */
import { describe, it, expect } from 'vitest';
import {
  describeContradiction,
  detectSourceContradictions,
  propositionOf,
  splitSentences,
  tokenize,
} from '../lib/jarvis/contradictions';
import type { JarvisSource } from '../lib/jarvis/types';

function doc(id: string, text: string, label = `Document ${id}`): JarvisSource {
  return { id, label, kind: 'document', projectId: 'p-1', text };
}

const SUBJECT = 'Burðarveggur við lyftugryfju';
const PROPERTY = 'viðbótarstyrkingu';
const TIME = 'fyrir steypu 12. nóvember 2026';

describe('deterministic contradiction detection', () => {
  it('reports the same proposition asserted and negated in two sources, with both quotes', () => {
    const a = doc('doc-a', `${SUBJECT} þarf ${PROPERTY} ${TIME}.`);
    const b = doc('doc-b', `${SUBJECT} þarf ekki ${PROPERTY} ${TIME}.`);
    const entries = detectSourceContradictions([a, b]);
    expect(entries).toHaveLength(1);
    expect(entries[0].basis).toBe('negated-proposition');
    expect(entries[0].a.sourceId).toBe('doc-a');
    expect(entries[0].b.sourceId).toBe('doc-b');
    // Verbatim, not a summary.
    expect(entries[0].a.quote).toBe(a.text);
    expect(entries[0].b.quote).toBe(b.text);
    const line = describeContradiction(entries[0]);
    expect(line).toContain(a.text!);
    expect(line).toContain(b.text!);
  });

  it('keeps a date with its sentence, so the shared time survives', () => {
    expect(splitSentences('Þarf styrkingu 12. nóvember 2026. Næsta setning.')).toEqual([
      'Þarf styrkingu 12. nóvember 2026.',
      'Næsta setning.',
    ]);
    expect(splitSentences('C30/37 steypa. Ekki breyta.')).toEqual(['C30/37 steypa.', 'Ekki breyta.']);
  });

  it('does NOT treat a different date or amount as a contradiction', () => {
    const a = doc('doc-a', `${SUBJECT} þarf ${PROPERTY} fyrir steypu 12. nóvember 2026.`);
    const b = doc('doc-b', `${SUBJECT} þarf ekki ${PROPERTY} fyrir steypu 20. nóvember 2026.`);
    expect(detectSourceContradictions([a, b])).toEqual([]);
  });

  it('does NOT treat a rewording as a contradiction', () => {
    const a = doc('doc-a', 'Burðarveggurinn krefst viðbótarstyrkingar fyrir steypu.');
    const b = doc('doc-b', 'Enga viðbótarstyrkingu þarf fyrir steypuna.');
    expect(detectSourceContradictions([a, b])).toEqual([]);
  });

  it('does NOT report when both sides are negated', () => {
    const a = doc('doc-a', `${SUBJECT} þarf ekki ${PROPERTY} ${TIME}.`);
    const b = doc('doc-b', `${SUBJECT} þarf ekki heldur ${PROPERTY} ${TIME}.`);
    expect(detectSourceContradictions([a, b])).toEqual([]);
  });

  it('does NOT compare a source with itself', () => {
    const a = doc('doc-a', `${SUBJECT} þarf ${PROPERTY} ${TIME}. ${SUBJECT} þarf ekki ${PROPERTY} ${TIME}.`);
    expect(detectSourceContradictions([a])).toEqual([]);
    expect(detectSourceContradictions([a, a])).toEqual([]);
  });

  it('ignores register rows — this rule is about documents', () => {
    const task: JarvisSource = {
      id: 'task-1',
      label: 'Task: Steypa',
      kind: 'task',
      text: `${SUBJECT} þarf ${PROPERTY} ${TIME}.`,
    };
    const task2: JarvisSource = {
      id: 'task-2',
      label: 'Task: Steypa 2',
      kind: 'task',
      text: `${SUBJECT} þarf ekki ${PROPERTY} ${TIME}.`,
    };
    expect(detectSourceContradictions([task, task2])).toEqual([]);
  });

  it('ignores an unread document', () => {
    const a = doc('doc-a', `${SUBJECT} þarf ${PROPERTY} ${TIME}.`);
    const b: JarvisSource = {
      id: 'doc-b',
      label: 'Document B',
      kind: 'document',
      unread: true,
      text: `${SUBJECT} þarf ekki ${PROPERTY} ${TIME}.`,
    };
    expect(detectSourceContradictions([a, b])).toEqual([]);
  });

  it('drops stopwords and negation markers but keeps the predicate and numbers', () => {
    const p = propositionOf(`${SUBJECT} þarf ekki ${PROPERTY} ${TIME}.`);
    expect(p.negated).toBe(true);
    expect(p.content).toContain('viðbótarstyrkingu');
    expect(p.content).toContain('2026');
    expect(p.content).not.toContain('ekki');
    expect(tokenize('Steypa, C30/37 — 18%.')).toEqual(['steypa', 'c30', '37', '18']);
  });

  it('is deterministic and bounded', () => {
    const sources = Array.from({ length: 6 }, (_, i) =>
      doc(`doc-${i}`, `${SUBJECT} ${i % 2 === 0 ? 'þarf' : 'þarf ekki'} ${PROPERTY} fyrir steypu 12. nóvember 2026.`)
    );
    const first = detectSourceContradictions(sources);
    const second = detectSourceContradictions(sources);
    expect(second).toEqual(first);
    expect(first.length).toBeLessThanOrEqual(5);
    expect(first.every((entry) => entry.a.sourceId !== entry.b.sourceId)).toBe(true);
  });
});
