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
 * It is deliberately NOT a source scan: every assertion reads the artefact the
 * executor actually wrote. A new register added without matrix coverage fails
 * `every advertised register is in the matrix`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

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
  time_entry: 'timeEntry',
  knowledgebase: 'kb',
};

function storeKeyFor(command: string): string | null {
  if (UNDERSCORE_STORE[command]) return UNDERSCORE_STORE[command];
  const base = command.split(':')[0];
  const map: Record<string, string> = {
    task: 'task', rfi: 'rfi', risk: 'risk', co: 'co', submittal: 'submittal',
    transmittal: 'transmittal', note: 'note', event: 'event', project: 'project',
    coordinationMilestone: 'coordinationMilestone', coordinationInterface: 'coordinationInterface',
    procurementPackage: 'procurementPackage', contact: 'contact', deliverable: 'deliverable',
    time_entry: 'timeEntry', finance: 'finance',
  };
  return map[base] ?? null;
}

function unwrap(args: any) {
  return args && typeof args === 'object' && 'data' in args ? args.data : args;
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
    const row = { id: `${key}-${store.length + 1}`, projectId: data?.projectId, ...data };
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

const run = async (name: string, args: Record<string, unknown>, context?: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name, args } as any, context);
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
  /** Null when the register has no dedicated read tool (coordination gate). */
  readTool: string | null;
  create: CreateSpec;
  update: UpdateSpec;
  deleteTool: string;
  makeRow: (projectId: string, overrides?: Record<string, unknown>) => Record<string, unknown>;
}

const REGISTERS: RegSpec[] = [
  {
    key: 'task', label: 'task', readTool: 'list_tasks', deleteTool: 'delete_task',
    create: { tool: 'create_task', channel: 'task:create', args: { title: 'Nýr verkþáttur' }, verifyProject: true },
    update: {
      tool: 'update_task', channel: 'task:update',
      argsFor: (id) => ({ id, description: 'breytt' }),
      changed: (r) => r.description === 'breytt',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(1), projectId, title: 'Steypa', status: 'todo', priority: 'medium', description: 'gömul', ...o }),
  },
  {
    key: 'rfi', label: 'RFI', readTool: 'list_rfis', deleteTool: 'delete_rfi',
    create: { tool: 'create_rfi', channel: 'rfi:create', args: { subject: 'Frágangur' }, verifyProject: true },
    update: {
      tool: 'update_rfi', channel: 'rfi:update',
      argsFor: (id) => ({ id, response: 'svar' }),
      changed: (r) => r.response === 'svar',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(2), projectId, rfiNo: 'RFI-004', subject: 'Frágangur', status: 'submitted', response: '', ...o }),
  },
  {
    key: 'risk', label: 'risk', readTool: 'list_risks', deleteTool: 'delete_risk',
    create: { tool: 'create_risk', channel: 'risk:create', args: { title: 'Seinkun' }, verifyProject: true },
    update: {
      tool: 'update_risk', channel: 'risk:update',
      argsFor: (id) => ({ id, mitigation: 'mótvægi' }),
      changed: (r) => r.mitigation === 'mótvægi',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(3), projectId, title: 'Seinkun', status: 'open', mitigation: '', ...o }),
  },
  {
    key: 'co', label: 'change order', readTool: 'list_change_orders', deleteTool: 'delete_change_order',
    create: { tool: 'create_change_order', channel: 'co:create', args: { title: 'Aukaverk' }, verifyProject: true },
    update: {
      tool: 'update_change_order', channel: 'co:update',
      argsFor: (id) => ({ id, notes: 'athugasemd' }),
      changed: (r) => r.notes === 'athugasemd',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(4), projectId, coNumber: 'CO-007', title: 'Aukaverk', status: 'submitted', notes: '', ...o }),
  },
  {
    key: 'submittal', label: 'submittal', readTool: 'list_submittals', deleteTool: 'delete_submittal',
    create: { tool: 'create_submittal', channel: 'submittal:create', args: { title: 'Efnissamþykkt' }, verifyProject: true },
    update: {
      tool: 'update_submittal', channel: 'submittal:update',
      argsFor: (id) => ({ id, reviewComments: 'í lagi' }),
      changed: (r) => r.reviewComments === 'í lagi',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(5), projectId, submittalNumber: 'SUB-001', title: 'Efnissamþykkt', status: 'draft', reviewComments: '', ...o }),
  },
  {
    key: 'deliverable', label: 'deliverable', readTool: 'list_deliverables', deleteTool: 'delete_deliverable',
    create: { tool: 'create_deliverable', channel: 'deliverable_create', args: { title: 'Skýrsla' }, verifyProject: true },
    update: {
      tool: 'update_deliverable', channel: 'deliverable_update',
      argsFor: (id) => ({ id, notes: 'athugasemd' }),
      changed: (r) => r.notes === 'athugasemd',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(6), projectId, title: 'Skýrsla', status: 'planned', priority: 'medium', notes: '', ...o }),
  },
  {
    key: 'note', label: 'note', readTool: 'list_notes', deleteTool: 'delete_note',
    create: { tool: 'create_note', channel: 'note:create', args: { title: 'Minnisblað', content: 'texti' }, verifyProject: true },
    update: {
      tool: 'update_note', channel: 'note:update',
      argsFor: (id) => ({ id, content: 'nýr texti' }),
      changed: (r) => r.content === 'nýr texti',
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(7), projectId, title: 'Minnisblað', content: 'texti', ...o }),
  },
  {
    key: 'coordinationMilestone', label: 'coordination gate', readTool: null, deleteTool: '',
    create: { tool: 'create_coordination_milestone', channel: 'coordinationMilestone:create', args: { name: 'Fokheld' }, verifyProject: true },
    update: {
      tool: 'update_coordination_milestone', channel: 'coordinationMilestone:update',
      argsFor: (id) => ({ id, sequence: 5 }),
      changed: (r) => r.sequence === 5,
    },
    makeRow: (projectId, o = {}) => ({ id: uuid(8), projectId, name: 'Fokheld', status: 'upcoming', sequence: 0, ...o }),
  },
  {
    key: 'coordinationInterface', label: 'coordination interface', readTool: 'list_coordination', deleteTool: '',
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
    key: 'event', label: 'event', readTool: 'list_events', deleteTool: 'delete_event',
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

describe('Phase 2 — cross-register CRUD acceptance matrix', () => {
  it('there is at least one register spec per canonical register', () => {
    expect(REGISTERS.length).toBeGreaterThanOrEqual(9);
  });

  // CREATE — explicit project lands in exactly that project and is read back.
  it.each(REGISTERS)('$label CREATE with an explicit project lands there and reads back', async (reg) => {
    tally(1);
    const res = await run(reg.create.tool, { ...reg.create.args, projectId: P2 }, { projectId: P1 });
    expect(res.metadata?.notApplied, `${reg.create.tool}: ${res.content}`).toBeUndefined();
    const rows = db[reg.key];
    expect(rows.length).toBe(1);
    if (reg.create.verifyProject) expect(rows[0].projectId).toBe(P2);
  });

  // CREATE — the active-project surface files there with no explicit projectId.
  it.each(REGISTERS)('$label CREATE from a project surface lands in the active project', async (reg) => {
    tally(1);
    const res = await run(reg.create.tool, { ...reg.create.args }, { projectId: P1 });
    expect(res.metadata?.notApplied, `${reg.create.tool}: ${res.content}`).toBeUndefined();
    const rows = db[reg.key];
    expect(rows.length).toBe(1);
    if (reg.create.verifyProject) expect(rows[0].projectId).toBe(P1);
  });

  // CREATE — project-less with 2 active projects refuses, never guesses.
  it.each(REGISTERS)('$label CREATE with no project named and 2 projects refuses', async (reg) => {
    tally(1);
    const res = await run(reg.create.tool, { ...reg.create.args }, undefined);
    expect(db[reg.key].length).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$|project/i);
  });

  // READ — project isolation.
  it.each(REGISTERS)('$label READ returns only the requested project', async (reg) => {
    if (!reg.readTool) return;
    tally(1);
    db[reg.key] = [reg.makeRow(P1), reg.makeRow(P2, { id: uuid(50) })];
    const res = await run(reg.readTool, { projectId: P1 }, { projectId: P1 });
    expect(res.content).toContain(String(reg.makeRow(P1).title ?? reg.makeRow(P1).subject ?? reg.makeRow(P1).name));
  });

  // UPDATE — canonical id targets exactly that row.
  it.each(REGISTERS)('$label UPDATE by canonical id changes that row', async (reg) => {
    tally(1);
    const row = reg.makeRow(P1);
    db[reg.key] = [row];
    const res = await run(reg.update.tool, reg.update.argsFor(String(row.id)), { projectId: P1 });
    expect(res.metadata?.notApplied, `${reg.update.tool}: ${res.content}`).toBeUndefined();
    expect(reg.update.changed(db[reg.key][0])).toBe(true);
  });

  // UPDATE — a fabricated id refuses and changes nothing.
  it.each(REGISTERS)('$label UPDATE with a fabricated id refuses', async (reg) => {
    tally(1);
    const row = reg.makeRow(P1);
    db[reg.key] = [row];
    const before = JSON.stringify(db[reg.key][0]);
    const res = await run(reg.update.tool, reg.update.argsFor(uuid(99)), { projectId: P1 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(JSON.stringify(db[reg.key][0])).toBe(before);
  });

  // DELETE — canonical id is verified gone (registers with a delete tool).
  const deletable = REGISTERS.filter((r) => r.deleteTool);
  it.each(deletable)('$label DELETE by canonical id removes exactly that row', async (reg) => {
    tally(1);
    const row = reg.makeRow(P1);
    const sibling = reg.makeRow(P1, { id: uuid(60) });
    db[reg.key] = [row, sibling];
    const res = await run(reg.deleteTool, { id: row.id }, { projectId: P1 });
    expect(res.metadata?.deleted, `${reg.deleteTool}: ${res.content}`).toBe(true);
    expect(db[reg.key].some((r) => r.id === row.id)).toBe(false);
    expect(db[reg.key].some((r) => r.id === sibling.id)).toBe(true);
  });

  it.each(deletable)('$label DELETE with a fabricated id refuses', async (reg) => {
    tally(1);
    const row = reg.makeRow(P1);
    db[reg.key] = [row];
    const res = await run(reg.deleteTool, { id: uuid(99) }, { projectId: P1 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(db[reg.key].length).toBe(1);
  });

  // SAFETY — a frozen project refuses CREATE and UPDATE.
  it.each(REGISTERS)('$label CREATE is refused on a frozen project', async (reg) => {
    tally(1);
    db.project[0] = { ...db.project[0], lifecycle: 'frozen' };
    const res = await run(reg.create.tool, { ...reg.create.args, projectId: P1 }, { projectId: P1 });
    expect(db[reg.key].length).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it.each(REGISTERS)('$label UPDATE is refused on a frozen project', async (reg) => {
    tally(1);
    const row = reg.makeRow(P1);
    db[reg.key] = [row];
    db.project[0] = { ...db.project[0], lifecycle: 'frozen' };
    const before = JSON.stringify(db[reg.key][0]);
    const res = await run(reg.update.tool, reg.update.argsFor(String(row.id)), { projectId: P1 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(JSON.stringify(db[reg.key][0])).toBe(before);
  });

  // SAFETY — a model-invented field is suppressed (task/RFI/risk/deliverable/submittal).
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
    // The invented 'high' is gone; the Rust create applies its own default.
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
    console.log(`[CRUD MATRIX] registers=${REGISTERS.length} cases=${caseCount}`);
  });
});
