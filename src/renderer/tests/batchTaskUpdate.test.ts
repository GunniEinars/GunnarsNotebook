/**
 * A re-baseline is one intent, so it should be one call.
 *
 * Asked to re-baseline Ölgerðin, Atlas issued twelve independent `update_task`
 * calls — twelve independent chances to guess an id, with no shared listing
 * between them. It guessed every time (`Ölgerðin-1`, then `<projectId>-1`), all
 * twelve refused, and the user saw a wall of identical refusals.
 *
 * `update_tasks` resolves every row against ONE listing and reports each outcome
 * separately: matched rows are written, unmatched rows are refused by name, and
 * a partial batch is described honestly rather than rounded to success.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '64517cf7-c161-4300-b131-af1733ba92c4';
const OTHER_PROJECT = '11111111-2222-4333-8444-555555555555';

let tasks: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'task:list':
      return args?.projectId ? tasks.filter((t) => t.projectId === args.projectId) : [...tasks];
    case 'project:list':
      return [
        { id: PROJECT, name: 'Ölgerðin' },
        { id: OTHER_PROJECT, name: 'Menningarhús' },
      ];
    case 'task:update': {
      const row = tasks.find((t) => t.id === args.id);
      if (!row) throw new Error('Task not found');
      Object.assign(row, args.data);
      return { ...row };
    }
    case 'task:get':
      return tasks.find((t) => t.id === args) ?? null;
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

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

beforeEach(() => {
  tasks = [
    { id: id(1), title: 'Stálvirki og útveggir', status: 'todo', dueDate: 1_770_000_000_000, projectId: PROJECT },
    { id: id(2), title: 'Lagnir og loftræsing', status: 'todo', dueDate: 1_770_000_000_000, projectId: PROJECT },
    { id: id(3), title: 'Frágangur innanhúss', status: 'todo', dueDate: 1_770_000_000_000, projectId: PROJECT },
    // Same title in another project — scoping must keep them apart.
    { id: id(4), title: 'Stálvirki og útveggir', status: 'todo', dueDate: null, projectId: OTHER_PROJECT },
  ];
  invoke.mockClear();
});

const run = async (args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name: 'update_tasks', args } as any, {
    mutationAuthority: testAuthority(['update_tasks']),
  });
};

describe('update_tasks', () => {
  it('re-schedules a whole phase in one call', async () => {
    const res = await run({
      projectId: PROJECT,
      updates: [
        { id: id(1), dueDate: '2026-11-30', startDate: '2026-10-16' },
        { id: id(2), dueDate: '2026-12-15' },
        { id: id(3), dueDate: '2027-01-30' },
      ],
    });

    expect(res.content).toContain('Re-scheduled 3 of 3');
    expect(tasks[0].dueDate).not.toBe(1_770_000_000_000);
    expect(tasks[1].dueDate).not.toBe(1_770_000_000_000);
    expect(tasks[2].dueDate).not.toBe(1_770_000_000_000);
  });

  it('resolves rows by exact title when no id is given', async () => {
    const res = await run({
      projectId: PROJECT,
      updates: [{ targetName: 'Lagnir og loftræsing', status: 'in-progress' }],
    });

    expect(res.content).toContain('Re-scheduled 1 of 1');
    expect(tasks[1].status).toBe('in-progress');
  });

  it('scopes to the named project, so a shared title is not ambiguous', async () => {
    const res = await run({
      _projectName: 'Ölgerðin',
      updates: [{ targetName: 'Stálvirki og útveggir', status: 'done' }],
    });

    expect(res.content).toContain('Re-scheduled 1 of 1');
    expect(tasks[0].status).toBe('done');
    expect(tasks[3].status).toBe('todo'); // the other project is untouched
  });

  it('applies the rows it can match and refuses the rest by name', async () => {
    const res = await run({
      projectId: PROJECT,
      updates: [
        { id: id(1), dueDate: '2026-11-30' },
        { id: `${PROJECT}-2`, dueDate: '2026-12-15' }, // the invented id from the transcript
        { targetName: 'Ekkert svona verk', dueDate: '2027-01-30' },
      ],
    });

    expect(res.content).toContain('Re-scheduled 1 of 3');
    expect(res.content).toContain('2 not changed');
    expect(res.content).toContain(`${PROJECT}-2`);
    expect(res.content).toContain('Ekkert svona verk');
    expect(res.content).toMatch(/do NOT guess an id/i);
    expect(tasks[0].dueDate).not.toBe(1_770_000_000_000);
  });

  it('a batch where nothing matched is a refusal, not a partial success', async () => {
    const res = await run({
      projectId: PROJECT,
      updates: [{ id: `${PROJECT}-1` }, { id: `${PROJECT}-2` }],
    });

    expect(res.content).toContain('Nothing was changed.');
    expect(res.metadata?.notApplied).toBe(true);
    expect(tasks.every((t) => t.status === 'todo')).toBe(true);
  });

  it('reports the row that was written, not the row that was asked for', async () => {
    const res = await run({
      projectId: PROJECT,
      updates: [{ id: id(3), status: 'blocked' }],
    });

    expect(res.content).toContain('Frágangur innanhúss');
    expect(res.content).toContain('status blocked');
  });

  it('does not apply a lookup title as a rename', async () => {
    await run({
      projectId: PROJECT,
      updates: [{ title: 'Lagnir og loftræsing', status: 'review' }],
    });

    expect(tasks[1].status).toBe('review');
    expect(tasks[1].title).toBe('Lagnir og loftræsing');
  });

  it('refuses an empty batch rather than reporting success over nothing', async () => {
    const res = await run({ projectId: PROJECT, updates: [] });
    expect(res.metadata?.notApplied).toBe(true);
  });

  /**
   * The user should not be the one who spots that four tasks are still in the
   * past. After a partial re-baseline they had to come back with "4 tasks are
   * still outdated" — work the tool can check itself.
   */
  describe('checks its own work', () => {
    it('names the tasks still dated in the past after the batch', async () => {
      const res = await run({
        projectId: PROJECT,
        updates: [{ id: id(1), dueDate: '2027-11-30' }],
      });

      expect(res.content).toContain('Still dated in the past');
      // The two it did not touch are named, with their ids.
      expect(res.content).toContain('Lagnir og loftræsing');
      expect(res.content).toContain('Frágangur innanhúss');
      expect(res.content).toContain(id(2));
      // The one just moved into the future is not.
      expect(res.content).not.toMatch(/Still dated in the past[\s\S]*Stálvirki/);
    });

    it('says nothing when the whole scope is current', async () => {
      const res = await run({
        projectId: PROJECT,
        updates: [
          { id: id(1), dueDate: '2027-11-30' },
          { id: id(2), dueDate: '2027-12-15' },
          { id: id(3), dueDate: '2028-01-30' },
        ],
      });

      expect(res.content).toContain('Re-scheduled 3 of 3');
      expect(res.content).not.toContain('Still dated in the past');
    });
  });
});
