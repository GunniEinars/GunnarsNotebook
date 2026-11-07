/**
 * The Atlas-facing cost estimate tools, run through the real executor.
 *
 * The whole feature — 6 Rust commands, an SQLite table, a mounted project tab
 * with import/parse/compare/version/export, an 832-line Icelandic-aware parser —
 * was built and advertised to NOBODY, so Atlas could not see the largest number
 * on the project. `toolInvariant`'s advertised ⊆ gate ⊆ implemented could not
 * catch it: a tool that is gated and implemented but advertised to nobody
 * satisfies that invariant perfectly while being unreachable.
 *
 * These run the real handlers against the shape the Rust commands really return
 * — a `cost_estimates` row carrying the document as a `dataJson` STRING, not a
 * hydrated object. Getting that wrong is what made "load estimate" produce a
 * document with no sheets.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { EstimateDocument } from '@/shared/types/estimate';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const MARS_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const AGUST_ID = 'bbbbbbbb-0000-4000-8000-000000000002';

function docOf(rows: Array<[string, string, number]>, index: number | null, total: number): EstimateDocument {
  return {
    id: 'd', title: 'M-Hús kostnaðaráætlun verkfræðifaga', language: 'is', currency: 'ISK',
    sourceFiles: [], status: 'parsed', createdAt: new Date(0), updatedAt: new Date(0),
    mappings: [], validationFlags: [], grandTotal: total,
    summaryTotals: [{ code: '3', label: 'Burðarvirki', total: 137_647_250, rowCount: 1 }],
    metadata: index === null ? {} : { priceIndex: { value: index, date: '2026-03-01' } },
    sheets: [
      {
        id: 's', documentId: 'd', name: 'Safnblað', role: 'summary', sheetOrder: 0, rowCount: rows.length,
        rows: rows.map(([code, description, lineTotal], i) => ({
          id: `r${i}`, sheetId: 's', rowIndex: i, rowType: 'item' as const,
          code, description, lineTotal, level: 0, sortKey: String(i), hierarchyPath: [],
          isImported: true, isAiSuggested: false, validationFlags: [],
        })),
      },
    ],
  };
}

// The real M-Hús revision pair.
const MARS = docOf(
  [['3.1', 'Stálvirki', 137_647_250], ['4.3', 'Lýsing', 73_740_000]],
  128.7,
  1_269_096_492
);
const AGUST = docOf(
  [['3.1', 'Stálvirki', 63_053_090], ['4.3', 'Lýsingakerfi', 105_572_276]],
  129.5,
  1_198_697_302
);

/** A row exactly as `cost_estimate_list`/`_get` return it: dataJson is a STRING. */
const rowFor = (id: string, doc: EstimateDocument, version: number, updatedAt: number) => ({
  id,
  projectId: PROJECT,
  title: doc.title,
  version,
  status: 'parsed',
  currency: 'ISK',
  grandTotal: doc.grandTotal,
  sheetCount: doc.sheets.length,
  rowCount: doc.sheets[0].rows.length,
  itemCount: doc.sheets[0].rows.length,
  dataJson: JSON.stringify(doc),
  notes: '',
  createdAt: 0,
  updatedAt,
});

let estimates: any[] = [];
let changeOrders: any[] = [];
let projects: any[] = [];
const created: any[] = [];
const savedToNotebook: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'costEstimate:list':
      return estimates.filter((e) => !args?.projectId || e.projectId === args.projectId);
    case 'costEstimate:get':
      return estimates.find((e) => e.id === args) ?? null;
    case 'costEstimate:create': {
      const row = { ...args, id: `new-${created.length + 1}`, updatedAt: Date.now() };
      created.push(row);
      estimates.push(row);
      return row;
    }
    case 'co:list':
      return changeOrders;
    case 'project:list':
      return projects;
    case 'costEstimate:saveToNotebook':
      savedToNotebook.push(args);
      return `Cost estimate 'M-Hús kostnaðaráætlun verkfræðifaga' saved to knowledge base 'Menningarhúsið í Skagafirði - Cost Estimates'`;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const run = async (name: string, args: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return await toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['update_estimate_index']),
  });
};

beforeEach(() => {
  estimates = [rowFor(MARS_ID, MARS, 1, 1_000), rowFor(AGUST_ID, AGUST, 2, 2_000)];
  changeOrders = [];
  projects = [{ id: PROJECT, name: 'Menningarhúsið í Skagafirði', budget: 1_200_000_000 }];
  created.length = 0;
  savedToNotebook.length = 0;
  invoke.mockClear();
});

describe('list_cost_estimates', () => {
  it('carries the id, so a follow-up can address the row', async () => {
    // The old handler listed a title and a total and NO id — the `list_tasks`
    // grounding defect on the register holding the largest number in the project.
    const out = (await run('list_cost_estimates', { projectId: PROJECT })).content;
    expect(out).toContain(MARS_ID);
    expect(out).toContain(AGUST_ID);
  });

  it('states the vísitala each revision is quoted at', async () => {
    const out = (await run('list_cost_estimates', { projectId: PROJECT })).content;
    expect(out).toContain('vísitala 128,7');
    expect(out).toContain('vísitala 129,5');
  });

  it('says so when an estimate records no vísitala instead of omitting the field', async () => {
    estimates = [rowFor(MARS_ID, docOf([['1', 'X', 1]], null, 1), 1, 1)];
    const out = (await run('list_cost_estimates', { projectId: PROJECT })).content;
    expect(out).toContain('no vísitala recorded');
  });

  it('points at the import tab rather than just saying "none"', async () => {
    estimates = [];
    const out = (await run('list_cost_estimates', { projectId: PROJECT })).content;
    expect(out).toMatch(/Kostnaðaráætlun/i);
  });
});

describe('summarize_cost_estimate', () => {
  it('refuses an ambiguous title rather than silently picking a revision', async () => {
    const res = await run('summarize_cost_estimate', {
      targetName: 'M-Hús kostnaðaráætlun verkfræðifaga',
      projectId: PROJECT,
    });
    // Two revisions share the title. The resolver's message carries the contract
    // sentence and THEN the candidate ids — `wasApplied` tests for its presence,
    // not its position, so assert the contract itself rather than the wording.
    const { wasApplied } = await import('../lib/toolOutcome');
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    expect(res.content).toContain('Nothing was changed.');
    // And it must hand back the ids, or Atlas has nothing to disambiguate with.
    expect(res.content).toContain(MARS_ID);
    expect(res.content).toContain(AGUST_ID);
  });

  it('resolves cleanly when the title is unique', async () => {
    estimates = [rowFor(MARS_ID, MARS, 1, 1_000)];
    const out = (await run('summarize_cost_estimate', { targetName: 'M-Hús kostnaðaráætlun verkfræðifaga', projectId: PROJECT })).content;
    expect(out).toContain('Grand Total');
    expect(out).toContain('vísitala 128,7');
  });

  it('warns when the price level is stale rather than quoting a total as current', async () => {
    estimates = [rowFor(MARS_ID, MARS, 1, 1_000)];
    const out = (await run('summarize_cost_estimate', { id: MARS_ID })).content;
    // MARS is stamped 2026-03-01 and "today" in the suite is well past +180d.
    expect(out).toMatch(/STALE|more than six months old/i);
  });
});

describe('compare_cost_estimates', () => {
  it('splits the movement into indexation and scope', async () => {
    const out = (await run('compare_cost_estimates', { projectId: PROJECT })).content;
    expect(out).toContain('Explained by indexation');
    expect(out).toContain('NOT explained by indexation');
    expect(out).toContain('vísitala 128.7 → 129.5');
  });

  it('reports a rename as a rename, not as one line removed and another added', async () => {
    const out = (await run('compare_cost_estimates', { fromId: MARS_ID, toId: AGUST_ID })).content;
    expect(out).toContain('Renamed');
    expect(out).toContain('"Lýsing" → "Lýsingakerfi"');
  });

  it('refuses when there is only one revision, rather than comparing a row to itself', async () => {
    estimates = [rowFor(MARS_ID, MARS, 1, 1_000)];
    const res = await run('compare_cost_estimates', { projectId: PROJECT });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });

  it('refuses when a revision has no parsed workbook stored', async () => {
    estimates = [
      { ...rowFor(MARS_ID, MARS, 1, 1_000), dataJson: '' },
      rowFor(AGUST_ID, AGUST, 2, 2_000),
    ];
    const res = await run('compare_cost_estimates', { projectId: PROJECT });
    expect(res.metadata?.notApplied).toBe(true);
  });
});

describe('reconcile_estimate', () => {
  it('adds approved change orders to the budget for the authorised total', async () => {
    changeOrders = [
      { id: 'c1', coNumber: 'CO-007', status: 'approved', costImpact: 4_500_000 },
      { id: 'c2', coNumber: 'CO-008', status: 'submitted', costImpact: 9_000_000 },
    ];
    const out = (await run('reconcile_estimate', { projectId: PROJECT })).content;
    expect(out).toContain('Approved change orders');
    expect(out).toContain('Authorised total');
    expect(out).toContain('Awaiting decision');
  });

  it('names the estimate it reconciled, with its id', async () => {
    const out = (await run('reconcile_estimate', { projectId: PROJECT })).content;
    expect(out).toContain(AGUST_ID);
  });

  it('refuses without a project rather than guessing one', async () => {
    const res = await run('reconcile_estimate', {});
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });
});

describe('update_estimate_index', () => {
  beforeEach(() => {
    estimates = [rowFor(MARS_ID, MARS, 1, 1_000)];
  });

  it('saves a NEW version and never overwrites the old price level', async () => {
    const res = await run('update_estimate_index', { id: MARS_ID, index: 129.5, indexDate: '2026-08-01' });
    expect(res.content).toContain('Re-indexed');
    expect(created).toHaveLength(1);
    expect(created[0].version).toBe(2);
    // The original row is untouched.
    const original = estimates.find((e) => e.id === MARS_ID);
    expect(original.grandTotal).toBe(1_269_096_492);
    expect(res.content).toMatch(/previous version is unchanged/i);
  });

  it('moves the total by exactly the index factor', async () => {
    await run('update_estimate_index', { id: MARS_ID, index: 129.5 });
    expect(created[0].grandTotal).toBeCloseTo(1_269_096_492 * (129.5 / 128.7), 2);
  });

  it('records what it did in the saved notes, so the uplift is auditable', async () => {
    await run('update_estimate_index', { id: MARS_ID, index: 129.5 });
    expect(created[0].notes).toContain('128.7');
    expect(created[0].notes).toContain('129.5');
  });

  it('REFUSES an implausible factor and writes nothing', async () => {
    // 1295 for 129,5 — the typo that would rescale a 1,2 milljarða figure 10x.
    const res = await run('update_estimate_index', { id: MARS_ID, index: 1295 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/typo/i);
    expect(created).toHaveLength(0);
  });

  it('REFUSES when the estimate records no base index', async () => {
    estimates = [rowFor(MARS_ID, docOf([['1', 'X', 1]], null, 1), 1, 1)];
    const res = await run('update_estimate_index', { id: MARS_ID, index: 129.5 });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/does not record the vísitala/i);
    expect(created).toHaveLength(0);
  });

  it('every refusal reads as NOT APPLIED, so it can never be narrated as done', async () => {
    const { wasApplied } = await import('../lib/toolOutcome');
    const refusals = [
      await run('update_estimate_index', { id: MARS_ID, index: 1295 }),   // implausible factor
      await run('update_estimate_index', { id: 'nope', index: 129.5 }),   // no such row
      await run('update_estimate_index', { id: MARS_ID, index: 0 }),      // unusable index
    ];
    for (const r of refusals) {
      expect(wasApplied(r.content, r.metadata)).toBe(false);
      expect(r.content).toContain('Nothing was changed.');
    }
    expect(created).toHaveLength(0);
  });
});

describe('the stored-row shape', () => {
  it('hydrates a document out of dataJson rather than trusting the row', async () => {
    // The bug this pins: `CostEstimatePanel` handed the raw row to the store as
    // an EstimateDocument, so a loaded estimate had no `sheets` at all and the
    // next save threw on `document.sheets.length`.
    const { hydrateStoredEstimate } = await import('../lib/costEstimate');
    const row = rowFor(MARS_ID, MARS, 1, 1_000);
    expect((row as any).sheets).toBeUndefined();
    const doc = hydrateStoredEstimate(row)!;
    expect(doc.sheets).toHaveLength(1);
    expect(doc.sheets[0].rows).toHaveLength(2);
    expect(doc.metadata.priceIndex!.value).toBe(128.7);
  });

  it('lets the row columns win over stale JSON', async () => {
    const { hydrateStoredEstimate } = await import('../lib/costEstimate');
    const row = { ...rowFor(MARS_ID, MARS, 1, 1_000), grandTotal: 999, title: 'Renamed' };
    const doc = hydrateStoredEstimate(row)!;
    expect(doc.grandTotal).toBe(999);
    expect(doc.title).toBe('Renamed');
  });

  it('passes an already-hydrated document through untouched', async () => {
    const { hydrateStoredEstimate } = await import('../lib/costEstimate');
    expect(hydrateStoredEstimate(MARS)).toBe(MARS);
  });

  it('returns null for an unusable row instead of a half-built document', async () => {
    const { hydrateStoredEstimate } = await import('../lib/costEstimate');
    expect(hydrateStoredEstimate(null)).toBeNull();
    expect(hydrateStoredEstimate({ dataJson: 'not json' })).toBeNull();
    expect(hydrateStoredEstimate({ dataJson: '' })).toBeNull();
  });
});

describe('save_cost_estimate_to_notebook', () => {
  it('addresses the estimate by the parameter the native command declares', async () => {
    // The command is `cost_estimate_save_to_notebook(cost_estimate_id)`, which
    // Tauri exposes as `costEstimateId`. The handler used to pass a bare string,
    // which the adapter turned into `{ data: id }` — so the command never
    // received its argument and the save could not run at all.
    const { toolExecutor } = await import('../lib/toolExecutor');
    const { testAuthority } = await import('./helpers/testAuthority');
    const res = await toolExecutor.execute(
      { name: 'save_cost_estimate_to_notebook', args: { id: MARS_ID } } as any,
      { mutationAuthority: testAuthority(['save_cost_estimate_to_notebook'], PROJECT) }
    );
    expect(savedToNotebook).toEqual([{ costEstimateId: MARS_ID }]);
    expect(res.content).toContain('saved to knowledge base');
  });
});
