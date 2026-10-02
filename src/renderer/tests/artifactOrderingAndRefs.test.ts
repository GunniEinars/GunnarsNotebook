/**
 * Two live artifact defects, pinned deterministically.
 *
 * REPRO D — a multi-section append stored sections in REVERSE order. A model
 * expresses "add 1..6 at the end" as several `insert_blocks` ops that all name
 * the same anchor; each "insert immediately after the anchor" applied against the
 * same snapshot, so the app stored them LIFO. The application must preserve the
 * proposed order whatever representation the model chose.
 *
 * REPRO E — a reorder reached mutation as `No block with id "undefined" exists.`
 * A structural operation must address a REAL canonical block id: a heading name
 * or "section N" resolves against the current snapshot, and an undefined / null /
 * empty / ambiguous reference is refused BEFORE mutation.
 */

import { describe, it, expect } from 'vitest';
import { type ArtifactDocument } from '../lib/artifacts/blocks';
import { applyArtifactPatch, assessEditSize, renderEditPreview } from '../lib/artifacts/editOps';
import { normalizeModelOps } from '../lib/artifacts/modelInput';

const doc = (): ArtifactDocument => ({
  title: 'Execution Plan',
  artifactType: 'execution_plan',
  blocks: [
    { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
    { id: 'p1', type: 'paragraph', text: 'Áður en byrjað er.' },
    { id: 'h2', type: 'heading', level: 1, text: 'Niðurrif' },
    { id: 'p2', type: 'paragraph', text: 'Fjarlægja gamla lögn.' },
    { id: 'h3', type: 'heading', level: 1, text: 'Hindranir fyrir framkvæmd' },
  ],
});

const paragraph = (id: string, text: string) => ({ id, type: 'paragraph' as const, text });

describe('REPRO D — a multi-op append preserves proposed order', () => {
  it('two insert_blocks ops on the SAME anchor store in proposal order', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [
        { op: 'insert_blocks', afterId: 'h3', blocks: [paragraph('n1', 'Fyrsti')] },
        { op: 'insert_blocks', afterId: 'h3', blocks: [paragraph('n2', 'Annar')] },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.blocks.map((b) => b.id)).toEqual(['h1', 'p1', 'h2', 'p2', 'h3', 'n1', 'n2']);
  });

  it('15 ordered ops on one anchor store 1..15, never reversed', () => {
    const ops = Array.from({ length: 15 }, (_, i) => ({
      op: 'insert_blocks' as const,
      afterId: 'h3',
      blocks: [paragraph(`n${i + 1}`, `Section ${i + 1}`)],
    }));
    const res = applyArtifactPatch(doc(), { ops });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const tail = res.blocks.slice(5).map((b) => b.id);
    expect(tail).toEqual(Array.from({ length: 15 }, (_, i) => `n${i + 1}`));
  });

  it('one insert with 15 blocks preserves their array order', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [
        {
          op: 'insert_blocks',
          afterId: 'p2',
          blocks: Array.from({ length: 15 }, (_, i) => paragraph(`m${i + 1}`, `Block ${i + 1}`)),
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const idx = res.blocks.findIndex((b) => b.id === 'p2');
    expect(res.blocks.slice(idx + 1, idx + 16).map((b) => b.id)).toEqual(
      Array.from({ length: 15 }, (_, i) => `m${i + 1}`)
    );
  });

  it('insertion after a middle block chains, preserving order', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [
        { op: 'insert_blocks', afterId: 'p1', blocks: [paragraph('a', 'A')] },
        { op: 'insert_blocks', afterId: 'p1', blocks: [paragraph('b', 'B')] },
        { op: 'insert_blocks', afterId: 'p1', blocks: [paragraph('c', 'C')] },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.blocks.map((b) => b.id)).toEqual(['h1', 'p1', 'a', 'b', 'c', 'h2', 'p2', 'h3']);
  });
});

describe('REPRO E — a structural move resolves real canonical ids', () => {
  const moveByHeading = (raw: unknown) => normalizeModelOps(raw, new Map(), doc().blocks);

  it('resolves an exact heading name to its block id', () => {
    const read = moveByHeading([{ op: 'move', blockId: 'Hindranir fyrir framkvæmd', beforeId: 'h1' }]);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.ops[0]).toMatchObject({ op: 'move_block', blockId: 'h3', beforeId: 'h1' });
  });

  it('resolves "section 3" / "kafli 3" to the third heading', () => {
    const read = moveByHeading([{ op: 'move', blockId: 'section 3', beforeId: 'h1' }]);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect((read.ops[0] as any).blockId).toBe('h3');
  });

  it('refuses an undefined reference BEFORE mutation (never "undefined")', () => {
    const read = moveByHeading([{ op: 'move', afterId: 'h3' }]);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.message).toMatch(/did not name which block/i);
    expect(read.message).not.toMatch(/undefined/);
    expect(read.message).toMatch(/Nothing was changed\./);
  });

  it('refuses an ambiguous duplicate heading rather than guessing', () => {
    const blocks = [
      { id: 'ha', type: 'heading' as const, level: 1, text: 'Kafli' },
      { id: 'hb', type: 'heading' as const, level: 1, text: 'kafli' },
    ];
    const read = normalizeModelOps([{ op: 'move', blockId: 'Kafli', beforeId: 'ha' }], new Map(), blocks);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.message).toMatch(/more than one block matches/i);
  });

  it('refuses a name that matches nothing', () => {
    const read = moveByHeading([{ op: 'move', blockId: 'Óþekktur kafli', beforeId: 'h1' }]);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.message).toMatch(/no block in the document matches/i);
  });

  it('leaves a stale id for the applier to report verbatim', () => {
    const read = moveByHeading([{ op: 'move', blockId: 'blk_does_not_exist', beforeId: 'h1' }]);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const applied = applyArtifactPatch(doc(), { ops: read.ops });
    expect(applied.ok).toBe(false);
    if (applied.ok) return;
    expect(applied.error).toContain('No block with id "blk_does_not_exist" exists.');
  });

  it('a 15-block append is previewed with its real count (approval honesty)', () => {
    const patch = {
      ops: [
        {
          op: 'insert_blocks' as const,
          afterId: 'h3',
          blocks: Array.from({ length: 15 }, (_, i) => paragraph(`n${i + 1}`, `Block ${i + 1}`)),
        },
      ],
    };
    const applied = applyArtifactPatch(doc(), patch);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const size = assessEditSize(doc().blocks, patch, applied);
    expect(size.large).toBe(true);
    expect(size.counts.inserted).toBe(15);
    expect(renderEditPreview(applied)).toContain('15 block');
  });

  it('moving several blocks after one anchor preserves order', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [
        { op: 'move_block', blockId: 'p2', afterId: 'h1' },
        { op: 'move_block', blockId: 'h2', afterId: 'h1' },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.blocks.map((b) => b.id)).toEqual(['h1', 'p2', 'h2', 'p1', 'h3']);
  });
});
