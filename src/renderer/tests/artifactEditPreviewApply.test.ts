/**
 * ATLAS 3.76.1 — preview-applied sourceManifest, Part B: the Apply CONTROL.
 *
 * Part A (`artifactPreviewManifest.test.ts`) proves the executor puts the
 * proposed revision's provenance on the preview. This drives the REAL
 * `ArtifactEditPreview` card — the control the user clicks — and proves the
 * manifest reaches `artifactService.revise`:
 *
 *   • present  → forwarded, so the revision records the sources the edit added;
 *   • absent   → NOT forwarded (previews persisted before 3.76.1 keep the
 *                carry-forward behaviour instead of writing `[]`);
 *   • empty []  → forwarded as [], so genuinely unsourced work stays unsourced.
 *
 * The restart/deep-equal half is native (`.e2e-tauri/artifact-journey.mjs` 5b).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_preview_manifest';

const ATTACHMENT_ENTRY = {
  sourceType: 'communication',
  sourceId: 'comm-e2e-1',
  label: 'Structural-note.pdf',
  at: 1758900000000,
  attachment: { attachmentIndex: 0, fileName: 'Structural-note.pdf', format: 'pdf', contentSha256: 'a'.repeat(64) },
};
const GROUNDING_ENTRY = { sourceType: 'task', sourceId: 'task-grounded-1', label: 'Staðfesta steypu', at: 1758900000000 };

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  revise: vi.fn(),
  blockMutation: vi.fn(async () => null),
}));

vi.mock('../lib/artifacts/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/artifacts/service')>();
  return {
    ...actual,
    artifactService: {
      ...actual.artifactService,
      getDocument: mocks.getDocument,
      revise: mocks.revise,
    },
  };
});
vi.mock('../lib/projectAuthority', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/projectAuthority')>();
  return { ...actual, blockMutationForProjectId: mocks.blockMutation };
});

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { ArtifactEditPreview, type ArtifactEditPreviewData } from '../components/artifacts/ArtifactEditPreview';

const BLOCKS = [
  { id: 'p1', type: 'paragraph', text: 'Fyrri.' },
  { id: 'p2', type: 'paragraph', text: 'Seinni.' },
];

const previewData = (overrides: Partial<ArtifactEditPreviewData> = {}): ArtifactEditPreviewData => ({
  artifactId: ARTIFACT,
  artifactTitle: 'Framkvæmdaáætlun',
  baseRevisionId: 'rev_1',
  summary: 'Endurskrifa málsgrein',
  reason: 'touches more than half the document',
  counts: { inserted: 0, replaced: 1, deleted: 0, moved: 0, linked: 0, totalBlocksAfter: 2 },
  ops: [{ op: 'replace_block', blockId: 'p1', block: { id: 'p1', type: 'paragraph', text: 'Nýr texti.' } } as any],
  ...overrides,
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  mocks.revise.mockReset();
  mocks.blockMutation.mockReset();
  mocks.blockMutation.mockResolvedValue(null);
  mocks.getDocument.mockReset();
  mocks.getDocument.mockResolvedValue({
    detail: {
      summary: {
        id: ARTIFACT,
        projectId: PROJECT,
        title: 'Framkvæmdaáætlun',
        artifactType: 'execution_plan',
        status: 'draft',
        currentRevisionNumber: 1,
        currentRevisionId: 'rev_1',
        lastPublicationLabel: '',
      },
      revision: {
        id: 'rev_1',
        artifactId: ARTIFACT,
        revisionNumber: 1,
        title: 'Framkvæmdaáætlun',
        blocks: BLOCKS,
        changeSummary: '',
        sourceManifest: [],
      },
      publications: [],
    },
    document: { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: BLOCKS },
  });
  mocks.revise.mockResolvedValue({ summary: { currentRevisionNumber: 2 } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  if (container) document.body.removeChild(container);
  root = null;
  container = null;
});

async function renderAndApply(preview: ArtifactEditPreviewData) {
  await act(async () => {
    root!.render(createElement(ToastProvider, null, createElement(ArtifactEditPreview, { preview })));
  });
  const button = container!.querySelector('[data-testid="artifact-preview-apply"]') as HTMLButtonElement;
  expect(button).toBeTruthy();
  await act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('the Apply control forwards the proposal’s provenance to the revision', () => {
  it('a preview carrying a manifest revises WITH that manifest', async () => {
    await renderAndApply(previewData({ sourceManifest: [ATTACHMENT_ENTRY, GROUNDING_ENTRY] as any }));
    expect(mocks.revise).toHaveBeenCalledTimes(1);
    const arg = mocks.revise.mock.calls[0][0];
    expect(arg.sourceManifest).toEqual([ATTACHMENT_ENTRY, GROUNDING_ENTRY]);
    expect(arg.baseRevisionId).toBe('rev_1');
  });

  it('a preview persisted BEFORE 3.76.1 (no field) forwards nothing — carry-forward stays', async () => {
    await renderAndApply(previewData());
    expect(mocks.revise).toHaveBeenCalledTimes(1);
    const arg = mocks.revise.mock.calls[0][0];
    expect(Object.prototype.hasOwnProperty.call(arg, 'sourceManifest')).toBe(false);
  });

  it('an explicitly EMPTY manifest is forwarded as [] — unsourced work stays unsourced', async () => {
    await renderAndApply(previewData({ sourceManifest: [] }));
    expect(mocks.revise).toHaveBeenCalledTimes(1);
    expect(mocks.revise.mock.calls[0][0].sourceManifest).toEqual([]);
  });
});
