/**
 * A tool must return the data Atlas is asked to reason about.
 *
 * Asked "analyse the tasks for Ölgerðin and tell me why the dates are mostly
 * outdated", Atlas produced a confident schedule analysis — a baseline set
 * "during the planning phase", milestones slipping "February through July 2026",
 * and a dependency chain between the site inspections and "Hönnun
 * fullnaðarhönnunar".
 *
 * None of it came from the data. `list_tasks` returned `[status] title (ID: id)`
 * and `get_project_context` returned `[status] title` for five tasks. Neither
 * carried a single date. The model was asked a question about dates, given no
 * dates, and answered anyway.
 *
 * Grounding is not only a prompt rule — a tool that withholds the field the
 * question is about structurally forces the invention it is meant to prevent.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const DAY = 86_400_000;

let tasks: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'task:list':
      return args?.projectId ? tasks.filter((t) => t.projectId === args.projectId) : [...tasks];
    case 'project:list':
      return [{ id: PROJECT, name: 'Ölgerðin' }];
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
  const now = Date.now();
  tasks = [
    {
      id: 'c871a52b-f9bc-4763-9ecf-3b64776af6c5',
      title: 'Ástandsmat á botnplötu (BUR)',
      status: 'todo',
      priority: 'high',
      dueDate: now - 30 * DAY, // comfortably in the past
      projectId: PROJECT,
    },
    {
      id: '2ed8db26-becc-498b-baca-0c38d7cf7884',
      title: 'Forhönnun og teikningar',
      status: 'todo',
      priority: 'medium',
      dueDate: now + 30 * DAY,
      projectId: PROJECT,
    },
    {
      id: '75ca78e4-208d-44ae-a4fa-0b29a32931ac',
      title: 'Útboð og samningagerð',
      status: 'todo',
      dueDate: null, // genuinely unset — must say so, not omit
      projectId: PROJECT,
    },
  ];
  invoke.mockClear();
});

const listTasks = async () => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return (await toolExecutor.execute({ name: 'list_tasks', args: { projectId: PROJECT } } as any))
    .content;
};

describe('list_tasks gives Atlas the dates it is asked about', () => {
  it('states a due date for every task that has one', async () => {
    const out = await listTasks();

    const past = new Date(tasks[0].dueDate).toISOString().split('T')[0];
    const future = new Date(tasks[1].dueDate).toISOString().split('T')[0];
    expect(out).toContain(past);
    expect(out).toContain(future);
  });

  it('marks an overdue task as overdue rather than leaving the model to compare', async () => {
    const out = await listTasks();
    const overdueLine = out.split('\n').find((l) => l.includes('Ástandsmat'));

    expect(overdueLine).toContain('OVERDUE');
    // A future-dated task must not be flagged.
    expect(out.split('\n').find((l) => l.includes('Forhönnun'))).not.toContain('OVERDUE');
  });

  it('says "no due date" instead of silently omitting one', async () => {
    const out = await listTasks();
    expect(out.split('\n').find((l) => l.includes('Útboð'))).toContain('no due date');
  });

  it('anchors the list with today, so "outdated" is answerable', async () => {
    const out = await listTasks();
    expect(out).toContain(`today is ${new Date().toISOString().split('T')[0]}`);
  });

  it('still carries the id — resolving a write depends on it', async () => {
    const out = await listTasks();
    for (const t of tasks) expect(out).toContain(t.id);
  });
});
