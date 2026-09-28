/**
 * 3.79.0 — the workspace renders visual evidence HONESTLY.
 *
 * Four UI properties the executor tests cannot see:
 *
 *   • the actual image renders (a data URL from the canonical resolver), with
 *     its caption and view label — and never a raw path or base64 as text;
 *   • an unavailable source shows the honest unavailable state, not a spinner
 *     and never a different picture;
 *   • a changed source is not displayed as the historical evidence;
 *   • a wide table scrolls horizontally (the pilot's truncated tables) — the
 *     wrapper carries the scroll contract instead of `overflow-hidden`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGM4oaEBRwzEcQDRQxGBSNLB6wAAAABJRU5ErkJggg==';
const SHA_WEST = 'a'.repeat(64);

let resolution: any = null;
let blocks: any[] = [];

const detail = () => ({
  summary: {
    id: 'art-v',
    projectId: 'p1',
    title: 'Ástandsskoðun',
    artifactType: 'freeform_professional',
    status: 'draft',
    currentRevisionId: 'rev1',
    currentRevisionNumber: 1,
    lastPublicationLabel: '',
    updatedAt: 1,
  },
  revision: {
    id: 'rev1',
    artifactId: 'art-v',
    revisionNumber: 1,
    title: 'Ástandsskoðun',
    blocks,
    sourceManifest: [],
    changeSummary: 'Initial version',
    createdAt: 1,
  },
  publications: [],
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      switch (command) {
        case 'artifact_list':
          return [detail().summary];
        case 'artifact_get':
          return detail();
        case 'knowledgebase_document_scope':
          return { found: true, knowledgeBaseId: 'kb1', projectIds: ['p1'], name: 'wall-west.png' };
        case 'knowledgebase_resolve_visual_source':
          return resolution;
        default:
          return null;
      }
    },
    listen: async () => () => {},
  },
}));

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { ArtifactWorkspace } from '../components/artifacts/ArtifactWorkspace';

const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};

describe('ArtifactWorkspace visual evidence', () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = async () => {
    await act(async () => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(ArtifactWorkspace, { projectId: 'p1', initialArtifactId: 'art-v' })
        )
      );
    });
    await flush();
  };

  beforeEach(() => {
    blocks = [
      { id: 'h1', type: 'heading', level: 1, text: 'Ástand' },
      { id: 'v1', type: 'visual_evidence', sourceType: 'source', sourceId: 'doc-west', caption: 'Sprunga í vesturvegg', viewLabel: 'Vestur', contentSha256: SHA_WEST, imageFormat: 'png', imageWidth: 4, imageHeight: 4 },
      {
        id: 't1',
        type: 'table',
        columns: ['Atriði', 'Lýsing', 'Aðgerð', 'Ábyrgð', 'Staða', 'Frestur'],
        rows: [{ id: 'r1', cells: ['1', 'Sprunga', 'Þétta', 'Jón', 'Opið', '15.10.2026'] }],
      },
    ];
    resolution = {
      status: 'ok',
      sourceId: 'doc-west',
      projectId: 'p1',
      knowledgeBaseId: 'kb1',
      name: 'wall-west.png',
      format: 'png',
      width: 4,
      height: 4,
      bytes: 100,
      sha256: SHA_WEST,
      ingestedVision: true,
      visionModel: 'qwen3-vl:4b-instruct',
      presentation: { base64: PNG, format: 'png', width: 4, height: 4, bytes: 100 },
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders the actual image with caption and label — never a path or base64 text', async () => {
    await render();
    const img = container.querySelector('[data-testid="artifact-visual-image"]') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.src.startsWith('data:image/png;base64,')).toBe(true);
    expect(container.querySelector('[data-testid="artifact-visual-evidence"]')?.getAttribute('data-visual-state')).toBe('ok');
    const label = container.querySelector('[data-testid="artifact-visual-view-label"]') as HTMLInputElement;
    const caption = container.querySelector('[data-testid="artifact-visual-caption"]') as HTMLInputElement;
    expect(label.value).toBe('Vestur');
    expect(caption.value).toBe('Sprunga í vesturvegg');
    // No raw path, no raw base64 in the visible text.
    expect(container.textContent ?? '').not.toMatch(/C:\\|iVBOR/);
  });

  it('shows the honest unavailable state — not a spinner, not another image', async () => {
    resolution = { status: 'unavailable', code: 'missing_file', reason: 'The original image file is no longer where it was uploaded from.' };
    await render();
    expect(container.querySelector('[data-testid="artifact-visual-image"]')).toBeNull();
    expect(container.querySelector('[data-testid="artifact-visual-unavailable"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="artifact-visual-evidence"]')?.getAttribute('data-visual-state')).toBe('unavailable');
  });

  it('a changed source is not displayed as historical evidence', async () => {
    resolution = { ...resolution, sha256: 'c'.repeat(64) };
    await render();
    expect(container.querySelector('[data-testid="artifact-visual-image"]')).toBeNull();
    expect(container.querySelector('[data-testid="artifact-visual-evidence"]')?.getAttribute('data-visual-state')).toBe('changed');
  });

  it('a wide table scrolls horizontally and is no longer clipped', async () => {
    await render();
    const wrapper = container.querySelector('[data-testid="artifact-table-scroll"]') as HTMLElement;
    expect(wrapper).toBeTruthy();
    expect(wrapper.className).toContain('overflow-x-auto');
    expect(wrapper.className).not.toContain('overflow-hidden');
    const table = wrapper.querySelector('table') as HTMLElement;
    expect(table.className).toContain('min-w-full');
    const cells = table.querySelectorAll('td');
    // Six data columns plus the row's own action cell.
    expect(cells.length).toBeGreaterThanOrEqual(6);
    for (const cell of Array.from(cells).slice(0, 6)) {
      expect(cell.className).toContain('min-w-[8rem]');
    }
  });
});
