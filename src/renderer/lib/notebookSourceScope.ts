/**
 * ONE source-scope rule for a Notebook Atlas turn.
 *
 * The owner organises a project's documents across several Notebook folders
 * (`Fundargerðir`, `Skjöl`, …). A project-level question must read every
 * authorised project-linked folder by default; the open folder is a BROWSE
 * location, not the retrieval boundary.
 *
 * Three explicit scopes exist:
 *
 *   - `project`   — every Notebook linked to the selected project;
 *   - `folder`    — only the open Notebook folder;
 *   - `documents` — only the documents the user explicitly checked.
 *
 * The rule is deliberately pure and shared by the UI and the prompt builder, so
 * a label can never say "all project documents" while retrieval reads one
 * folder. It never grants write authority: a narrow source scope is a READ
 * filter, not permission.
 */

export type NotebookSourceScope = 'project' | 'folder' | 'documents';

export interface NotebookSourceScopeInput {
  /** The scope the user selected, when there is one. */
  scope?: NotebookSourceScope | null;
  /** The open Notebook folder. */
  knowledgeBaseId?: string | null;
  /** The validated project the Atlas surface is scoped to. */
  projectId?: string | null;
  /** Documents the user explicitly checked. */
  selectedDocumentIds?: readonly string[] | null;
}

export interface NotebookSourceScopeResolution {
  /** The scope retrieval may actually honour. */
  scope: NotebookSourceScope;
  projectId?: string;
  knowledgeBaseId?: string;
  /**
   * Explicit folder ids for retrieval. `undefined` means "resolve every
   * Notebook linked to `projectId`" (the project scope), which is the default
   * for a project-level question.
   */
  kbIds?: string[];
  /** Checked document ids, only when the `documents` scope is usable. */
  selectedDocumentIds: string[];
  /** True when the requested scope could not be honoured and fell back. */
  fellBack: boolean;
  reason: string;
}

function clean(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function uniqueIds(values: readonly string[] | null | undefined): string[] {
  const out: string[] = [];
  for (const value of values ?? []) {
    const id = clean(value);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The default a fresh Notebook/project surface should use. */
export function defaultNotebookSourceScope(
  projectId?: string | null
): NotebookSourceScope {
  return clean(projectId) ? 'project' : 'folder';
}

/**
 * Resolve what a turn may actually read.
 *
 * Explicit checked documents win ONLY when the `documents` scope is selected.
 * A checked document must never silently narrow a project-level question the
 * user did not narrow; that is the inverse of the usual failure and it makes
 * "all project documents" a lie.
 */
export function resolveNotebookSourceScope(
  input: NotebookSourceScopeInput
): NotebookSourceScopeResolution {
  const projectId = clean(input.projectId) || undefined;
  const knowledgeBaseId = clean(input.knowledgeBaseId) || undefined;
  const selected = uniqueIds(input.selectedDocumentIds);
  const requested =
    input.scope ?? (selected.length > 0 ? 'documents' : defaultNotebookSourceScope(projectId));

  const folderResolution = (fellBack: boolean, reason: string): NotebookSourceScopeResolution => ({
    scope: 'folder',
    projectId,
    knowledgeBaseId,
    kbIds: knowledgeBaseId ? [knowledgeBaseId] : undefined,
    selectedDocumentIds: [],
    fellBack,
    reason,
  });

  if (requested === 'documents' && selected.length > 0) {
    return {
      scope: 'documents',
      projectId,
      selectedDocumentIds: selected,
      fellBack: false,
      reason: 'only the documents the user selected',
    };
  }

  if (requested === 'project') {
    if (projectId) {
      return {
        scope: 'project',
        projectId,
        selectedDocumentIds: [],
        fellBack: false,
        reason: 'every Notebook linked to the project',
      };
    }
    return folderResolution(true, 'no project is selected, so the open folder is used');
  }

  if (requested === 'documents') {
    return projectId
      ? {
          scope: 'project',
          projectId,
          selectedDocumentIds: [],
          fellBack: true,
          reason: 'no documents are selected, so every project Notebook is used',
        }
      : folderResolution(true, 'no documents are selected, so the open folder is used');
  }

  return folderResolution(false, 'only the open Notebook folder');
}
