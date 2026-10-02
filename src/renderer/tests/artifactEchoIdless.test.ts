/**
 * REPRO C — a legitimate append that arrives as a WHOLE-DOCUMENT echo WITHOUT
 * the `[id]` markers must be converted deterministically, not handed to the one
 * bounded repair (which would then be refused for changing content, producing
 * "converting the structure would have altered the text").
 *
 * The conversion is only ever ADDITIVE: it fires when the payload is longer than
 * the document and its leading blocks are content-identical, in order. Anything
 * else stays on the existing readers/repair path.
 */

import { describe, it, expect } from 'vitest';
import { type ArtifactBlock } from '../lib/artifacts/blocks';
import { applyArtifactPatch } from '../lib/artifacts/editOps';
import { wholeDocumentEchoToOps } from '../lib/artifacts/modelInput';

const existing: ArtifactBlock[] = [
  { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
  { id: 'p1', type: 'paragraph', text: 'Áður en byrjað er.' },
];

const para = (text: string) => ({ type: 'paragraph', text });

describe('an id-less whole-document append converts deterministically', () => {
  it('converts document + new sections into ONE ordered insert at the end', () => {
    const echo = [
      { type: 'heading', level: 1, text: 'Undirbúningur' },
      para('Áður en byrjað er.'),
      { type: 'heading', level: 1, text: 'Niðurrif' },
      para('Fjarlægja gamla lögn.'),
      { type: 'heading', level: 1, text: 'Uppsetning' },
      para('Setja nýja lögn.'),
    ];
    const res = wholeDocumentEchoToOps(echo, existing);
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) return;
    expect(res.ops).toHaveLength(1);
    const op: any = res.ops[0];
    expect(op.op).toBe('insert_blocks');
    expect(op.afterId).toBe('p1');
    expect(op.blocks.map((b: any) => b.text)).toEqual(['Niðurrif', 'Fjarlægja gamla lögn.', 'Uppsetning', 'Setja nýja lögn.']);

    // The applied document keeps the existing blocks verbatim and appends in order.
    const applied = applyArtifactPatch(
      { title: 'T', artifactType: 'execution_plan', blocks: existing },
      { ops: res.ops }
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.blocks[0]).toMatchObject({ id: 'h1', text: 'Undirbúningur' });
    expect(applied.blocks[1]).toMatchObject({ id: 'p1', text: 'Áður en byrjað er.' });
    expect(applied.blocks.slice(2).map((b: any) => b.text)).toEqual([
      'Niðurrif',
      'Fjarlægja gamla lögn.',
      'Uppsetning',
      'Setja nýja lögn.',
    ]);
  });

  it('does NOT convert when a leading block changed (a real edit, not an echo)', () => {
    const echo = [
      { type: 'heading', level: 1, text: 'Undirbúningur' },
      para('BREYTT efni.'),
      para('Nýtt.'),
    ];
    expect(wholeDocumentEchoToOps(echo, existing)).toBeNull();
  });

  it('does NOT convert a payload no longer than the document', () => {
    expect(wholeDocumentEchoToOps([para('Nýtt.')], existing)).toBeNull();
  });
});
