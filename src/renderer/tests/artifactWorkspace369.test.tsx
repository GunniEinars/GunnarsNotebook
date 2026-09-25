/**
 * 3.69.1 — the workspace never overwrites an edit it did not show.
 *
 * The defect, reproduced against the 3.69.0 component: the user has a document
 * open; Atlas appends revision 2 (edit_artifact). The workspace reloaded only
 * the LIST, so the editor kept revision 1's blocks, and the next keystroke's
 * autosave wrote them INTO revision 2 in place — Atlas's edit gone, and the
 * revision history claiming it happened.
 *
 * The command mock enforces what Rust now enforces (`baseRevisionId` CAS), so
 * the test proves the component both passes its base and handles the refusal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

type Rev = { id: string; revisionNumber: number; blocks: any[]; title: string; sourceManifest: any[]; changeSummary: string };
let revisions: Rev[] = [];
let current = 'rev1';
const autosaveCalls: any[] = [];

const detail = () => {
  const rev = revisions.find((r) => r.id === current)!;
  return {
    summary: {
      id: 'art1',
      projectId: 'p1',
      title: rev.title,
      artifactType: 'execution_plan',
      status: 'draft',
      currentRevisionId: rev.id,
      currentRevisionNumber: rev.revisionNumber,
      lastPublicationLabel: '',
      updatedAt: 1,
    },
    revision: { ...rev, artifactId: 'art1', createdAt: 1 },
    publications: [],
  };
};

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      switch (command) {
        case 'artifact_list':
          return [detail().summary];
        case 'artifact_get':
          return detail();
        case 'artifact_autosave': {
          autosaveCalls.push(args.data);
          if (args.data.baseRevisionId && args.data.baseRevisionId !== current) {
            throw new Error('The document changed since it was read (it is now revision 2). Nothing was changed.');
          }
          const rev = revisions.find((r) => r.id === current)!;
          rev.blocks = args.data.blocks;
          return detail();
        }
        default:
          return null;
      }
    },
    listen: async () => () => {},
  },
}));

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { ArtifactWorkspace, draftForSave } from '../components/artifacts/ArtifactWorkspace';
import { DATA_CHANGED_EVENT } from '../lib/constants';

const flush = async (n = 3) => {
  for (let i = 0; i < n; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};

function atlasAppendsRevision2() {
  revisions.push({
    id: 'rev2',
    revisionNumber: 2,
    title: 'Áætlun',
    blocks: [
      { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Rafmagnsrof FYRST (Atlas).' },
    ],
    sourceManifest: [],
    changeSummary: 'Moved rafmagnsrof',
  });
  current = 'rev2';
  window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { type: 'artifact', action: 'update', id: 'art1', origin: 'atlas' } }));
}

function typeInto(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('the artifact workspace and a document that moves under it', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    revisions = [
      {
        id: 'rev1',
        revisionNumber: 1,
        title: 'Áætlun',
        blocks: [
          { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
          { id: 'p1', type: 'paragraph', text: 'Einangrun lagna.' },
        ],
        sourceManifest: [],
        changeSummary: 'Initial version',
      },
    ];
    current = 'rev1';
    autosaveCalls.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
  });

  async function open() {
    await act(async () => {
      root.render(createElement(ToastProvider, null, createElement(ArtifactWorkspace, { projectId: 'p1', initialArtifactId: 'art1' })));
    });
    await flush(5);
  }

  it('a clean editor adopts Atlas\'s new revision instead of keeping the stale one', async () => {
    await open();
    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Einangrun lagna.');
    await act(async () => atlasAppendsRevision2());
    await flush(5);
    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Rafmagnsrof FYRST (Atlas).');
  });

  it('unsaved typing on top of a moved document raises a conflict — and never overwrites revision 2', async () => {
    await open();
    await act(async () => typeInto(container.querySelector('textarea') as HTMLTextAreaElement, 'Mín breyting.'));
    await act(async () => atlasAppendsRevision2());
    await flush(5);
    expect(container.querySelector('[data-testid="artifact-conflict"]')).toBeTruthy();

    // Leaving the document flushes the pending autosave — which Rust (here, the
    // mock) refuses because its base is revision 1. Atlas's revision survives.
    await act(async () => (container.querySelector('[data-testid="artifact-back"]') as HTMLButtonElement).click());
    await flush(5);
    expect(revisions.find((r) => r.id === 'rev2')!.blocks[1].text).toBe('Rafmagnsrof FYRST (Atlas).');
  });

  it('every autosave carries the revision it was computed against', async () => {
    await open();
    await act(async () => typeInto(container.querySelector('textarea') as HTMLTextAreaElement, 'Breytt.'));
    await act(async () => (container.querySelector('[data-testid="artifact-back"]') as HTMLButtonElement).click());
    await flush(5);
    expect(autosaveCalls).toHaveLength(1);
    expect(autosaveCalls[0].baseRevisionId).toBe('rev1');
    // Closing within the 1.5 s debounce no longer drops the typing.
    expect(revisions[0].blocks[1].text).toBe('Breytt.');
  });

  it('Sources opens while History is open — the drawer holds one panel, so neither toggle may do nothing', async () => {
    revisions[0].sourceManifest = [{ sourceType: 'rfi', sourceId: 'r1', label: 'RFI-031 — Undirstöður' }];
    await open();
    const click = async (id: string) =>
      act(async () => (container.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click());
    await click('artifact-history-toggle');
    await flush(3);
    await click('artifact-sources-toggle');
    await flush(3);
    // Found natively: with history open, Sources rendered nothing at all.
    expect(container.querySelector('[data-testid="artifact-sources"]')?.textContent).toContain('RFI-031 — Undirstöður');
    await click('artifact-history-toggle');
    await flush(3);
    expect(container.querySelector('[data-testid="artifact-sources"]')).toBeNull();
  });

  it('a narrow centre column keeps the editor usable (outline hidden, drawer overlays)', async () => {
    // Found natively: beside the Notebook's sources and chat columns and the
    // Atlas panel, the centre column was ~150 px; the fixed 224 px outline took
    // all of it and the paragraph editor was 0 px wide — WebDriver could not click it.
    const original = (globalThis as any).ResizeObserver;
    let width = 150;
    (globalThis as any).ResizeObserver = class {
      constructor(private cb: (entries: any[]) => void) {}
      observe() { this.cb([{ contentRect: { width } }]); }
      disconnect() {}
    };
    try {
      await open();
      const area = container.querySelector('[data-narrow]') as HTMLElement;
      expect(area.getAttribute('data-narrow')).toBe('true');
      expect(container.querySelector('aside.hidden')).toBeTruthy(); // the outline
      await act(async () => (container.querySelector('[data-testid="artifact-history-toggle"]') as HTMLButtonElement).click());
      await flush(3);
      const drawer = container.querySelector('aside.absolute');
      expect(drawer, 'the drawer overlays instead of taking a column').toBeTruthy();

      await act(async () => root.unmount());
      root = createRoot(container);
      width = 1000;
      await open();
      expect(container.querySelector('[data-narrow]')?.getAttribute('data-narrow')).toBe('false');
      expect(container.querySelector('aside.hidden')).toBeNull();
    } finally {
      (globalThis as any).ResizeObserver = original;
    }
  });

  it('an empty draft block is not saved, so it cannot make the whole save fail', () => {
    const saved = draftForSave([
      { id: 'h', type: 'heading', level: 1, text: 'Kafli' },
      { id: 'p', type: 'paragraph', text: '' },
      { id: 'c', type: 'checklist', items: [{ id: 'i', text: '', checked: false }, { id: 'j', text: 'Gera', checked: false }] },
    ] as any);
    expect(saved.map((b) => b.id)).toEqual(['h', 'c']);
    expect((saved[1] as any).items).toHaveLength(1);
  });
});
