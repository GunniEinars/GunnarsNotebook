/**
 * 3.79.6 — the revision history must show the COMPLETE revision, not a delta.
 *
 * The live observation behind INVESTIGATION B: after "Revision 2 saved (27
 * blocks)", the user reported revision 2 "looked much shorter" than revision 1.
 * This pins the read path: `artifact_revision_list` returns every revision with
 * its own full `blocks`, and the history's "View" renders that revision's whole
 * content — heading, paragraph, table, both visual evidence blocks and the
 * source reference — for the OLD revision as well as the current one. A partial
 * or delta view here would be the presentation bug; the data path is complete.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

const rev1Blocks = [
  { id: 'h1', type: 'heading', level: 1, text: 'V01 — Úttekt á núverandi aðstæðum' },
  { id: 'p1', type: 'paragraph', text: 'Inngangur að úttekt.' },
  { id: 't1', type: 'table', columns: ['Atriði', 'Athugun'], rows: [{ id: 'r1', cells: ['Lagnir', 'Sýnilegar'] }] },
  { id: 've1', type: 'visual_evidence', sourceType: 'source', sourceId: 'src-austur', caption: 'Austurveggur', contentSha256: SHA_A },
  { id: 'sr1', type: 'source_reference', sourceType: 'source', sourceId: 'src-austur', note: 'heimild' },
  { id: 've2', type: 'visual_evidence', sourceType: 'source', sourceId: 'src-vestur', caption: 'Vesturveggur', contentSha256: SHA_B },
];

const revisions = [
  { id: 'rev1', artifactId: 'art1', revisionNumber: 1, title: 'V01', blocks: rev1Blocks, sourceManifest: [], changeSummary: 'Initial version', createdAt: 1 },
  {
    id: 'rev2',
    artifactId: 'art1',
    revisionNumber: 2,
    title: 'V01',
    blocks: [...rev1Blocks, { id: 'h11', type: 'heading', level: 1, text: '11. RÁÐLÖGÐ MEÐHÖNDLUN' }],
    sourceManifest: [],
    changeSummary: 'Added section 11',
    createdAt: 2,
  },
];

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string) => {
      if (command === 'artifact_revision_list') return revisions;
      return null;
    },
    listen: async () => () => {},
  },
}));

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { ArtifactRevisionHistory } from '../components/artifacts/ArtifactRevisionHistory';

const flush = async (n = 4) => {
  for (let i = 0; i < n; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};

describe('revision history renders the complete revision, not a delta', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('shows every block of revision 1 — heading, table, both images and the source reference', async () => {
    await act(async () => {
      root.render(createElement(ToastProvider, null, createElement(ArtifactRevisionHistory, {
        artifactId: 'art1',
        currentRevisionNumber: 2,
        onRestored: () => {},
      })));
    });
    await flush();

    const rows = container.querySelectorAll('[data-testid="artifact-revision-row"]');
    expect(rows.length).toBe(2);
    const rev1 = container.querySelector('[data-revision-number="1"]')!;
    // Open revision 1's "View".
    const viewButton = rev1.querySelector('button')!;
    await act(async () => viewButton.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await flush();

    const text = rev1.textContent ?? '';
    expect(text).toContain('V01 — Úttekt á núverandi aðstæðum'); // heading
    expect(text).toContain('Inngangur að úttekt'); // paragraph
    expect(text).toContain('Lagnir'); // table cell
    expect(text.match(/\[image:/g)?.length ?? 0).toBe(2); // both visual evidence blocks
    expect(text).toContain('source: src-austur'); // the visual + source reference ids
  });
});
