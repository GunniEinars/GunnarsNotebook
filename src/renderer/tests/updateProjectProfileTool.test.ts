/**
 * `update_project_profile` — the write path for the durable per-project profile.
 * Same resolution contract as every other register update: resolve by id or
 * name, refuse rather than guess when ambiguous or unknown. Merges into
 * `metadata.profile` without clobbering unrelated metadata keys, since
 * `project:update` replaces the whole `metadata` value if the key is present
 * at all — read-merge-write is the executor's job, not Rust's.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

let projects: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return [...projects];
    case 'project:get':
      return projects.find((p) => p.id === args.id) ? { ...projects.find((p) => p.id === args.id) } : null;
    case 'project:update': {
      const row = projects.find((p) => p.id === args.id);
      if (!row) return null;
      Object.assign(row, args.data);
      return { ...row };
    }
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
  projects = [
    { id: PROJECT_A, name: 'Menningarhúsið', metadata: { attachedFolder: '/site/menningar' } },
    { id: PROJECT_B, name: 'Ölgerðin', metadata: {} },
  ];
  invoke.mockClear();
});

const run = async (args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name: 'update_project_profile', args } as any, {
    mutationAuthority: testAuthority(['update_project_profile']),
  });
};

describe('update_project_profile resolves like every other register update', () => {
  it('finds a project by name and writes only that row', async () => {
    const res = await run({ id: 'Menningarhúsið', contractType: 'Fixed-price ÍST 35' });

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toContain('Menningarhúsið');
    expect(projects[0].metadata.profile.contractType).toBe('Fixed-price ÍST 35');
    expect(projects[1].metadata.profile).toBeUndefined();
  });

  it('accepts a real project id', async () => {
    await run({ id: PROJECT_B, currentPhase: 'Tender' });
    expect(projects[1].metadata.profile.currentPhase).toBe('Tender');
  });

  it('refuses when the reference matches no project', async () => {
    const res = await run({ id: 'Nonexistent Project', contractType: 'Unit-rate' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed.$/);
    expect(projects.every((p) => !p.metadata.profile)).toBe(true);
  });

  it('refuses when no fields are supplied at all', async () => {
    const res = await run({ id: 'Ölgerðin' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed.$/);
  });

  it('never clobbers unrelated metadata already on the project', async () => {
    await run({ id: 'Menningarhúsið', priorityNotes: 'Watch cost variance closely' });
    expect(projects[0].metadata.attachedFolder).toBe('/site/menningar');
    expect(projects[0].metadata.profile.priorityNotes).toBe('Watch cost variance closely');
  });

  it('merging a second field preserves the first', async () => {
    await run({ id: 'Ölgerðin', contractType: 'Fixed-price' });
    await run({ id: 'Ölgerðin', currentPhase: 'Construction' });
    expect(projects[1].metadata.profile.contractType).toBe('Fixed-price');
    expect(projects[1].metadata.profile.currentPhase).toBe('Construction');
  });
});
