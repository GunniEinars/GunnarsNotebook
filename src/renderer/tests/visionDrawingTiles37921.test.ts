/**
 * v3.79.21 Blocker 1 — a large drawing is attached to a cloud vision turn as an
 * OVERVIEW plus high-resolution REGIONS, each carrying its source coordinates.
 *
 * This pins the renderer half of the pipeline: the resolver's tiles reach the
 * model in grid order, the overview comes first, every attachment keeps its
 * canonical sourceId, and the prompt distinguishes whole-source from region
 * findings. A future change that silently drops the regions (leaving only the
 * blurred overview) fails here.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = 'proj-mhus';

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'knowledgebase_resolve_visual_source') {
    return {
      status: 'ok',
      sourceId: args.sourceId,
      projectId: args.projectId,
      knowledgeBaseId: 'kb-1',
      name: 'A-101 plan.png',
      format: 'png',
      width: 4000,
      height: 3000,
      analysisWidth: 4000,
      analysisHeight: 3000,
      bytes: 900000,
      sha256: 'deadbeef',
      visualClass: 'drawing',
      tileCount: 2,
      presentation: { format: 'png', base64: 'OVERVIEW', width: 1600, height: 1200 },
      tiles: [
        {
          index: 0,
          x: 0,
          y: 0,
          width: 1400,
          height: 1500,
          cols: 3,
          rows: 2,
          sourceWidth: 4000,
          sourceHeight: 3000,
          encodedWidth: 1400,
          encodedHeight: 1500,
          format: 'png',
          bytes: 120000,
          base64: 'TILE0',
        },
        {
          index: 1,
          x: 1333,
          y: 0,
          width: 1400,
          height: 1500,
          cols: 3,
          rows: 2,
          sourceWidth: 4000,
          sourceHeight: 3000,
          encodedWidth: 1400,
          encodedHeight: 1500,
          format: 'png',
          bytes: 130000,
          base64: 'TILE1',
        },
      ],
    };
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (c: string, a: any) => invoke(c, a),
    listen: async () => () => {},
  },
}));

import { resolveDocumentsForVision, renderAttachedImagesForPrompt } from '../lib/visionInput';

beforeEach(() => {
  invoke.mockClear();
});

describe('drawing overview + regions', () => {
  it('attaches the overview first, then every region in grid order, same sourceId', async () => {
    const { images } = await resolveDocumentsForVision(
      [{ id: 'doc-plan', name: 'A-101 plan.png', type: 'image' }],
      PROJECT
    );
    expect(images.length).toBe(3);
    expect(images.map((i) => i.role)).toEqual(['overview', 'region', 'region']);
    expect(images.every((i) => i.sourceId === 'doc-plan')).toBe(true);
    // The overview is the whole source; the regions carry source coordinates.
    expect(images[0].region).toBeUndefined();
    expect(images[1].region).toMatchObject({ index: 0, x: 0, y: 0, sourceWidth: 4000, sourceHeight: 3000 });
    expect(images[2].region).toMatchObject({ index: 1, x: 1333, width: 1400 });
    expect(images[1].dataUrl).toContain('TILE0');
    expect(images[0].dataUrl).toContain('OVERVIEW');
    expect(images[0].visualClass).toBe('drawing');
  });

  it('marks the image whole when the resolver returns no tiles (a photograph)', async () => {
    const photoInvoke = vi.fn(async () => ({
      status: 'ok',
      sourceId: 'doc-photo',
      projectId: PROJECT,
      knowledgeBaseId: 'kb-1',
      name: 'IMG_1.jpg',
      format: 'jpeg',
      width: 4000,
      height: 3000,
      bytes: 800000,
      sha256: 'cafe',
      visualClass: 'photograph',
      tileCount: 0,
      presentation: { format: 'jpeg', base64: 'PHOTO', width: 1600, height: 1200 },
    }));
    invoke.mockImplementationOnce(photoInvoke as any);
    const { images } = await resolveDocumentsForVision(
      [{ id: 'doc-photo', name: 'IMG_1.jpg', type: 'image' }],
      PROJECT
    );
    expect(images.length).toBe(1);
    expect(images[0].role).toBe('whole');
  });

  it('the prompt names each region and its source coordinates', async () => {
    const { images } = await resolveDocumentsForVision(
      [{ id: 'doc-plan', name: 'A-101 plan.png', type: 'image' }],
      PROJECT
    );
    const text = renderAttachedImagesForPrompt(images);
    expect(text).toMatch(/OVERVIEW of the whole source/);
    expect(text).toMatch(/HIGH-RESOLUTION REGION x=1333 y=0/);
    expect(text).toMatch(/sourceId: doc-plan/);
    // The model is told to combine rather than treat the tiles as separate images.
    expect(text).toMatch(/SAME source/i);
  });
});
