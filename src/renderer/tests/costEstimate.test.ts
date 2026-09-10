/**
 * The kostnaðaráætlun computation layer, pinned against the REAL M-Hús figures.
 *
 * Fixtures here are taken from the two live Menningarhúsið revisions
 * (`M-Hús kostnaðaráætlun verkfræðifaga.xlsx` and `… - Uppfært 2026.xlsx`), not
 * invented: mars 2026 at vísitala 128,7 totalling 1.269.096.492 kr., ágúst 2026
 * at vísitala 129,5 totalling 1.198.697.302 kr. A fixture that uses an invented
 * value proves nothing — the deliverable terminal set named a status that has
 * never existed and its test passed for months because the fixture agreed with
 * the bug.
 *
 * The single most important assertion in this file is the attribution one: the
 * totals move −70,4M while the index moves +0,62%, so the part the index does
 * NOT explain is −78,3M. That number is the whole reason this layer exists.
 */

import { describe, it, expect } from 'vitest';
import {
  applyPriceIndex,
  upliftFactor,
  isPlausibleFactor,
  readIndexStamp,
  withIndexStamp,
  isStaleIndex,
  indexAgeDays,
  formatIndexStamp,
  diffEstimates,
  normalizeCode,
  rowKey,
  reconcileEstimate,
  MAX_UPLIFT_FACTOR,
} from '../lib/costEstimate';
import type { EstimateDocument, EstimateRow, EstimateSheet } from '@/shared/types/estimate';

// ── Fixture helpers ──────────────────────────────────────────────────────────

function row(over: Partial<EstimateRow> & { description: string }): EstimateRow {
  return {
    id: `r_${Math.random().toString(36).slice(2)}`,
    sheetId: 's1',
    rowIndex: 0,
    rowType: 'item',
    level: 0,
    sortKey: '0',
    hierarchyPath: [],
    isImported: true,
    isAiSuggested: false,
    validationFlags: [],
    ...over,
  };
}

function sheet(name: string, rows: EstimateRow[]): EstimateSheet {
  return { id: `sh_${name}`, documentId: 'd', name, role: 'detail', sheetOrder: 0, rowCount: rows.length, rows };
}

function doc(over: Partial<EstimateDocument> & { sheets: EstimateSheet[] }): EstimateDocument {
  return {
    id: 'doc',
    title: 'M-Hús kostnaðaráætlun verkfræðifaga',
    language: 'is',
    currency: 'ISK',
    sourceFiles: [],
    status: 'parsed',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    mappings: [],
    validationFlags: [],
    summaryTotals: [],
    metadata: {},
    ...over,
  };
}

// ── Vísitala ─────────────────────────────────────────────────────────────────

describe('vísitala — the uplift factor', () => {
  it('computes the real M-Hús factor: 128,7 -> 129,5', () => {
    const f = upliftFactor(128.7, 129.5)!;
    expect(f).toBeCloseTo(1.006216, 6);
    // +0,62% — the entire index movement between the two live revisions.
    expect((f - 1) * 100).toBeCloseTo(0.62, 2);
  });

  it.each([
    ['zero base', 0, 129.5],
    ['negative base', -1, 129.5],
    ['zero target', 128.7, 0],
    ['NaN', Number.NaN, 129.5],
  ])('refuses %s by returning null, never 1', (_label, from, to) => {
    // Returning 1 would "succeed" while changing nothing, and the caller would
    // report an uplift that never happened.
    expect(upliftFactor(from as number, to as number)).toBeNull();
  });

  it('rejects a factor outside the plausible band', () => {
    // 1295 for 129,5 — the typo this guard exists for.
    expect(isPlausibleFactor(upliftFactor(128.7, 1295)!)).toBe(false);
    expect(isPlausibleFactor(upliftFactor(128.7, 129.5)!)).toBe(true);
  });
});

describe('vísitala — applying it', () => {
  const base = () =>
    withIndexStamp(
      doc({
        grandTotal: 1_269_096_492,
        summaryTotals: [{ code: 'BUR', label: 'Burðarvirki', total: 137_647_250, rowCount: 1 }],
        sheets: [
          sheet('M-HÚS', [
            // Real Rafkerfi line: 348 m of 200mm strengjastigi at 19.550 kr.
            row({ code: '4.1.1.1', description: 'Strengjastigi 200mm', quantity: 348, unit: 'm', unitPrice: 19_550, lineTotal: 6_803_400 }),
            // A lump sum with no quantity/rate pair to re-derive from.
            row({ code: '1.1', description: 'Aðstaða vegna húsa', lineTotal: 54_800_000 }),
          ]),
        ],
      }),
      { value: 128.7, date: '2026-03-01', label: 'Byggingarvísitala' }
    );

  it('scales the unit rate and RE-DERIVES the line total from quantity x rate', () => {
    const res = applyPriceIndex(base(), { value: 129.5, date: '2026-08-01' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const r = res.document.sheets[0].rows[0];
    expect(r.unitPrice).toBeCloseTo(19_550 * res.factor, 6);
    // Re-derived, not the stored product scaled.
    expect(r.lineTotal).toBeCloseTo((19_550 * res.factor) * 348, 4);
  });

  it('scales a lump sum that has no quantity/rate pair', () => {
    const res = applyPriceIndex(base(), { value: 129.5 });
    if (!res.ok) throw new Error('expected uplift');
    expect(res.document.sheets[0].rows[1].lineTotal).toBeCloseTo(54_800_000 * res.factor, 4);
  });

  it('never touches quantities — an index moves prices, not scope', () => {
    const res = applyPriceIndex(base(), { value: 129.5 });
    if (!res.ok) throw new Error('expected uplift');
    expect(res.document.sheets[0].rows[0].quantity).toBe(348);
  });

  it('moves the grand total by exactly the factor', () => {
    const res = applyPriceIndex(base(), { value: 129.5 });
    if (!res.ok) throw new Error('expected uplift');
    expect(res.newGrandTotal).toBeCloseTo(1_269_096_492 * res.factor, 2);
    expect(res.previousGrandTotal).toBe(1_269_096_492);
  });

  it('does not mutate the input document', () => {
    const d = base();
    applyPriceIndex(d, { value: 129.5 });
    expect(d.sheets[0].rows[0].unitPrice).toBe(19_550);
    expect(readIndexStamp(d)!.value).toBe(128.7);
  });

  it('records the uplift in history so it is auditable afterwards', () => {
    const res = applyPriceIndex(base(), { value: 129.5 }, 1_700_000_000_000);
    if (!res.ok) throw new Error('expected uplift');
    const hist = res.document.metadata.priceIndexHistory!;
    expect(hist).toHaveLength(1);
    expect(hist[0].from.value).toBe(128.7);
    expect(hist[0].to.value).toBe(129.5);
    expect(hist[0].appliedAt).toBe(1_700_000_000_000);
  });

  it('REFUSES when the document has no base index, rather than assuming one', () => {
    const res = applyPriceIndex(doc({ sheets: [] }), { value: 129.5 });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.message).toMatch(/does not record the vísitala/i);
    expect(res.message).toMatch(/Nothing was changed\.$/);
  });

  it('REFUSES an implausible factor and names the likely typo', () => {
    const res = applyPriceIndex(base(), { value: 1295 });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.message).toMatch(/typo/i);
    expect(res.message).toContain(String(MAX_UPLIFT_FACTOR));
    expect(res.message).toMatch(/Nothing was changed\.$/);
  });

  it.each([0, -5, Number.NaN])('REFUSES a target index of %s', (v) => {
    const res = applyPriceIndex(base(), { value: v as number });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/Nothing was changed\.$/);
  });

  it('every refusal ends with the wasApplied contract sentence', () => {
    const refusals = [
      applyPriceIndex(doc({ sheets: [] }), { value: 129.5 }),
      applyPriceIndex(base(), { value: 1295 }),
      applyPriceIndex(base(), { value: 0 }),
    ];
    for (const r of refusals) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message.trim().endsWith('Nothing was changed.')).toBe(true);
    }
  });
});

describe('vísitala — staleness and display', () => {
  const MARCH = Date.parse('2026-03-01');
  it('an index from six months ago is stale', () => {
    expect(isStaleIndex({ value: 128.7, date: '2026-03-01' }, MARCH + 200 * 86_400_000)).toBe(true);
  });
  it('a fresh index is not', () => {
    expect(isStaleIndex({ value: 129.5, date: '2026-08-01' }, Date.parse('2026-09-10'))).toBe(false);
  });
  it('an index with no date has no age and is never called stale', () => {
    expect(indexAgeDays({ value: 129.5 })).toBeNull();
    expect(isStaleIndex({ value: 129.5 })).toBe(false);
  });
  it('renders Icelandic decimal comma without Intl', () => {
    expect(formatIndexStamp({ value: 129.5, date: '2026-08-01' })).toContain('vísitala 129,5');
    expect(formatIndexStamp(null)).toBe('no vísitala recorded');
  });
});

// ── Diff ─────────────────────────────────────────────────────────────────────

describe('estimate diff — row identity', () => {
  it('normalises a Númer so trailing separators and spacing do not split a line', () => {
    expect(normalizeCode(' 4.1.1. ')).toBe('4.1.1');
    expect(normalizeCode('4.1.1')).toBe('4.1.1');
    expect(normalizeCode('4 . 1')).toBe('4 . 1');
    expect(normalizeCode(undefined)).toBe('');
  });

  it('scopes identity by SHEET — the live Rafkerfi workbook repeats every code', () => {
    // "M-HÚS" and "Deilt á hús" both carry 4.1.1.1. Flattened into one map the
    // second silently overwrote the first and half the workbook was discarded.
    const r = row({ code: '4.1.1.1', description: 'Strengjastigi 200mm' });
    expect(rowKey('M-HÚS', r)).not.toBe(rowKey('Deilt á hús', r));
  });

  it('keeps codes and descriptions in separate keyspaces', () => {
    const coded = row({ code: '4.1.1', description: 'Pípur' });
    const uncoded = row({ description: '4.1.1' });
    expect(rowKey('S', coded)).not.toBe(rowKey('S', uncoded));
  });
});

describe('estimate diff — the real M-Hús revision pair', () => {
  // Six real Safnblað lines across the two revisions, including the two renames
  // and the steel->concrete movement.
  const mars = withIndexStamp(
    doc({
      grandTotal: 1_269_096_492,
      sheets: [
        sheet('Safnblað', [
          row({ code: '3.1', description: 'Stálvirki', lineTotal: 137_647_250 }),
          row({ code: '3.2', description: 'Steypumót', lineTotal: 186_755_000 }),
          row({ code: '4.3', description: 'Lýsing', lineTotal: 73_740_000 }),
          row({ code: '5.6', description: 'Vatnsúðakerfi', lineTotal: 105_588_782 }),
          row({ code: '2.2', description: 'Fylling undir nýbyggingar', lineTotal: 41_600_000 }),
        ]),
      ],
    }),
    { value: 128.7, date: '2026-03-01' }
  );

  const agust = withIndexStamp(
    doc({
      grandTotal: 1_198_697_302,
      sheets: [
        sheet('Safnblað', [
          row({ code: '3.1', description: 'Stálvirki', lineTotal: 63_053_090 }),
          row({ code: '3.2', description: 'Steypumót', lineTotal: 245_162_798 }),
          // RENAMED: "Lýsing" -> "Lýsingakerfi", same Númer.
          row({ code: '4.3', description: 'Lýsingakerfi', lineTotal: 105_572_276 }),
          row({ code: '5.6', description: 'Vatnsúðakerfi', lineTotal: 39_000_977 }),
          // "Fylling undir nýbyggingar" removed — moved to áfangi 1.
          // NEW:
          row({ code: '5.9', description: 'Snjóbræðslukerfi', lineTotal: 18_852_989 }),
        ]),
      ],
    }),
    { value: 129.5, date: '2026-08-01' }
  );

  const d = () => diffEstimates(mars, agust);

  it('reports a rename as ONE renamed line, not an add plus a remove', () => {
    const res = d();
    const lysing = res.renamed.find((r) => r.code === '4.3')!;
    expect(lysing).toBeDefined();
    expect(lysing.previousDescription).toBe('Lýsing');
    expect(lysing.description).toBe('Lýsingakerfi');
    // The movement is +31,8M — NOT -73,7M removed and +105,6M added.
    expect(lysing.delta).toBe(105_572_276 - 73_740_000);
    expect(res.added.some((r) => r.code === '4.3')).toBe(false);
    expect(res.removed.some((r) => r.code === '4.3')).toBe(false);
  });

  it('classifies a genuinely new and a genuinely removed line', () => {
    const res = d();
    expect(res.added.map((r) => r.description)).toEqual(['Snjóbræðslukerfi']);
    expect(res.removed.map((r) => r.description)).toEqual(['Fylling undir nýbyggingar']);
  });

  it('ranks movements by absolute size, largest first', () => {
    // The true ordering on the real figures: Stálvirki −74,6M, Vatnsúðakerfi
    // −66,6M, Steypumót +58,4M, Fylling −41,6M, Lýsing +31,8M, Snjóbræðsla
    // +18,9M. Asserted in full because "the big ones are near the top" is the
    // kind of claim that stays true while the sort quietly breaks.
    const top = d().topMovements.map((r) => r.description);
    expect(top).toEqual([
      'Stálvirki',
      'Vatnsúðakerfi',
      'Steypumót',
      'Fylling undir nýbyggingar',
      'Lýsingakerfi',
      'Snjóbræðslukerfi',
    ]);
  });

  it('surfaces the steel-to-concrete swing, which no single line shows', () => {
    // Stálvirki falls 74,6M while Steypumót rises 58,4M — the pattern that says
    // "the structure changed", and the reason topMovements must keep both.
    const rows = d().topMovements;
    const steel = rows.find((r) => r.description === 'Stálvirki')!;
    const formwork = rows.find((r) => r.description === 'Steypumót')!;
    expect(steel.delta).toBeLessThan(-70_000_000);
    expect(formwork.delta).toBeGreaterThan(55_000_000);
  });

  it('splits the delta into what the index explains and what it does not', () => {
    const res = d();
    const a = res.attribution;
    expect(a.available).toBe(true);
    expect(a.factor).toBeCloseTo(129.5 / 128.7, 6);

    // The index accounts for +0,62% of the LEFT total, and no more.
    expect(a.indexDelta).toBeCloseTo(res.leftTotal * (a.factor! - 1), 4);
    // Everything else is scope/rate — the number worth talking about.
    expect(a.scopeDelta).toBeCloseTo(res.delta - a.indexDelta!, 4);
    // Scope moved DOWN far more than the index moved up.
    expect(a.scopeDelta!).toBeLessThan(0);
    expect(a.indexDelta!).toBeGreaterThan(0);
  });

  it('reports no attribution when either side lacks a vísitala', () => {
    const bare = doc({ sheets: agust.sheets, grandTotal: agust.grandTotal });
    const res = diffEstimates(mars, bare);
    expect(res.attribution.available).toBe(false);
    // And says which side it had, rather than silently pretending to know.
    expect(res.attribution.leftIndex?.value).toBe(128.7);
    expect(res.attribution.rightIndex).toBeUndefined();
  });

  it('flags when the stated grand total disagrees with the rows it matched', () => {
    // These fixtures carry 5 Safnblað lines against a 1,2 milljarða stated
    // total, so the two measures genuinely differ — and saying so beats
    // quietly picking one.
    expect(d().totalsDisagree).toBe(true);
  });

  it('sums the matched rows on each side and nets them', () => {
    const res = d();
    expect(res.leftTotal).toBe(137_647_250 + 186_755_000 + 73_740_000 + 105_588_782 + 41_600_000);
    expect(res.rightTotal).toBe(63_053_090 + 245_162_798 + 105_572_276 + 39_000_977 + 18_852_989);
    expect(res.delta).toBe(res.rightTotal - res.leftTotal);
  });

  it('does not double count a workbook that repeats its rows on a second sheet', () => {
    // "Deilt á hús" carries the same codes as "M-HÚS". Sheet-scoped keys mean
    // both are compared, and neither is silently dropped.
    const twoSheets = (base: EstimateDocument) =>
      doc({ ...base, sheets: [base.sheets[0], sheet('Deilt á hús', base.sheets[0].rows)] });
    const res = diffEstimates(twoSheets(mars), twoSheets(agust));
    expect(res.rows.length).toBe(d().rows.length * 2);
    expect(res.delta).toBeCloseTo(d().delta * 2, 4);
  });
});

// ── Reconciliation ───────────────────────────────────────────────────────────

describe('reconciliation — estimate vs budget vs change orders', () => {
  const finding = (r: ReturnType<typeof reconcileEstimate>, code: string) =>
    r.findings.find((f) => f.code === code);

  it('adds approved change orders to the budget to get the authorised total', () => {
    const r = reconcileEstimate({
      budget: 1_200_000_000,
      estimateTotal: 1_198_697_302,
      changeOrders: [
        { coNumber: 'CO-001', status: 'approved', costImpact: 4_500_000 },
        { coNumber: 'CO-002', status: 'rejected', costImpact: 9_000_000 },
      ],
    });
    expect(r.approvedCoTotal).toBe(4_500_000);
    expect(r.authorisedTotal).toBe(1_204_500_000);
    expect(r.variance).toBe(1_198_697_302 - 1_204_500_000);
  });

  it('counts an unknown CO status as PENDING, never as settled', () => {
    // Same asymmetry as isOpenRisk/isOpenTask: losing a live cost exposure is
    // worse than showing one that turns out to be settled.
    const r = reconcileEstimate({
      budget: 1_000_000_000,
      estimateTotal: 1_000_000_000,
      changeOrders: [{ coNumber: 'CO-9', status: 'awaiting_client', costImpact: 12_000_000 }],
    });
    expect(r.pendingCoTotal).toBe(12_000_000);
    expect(r.approvedCoTotal).toBe(0);
    expect(finding(r, 'pending_co_exposure')).toBeDefined();
  });

  it('flags an estimate materially above the authorised total as an action', () => {
    const r = reconcileEstimate({ budget: 1_000_000_000, estimateTotal: 1_198_697_302, changeOrders: [] });
    const f = finding(r, 'estimate_over_budget')!;
    expect(f.severity).toBe('action');
    expect(f.message).toContain('ABOVE');
  });

  it('stays quiet about a rounding-level variance', () => {
    const r = reconcileEstimate({ budget: 1_000_000_000, estimateTotal: 1_000_400_000, changeOrders: [] });
    expect(finding(r, 'estimate_over_budget')).toBeUndefined();
    expect(finding(r, 'estimate_under_budget')).toBeUndefined();
  });

  it('flags a scope movement no change order accounts for — the M-Hús case', () => {
    const r = reconcileEstimate({
      budget: 1_200_000_000,
      estimateTotal: 1_198_697_302,
      scopeDelta: -78_287_902,
      changeOrders: [{ coNumber: 'CO-007', status: 'approved', costImpact: 4_500_000 }],
    });
    const f = finding(r, 'scope_move_unexplained')!;
    expect(f.severity).toBe('action');
    expect(f.message).toMatch(/unexplained/i);
  });

  it('does not cry wolf when change orders do account for the movement', () => {
    const r = reconcileEstimate({
      budget: 1_200_000_000,
      estimateTotal: 1_120_000_000,
      scopeDelta: -78_287_902,
      changeOrders: [{ coNumber: 'CO-007', status: 'approved', costImpact: -78_000_000 }],
    });
    expect(finding(r, 'scope_move_unexplained')).toBeUndefined();
  });

  it('says so when there is no budget to reconcile against', () => {
    const r = reconcileEstimate({ budget: null, estimateTotal: 1_198_697_302 });
    expect(finding(r, 'no_budget')).toBeDefined();
    expect(r.variance).toBeNull();
    expect(r.variancePercent).toBeNull();
  });

  it('flags a stale index', () => {
    const r = reconcileEstimate({ estimateTotal: 1, indexIsStale: true, indexLabel: 'vísitala 128,5' });
    expect(finding(r, 'stale_index')!.message).toContain('128,5');
  });
});
