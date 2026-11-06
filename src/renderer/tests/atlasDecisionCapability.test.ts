/**
 * Decision records are project NOTES in ONE ATLAS.
 *
 * The live DeepSeek run classified "Skráðu ákvörðun …" as a note create and
 * offered `create_note`, but the model refused because no layer said that a
 * note IS the supported decision record. Separately, `list_notes` and
 * `search_notes` returned only a title, so a saved decision could not be read
 * back. These tests pin the CONNECT:
 *
 *   - the turn is classified as a note create, with a create:note grant;
 *   - the capability prompt tells the model to create a note and never claim a
 *     formal approval;
 *   - list/search return a bounded content excerpt;
 *   - the advertised project filter is actually applied (search used to ignore
 *     it, which could disclose another project's decision).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn, routeCapability, renderCapabilityForPrompt } from '../lib/atlasRuntime';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER = '1a2b3c4d-5e6f-4071-8293-a4b5c6d7e8f9';

const notes = [
  {
    id: 'n1',
    projectId: PROJECT,
    title: 'Ákvörðun: BREEAM Excellent',
    content: 'Notast verður við BREEAM Excellent fyrir skrifstofubygginguna. Ákvarðanataka: Elín Sigurðardóttir.',
    plainText: 'Notast verður við BREEAM Excellent fyrir skrifstofubygginguna. Ákvarðanataka: Elín Sigurðardóttir.',
    updatedAt: 1_760_000_000_000,
  },
  {
    id: 'n2',
    projectId: OTHER,
    title: 'Ákvörðun: önnur framkvæmd',
    content: 'Önnur ákvörðun sem á ekki að sjást í þessu verkefni.',
    plainText: 'Önnur ákvörðun sem á ekki að sjást í þessu verkefni.',
    updatedAt: 1_760_000_000_000,
  },
];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return [
        { id: PROJECT, name: 'Harbour Project' },
        { id: OTHER, name: 'Other Project' },
      ];
    case 'note:list':
      return args?.projectId
        ? notes.filter((n) => n.projectId === args.projectId)
        : [...notes];
    case 'note:search': {
      // Mirror Rust `note_search(query, project_id)`: one contiguous `%query%`
      // match AND the project filter in the query itself. This is why a
      // multi-word phrase used to find nothing even when every word was in the
      // note.
      const q = String(typeof args === 'string' ? args : args?.query ?? '').toLowerCase();
      const projectId = typeof args === 'string' ? undefined : args?.projectId;
      return notes.filter(
        (n) =>
          (!projectId || n.projectId === projectId) &&
          `${n.title} ${n.content} ${n.plainText}`.toLowerCase().includes(q)
      );
    }
    case 'assistant_open_loop_list':
      return [];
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
  invoke.mockClear();
});

async function execute(name: string, args: Record<string, any>, context?: Record<string, any>) {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name, args } as any, context as any);
}

describe('a decision is recorded as a project note', () => {
  const message =
    'Skráðu ákvörðun: notast verður við BREEAM Excellent fyrir skrifstofubygginguna. Ákvarðanataka: Elín Sigurðardóttir.';

  it('classifies the live request as a note create with a note grant', () => {
    const intent = classifyTurn(message);
    expect(intent.verb).toBe('write');
    expect(intent.registers.has('note')).toBe(true);
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: PROJECT },
    });
    expect(grants.some((g) => g.operation === 'create' && g.family === 'note')).toBe(true);
  });

  it('tells the model a decision is a note and forbids inventing formal approval', () => {
    const intent = classifyTurn(message);
    const decision = routeCapability(message, intent, { projectId: PROJECT });
    expect(decision.target).toBe('create_canonical_records');
    expect(decision.decisionAsNote).toBe(true);
    const prompt = renderCapabilityForPrompt(decision, 'cloud', true);
    expect(prompt).toContain('project NOTE');
    expect(prompt).toContain('create_note');
    expect(prompt).toMatch(/not a formally approved/i);
  });

  it('does not turn a read-only decisions question into a write', () => {
    const question = 'Hvaða ákvarðanir eru skráðar í verkefninu?';
    expect(classifyTurn(question).verb).not.toBe('write');
  });
});

describe('a saved decision can be retrieved and is project-scoped', () => {
  it('list_notes returns the decision content, not only the title', async () => {
    const res = await execute('list_notes', { projectId: PROJECT }, { projectId: PROJECT });
    expect(res.content).toContain('BREEAM Excellent');
    expect(res.content).toContain('Elín Sigurðardóttir');
    expect(res.content).not.toContain('Önnur ákvörðun');
  });

  it('list_notes resolves a project NAME instead of returning zero rows', async () => {
    const res = await execute('list_notes', { projectId: 'Harbour Project' }, { projectId: PROJECT });
    expect(res.content).toContain('BREEAM Excellent');
    expect(res.content).not.toContain('Önnur ákvörðun');
  });

  it('search_notes applies the advertised project filter', async () => {
    const res = await execute('search_notes', { query: 'ákvörðun', projectId: PROJECT }, { projectId: PROJECT });
    expect(res.content).toContain('BREEAM Excellent');
    expect(res.content).not.toContain('Önnur ákvörðun');
  });

  it('search_notes defaults to the conversation project', async () => {
    const res = await execute('search_notes', { query: 'ákvörðun' }, { projectId: PROJECT });
    expect(res.content).toContain('BREEAM Excellent');
    expect(res.content).not.toContain('Önnur ákvörðun');
  });

  it('finds a decision from a multi-word phrase whose exact order is absent', async () => {
    const res = await execute(
      'search_notes',
      { query: 'BREEAM Excellent ákvörðun', projectId: PROJECT },
      { projectId: PROJECT }
    );
    expect(res.content).toContain('BREEAM Excellent');
    expect(res.content).not.toContain('Önnur ákvörðun');
  });
});

describe('a note read never widens to another project', () => {
  it('list_notes refuses an unknown project name instead of listing every project', async () => {
    const res = await execute(
      'list_notes',
      { projectId: 'Project That Does Not Exist' },
      { projectId: PROJECT }
    );
    expect(res.content).toContain('did not read any notes');
    expect(res.content).toContain('NOT a zero result');
    expect(res.content).not.toContain('BREEAM Excellent');
    expect(res.content).not.toContain('Önnur ákvörðun');
    expect(res.metadata?.outcomeCode).toBe('TARGET_NOT_FOUND');
  });

  it('list_notes refuses a model-supplied different project when the user named one', async () => {
    const res = await execute(
      'list_notes',
      { projectId: OTHER },
      {
        projectId: PROJECT,
        projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'Harbour Project' },
      }
    );
    expect(res.content).toContain('scoped to a different project');
    expect(res.content).not.toContain('Önnur ákvörðun');
    expect(res.metadata?.outcomeCode).toBe('PROJECT_SCOPE_CONFLICT');
  });

  it('search_notes refuses an empty query instead of scanning the whole table', async () => {
    const res = await execute('search_notes', { query: '   ' }, { projectId: PROJECT });
    expect(res.content).toContain('must not be empty');
    expect(res.content).toContain('Nothing was changed');
    expect(res.metadata?.outcomeCode).toBe('INVALID_ARGUMENT');
  });

  it('search_notes refuses a different project when the user named one', async () => {
    const res = await execute(
      'search_notes',
      { query: 'ákvörðun', projectId: OTHER },
      {
        projectId: PROJECT,
        projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'Harbour Project' },
      }
    );
    expect(res.content).toContain('scoped to a different project');
    expect(res.content).not.toContain('Önnur ákvörðun');
    expect(res.metadata?.outcomeCode).toBe('PROJECT_SCOPE_CONFLICT');
  });

  it('search_notes passes the project filter into the query itself', async () => {
    invoke.mockClear();
    await execute('search_notes', { query: 'ákvörðun' }, { projectId: PROJECT });
    const searchCalls = invoke.mock.calls.filter(([command]) => command === 'note:search');
    expect(searchCalls.length).toBeGreaterThan(0);
    expect(searchCalls[0][1]).toMatchObject({ query: 'ákvörðun', projectId: PROJECT });
  });
});

describe('an empty open-loop list is not an all-clear', () => {
  it('says a task/RFI/risk may already be the obligation', async () => {
    const res = await execute('list_open_loops', { projectId: PROJECT }, { projectId: PROJECT });
    expect(res.content).toContain('No unresolved open loops');
    expect(res.content).toContain('NOT an all-clear');
    expect(res.content).toContain('task, RFI, risk or deliverable');
  });
});
