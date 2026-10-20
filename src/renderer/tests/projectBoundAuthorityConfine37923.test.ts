/**
 * v3.79.23 P0-C (2b-3C seam) — a project-bound NON-CHAT authority may not write
 * to an incorrect project when the model omits `projectId`.
 *
 * Source-proven before this checkpoint: a trusted non-chat executor (the
 * autonomous loop) declares a bounded authority for the project it manages, but
 * the model-produced call routinely omits the project (the loop's own examples
 * are `update_task {id, status}`). `authorizeMutation` then saw no `projectId`,
 * raised no PROJECT_MISMATCH, and the handler resolved the row with no project
 * constraint — so an id borrowed from another project could be written.
 *
 * The correction resolves the effective target's project identity BEFORE
 * authorisation: a project-container write must name the bound project by id,
 * and every other project-scoped row write is confined to the binding.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  authorizeMutation,
  createSystemAuthority,
} from '../lib/atlasRuntime/mutationAuthority';

const PROJECT_A = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const PROJECT_B = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';
const TASK_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TASK_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

let tasks: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
    case 'project_list':
      return [
        { id: PROJECT_A, name: 'Alpha', status: 'active', lifecycle: 'active' },
        { id: PROJECT_B, name: 'Beta', status: 'active', lifecycle: 'active' },
      ];
    case 'project:get':
    case 'project_get':
      return { id: PROJECT_A, name: 'Alpha', status: 'active', lifecycle: 'active', metadata: {} };
    case 'task:list':
    case 'task_list':
      return tasks.filter((t) => !args?.projectId || t.projectId === args.projectId);
    case 'task:update': {
      const row = tasks.find((t) => t.id === args.id);
      if (row) Object.assign(row, args.data ?? {});
      return row;
    }
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  tasks = [
    { id: TASK_A, projectId: PROJECT_A, title: 'A task', status: 'todo' },
    { id: TASK_B, projectId: PROJECT_B, title: 'B task', status: 'todo' },
  ];
  invoke.mockClear();
});

/** The autonomous loop's authority: bound to Project A, one tool. */
const boundAuthority = (tools: string[], extra: Record<string, unknown> = {}) =>
  createSystemAuthority({ subsystem: 'autonomous', projectId: PROJECT_A, tools, ...extra });

const wasWritten = (command: string) => invoke.mock.calls.some(([c]) => c === command);

describe('P0-C — a project-container write must target the bound project', () => {
  it('refuses update_project that names a DIFFERENT project id', () => {
    const auth = boundAuthority(['update_project']);
    const r = authorizeMutation(
      { name: 'update_project', args: { id: PROJECT_B, name: 'renamed' } },
      { mutationAuthority: auth }
    );
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('PROJECT_MISMATCH');
  });

  it('allows update_project that targets the bound project', () => {
    const auth = boundAuthority(['update_project']);
    const r = authorizeMutation(
      { name: 'update_project', args: { id: PROJECT_A, name: 'renamed' } },
      { mutationAuthority: auth }
    );
    expect(r.allowed).toBe(true);
  });

  it('refuses delete_project that names a different project', () => {
    const auth = boundAuthority(['delete_project']);
    const r = authorizeMutation({ name: 'delete_project', args: { id: PROJECT_B } }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('PROJECT_MISMATCH');
  });
});

describe('P0-C — the effective project identity is resolved onto the call', () => {
  it('names the bound project on a project-scoped write that omitted it', () => {
    const auth = boundAuthority(['update_rfi']);
    const args: Record<string, any> = { id: 'row-1', status: 'closed' };
    const r = authorizeMutation({ name: 'update_rfi', args }, { mutationAuthority: auth });
    expect(r.allowed).toBe(true);
    expect(args.projectId).toBe(PROJECT_A);
  });

  it('refuses a write that explicitly names another project', () => {
    const auth = boundAuthority(['update_rfi']);
    const r = authorizeMutation(
      { name: 'update_rfi', args: { id: 'row-1', projectId: PROJECT_B, status: 'closed' } },
      { mutationAuthority: auth }
    );
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('PROJECT_MISMATCH');
  });

  it('does NOT inject a project onto a tool that is not project-scoped', () => {
    const auth = boundAuthority(['send_telegram_message']);
    const args: Record<string, any> = { message: 'hello', project: 'Alpha' };
    const r = authorizeMutation({ name: 'send_telegram_message', args }, { mutationAuthority: auth });
    expect(r.allowed).toBe(true);
    expect(args.projectId).toBeUndefined();
  });

  it('leaves an already-approved, content-bound call exactly as approved', () => {
    const approved = { id: 'row-1', status: 'closed' };
    const auth = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: PROJECT_A,
      tools: ['update_rfi'],
      oneShot: true,
      boundArgs: approved,
    });
    const args: Record<string, any> = { id: 'row-1', status: 'closed' };
    const r = authorizeMutation({ name: 'update_rfi', args }, { mutationAuthority: auth });
    expect(r.allowed).toBe(true);
    expect(args.projectId).toBeUndefined();
  });
});

describe('P0-C — through the REAL executor: a wrong-project row write is refused', () => {
  it('refuses update_task whose id belongs to ANOTHER project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    // The autonomous loop sets no `projectId`/`projectScope`/`rawUserMessage` —
    // only the authority it manages.
    const auth = boundAuthority(['update_task']);
    const res = await toolExecutor.execute(
      { name: 'update_task', args: { id: TASK_B, status: 'done' } } as any,
      { mutationAuthority: auth, executionProjectId: PROJECT_A } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:update')).toBe(false);
    expect(tasks.find((t) => t.id === TASK_B)!.status).toBe('todo');
  });

  it('allows update_task whose id belongs to the bound project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const auth = boundAuthority(['update_task']);
    const res = await toolExecutor.execute(
      { name: 'update_task', args: { id: TASK_A, status: 'done' } } as any,
      { mutationAuthority: auth, executionProjectId: PROJECT_A } as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasWritten('task:update')).toBe(true);
    expect(tasks.find((t) => t.id === TASK_A)!.status).toBe('done');
  });
});
