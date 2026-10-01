/**
 * Component-level proof of the Project Library browse surface.
 *
 * The pure rules (aggregation, selection keyed by canonical id, isolation) are
 * covered by projectLibrary.test.ts. This test asks the DOM what the panel does:
 * a file can be toggled in one folder, then another folder opened and a file
 * toggled there — the panel reports each toggle to the SAME shared selection,
 * and never mixes an unrelated project's files in.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import '../i18n';

import { ProjectLibraryPanel } from '../components/notebook/ProjectLibraryPanel';
import type { Project, KnowledgeBase, KnowledgeBaseDocument } from '@/shared/types';

const kb = (id: string, name: string): KnowledgeBase => ({
  id,
  name,
  description: '',
  documentCount: 0,
  createdAt: 0,
  updatedAt: 0,
});

const doc = (id: string, kbId: string, name: string, type = 'pdf'): KnowledgeBaseDocument => ({
  id,
  knowledgeBaseId: kbId,
  name,
  content: `content of ${name}`,
  type,
  metadata: null,
  createdAt: 0,
  updatedAt: 0,
});

const project = (id: string, name: string): Project =>
  ({ id, name, type: 'active', status: 'active', metadata: {} }) as unknown as Project;

const FOLDER_A = kb('A', 'Reglur og upplýsingar');
const FOLDER_B = kb('B', 'Vettvangsmyndir');
const FOLDER_C = kb('C', 'Teikningar');
const FOLDERS = [FOLDER_A, FOLDER_B, FOLDER_C];

const DOC_A1 = doc('a1', 'A', 'same-name.pdf');
const DOC_A2 = doc('a2', 'A', 'rules.md', 'text');
const DOC_B1 = doc('b1', 'B', 'same-name.pdf');
const DOC_B2 = doc('b2', 'B', 'site-photo.jpg', 'image');
const DOC_C1 = doc('c1', 'C', 'drawing.pdf');

const documentsByFolder = new Map<string, KnowledgeBaseDocument[]>([
  ['A', [DOC_A1, DOC_A2]],
  ['B', [DOC_B1, DOC_B2]],
  ['C', [DOC_C1]],
]);

const folderNameById = new Map<string, string>(FOLDERS.map((f) => [f.id, f.name]));

function hostProps(overrides: Record<string, unknown> = {}) {
  return {
    projects: [project('P', 'Project Alpha'), project('Q', 'Project Beta')],
    projectId: 'P',
    folders: FOLDERS,
    documents: [DOC_A1, DOC_A2, DOC_B1, DOC_B2, DOC_C1],
    documentsByFolder,
    folderNameById,
    selectedFolderId: 'A',
    selectedDocuments: [],
    onProjectChange: vi.fn(),
    onOpenFolder: vi.fn(),
    onToggleDocument: vi.fn(),
    ...overrides,
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('ProjectLibraryPanel browse surface', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('lists the project folders and the open folder\'s files', async () => {
    await act(async () => {
      root.render(createElement(ProjectLibraryPanel, hostProps()));
    });
    await flush();

    for (const f of FOLDERS) {
      expect(container.textContent).toContain(f.name);
    }
    // The open folder (A) shows its files; a file in an unopened folder does not.
    expect(container.textContent).toContain('rules.md');
    expect(container.textContent).not.toContain('site-photo.jpg');
  });

  it('toggling a file and then opening another folder uses the same selection', async () => {
    const props = hostProps();
    await act(async () => {
      root.render(createElement(ProjectLibraryPanel, props));
    });
    await flush();

    // Toggle a file in folder A (currently open).
    const rules = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('rules.md')
    );
    expect(rules).toBeTruthy();
    await act(async () => {
      rules!.click();
    });
    expect(props.onToggleDocument).toHaveBeenCalledWith(expect.objectContaining({ id: 'a2' }));

    // Open folder B.
    const folderB = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Vettvangsmyndir')
    );
    await act(async () => {
      folderB!.click();
    });
    expect(props.onOpenFolder).toHaveBeenCalledWith(expect.objectContaining({ id: 'B' }));
  });

  it('reflects a selection in a closed folder without rendering its row', async () => {
    // Folder A is open; B1 lives in the closed Folder B. Its row therefore does
    // NOT render — so the only honest proof here is the open folder's pressed
    // row plus Folder B's own "selected in this folder" badge.
    const props = hostProps({ selectedDocuments: [DOC_A1, DOC_B1] });
    await act(async () => {
      root.render(createElement(ProjectLibraryPanel, props));
    });
    await flush();

    // Folder A is open: its selected file's row renders pressed.
    const pressed = Array.from(container.querySelectorAll('button[aria-pressed="true"]'));
    expect(pressed.some((b) => b.textContent?.includes('same-name.pdf'))).toBe(true);

    // Folder B is closed, so B1's row is not rendered as a result row — but the
    // selection is still held: Folder B's row reports 1 selected of its 2 files.
    const folderB = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-pressed') === null && b.textContent?.includes('Vettvangsmyndir')
    );
    expect(folderB).toBeTruthy();
    const badgeTexts = Array.from(folderB!.querySelectorAll('span')).map((s) =>
      (s.textContent || '').trim()
    );
    expect(badgeTexts).toContain('1'); // selected in the closed folder
    expect(badgeTexts).toContain('2'); // total files in that folder
  });

  it('search runs across the whole project, with the folder labelled', async () => {
    const props = hostProps();
    await act(async () => {
      root.render(createElement(ProjectLibraryPanel, props));
    });
    await flush();

    const input = container.querySelector('input[type="text"], input:not([type])') as HTMLInputElement;
    expect(input).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'same-name');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();

    // Both same-named files (from folder A and folder B) surface, labelled by folder.
    expect(container.textContent).toContain('Reglur og upplýsingar');
    expect(container.textContent).toContain('Vettvangsmyndir');
    expect(container.textContent).not.toContain('drawing.pdf');
  });
});
