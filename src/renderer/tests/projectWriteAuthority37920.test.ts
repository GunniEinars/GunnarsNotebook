/**
 * P2-3 / Commit Group C — a project-less global-chat write must not silently
 * pick a project.
 *
 * Reproduced against a throwaway copy of the live database: a create with no
 * project named landed in "the only Active project". An Active lifecycle is not
 * USUALLY selection — the only project that exists is not the project the user
 * chose.
 *
 * A project-scoped canonical write requires ONE of:
 *   1. the active/current project the user is on (context.projectId),
 *   2. a project explicitly named/numbered by the user and resolved canonically,
 *   3. an explicit confirmation after deterministic project resolution.
 *
 * Reads are unaffected (`list_projects` still works).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

let projects: Array<{ id: string; name: string }>;
let created: Array<Record<string, any>>;

const projectIdOf = (args: any): string | undefined =>
  args?.data?.projectId ?? args?.projectId;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return [...projects];
    case 'project:get': {
      const id = typeof args === 'string' ? args : args?.id;
      return projects.find((p) => p.id === id) ?? null;
    }
    case 'task:list':
      return [];
    case 'rfi:list':
      return [];
    case 'task:create':
      created.push(args);
      return { id: uuid(90), ...(args?.data ?? args), projectId: projectIdOf(args) };
    case 'rfi:create':
      created.push(args);
      return { id: uuid(91), ...(args?.data ?? args), projectId: projectIdOf(args) };
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (c: string, a: any) => invoke(c, a),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  projects = [
    { id: P1, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' },
    { id: P2, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' },
  ];
  created = [];
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>, context?: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['create_rfi', 'create_task']),
    ...(context ?? {}),
  });
};

describe('C4 — project write authority matrix', () => {
  it('global chat + ONE active project: refuses, never picks the only project', async () => {
    projects = [projects[0]];
    const res = await run('create_task', { title: 'Nýtt verkefni' }, {});

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(created).toEqual([]);
  });

  it('global chat + TWO active projects: refuses', async () => {
    const res = await run('create_task', { title: 'Nýtt verkefni' }, {});

    expect(res.metadata?.notApplied).toBe(true);
    expect(created).toEqual([]);
  });

  it('the active project surface authorises the write', async () => {
    const res = await run('create_task', { title: 'Nýtt verkefni' }, { projectId: P1 });

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(created.length).toBe(1);
    expect(projectIdOf(created[0])).toBe(P1);
  });

  it('an explicit project id in the call authorises the write', async () => {
    const res = await run('create_task', { title: 'Nýtt verkefni', projectId: P2 }, {});

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(projectIdOf(created[0])).toBe(P2);
  });

  it('an explicit project name authorises the write', async () => {
    await run('create_task', { title: 'Nýtt verkefni', _projectName: 'Menningarhúsið' }, {});

    expect(projectIdOf(created[0])).toBe(P2);
  });

  it('one project, named explicitly, still works', async () => {
    projects = [projects[0]];
    await run('create_task', { title: 'Nýtt verkefni', _projectName: 'G9 - Ölgerðin' }, {});

    expect(created.length).toBe(1);
    expect(projectIdOf(created[0])).toBe(P1);
  });

  it('applies to registers too: project-less create_rfi refuses with one project', async () => {
    projects = [projects[0]];
    const res = await run('create_rfi', { subject: 'Próf', rfiNo: 'RFI-001' }, {});

    expect(res.metadata?.notApplied).toBe(true);
    expect(created).toEqual([]);
  });

  it('registers write when the project is named', async () => {
    await run('create_rfi', { subject: 'Próf', rfiNo: 'RFI-001', _projectName: 'Menningarhúsið' }, {});

    expect(created.length).toBe(1);
    expect(projectIdOf(created[0])).toBe(P2);
  });
});
