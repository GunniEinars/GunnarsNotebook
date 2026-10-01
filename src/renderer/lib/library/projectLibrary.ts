/**
 * Project-scoped library: the canonical answer to "which folders does project X
 * have, and which files live across them".
 *
 * The data model is NOT duplicated here. The canonical links already exist:
 *
 *   project  ── project_knowledge_bases ──► knowledge_bases (the "folders")
 *   knowledge_base ── knowledge_base_documents ──► the files
 *
 * `KnowledgeBaseDocument.id` is the canonical FILE id (globally unique), and
 * `KnowledgeBaseDocument.knowledgeBaseId` is the canonical FOLDER id. A file's
 * identity therefore never depends on which folder is currently being viewed,
 * which is exactly the property the cross-folder selection needs.
 *
 * `indexProjectLibrary` aggregates the two existing read commands
 * (`project:getLinkedKnowledgeBases` + `knowledgebase:listDocuments`) into one
 * flat, folder-tagged index. It never invents a folder or a file, and it never
 * copies a file into a second scope: a file legitimately linked to two projects
 * is returned once per project, by its own canonical id, exactly as the join
 * tables say.
 */

import type { KnowledgeBase, KnowledgeBaseDocument } from '@/shared/types';
import { tauriAdapter } from '../tauriAdapter';

/** The two conceptual browse scopes. `library` is the existing global "My Library". */
export type LibraryScopeType = 'project' | 'library';

/**
 * What is being browsed. Deliberately separate from what is SELECTED: the scope
 * decides which files are visible, the selection decides which files Atlas
 * receives for the turn.
 */
export interface LibraryScope {
  type: LibraryScopeType;
  projectId: string | null;
  /** The folder (knowledge base) currently being viewed, when one is open. */
  folderId: string | null;
}

/** One selected file, with its canonical folder (and project, when known). */
export interface SelectedFile {
  doc: KnowledgeBaseDocument;
  folderId: string;
  folderName: string;
  projectId?: string | null;
}

export interface ProjectLibraryIndex {
  folders: KnowledgeBase[];
  /** canonical folder id → folder name, for labelling a file without re-querying. */
  folderNameById: Map<string, string>;
  /** every file across every linked folder, in one flat, folder-tagged list. */
  documents: KnowledgeBaseDocument[];
  /** canonical folder id → that folder's files. */
  documentsByFolder: Map<string, KnowledgeBaseDocument[]>;
}

/** List the folders (knowledge bases) canonically linked to a project. */
export async function listProjectFolders(projectId: string): Promise<KnowledgeBase[]> {
  const kbs = await tauriAdapter.invoke<KnowledgeBase[]>(
    'project:getLinkedKnowledgeBases',
    { id: projectId }
  );
  return Array.isArray(kbs) ? kbs : [];
}

/**
 * Build the project library index in one pass. Bounded by the number of linked
 * folders and their documents; nothing here writes, and nothing here guesses a
 * folder or a file that the canonical links do not name.
 */
export async function indexProjectLibrary(projectId: string): Promise<ProjectLibraryIndex> {
  const folders = await listProjectFolders(projectId);
  const folderNameById = new Map<string, string>();
  const documentsByFolder = new Map<string, KnowledgeBaseDocument[]>();
  const documents: KnowledgeBaseDocument[] = [];

  for (const kb of folders) {
    folderNameById.set(kb.id, kb.name);
    let docs: KnowledgeBaseDocument[] = [];
    try {
      docs =
        (await tauriAdapter.invoke<KnowledgeBaseDocument[]>('knowledgebase:listDocuments', kb.id)) ??
        [];
      if (!Array.isArray(docs)) docs = [];
    } catch {
      docs = []; // one folder failing to read must not drop the rest of the project
    }
    documentsByFolder.set(kb.id, docs);
    documents.push(...docs);
  }

  return { folders, folderNameById, documents, documentsByFolder };
}

/**
 * The selection is a list keyed by canonical file id. Equality is by id alone —
 * two files that happen to share a display name in different folders remain two
 * distinct entries, and a repeated toggle never duplicates an entry.
 */
export function toggleSelected(
  selected: KnowledgeBaseDocument[],
  doc: KnowledgeBaseDocument
): KnowledgeBaseDocument[] {
  return selected.some((d) => d.id === doc.id)
    ? selected.filter((d) => d.id !== doc.id)
    : [...selected, doc];
}

export function removeSelected(
  selected: KnowledgeBaseDocument[],
  docId: string
): KnowledgeBaseDocument[] {
  return selected.filter((d) => d.id !== docId);
}

export function isSelected(selected: KnowledgeBaseDocument[], docId: string): boolean {
  return selected.some((d) => d.id === docId);
}

/** Search the project's files by name or type. Empty query returns nothing (a
 *  search box with no query is not a search — the folder list is that view). */
export function searchProjectDocuments(
  documents: KnowledgeBaseDocument[],
  query: string
): KnowledgeBaseDocument[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return documents.filter(
    (d) => d.name.toLowerCase().includes(q) || (d.type || '').toLowerCase().includes(q)
  );
}

/** Resolve a file's folder label from the project index (falls back to the id). */
export function folderNameFor(
  doc: KnowledgeBaseDocument,
  folderNameById: Map<string, string>
): string {
  return folderNameById.get(doc.knowledgeBaseId) ?? doc.knowledgeBaseId;
}

/**
 * The ONE derived project context handed to Atlas for a Notebook turn.
 *
 * Why this exists: the Notebook has two ways to be "in" a project, and they can
 * disagree. The open folder (`selectedKb`) derives a project through its
 * canonical `project_knowledge_bases` link; the Project Library selector is an
 * explicit project choice the user made in the panel. Changing the selector to
 * Project B without opening a B folder left `selectedKb` on A, so Atlas was
 * handed A while the user was demonstrably browsing B.
 *
 * The rule, and nothing more:
 *   - In the Project Library scope the user's EXPLICIT project choice is the
 *     authority — immediately, before any folder is opened, because the panel
 *     browses a project's files without a folder being "open".
 *   - In My Library the existing canonical rule is preserved unchanged: the
 *     project linked to the open notebook. Global-library semantics are not
 *     redefined here.
 *   - No project is ever invented: an absent selection yields `undefined`, and
 *     the active-project line then says so rather than guessing.
 *
 * This decides CONTEXT only. It grants no write authority — writes still
 * resolve through `targetResolution`/`projectAuthority` exactly as before.
 */
export function resolveAtlasProjectId(params: {
  browseScope: LibraryScopeType;
  libraryProjectId: string | null;
  notebookProjectId?: string | null;
}): string | undefined {
  if (params.browseScope === 'project') return params.libraryProjectId ?? undefined;
  return params.notebookProjectId ?? undefined;
}
