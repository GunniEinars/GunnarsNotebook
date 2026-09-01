/**
 * Guards on the "create a project from documents" flow.
 *
 * The scaffold pipeline is project-first — `createAndExtractSession(projectId, …)`
 * cannot run without a project. The UI mirrored that constraint literally: the
 * Scaffold button only rendered when the notebook already had a linked project.
 * The result was exactly backwards. Starting a NEW project from documents — the
 * case people actually begin with — hit a dead end (documents in, no button,
 * nowhere to go), while an already-running project showed a button it rarely
 * needed.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getChatTools } from '../lib/toolSchemas';

const RENDERER = join(process.cwd(), 'src', 'renderer');
const read = (rel: string) => readFileSync(join(RENDERER, rel), 'utf8');

describe('scaffold entry points', () => {
  it('offers scaffolding on any notebook that has documents', () => {
    const src = read('pages/Notebook.tsx');
    // The old gate. If it comes back, the new-project path is a dead end again.
    expect(
      src,
      'the scaffold button is gated on a linked project again'
    ).not.toContain('kbDocuments.length > 0 && linkedProjectIds.length > 0');
    expect(src).toContain('handleCreateProjectFromDocs');
  });

  it('creates the project when the notebook has none, instead of refusing', () => {
    const src = read('pages/Notebook.tsx');
    expect(src).toContain("t('notebook:nbCreateProjectFromDocs')");
    expect(src).toContain("name: 'create_project_from_documents'");
  });

  it('does not strand the user on the notebook page from the new-project wizard', () => {
    const src = read('components/project/NewProjectWithAI.tsx');
    // The mode button used to navigate straight to /notebook from its onClick —
    // no project, no notebook, no context, and a Scaffold button that could
    // never appear. Navigating is fine now, but only from the handler that has
    // already created and linked both, so assert on the button, not the string.
    expect(
      src,
      'the mode button navigates away without creating anything'
    ).not.toMatch(/onClick=\{\(\)\s*=>\s*\{[^}]*navigate\('\/notebook'\)/);
    expect(src).toContain("onClick={() => setStep('documents')}");
    expect(src).toContain('handleStartFromDocuments');
    // The project and its notebook must both exist before the user lands there.
    expect(src).toContain("'project:create'");
    expect(src).toContain("'knowledgebase:create'");
    expect(src).toContain("'project:linkKnowledgeBase'");
    // And the notebook page must open on the one just created.
    expect(src).toContain('setSelectedKbId');
  });

  it('advertises create_project_from_documents so Atlas can run it too', () => {
    const names = getChatTools().map((t) => t.function.name);
    expect(names).toContain('create_project_from_documents');
  });

  it('links an existing notebook rather than duplicating its documents', () => {
    const src = read('lib/toolExecutor.ts');
    expect(src).toContain('existingKbId');
    // The copy loop must be skipped when the documents are already in the
    // notebook being linked, or the user ends up with two libraries of the same
    // files and no idea which one the project reads.
    expect(src).toContain('documentIds.length > 0 && notebook?.id && !existingKbId');
  });
});
