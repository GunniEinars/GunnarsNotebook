/**
 * Regression coverage for the project-scoping invariant (Stage 1A).
 *
 * Proven live before this fix, against the REAL toolExecutor with two
 * projects (OPEN — the project the user has open — and OTHER, the most
 * recently touched):
 *
 *   create_task, no projectId in args, no ToolContext.projectId
 *     -> LANDED IN: OTHER                              (wrong project)
 *   create_task, WITH ToolContext.projectId = OPEN
 *     -> LANDED IN: OTHER                               (ignored entirely —
 *        the primary tool loop in agentController never passed it, and
 *        create_task never read it even when it was passed)
 *   create_rfi, WITH ToolContext.projectId = OPEN
 *     -> "Error: could not find project. Provide projectId directly."
 *
 * Every assertion below is against the ARTEFACT the executor actually wrote
 * to the mocked IPC layer — the row that landed, and which project it landed
 * in — never against the text of the resolver function.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

interface Row {
  [key: string]: any;
}

let projects: Array<{ id: string; name: string; updatedAt: number }>;
let rows: Record<string, Row[]>;
const created: Array<{ channel: string; data: any }> = [];
const updated: Array<{ channel: string; args: any }> = [];

function unwrap(args: any) {
  // Mirrors tauriAdapter's own `{ data: {...} }` wrapping convention for
  // *_create channels — some handlers pass the payload directly, some
  // through { data }. Tests read whichever shape actually arrived.
  return args && typeof args === 'object' && 'data' in args ? args.data : args;
}

const invoke = vi.fn(async (channel: string, args: any) => {
  if (channel === 'project:list') return [...projects];

  if (channel.endsWith(':list')) {
    const key = channel.replace(':list', '');
    const all = rows[key] || [];
    const pid = args?.projectId;
    return pid ? all.filter((r) => r.projectId === pid) : [...all];
  }

  if (channel.endsWith(':create')) {
    const key = channel.replace(':create', '');
    const data = unwrap(args);
    const row = { id: `${key}-${(rows[key]?.length ?? 0) + 1}`, ...data };
    rows[key] = [...(rows[key] || []), row];
    created.push({ channel, data: row });
    return row;
  }

  if (channel.endsWith(':update')) {
    const key = channel.replace(':update', '');
    const target = (rows[key] || []).find((r) => r.id === args.id);
    if (target) Object.assign(target, unwrap(args) ?? args.data ?? {});
    updated.push({ channel, args });
    return target ?? null;
  }

  // finance_row_create / deliverable_create use Rust-style snake_case
  // channel names with no colon — handle those explicitly.
  if (channel === 'finance_row_create') {
    const row = { id: `fin-${(rows.finance?.length ?? 0) + 1}`, ...args };
    rows.finance = [...(rows.finance || []), row];
    created.push({ channel, data: row });
    return row;
  }
  if (channel === 'time_entry:create') {
    const row = { id: `te-${(rows.timeEntry?.length ?? 0) + 1}`, ...args };
    rows.timeEntry = [...(rows.timeEntry || []), row];
    created.push({ channel, data: row });
    return row;
  }

  return null;
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, {
    mutationAuthority: testAuthority([
      'create_change_order',
      'create_contact',
      'create_coordination_milestone',
      'create_finance_row',
      'create_interface',
      'create_procurement_package',
      'create_rfi',
      'create_risk',
      'create_submittal',
      'create_task',
      'create_time_entry',
      'create_transmittal',
      'create_note',
      'create_event',
      'update_rfi',
      'update_task',
    ]),
    ...(ctx ?? {}),
  });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const OPEN = 'aaaaaaaa-1111-4111-8111-111111111111'; // the project the user has open
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222'; // most recently updated

beforeEach(() => {
  created.length = 0;
  updated.length = 0;
  rows = {};
  projects = [
    { id: OPEN, name: 'Menningarhúsið í Skagafirði', updatedAt: 10 },
    { id: OTHER, name: 'Ölgerðin', updatedAt: 99 }, // touched most recently
  ];
});

describe('project scoping — create_task', () => {
  it('lands in the ACTIVE project when nothing else is named, not the most recently updated one', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Steypuvinna' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(res.content).not.toMatch(/error/i);
    expect(created).toHaveLength(1);
    expect(created[0].data.projectId).toBe(OPEN);
  });

  it('the most recently modified project cannot steal the operation', async () => {
    // OTHER has the higher updatedAt; OPEN is what ToolContext names. If the
    // old "most recently updated" fallback were still live, this would land
    // in OTHER regardless of context.
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Frágangur á þakkanti' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(created[0].data.projectId).toBe(OPEN);
    expect(created[0].data.projectId).not.toBe(OTHER);
  });

  it('an explicit project name in the args outranks the active project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Verkfundur', _projectName: 'Ölgerðin' } },
      { sessionId: 's', projectId: OPEN } // active project is OPEN...
    );
    expect(created[0].data.projectId).toBe(OTHER); // ...but the user named OTHER
  });

  it('refuses clearly when neither the args nor the context name a project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Verkfundur' } },
      { sessionId: 's' } // no projectId in ToolContext, two projects exist
    );
    expect(created).toHaveLength(0);
    expect(res.content).toMatch(/error/i);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a single project in the whole workspace is NOT used without being asked', async () => {
    // P2-3 (3.79.20): the "only project in the workspace" silent default is gone.
    // An Active lifecycle is not USER SELECTION — the project-less global write
    // must refuse, not guess. (A write from the project's own page still works:
    // context.projectId is the active-project tier.)
    projects = [{ id: OPEN, name: 'Only Project', updatedAt: 1 }];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Verkfundur' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });

  it('a named project that does not exist is reported, not silently redirected to the active one', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Nonexistent Project Zzz' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(created).toHaveLength(0);
    expect(res.content).toMatch(/could not find.*project/i);
  });

  it('a hallucinated UUID projectId that matches no real project falls through to the active project rather than failing', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const fakeId = 'ffffffff-0000-4000-8000-000000000000';
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: fakeId } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(created[0].data.projectId).toBe(OPEN);
  });
});

describe('project scoping — register creates that used to hard-fail on a project page', () => {
  // Each of these hard-failed with "Error: could not find project. Provide
  // projectId directly." when run from a project's own page with no explicit
  // projectId in the model's tool call — proven live for create_rfi.
  const cases: Array<{ tool: string; args: Record<string, any>; channel: string }> = [
    { tool: 'create_rfi', args: { subject: 'Loftræsing í varðveisluhúsi' }, channel: 'rfi:create' },
    { tool: 'create_change_order', args: { title: 'Aukaverk — lagnir' }, channel: 'co:create' },
    { tool: 'create_risk', args: { title: 'Óvissa um snjóbræðslu' }, channel: 'risk:create' },
    { tool: 'create_submittal', args: { title: 'Efnissamþykkt — steypa' }, channel: 'submittal:create' },
    { tool: 'create_transmittal', args: { title: 'Vinnuteikningar Rev A' }, channel: 'transmittal:create' },
    { tool: 'create_procurement_package', args: { name: 'Raflagnir útboð' }, channel: 'procurementPackage:create' },
    { tool: 'create_coordination_milestone', args: { name: 'Fokheld' }, channel: 'coordinationMilestone:create' },
    {
      tool: 'create_interface',
      args: { providerLabel: 'Burðarþol', consumerLabel: 'Lagnir', title: 'Ídrátt í loftplötu' },
      channel: 'coordinationInterface:create',
    },
  ];

  for (const { tool, args, channel } of cases) {
    it(`${tool} succeeds from a project page with no explicit projectId, and lands in that project`, async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: tool, args },
        { sessionId: 's', projectId: OPEN }
      );
      expect(res.content, `${tool} refused: ${res.content}`).not.toMatch(/^error/i);
      const write = created.find((c) => c.channel === channel);
      expect(write, `${tool} never reached ${channel}`).toBeDefined();
      expect(write!.data.projectId).toBe(OPEN);
    });

    it(`${tool} refuses rather than mis-filing when neither args nor context name a project`, async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, { id: 'x', name: tool, args }, { sessionId: 's' });
      expect(created.find((c) => c.channel === channel)).toBeUndefined();
      expect(res.content).toMatch(/error/i);
    });
  }
});

describe('project scoping — money and hours', () => {
  it('create_finance_row no longer creates a row with an undefined projectId', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_finance_row', args: { name: 'Hönnun' } },
      { sessionId: 's' } // no project named anywhere, two projects exist
    );
    expect(created).toHaveLength(0);
    expect(res.content).toMatch(/error/i);
  });

  it('create_finance_row lands in the active project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_finance_row', args: { name: 'Hönnun' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(created[0].data.projectId).toBe(OPEN);
  });

  it('create_time_entry resolves the active project instead of hard-requiring one in the args', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_time_entry', args: { hours: 2, date: '2026-09-14' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(res.content).not.toMatch(/^error/i);
    expect(created[0].data.projectId).toBe(OPEN);
  });
});

describe('project scoping — contacts and meeting minutes stay project-optional', () => {
  it('create_contact does not require a project when none can be resolved', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_contact', args: { name: 'Jón Jónsson' } },
      { sessionId: 's' } // no context, two projects — must NOT refuse
    );
    expect(res.content).not.toMatch(/^error/i);
    expect(created).toHaveLength(1);
    expect(created[0].data.projects).toEqual([]);
  });

  it('create_contact still links to the active project when one is available', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_contact', args: { name: 'Jón Jónsson' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(created[0].data.projects).toEqual([OPEN]);
  });

  it('create_contact with an unresolvable NAMED project still refuses', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_contact', args: { name: 'Jón Jónsson', _projectName: 'Zzz Nonexistent' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(created).toHaveLength(0);
    expect(res.content).toMatch(/could not find.*project/i);
  });
});

describe('project scoping — updates: the active project breaks a cross-project tie', () => {
  it('update_task resolves the row in the ACTIVE project when the same title exists in two', async () => {
    rows.task = [
      { id: 't-open', title: 'Ástandsmat', projectId: OPEN, updatedAt: 1 },
      { id: 't-other', title: 'Ástandsmat', projectId: OTHER, updatedAt: 1 },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'update_task', args: { targetName: 'Ástandsmat', status: 'done' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(res.content).toMatch(/ástandsmat/i);
    expect(res.content).not.toMatch(/ambiguous|matches \d+/i);
    const write = updated.find((u) => u.channel === 'task:update');
    expect(write?.args.id).toBe('t-open');
  });

  it('update_task without an active project still refuses the ambiguous case (never guesses)', async () => {
    rows.task = [
      { id: 't-open', title: 'Ástandsmat', projectId: OPEN, updatedAt: 1 },
      { id: 't-other', title: 'Ástandsmat', projectId: OTHER, updatedAt: 1 },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'update_task', args: { targetName: 'Ástandsmat', status: 'done' } },
      { sessionId: 's' } // no active project
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
  });

  it('update_rfi (via resolveRegisterTarget) resolves the row in the active project on a cross-project tie', async () => {
    rows.rfi = [
      { id: 'r-open', subject: 'Breytingar á samningi', status: 'submitted', projectId: OPEN },
      { id: 'r-other', subject: 'Breytingar á samningi', status: 'submitted', projectId: OTHER },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'update_rfi', args: { targetName: 'Breytingar á samningi', status: 'closed' } },
      { sessionId: 's', projectId: OPEN }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    const write = updated.find((u) => u.channel === 'rfi:update');
    expect(write?.args.id).toBe('r-open');
  });

  it('an explicit projectId in the update args still outranks the active project', async () => {
    rows.task = [
      { id: 't-open', title: 'Ástandsmat', projectId: OPEN, updatedAt: 1 },
      { id: 't-other', title: 'Ástandsmat', projectId: OTHER, updatedAt: 1 },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'update_task', args: { targetName: 'Ástandsmat', status: 'done', projectId: OTHER } },
      { sessionId: 's', projectId: OPEN } // context says OPEN...
    );
    const write = updated.find((u) => u.channel === 'task:update');
    expect(write?.args.id).toBe('t-other'); // ...but the explicit arg says OTHER
  });
});

describe('project scoping — reads are unaffected by the new resolver', () => {
  it('list_tasks with an explicit projectId still returns only that project (baseline, unaffected by this fix)', async () => {
    rows.task = [
      { id: 't-open', title: 'A', projectId: OPEN },
      { id: 't-other', title: 'B', projectId: OTHER },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'list_tasks', args: { projectId: OPEN } },
      { sessionId: 's' }
    );
    expect(res.content).toContain('A');
    expect(res.content).not.toContain('"B"');
  });
});
