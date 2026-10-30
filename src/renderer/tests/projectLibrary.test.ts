/**
 * Project-scoped library — the pure rules and the aggregation boundary.
 *
 * The invariants under test:
 *  1. A project library indexes exactly the folders canonically linked to that
 *     project — never a folder linked only to another project.
 *  2. Selection is keyed by canonical file id and is INDEPENDENT of which folder
 *     is being viewed: toggling a file in folder B, then another in folder C,
 *     keeps both; removing one does not require navigating back to its folder.
 *  3. Two files that share a display name in different folders stay two distinct
 *     entries (canonical id, not name, owns identity).
 *  4. Search runs across every file in the project, and never across unrelated
 *     projects.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KnowledgeBase, KnowledgeBaseDocument } from '@/shared/types';

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: vi.fn() },
}));

import { tauriAdapter } from '../lib/tauriAdapter';
import {
  indexProjectLibrary,
  listProjectFolders,
  resolveAtlasProjectId,
  toggleSelected,
  removeSelected,
  isSelected,
  searchProjectDocuments,
  folderNameFor,
} from '../lib/library/projectLibrary';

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

// Fixture: Project P links folders A, B, C. Project Q links folder D only.
// Folder B deliberately holds a file named the same as one in folder A, to prove
// canonical-id identity is what separates them.
const FOLDERS_BY_PROJECT: Record<string, KnowledgeBase[]> = {
  P: [kb('A', 'Reglur og upplýsingar'), kb('B', 'Vettvangsmyndir'), kb('C', 'Teikningar')],
  Q: [kb('D', 'Annað verkefni')],
};

const DOCS_BY_FOLDER: Record<string, KnowledgeBaseDocument[]> = {
  A: [doc('a1', 'A', 'same-name.pdf', 'pdf'), doc('a2', 'A', 'rules.md', 'text')],
  B: [doc('b1', 'B', 'same-name.pdf', 'pdf'), doc('b2', 'B', 'site-photo.jpg', 'image')],
  C: [doc('c1', 'C', 'drawing.pdf', 'pdf')],
  D: [doc('d1', 'D', 'other-project-doc.pdf', 'pdf')],
};

beforeEach(() => {
  vi.clearAllMocks();
  const invoke = vi.mocked(tauriAdapter.invoke);
  invoke.mockImplementation(async (channel: string, data?: unknown) => {
    if (channel === 'project:getLinkedKnowledgeBases') {
      const id = typeof data === 'string' ? data : (data as { id?: string })?.id;
      return (id ? FOLDERS_BY_PROJECT[id] : []) ?? [];
    }
    if (channel === 'knowledgebase:listDocuments') {
      const kbId = typeof data === 'string' ? data : (data as { id?: string })?.id;
      return (kbId ? DOCS_BY_FOLDER[kbId] : []) ?? [];
    }
    return null;
  });
});

describe('project folder aggregation', () => {
  it('returns every folder linked to the project, and only those', async () => {
    const index = await indexProjectLibrary('P');
    expect(index.folders.map((f) => f.id)).toEqual(['A', 'B', 'C']);
    expect(index.folders.map((f) => f.name)).toContain('Reglur og upplýsingar');
  });

  it('never includes a folder linked only to another project', async () => {
    const p = await indexProjectLibrary('P');
    expect(p.folders.map((f) => f.id)).not.toContain('D');
    expect(p.documents.map((d) => d.id)).not.toContain('d1');

    const q = await indexProjectLibrary('Q');
    expect(q.folders.map((f) => f.id)).toEqual(['D']);
    expect(q.documents.map((d) => d.id)).toEqual(['d1']);
  });

  it('flattens files across folders with their canonical folder id intact', async () => {
    const index = await indexProjectLibrary('P');
    const ids = index.documents.map((d) => d.id).sort();
    expect(ids).toEqual(['a1', 'a2', 'b1', 'b2', 'c1'].sort());
    expect(index.documentsByFolder.get('A')?.length).toBe(2);
    expect(index.documentsByFolder.get('B')?.length).toBe(2);
  });
});

describe('cross-folder selection', () => {
  it('select A1, then B1 — both remain (navigation does not clear selection)', () => {
    let selected: KnowledgeBaseDocument[] = [];
    selected = toggleSelected(selected, doc('a1', 'A', 'same-name.pdf'));
    selected = toggleSelected(selected, doc('b1', 'B', 'same-name.pdf'));
    expect(selected.map((d) => d.id).sort()).toEqual(['a1', 'b1']);
  });

  it('removing A1 while "viewing" folder B works by id, no navigation needed', () => {
    let selected = [doc('a1', 'A', 'same-name.pdf'), doc('b1', 'B', 'same-name.pdf')];
    selected = removeSelected(selected, 'a1');
    expect(selected.map((d) => d.id)).toEqual(['b1']);
  });

  it('two files with the same display name stay distinct via canonical id', () => {
    const a1 = doc('a1', 'A', 'same-name.pdf');
    const b1 = doc('b1', 'B', 'same-name.pdf');
    expect(a1.name).toBe(b1.name);
    expect(a1.id).not.toBe(b1.id);

    let selected: KnowledgeBaseDocument[] = [];
    selected = toggleSelected(selected, a1);
    selected = toggleSelected(selected, b1);
    expect(selected).toHaveLength(2); // name collision never merges the two
  });

  it('repeated folder switching never duplicates an entry (idempotent toggle)', () => {
    const a1 = doc('a1', 'A', 'same-name.pdf');
    let selected: KnowledgeBaseDocument[] = [];
    // "navigate to A", toggle a1 twice → ends unselected (no phantom duplicates)
    selected = toggleSelected(selected, a1);
    selected = toggleSelected(selected, a1);
    expect(selected).toHaveLength(0);
    // Select a1 and b1, then re-select a1 → still 2 entries, no duplicate
    selected = [a1, doc('b1', 'B', 'same-name.pdf')];
    selected = toggleSelected(selected, a1);
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe('b1');
  });
});

describe('project search', () => {
  it('matches files across folders in the project', async () => {
    const index = await indexProjectLibrary('P');
    const hits = searchProjectDocuments(index.documents, 'same-name');
    expect(hits.map((d) => d.id).sort()).toEqual(['a1', 'b1']);
  });

  it('never returns files from an unrelated project', async () => {
    const index = await indexProjectLibrary('P');
    const hits = searchProjectDocuments(index.documents, 'other-project');
    expect(hits).toHaveLength(0);
  });

  it('an empty query is not a search (returns nothing, folder list is that view)', () => {
    const hits = searchProjectDocuments([doc('a1', 'A', 'x.pdf')], '   ');
    expect(hits).toHaveLength(0);
  });
});

describe('folder label resolution', () => {
  it('resolves a file to its folder name, falling back to the id', async () => {
    const index = await indexProjectLibrary('P');
    expect(folderNameFor(doc('a1', 'A', 'x.pdf'), index.folderNameById)).toBe(
      'Reglur og upplýsingar'
    );
    expect(folderNameFor(doc('x', 'UNKNOWN', 'x.pdf'), index.folderNameById)).toBe('UNKNOWN');
  });
});

describe('selection predicates', () => {
  it('isSelected matches by canonical id only', () => {
    const selected = [doc('a1', 'A', 'same-name.pdf')];
    expect(isSelected(selected, 'a1')).toBe(true);
    expect(isSelected(selected, 'b1')).toBe(false); // same name, different id
  });
});

describe('listProjectFolders', () => {
  it('returns an empty list for a project with no links (never invents one)', async () => {
    const folders = await listProjectFolders('UNKNOWN');
    expect(folders).toEqual([]);
  });
});

// ── Atlas project context alignment ──────────────────────────────────────────
// The regression the independent review found: the Project Library selector
// changed the visible scope to Project B, but the open folder was still Project
// A's, so the chat was handed A. The visible scope and the context Atlas
// receives must never disagree, and no folder click may be required to repair it.
describe('atlas project context alignment', () => {
  const ALPHA = 'project-alpha';
  const BETA = 'project-beta';

  it('switching the Project Library selector to B aligns Atlas to B with no folder opened', () => {
    // Project A is active and Folder A is open: the notebook's canonical link is A.
    expect(
      resolveAtlasProjectId({
        browseScope: 'project',
        libraryProjectId: BETA,
        notebookProjectId: ALPHA,
      })
    ).toBe(BETA);
  });

  it('switching back to A realigns Atlas to A immediately', () => {
    expect(
      resolveAtlasProjectId({
        browseScope: 'project',
        libraryProjectId: ALPHA,
        notebookProjectId: ALPHA,
      })
    ).toBe(ALPHA);
  });

  it('My Library keeps the existing canonical rule (the open notebook\'s project)', () => {
    expect(
      resolveAtlasProjectId({
        browseScope: 'library',
        libraryProjectId: BETA, // a stale library choice must not leak into global scope
        notebookProjectId: ALPHA,
      })
    ).toBe(ALPHA);
  });

  it('never invents a project: an absent selection yields undefined', () => {
    expect(
      resolveAtlasProjectId({ browseScope: 'project', libraryProjectId: null, notebookProjectId: null })
    ).toBeUndefined();
    expect(
      resolveAtlasProjectId({ browseScope: 'library', libraryProjectId: BETA, notebookProjectId: null })
    ).toBeUndefined();
  });

  it('an explicit library project beats a folder-derived one even when the notebook has no link', () => {
    // The unlinked-notebook case: selecting a project in the panel is enough.
    expect(
      resolveAtlasProjectId({
        browseScope: 'project',
        libraryProjectId: BETA,
        notebookProjectId: undefined,
      })
    ).toBe(BETA);
  });
});

// ── Source wiring (the state boundary that made selections folder-scoped) ─────
const RENDERER = join(process.cwd(), 'src', 'renderer');
const read = (rel: string) => readFileSync(join(RENDERER, rel), 'utf8');

describe('Notebook wiring', () => {
  it('no longer clears the selection when switching notebooks (folders)', () => {
    const src = read('pages/Notebook.tsx');
    // The old line that bound selection to the viewed folder. If it returns, a
    // cross-folder selection is destroyed the moment the user navigates.
    expect(
      src,
      'the folder switch still clears the selected documents'
    ).not.toContain('setSelectedDocuments([]); // Clear selected documents when switching knowledge bases');
    expect(src).toContain('openProjectFolder');
    expect(src).toContain('handleToggleDocument');
  });

  it('offers the Project Library scope beside My Library', () => {
    const src = read('pages/Notebook.tsx');
    expect(src).toContain("t('notebook:nbProjectLibrary')");
    expect(src).toContain('ProjectLibraryPanel');
    expect(src).toContain('SelectedContextTray');
  });

  it('defaults the browse scope to the notebook\'s linked project, not an invented one', () => {
    const src = read('pages/Notebook.tsx');
    expect(src).toContain("linkedProjectIds[0]");
    expect(src).toContain("setBrowseScope('project')");
    expect(src).toContain('scopeChosenRef.current = true');
  });

  it('delivers the selected files to Atlas with their canonical ids intact', () => {
    const src = read('components/notebook/EnhancedChatPanel.tsx');
    expect(src).toContain(
      'sourceDocuments: selectedDocuments.map((d) => ({ id: d.id, name: d.name, type: d.type }))'
    );
  });

  it('hands Atlas the one aligned project context, never the raw folder-derived id', () => {
    const src = read('pages/Notebook.tsx');
    // The single derived value, from the existing canonical state.
    expect(src).toContain('resolveAtlasProjectId({');
    expect(src).toContain('notebookProjectId: linkedProjectIds[0]');
    // The Phase B dock receives the aligned project and the open artifact; the
    // dock forwards the same pair to both the unified surface and the legacy
    // rollback panel (ArtifactWorkspace keeps its own folder-derived scope).
    expect(src).toContain('projectId={atlasProjectId}');
    expect(src).toContain('openArtifactId={openArtifactId}');

    const dock = read('components/notebook/NotebookChatSurface.tsx');
    expect(dock).toMatch(/notebookSurface\(\{[\s\S]*?projectId,/);
    expect(dock).toMatch(/surfaceArtifactId=\{openArtifactId\}/);
  });
});
