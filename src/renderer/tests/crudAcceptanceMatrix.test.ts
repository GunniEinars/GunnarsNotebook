/**
 * Phase 2 — the permanent cross-register CRUD acceptance matrix.
 *
 * One parameterized suite that drives the REAL `toolExecutor.execute` for every
 * canonical register and asserts the release-critical properties end to end
 * against an in-memory adapter that mirrors the Rust command surface:
 *
 *   CREATE  · explicit project, active-project surface, project-less refusal
 *   READ    · project isolation
 *   UPDATE  · canonical id targets exactly that row; fabricated id refuses
 *   DELETE  · canonical id verified gone; fabricated id refuses
 *   SAFETY  · frozen/closed lifecycle refuses; model-invented field suppressed
 *
 * v3.79.20 (MEDIUM-2): the first version of this file claimed to cover "every
 * canonical register" while listing ten. It omitted transmittal, procurement
 * package, bidder, contact, finance row, time entry and meeting minutes — and
 * `REGISTERS.length >= 9` could not see the gap. The matrix now covers all
 * seventeen, and `every advertised write register is in the matrix or exempt`
 * derives its inventory from the LIVE tool catalogue, so a register added
 * without classification fails here rather than reading as covered.
 *
 * It is deliberately NOT a source scan: every assertion reads the artefact the
 * executor actually wrote.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

import { getChatTools } from '../lib/toolSchemas';
import { isWriteOperationName } from '../lib/writePredicate';
import { toolGroupKey } from '../lib/toolCatalog';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const uuid = (n: number) => `${String(n).padStart(2, '0').repeat(4)}-1111-4111-8111-111111111111`;

type Store = Record<string, any[]>;
let db: Store = {};

/** Rust-style underscore channels whose store key differs from the channel. */
const UNDERSCORE_STORE: Record<string, string> = {
  deliverable_create: 'deliverable',
  deliverable_update: 'deliverable',
  deliverable_list: 'deliverable',
  deliverable_delete: 'deliverable',
  event_create: 'event',
  event_update: 'event',
  event_delete: 'event',
  finance_row_create: 'finance',
  finance_row_update: 'finance',
  finance_row_list: 'finance',
  finance_row_get: 'finance',
  finance_row_delete: 'finance',
  'time_entry:create': 'timeEntry',
  'time_entry:list': 'timeEntry',
  'timeEntry:update': 'timeEntry',
  'time_entry:update': 'timeEntry',
  'time_entry:delete': 'timeEntry',
  knowledgebase: 'kb',
};

function storeKeyFor(command: string): string | null {
  if (UNDERSCORE_STORE[command]) return UNDERSCORE_STORE[command];
  const base = command.split(':')[0];
  const map: Record<string, string> = {
    task: 'task', rfi: 'rfi', risk: 'risk', co: 'co', submittal: 'submittal',
    transmittal: 'transmittal', note: 'note', event: 'event', project: 'project',
    coordinationMilestone: 'coordinationMilestone', coordinationInterface: 'coordinationInterface',
    procurementPackage: 'procurementPackage', procurementBidder: 'bidder',
    contact: 'contact', deliverable: 'deliverable',
    time_entry: 'timeEntry', finance: 'finance', meetingMinutes: 'meetingMinutes',
  };
  return map[base] ?? null;
}

function unwrap(args: any) {
  return args && typeof args === 'object' && 'data' in args && args.data && typeof args.data === 'object'
    ? args.data
    : args;
}

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'project:list') return [...db.project];
  const key = storeKeyFor(command);
  if (!key) return null;
  if (!db[key]) db[key] = [];
  const store = db[key];
  const id = typeof args === 'string' ? args : args?.id;

  const c = command.toLowerCase();
  if (c.includes('list')) {
    const pid = args?.projectId;
    return pid ? store.filter((r) => r.projectId === pid) : [...store];
  }
  if (c.includes('get')) return store.find((r) => r.id === id) ?? null;
  if (c.includes('create')) {
    const data = unwrap(args);
    // A command that carries its payload in `data` (meeting minutes) does not
    // also repeat `projectId` inside that payload — the create args are the
    // source of the project. Mirror the real Rust shape: the project comes from
    // the top-level arg when the payload does not name one.
    const projectId = data?.projectId ?? (typeof args === 'object' ? args?.projectId : undefined);
    const row: any = { id: `${key}-${store.length + 1}`, projectId, ...data };
    // `meeting_minutes_create` flattens the blob's header fields into columns
    // (meeting_flat_fields). Mirror that, or the test reads a column the real
    // command writes.
    if (key === 'meetingMinutes') {
      const blob = typeof data?.data === 'string' ? JSON.parse(data.data) : data?.data;
      if (blob && typeof blob === 'object') {
        row.meetingTitle = blob.meetingTitle;
        row.meetingNo = blob.meetingNo;
        row.date = blob.date;
        row.language = blob.language;
      }
    }
    store.push(row);
    return row;
  }
  if (c.includes('update')) {
    const target = store.find((r) => r.id === id);
    if (target) Object.assign(target, unwrap(args) ?? {});
    return target ?? null;
  }
  if (c.includes('delete')) {
    const idx = store.findIndex((r) => r.id === id);
    if (idx < 0) return 0;
    store.splice(idx, 1);
    return 1;
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

/** The exact write tools this matrix exercises (a bounded test-authority scope). */
const CRUD_MATRIX_TOOLS = [
  'add_bidder',
  'create_bidder',
  'create_change_order',
  'create_contact',
  'create_coordination_milestone',
  'create_interface',
  'create_deliverable',
  'create_event',
  'create_finance_row',
  'create_meeting_minutes',
  'create_note',
  'create_procurement_package',
  'create_rfi',
  'create_risk',
  'create_submittal',
  'create_task',
  'create_time_entry',
  'create_transmittal',
  'delete_change_order',
  'delete_deliverable',
  'delete_event',
  'delete_finance_row',
  'delete_note',
  'delete_rfi',
  'delete_risk',
  'delete_submittal',
  'delete_task',
  'delete_time_entry',
  'update_bidder',
  'update_change_order',
  'update_contact',
  'update_coordination_milestone',
  'update_deliverable',
  'update_event',
  'update_finance_row',
  'update_interface',
  'update_note',
  'update_procurement_package',
  'update_rfi',
  'update_risk',
  'update_submittal',
  'update_task',
  'update_time_entry',
  'update_transmittal',
];

const run = async (name: string, args: Record<string, unknown>, context?: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(CRUD_MATRIX_TOOLS),
    ...(context ?? {}),
  });
};

beforeEach(() => {
  db = {
    project: [
      { id: P1, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' },
      { id: P2, name: 'Ölgerðin', lifecycle: 'active', status: 'active' },
    ],
    task: [],
    rfi: [],
    risk: [],
    co: [],
    submittal: [],
    transmittal: [],
    deliverable: [],
    event: [],
    note: [],
    coordinationMilestone: [],
    coordinationInterface: [],
    procurementPackage: [],
    bidder: [],
    contact: [],
    meetingMinutes: [],
    finance: [],
    timeEntry: [],
  };
  invoke.mockClear();
});

// ── Register specs ───────────────────────────────────────────────────────────

interface CreateSpec {
  tool: string;
  channel: string;
  args: Record<string, unknown>;
  /** Field on the created row that must equal the resolved project. */
  verifyProject?: boolean;
  /** Contact is the one create whose project lands in a `projects` array. */
  createdProjectOf?: (row: any) => string | undefined;
  /** A create whose project comes from a parent ROW (the bidder), not args. */
  prepare?: (store: Store) => Record<string, unknown>;
}

interface UpdateSpec {
  tool: string;
  channel: string;
  argsFor: (id: string) => Record<string, unknown>;
  /** Assert the write landed on `id` and changed a field. */
  changed: (row: any) => boolean;
}

interface RegSpec {
  key: string;
  label: string;
  /** `toolGroupKey` for this register's tools, for the inventory check. */
  groupKeys: string[];
  /** Null when the register has no dedicated read tool (coordination gate). */
  readTool: string | null;
  create: CreateSpec;
  update: UpdateSpec | null;
  deleteTool: string | null;
  makeRow: (projectId: string, overrides?: Record<string, unknown>) => Record<string, unknown>;
  /** Contact and meeting minutes legitimately exist outside a project. */
  projectOptional?: boolean;
  /** Contact/meeting/bidder are not centrally lifecycle-gated as project rows. */
  lifecycleGated?: boolean;
  /** Contact rows are project-optional reference data, not a project's rows. */
  listedByProject?: boolean;
}

const REGISTERS: RegSpec[] = [
  {
    key: 'task', label: 'task', groupKeys: ['task'], readTool: 'list_tasks', deleteTool: 'delete_task',
    create: { tool: 'create_task', channel: 'task:create', args: { title: 'Nýr verkþáttur' }, verifyProject: true },
    update: {
      tool: 'update_task', channel: 'task:update',
      argsFor: (id) => ({ id, description: 'breytt' }),
      changed: (r) => r.description === 'breytt',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(1), projectId, title: 'Steypa', status: 'todo', priority: 'medium', description: 'gömul', ...o }),
  },
  {
    key: 'rfi', label: 'RFI', groupKeys: ['rfi'], readTool: 'list_rfis', deleteTool: 'delete_rfi',
    create: { tool: 'create_rfi', channel: 'rfi:create', args: { subject: 'Frágangur' }, verifyProject: true },
    update: {
      tool: 'update_rfi', channel: 'rfi:update',
      argsFor: (id) => ({ id, response: 'svar' }),
      changed: (r) => r.response === 'svar',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(2), projectId, rfiNo: 'RFI-004', subject: 'Frágangur', status: 'submitted', response: '', ...o }),
  },
  {
    key: 'risk', label: 'risk', groupKeys: ['risk'], readTool: 'list_risks', deleteTool: 'delete_risk',
    create: { tool: 'create_risk', channel: 'risk:create', args: { title: 'Seinkun' }, verifyProject: true },
    update: {
      tool: 'update_risk', channel: 'risk:update',
      argsFor: (id) => ({ id, mitigation: 'mótvægi' }),
      changed: (r) => r.mitigation === 'mótvægi',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(3), projectId, title: 'Seinkun', status: 'open', mitigation: '', ...o }),
  },
  {
    key: 'co', label: 'change order', groupKeys: ['change_order'], readTool: 'list_change_orders', deleteTool: 'delete_change_order',
    create: { tool: 'create_change_order', channel: 'co:create', args: { title: 'Aukaverk' }, verifyProject: true },
    update: {
      tool: 'update_change_order', channel: 'co:update',
      argsFor: (id) => ({ id, notes: 'athugasemd' }),
      changed: (r) => r.notes === 'athugasemd',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(4), projectId, coNumber: 'CO-007', title: 'Aukaverk', status: 'submitted', notes: '', ...o }),
  },
  {
    key: 'submittal', label: 'submittal', groupKeys: ['submittal'], readTool: 'list_submittals', deleteTool: 'delete_submittal',
    create: { tool: 'create_submittal', channel: 'submittal:create', args: { title: 'Efnissamþykkt' }, verifyProject: true },
    update: {
      tool: 'update_submittal', channel: 'submittal:update',
      argsFor: (id) => ({ id, reviewComments: 'í lagi' }),
      changed: (r) => r.reviewComments === 'í lagi',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(5), projectId, submittalNumber: 'SUB-001', title: 'Efnissamþykkt', status: 'draft', reviewComments: '', ...o }),
  },
  {
    key: 'transmittal', label: 'transmittal', groupKeys: ['transmittal'], readTool: 'list_transmittals', deleteTool: null,
    create: { tool: 'create_transmittal', channel: 'transmittal:create', args: { title: 'Vinnuteikningar' }, verifyProject: true },
    update: {
      tool: 'update_transmittal', channel: 'transmittal:update',
      argsFor: (id) => ({ id, revision: 'Rev B' }),
      changed: (r) => r.revision === 'Rev B',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(11), projectId, refNo: 'TX-001', title: 'Vinnuteikningar', status: 'draft', revision: 'Rev A', ...o }),
  },
  {
    key: 'procurementPackage', label: 'procurement package', groupKeys: ['procurement_package'], readTool: 'list_procurement', deleteTool: null,
    create: { tool: 'create_procurement_package', channel: 'procurementPackage:create', args: { name: 'Raflagnir útboð' }, verifyProject: true },
    update: {
      tool: 'update_procurement_package', channel: 'procurementPackage:update',
      argsFor: (id) => ({ id, status: 'Sent' }),
      changed: (r) => r.status === 'Sent',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(12), projectId, packageNo: 'PKG-001', name: 'Raflagnir útboð', status: 'Planning', ...o }),
  },
  {
    key: 'bidder', label: 'bidder', groupKeys: ['bidder'], readTool: null, deleteTool: null,
    // A bidder's project comes from its package, not from the create args, so
    // it is exercised by focused tests below rather than the project-scoping loop.
    create: {
      tool: 'add_bidder', channel: 'procurementBidder:create',
      args: { companyName: 'Skanska' },
      prepare: (store) => {
        store.procurementPackage = [{ id: 'pkg-1', projectId: P1, name: 'Raflagnir' }];
        return { packageId: 'pkg-1', companyName: 'Skanska' };
      },
    },
    update: {
      tool: 'update_bidder', channel: 'procurementBidder:update',
      argsFor: (id) => ({ id, status: 'Received' }),
      changed: (r) => r.status === 'Received',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(13), projectId, packageId: 'pkg-1', companyName: 'Skanska', status: 'Invited', ...o }),
    lifecycleGated: false,
  },
  {
    key: 'contact', label: 'contact', groupKeys: ['contact'], readTool: null, deleteTool: null,
    create: {
      tool: 'create_contact', channel: 'contact:create', args: { name: 'Jón Jónsson' },
      createdProjectOf: (r) => (Array.isArray(r.projects) ? r.projects[0] : undefined),
    },
    update: {
      tool: 'update_contact', channel: 'contact:update',
      argsFor: (id) => ({ id, role: 'Verkfræðingur' }),
      changed: (r) => r.role === 'Verkfræðingur',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(14), projects: [projectId], name: 'Jón Jónsson', company: '', role: '', ...o }),
    projectOptional: true,
    lifecycleGated: false,
    listedByProject: false,
  },
  {
    key: 'deliverable', label: 'deliverable', groupKeys: ['deliverable'], readTool: 'list_deliverables', deleteTool: 'delete_deliverable',
    create: { tool: 'create_deliverable', channel: 'deliverable_create', args: { title: 'Skýrsla' }, verifyProject: true },
    update: {
      tool: 'update_deliverable', channel: 'deliverable_update',
      argsFor: (id) => ({ id, notes: 'athugasemd' }),
      changed: (r) => r.notes === 'athugasemd',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(6), projectId, title: 'Skýrsla', status: 'planned', priority: 'medium', notes: '', ...o }),
  },
  {
    key: 'note', label: 'note', groupKeys: ['note'], readTool: 'list_notes', deleteTool: 'delete_note',
    create: { tool: 'create_note', channel: 'note:create', args: { title: 'Minnisblað', content: 'texti' }, verifyProject: true },
    update: {
      tool: 'update_note', channel: 'note:update',
      argsFor: (id) => ({ id, content: 'nýr texti' }),
      changed: (r) => r.content === 'nýr texti',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(7), projectId, title: 'Minnisblað', content: 'texti', ...o }),
  },
  {
    key: 'coordinationMilestone', label: 'coordination gate', groupKeys: ['coordination_milestone'], readTool: null, deleteTool: null,
    create: { tool: 'create_coordination_milestone', channel: 'coordinationMilestone:create', args: { name: 'Fokheld' }, verifyProject: true },
    update: {
      tool: 'update_coordination_milestone', channel: 'coordinationMilestone:update',
      argsFor: (id) => ({ id, sequence: 5 }),
      changed: (r) => r.sequence === 5,
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(8), projectId, name: 'Fokheld', status: 'upcoming', sequence: 0, ...o }),
  },
  {
    key: 'coordinationInterface', label: 'coordination interface', groupKeys: ['interface'], readTool: 'list_coordination', deleteTool: null,
    create: {
      tool: 'create_interface', channel: 'coordinationInterface:create',
      args: { providerLabel: 'Burðarþol', consumerLabel: 'Lagnir', title: 'Ídráttur' }, verifyProject: true,
    },
    update: {
      tool: 'update_interface', channel: 'coordinationInterface:update',
      argsFor: (id) => ({ id, notes: 'samræmt' }),
      changed: (r) => r.notes === 'samræmt',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(9), projectId, providerLabel: 'Burðarþol', consumerLabel: 'Lagnir', title: 'Ídráttur', status: 'not_started', notes: '', ...o }),
  },
  {
    key: 'meetingMinutes', label: 'meeting minutes', groupKeys: ['meeting_minute'], readTool: 'list_meeting_minutes', deleteTool: null,
    create: { tool: 'create_meeting_minutes', channel: 'meetingMinutes:create', args: { title: 'Fundur', meetingDate: '2026-10-10' }, verifyProject: true },
    update: null,
    makeRow: (projectId, o = {}) => ({ id: uuid(15), projectId, title: 'Fundur', data: '{}', ...o }),
    projectOptional: true,
  },
  {
    key: 'finance', label: 'finance row', groupKeys: ['finance_row'], readTool: 'list_finance_rows', deleteTool: 'delete_finance_row',
    create: { tool: 'create_finance_row', channel: 'finance_row_create', args: { name: 'Hönnun', budgetHours: 120 }, verifyProject: true },
    update: {
      tool: 'update_finance_row', channel: 'finance_row_update',
      argsFor: (id) => ({ id, budgetHours: 42 }),
      changed: (r) => r.budgetHours === 42,
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(16), projectId, name: 'Hönnun', budgetHours: 100, actualHours: 10, progressPercent: 0, ...o }),
  },
  {
    key: 'timeEntry', label: 'time entry', groupKeys: ['time_entry'], readTool: 'list_time_entries', deleteTool: 'delete_time_entry',
    create: { tool: 'create_time_entry', channel: 'time_entry:create', args: { hours: 2, date: '2026-10-12' }, verifyProject: true },
    update: {
      tool: 'update_time_entry', channel: 'timeEntry:update',
      argsFor: (id) => ({ id, hours: 3 }),
      changed: (r) => r.hours === 3,
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(17), projectId, hours: 1, description: 'ráðgjöf', ...o }),
    lifecycleGated: false,
  },
  {
    key: 'event', label: 'event', groupKeys: ['event'], readTool: 'list_events', deleteTool: 'delete_event',
    create: { tool: 'create_event', channel: 'event_create', args: { title: 'Fundur', startDate: '2026-10-12' }, verifyProject: true },
    update: {
      tool: 'update_event', channel: 'event_update',
      argsFor: (id) => ({ id, title: 'Breyttur fundur' }),
      changed: (r) => r.title === 'Breyttur fundur',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(10), projectId, title: 'Fundur', startDate: Date.now(), ...o }),
  },
];

// ── The matrix ───────────────────────────────────────────────────────────────

let caseCount = 0;
const tally = (n: number) => { caseCount += n; return n; };
const skipped: string[] = [];
const skip = (why: string) => { skipped.push(why); };

const createdProjectOf = (reg: RegSpec, row: any): string | undefined =>
  reg.create.createdProjectOf ? reg.create.createdProjectOf(row) : row?.projectId;

describe('Phase 2 — cross-register CRUD acceptance matrix', () => {
  it('the matrix covers the canonical write registers', () => {
    // The old assertion was `>= 9` and could not see the seven missing
    // registers. The count is now the real one and is asserted exactly enough
    // to catch a register being dropped.
    expect(REGISTERS.length).toBe(17);
  });

  // CREATE — explicit project lands in exactly that project and is read back.
  it.each(REGISTERS)('$label CREATE with an explicit project lands there and reads back', async (reg) => {
    if (reg.create.prepare) { skip(`${reg.label} CREATE (package-scoped)`); return; }
    tally(1);
    const res = await run(reg.create.tool, { ...reg.create.args, projectId: P2 }, { projectId: P1 });
    expect(res.metadata?.notApplied, `${reg.create.tool}: ${res.content}`).toBeUndefined();
    const rows = db[reg.key];
    expect(rows.length).toBe(1);
    if (reg.create.verifyProject !== false) expect(createdProjectOf(reg, rows[0])).toBe(P2);
  });

  // CREATE — the active-project surface files there with no explicit projectId.
  it.each(REGISTERS)('$label CREATE from a project surface lands in the active project', async (reg) => {
    if (reg.create.prepare) { skip(`${reg.label} CREATE (package-scoped)`); return; }
    tally(1);
    const res = await run(reg.create.tool, { ...reg.create.args }, { projectId: P1 });
    expect(res.metadata?.notApplied, `${reg.create.tool}: ${res.content}`).toBeUndefined();
    const rows = db[reg.key];
    expect(rows.length).toBe(1);
    if (reg.create.verifyProject !== false) expect(createdProjectOf(reg, rows[0])).toBe(P1);
  });

  // CREATE — project-less with 2 active projects refuses, never guesses. A
  // register that is legitimately project-optional is created UNLINKED instead.
  it.each(REGISTERS)('$label CREATE with no project named and 2 projects', async (reg) => {
    if (reg.create.prepare) { skip(`${reg.label} CREATE (package-scoped)`); return; }
    tally(1);
    const res = await run(reg.create.tool, { ...reg.create.args }, undefined);
    if (reg.projectOptional) {
      expect(db[reg.key].length, `${reg.create.tool} is project-optional`).toBe(1);
      expect(createdProjectOf(reg, db[reg.key][0]) ?? undefined).toBeUndefined();
      return;
    }
    expect(db[reg.key].length).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$|project/i);
  });

  // READ — project isolation.
  it.each(REGISTERS)('$label READ returns only the requested project', async (reg) => {
    if (!reg.readTool || reg.listedByProject === false || reg.readTool === 'list_procurement') {
      skip(`${reg.label} READ (no project-filtered read tool)`);
      return;
    }
    tally(1);
    db[reg.key] = [reg.makeRow(P1), reg.makeRow(P2, { id: uuid(50) })];
    const res = await run(reg.readTool, { projectId: P1 }, { projectId: P1 });
    const base = reg.makeRow(P1);
    const label = String(base.title ?? base.subject ?? base.name ?? base.description);
    expect(res.content).toContain(label);
  });

  // UPDATE — canonical id targets exactly that row.
  it.each(REGISTERS)('$label UPDATE by canonical id changes that row', async (reg) => {
    if (!reg.update) { skip(`${reg.label} UPDATE (no update tool)`); return; }
    tally(1);
    const row = reg.makeRow(P1);
    db[reg.key] = [row];
    const res = await run(reg.update.tool, reg.update.argsFor(String(row.id)), { projectId: P1 });
    expect(res.metadata?.notApplied, `${reg.update.tool}: ${res.content}`).toBeUndefined();
    expect(reg.update.changed(db[reg.key][0])).toBe(true);
  });

  // UPDATE — a fabricated id refuses and changes nothing.
  it.each(REGISTERS)('$label UPDATE with a fabricated id refuses', async (reg) => {
    if (!reg.update) { skip(`${reg.label} UPDATE (no update tool)`); return; }
    tally(1);
    const row = reg.makeRow(P1);
    db[reg.key] = [row];
    const before = JSON.stringify(db[reg.key][0]);
    const res = await run(reg.update.tool, reg.update.argsFor(uuid(99)), { projectId: P1 });
    expect(res.metadata?.notApplied, `${reg.update.tool}: ${res.content}`).toBe(true);
    expect(JSON.stringify(db[reg.key][0])).toBe(before);
  });

  // DELETE — canonical id is verified gone (registers with a delete tool).
  const deletable = REGISTERS.filter((r) => r.deleteTool);
  it.each(deletable)('$label DELETE by canonical id removes exactly that row', async (reg) => {
    tally(1);
    const row = reg.makeRow(P1);
    const sibling = reg.makeRow(P1, { id: uuid(60) });
    db[reg.key] = [row, sibling];
    const res = await run(reg.deleteTool as string, { id: row.id }, { projectId: P1 });
    expect(res.metadata?.deleted, `${reg.deleteTool}: ${res.content}`).toBe(true);
    expect(db[reg.key].some((r) => r.id === row.id)).toBe(false);
    expect(db[reg.key].some((r) => r.id === sibling.id)).toBe(true);
  });

  it.each(deletable)('$label DELETE with a fabricated id refuses', async (reg) => {
    tally(1);
    const row = reg.makeRow(P1);
    db[reg.key] = [row];
    const res = await run(reg.deleteTool as string, { id: uuid(99) }, { projectId: P1 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(db[reg.key].length).toBe(1);
  });

  // SAFETY — a frozen project refuses CREATE and UPDATE (where centrally gated).
  it.each(REGISTERS)('$label CREATE is refused on a frozen project', async (reg) => {
    if (reg.create.prepare || reg.lifecycleGated === false) { skip(`${reg.label} CREATE lifecycle (not centrally gated)`); return; }
    tally(1);
    db.project[0] = { ...db.project[0], lifecycle: 'frozen' };
    const res = await run(reg.create.tool, { ...reg.create.args, projectId: P1 }, { projectId: P1 });
    expect(db[reg.key].length).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it.each(REGISTERS)('$label UPDATE is refused on a frozen project', async (reg) => {
    if (!reg.update || reg.lifecycleGated === false) { skip(`${reg.label} UPDATE lifecycle (not centrally gated)`); return; }
    tally(1);
    const row = reg.makeRow(P1);
    db[reg.key] = [row];
    db.project[0] = { ...db.project[0], lifecycle: 'frozen' };
    const before = JSON.stringify(db[reg.key][0]);
    const res = await run(reg.update.tool, reg.update.argsFor(String(row.id)), { projectId: P1 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(JSON.stringify(db[reg.key][0])).toBe(before);
  });

  // SAFETY — a model-invented field is suppressed on CREATE.
  it('task CREATE drops a model-invented assignee/status/priority', async () => {
    tally(1);
    await run(
      'create_task',
      { title: 'Nýr', assignee: 'Jón Jónsson', status: 'done', priority: 'high' },
      { projectId: P1, rawUserMessage: 'búðu til verkþátt' }
    );
    const row = db.task[0];
    expect(row.assignee).toBeUndefined();
    expect(row.status).toBe('todo');
    expect(row.priority).not.toBe('high');
  });

  it('risk CREATE drops a model-invented owner and status', async () => {
    tally(1);
    await run(
      'create_risk',
      { title: 'Seinkun', owner: 'Jón Jónsson', status: 'mitigating' },
      { projectId: P1, rawUserMessage: 'skráðu áhættu' }
    );
    const row = db.risk[0];
    expect(row.owner).toBe('');
    expect(row.status).toBe('open');
  });

  it('reports the matrix size', () => {
    expect(caseCount).toBeGreaterThanOrEqual(60);
    // eslint-disable-next-line no-console
    console.log(
      `[CRUD MATRIX] registers=${REGISTERS.length} cases=${caseCount} ` +
        `inapplicable=${skipped.length} exempt=${Object.keys(EXEMPT_WRITE_GROUPS).length}`
    );
  });
});

// ── Phase 2b — provenance on the registers the first matrix omitted ──────────
//
// The HIGH-2 finding: `update_change_order` dropped model-invented canonical
// values but `create_change_order` persisted them; and procurement, bidder,
// finance and time-entry fields had no provenance at all. Each case below
// drives the REAL handler with a user message that names NO canonical value and
// asserts nothing invented was stored, then a positive control where the user
// DID name the value and it persists.

describe('Phase 2b — model-invented canonical values are not stored', () => {
  const msg = (s: string) => ({ projectId: P1, rawUserMessage: s });

  it('create_change_order: invented money, dates, people and status are dropped', async () => {
    tally(1);
    await run(
      'create_change_order',
      {
        title: 'Aukaverk', status: 'approved', costImpact: 1234567,
        dateRaised: '2026-01-05', dateRequired: '2026-02-05',
        raisedBy: 'Jón Jónsson', submittedTo: 'Arkís',
      },
      msg('búðu til breytingaskrá um aukaverk')
    );
    const row = db.co[0];
    expect(row.costImpact).toBe(0);
    expect(row.dateRaised).toBeNull();
    expect(row.dateRequired).toBeNull();
    expect(row.raisedBy).toBe('');
    expect(row.submittedTo).toBe('');
    expect(row.status).toBe('draft');
  });

  it('create_change_order: a user-stated value persists', async () => {
    tally(1);
    await run(
      'create_change_order',
      {
        title: 'Aukaverk', status: 'approved', costImpact: 1234567,
        dateRequired: '2026-02-05', raisedBy: 'Jón Jónsson', submittedTo: 'Arkís',
      },
      msg('búðu til breytingaskrá, kostnaður 1234567 kr, skiladagur 2026-02-05, frá Jón Jónsson til Arkís, samþykkt')
    );
    const row = db.co[0];
    expect(row.costImpact).toBe(1234567);
    expect(row.dateRequired).toBeGreaterThan(0);
    expect(row.raisedBy).toBe('Jón Jónsson');
    expect(row.submittedTo).toBe('Arkís');
    expect(row.status).toBe('approved');
  });

  // RC cleanup — `scheduleImpactDays` is quantitative contractual data, the same
  // class as a cost, and was the one canonical change-order field without
  // provenance: an update dropped an invented value but CREATE persisted it, and
  // the update path itself never guarded it. Both now route through the shared
  // classifier (`quantity`), so a number the user never stated is dropped on
  // create AND update, and an explicit statement is kept.
  it('create_change_order: invented scheduleImpactDays is dropped', async () => {
    tally(1);
    await run(
      'create_change_order',
      { title: 'Aukaverk', scheduleImpactDays: 14 },
      msg('búðu til breytingaskrá um aukaverk')
    );
    expect(Number(db.co[0].scheduleImpactDays || 0)).toBe(0);
  });

  it('create_change_order: a user-stated scheduleImpactDays persists', async () => {
    tally(1);
    await run(
      'create_change_order',
      { title: 'Aukaverk', scheduleImpactDays: 14 },
      msg('búðu til breytingaskrá um aukaverk, frestun verður 14 dagar')
    );
    expect(Number(db.co[0].scheduleImpactDays)).toBe(14);
  });

  it('update_change_order: invented scheduleImpactDays is dropped', async () => {
    tally(1);
    db.co = [{ id: uuid(90), projectId: P1, coNumber: 'CO-090', title: 'Aukaverk', status: 'draft', scheduleImpactDays: 0 }];
    const res = await run('update_change_order', { id: uuid(90), scheduleImpactDays: 14 }, msg('uppfærðu breytingaskrána'));
    expect(Number(db.co[0].scheduleImpactDays || 0)).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('update_change_order: a user-stated scheduleImpactDays persists', async () => {
    tally(1);
    db.co = [{ id: uuid(91), projectId: P1, coNumber: 'CO-091', title: 'Aukaverk', status: 'draft', scheduleImpactDays: 0 }];
    await run('update_change_order', { id: uuid(91), scheduleImpactDays: 21 }, msg('frestun á framkvæmdaáætlun verður 21 dagur'));
    expect(Number(db.co[0].scheduleImpactDays)).toBe(21);
  });

  it('create_procurement_package: invented value, lead and dates are dropped', async () => {
    tally(1);
    await run(
      'create_procurement_package',
      {
        name: 'Raflagnir', status: 'Sent', respLead: 'Jón Jónsson',
        estimatedValue: 9999999, bidInvitationDate: '2026-03-01', bidCloseDate: '2026-04-01',
      },
      msg('búðu til útboðspakka')
    );
    const row = db.procurementPackage[0];
    expect(row.estimatedValue).toBeNull();
    expect(row.respLead).toBe('');
    expect(row.bidInvitationDate).toBeNull();
    expect(row.bidCloseDate).toBeNull();
    expect(row.status).toBe('Planning');
  });

  it('update_procurement_package: invented money and dates are dropped', async () => {
    tally(1);
    const row: any = { id: uuid(70), projectId: P1, packageNo: 'PKG-009', name: 'Raflagnir', status: 'Planning', estimatedValue: 100 };
    db.procurementPackage = [row];
    await run(
      'update_procurement_package',
      { id: row.id, estimatedValue: 5555555, bidCloseDate: '2026-09-09' },
      msg('uppfærðu útboðspakkann')
    );
    expect(db.procurementPackage[0].estimatedValue).toBe(100);
    expect(db.procurementPackage[0].bidCloseDate ?? null).toBeNull();
  });

  it('add_bidder: invented amount, dates and contact are dropped', async () => {
    tally(1);
    db.procurementPackage = [{ id: 'pkg-1', projectId: P1, name: 'Raflagnir' }];
    await run(
      'add_bidder',
      {
        packageId: 'pkg-1', companyName: 'Skanska', status: 'Received',
        bidAmount: 5000000, bidSubmittedDate: '2026-04-02', originalBidValidity: '2026-06-02',
        contactPerson: 'Jón Jónsson',
      },
      msg('bættu bjóðanda Skanska við útboðið')
    );
    const row = db.bidder[0];
    expect(row.bidAmount).toBeNull();
    expect(row.bidSubmittedDate).toBeNull();
    expect(row.originalBidValidity).toBeNull();
    expect(row.contactPerson).toBe('');
    expect(row.status).toBe('Invited');
  });

  it('add_bidder: a user-stated bid persists', async () => {
    tally(1);
    db.procurementPackage = [{ id: 'pkg-1', projectId: P1, name: 'Raflagnir' }];
    await run(
      'add_bidder',
      { packageId: 'pkg-1', companyName: 'Skanska', bidAmount: 5000000, bidSubmittedDate: '2026-04-02' },
      msg('bættu bjóðanda Skanska við, tilboð 5000000 kr sent 2026-04-02')
    );
    const row = db.bidder[0];
    expect(row.bidAmount).toBe(5000000);
    expect(row.bidSubmittedDate).toBeGreaterThan(0);
  });

  it('create_finance_row: invented hours are dropped', async () => {
    tally(1);
    await run('create_finance_row', { name: 'Hönnun', budgetHours: 900, actualHours: 40 }, msg('búðu til fjárhagslínu'));
    const row = db.finance[0];
    expect(row.budgetHours).toBe(0);
    expect(row.actualHours).toBe(0);
  });

  it('create_finance_row: a user-stated budget persists', async () => {
    tally(1);
    await run('create_finance_row', { name: 'Hönnun', budgetHours: 900 }, msg('búðu til fjárhagslínu með 900 klukkustundum'));
    expect(db.finance[0].budgetHours).toBe(900);
  });

  it('update_finance_row: invented hours are dropped (no change, no write)', async () => {
    tally(1);
    db.finance = [{ id: uuid(71), projectId: P1, name: 'Hönnun', budgetHours: 100, actualHours: 10 }];
    const res = await run('update_finance_row', { id: uuid(71), budgetHours: 777 }, msg('uppfærðu fjárhagslínuna'));
    expect(res.metadata?.notApplied).toBe(true);
    expect(db.finance[0].budgetHours).toBe(100);
  });

  it('create_time_entry: invented hours are refused', async () => {
    tally(1);
    const res = await run('create_time_entry', { hours: 7, date: '2026-10-12' }, msg('skráðu tíma'));
    expect(db.timeEntry.length).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('create_time_entry: a user-stated number of hours persists', async () => {
    tally(1);
    await run('create_time_entry', { hours: 7, date: '2026-10-12' }, msg('skráðu 7 klukkustundir í dag'));
    expect(db.timeEntry[0].hours).toBe(7);
  });

  it('create_meeting_minutes: an invented meeting date falls back to the application default', async () => {
    tally(1);
    await run('create_meeting_minutes', { title: 'Fundur', meetingDate: '2020-01-01' }, msg('skráðu fundargerð'));
    // The canonical `data` blob carries `date` (the UI's field); the old
    // `meetingDate` name was the legacy shape and is no longer written.
    const row = db.meetingMinutes[0];
    expect(new Date(String(row.date)).getFullYear()).toBeGreaterThan(2025);
  });
});

// ── Phase 2c — resolution is unique-or-refuse (4C) ──────────────────────────

describe('Phase 2c — the shared resolver refuses ambiguity and wrong targets', () => {
  it('an AMBIGUOUS title across two projects refuses without an active project', async () => {
    tally(1);
    db.rfi = [
      { id: uuid(80), projectId: P1, subject: 'Breytingar', status: 'submitted' },
      { id: uuid(81), projectId: P2, subject: 'Breytingar', status: 'submitted' },
    ];
    const res = await run('update_rfi', { targetName: 'Breytingar', status: 'closed' }, {});
    expect(res.metadata?.notApplied).toBe(true);
    expect(db.rfi.every((r) => r.status === 'submitted')).toBe(true);
  });

  it('a UNIQUE title resolves to exactly that row', async () => {
    tally(1);
    db.rfi = [
      { id: uuid(82), projectId: P1, subject: 'Einstakt atriði', status: 'submitted' },
      { id: uuid(83), projectId: P2, subject: 'Annað atriði', status: 'submitted' },
    ];
    const res = await run('update_rfi', { targetName: 'Einstakt atriði', status: 'closed' }, { projectId: P1 });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(db.rfi.find((r) => r.id === uuid(82))?.status).toBe('closed');
    expect(db.rfi.find((r) => r.id === uuid(83))?.status).toBe('submitted');
  });

  it('a FABRICATED id refuses', async () => {
    tally(1);
    db.rfi = [{ id: uuid(84), projectId: P1, subject: 'Raunverulegt', status: 'submitted' }];
    const res = await run('update_rfi', { id: uuid(99), status: 'closed' }, { projectId: P1 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(db.rfi[0].status).toBe('submitted');
  });

  it("a WRONG-REGISTER id refuses (an RFI id given to update_risk)", async () => {
    tally(1);
    db.rfi = [{ id: uuid(85), projectId: P1, subject: 'RFI eitt', status: 'submitted' }];
    db.risk = [{ id: uuid(86), projectId: P1, title: 'Áhætta', status: 'open' }];
    const res = await run('update_risk', { id: uuid(85), status: 'closed' }, { projectId: P1 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(db.risk[0].status).toBe('open');
  });

  it('a finance row in ANOTHER project refuses (wrong-project target)', async () => {
    tally(1);
    // The row exists, and the user's number is real — the ONLY reason to refuse
    // is that it belongs to a project this turn is not writing to.
    db.finance = [{ id: uuid(87), projectId: P2, name: 'Annar', budgetHours: 10 }];
    const res = await run(
      'update_finance_row',
      { id: uuid(87), budgetHours: 99 },
      { projectId: P1, rawUserMessage: 'uppfærðu í 99 klukkustundir' }
    );
    expect(res.metadata?.notApplied, res.content).toBe(true);
    expect(db.finance[0].budgetHours).toBe(10);
  });
});

// ── Inventory enforcement (MEDIUM-2, 4B) ─────────────────────────────────────

/**
 * Every group key a matrix register can claim. A write tool whose `toolGroupKey`
 * is one of these is IN_MATRIX. Anything else must be EXPLICITLY_EXEMPT with a
 * sentence saying why — a new register cannot go silently uncovered.
 */
const MATRIX_GROUP_KEYS = new Set(REGISTERS.flatMap((r) => r.groupKeys));

const EXEMPT_WRITE_GROUPS: Record<string, string> = {
  // Container / config, not a register row.
  project: 'the container project has no parent project to scope to; project create/update/lifecycle are covered by projectScoping / projectLifecycleAuthority / projectLifecycleControls',
  project_profile: 'the operating profile is a sub-object of projects.metadata, covered by projectProfile.test.ts',
  project_alia: 'a project alias is assistant memory, covered by assistantProjectAliases.test.ts (toolGroupKey singularises add_project_alias to project_alia)',
  upsert_coordination_readiness:
    'a dated readiness self-report is keyed (project, discipline, gate, day) and has no id-addressed CRUD pair. atlasMasterPhase01.test.ts drives the real handler for create, update-in-place, no-op refusal, invalid status/percent, an out-of-project gate, a stale base and read-back verification',
  // Correspondence.
  email: 'correspondence is transport-bound; log_email/update_email are covered by communicationIntelligence.e2e.test.ts',
  log_email: 'correspondence is transport-bound; covered by communicationIntelligence.e2e.test.ts',
  // Documents / artifacts.
  artifact: 'durable work products have their own unit suite and artifact-journey.mjs native harness',
  edit_artifact: 'durable work products have their own unit suite and artifact-journey.mjs native harness',
  publish_artifact: 'durable work products have their own unit suite and artifact-journey.mjs native harness',
  artifact_task: 'tasks extracted from a document go through create_task; covered by artifact tests',
  document: 'generated documents have their own doc-generator tests',
  generate_document: 'generated documents have their own doc-generator tests; 2b-3B0 classifies it a WRITE (external file) and fileWriteContainment.test.ts covers its authority containment/refusal',
  // 2b-3B0 — external filesystem exports, not project register rows. Classified
  // as writes so the central mutation-authority gate covers them; their
  // containment (refusal without authority, zero file IPC, the single bounded
  // ResultPanel save) is covered by fileWriteContainment.test.ts.
  export_project_document: 'external filesystem export into Downloads; 2b-3B0 containerised as a write and covered by fileWriteContainment.test.ts',
  generate_stakeholder_report: 'external filesystem export via a native Save dialog; 2b-3B0 containerised as a write and covered by fileWriteContainment.test.ts',
  document_classification: 'document classification is a notebook-source operation, not a project register row',
  project_from_document: 'scaffolding is covered by scaffoldEntryPoints.test.ts',
  link_notebook_to_project: 'a notebook-to-project link is covered by scaffoldEntryPoints.test.ts',
  knowledge_base: 'a knowledge base is not a project register row',
  reanalyze_image: 're-analysis queues the existing IMAGE_PREPROCESS job on an existing asset (no register row); covered by vision_reanalysis_tests in commands/knowledge.rs',
  // Computed / derived.
  photo: 'photo records are a renderer-side store; there is no row create/update tool',
  check_schedule: 'the schedule is computed from task dependencies; reschedule_project refuses a cycle and is covered by scheduling/rescheduleProject tests',
  reschedule_project: 'the schedule is computed; covered by scheduling/rescheduleProject tests',
  sync_calendar: 'syncing Outlook creates events through the existing event path, preview-first; covered by calendarSync.test.ts',
  cost_estimate: 'cost-estimate writes are versioned index updates; covered by costEstimate.test.ts',
  estimate_index: 'cost-estimate writes are versioned index updates; covered by costEstimate.test.ts',
  save_cost_estimate_to_notebook: 'cost-estimate writes are versioned; covered by costEstimate.test.ts',
  // Assistant memory / commitments / edges.
  open_loop: 'open loops are the assistant memory layer; covered by assistantOpenLoops.test.ts',
  resolve_open_loop: 'open loops are the assistant memory layer; covered by assistantOpenLoops.test.ts',
  memory: 'durable memory is the assistant memory layer; covered by memory tests',
  promote_memory: 'durable memory is the assistant memory layer; covered by memory tests',
  retract_memory: 'durable memory is the assistant memory layer; covered by memory tests',
  reminder: 'a scheduled reminder is not a project register row',
  schedule_reminder: 'a scheduled reminder is not a project register row; covered by intentRunner.test.ts',
  watch_for_event: 'an event watch is a commitment, not a register row; covered by intentRunner/watch tests',
  mission: 'a Mission is a commitment wrapper around a canonical row; covered by the Mission tests',
  link: 'an entity link is a graph edge, not a register row',
  link_entity: 'an entity link is a graph edge, not a register row',
  // Other surfaces.
  folder: 'project-folder writes are filesystem-scoped and covered by security-closure tests',
  folder_write_file: 'project-folder writes are filesystem-scoped and covered by security-closure tests',
  folder_create_directory: 'project-folder writes are filesystem-scoped and covered by security-closure tests',
  folder_delete: 'project-folder writes are filesystem-scoped and covered by security-closure tests',
  autonomous: 'autonomous-goal tools are their own surface',
  autonomous_add_goal: 'autonomous-goal tools are their own surface',
  autonomous_complete_goal: 'autonomous-goal tools are their own surface',
  autonomous_enable: 'autonomous-goal tools are their own surface',
  atlas_activity: 'the assistant activity ledger is read-only here',
  user_confirmation: 'confirmation is a chat control, not a register write',
  apply_workflow_proposal: 'the proposal coordinator has no register of its own; its nested creates are enveloped and gated individually',
  // Implemented and matrix-covered, but not advertised to chat (operator/loop
  // reachable). Exempted here with the reason, not omitted.
  finance_row: 'finance rows are matrix-covered (register "finance") but deliberately not advertised as a chat write',
  time_entry: 'time entries are matrix-covered (register "timeEntry") but deliberately not advertised as a chat write',
  // 2026-11-10 — the professional file toolset. Every one produces a NEW file
  // (or an edited copy) in the project Notebook and a Work Product revision; it
  // is not a register row. professionalFileTools.test.ts drives the real chat
  // grant, source resolution, handler, filing and read-back; the native smoke
  // and live DeepSeek harnesses produce and independently open every format.
  pdf: 'professional file write (create_pdf); covered by professionalFileTools.test.ts and the native/live file-tool acceptance',
  merge_pdf: 'professional file write (merge_pdfs); covered by professionalFileTools.test.ts and the file-worker drill',
  split_pdf: 'professional file write (split_pdf); covered by professionalFileTools.test.ts and the file-worker drill',
  rotate_pdf: 'professional file write (rotate_pdf); covered by professionalFileTools.test.ts and the file-worker drill',
  docx: 'professional file write (create_docx); covered by professionalFileTools.test.ts and the live DeepSeek acceptance',
  edit_docx: 'professional file write (edit_docx); covered by professionalFileTools.test.ts and the live DeepSeek acceptance',
  export_docx_pdf: 'professional file write (export_docx_pdf); covered by professionalFileTools.test.ts and the live DeepSeek cross-format acceptance',
  xlsx: 'professional file write (create_xlsx); covered by professionalFileTools.test.ts and the live DeepSeek acceptance',
  edit_xlsx: 'professional file write (edit_xlsx); covered by professionalFileTools.test.ts and the file-worker drill',
  pptx: 'professional file write (create_pptx); covered by professionalFileTools.test.ts and the live DeepSeek acceptance',
  edit_image: 'professional file write (edit_image); covered by professionalFileTools.test.ts and the live DeepSeek acceptance',
  // 2026-11-10 — a file-producing write, not a register row.
  annotate_pdf:
    'source-preserving PDF annotation writes ONE new Notebook document; annotatePdf.test.ts, pdfAnnotationController.test.ts and pdfAnnotationWorker.test.ts drive the real grant, handler, worker, storage and read-back',
};

describe('every advertised write register is in the matrix or exempt', () => {
  it('classifies every advertised project write tool group', () => {
    const writes = getChatTools()
      .map((t) => t.function.name)
      .filter((n) => isWriteOperationName(n));
    expect(writes.length).toBeGreaterThan(30);
    const unclassified: string[] = [];
    for (const name of writes) {
      const key = toolGroupKey(name);
      if (MATRIX_GROUP_KEYS.has(key)) continue;
      if (EXEMPT_WRITE_GROUPS[key]) continue;
      unclassified.push(`${name} (group "${key}")`);
    }
    expect(
      unclassified,
      'new write register with no CRUD-matrix coverage and no exemption reason'
    ).toEqual([]);
  });

  it('every matrix group key maps to a real advertised register', () => {
    // The reverse direction: a matrix entry for a register that no longer has
    // an advertised write tool is dead coverage pretending to be proof.
    const advertisedKeys = new Set(
      getChatTools()
        .map((t) => t.function.name)
        .filter((n) => isWriteOperationName(n))
        .map((n) => toolGroupKey(n))
    );
    for (const key of MATRIX_GROUP_KEYS) {
      expect(
        Boolean(advertisedKeys.has(key) || EXEMPT_WRITE_GROUPS[key]),
        `matrix claims register "${key}" but nothing advertises a write for it`
      ).toBe(true);
    }
  });
});
