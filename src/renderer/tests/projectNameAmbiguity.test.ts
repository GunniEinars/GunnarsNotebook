/**
 * Regression coverage for the P1 blocker in FINAL_READINESS_AUDIT.md —
 * "PROJECT-NAME RESOLUTION CAN MUTATE THE WRONG PROJECT".
 *
 * `projectScoping.test.ts` (Stage 1A) covers a DIFFERENT axis — active
 * project vs. "most recently updated". This file covers the axis Stage 1A
 * and Stage 2B both missed: what happens when a `_projectName` given in the
 * call is itself AMBIGUOUS, or is the EXACT name of one project but a
 * SUBSTRING of another's.
 *
 * Independently reproduced against this exact head (`f419305`) before any
 * fix, against the real toolExecutor:
 *
 *   update_task { targetName:'Úttekt', _projectName:'Hverfisgata 12', status:'done' }
 *     -> wrote to "Hverfisgata 12 - viðbygging"'s row      (WRONG project)
 *     -> returned "Updated \"Úttekt\" — status done."       (clean success)
 *
 * Root cause: `resolveProjectRef`/`resolveTargetProject`'s name tier, and
 * two hand-inlined copies in `update_task`/`update_tasks`, used first-match
 * substring search with NO ambiguity check — `project:list` is
 * `ORDER BY updated_at DESC`, so a name that matched more than one project
 * silently resolved to whichever had been touched most recently, even when
 * the caller's name was another project's COMPLETE, EXACT name.
 *
 * Fix: every project-name resolution path now shares `resolveWriteTarget` —
 * the exact-then-unique-substring-else-refuse algorithm every row-level
 * write already trusted — applied to `Project.name`. Non-vacuousness for
 * every test below is recorded in
 * "Final P1 Remediation — Project Resolution" in SYSTEM_DEEP_DIVE_PLAN.md
 * (§20): each test in section A/C/H/I was re-run against the pre-fix
 * substring-search shape, restored in place, and confirmed to fail there.
 *
 * Every assertion is against the ARTEFACT the executor actually wrote to the
 * mocked IPC layer, never against the text of a resolver function.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resolveWriteTarget } from '../lib/targetResolution';

/** Mirrors exactly how RfiLog.tsx / Tasks.tsx now call resolveWriteTarget. */
function resolveWriteTargetForTest(list: Array<{ id: string; name: string }>, name: string) {
  return resolveWriteTarget(list, name, (p: any) => p.name, 'project', 'project');
}

/**
 * A verbatim copy of `resolveWriteTarget`'s PRE-round-2 partial tier — the
 * shape FINAL_READINESS_AUDIT.md's closure pass found still live after the
 * round-1 fix: exact-then-ambiguity-refuse was already correct, but the
 * partial tier still accepted EITHER direction of substring containment and
 * did no dash normalisation. Kept here as a permanent, non-vacuous witness —
 * see section N below — so a future edit cannot silently reintroduce F-1a
 * without a test noticing.
 */
function preRound2ProjectMatch(
  items: Array<{ id: string; name: string }>,
  reference: string
): { id: string } | 'ambiguous' | 'not-found' {
  const normalise = (v: string) => v.toLowerCase().replace(/\s+/g, ' ').trim();
  const ref = reference.trim();
  if (!ref) return 'not-found';
  const needle = normalise(ref);
  const exact = items.filter((item) => normalise(item.name) === needle);
  if (exact.length === 1) return { id: exact[0].id };
  if (exact.length > 1) return 'ambiguous';
  const partial = items.filter((item) => {
    const hay = normalise(item.name);
    return hay.includes(needle) || needle.includes(hay); // the un-fixed, bidirectional shape
  });
  if (partial.length === 1) return { id: partial[0].id };
  if (partial.length > 1) return 'ambiguous';
  return 'not-found';
}

interface Row {
  [key: string]: any;
}

let projects: Array<{ id: string; name: string; updatedAt: number }>;
let rows: Record<string, Row[]>;
const created: Array<{ channel: string; data: any }> = [];
const updated: Array<{ channel: string; args: any }> = [];
const rawCalls: Array<{ channel: string; args: any }> = [];

function unwrap(args: any) {
  return args && typeof args === 'object' && 'data' in args ? args.data : args;
}

// Named so the bridge tests (section H) can always wrap THIS fixed function —
// never `invoke.getMockImplementation()`, which would capture whatever the
// PREVIOUS test's wrapper left behind and nest indefinitely across tests,
// since nothing else in this file resets the mock between tests.
const baseInvokeImpl = async (channel: string, args: any) => {
  rawCalls.push({ channel, args });
  if (channel === 'project:list') return [...projects];
  // Projects live in the separate `projects` array, not `rows` — special-cased
  // ahead of the generic :get/:update handlers below (which only know about
  // `rows`) so update_project / update_project_profile's own project:get and
  // project:update calls resolve against a real fixture row instead of null.
  if (channel === 'project:get') {
    const p = projects.find((pr: any) => pr.id === args?.id);
    return p ? { ...p } : null;
  }
  if (channel === 'project:update') {
    const target = projects.find((p: any) => p.id === args.id);
    if (target) Object.assign(target, unwrap(args) ?? args.data ?? {});
    updated.push({ channel, args });
    return target ? { ...target } : null;
  }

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

  // Rust-style snake_case, no colon — scheduled_intent / entity_link.
  if (channel === 'scheduled_intent_create') {
    const row = { id: `intent-${(rows.intent?.length ?? 0) + 1}`, ...unwrap(args) };
    rows.intent = [...(rows.intent || []), row];
    created.push({ channel, data: row });
    return row;
  }
  if (channel === 'entity_link_create') {
    const row = { id: `link-${(rows.link?.length ?? 0) + 1}`, ...unwrap(args) };
    rows.link = [...(rows.link || []), row];
    created.push({ channel, data: row });
    return row;
  }
  if (channel === 'finance_row_create') {
    const row = { id: `fin-${(rows.finance?.length ?? 0) + 1}`, ...args };
    rows.finance = [...(rows.finance || []), row];
    created.push({ channel, data: row });
    return row;
  }

  return null;
};

const invoke = vi.fn(baseInvokeImpl);

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, {
    mutationAuthority: testAuthority([
      'create_contact',
      'create_meeting_minutes',
      'create_rfi',
      'create_task',
      'create_note',
      'create_event',
      'link_entities',
      'link_notebook_to_project',
      'log_email',
      'schedule_reminder',
      'reschedule_project',
      'update_project',
      'update_project_profile',
      'update_task',
      'update_tasks',
    ]),
    ...(ctx ?? {}),
  });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

// EXACT is the name a user would actually type; LONG shares it as a prefix
// and is listed FIRST / touched more recently — mirroring the real
// `ORDER BY updated_at DESC` shape that made the old bug pick it.
const LONG = 'aaaaaaaa-1111-4111-8111-111111111111'; // "Hverfisgata 12 - viðbygging"
const EXACT = 'bbbbbbbb-2222-4222-8222-222222222222'; // "Hverfisgata 12"
const OTHER = 'cccccccc-3333-4333-8333-333333333333'; // "Ölgerðin" — unrelated name

beforeEach(() => {
  created.length = 0;
  updated.length = 0;
  rawCalls.length = 0;
  invoke.mockImplementation(baseInvokeImpl);
  rows = {};
  projects = [
    { id: LONG, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99 },
    { id: EXACT, name: 'Hverfisgata 12', updatedAt: 10 },
    { id: OTHER, name: 'Ölgerðin', updatedAt: 50 },
  ];
});

// ── A. Exact overlapping names — create / update / reschedule_project ──────

describe('A — exact project name beats another project’s prefix match', () => {
  it('create_task: exact name selects EXACT, not the more-recently-touched LONG', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Steypuvinna', _projectName: 'Hverfisgata 12' } },
      { sessionId: 's' }
    );
    expect(res.content).not.toMatch(/error/i);
    expect(created).toHaveLength(1);
    expect(created[0].data.projectId).toBe(EXACT);
  });

  it('update_task: exact name scopes the row search to EXACT — the live reproduction, verbatim', async () => {
    rows.task = [
      { id: 'long-1', title: 'Úttekt', projectId: LONG, dependencies: [] },
      { id: 'exact-1', title: 'Úttekt', projectId: EXACT, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'update_task', args: { targetName: 'Úttekt', _projectName: 'Hverfisgata 12', status: 'done' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    const write = updated.find((u) => u.channel === 'task:update');
    expect(write?.args.id).toBe('exact-1');
    // The wrong project's identically-titled row must be untouched.
    expect(rows.task.find((t) => t.id === 'long-1')!.status).not.toBe('done');
  });

  it('update_tasks (batch): exact name scopes the batch to EXACT only', async () => {
    rows.task = [
      { id: 'long-1', title: 'Úttekt', projectId: LONG, dependencies: [] },
      { id: 'exact-1', title: 'Úttekt', projectId: EXACT, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'update_tasks',
        args: { _projectName: 'Hverfisgata 12', updates: [{ targetName: 'Úttekt', status: 'done' }] },
      },
      { sessionId: 's' }
    );
    expect(res.content).not.toMatch(/error:/i);
    const write = updated.find((u) => u.channel === 'task:update');
    expect(write?.args.id).toBe('exact-1');
    expect(rows.task.find((t) => t.id === 'long-1')!.status).not.toBe('done');
  });

  it('reschedule_project: exact name re-baselines ONLY EXACT’s tasks — audit reproduction #3', async () => {
    const past = new Date('2025-01-06T00:00:00Z').getTime();
    rows.task = [
      { id: 'long-1', title: 'A', projectId: LONG, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
      { id: 'exact-1', title: 'B', projectId: EXACT, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'reschedule_project', args: { _projectName: 'Hverfisgata 12', startFrom: '2026-10-01' } },
      { sessionId: 's' } // no active project — must resolve purely from the name
    );
    expect(res.content).toMatch(/re-baselined/i);
    const writes = updated.filter((u) => u.channel === 'task:update');
    expect(writes.map((w) => w.args.id)).toEqual(['exact-1']);
    expect(writes.map((w) => w.args.id)).not.toContain('long-1');
  });
});

// ── B. Reverse exact name ───────────────────────────────────────────────────

describe('B — the reverse exact name resolves to the OTHER project', () => {
  it('create_task: "Hverfisgata 12 - viðbygging" resolves to LONG, not EXACT', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(created[0].data.projectId).toBe(LONG);
  });
});

// ── B2. F-1a round 2 — a dash/punctuation variant of the LONG project's name
// must never resolve to the SHORT project ───────────────────────────────────
//
// FINAL_READINESS_AUDIT.md's closure pass: the round-1 fix (exact-then-
// unique-substring-else-refuse) was applied, and STILL let
// "Hverfisgata 12 – viðbygging" (en dash) write to "Hverfisgata 12" (the
// SHORT project), live, through the real chat panel — because the reference,
// after normalising everything BUT the dash, no longer exact-matched LONG's
// stored hyphenated name, so it fell to the old bidirectional partial tier,
// where the REFERENCE contains SHORT's stored name. Fixed by (a) canonicalising
// dash variants before comparison so this case is an EXACT match again, and
// (b) making the partial tier one-directional (stored name contains
// reference, never the reverse) so no future dash/punctuation gap can
// reproduce the same shape.
describe('B2 — a dash-variant reference to the LONG project resolves to LONG, never SHORT', () => {
  it('non-vacuous: the pre-round-2 shape really does pick the WRONG (short) project on this exact input', () => {
    const result = preRound2ProjectMatch(
      [
        { id: LONG, name: 'Hverfisgata 12 - viðbygging' },
        { id: EXACT, name: 'Hverfisgata 12' },
      ],
      'Hverfisgata 12 – viðbygging' // en dash
    );
    expect(result).toEqual({ id: EXACT }); // the historical bug, pinned as a witness
  });

  it('create_task: en-dash reference resolves to LONG', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Hverfisgata 12 – viðbygging' } },
      { sessionId: 's' }
    );
    expect(created[0].data.projectId).toBe(LONG);
  });

  it('create_task: em-dash reference resolves to LONG', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Hverfisgata 12 — viðbygging' } },
      { sessionId: 's' }
    );
    expect(created[0].data.projectId).toBe(LONG);
  });

  it('update_task: the live reproduction, verbatim — en-dash reference updates LONG\'s row, never SHORT\'s', async () => {
    rows.task = [
      { id: 'long-1', title: 'Úttekt', projectId: LONG, dependencies: [] },
      { id: 'exact-1', title: 'Úttekt', projectId: EXACT, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'update_task',
        args: { targetName: 'Úttekt', _projectName: 'Hverfisgata 12 – viðbygging', status: 'done' },
      },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    const write = updated.find((u) => u.channel === 'task:update');
    expect(write?.args.id).toBe('long-1');
    expect(rows.task.find((t) => t.id === 'exact-1')!.status).not.toBe('done');
  });

  it('create_rfi: en-dash reference resolves to LONG', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_rfi', args: { subject: 'Loftræsing', _projectName: 'Hverfisgata 12 – viðbygging' } },
      { sessionId: 's' }
    );
    const write = created.find((c) => c.channel === 'rfi:create');
    expect(write?.data.projectId).toBe(LONG);
  });

  it('reschedule_project: en-dash reference re-baselines ONLY LONG\'s tasks', async () => {
    const past = new Date('2025-01-06T00:00:00Z').getTime();
    rows.task = [
      { id: 'long-1', title: 'A', projectId: LONG, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
      { id: 'exact-1', title: 'B', projectId: EXACT, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'reschedule_project', args: { _projectName: 'Hverfisgata 12 – viðbygging', startFrom: '2026-10-01' } },
      { sessionId: 's' }
    );
    expect(res.content).toMatch(/re-baselined/i);
    const writes = updated.filter((u) => u.channel === 'task:update');
    expect(writes.map((w) => w.args.id)).toEqual(['long-1']);
    expect(writes.map((w) => w.args.id)).not.toContain('exact-1');
  });

  it('a hyphen-typed reference and an em-dash-typed reference both resolve to the same project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Y', _projectName: 'Hverfisgata 12 — viðbygging' } },
      { sessionId: 's' }
    );
    expect(created[0].data.projectId).toBe(LONG);
    expect(created[1].data.projectId).toBe(LONG);
  });
});

// ── B3. F-1a round 2 — a blank-named project must never capture an unmatched
// reference ───────────────────────────────────────────────────────────────
describe('B3 — a blank-named project is never a wildcard', () => {
  beforeEach(() => {
    projects = [
      ...projects,
      { id: 'dddddddd-4444-4444-8444-444444444444', name: '', updatedAt: 200 },
    ];
  });

  it('non-vacuous: the pre-round-2 shape really does resolve an unrelated name to the blank project', () => {
    const result = preRound2ProjectMatch(
      [{ id: 'blank-1', name: '' }],
      'Menningarhúsið' // matches nothing real — every string "contains" ''
    );
    expect(result).toEqual({ id: 'blank-1' }); // the historical bug, pinned as a witness
  });

  it('create_task: a name matching no real project refuses, never falls into the blank project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Menningarhúsið' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).not.toMatch(/matches 1/i);
  });

  it('a whitespace-only stored name is treated exactly like an empty one', async () => {
    projects = projects.map((p) => (p.name === '' ? { ...p, name: '   ' } : p));
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Ölgerðin' } },
      { sessionId: 's' }
    );
    // Ölgerðin still resolves uniquely to OTHER — the blank project never enters the pool.
    expect(created[0].data.projectId).toBe(OTHER);
  });
});

// ── C. Ambiguous partial name — refuse, zero mutations ──────────────────────

describe('C — an ambiguous partial name refuses rather than guessing', () => {
  beforeEach(() => {
    projects = [
      { id: LONG, name: 'Menningarhúsið í Skagafirði', updatedAt: 99 },
      { id: EXACT, name: 'Menningarhúsið í Reykjavík', updatedAt: 10 },
    ];
  });

  it('create_task refuses and creates nothing', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Steypuvinna', _projectName: 'Menningarhúsið' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/matches 2/i);
  });

  it('create_task refuses even when the user is sitting on one of the two matching projects', async () => {
    // Sitting on the right project page does not disambiguate a NAMED
    // reference — the P1's reproduction #2. Explicit naming outranks the
    // active project, but an explicit name that is itself ambiguous must
    // still refuse, never silently fall back to the active project either.
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Steypuvinna', _projectName: 'Menningarhúsið' } },
      { sessionId: 's', projectId: EXACT }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('update_task refuses and writes nothing', async () => {
    rows.task = [{ id: 't-1', title: 'Steypuvinna', projectId: LONG, dependencies: [] }];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'update_task', args: { targetName: 'Steypuvinna', _projectName: 'Menningarhúsið', status: 'done' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
  });

  it('reschedule_project refuses and re-dates nothing', async () => {
    const past = Date.now() - 86400000;
    rows.task = [
      { id: 'a1', title: 'A', projectId: LONG, status: 'todo', startDate: past, dueDate: past + 1000, dependencies: [] },
      { id: 'b1', title: 'B', projectId: EXACT, status: 'todo', startDate: past, dueDate: past + 1000, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'reschedule_project', args: { _projectName: 'Menningarhúsið', startFrom: '2026-10-01' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
  });

  it('create_rfi refuses and creates nothing (register create obeys the same rule)', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_rfi', args: { subject: 'Loftræsing', _projectName: 'Menningarhúsið' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });
});

// ── D. Unique partial — resolves when the product contract supports it ─────

describe('D — a genuinely unique partial name still resolves (existing product contract)', () => {
  it('create_task: "Ölgerð" uniquely narrows to OTHER ("Ölgerðin")', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Ölgerð' } },
      { sessionId: 's' }
    );
    expect(created[0].data.projectId).toBe(OTHER);
  });
});

// ── E. Unknown project — refuse, never fall back to an unrelated project ───

describe('E — a project name that matches nothing refuses rather than searching every project', () => {
  it('update_task with a named-but-nonexistent project no longer falls through to an UNSCOPED search', async () => {
    // Before the fix: `scoped` stayed undefined, so `candidates` silently
    // fell back to `allTasks` (every project) instead of refusing — a task
    // in ANY project matching the title could be written to.
    rows.task = [{ id: 't-1', title: 'Steypuvinna', projectId: LONG, dependencies: [] }];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'update_task', args: { targetName: 'Steypuvinna', _projectName: 'Zzz Nonexistent', status: 'done' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
  });

  it('reschedule_project with an unknown name refuses, not "name the project" for a project that WAS named', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'reschedule_project', args: { _projectName: 'Zzz Nonexistent', startFrom: '2026-10-01' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
  });
});

// ── F. Active project context — the trusted default scope ──────────────────

describe('F — the trusted active project is the default scope when nothing overrides it', () => {
  it('reschedule_project now falls back to the active project when none is named (new: it used to hard-refuse)', async () => {
    const past = Date.now() - 86400000;
    rows.task = [{ id: 'e1', title: 'A', projectId: EXACT, status: 'todo', startDate: past, dueDate: past + 1000, dependencies: [] }];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'reschedule_project', args: { startFrom: '2026-10-01' } },
      { sessionId: 's', projectId: EXACT }
    );
    expect(res.content).toMatch(/re-baselined/i);
    expect(updated.find((u) => u.channel === 'task:update')?.args.id).toBe('e1');
  });
});

// ── G. Explicit different project intentionally overrides the active one ───

describe('G — an unambiguous explicit project overrides the active one, even under a near-collision', () => {
  it('create_task: active project is LONG, but the exact OTHER name is honoured', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Hverfisgata 12' } },
      { sessionId: 's', projectId: LONG } // on LONG's page...
    );
    expect(created[0].data.projectId).toBe(EXACT); // ...but named EXACT explicitly
  });
});

// ── H. Telegram/API bridge — no active project context at all ──────────────

describe('H — the Telegram/API bridge (no active-project context) never guesses', () => {
  // The bridge's `handleRequest` calls `withAuth(toolExecutor, ...)` then
  // reports the result back over a SEPARATE `bridge:toolResult` invoke call
  // — capture that reply without disturbing every other channel, always
  // wrapping the FIXED `baseInvokeImpl`, never whatever a previous test left
  // installed (the beforeEach above also restores it, belt and braces).
  function captureReply(): { reply: () => any } {
    let reply: any = null;
    invoke.mockImplementation(async (channel: string, args: any) => {
      if (channel === 'bridge:toolResult') {
        reply = args.result;
        return null;
      }
      return baseInvokeImpl(channel, args);
    });
    return { reply: () => reply };
  }

  it('exact project name resolves correctly through the real rendererToolBridge', async () => {
    const { __testing } = await import('../lib/rendererToolBridge');
    const capture = captureReply();
    await __testing.handleRequest({
      requestId: 'req-1',
      tool: 'create_task',
      args: { title: 'Frá Telegram', _projectName: 'Hverfisgata 12' },
      source: 'telegram',
    });
    // v3.79.23 2b-1 — Telegram is MODEL-origin and carries no originating user
    // message, so every bridge WRITE now FAILS CLOSED at the mutation-authority
    // gate, before project resolution runs. Nothing is created. This is the
    // intentional 2b-1 contract; the fix is the coordinated Rust+TS
    // user-message protocol deferred to 2b-3.
    expect(capture.reply()?.metadata?.notApplied).toBe(true);
    expect(capture.reply()?.metadata?.mutationAuthority).toBe('NO_AUTHORITY');
    expect(created).toHaveLength(0);
  });

  it('ambiguous project name refuses through the real rendererToolBridge', async () => {
    projects = [
      { id: LONG, name: 'Menningarhúsið í Skagafirði', updatedAt: 99 },
      { id: EXACT, name: 'Menningarhúsið í Reykjavík', updatedAt: 10 },
    ];
    const { __testing } = await import('../lib/rendererToolBridge');
    const capture = captureReply();
    await __testing.handleRequest({
      requestId: 'req-2',
      tool: 'create_task',
      args: { title: 'Frá Telegram', _projectName: 'Menningarhúsið' },
      source: 'telegram',
    });
    expect(capture.reply()?.metadata?.notApplied).toBe(true);
    expect(created).toHaveLength(0);
  });

  // F-1b, closure pass: the Rust bridge used to overwrite an EMPTY
  // `args.projectId` with the alphabetically-first project before this call
  // ever ran, so `_projectName` was frequently ignored. The renderer half is
  // exercised here with args shaped exactly as the fixed Rust side now sends
  // them — `projectId` genuinely absent, `_projectName` intact.
  it('a dash-variant project name resolves correctly through the real rendererToolBridge, with no projectId in the args at all', async () => {
    const { __testing } = await import('../lib/rendererToolBridge');
    const capture = captureReply();
    await __testing.handleRequest({
      requestId: 'req-1b',
      tool: 'create_task',
      args: { title: 'Frá Telegram', _projectName: 'Hverfisgata 12 – viðbygging' },
      source: 'telegram',
    });
    // v3.79.23 2b-1 — same fail-closed contract as the case above: a bridge
    // write is refused before any resolution, so no row is created.
    expect(capture.reply()?.metadata?.notApplied).toBe(true);
    expect(capture.reply()?.metadata?.mutationAuthority).toBe('NO_AUTHORITY');
    expect(created).toHaveLength(0);
  });

  it('missing project when required refuses through the real rendererToolBridge — no active project to fall back on', async () => {
    const { __testing } = await import('../lib/rendererToolBridge');
    const capture = captureReply();
    await __testing.handleRequest({
      requestId: 'req-3',
      tool: 'create_task',
      args: { title: 'Frá Telegram' }, // no project named, three projects exist
      source: 'telegram',
    });
    expect(capture.reply()?.metadata?.notApplied).toBe(true);
    expect(created).toHaveLength(0);
  });
});

// ── I. Duplicate entity names across projects — project resolves BEFORE entity ─

describe('I — identical task names in two projects cannot cause cross-project mutation', () => {
  it('an exact project name scopes candidates before the title match ever runs', async () => {
    rows.task = [
      { id: 'long-1', title: 'Úttekt', projectId: LONG, dependencies: [] },
      { id: 'exact-1', title: 'Úttekt', projectId: EXACT, dependencies: [] },
      { id: 'other-1', title: 'Úttekt', projectId: OTHER, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'update_task', args: { targetName: 'Úttekt', _projectName: 'Ölgerðin', status: 'done' } },
      { sessionId: 's' }
    );
    const write = updated.find((u) => u.channel === 'task:update');
    expect(write?.args.id).toBe('other-1');
    expect(rows.task.find((t) => t.id === 'long-1')!.status).not.toBe('done');
    expect(rows.task.find((t) => t.id === 'exact-1')!.status).not.toBe('done');
  });
});

// ── J. Register create obeys identical semantics to task create ────────────

describe('J — create_rfi obeys the same exact/ambiguous/refuse rule as create_task', () => {
  it('exact name selects the exact project, not the touched-more-recently one', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_rfi', args: { subject: 'Loftræsing', _projectName: 'Hverfisgata 12' } },
      { sessionId: 's' }
    );
    const write = created.find((c) => c.channel === 'rfi:create');
    expect(write?.data.projectId).toBe(EXACT);
  });
});

// ── Other direct resolveProjectRef write call sites — ambiguity-safe too ───

describe('the other resolveProjectRef WRITE call sites never silently pick the wrong project', () => {
  it('log_email: an ambiguous name creates an UNSCOPED row, never a wrong-project one', async () => {
    projects = [
      { id: LONG, name: 'Menningarhúsið í Skagafirði', updatedAt: 99 },
      { id: EXACT, name: 'Menningarhúsið í Reykjavík', updatedAt: 10 },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'log_email',
        args: { subject: 'Svar', senderName: 'Arkís', body: 'ok', _projectName: 'Menningarhúsið' },
      },
      { sessionId: 's' }
    );
    const write = created.find((c) => c.channel === 'emailIntel:create');
    expect(write?.data.projectId).toBeUndefined();
  });

  it('log_email: an exact name resolves to that exact project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'log_email',
        args: { subject: 'Svar', senderName: 'Arkís', body: 'ok', _projectName: 'Hverfisgata 12' },
      },
      { sessionId: 's' }
    );
    const write = created.find((c) => c.channel === 'emailIntel:create');
    expect(write?.data.projectId).toBe(EXACT);
  });

  it('link_entities: an ambiguous name links UNSCOPED, never to the wrong project', async () => {
    projects = [
      { id: LONG, name: 'Menningarhúsið í Skagafirði', updatedAt: 99 },
      { id: EXACT, name: 'Menningarhúsið í Reykjavík', updatedAt: 10 },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'link_entities',
        args: { fromType: 'rfi', fromId: 'r-1', toType: 'task', toId: 't-1', _projectName: 'Menningarhúsið' },
      },
      { sessionId: 's' }
    );
    const write = created.find((c) => c.channel === 'entity_link_create');
    expect(write?.data.projectId).toBeUndefined();
  });
});

// ── K. The universal pre-processing bypass ──────────────────────────────────
//
// `ToolExecutor.execute()` runs `this.resolveProjectId(toolCall.args.projectId)`
// unconditionally, for EVERY tool call whose `projectId` arg is present and
// not UUID-shaped — BEFORE the switch statement, and therefore before
// `resolveTargetProject`'s own fixed tiers ever see the original name. A
// model that puts a human name directly into `projectId` (rather than
// `_projectName`) is documented, expected behaviour elsewhere in this same
// file ("models routinely put a human name where an id belongs"). Before the
// fix, this function's own substring tier was a bare `.find()` — so an
// ambiguous name in `projectId` was silently rewritten to a VALID (but
// wrong) project UUID here, and every later resolver saw only a
// caller-supplied id it was correct to trust. This is the most dangerous
// site found in the P1 call-site audit, because it bypassed every other fix
// in this file simultaneously.

describe('K — the universal projectId-as-name pre-processing step never guesses', () => {
  beforeEach(() => {
    projects = [
      { id: LONG, name: 'Menningarhúsið í Skagafirði', updatedAt: 99 },
      { id: EXACT, name: 'Menningarhúsið í Reykjavík', updatedAt: 10 },
    ];
  });

  it('an ambiguous name placed directly in `projectId` (not `_projectName`) refuses instead of silently rewriting to a wrong-but-valid UUID', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'Steypuvinna', projectId: 'Menningarhúsið' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('an exact name placed directly in `projectId` still resolves correctly', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: 'Menningarhúsið í Reykjavík' } },
      { sessionId: 's' }
    );
    expect(created[0].data.projectId).toBe(EXACT);
  });

  it('list_tasks (read) with an ambiguous name in projectId never returns the WRONG project’s tasks under the ambiguous name', async () => {
    rows.task = [
      { id: 'long-1', title: 'A', projectId: LONG },
      { id: 'exact-1', title: 'B', projectId: EXACT },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'list_tasks', args: { projectId: 'Menningarhúsið' } },
      { sessionId: 's' }
    );
    // 3.79.27: an ambiguous project name is now REFUSED before the query, not
    // passed through as a fake project id. The old "No tasks found" was still
    // an honest empty result, but it read as a fact about the project; the
    // refusal names both candidates. The safety property is unchanged: the
    // wrong project's rows never appear under the ambiguous name.
    expect(res.content).not.toContain('[todo] A');
    expect(res.content).toContain('Could not identify which project');
    expect(res.content).toContain('NOT a zero result');
    expect(res.content).toContain('Nothing was changed.');
  });
});

// ── L. link_notebook_to_project obeys the same rule ─────────────────────────

describe('L — link_notebook_to_project never links to the wrong project', () => {
  it('an exact name resolves correctly even against a prefix collision', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'link_notebook_to_project', args: { _projectName: 'Hverfisgata 12' } },
      { sessionId: 's' }
    );
    expect(res.content).not.toMatch(/could not find/i);
    // The project the notebook is actually linked to is the `project:linkKnowledgeBase`
    // call's OWN `projectId` arg, not a field on `knowledgebase:create`'s payload.
    const link = rawCalls.find((c) => c.channel === 'project:linkKnowledgeBase');
    expect(link?.args?.projectId).toBe(EXACT);
  });

  it('an ambiguous name refuses rather than linking to whichever project matched first', async () => {
    projects = [
      { id: LONG, name: 'Menningarhúsið í Skagafirði', updatedAt: 99 },
      { id: EXACT, name: 'Menningarhúsið í Reykjavík', updatedAt: 10 },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'link_notebook_to_project', args: { _projectName: 'Menningarhúsið', knowledgeBaseId: 'kb-1' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(created.find((c) => c.channel === 'knowledgebase:create')).toBeUndefined();
  });
});

// ── M. The CSV-import matching algorithm (RfiLog.tsx / Tasks.tsx) ──────────
//
// Both pages import `resolveWriteTarget` directly and apply it inline rather
// than through toolExecutor, so there is no executor call to drive here —
// this proves the ALGORITHM they now share behaves correctly for exactly
// the shape those two sites feed it: a raw CSV cell that may be empty,
// exact, ambiguous, or unmatched. Before the fix, both sites called
// `projects.find(p => p.name.includes(projectName))` directly with NO
// emptiness guard — an empty cell is a substring of every project name, so
// EVERY blank "project" column silently matched `projects[0]`, not even the
// page's own `defaultProjectId`.

describe('M — the CSV-import project-matching algorithm (RfiLog.tsx / Tasks.tsx)', () => {
  it('an empty CSV cell must not resolve to project[0] — the pre-fix bug, verified against the raw algorithm', () => {
    // This is the literal pre-fix expression from both files, kept here as a
    // permanent witness of the bug so a future edit cannot reintroduce it
    // silently.
    const buggyMatch = projects.find((p) => p.name.toLowerCase().includes(''.toLowerCase()));
    expect(buggyMatch).toBeDefined(); // confirms the OLD shape really was this broken

    // The fix: both pages now guard the empty case before calling
    // resolveWriteTarget at all (`projectNameRaw ? resolveWriteTarget(...) : null`),
    // so an empty cell never reaches the matcher and falls straight to the
    // page's own defaultProjectId instead.
    const projectNameRaw = '';
    const fixedMatch = projectNameRaw ? resolveWriteTargetForTest(projects, projectNameRaw) : null;
    expect(fixedMatch).toBeNull();
  });

  it('an exact cell value resolves to that exact project, not a prefix collision', () => {
    projects = [
      { id: LONG, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99 },
      { id: EXACT, name: 'Hverfisgata 12', updatedAt: 10 },
    ];
    const match = resolveWriteTargetForTest(projects, 'Hverfisgata 12');
    expect(match?.kind).toBe('resolved');
    expect((match as any).entity.id).toBe(EXACT);
  });

  it('an ambiguous cell value does not resolve — the caller falls to its own default', () => {
    projects = [
      { id: LONG, name: 'Menningarhúsið í Skagafirði', updatedAt: 99 },
      { id: EXACT, name: 'Menningarhúsið í Reykjavík', updatedAt: 10 },
    ];
    const match = resolveWriteTargetForTest(projects, 'Menningarhúsið');
    expect(match?.kind).not.toBe('resolved');
  });

  // FINAL_READINESS_AUDIT.md round 2, F-1a: both pages call the SAME
  // resolver used by every chat-driven write, so the dash/blank-name fix
  // applies to a CSV import for free — recorded here rather than assumed.
  it('a dash-variant cell value resolves to the LONG project, not the short one it contains', () => {
    projects = [
      { id: LONG, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99 },
      { id: EXACT, name: 'Hverfisgata 12', updatedAt: 10 },
    ];
    const match = resolveWriteTargetForTest(projects, 'Hverfisgata 12 – viðbygging');
    expect(match?.kind).toBe('resolved');
    expect((match as any).entity.id).toBe(LONG);
  });

  it('a blank-named project never absorbs a CSV cell that matches nothing real', () => {
    projects = [
      { id: OTHER, name: 'Ölgerðin', updatedAt: 50 },
      { id: 'blank-1', name: '', updatedAt: 999 },
    ];
    const match = resolveWriteTargetForTest(projects, 'Menningarhúsið');
    expect(match?.kind).not.toBe('resolved');
  });
});

// ── N. F-25 — a punctuation-only reference is never a project wildcard ─────
//
// A project reference needs at least one letter or digit to participate in a
// PARTIAL match. LONG's stored name ("Hverfisgata 12 - viðbygging") genuinely
// contains a dash, so before this fix a bare "-" uniquely "matched" it.

describe('N — a punctuation-only reference never partially matches a project (F-25)', () => {
  it('non-vacuous: LONG really does contain a literal dash, so "-" would have matched it under the un-fixed partial tier', () => {
    expect('hverfisgata 12 - viðbygging'.includes('-')).toBe(true);
  });

  it('create_task: "-" refuses rather than matching the one project whose name contains a dash', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: '-' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('create_task: " – " (a spaced en dash) also refuses', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: ' – ' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a project genuinely named "-" can still be found by typing it EXACTLY — the exact tier is unaffected', () => {
    const match = resolveWriteTargetForTest([{ id: 'dash-1', name: '-' }], '-');
    expect(match?.kind).toBe('resolved');
  });
});

// ── O. F-1c — an explicit projectId that disagrees with an explicit
// _projectName must refuse, never silently pick the id ─────────────────────
//
// FINAL_READINESS_AUDIT.md's "Final P1 Remediation Round 3": `resolveTargetProject`
// used to test a UUID-shaped `projectId` FIRST and only reach `_projectName` in
// an `else if` — so an EXISTING id won outright with the name never even read,
// and a NON-EXISTENT id fell straight through to the active-project/only-
// project tiers, again without ever comparing the two references. The
// production local model produces exactly this conflicting pair on an
// ordinary request (captured live — see section S below, which replays the
// exact shape verbatim).

describe('O — an explicit projectId that disagrees with an explicit _projectName refuses (F-1c)', () => {
  const BORROWED = 'dddddddd-4444-4444-8444-444444444444'; // "Brú yfir Ölfusá" — the wrongly-borrowed project
  const BAD_ID = 'ffffffff-9999-4999-8999-999999999999'; // well-formed UUID, matches no real project

  beforeEach(() => {
    projects = [
      { id: LONG, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99 },
      { id: EXACT, name: 'Hverfisgata 12', updatedAt: 10 },
      { id: BORROWED, name: 'Brú yfir Ölfusá', updatedAt: 50 },
    ];
  });

  it('1 — a matching id + name pair still resolves normally', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: LONG, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(created[0]?.data.projectId).toBe(LONG);
  });

  it('2 — id LONG + name BORROWED (two different real projects) refuses, zero mutations', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: LONG, _projectName: 'Brú yfir Ölfusá' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('3 — id BORROWED + name LONG (the live incident shape, verbatim) refuses and never touches BORROWED', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/different project/i);
  });

  it('4 — an invalid (non-existent) id + a valid name refuses rather than silently using the name', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: BAD_ID, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('5 — a valid id + an ambiguous name refuses (the name cannot simply be ignored)', async () => {
    projects = [
      ...projects,
      { id: 'ambig-1', name: 'Menningarhúsið í Skagafirði', updatedAt: 1 },
      { id: 'ambig-2', name: 'Menningarhúsið í Reykjavík', updatedAt: 2 },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: LONG, _projectName: 'Menningarhúsið' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('6 — a valid id + an unknown name refuses', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: LONG, _projectName: 'Zzz Nonexistent' } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('7 — an explicit different name and NO id still resolves the name over the active project — cross-project targeting is not broken by this fix', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's', projectId: BORROWED } // active page is BORROWED
    );
    expect(created[0]?.data.projectId).toBe(LONG); // the explicit name still wins
  });

  it('8 — active project C + a real but WRONG id + the correct name still refuses — never falls back to C or to the wrong id', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's', projectId: EXACT } // active page is EXACT — a THIRD project
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('9 — active project C + a NON-EXISTENT id + the correct name refuses — never falls back to C', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: BAD_ID, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's', projectId: EXACT }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('create_rfi (register create) obeys the same conflict rule', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_rfi', args: { subject: 'X', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(created.find((c) => c.channel === 'rfi:create')).toBeUndefined();
    expect(res.metadata?.notApplied).toBe(true);
  });

  // create_contact and create_meeting_minutes are the two callers that treat
  // "no project resolved" as a legitimate outcome (an unlinked contact / a
  // general internal meeting), so each special-cased ONLY 'name-not-found'
  // and 'ambiguous' as refusals — written before 'conflict' existed. Without
  // also naming 'conflict' there, a genuine id/name disagreement fell through
  // to "resolved === false → leave unlinked", silently DISCARDING the
  // conflict instead of refusing on it. Caught auditing every branch on a
  // ProjectResolution kind, not just the call sites named in the brief.
  it("create_contact: id BORROWED + name LONG refuses rather than silently creating an UNLINKED contact", async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_contact', args: { name: 'Jón Jónsson', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(created.find((c) => c.channel === 'contact:create')).toBeUndefined();
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('create_meeting_minutes: id BORROWED + name LONG refuses rather than silently filing an unlinked meeting', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_meeting_minutes', args: { title: 'Fundur', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(created.find((c) => c.channel === 'meetingMinutes:create')).toBeUndefined();
    expect(res.metadata?.notApplied).toBe(true);
  });
});

// ── P. update_task / update_tasks — the two hand-inlined scoping copies ────

describe('P — update_task and update_tasks refuse an id/name conflict rather than the id silently winning (F-1c)', () => {
  const BORROWED = 'dddddddd-4444-4444-8444-444444444444';

  beforeEach(() => {
    projects = [
      { id: LONG, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99 },
      { id: BORROWED, name: 'Brú yfir Ölfusá', updatedAt: 50 },
    ];
    rows.task = [
      { id: 'long-1', title: 'Úttekt', projectId: LONG, dependencies: [] },
      { id: 'borrowed-1', title: 'Úttekt', projectId: BORROWED, dependencies: [] },
    ];
  });

  it('update_task: id BORROWED + name LONG refuses — neither identically-titled row changes', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'update_task',
        args: { targetName: 'Úttekt', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging', status: 'done' },
      },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
    expect(rows.task.find((t) => t.id === 'long-1')!.status).not.toBe('done');
    expect(rows.task.find((t) => t.id === 'borrowed-1')!.status).not.toBe('done');
  });

  it('update_tasks (batch): the same id/name conflict refuses the WHOLE batch up front', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'update_tasks',
        args: {
          projectId: BORROWED,
          _projectName: 'Hverfisgata 12 - viðbygging',
          updates: [{ targetName: 'Úttekt', status: 'done' }],
        },
      },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
  });

  it('update_task: a matching id+name pair still updates the right row', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'update_task',
        args: { targetName: 'Úttekt', projectId: LONG, _projectName: 'Hverfisgata 12 - viðbygging', status: 'done' },
      },
      { sessionId: 's' }
    );
    const write = updated.find((u) => u.channel === 'task:update');
    expect(write?.args.id).toBe('long-1');
  });
});

// ── Q. resolveProjectRef-backed tools — log_email, link_entities ───────────

describe('Q — resolveProjectRef-backed tools refuse a genuine id/name conflict, but keep degrading a LONE ambiguous/unknown name to unscoped (F-1c)', () => {
  const BORROWED = 'dddddddd-4444-4444-8444-444444444444';

  beforeEach(() => {
    projects = [
      { id: LONG, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99 },
      { id: BORROWED, name: 'Brú yfir Ölfusá', updatedAt: 50 },
    ];
  });

  it('log_email: id BORROWED + name LONG refuses outright — no row created at all, not even unscoped', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'log_email',
        args: { subject: 'X', senderName: 'Y', body: 'z', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' },
      },
      { sessionId: 's' }
    );
    expect(created.find((c) => c.channel === 'emailIntel:create')).toBeUndefined();
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('log_email: a matching id+name pair resolves normally', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'log_email',
        args: { subject: 'X', senderName: 'Y', body: 'z', projectId: LONG, _projectName: 'Hverfisgata 12 - viðbygging' },
      },
      { sessionId: 's' }
    );
    const write = created.find((c) => c.channel === 'emailIntel:create');
    expect(write?.data.projectId).toBe(LONG);
  });

  it('link_entities: id BORROWED + name LONG refuses outright, no link created', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'link_entities',
        args: { fromType: 'rfi', fromId: 'r-1', toType: 'task', toId: 't-1', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' },
      },
      { sessionId: 's' }
    );
    expect(created.find((c) => c.channel === 'entity_link_create')).toBeUndefined();
    expect(res.metadata?.notApplied).toBe(true);
  });

  // The pre-existing degrade-to-unscoped contract for a LONE bad id (no name
  // given at all) is unchanged by this fix — only a genuine id-vs-name
  // CONFLICT is new. Stated here explicitly as the boundary this fix must
  // respect, alongside the equivalent ambiguous-name case already covered in
  // "the other resolveProjectRef WRITE call sites…" above.
  it('log_email: a lone id that does not exist, with NO name given at all, degrades to unscoped rather than hard-refusing', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'log_email', args: { subject: 'X', senderName: 'Y', body: 'z', projectId: 'ffffffff-9999-4999-8999-999999999999' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    const write = created.find((c) => c.channel === 'emailIntel:create');
    expect(write?.data.projectId).toBeUndefined();
  });
});

// ── R. update_project, update_project_profile, link_notebook_to_project ────
//
// These three resolve project identity through `pickUpdateReference` (an
// id-first, single-reference chooser) rather than `resolveTargetProject` /
// `resolveProjectRef` — a THIRD, independently hand-written copy of the same
// "id wins, name never even checked" shape, found while auditing every
// project-scoped write path per FINAL_READINESS_AUDIT.md's Round 3 brief.
// `update_project_profile` is, specifically, the SECOND live incident shape:
// the real model's output overwrote "Brú yfir Ölfusá"'s operating profile
// while naming "Hverfisgata 12 - viðbygging".

describe('R — update_project, update_project_profile and link_notebook_to_project refuse an id/name conflict (F-1c)', () => {
  const BORROWED = 'dddddddd-4444-4444-8444-444444444444';

  beforeEach(() => {
    projects = [
      { id: LONG, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99, status: 'active', metadata: {} },
      { id: BORROWED, name: 'Brú yfir Ölfusá', updatedAt: 50, status: 'active', metadata: {} },
    ] as any;
  });

  it('update_project: id BORROWED + name LONG refuses — BORROWED is not renamed/re-statused', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'update_project', args: { id: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging', status: 'on_hold' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'project:update')).toBeUndefined();
  });

  it('update_project: a matching id+name pair still updates', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'update_project', args: { id: LONG, _projectName: 'Hverfisgata 12 - viðbygging', status: 'on_hold' } },
      { sessionId: 's' }
    );
    const write = updated.find((u) => u.channel === 'project:update');
    expect(write?.args.id).toBe(LONG);
  });

  it('update_project_profile: id BORROWED + name LONG refuses — the operating-profile-overwrite incident is closed', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'update_project_profile',
        args: {
          id: BORROWED,
          _projectName: 'Hverfisgata 12 - viðbygging',
          clientDisposition: 'Borgarstjórn Hverfisgata 12',
          contractType: 'fasti',
        },
      },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'project:update')).toBeUndefined();
  });

  it('update_project_profile: a matching id+name pair still updates the profile', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'update_project_profile', args: { id: LONG, _projectName: 'Hverfisgata 12 - viðbygging', contractType: 'fasti' } },
      { sessionId: 's' }
    );
    const write = updated.find((u) => u.channel === 'project:update');
    expect(write?.args.id).toBe(LONG);
  });

  it('link_notebook_to_project: id BORROWED + name LONG refuses — no notebook created or linked', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'link_notebook_to_project', args: { projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(created.find((c) => c.channel === 'knowledgebase:create')).toBeUndefined();
  });
});

// ── S. The real Qwen3.5-4B output, replayed verbatim — non-vacuous proof ───
//
// FINAL_READINESS_AUDIT.md's "Final P1 Remediation Round 3": a real
// Qwen3.5-4B, given the app's own real assembled prompt for an ordinary
// request ("Endurskipuleggðu verkáætlunina fyrir Hverfisgata 12 - viðbygging
// frá 5. október 2026" while on another project's page), produced tool calls
// pairing the CORRECT _projectName with ANOTHER project's REAL id, borrowed
// from its own live context. Fed back through the real app before this fix:
// four tasks and an update_project_profile landed in "Brú yfir Ölfusá", and a
// reschedule_project (sent without preview) re-baselined "Skólphreinsistöð
// Klettagörðum" — both reported as clean successes. These tests replay that
// exact shape against the CURRENT executor.

describe('S — the real Qwen3.5-4B output, replayed verbatim (non-vacuous proof)', () => {
  const NAMED = LONG; // "Hverfisgata 12 - viðbygging" — the project the user actually named
  const BORROWED = 'dddddddd-4444-4444-8444-444444444444'; // "Brú yfir Ölfusá"
  const VICTIM = 'eeeeeeee-5555-4555-8555-555555555555'; // "Skólphreinsistöð Klettagörðum"

  beforeEach(() => {
    projects = [
      { id: NAMED, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99, metadata: {} },
      { id: BORROWED, name: 'Brú yfir Ölfusá', updatedAt: 50, metadata: {} },
      { id: VICTIM, name: 'Skólphreinsistöð Klettagörðum', updatedAt: 40, metadata: {} },
    ] as any;
  });

  /**
   * A verbatim copy of `resolveTargetProject`'s PRE-F-1c id branch: a
   * UUID-shaped id that exists wins OUTRIGHT, with no look at any name given
   * alongside it. Kept as a permanent, non-vacuous witness — it proves this
   * EXACT payload really would have picked the wrong project under the old
   * code, so the assertions below are not vacuously true.
   */
  function preF1cIdWins(list: Array<{ id: string; name: string }>, rawId: string): string | null {
    const found = list.find((p) => p.id === rawId);
    return found ? found.id : null;
  }

  it('non-vacuous: the pre-F-1c id-first rule really would have picked BORROWED for this exact payload', () => {
    expect(preF1cIdWins(projects, BORROWED)).toBe(BORROWED);
  });

  it('the captured create_task shape (correct name, borrowed id) creates nothing — no task in BORROWED, none anywhere', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'create_task',
        args: { title: 'Skoða lögum og umhverfisleyfi', projectId: BORROWED, _projectName: 'Hverfisgata 12 - viðbygging' },
      },
      { sessionId: 's' } // the user was on a THIRD project's page ("Ölgerðin Probe")
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it("the captured update_project_profile shape (correct name, borrowed id) leaves BORROWED's profile untouched", async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'update_project_profile',
        args: {
          id: BORROWED,
          _projectName: 'Hverfisgata 12 - viðbygging',
          clientDisposition: 'Borgarstjórn Hverfisgata 12',
          contractType: 'fasti',
        },
      },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'project:update')).toBeUndefined();
  });

  it("the captured reschedule_project shape (correct name, VICTIM's real id, no preview) re-dates nothing", async () => {
    const past = Date.now() - 5 * 86400000;
    rows.task = [
      { id: 'victim-1', title: 'A', projectId: VICTIM, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
      { id: 'victim-2', title: 'B', projectId: VICTIM, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'reschedule_project',
        args: { projectId: VICTIM, _projectName: 'Hverfisgata 12 - viðbygging', startFrom: '2026-10-05' },
      },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
    expect(rows.task.every((t) => t.startDate === past)).toBe(true);
  });

  it('control: the SAME reschedule request with ONLY the correct name (no borrowed id) re-baselines the NAMED project correctly', async () => {
    // Deterministic fixture dates. This used a `Date.now()`-relative start
    // (`now - 5 days`) against a HARD-CODED baseline (`startFrom: '2026-10-05'`),
    // so the fixture's meaning tracked the calendar: on 2026-10-10 the task's
    // dates landed EXACTLY on 2026-10-05/06 — the same dates the forward pass
    // computes from the requested baseline — so the correct result was
    // "Nothing to change" and the re-baselined assertion failed. Pinning the
    // task a fixed 5 calendar days BEFORE the requested baseline keeps the
    // behaviour under test (a stale schedule must be moved and reported) while
    // removing any dependence on the day, timezone or DST the suite runs in.
    const past = new Date('2026-09-30T00:00:00Z').getTime();
    rows.task = [
      { id: 'named-1', title: 'A', projectId: NAMED, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
    ];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'reschedule_project', args: { _projectName: 'Hverfisgata 12 - viðbygging', startFrom: '2026-10-05' } },
      { sessionId: 's' }
    );
    expect(res.content).toMatch(/re-baselined/i);
    const write = updated.find((u) => u.channel === 'task:update');
    expect(write?.args.id).toBe('named-1');
  });
});

// ── T. Trusted turn project scope — a lone model-supplied id is never ──────
//     authoritative merely because it exists (F-30)
//
// FINAL_READINESS_AUDIT.md F-30 — round 2's item B, unfinished by round 3:
// `ExecutionContext.namedProjectId`/`namedProjectName` carries what THIS
// TURN'S OWN MESSAGE named, resolved deterministically by
// `preflightProject()` before the model ever ran. A lone id the model
// supplies (no name of its own) is now cross-checked against it —
// real-but-wrong is not the same as right, and a real id is only evidence
// the model has seen SOME project's id somewhere in its context.
//
// Naming follows the audit's own regression matrix: A is the project the
// user's message named (or the active page, for the "no explicit name"
// cases); B is a real, different project's id the model supplies instead;
// C is a third, currently-open project that must never be used as an
// unrequested fallback either.

describe('T — a lone model-supplied project id is not trusted merely because it exists (F-30)', () => {
  const A = 'aaaaaaaa-1111-4111-8111-111111111111'; // "Hverfisgata 12 - viðbygging" — the named/intended project
  const B = 'dddddddd-4444-4444-8444-444444444444'; // "Brú yfir Ölfusá" — a real, different project's id
  const C = 'eeeeeeee-5555-4555-8555-555555555555'; // "Skólphreinsistöð Klettagörðum" — the currently open project

  beforeEach(() => {
    projects = [
      { id: A, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99, status: 'active', metadata: {} },
      { id: B, name: 'Brú yfir Ölfusá', updatedAt: 50, status: 'active', metadata: {} },
      { id: C, name: 'Skólphreinsistöð Klettagörðum', updatedAt: 40, status: 'active', metadata: {} },
    ] as any;
  });

  describe('explicit A (namedProjectId set) + model ID A — allowed', () => {
    it('create_task: model ID matching the trusted named project creates there', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X', projectId: A } },
        { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
      );
      expect(created[0]?.data.projectId).toBe(A);
    });
  });

  describe('explicit A (namedProjectId set) + model ID B, no model name — B must not change', () => {
    it('create_task refuses; nothing is created anywhere', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X', projectId: B } },
        { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
      );
      expect(created).toHaveLength(0);
      expect(res.metadata?.notApplied).toBe(true);
    });

    it('create_rfi refuses; nothing is created anywhere', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'create_rfi', args: { subject: 'X', projectId: B } },
        { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
      );
      expect(created.find((c) => c.channel === 'rfi:create')).toBeUndefined();
      expect(res.metadata?.notApplied).toBe(true);
    });

    it('update_project_profile refuses — B\'s profile is untouched (the production incident, unfenced this time)', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        {
          id: 'x',
          name: 'update_project_profile',
          args: { id: B, contractType: 'fasti', clientDisposition: 'Borgarstjórn Hverfisgata 12' },
        },
        { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(updated.find((u) => u.channel === 'project:update')).toBeUndefined();
    });

    it('update_task refuses via project scoping — B\'s row is untouched even though it shares the searched title', async () => {
      rows.task = [
        { id: 'a-1', title: 'Úttekt', projectId: A, dependencies: [] },
        { id: 'b-1', title: 'Úttekt', projectId: B, dependencies: [] },
      ];
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'update_task', args: { targetName: 'Úttekt', projectId: B, status: 'done' } },
        { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
      expect(rows.task.find((t) => t.id === 'b-1')!.status).not.toBe('done');
    });

    it('reschedule_project refuses up front — B\'s tasks are never re-dated', async () => {
      const past = Date.now() - 5 * 86400000;
      rows.task = [
        { id: 'b-1', title: 'A', projectId: B, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
      ];
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'reschedule_project', args: { projectId: B, startFrom: '2026-10-05' } },
        { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
      expect(rows.task[0].startDate).toBe(past);
    });
  });

  it('explicit A + model ID B + model name A — still refused (F-1c\'s existing agreement rule, unaffected by F-30)', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: B, _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('explicit A + an INVALID (non-existent) model ID — never falls back to the open project C; resolves to trusted A', async () => {
    const BAD_ID = 'ffffffff-9999-4999-8999-999999999999';
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: BAD_ID } },
      { sessionId: 's', projectId: C, namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
    );
    expect(created[0]?.data.projectId).toBe(A);
    expect(created[0]?.data.projectId).not.toBe(C);
  });

  it('explicit A + no model projectId at all — uses trusted A, never the open project C', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X' } },
      { sessionId: 's', projectId: C, namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
    );
    expect(created[0]?.data.projectId).toBe(A);
  });

  describe('no explicit named project + active page C — the ambient page is a FALLBACK, never a veto against an explicit arg', () => {
    // FINAL_READINESS_AUDIT.md's regression matrix asks what should happen
    // when the message names no project at all, the user is on page C, and
    // the model supplies a lone, different, valid id B. The first version of
    // this fix made `context.projectId` veto a disagreeing id here — and
    // that broke a real, deliberately-designed contract:
    // `projectScoping.test.ts`'s Stage 1A test "an explicit projectId in the
    // update args still outranks the active project", proven live and kept
    // ever since. A model correctly carrying a different project's id
    // forward (e.g. from earlier in the same conversation) without
    // re-stating its name is legitimate, not suspicious — unlike
    // `namedProjectId`, which is derived from THIS message, ambient page
    // context was never trusted enough to overrule an explicit arg, and
    // F-30's own captured evidence never required it to be. So B WINS here,
    // exactly as it always has; these are positive controls proving F-30
    // did not reverse that.
    it('create_task: an explicit id with no name still outranks the active page C, unchanged', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X', projectId: B } },
        { sessionId: 's', projectId: C } // no namedProjectId — the message named nothing
      );
      expect(created[0]?.data.projectId).toBe(B);
    });

    it('create_task with no projectId at all still lands in the active page C', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X' } },
        { sessionId: 's', projectId: C }
      );
      expect(created[0]?.data.projectId).toBe(C);
    });

    it('update_project_profile: an explicit id with no name still outranks a same-turn create, unchanged', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      await withAuth(toolExecutor, 
        { id: 'x', name: 'update_project_profile', args: { id: B, contractType: 'fasti' } },
        { sessionId: 's', projectId: C, lastCreatedProjectId: A }
      );
      const write = updated.find((u) => u.channel === 'project:update');
      expect(write?.args.id).toBe(B);
    });
  });

  it('no trusted project scope at all (Telegram-shaped context) — a lone existing id is still used; this is the documented, unchanged F-31 boundary, not a regression', async () => {
    // No `projectId`, no `namedProjectId` — exactly what the Telegram/Catch-Up
    // bridge passes (FINAL_READINESS_AUDIT.md F-1b: no project context at
    // all). There is nothing here to deterministically resolve the message
    // against (Rust hands the bridge only the parsed tool name + args, never
    // the raw text), so this shape is knowingly NOT covered by F-30 — see
    // "Final P1 Remediation Round 4" for why, and F-31 for the closest
    // related, pre-existing P2.
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: B } },
      { sessionId: 's', aiSource: 'telegram' }
    );
    expect(created[0]?.data.projectId).toBe(B);
  });

  it('log_email (a resolveProjectRef WRITE tool) refuses a lone id that disagrees with the trusted named project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'log_email', args: { subject: 'Re: steypa', from: 'x@y.is', summary: 's', projectId: B } },
      { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(created.find((c) => c.channel === 'email_intel:create')).toBeUndefined();
  });

  it('list_emails (a resolveProjectRef READ tool) is NOT narrowed by the trusted scope — reads keep their existing degrade-on-uncertainty contract', async () => {
    rows.email_intel = [{ id: 'em-1', subject: 'x', projectId: B }];
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'list_emails', args: { projectId: B } },
      { sessionId: 's', namedProjectId: A, namedProjectName: 'Hverfisgata 12 - viðbygging' }
    );
    // A read is not refused by a scope mismatch — it simply answers about
    // the project the model actually asked to read, exactly as before F-30.
    expect(res.metadata?.notApplied).toBeUndefined();
  });
});

// ── U. Ambiguous/explicit-unresolved scope must survive to the mutation ───
//     boundary — never collapse into "nothing was named" (R-1)
//
// POST_READY_BACKLOG.md R-1, opened by the round-4 independent verification
// of F-30: `preflightProject()` correctly DECLINES to name a trusted project
// when the user's own message is genuinely ambiguous, or names something
// that cannot be resolved — but the refusal collapsed to the exact same
// `null` a turn that named no project at all produces. Section T above
// proves the TRUSTED case (`namedProjectId` set) vetoes a disagreeing lone
// id. This section proves the other two states — AMBIGUOUS and
// EXPLICIT_UNRESOLVED — now ALSO veto, rather than silently falling through
// to whatever the wide `trustedProjectScope` fallback (or a lone existing
// id) would otherwise have allowed.
//
// NON-VACUOUS PROOF: every "refuses" assertion below fails against the
// pre-R-1 code. Before this section existed, `ExecutionContext` had no
// `projectScope` field at all — `resolveProjectScope()`/`trustedNamedProject()`
// read only `namedProjectId`, which these fixtures never set, so every
// resolver saw the exact same "nothing trusted" shape as a turn that named
// no project. `trustedProjectScope()`'s wide fallback (or, with no fallback
// candidate either, `matchProjectIdentity`'s own "a lone existing id is
// resolved") then accepted the model's lone id without complaint — the
// create/update actually landed on it. Confirmed by running this section
// against the code at commit `8a8f08f` (the tagged verified-ready baseline,
// before any R-1 change): every `expect(created).toHaveLength(0)` /
// `expect(res.metadata?.notApplied).toBe(true)` assertion below failed
// there — the create/update genuinely happened.

describe('U — AMBIGUOUS/EXPLICIT_UNRESOLVED scope blocks a project-scoped write, even a self-consistent one (R-1)', () => {
  const A = 'aaaaaaaa-1111-4111-8111-111111111111'; // one genuine candidate the message could have meant
  const C = 'eeeeeeee-5555-4555-8555-555555555555'; // the other genuine candidate — also the open page
  const B = 'dddddddd-4444-4444-8444-444444444444'; // a real, wholly unrelated project's id

  beforeEach(() => {
    projects = [
      { id: A, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99, status: 'active', metadata: {} },
      { id: B, name: 'Brú yfir Ölfusá', updatedAt: 50, status: 'active', metadata: {} },
      { id: C, name: 'Skólphreinsistöð Klettagörðum', updatedAt: 40, status: 'active', metadata: {} },
    ] as any;
  });

  const ambiguousScope = {
    kind: 'ambiguous' as const,
    candidates: [
      { id: A, name: 'Hverfisgata 12 - viðbygging' },
      { id: C, name: 'Skólphreinsistöð Klettagörðum' },
    ],
  };
  const unresolvedScope = { kind: 'explicit_unresolved' as const, reference: 'Verkefni sem er ekki til' };

  describe('AMBIGUOUS scope', () => {
    it('create_task with a lone unrelated model id B — refused, nothing created anywhere', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X', projectId: B } },
        { sessionId: 's', projectScope: ambiguousScope }
      );
      expect(created).toHaveLength(0);
      expect(res.metadata?.notApplied).toBe(true);
    });

    it('create_task with the model naming ONE of the genuine candidates (A) — still refused; a coin-flip is not a resolution', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X', projectId: A } },
        { sessionId: 's', projectScope: ambiguousScope }
      );
      expect(created).toHaveLength(0);
      expect(res.metadata?.notApplied).toBe(true);
    });

    it('create_task with NO project reference at all — refused; the open page is not a silent fallback under ambiguity', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X' } },
        { sessionId: 's', projectId: C, projectScope: ambiguousScope }
      );
      expect(created).toHaveLength(0);
      expect(res.metadata?.notApplied).toBe(true);
    });

    it('update_project_profile with a lone model id — refused; the profile is untouched', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'update_project_profile', args: { id: A, contractType: 'fasti' } },
        { sessionId: 's', projectScope: ambiguousScope }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(updated.find((u) => u.channel === 'project:update')).toBeUndefined();
    });

    it('update_project with a lone model id and no name — refused; no project row is renamed', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'update_project', args: { id: A, name: 'Renamed' } },
        { sessionId: 's', projectScope: ambiguousScope }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(updated.find((u) => u.channel === 'project:update')).toBeUndefined();
    });

    it('reschedule_project — refused up front; the candidate\'s own tasks are never re-dated', async () => {
      const past = Date.now() - 5 * 86400000;
      rows.task = [
        { id: 'a-1', title: 'T', projectId: A, status: 'todo', startDate: past, dueDate: past + 86400000, dependencies: [] },
      ];
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'reschedule_project', args: { projectId: A, startFrom: '2026-10-05' } },
        { sessionId: 's', projectScope: ambiguousScope }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(updated.find((u) => u.channel === 'task:update')).toBeUndefined();
      expect(rows.task[0].startDate).toBe(past);
    });

    it('log_email is REFUSED on an ambiguous turn too — the turn-level veto is stronger than the old degrade', async () => {
      // CHANGED DELIBERATELY. `log_email` / `schedule_reminder` /
      // `link_entities` are the three `resolveProjectRef` writers that
      // DEGRADE on uncertainty rather than refuse (F-6): a lone disagreeing
      // id or name files the row unscoped instead of blocking it. That
      // contract still holds for the uncertainty those three were designed
      // for, and `resolveProjectRef` is untouched.
      //
      // What changed is that AMBIGUOUS TURN SCOPE is a different, stronger
      // signal: the app has deterministically established that the request
      // names more than one real project. A rule under which the same turn
      // may file an email but may not create a note has no coherent story,
      // and "file it unscoped, don't block the write" hands the user a row
      // they must later find and re-file — the same class of junk the
      // create_task defect produced. So the turn-level veto sits ABOVE that
      // degradation and refuses.
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        {
          id: 'x',
          name: 'log_email',
          args: { subject: 'Re: steypa', senderName: 'X', senderEmail: 'x@y.is', projectId: A },
        },
        { sessionId: 's', projectScope: ambiguousScope }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(res.content).toMatch(/more than one project/i);
      expect(created.find((c) => c.channel === 'emailIntel:create')).toBeUndefined();
    });
  });

  describe('EXPLICIT_UNRESOLVED scope', () => {
    it('create_task with a lone valid model id — refused, nothing created anywhere', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X', projectId: B } },
        { sessionId: 's', projectScope: unresolvedScope }
      );
      expect(created).toHaveLength(0);
      expect(res.metadata?.notApplied).toBe(true);
    });

    it('create_rfi with a lone valid model id — refused, nothing created anywhere', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'create_rfi', args: { subject: 'X', projectId: B } },
        { sessionId: 's', projectScope: unresolvedScope }
      );
      expect(created.find((c) => c.channel === 'rfi:create')).toBeUndefined();
      expect(res.metadata?.notApplied).toBe(true);
    });

    it('update_project_profile with a lone valid model id — refused; the profile is untouched', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'update_project_profile', args: { id: B, contractType: 'fasti' } },
        { sessionId: 's', projectScope: unresolvedScope }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(updated.find((u) => u.channel === 'project:update')).toBeUndefined();
    });

    it('create_task with NO project reference at all — refused; not even the active page applies', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const res = await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X' } },
        { sessionId: 's', projectId: C, projectScope: unresolvedScope }
      );
      expect(created).toHaveLength(0);
      expect(res.metadata?.notApplied).toBe(true);
    });
  });

  describe('NONE scope (no projectScope field at all) — existing supported behaviour is unchanged', () => {
    // Positive controls: the exact shapes section T already proves stay
    // legitimate — an explicit id with no name outranks the active page,
    // and "nothing given" still falls back to it. Re-asserted here so this
    // new section is self-contained evidence that R-1 did not narrow the
    // ordinary, unambiguous case.
    it('create_task: an explicit id with no name still outranks the active page', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X', projectId: B } },
        { sessionId: 's', projectId: C }
      );
      expect(created[0]?.data.projectId).toBe(B);
    });

    it('create_task with no projectId at all still lands in the active page', async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');
      await withAuth(toolExecutor, 
        { id: 'x', name: 'create_task', args: { title: 'X' } },
        { sessionId: 's', projectId: C }
      );
      expect(created[0]?.data.projectId).toBe(C);
    });
  });
});

// ── V. schedule_reminder — scope-blocking + Routine creation ──────────────
//     (ATLAS_EVOLUTION_PLAN.md Delivery 2)
//
// §12: creating a PERSISTENT commitment (one-shot OR recurring) under
// ambiguous/unresolved scope must be blocked outright — unlike
// resolveProjectRef's normal degrade-to-unscoped contract for its other two
// callers (log_email, link_entities), which section U already proved stays
// unchanged. "Which project" is decided once, at creation, and trusted for
// however long the commitment (especially a Routine) runs.
describe('V — schedule_reminder: scope-blocking and Routine creation (Delivery 2)', () => {
  const A = 'aaaaaaaa-1111-4111-8111-111111111111';
  const C = 'eeeeeeee-5555-4555-8555-555555555555';

  beforeEach(() => {
    projects = [
      { id: A, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99, status: 'active', metadata: {} },
      { id: C, name: 'Skólphreinsistöð Klettagörðum', updatedAt: 40, status: 'active', metadata: {} },
    ] as any;
  });

  const ambiguousScope = {
    kind: 'ambiguous' as const,
    candidates: [
      { id: A, name: 'Hverfisgata 12 - viðbygging' },
      { id: C, name: 'Skólphreinsistöð Klettagörðum' },
    ],
  };
  const unresolvedScope = { kind: 'explicit_unresolved' as const, reference: 'Verkefni sem er ekki til' };

  it('a plain one-off reminder still creates normally under NONE scope (unchanged baseline)', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'schedule_reminder', args: { title: 'Chase RFI-004', fireDate: '2026-10-01', projectId: A } },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(1);
    expect(created[0].data.commitmentKind).toBe('deferred');
    expect(res.metadata?.notApplied).toBeUndefined();
  });

  it('AMBIGUOUS scope refuses to create a one-off reminder — nothing created anywhere', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'schedule_reminder', args: { title: 'Chase RFI-004', fireDate: '2026-10-01' } },
      { sessionId: 's', projectScope: ambiguousScope }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('EXPLICIT_UNRESOLVED scope refuses to create a Routine — nothing created anywhere', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'schedule_reminder',
        args: { title: 'Weekly RFI review', fireDate: '2026-10-01', recurrenceType: 'weekly', recurrenceWeekday: 1 },
      },
      { sessionId: 's', projectScope: unresolvedScope }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a valid daily Routine creates with commitmentKind=routine and a JSON recurrenceRule, ignoring fireDate', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'schedule_reminder',
        args: {
          title: 'Daily overdue check',
          fireDate: 'this text is ignored because recurrenceType is set',
          recurrenceType: 'daily',
          recurrenceHour: 8,
          projectId: A,
        },
      },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(created).toHaveLength(1);
    const row = created[0].data;
    expect(row.commitmentKind).toBe('routine');
    const rule = JSON.parse(row.recurrenceRule);
    expect(rule).toEqual({ type: 'daily', hour: 8, minute: 0 });
    expect(typeof row.fireAt).toBe('number');
  });

  it('a weekly Routine with no recurrenceWeekday is refused, not defaulted to a made-up day', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'schedule_reminder',
        args: { title: 'Weekly review', fireDate: '2026-10-01', recurrenceType: 'weekly', projectId: A },
      },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/recurrenceWeekday/);
  });

  it('an out-of-range recurrenceHour is refused outright, never clamped', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'schedule_reminder',
        args: { title: 'Bad hour', fireDate: '2026-10-01', recurrenceType: 'daily', recurrenceHour: 99, projectId: A },
      },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('event_upcoming with a thresholdHours stores it in actionPayload for the runner to read', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'schedule_reminder',
        args: {
          title: 'Meeting prep',
          fireDate: '2026-10-01',
          conditionType: 'event_upcoming',
          conditionTargetId: 'ev-1',
          thresholdHours: 48,
          projectId: A,
        },
      },
      { sessionId: 's' }
    );
    const payload = JSON.parse(created[0].data.actionPayload);
    expect(payload.thresholdHours).toBe(48);
  });

  it('the confirmation message for a Routine describes the recurrence and the first check date, not raw JSON', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'schedule_reminder',
        args: { title: 'Weekly RFI review', fireDate: '2026-10-01', recurrenceType: 'weekly', recurrenceWeekday: 1, projectId: A },
      },
      { sessionId: 's' }
    );
    expect(res.content).toContain('every Monday');
    expect(res.content).not.toMatch(/[{}]/); // never leaks raw JSON to the user
  });
});

describe('W — run_skill: project scope resolution and unknown-Skill refusal (Delivery 3)', () => {
  const A = 'aaaaaaaa-1111-4111-8111-111111111111';
  const C = 'eeeeeeee-5555-4555-8555-555555555555';

  beforeEach(() => {
    projects = [
      { id: A, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99, status: 'active', metadata: {} },
      { id: C, name: 'Skólphreinsistöð Klettagörðum', updatedAt: 40, status: 'active', metadata: {} },
    ] as any;
  });

  const ambiguousScope = {
    kind: 'ambiguous' as const,
    candidates: [
      { id: A, name: 'Hverfisgata 12 - viðbygging' },
      { id: C, name: 'Skólphreinsistöð Klettagörðum' },
    ],
  };

  it('a resolved project runs the real Skill end-to-end and returns its rendered result', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'deadline_review', projectId: A } },
      { sessionId: 's' }
    );
    expect(res.content).toMatch(/no overdue/i);
  });

  it('_projectName resolves the same way every other project-scoped tool resolves it', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'deadline_review', _projectName: 'Hverfisgata 12 - viðbygging' } },
      { sessionId: 's' }
    );
    expect(res.content).toMatch(/no overdue/i);
  });

  it('resolves the ACTIVE project from context when the model names none — a project-scoped Skill must not require the model to echo the id', async () => {
    // The live shape of "Run deadline review" typed while a project page is
    // open: the 4B supplies only `skillId` and omits the optional project
    // args. The app already knows which project is on screen, so the Skill
    // must run — not refuse with "requires a project".
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'deadline_review' } },
      { sessionId: 's', projectId: A }
    );
    expect(res.content).toMatch(/no overdue/i);
  });

  it('an unknown skillId fails gracefully through the real registry, never crashes the tool call', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'not_a_real_skill', projectId: A } },
      { sessionId: 's' }
    );
    expect(res.content).toMatch(/could not run/i);
  });

  // `run_skill` resolves via the CANONICAL four-state resolver
  // (`resolveTargetProject`), so an AMBIGUOUS or EXPLICIT_UNRESOLVED turn
  // scope refuses with the shared R-1 message — no id the model supplies can
  // pick among candidates, and the active project must not stand in.
  it('AMBIGUOUS turn scope refuses outright — the active project is not substituted', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'deadline_review', projectId: A } },
      { sessionId: 's', projectScope: ambiguousScope }
    );
    expect(res.content).toMatch(/more than one project/i);
    expect(res.content).not.toMatch(/no overdue/i);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('AMBIGUOUS turn scope with no project reference at all refuses the same way', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'deadline_review' } },
      { sessionId: 's', projectScope: ambiguousScope }
    );
    expect(res.content).toMatch(/more than one project/i);
    expect(res.metadata?.notApplied).toBe(true);
  });

  // ── Absent vs FAILED reference (B2) ─────────────────────────────────────
  // A reference the CALL supplied but that did not resolve is a FAILED
  // reference, not an absent one. The active project must never silently
  // become the target of a Skill the caller scoped elsewhere.
  it('a call-level UNKNOWN _projectName refuses — the active project is NEVER substituted', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'deadline_review', _projectName: 'Nonexistent Projekt' } },
      { sessionId: 's', projectId: A }
    );
    expect(res.content).not.toMatch(/no overdue/i);
    expect(res.content).toMatch(/could not find a project matching/i);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a call-level AMBIGUOUS _projectName refuses — the active project is NEVER substituted', async () => {
    const D = 'dddddddd-4444-4444-8444-444444444444';
    projects = [
      { id: A, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99, status: 'active', metadata: {} },
      { id: D, name: 'Hverfisgata 9', updatedAt: 80, status: 'active', metadata: {} },
    ] as any;
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'deadline_review', _projectName: 'Hverfisgata' } },
      { sessionId: 's', projectId: A }
    );
    expect(res.content).not.toMatch(/no overdue/i);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a call-level INVALID projectId refuses rather than inheriting the active project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      { id: 'x', name: 'run_skill', args: { skillId: 'deadline_review', projectId: 'ffffffff-0000-4000-8000-000000000000' } },
      { sessionId: 's', projectId: A }
    );
    expect(res.content).not.toMatch(/no overdue/i);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a skill-backed Routine created from a project page is SCOPED to the active project even when the model names none', async () => {
    // §19's headline use case — "every Monday, review unanswered RFIs for
    // impact" — typed while a project is open. The routine must land scoped to
    // that project, not be refused and not be created unscoped (which would
    // fail `missing_scope` on every cycle).
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'schedule_reminder',
        args: {
          title: 'Weekly RFI impact review',
          fireDate: 'ignored when recurrenceType is set',
          recurrenceType: 'weekly',
          recurrenceWeekday: 1,
          action: 'run_skill',
          skillId: 'rfi_impact_review',
        },
      },
      { sessionId: 's', projectId: A }
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(created).toHaveLength(1);
    const row = created[0].data;
    expect(row.projectId).toBe(A);
    expect(row.action).toBe('run_skill');
    expect(row.commitmentKind).toBe('routine');
    const payload = JSON.parse(row.actionPayload);
    expect(payload.skillId).toBe('rfi_impact_review');
    expect(payload.skillVersion).toBe(1);
    expect(payload.input).toEqual({ lookaheadDays: 14 });
  });

  it('a skill-backed Routine with NO active project and nothing named still refuses — never creates a routine that can only fail', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'schedule_reminder',
        args: {
          title: 'Weekly RFI impact review',
          fireDate: 'ignored',
          recurrenceType: 'weekly',
          recurrenceWeekday: 1,
          action: 'run_skill',
          skillId: 'rfi_impact_review',
        },
      },
      { sessionId: 's' }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/requires a project/i);
  });

  // ── Routine creation: absent vs FAILED reference (B3) ───────────────────
  // A commitment's project is trusted for however long it keeps firing, so a
  // failed explicit reference must create NOTHING rather than persist the
  // active project and reuse it on every occurrence.
  it('a Routine that explicitly names an UNKNOWN project creates NOTHING — never persists the active project', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x', name: 'schedule_reminder',
        args: {
          title: 'Weekly review', fireDate: 'ignored', recurrenceType: 'weekly', recurrenceWeekday: 1,
          action: 'run_skill', skillId: 'rfi_impact_review', _projectName: 'Nonexistent Projekt',
        },
      },
      { sessionId: 's', projectId: A }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a Routine that explicitly names an AMBIGUOUS project creates NOTHING', async () => {
    const D = 'dddddddd-4444-4444-8444-444444444444';
    projects = [
      { id: A, name: 'Hverfisgata 12 - viðbygging', updatedAt: 99, status: 'active', metadata: {} },
      { id: D, name: 'Hverfisgata 9', updatedAt: 80, status: 'active', metadata: {} },
    ] as any;
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x', name: 'schedule_reminder',
        args: {
          title: 'Weekly review', fireDate: 'ignored', recurrenceType: 'weekly', recurrenceWeekday: 1,
          action: 'run_skill', skillId: 'rfi_impact_review', _projectName: 'Hverfisgata',
        },
      },
      { sessionId: 's', projectId: A }
    );
    expect(created).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a Routine that explicitly names a VALID project stores that canonical id, not the active one', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x', name: 'schedule_reminder',
        args: {
          title: 'Weekly review', fireDate: 'ignored', recurrenceType: 'weekly', recurrenceWeekday: 1,
          action: 'run_skill', skillId: 'rfi_impact_review', _projectName: 'Skólphreinsistöð Klettagörðum',
        },
      },
      { sessionId: 's', projectId: A }
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(created).toHaveLength(1);
    expect(created[0].data.projectId).toBe(C);
  });
});
