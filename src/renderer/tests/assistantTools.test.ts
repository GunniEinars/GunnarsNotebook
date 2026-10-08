/**
 * The assistant-memory TOOLS: `list_open_loops`, `resolve_open_loop`,
 * `add_project_alias`.
 *
 * The rules under test are the ones that keep memory from being the model's:
 *
 *   • reading is free; resolving one loop is a DELIBERATE act on a loop the user
 *     named, and it refuses an unknown id rather than inventing one;
 *   • a Frozen or Closed project's loop is not managed — the SAME lifecycle gate
 *     every project write passes;
 *   • an alias is written only when the project it means is resolvable, and the
 *     refusal when it is not asks instead of storing a bad mapping.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AssistantOpenLoop } from '../lib/bindings';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

let loops: AssistantOpenLoop[] = [];
let lifecycle = 'active';
let projectStatus = 'active';
const updates: any[] = [];
const aliasUpserts: any[] = [];

const loop = (over: Partial<AssistantOpenLoop> = {}): AssistantOpenLoop =>
  ({
    id: 'loop-1',
    projectId: PROJECT,
    kind: 'decision_needed',
    state: 'open',
    summary: 'Confirm basement compartmentation',
    detail: '',
    ownerKind: 'user',
    ownerContactId: null,
    ownerName: 'Gunnar',
    waitingOnContactId: null,
    waitingOnName: '',
    dueAt: null,
    canonicalEntityType: '',
    canonicalEntityId: '',
    sourceKind: 'communication',
    sourceId: 'comm-1',
    sourceQuote: 'please confirm before Friday',
    sourceAt: 1,
    dedupeKey: 'k',
    createdAt: 1,
    updatedAt: 1,
    lastEvidenceAt: 1,
    resolvedAt: null,
    resolutionSourceId: null,
    resolutionNote: '',
    ...over,
  }) as unknown as AssistantOpenLoop;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'assistant_open_loop_list': {
      let rows = loops;
      if (args?.projectId) rows = rows.filter((l) => l.projectId === args.projectId);
      if (!args?.includeTerminal) rows = rows.filter((l) => l.state !== 'resolved' && l.state !== 'superseded');
      return rows.slice(0, Number(args?.limit) || 50);
    }
    case 'assistant_open_loop_get':
      return loops.find((l) => l.id === args?.id) ?? null;
    case 'assistant_open_loop_update': {
      const row = loops.find((l) => l.id === args?.id);
      if (!row) throw new Error('no open loop with that id');
      updates.push({ id: args.id, data: args.data });
      return { ...row, ...args.data, state: args.data.state };
    }
    case 'assistant_open_loop_upsert':
      return { ...loop(), ...args.data };
    case 'assistant_alias_upsert': {
      aliasUpserts.push(args.data);
      return { id: 'a-1', ...args.data, createdAt: 1, updatedAt: 1 };
    }
    case 'project:list':
      return [
        {
          id: PROJECT,
          name: 'Menningarhús í Skagafirði',
          projectNr: '25150001',
          status: projectStatus,
          lifecycle,
        },
      ];
    case 'project:get':
      return { id: PROJECT, name: 'Menningarhús í Skagafirði', projectNr: '25150001', status: projectStatus, lifecycle };
    case 'contact:list':
      return [];
    case 'communication_search':
      return [];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const run = async (name: string, args: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return (await toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['add_project_alias', 'resolve_open_loop']),
  })) as { content: string; metadata?: any };
};

beforeEach(() => {
  loops = [loop()];
  lifecycle = 'active';
  projectStatus = 'active';
  updates.length = 0;
  aliasUpserts.length = 0;
  invoke.mockClear();
});

describe('list_open_loops', () => {
  it('lists live loops with their id, kind, owner, due date and evidence', async () => {
    const res = await run('list_open_loops', {});
    expect(res.content).toContain('[id:loop-1]');
    expect(res.content).toContain('decision_needed');
    expect(res.content).toContain('owner Gunnar');
    expect(res.content).toContain('please confirm before Friday');
    expect(res.content).toContain('Menningarhús í Skagafirði');
  });

  it('says so plainly when there is nothing unresolved', async () => {
    loops = [];
    const res = await run('list_open_loops', {});
    expect(res.content).toContain('No unresolved open loops');
  });

  it('hides resolved history unless it is asked for', async () => {
    loops = [loop({ id: 'l-open' }), loop({ id: 'l-done', state: 'resolved', summary: 'Done thing' })];
    const hidden = await run('list_open_loops', {});
    expect(hidden.content).not.toContain('l-done');
    const shown = await run('list_open_loops', { includeResolved: true });
    expect(shown.content).toContain('l-done');
  });
});

describe('resolve_open_loop', () => {
  it('closes ONE loop the user named, with a note', async () => {
    const res = await run('resolve_open_loop', { id: 'loop-1', state: 'resolved', note: 'svarað í morgun' });
    expect(res.content).toContain('resolved');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      id: 'loop-1',
      data: { state: 'resolved', resolutionNote: 'svarað í morgun' },
    });
  });

  it('refuses an id it cannot find rather than pretending', async () => {
    const res = await run('resolve_open_loop', { id: 'nope' });
    expect(res.content).toContain('No open loop');
    expect(res.content).toContain('Nothing was changed.');
    expect(updates).toHaveLength(0);
  });

  it('refuses with no id — the loop is chosen, not guessed', async () => {
    const res = await run('resolve_open_loop', {});
    expect(res.content).toContain('Which loop?');
    expect(updates).toHaveLength(0);
  });

  it('refuses a state outside the vocabulary', async () => {
    const res = await run('resolve_open_loop', { id: 'loop-1', state: 'finished' });
    expect(res.content).toContain('not a state I can set');
    expect(updates).toHaveLength(0);
  });

  it('does NOT manage a loop on a FROZEN project — the same gate every write passes', async () => {
    lifecycle = 'frozen';
    const res = await run('resolve_open_loop', { id: 'loop-1' });
    expect(res.content.toLowerCase()).toContain('frozen');
    expect(updates).toHaveLength(0);
  });

  it('does NOT manage a loop on a COMPLETED project', async () => {
    projectStatus = 'completed';
    const res = await run('resolve_open_loop', { id: 'loop-1' });
    expect(res.content.length).toBeGreaterThan(0);
    expect(updates).toHaveLength(0);
  });
});

describe('add_project_alias', () => {
  it('remembers a shorthand the user confirmed, pointing at the canonical project', async () => {
    const res = await run('add_project_alias', { alias: 'm-húsið', projectId: PROJECT, evidence: 'notandi sagði' });
    expect(aliasUpserts).toHaveLength(1);
    expect(aliasUpserts[0]).toMatchObject({
      projectId: PROJECT,
      alias: 'm-húsið',
      aliasKey: 'mhús',
      source: 'user',
    });
    expect(res.content).toContain('Remembered');
  });

  it('resolves the project by NAME too', async () => {
    await run('add_project_alias', { alias: 'm-húsið', projectName: 'Menningarhús í Skagafirði' });
    expect(aliasUpserts).toHaveLength(1);
    expect(aliasUpserts[0].projectId).toBe(PROJECT);
  });

  it('asks instead of guessing when the project cannot be told', async () => {
    const res = await run('add_project_alias', { alias: 'm-húsið', projectName: 'Eitthvað óþekkt verkefni' });
    expect(res.content).toContain('remembered nothing');
    expect(aliasUpserts).toHaveLength(0);
  });

  it('refuses with no alias at all', async () => {
    const res = await run('add_project_alias', { projectId: PROJECT });
    expect(res.content).toContain('What should I remember?');
    expect(aliasUpserts).toHaveLength(0);
  });

  it('does NOT extend a FROZEN project — the same gate as every other write', async () => {
    lifecycle = 'frozen';
    const res = await run('add_project_alias', { alias: 'm-húsið', projectId: PROJECT });
    expect(res.content.toLowerCase()).toContain('frozen');
    expect(aliasUpserts).toHaveLength(0);
    lifecycle = 'active';
  });
});

describe('the loop tools are advertised and gated', () => {
  it('every one is in the schema catalogue and passes the dispatch gate', async () => {
    const { getChatTools } = await import('../lib/toolSchemas');
    const names = getChatTools().map((t) => t.function.name);
    for (const name of ['list_open_loops', 'resolve_open_loop', 'add_project_alias', 'search_communications']) {
      expect(names, name).toContain(name);
    }
  });

  it('the memory READS never narrate as writes', async () => {
    const src = await import('node:fs').then((fs) =>
      fs.readFileSync('src/renderer/lib/autonomousAgent/reportingLayer.ts', 'utf8'),
    );
    expect(src).toContain("'search_communications', 'list_communications', 'list_open_loops'");
  });
});
