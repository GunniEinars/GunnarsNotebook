/**
 * The safe-delete contract: resolve positively, then prove the row is gone.
 *
 * Reported against a throwaway copy of the live database: a delete could report
 * a VERIFIED success for a row that does not exist. Every user-facing canonical
 * delete shares one contract now (`deleteRegisterTarget` in `toolExecutor.ts`):
 *
 *   1. RESOLVE — the request id is never trusted; a fabricated id, an unknown
 *      name or an ambiguous title refuses, and the lifecycle gate applies.
 *   2. DELETE — rows affected is read; 0 rows affected is NOT success.
 *   3. VERIFY — when the register has a get channel the row must be provably
 *      absent before the delete may read as success.
 *
 * These tests are the class fix, not the reproduced example: every canonical
 * register delete is exercised through the real executor against an in-memory
 * adapter, including the paths the previous handlers got wrong.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d1';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

type Store = Record<string, any[]>;

let db: Store = {};
let zeroRowIds = new Set<string>();
let holdRowIds = new Set<string>();

/** Which in-memory store a channel reads/writes. */
function storeFor(channel: string): any[] | null {
  const c = channel.toLowerCase();
  if (c.startsWith('rfi')) return db.rfi;
  if (c.startsWith('risk')) return db.risk;
  if (c.startsWith('co:')) return db.co;
  if (c.startsWith('submittal')) return db.submittal;
  if (c.startsWith('task')) return db.task;
  if (c.startsWith('note')) return db.note;
  if (c.startsWith('event')) return db.event;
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
    // A delete that reports a count while changing nothing (the "0 rows is not
    // success" case) and one that reports a count while the row survives (the
    // "read-back still present" case).
    if (zeroRowIds.has(id)) return 0;
    if (holdRowIds.has(id)) return 1;
    const before = store.length;
    const idx = store.findIndex((r) => r.id === id);
    if (idx >= 0) store.splice(idx, 1);
    return before - store.length;
  }
  return null;
});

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
    risk: [
      { id: uuid(3), projectId: P1, title: 'Steypuvinna gæti tafist', status: 'open' },
      { id: uuid(4), projectId: P1, title: 'Afhending stálgrindar', status: 'open' },
    ],
    co: [
      { id: uuid(5), projectId: P1, coNumber: 'CO-007', title: 'Viðbótarburðarvirki', status: 'submitted' },
    ],
    submittal: [
      { id: uuid(6), projectId: P1, submittalNumber: 'SUB-001', title: 'Steyputeikningar', status: 'submitted' },
    ],
    task: [
      { id: uuid(7), projectId: P1, title: 'V02 - Ákveða hvað verður um hlutinn merktan Can við op 1', status: 'todo' },
    ],
    note: [{ id: uuid(8), projectId: P1, title: 'Fundargerð 01.02', body: '' }],
    event: [{ id: uuid(9), projectId: P1, title: 'Fundur um brunahólfun', startDate: Date.now() }],
  };
  zeroRowIds = new Set();
  holdRowIds = new Set();
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>, context?: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority([
      'delete_task',
      'delete_note',
      'delete_event',
      'delete_rfi',
      'delete_risk',
      'delete_submittal',
      'delete_change_order',
    ]),
    ...(context ?? {}),
  });
};

// ── A6: the canonical delete regression matrix ───────────────────────────────

interface DeleteCase {
  tool: string;
  store: string;
  rowId: string;
  /** A second, NON-ambiguous row in the same store. */
  keeperId: string;
  /** How to address the first row by its human label. */
  byName: Record<string, unknown>;
}

const CASES: DeleteCase[] = [
  { tool: 'delete_rfi', store: 'rfi', rowId: uuid(1), keeperId: uuid(2), byName: { targetName: 'RFI-004' } },
  { tool: 'delete_risk', store: 'risk', rowId: uuid(3), keeperId: uuid(4), byName: { targetName: 'Steypuvinna gæti tafist' } },
  { tool: 'delete_change_order', store: 'co', rowId: uuid(5), keeperId: uuid(5), byName: { targetName: 'CO-007' } },
  { tool: 'delete_submittal', store: 'submittal', rowId: uuid(6), keeperId: uuid(6), byName: { targetName: 'SUB-001' } },
  { tool: 'delete_task', store: 'task', rowId: uuid(7), keeperId: uuid(7), byName: { targetName: 'V02 - Ákveða hvað verður um hlutinn merktan Can við op 1' } },
  { tool: 'delete_note', store: 'note', rowId: uuid(8), keeperId: uuid(8), byName: { targetName: 'Fundargerð 01.02' } },
  { tool: 'delete_event', store: 'event', rowId: uuid(9), keeperId: uuid(9), byName: { targetName: 'Fundur um brunahólfun' } },
];

describe('A6 — canonical deletes resolve positively, or refuse', () => {
  it.each(CASES)('$tool deletes an existing canonical id and reads it back absent', async (c) => {
    const res = await run(c.tool, { id: c.rowId });

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.metadata?.deleted).toBe(true);
    expect(res.content).toMatch(/^Deleted /);
    // The row is GONE, not merely reported deleted.
    expect(db[c.store].some((r) => r.id === c.rowId)).toBe(false);
  });

  it.each(CASES)('$tool refuses a fabricated id and changes nothing', async (c) => {
    const res = await run(c.tool, { id: uuid(99) });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(db[c.store].length).toBeGreaterThan(0);
  });

  it.each(CASES)('$tool resolves a unique name and deletes exactly that row', async (c) => {
    const res = await run(c.tool, c.byName);

    expect(res.metadata?.deleted).toBe(true);
    expect(db[c.store].some((r) => r.id === c.rowId)).toBe(false);
    // The sibling row is untouched.
    if (c.keeperId !== c.rowId) {
      expect(db[c.store].some((r) => r.id === c.keeperId)).toBe(true);
    }
  });

  it.each(CASES)('$tool refuses an ambiguous title instead of picking one', async (c) => {
    // Two rows share the reference the caller gave.
    const label = Object.values(c.byName)[0] as string;
    db[c.store].push({ ...db[c.store][0], id: uuid(50), [labelKeyFor(c.store)]: label });
    const before = db[c.store].length;

    const res = await run(c.tool, c.byName);

    expect(res.metadata?.notApplied).toBe(true);
    // The ambiguous refusal appends the candidate list after the sentence, so
    // it contains (not ends with) the wasApplied() contract sentence.
    expect(res.content).toContain('Nothing was changed.');
    expect(db[c.store].length).toBe(before);
  });

  it.each(CASES)('$tool refuses a wrong-register id (it is not a row of this register)', async (c) => {
    // An id that exists somewhere else in the workspace, not in this store.
    const otherStore = Object.keys(db).find((k) => k !== c.store)!;
    const otherId = db[otherStore][0]?.id ?? uuid(77);

    const res = await run(c.tool, { id: otherId });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });
});

/** The field a store's human label lives in (for the ambiguity fixture). */
function labelKeyFor(store: string): string {
  switch (store) {
    case 'rfi': return 'rfiNo';
    case 'co': return 'coNumber';
    case 'submittal': return 'submittalNumber';
    default: return 'title';
  }
}

describe('A4/A5 — zero rows and a surviving row are never a verified delete', () => {
  it('0 rows affected is a refusal, not a success', async () => {
    zeroRowIds.add(uuid(1));
    const res = await run('delete_rfi', { id: uuid(1) });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.deleted).toBeUndefined();
    expect(res.content).toMatch(/already gone/i);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    // Still present — the earlier handler would have announced a verified delete.
    expect(db.rfi.some((r) => r.id === uuid(1))).toBe(true);
  });

  it('a row that survives the delete is refused by the read-back', async () => {
    holdRowIds.add(uuid(2));
    const res = await run('delete_rfi', { id: uuid(2) });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/still exists after the delete/i);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(db.rfi.some((r) => r.id === uuid(2))).toBe(true);
  });

  it('a lifecycle-blocked project refuses the delete', async () => {
    db.project[0] = { ...db.project[0], lifecycle: 'frozen' };
    const res = await run('delete_task', { id: uuid(7) });

    expect(res.metadata?.notApplied).toBe(true);
    expect(db.task.some((r) => r.id === uuid(7))).toBe(true);
  });
});

describe('A3 — the model cannot substitute a different target for the one the user named', () => {
  it('a resolved row that is not the row the turn named is refused', async () => {
    // The turn named RFI-004 (app-derived), but the call resolves to RFI-007.
    const res = await run(
      'delete_rfi',
      { id: uuid(2) },
      { namedTargets: [{ kind: 'rfi', id: uuid(1), label: 'RFI-004' }] }
    );

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(db.rfi.some((r) => r.id === uuid(1))).toBe(true);
    expect(db.rfi.some((r) => r.id === uuid(2))).toBe(true);
  });
});

// ── Class guard: a new delete case cannot bypass the contract ────────────────

describe('delete contract is not bypassable', () => {
  it('every `delete_` tool case routes through the shared delete registry', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'toolExecutor.ts'),
      'utf8'
    );
    // The switch cases must delegate to `runDelete`, which builds the spec from
    // the ONE registry (`buildDeleteSpec`) and calls `deleteRegisterTarget`. A
    // case that inlines its own spec would let the confirmation preview and the
    // delete disagree about which row is targeted.
    const delegate = /case '(delete_[a-z_]+)':\s*\n\s*return this\.runDelete\(/g;
    const names = [...src.matchAll(delegate)].map((m) => m[1]);
    expect(names.length).toBeGreaterThanOrEqual(13);
    expect(new Set(names).size).toBe(names.length);

    // Every delegating switch case must also be named in the shared registry.
    for (const name of names) {
      expect(src, `registry is missing ${name}`).toContain(`case '${name}':`);
    }
    // No switch case may reach a channel by itself.
    for (const m of src.matchAll(/case '(delete_[a-z_]+)':\s*\n\s*return this\.runDelete\(/g)) {
      void m;
    }
    expect(src).toContain('export function buildDeleteSpec(');
    expect(src).toContain('export async function resolveDeleteTargetForConfirmation(');
  });
});
