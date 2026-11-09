/**
 * A project-scoped cloud turn must be able to ENUMERATE its linked notebooks
 * without reading the portfolio.
 *
 * Live G9 run (2026-11-09): `list_knowledge_bases` had no project argument and
 * was classified as a portfolio read, so the egress gate refused it — correctly,
 * but uselessly: Atlas could not tell which notebooks the project owned, and the
 * owner saw a security refusal instead of the work. The safe form is the
 * project-scoped one: `project_get_linked_knowledge_bases`, filtered by the link
 * table, under the authorized project. The global catalogue stays reachable only
 * when the turn is not project-scoped.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER = '11111111-2222-4333-8444-555555555555';

const LINKED = [
  { id: 'kb-fundargerdir', name: 'Fundargerðir', documentCount: 13 },
  { id: 'kb-skjol', name: 'Ölgerðin — skjöl', documentCount: 53 },
];
const DOCS: Record<string, any[]> = {
  'kb-fundargerdir': [
    { id: 'd1', name: 'G9 - Hönnunarfundur - nr 006 - 20261027', createdAt: 1, updatedAt: 300 },
    { id: 'd2', name: 'G9 - Hönnunarfundur - nr 007 - 20261103', createdAt: 2, updatedAt: 200 },
  ],
  'kb-skjol': [{ id: 'd3', name: 'Verkefnalýsing', createdAt: 1, updatedAt: 100 }],
};

let calls: string[] = [];
const invoke = vi.fn(async (command: string, args: any) => {
  calls.push(command);
  const id = typeof args === 'string' ? args : args?.id;
  switch (command) {
    case 'project:getLinkedKnowledgeBases':
      return id === PROJECT ? [...LINKED] : [];
    case 'knowledgebase:listDocuments':
      return DOCS[id] ?? [];
    case 'knowledgebase:list':
      return [
        { id: 'kb-fundargerdir', name: 'Fundargerðir' },
        { id: 'kb-skjol', name: 'Ölgerðin — skjöl' },
        { id: 'kb-global', name: 'Unrelated portfolio notebook' },
      ];
    case 'project:list':
      return [{ id: PROJECT, name: 'G9 - Ölgerðin' }];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  calls = [];
  invoke.mockClear();
});

const run = async (args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name: 'list_knowledge_bases', args } as any, {
    mutationAuthority: testAuthority(['list_knowledge_bases']),
  });
};

describe('project-scoped Notebook enumeration', () => {
  it('lists only the notebooks linked to the project, with document counts', async () => {
    const result = await run({ projectId: PROJECT });
    expect(result.content).toContain('2 notebook(s) linked to this project');
    expect(result.content).toContain('Fundargerðir');
    expect(result.content).toContain('Ölgerðin — skjöl');
    // The handler counts the linked notebook's actual documents (the
    // authoritative source), not a stored/declared counter.
    expect(result.content).toContain('2 document(s)');
    expect(result.content).toContain('1 document(s)');
    expect(result.content).toContain('search_knowledge_base');
    // The portfolio catalogue was NOT read.
    expect(calls).not.toContain('knowledgebase:list');
  });

  it('keeps the portfolio catalogue reachable when no project is scoped', async () => {
    const result = await run({});
    expect(result.content).toContain('3 knowledge bases');
    expect(result.content).toContain('Unrelated portfolio notebook');
    expect(calls).toContain('knowledgebase:list');
  });

  it('fails closed when the named project cannot be resolved', async () => {
    const result = await run({ projectId: 'project-that-does-not-exist' });
    expect(result.metadata).toMatchObject({ notApplied: true });
    expect(result.content).toContain('could not resolve');
    // It must not fall back to the portfolio catalogue, which would leak every
    // project's notebooks into a project-scoped turn.
    expect(calls).not.toContain('knowledgebase:list');
  });

  it('the egress gate binds the project-scoped form and refuses a different project', async () => {
    const { enforceCloudEgressScope } = await import('../lib/toolExecutor');
    const args: Record<string, unknown> = {};
    const refusal = await enforceCloudEgressScope(
      { name: 'list_knowledge_bases', args } as any,
      { cloudEgressProjectId: PROJECT } as any
    );
    expect(refusal).toBeNull();
    expect(args.projectId).toBe(PROJECT);

    const other = await enforceCloudEgressScope(
      { name: 'list_knowledge_bases', args: { projectId: OTHER } } as any,
      { cloudEgressProjectId: PROJECT } as any
    );
    expect(other?.content).toContain('authorized for one project only');
  });
});
