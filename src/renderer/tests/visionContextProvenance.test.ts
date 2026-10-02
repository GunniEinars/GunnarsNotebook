/**
 * Cloud native vision context carries APPLICATION-owned identity.
 *
 * Every selected image resolved for a cloud vision turn keeps its canonical
 * document id, its file name, its MIME type and the project it belongs to. Two
 * images remain distinguishable, the project selected in the Project Library is
 * the project the resolver authorizes against (so context follows the selection),
 * and a filename is only ever a label — never the source identity.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT_B = 'proj-b';
let resolveArgs: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'knowledgebase_resolve_visual_source') {
    resolveArgs.push(args);
    if (args.sourceId === 'doc-missing') {
      return { status: 'unavailable', code: 'unreadable', reason: 'gone' };
    }
    const isPng = args.sourceId === 'doc-b';
    return {
      status: 'ok',
      sourceId: args.sourceId,
      projectId: args.projectId,
      knowledgeBaseId: 'kb-1',
      name: isPng ? 'nordur-06.png' : 'nordur-05.jpg',
      format: isPng ? 'png' : 'jpeg',
      width: 1200,
      height: 800,
      bytes: 1234,
      sha256: 'abc',
      presentation: { format: isPng ? 'png' : 'jpeg', base64: isPng ? 'BBBB' : 'AAAA' },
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
  resolveArgs = [];
  invoke.mockClear();
});

describe('resolveDocumentsForVision', () => {
  it('resolves two images with distinct ids, names and payloads, against the selected project', async () => {
    const { images, skipped } = await resolveDocumentsForVision(
      [
        { id: 'doc-a', name: 'nordur-05.jpg', type: 'image/jpeg' },
        { id: 'doc-b', name: 'nordur-06.png', type: 'image/png' },
        { id: 'doc-text', name: 'notes.md', type: 'text/markdown' },
      ],
      PROJECT_B
    );
    expect(skipped).toBe(0);
    expect(images.map((i) => i.sourceId)).toEqual(['doc-a', 'doc-b']);
    expect(images.map((i) => i.name)).toEqual(['nordur-05.jpg', 'nordur-06.png']);
    expect(images[0].dataUrl).not.toBe(images[1].dataUrl);
    // Every resolution runs against the SELECTED project, so the image context
    // follows the Project Library selector with no second authority path.
    expect(resolveArgs.every((a) => a.projectId === PROJECT_B)).toBe(true);
    expect(resolveArgs.every((a) => a.includePresentation === true)).toBe(true);
  });

  it('counts an unresolvable image instead of silently substituting it', async () => {
    const { images, skipped } = await resolveDocumentsForVision(
      [
        { id: 'doc-a', name: 'nordur-05.jpg', type: 'image/jpeg' },
        { id: 'doc-missing', name: 'gone.jpg', type: 'image/jpeg' },
      ],
      PROJECT_B
    );
    expect(images.map((i) => i.sourceId)).toEqual(['doc-a']);
    expect(skipped).toBe(1);
  });

  it('resolves nothing without a project (no authorization to invent)', async () => {
    const { images, skipped } = await resolveDocumentsForVision(
      [{ id: 'doc-a', name: 'nordur-05.jpg', type: 'image/jpeg' }],
      ''
    );
    expect(images).toEqual([]);
    expect(skipped).toBe(1);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('renderAttachedImagesForPrompt', () => {
  it('names both files and source ids so the model can stay grounded', () => {
    const text = renderAttachedImagesForPrompt([
      { sourceId: 'doc-a', name: 'nordur-05.jpg', mime: 'image/jpeg', dataUrl: 'data:,x' },
      { sourceId: 'doc-b', name: 'nordur-06.png', mime: 'image/png', dataUrl: 'data:,y' },
    ]);
    expect(text).toContain('nordur-05.jpg');
    expect(text).toContain('doc-a');
    expect(text).toContain('nordur-06.png');
    expect(text).toContain('doc-b');
    expect(text).toMatch(/pixels/i);
  });

  it('adds nothing when there are no images', () => {
    expect(renderAttachedImagesForPrompt([])).toBe('');
  });
});
