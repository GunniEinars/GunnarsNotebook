/**
 * Phase 1D — chat/form parity.
 *
 * For the SAME user-supplied fields, the row Atlas writes must carry the same
 * canonical user-domain values a form writes. The form is represented by the
 * exact IPC payload the register page sends to the same Rust command; Atlas is
 * driven through the real `toolExecutor`. Only user-domain fields are compared.
 *
 * Documented, allowed differences: id, created/updated timestamps, the
 * attachment/audit metadata an Atlas create adds, application-owned RFI
 * numbering, and any field the register itself defaults.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

type Capture = { command: string; args: any };
let captures: Capture[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  captures.push({ command, args });
  if (command === 'project:list') {
    return [{ id: P1, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' }];
  }
  if (command.endsWith(':list') || command.endsWith('_list')) return [];
  if (command.includes('create')) {
    const data = args && typeof args === 'object' && 'data' in args ? args.data : args;
    return { id: 'created-1', projectId: data?.projectId, ...data };
  }
  if (command === 'task:get') return null;
  return null;
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, {
    mutationAuthority: testAuthority([
      'create_task',
      'create_rfi',
      'create_risk',
      'create_submittal',
      'create_deliverable',
      'create_coordination_milestone',
    ]),
    ...(ctx ?? {}),
  });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  captures = [];
  invoke.mockClear();
});

const runAtlas = async (name: string, args: Record<string, unknown>, rawUserMessage: string) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return withAuth(toolExecutor, { name, args } as any, { projectId: P1, rawUserMessage } as any);
};

const atlasPayload = (channel: string) => {
  const c = captures.find((x) => x.command === channel);
  if (!c) return undefined;
  return c.args && typeof c.args === 'object' && 'data' in c.args ? c.args.data : c.args;
};

interface ParityCase {
  label: string;
  channel: string;
  atlas: { tool: string; args: Record<string, unknown>; message: string };
  /** The exact payload the register page sends for the same fields. */
  form: Record<string, unknown>;
  /** Canonical user-domain fields that MUST agree. */
  compare: string[];
}

const CASES: ParityCase[] = [
  {
    label: 'task',
    channel: 'task:create',
    atlas: { tool: 'create_task', args: { title: 'Steypa kjallara', status: 'in_progress', priority: 'high' }, message: 'búðu til verkþátt steypa kjallara, í vinnslu, forgang háan' },
    form: { title: 'Steypa kjallara', status: 'in-progress', priority: 'high' },
    compare: ['title', 'status', 'priority'],
  },
  {
    label: 'rfi',
    channel: 'rfi:create',
    atlas: { tool: 'create_rfi', args: { subject: 'Frágangur', question: 'Hvað er rétt?', rfiNo: 'RFI-009', priority: 'high' }, message: 'stofnaðu RFI-009 um frágang, forgang háan' },
    form: { subject: 'Frágangur', question: 'Hvað er rétt?', rfiNo: 'RFI-009', priority: 'high' },
    compare: ['subject', 'question', 'rfiNo', 'priority'],
  },
  {
    label: 'risk',
    channel: 'risk:create',
    atlas: { tool: 'create_risk', args: { title: 'Seinkun', likelihood: 3, impact: 4, status: 'open' }, message: 'skráðu áhættu seinkun' },
    form: { title: 'Seinkun', likelihood: 3, impact: 4, status: 'open' },
    compare: ['title', 'likelihood', 'impact', 'status'],
  },
  {
    label: 'submittal',
    channel: 'submittal:create',
    atlas: { tool: 'create_submittal', args: { title: 'Efnissamþykkt', submittalNumber: 'SUB-003', status: 'submitted' }, message: 'skráðu efnisumsókn SUB-003, sent' },
    form: { title: 'Efnissamþykkt', submittalNumber: 'SUB-003', status: 'submitted' },
    compare: ['title', 'submittalNumber', 'status'],
  },
  {
    label: 'deliverable',
    channel: 'deliverable_create',
    atlas: { tool: 'create_deliverable', args: { title: 'Skýrsla', status: 'in_progress', priority: 'high' }, message: 'búðu til afurð skýrsla, í vinnslu, forgang háan' },
    form: { title: 'Skýrsla', status: 'in_progress', priority: 'high' },
    compare: ['title', 'status', 'priority'],
  },
  {
    label: 'coordination milestone',
    channel: 'coordinationMilestone:create',
    atlas: { tool: 'create_coordination_milestone', args: { name: 'Fokheld', status: 'upcoming' }, message: 'búðu til samræmingarhlið fokheld, framundan' },
    form: { name: 'Fokheld', status: 'upcoming' },
    compare: ['name', 'status'],
  },
];

describe('Phase 1D — chat/form parity on canonical user-domain fields', () => {
  it.each(CASES)('$label: Atlas and the form persist the same supplied fields', async (c) => {
    // The form's own IPC call.
    await invoke(c.channel, { ...c.form, projectId: P1 });
    const formPayload = atlasPayload(c.channel)!;

    // The same fields through Atlas.
    captures = [];
    const res = await runAtlas(c.atlas.tool, { ...c.atlas.args, projectId: P1 }, c.atlas.message);
    expect(res.metadata?.notApplied, `${c.atlas.tool}: ${res.content}`).toBeUndefined();
    const atlas = atlasPayload(c.channel)!;
    expect(atlas, `${c.atlas.tool} never reached ${c.channel}`).toBeDefined();

    for (const field of c.compare) {
      expect(atlas[field], `${c.label}.${field}`).toEqual(formPayload[field]);
    }
  });

  it('documents that the parity set covers the required registers', () => {
    const labels = CASES.map((c) => c.label);
    for (const required of ['task', 'rfi', 'risk', 'submittal', 'deliverable', 'coordination milestone']) {
      expect(labels).toContain(required);
    }
  });
});
