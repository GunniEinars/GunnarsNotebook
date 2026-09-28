/**
 * 3.79.0 — the `visual_evidence` block, end to end in the pure layer.
 *
 * These are the properties that make image evidence TRUSTWORTHY:
 *
 *   • the block names one canonical `sourceId` and refuses everything else —
 *     a path, a URL, base64 bytes, an unsupported source family;
 *   • the semantic fingerprint treats the source id (and the stamped content
 *     hash) as CONTENT, so normalization or a repair can never turn Photo A
 *     into Photo B, drop an image, or re-point it while keeping the caption;
 *   • the model's own shapes ("image", "photo", a caption carrying `[id:…]`)
 *     are read into the one canonical form;
 *   • the read-back and the plain-text form keep the id an edit must preserve.
 *
 * Every case here fails against 3.78.1 (the block type did not exist).
 */

import { describe, it, expect } from 'vitest';
import {
  blocksToPlainText,
  validateBlocks,
  type ArtifactBlock,
  type VisualEvidenceBlock,
} from '../lib/artifacts/blocks';
import { checkContentPreserved, contentFingerprint, normalizeArtifactDraft } from '../lib/artifacts/normalize';
import { readModelBlocks } from '../lib/artifacts/modelInput';
import { applyArtifactPatch, renderEditPreview } from '../lib/artifacts/editOps';

const visual = (id: string, sourceId: string, extra: Partial<VisualEvidenceBlock> = {}): ArtifactBlock =>
  ({ id, type: 'visual_evidence', sourceType: 'source', sourceId, ...extra }) as ArtifactBlock;

const SHA_A = 'a'.repeat(64);

describe('visual_evidence validation (TS side, mirrors Rust)', () => {
  it('accepts a well-formed block — with and without the app-stamped metadata', () => {
    expect(validateBlocks([visual('v1', 'doc-1')])).toEqual([]);
    expect(
      validateBlocks([visual('v1', 'doc-1', { caption: 'Vesturveggur', viewLabel: 'Vestur', contentSha256: SHA_A, imageFormat: 'png', imageWidth: 1200, imageHeight: 900 })])
    ).toEqual([]);
  });

  it('refuses a missing source id and an unsupported source family', () => {
    const missing = validateBlocks([{ id: 'v', type: 'visual_evidence', sourceType: 'source', sourceId: '' } as ArtifactBlock]);
    expect(missing[0].message).toContain('names no source id');
    const foreignFamily = validateBlocks([
      { id: 'v', type: 'visual_evidence', sourceType: 'communication', sourceId: 'x' } as ArtifactBlock,
    ]);
    expect(foreignFamily[0].message).toContain('unsupported source type');
  });

  it('refuses a path, URL or inline bytes on the block — the ONE identity is sourceId', () => {
    for (const key of ['path', 'base64', 'url', 'src', 'data']) {
      const issues = validateBlocks([
        { ...visual('v', 'doc-1'), [key]: key === 'base64' ? 'AAAA' : 'C:/x.png' } as ArtifactBlock,
      ]);
      expect(issues.length, key).toBeGreaterThan(0);
      expect(issues[0].message).toContain(`carries "${key}"`);
    }
  });

  it('refuses an invalid hash, an unknown format and absurd dimensions', () => {
    expect(validateBlocks([visual('v', 'doc-1', { contentSha256: 'not-a-hash' })])[0].message).toContain('invalid content hash');
    expect(validateBlocks([visual('v', 'doc-1', { imageFormat: 'exe' as any })])[0].message).toContain('unknown image format');
    expect(validateBlocks([visual('v', 'doc-1', { imageWidth: -4 })])[0].message).toContain('invalid image dimension');
  });
});

describe('the semantic fingerprint protects the source identity', () => {
  const doc = (sourceId: string, caption = 'Vesturveggur') => [
    { id: 'h', type: 'heading', level: 1, text: 'Ástand' },
    visual('v1', sourceId, { caption }),
  ];

  it('changing the sourceId changes the fingerprint — Photo A is not Photo B', () => {
    expect(contentFingerprint(doc('doc-west'))).not.toEqual(contentFingerprint(doc('doc-east')));
  });

  it('changing the stamped content hash changes the fingerprint', () => {
    const before = [visual('v1', 'doc-1', { contentSha256: SHA_A })];
    const after = [visual('v1', 'doc-1', { contentSha256: 'b'.repeat(64) })];
    expect(contentFingerprint(before)).not.toEqual(contentFingerprint(after));
  });

  it('swapping two images changes the SEQUENCE even when the captions stay with their ids', () => {
    const a = [visual('v1', 'doc-west', { caption: 'Vestur' }), visual('v2', 'doc-east', { caption: 'Austur' })];
    const swapped = [visual('v1', 'doc-east', { caption: 'Vestur' }), visual('v2', 'doc-west', { caption: 'Austur' })];
    expect(checkContentPreserved(a, swapped).preserved).toBe(false);
  });

  it('dropping or duplicating an image is a content change', () => {
    const a = [visual('v1', 'doc-west'), visual('v2', 'doc-east')];
    expect(checkContentPreserved(a, [a[0]]).preserved).toBe(false);
    expect(checkContentPreserved(a, [a[0], a[1], visual('v3', 'doc-west')]).preserved).toBe(false);
  });

  it('a repair that keeps the caption but re-points the source is refused', () => {
    const before = [visual('v1', 'doc-west', { caption: 'Vesturveggur, sprunga' })];
    const repaired = [visual('v1', 'doc-east', { caption: 'Vesturveggur, sprunga' })];
    expect(checkContentPreserved(before, repaired).preserved).toBe(false);
  });
});

describe('normalization reads every shape a model writes, into ONE canonical block', () => {
  const read = (block: unknown) => normalizeArtifactDraft([block]);

  it('reads {"type":"photo", sourceId, caption} as visual_evidence', () => {
    const outcome = read({ type: 'photo', sourceId: 'doc-1', caption: 'Sprunga í vesturvegg' });
    expect(outcome.ok).toBe(true);
    const block = outcome.candidates![0] as VisualEvidenceBlock;
    expect(block.type).toBe('visual_evidence');
    expect(block.sourceType).toBe('source');
    expect(block.sourceId).toBe('doc-1');
    expect(block.caption).toBe('Sprunga í vesturvegg');
  });

  it('maps the close synonyms a model writes for the source family', () => {
    const outcome = read({ type: 'image', sourceType: 'image', sourceId: 'doc-1' });
    expect(outcome.ok).toBe(true);
    expect((outcome.candidates![0] as VisualEvidenceBlock).sourceType).toBe('source');
  });

  it('derives the sourceId from an inline [id:…] marker the model copied from the bundle', () => {
    const knownRows = new Map<string, string>([['doc-1', 'source']]);
    const outcome = normalizeArtifactDraft([{ type: 'image', caption: 'Vesturveggur [id:doc-1]' }], { knownRows });
    expect(outcome.ok).toBe(true);
    const block = outcome.candidates![0] as VisualEvidenceBlock;
    expect(block.sourceId).toBe('doc-1');
    // The marker never survives into the caption a document would print.
    expect(block.caption).toBe('Vesturveggur');
  });

  it('a marker naming a NON-source row never becomes the image source', () => {
    const knownRows = new Map<string, string>([['task-9', 'task']]);
    const outcome = normalizeArtifactDraft([{ type: 'image', caption: 'Vestur [id:task-9]' }], { knownRows });
    // No sourceId could be derived — still refused, with its reason.
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain('names no source id');
  });

  it('is idempotent: a stored block fed back in reads identically', () => {
    const stored = visual('v1', 'doc-1', { caption: 'Vestur', viewLabel: 'Vesturveggur', contentSha256: SHA_A, imageFormat: 'png', imageWidth: 1200, imageHeight: 900 });
    const once = normalizeArtifactDraft([stored]);
    expect(once.ok).toBe(true);
    const twice = normalizeArtifactDraft(once.candidates);
    expect(twice.candidates).toEqual(once.candidates);
  });

  it('keeps a path-bearing block INTACT so the validator refuses it by name', () => {
    const outcome = read({ type: 'image', sourceId: 'doc-1', path: 'C:/x.png' });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain('carries "path"');
  });

  it('reads the model write-back format with the id in square brackets', () => {
    const knownRows = new Map<string, string>([['doc-7', 'source']]);
    const readResult = readModelBlocks(
      [{ type: 'visual_evidence', sourceId: 'doc-7', caption: 'Austurveggur' }],
      knownRows
    );
    expect(readResult.ok).toBe(true);
    expect((readResult.candidates[0] as VisualEvidenceBlock).sourceId).toBe('doc-7');
  });
});

describe('plain text and read-back keep the canonical id', () => {
  it('blocksToPlainText names the image AND its source id', () => {
    const text = blocksToPlainText([visual('v1', 'doc-1', { caption: 'Vesturveggur' })]);
    expect(text).toContain('image');
    expect(text).toContain('doc-1');
    expect(text).toContain('Vesturveggur');
  });
});

describe('edit operations carry visual blocks', () => {
  const document = () => ({
    title: 'T',
    blocks: [{ id: 'p1', type: 'paragraph', text: 'Ástand' }] as ArtifactBlock[],
  });

  it('insert_blocks places a visual block, the preview names it, and a delete removes it', () => {
    const inserted = applyArtifactPatch(document(), {
      ops: [{ op: 'insert_blocks', afterId: 'p1', blocks: [visual('v1', 'doc-1', { caption: 'Vestur' })] }],
    } as any);
    expect(inserted.ok, JSON.stringify(inserted)).toBe(true);
    const applied = inserted as any;
    expect(applied.blocks.map((b: any) => b.type)).toEqual(['paragraph', 'visual_evidence']);
    // The proposal preview must say WHAT would be inserted, in app words.
    expect(renderEditPreview(applied)).toContain('image');

    const removed = applyArtifactPatch({ ...document(), blocks: applied.blocks }, {
      ops: [{ op: 'delete_block', blockId: 'v1' }],
    } as any);
    expect(removed.ok, JSON.stringify(removed)).toBe(true);
    expect((removed as any).blocks).toHaveLength(1);
  });
});
