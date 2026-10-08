/**
 * E1 — a destructive confirmation binds an EXACT canonical target.
 *
 * The reported gap: a delete proposal stored only the model's raw arguments, so
 * "yes" re-ran the executor with them and the row was RE-SELECTED at confirm
 * time. A title that had become ambiguous, or a second row created in between,
 * could send the confirmed delete somewhere else. This suite pins the contract:
 *
 *   • the target is resolved BEFORE the confirmation is shown;
 *   • the confirmation executes the STORED canonical id and nothing else;
 *   • a different id in the stored arguments cannot substitute it;
 *   • a row deleted between proposal and confirmation is not a false success;
 *   • a project frozen in between refuses without mutating.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d1';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

type Store = Record<string, any[]>;
let db: Store = {};

function storeFor(channel: string): any[] | null {
  const c = channel.toLowerCase();
  if (c.startsWith('rfi')) return db.rfi;
  if (c.startsWith('risk')) return db.risk;
  if (c.startsWith('task')) return db.task;
  if (c.startsWith('note')) return db.note;
  if (c.startsWith('co:')) return db.co;
  if (c.startsWith('submittal')) return db.submittal;
  if (c.startsWith('project')) return db.project;
  return null;
}

const invoke = vi.fn(async (command: string, args: any) => {
  const id = typeof args === 'string' ? args : args?.id;
  const store = storeFor(command);
  if (!store) return null;
  const c = command.toLowerCase();
  if (c.includes('list')) return [...store];
  if (c.includes('get')) return store.find((r) => r.id === id) ?? null;
  if (c.includes('delete')) {
    const before = store.length;
    const idx = store.findIndex((r) => r.id === id);
    if (idx >= 0) store.splice(idx, 1);
    return before - store.length;
  }
  return null;
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['delete_rfi']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  db = {
    project: [
      { id: P1, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' },
      { id: P2, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' },
    ],
    rfi: [
      { id: uuid(1), projectId: P1, rfiNo: 'RFI-004', subject: 'Frágangur á þakkanti', status: 'open' },
      { id: uuid(2), projectId: P2, rfiNo: 'RFI-007', subject: 'Lagnaleiðir í kjallara', status: 'open' },
    ],
    risk: [{ id: uuid(3), projectId: P1, title: 'Steypuvinna gæti tafist', status: 'open' }],
    task: [{ id: uuid(7), projectId: P1, title: 'V02 - Ákveða hlutinn', status: 'todo' }],
    note: [{ id: uuid(8), projectId: P1, title: 'Fundargerð 01.02', body: '' }],
    co: [{ id: uuid(5), projectId: P1, coNumber: 'CO-007', title: 'Viðbót', status: 'submitted' }],
    submittal: [{ id: uuid(6), projectId: P1, submittalNumber: 'SUB-001', title: 'Steyputeikningar', status: 'submitted' }],
  };
  invoke.mockClear();
});

describe('E1 — confirmedExecutionArgs binds the resolved target', () => {
  it('with a resolved target, only the canonical id survives', async () => {
    const { confirmedExecutionArgs } = await import('../lib/atlasRuntime/confirmationTarget');
    const args = confirmedExecutionArgs({
      resolvedTarget: { tool: 'delete_rfi', id: uuid(1), label: 'RFI-004', resolvedAt: 1 },
      // The model's original args name a DIFFERENT row — it must not survive.
      parameters: { id: uuid(2), targetName: 'RFI-007' },
    });
    expect(args).toEqual({ id: uuid(1) });
  });

  it('without a snapshot it forwards the original args (non-destructive path)', async () => {
    const { confirmedExecutionArgs } = await import('../lib/atlasRuntime/confirmationTarget');
    const args = confirmedExecutionArgs({ parameters: { id: uuid(2) } });
    expect(args).toEqual({ id: uuid(2) });
  });
});

describe('E1 — the target is resolved before the confirmation is offered', () => {
  it('resolves a name to its canonical id', async () => {
    const { resolveDeleteTargetForConfirmation } = await import('../lib/toolExecutor');
    const res = await resolveDeleteTargetForConfirmation('delete_rfi', { targetName: 'RFI-004' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.target.id).toBe(uuid(1));
    expect(res.target.projectId).toBe(P1);
    expect(res.target.label).toContain('RFI-004');
  });

  it('a fabricated id does not resolve — no proposal may be offered', async () => {
    const { resolveDeleteTargetForConfirmation } = await import('../lib/toolExecutor');
    const res = await resolveDeleteTargetForConfirmation('delete_rfi', { id: uuid(99) });
    expect(res.ok).toBe(false);
  });

  it('an ambiguous title refuses rather than picking one', async () => {
    db.rfi.push({ ...db.rfi[0], id: uuid(50) });
    const { resolveDeleteTargetForConfirmation } = await import('../lib/toolExecutor');
    const res = await resolveDeleteTargetForConfirmation('delete_rfi', { targetName: 'RFI-004' });
    expect(res.ok).toBe(false);
  });
});

describe('E1 — a substituted id cannot redirect the confirmed delete', () => {
  it('executes the stored canonical id even when the forwarded args name another row', async () => {
    const { resolveDeleteTargetForConfirmation } = await import('../lib/toolExecutor');
    const { confirmedExecutionArgs } = await import('../lib/atlasRuntime/confirmationTarget');
    const { toolExecutor } = await import('../lib/toolExecutor');

    // Proposal resolves to RFI-004 (uuid 1).
    const resolved = await resolveDeleteTargetForConfirmation('delete_rfi', { targetName: 'RFI-004' });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const target = { ...resolved.target, resolvedAt: Date.now() };

    // The confirmation turn tries to substitute RFI-007.
    const proposal = {
      resolvedTarget: target,
      parameters: { id: uuid(2), targetName: 'RFI-007' },
    };
    const res = await withAuth(toolExecutor, { name: 'delete_rfi', args: confirmedExecutionArgs(proposal) } as any);

    expect(res.metadata?.deleted).toBe(true);
    // RFI-004 (the stored target) is gone; RFI-007 is untouched.
    expect(db.rfi.some((r) => r.id === uuid(1))).toBe(false);
    expect(db.rfi.some((r) => r.id === uuid(2))).toBe(true);
  });

  it('a different register cannot be reached through the stored target', async () => {
    const { resolveDeleteTargetForConfirmation } = await import('../lib/toolExecutor');
    const { confirmedExecutionArgs } = await import('../lib/atlasRuntime/confirmationTarget');
    const { toolExecutor } = await import('../lib/toolExecutor');

    const resolved = await resolveDeleteTargetForConfirmation('delete_rfi', { targetName: 'RFI-004' });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    // The action key is stored separately; the executor always runs it against
    // the delete_rfi tool — a task id in the arguments resolves to no RFI.
    const proposal = {
      resolvedTarget: { ...resolved.target, resolvedAt: Date.now() },
      parameters: { id: uuid(7) },
    };
    // Tampering the register does not change the tool the proposal stored.
    const res = await withAuth(toolExecutor, { name: 'delete_rfi', args: confirmedExecutionArgs(proposal) } as any);
    expect(res.metadata?.deleted).toBe(true);
    expect(db.task.some((r) => r.id === uuid(7))).toBe(true);
    expect(db.rfi.some((r) => r.id === uuid(1))).toBe(false);
  });
});

describe('E1 — the world changing between proposal and confirmation', () => {
  it('a row deleted before the confirmation is not a false success', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    // Resolve the target, then remove the row before "yes".
    db.rfi = db.rfi.filter((r) => r.id !== uuid(1));

    const res = await withAuth(toolExecutor, { name: 'delete_rfi', args: { id: uuid(1) } } as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.deleted).toBeUndefined();
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });

  it('a project frozen before the confirmation refuses without mutating', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    db.project[0] = { ...db.project[0], lifecycle: 'frozen' };

    const res = await withAuth(toolExecutor, { name: 'delete_rfi', args: { id: uuid(1) } } as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(db.rfi.some((r) => r.id === uuid(1))).toBe(true);
  });

  it('the canonical id survives a title change between proposal and confirmation', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const { resolveDeleteTargetForConfirmation } = await import('../lib/toolExecutor');
    const { confirmedExecutionArgs } = await import('../lib/atlasRuntime/confirmationTarget');

    const resolved = await resolveDeleteTargetForConfirmation('delete_rfi', { targetName: 'RFI-004' });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    // The subject is edited after the proposal was shown.
    const row = db.rfi.find((r) => r.id === uuid(1))!;
    row.subject = 'Nýtt viðfangsefni';

    const res = await withAuth(toolExecutor, {
      name: 'delete_rfi',
      args: confirmedExecutionArgs({
        resolvedTarget: { ...resolved.target, resolvedAt: Date.now() },
        parameters: { targetName: 'RFI-004' },
      }),
    } as any);

    expect(res.metadata?.deleted).toBe(true);
    expect(db.rfi.some((r) => r.id === uuid(1))).toBe(false);
  });
});
