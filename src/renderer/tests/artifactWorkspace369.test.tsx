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
const deleteCalls: any[] = [];
/** Rows the delete command really removed — the mock mirrors Rust, which forgets them. */
const deletedIds = new Set<string>();
/** What `artifact_delete` reports: rows affected. 0 = already gone, not a success. */
let deleteResult = 1;
/** Rust REFUSES a missing id before it ever counts rows ("No artifact with id …"). */
let deleteThrows = false;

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
          return deletedIds.has('art1') ? [] : [detail().summary];
        case 'artifact_get':
          return deletedIds.has('art1') ? null : detail();
        case 'artifact_autosave': {
          autosaveCalls.push(args.data);
          if (args.data.baseRevisionId && args.data.baseRevisionId !== current) {
            throw new Error('The document changed since it was read (it is now revision 2). Nothing was changed.');
          }
          const rev = revisions.find((r) => r.id === current)!;
          rev.blocks = args.data.blocks;
          return detail();
        }
        case 'artifact_delete':
          deleteCalls.push(args.id);
          if (deleteThrows) throw new Error(`No artifact with id "${args.id}" exists.`);
          if (deleteResult > 0) deletedIds.add(args.id);
          return deleteResult;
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
    deleteCalls.length = 0;
    deletedIds.clear();
    deleteResult = 1;
    deleteThrows = false;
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

  // A work product is work: drafts get abandoned. The delete command existed
  // from 3.69.0 and the service wrapper with it, but NO UI ever called either —
  // so the library could only grow. These two cases pin the control and the
  // rows-affected contract it has to read.
  async function confirmDialogAccept() {
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog, 'the confirmation is a ConfirmDialog, not window.confirm').toBeTruthy();
    const buttons = [...dialog!.querySelectorAll('button')];
    buttons[buttons.length - 1].click();
    await flush(10);
  }

  it('deletes the open work product after confirmation and leaves the editor', async () => {
    await open();
    await act(async () => (container.querySelector('[data-testid="artifact-delete"]') as HTMLButtonElement).click());
    await flush(3);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toMatch(
      /Delete this work product|Eyða þessari vinnslu/
    );
    await confirmDialogAccept();
    expect(deleteCalls).toEqual(['art1']);
    expect(container.querySelector('[data-testid="artifact-title-input"]')).toBeNull();
    expect(document.body.textContent).toMatch(/Work product deleted|Vinnslu eytt/);
  });

  it('a delete that removed no row is reported as "already gone", never as a completed removal', async () => {
    deleteResult = 0;
    await open();
    await act(async () => (container.querySelector('[data-testid="artifact-delete"]') as HTMLButtonElement).click());
    await flush(3);
    await confirmDialogAccept();
    expect(deleteCalls).toEqual(['art1']);
    // 0 rows = nothing changed; the document must not be presented as deleted.
    expect(container.querySelector('[data-testid="artifact-title-input"]')).not.toBeNull();
    expect(document.body.textContent).toMatch(/already deleted|þegar eytt/);
    expect(document.body.textContent).toMatch(/Nothing was changed|Engu var breytt/);
  });

  it('cancelling the delete confirmation changes nothing', async () => {
    await open();
    await act(async () => (container.querySelector('[data-testid="artifact-delete"]') as HTMLButtonElement).click());
    await flush(3);
    const dialog = document.querySelector('[role="alertdialog"]')!;
    const cancel = dialog.querySelectorAll('button')[0] as HTMLButtonElement;
    await act(async () => cancel.click());
    await flush(5);
    expect(deleteCalls).toEqual([]);
    expect(container.querySelector('[data-testid="artifact-title-input"]')).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/Work product deleted|Vinnslu eytt/);
  });

  it('a rapid double activation cannot delete twice or contradict itself', async () => {
    await open();
    await act(async () => (container.querySelector('[data-testid="artifact-delete"]') as HTMLButtonElement).click());
    await flush(3);
    const dialog = document.querySelector('[role="alertdialog"]')!;
    const buttons = [...dialog.querySelectorAll('button')];
    const confirm = buttons[buttons.length - 1] as HTMLButtonElement;
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    await flush(10);
    expect(deleteCalls).toEqual(['art1']);
    expect(document.body.textContent).not.toMatch(/already deleted|þegar eytt/);
  });

  // Found in native acceptance (3.79.28): the row was deleted from another
  // window, Rust REFUSES the id before it counts rows, and the catch path only
  // toasted — leaving a row on screen that could never be deleted. A failed
  // removal must re-read the library so the screen matches what is stored.
  it('a refused delete is reported and the list is re-read', async () => {
    await act(async () => {
      root.render(createElement(ToastProvider, null, createElement(ArtifactWorkspace, { projectId: 'p1' })));
    });
    await flush(5);
    expect(container.querySelector('[data-testid="artifact-list-item"]')).not.toBeNull();
    // The row vanished out-of-band (another window) BEFORE the click.
    deletedIds.add('art1');
    deleteThrows = true;
    await act(async () => (container.querySelector('[data-testid="artifact-list-delete"]') as HTMLButtonElement).click());
    await flush(3);
    await confirmDialogAccept();
    await flush(6);
    expect(deleteCalls).toEqual(['art1']);
    expect(document.body.textContent).toMatch(/Could not delete the work product|Ekki tókst að eyða vinnslunni/);
    expect(document.body.textContent).toMatch(/No artifact with id/);
    // The list was re-read: the row that no longer exists is gone from screen.
    expect(container.querySelector('[data-testid="artifact-list-item"]')).toBeNull();
  });

  // Icelandic must render through the same keys, not fall back to English.
  it('renders the deletion confirmation in Icelandic', async () => {
    const i18n = (await import('../i18n')).default;
    await act(async () => { await i18n.changeLanguage('is'); });
    try {
      await open();
      await act(async () => (container.querySelector('[data-testid="artifact-delete"]') as HTMLButtonElement).click());
      await flush(3);
      const dialog = document.querySelector('[role="alertdialog"]')!;
      expect(dialog.textContent).toMatch(/Eyða þessari vinnslu\?/);
      expect(dialog.textContent).toContain('„Áætlun“');
      expect(dialog.textContent).toMatch(/Eyða vinnslu/);
      expect(dialog.textContent).not.toMatch(/Delete this work product/);
    } finally {
      await act(async () => { await i18n.changeLanguage('en'); });
    }
  });
});
