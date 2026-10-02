/**
 * Native cloud vision — the production document-type predicate.
 *
 * REGRESSION FOR THE LIVE 3.79.8 FAILURE.
 *
 * `knowledge_base_documents.type` stores the app's COARSE KIND (`"image"`), not a
 * MIME (`image/jpeg`) — that is what the Rust upload writes and what the Rust
 * tests seed. The chat pre-filter and `resolveDocumentsForVision` both tested
 * `startsWith('image/')`, so EVERY selected Notebook image was silently dropped
 * from a native-vision turn: the provider received only the ingested caption /
 * OCR text, and answered about "a Pepsi wall display" without ever seeing the
 * pixels. The prior tests (and the 3.79.8 adversarial review) used a fixture of
 * `type: 'image/jpeg'`, which no production row holds — a vacuous fixture.
 *
 * These tests use the PRODUCTION value `type: 'image'` and then follow the
 * resolved bytes all the way into the real Gemini request body.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Two valid, distinct 2x2 PNGs (generated, not hand-typed) so equivalence is
// meaningful — OCR text can never satisfy these assertions.
const RED_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGO4Iyd3R06OAUIBACGmBGHH+C56AAAAAElFTkSuQmCC';
const BLUE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGOQk7sjJ3eHAUIBABu2BGHymh5UAAAAAElFTkSuQmCC';

const resolved = new Map<string, any>([
  [
    'doc-red',
    {
      status: 'ok',
      sourceId: 'doc-red',
      projectId: 'proj-x',
      knowledgeBaseId: 'kb-1',
      name: 'V02_BRUNAHURDIR_SUDUR_01.jpg',
      format: 'jpeg',
      width: 4000,
      height: 3000,
      bytes: 3884953,
      sha256: 'a'.repeat(64),
      ingestedVision: true,
      presentation: { format: 'jpeg', base64: RED_PNG, width: 1600, height: 1200, bytes: 123456 },
    },
  ],
  [
    'doc-blue',
    {
      status: 'ok',
      sourceId: 'doc-blue',
      projectId: 'proj-x',
      knowledgeBaseId: 'kb-1',
      name: 'V02_BRUNAHURDIR_NORDUR_01.jpg',
      format: 'png',
      width: 800,
      height: 600,
      bytes: 2222,
      sha256: 'b'.repeat(64),
      ingestedVision: false,
      presentation: { format: 'png', base64: BLUE_PNG, width: 800, height: 600, bytes: 2222 },
    },
  ],
]);

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'knowledgebase_resolve_visual_source') {
    const r = resolved.get(args.sourceId);
    if (r) return r;
    return { status: 'unavailable', code: 'missing_file', reason: 'gone' };
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (c: string, a: any) => invoke(c, a),
    listen: async () => () => {},
  },
}));

import { isImageDocument, resolveDocumentsForVision } from '../lib/visionInput';
import { geminiService } from '../lib/geminiService';
import { openRouterService } from '../lib/openRouterService';
import { useLogStore } from '../store/useLogStore';

beforeEach(() => {
  invoke.mockClear();
});

// ── The predicate itself ─────────────────────────────────────────────────────

describe('isImageDocument', () => {
  it('accepts the production coarse kind "image"', () => {
    expect(isImageDocument({ type: 'image' })).toBe(true);
    expect(isImageDocument({ type: 'IMAGE' })).toBe(true);
  });

  it('also accepts a real MIME for callers that hold one', () => {
    expect(isImageDocument({ type: 'image/jpeg' })).toBe(true);
    expect(isImageDocument({ type: 'image/png' })).toBe(true);
  });

  it('rejects text/PDF/spreadsheet kinds and empty values', () => {
    for (const type of ['pdf', 'word', 'excel', 'text/markdown', 'text/plain', 'markdown', '', null, undefined]) {
      expect(isImageDocument({ type } as any)).toBe(false);
    }
  });
});

// ── The resolver path, with the PRODUCTION type value ────────────────────────

describe('resolveDocumentsForVision with type:"image"', () => {
  it('resolves the selected image (this failed before the fix — images were empty)', async () => {
    const { images, skipped } = await resolveDocumentsForVision(
      [{ id: 'doc-red', name: 'V02_BRUNAHURDIR_SUDUR_01.jpg', type: 'image' }],
      'proj-x'
    );
    expect(skipped).toBe(0);
    expect(images).toHaveLength(1);
    expect(images[0].sourceId).toBe('doc-red');
    // The provider payload is a REAL image data URL, from the resolver.
    expect(images[0].dataUrl).toBe(`data:image/jpeg;base64,${RED_PNG}`);
    expect(invoke).toHaveBeenCalledWith(
      'knowledgebase_resolve_visual_source',
      expect.objectContaining({ sourceId: 'doc-red', projectId: 'proj-x', includePresentation: true })
    );
  });

  it('resolves only the image in a mixed selection; text/PDF are never resolved', async () => {
    const { images } = await resolveDocumentsForVision(
      [
        { id: 'doc-red', name: 'a.jpg', type: 'image' },
        { id: 'doc-pdf', name: 'spec.pdf', type: 'pdf' },
        { id: 'doc-md', name: 'notes.md', type: 'text/markdown' },
      ],
      'proj-x'
    );
    expect(images.map((i) => i.sourceId)).toEqual(['doc-red']);
    const called = invoke.mock.calls.map((c) => c[1]?.sourceId);
    expect(called).not.toContain('doc-pdf');
    expect(called).not.toContain('doc-md');
  });

  it('keeps two images distinct by source id, name and bytes', async () => {
    const { images } = await resolveDocumentsForVision(
      [
        { id: 'doc-red', name: 'sudur.jpg', type: 'image' },
        { id: 'doc-blue', name: 'nordur.png', type: 'image' },
      ],
      'proj-x'
    );
    expect(images.map((i) => i.sourceId)).toEqual(['doc-red', 'doc-blue']);
    expect(images[0].dataUrl).not.toBe(images[1].dataUrl);
  });

  it('does NOT substitute OCR/ingested text when the image cannot be resolved', async () => {
    // The doc row carries the vision caption in `content` (all the model used to
    // see). The resolver says the file is gone. The answer must be NO image —
    // never the text re-wrapped as pixels.
    const { images, skipped } = await resolveDocumentsForVision(
      [
        {
          id: 'doc-missing',
          name: 'V02_BRUNAHURDIR_SUDUR_01.jpg',
          type: 'image',
          content: 'An interior view of a warehouse featuring a large Pepsi-branded wall display.',
        } as any,
      ],
      'proj-x'
    );
    expect(images).toEqual([]);
    expect(skipped).toBe(1);
  });

  it('reports a PARTIAL image attachment — attached and skipped are both exact', async () => {
    // One resolvable image, one whose file is gone. The turn must attach the
    // first and COUNT the second; a partial attachment that looked complete is
    // how a model silently answers from only half the evidence.
    const { images, skipped } = await resolveDocumentsForVision(
      [
        { id: 'doc-red', name: 'sudur.jpg', type: 'image' },
        { id: 'doc-missing', name: 'nordur.jpg', type: 'image' },
      ],
      'proj-x'
    );
    expect(images.map((i) => i.sourceId)).toEqual(['doc-red']);
    expect(skipped).toBe(1);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('records the app-observed pixel facts for diagnostics (no bytes in the log)', async () => {
    const push = vi.spyOn(useLogStore.getState(), 'push');
    try {
      const { images } = await resolveDocumentsForVision(
        [{ id: 'doc-red', name: 'sudur.jpg', type: 'image' }],
        'proj-x'
      );
      const img = images[0];
      expect(img.format).toBe('jpeg');
      expect(img.width).toBe(4000);
      expect(img.height).toBe(3000);
      expect(img.bytes).toBe(3884953);
      expect(img.sha256).toBe('a'.repeat(64));
      expect(img.presentationBytes).toBe(123456);

      // The diagnostic log carries identity and shape only — never the pixels.
      const logged = JSON.stringify(push.mock.calls);
      expect(logged).toContain('doc-red');            // sourceId
      expect(logged).toContain('sudur.jpg');          // filename
      expect(logged).toContain('image/jpeg');         // MIME
      expect(logged).toContain('4000');               // width
      expect(logged).toContain('3000');               // height
      expect(logged).toContain('3884953');            // source bytes
      expect(logged).toContain('123456');             // presentation bytes
      expect(logged).toContain('a'.repeat(64));       // sha256
      expect(logged).not.toContain(RED_PNG);          // never the raw bytes
      expect(logged).not.toContain('base64');         // nor the payload field name
    } finally {
      push.mockRestore();
    }
  });
});

// ── Transport: the resolved bytes become Gemini inlineData ───────────────────

function sseResponse(frames: string[]): Response {
  const enc = new TextEncoder();
  const chunks = frames.map((f) => `data: ${f}\n\n`).map((t) => enc.encode(t));
  let i = 0;
  const body = {
    getReader: () => ({
      read: async () =>
        i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined },
      releaseLock: () => {},
    }),
  };
  return { ok: true, status: 200, body } as unknown as Response;
}

async function drain(gen: AsyncGenerator<string>): Promise<string> {
  let text = '';
  for await (const chunk of gen) text += chunk;
  return text;
}

/** OpenRouter's SSE stream terminates on `[DONE]`; Gemini's does not need one. */
function sseResponseOpenRouter(frames: string[]): Response {
  const enc = new TextEncoder();
  const chunks = [...frames.map((f) => `data: ${f}\n\n`), 'data: [DONE]\n\n'].map((t) =>
    enc.encode(t)
  );
  let i = 0;
  const body = {
    getReader: () => ({
      read: async () =>
        i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined },
      releaseLock: () => {},
    }),
  };
  return { ok: true, status: 200, body } as unknown as Response;
}

describe('the resolved image reaches the Gemini request as real pixels', () => {
  it('dataUrl from the resolver is byte-identical in contents[].parts[].inlineData', async () => {
    const { images } = await resolveDocumentsForVision(
      [{ id: 'doc-red', name: 'V02_BRUNAHURDIR_SUDUR_01.jpg', type: 'image' }],
      'proj-x'
    );
    const dataUrl = images[0].dataUrl;

    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: any) => {
        bodies.push({ url: String(url), body: JSON.parse(init.body) });
        return sseResponse([JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })]);
      })
    );
    try {
      geminiService.setApiKey('test-key');
      geminiService.setModel('gemini-3.1-flash-lite');
      await drain(
        geminiService.streamChat([{ role: 'user', content: 'Hvað sést á myndinni?' }], {
          images: [dataUrl],
        } as any)
      );
    } finally {
      vi.unstubAllGlobals();
    }

    const outbound = bodies.at(-1)!.body;
    const userTurn = outbound.contents[outbound.contents.length - 1];
    const inline = userTurn.parts.filter((p: any) => p.inlineData);
    expect(inline).toHaveLength(1);
    expect(inline[0].inlineData.mimeType).toBe('image/jpeg');
    // Round-trips to the exact presentation bytes the resolver produced.
    expect(inline[0].inlineData.data).toBe(RED_PNG);
    expect(Buffer.from(inline[0].inlineData.data, 'base64').toString('base64')).toBe(RED_PNG);
    // The text question travels alongside the pixels; it is not a substitute.
    expect(userTurn.parts.some((p: any) => p.text === 'Hvað sést á myndinni?')).toBe(true);
  });
});

describe('the resolved image reaches the OpenRouter request as real pixels', () => {
  it('dataUrl from the resolver is byte-identical in messages[].content[].image_url.url', async () => {
    const { images } = await resolveDocumentsForVision(
      [{ id: 'doc-red', name: 'V02_BRUNAHURDIR_SUDUR_01.jpg', type: 'image' }],
      'proj-x'
    );
    const dataUrl = images[0].dataUrl;

    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: any) => {
        bodies.push({ url: String(url), body: JSON.parse(init.body) });
        return sseResponseOpenRouter([
          JSON.stringify({ choices: [{ delta: { content: 'ok' } }] }),
        ]);
      })
    );
    try {
      openRouterService.setApiKey('sk-or-v1-test');
      await drain(
        openRouterService.streamChat([{ role: 'user', content: 'Hvað sést á myndinni?' }], {
          images: [dataUrl],
        } as any)
      );
    } finally {
      vi.unstubAllGlobals();
    }

    const outbound = bodies.at(-1)!.body;
    const lastMessage = outbound.messages[outbound.messages.length - 1];
    const imageParts = lastMessage.content.filter((p: any) => p.type === 'image_url');
    expect(imageParts).toHaveLength(1);
    // The exact presentation data URL the resolver produced — not the OCR text,
    // not the filename, not a re-encoded surrogate.
    expect(imageParts[0].image_url.url).toBe(dataUrl);
    expect(imageParts[0].image_url.url).toBe(`data:image/jpeg;base64,${RED_PNG}`);
    // The text question travels alongside the pixels; it is not a substitute.
    expect(lastMessage.content.some((p: any) => p.type === 'text' && p.text === 'Hvað sést á myndinni?')).toBe(true);
  });
});

// ── Shape guard: the stale predicate may not return ──────────────────────────

describe('the chat pre-filter uses the shared predicate', () => {
  it('EnhancedChatPanel no longer hand-rolls startsWith("image/") on document.type', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../components/notebook/EnhancedChatPanel.tsx'),
      'utf8'
    );
    expect(src).toContain('isImageDocument(d)');
    expect(src).not.toMatch(/String\(d\.type[^\n]*startsWith\('image\/'\)/);
    expect(src).not.toMatch(/\.type\s*\|\|\s*''\)\.toLowerCase\(\)\.startsWith\('image\/'\)/);
  });

  it('EnhancedChatPanel surfaces a partial attachment (skipped > 0) instead of swallowing it', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../components/notebook/EnhancedChatPanel.tsx'),
      'utf8'
    );
    expect(src).toMatch(/resolvedVision\.skipped\s*>\s*0/);
    expect(src).toMatch(/could not be attached to this vision turn/);
    // A resolution failure must also reach the log, never vanish in a bare catch.
    expect(src).toMatch(/Native vision resolution failed/);
  });
});
