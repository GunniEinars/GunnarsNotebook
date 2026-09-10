/**
 * Bulk status change across the four registers.
 *
 * Upplýsingabeiðni, Fylgibréfaskrá, Breytingaskrá and Áhættuskrá each grew a
 * multi-select banner whose only action was DELETE, so changing the status of a
 * batch meant opening every row in turn.
 *
 * The batch semantics are what these tests pin, because two incidents in this
 * codebase came from a batch that lied about its own outcome: Catch-Up's
 * "Accept All" cleared its queue whether or not the items were created, and
 * `restore` counted a rejected row as "already present" — 1,444 of them on the
 * real database. A partial failure is the NORMAL case here (a row deleted
 * underneath you, an FK refusal), so it must be visible and the failed rows must
 * stay selected.
 *
 * The other half is vocabulary: the banner may only offer statuses the register
 * can actually render. `registerStatusParity` already pins schema-vs-vocabulary;
 * this pins banner-vs-vocabulary.
 */

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyToSelection,
  fullySucceeded,
  describePartialFailure,
} from '../lib/bulkRegisterUpdate';
import { RFI_STATUSES } from '../lib/rfiStatus';
import { RISK_STATUSES } from '../lib/riskStatus';
import { TRANSMITTAL_STATUSES, CHANGE_ORDER_STATUSES } from '../lib/registerStatus';

const PAGES = join(process.cwd(), 'src', 'renderer', 'pages');

describe('applyToSelection — every row is attempted', () => {
  it('reports a clean batch as fully succeeded', async () => {
    const seen: string[] = [];
    const out = await applyToSelection(['a', 'b', 'c'], async (id) => { seen.push(id); });
    expect(seen).toEqual(['a', 'b', 'c']);
    expect(out).toMatchObject({ total: 3, succeeded: 3, failed: 0, failedIds: [] });
    expect(fullySucceeded(out)).toBe(true);
    expect(describePartialFailure(out)).toBeNull();
  });

  it('does NOT abort the rest of the batch when one row fails', async () => {
    // The whole point: row 2 failing must not cost rows 3, 4 and 5.
    const seen: string[] = [];
    const out = await applyToSelection(['a', 'b', 'c', 'd'], async (id) => {
      seen.push(id);
      if (id === 'b') throw new Error('FOREIGN KEY constraint failed');
    });
    expect(seen).toEqual(['a', 'b', 'c', 'd']);
    expect(out.succeeded).toBe(3);
    expect(out.failed).toBe(1);
  });

  it('names the rows that failed, so they can stay selected for a retry', async () => {
    const out = await applyToSelection(['a', 'b', 'c'], async (id) => {
      if (id !== 'b') throw new Error('nope');
    });
    expect(out.failedIds).toEqual(['a', 'c']);
    expect(fullySucceeded(out)).toBe(false);
  });

  it('keeps one example error so the toast can say WHY', async () => {
    const out = await applyToSelection(['a', 'b'], async () => {
      throw new Error('database is locked');
    });
    expect(out.firstError).toBe('database is locked');
    expect(describePartialFailure(out)).toContain('database is locked');
  });

  it('describes a partial failure with both counts, never just "failed"', async () => {
    const out = await applyToSelection(['a', 'b', 'c'], async (id) => {
      if (id === 'c') throw new Error('boom');
    });
    const msg = describePartialFailure(out)!;
    expect(msg).toContain('2 of 3');
    expect(msg).toContain('1 failed');
  });

  it('distinguishes "none landed" from "some landed"', async () => {
    const none = await applyToSelection(['a', 'b'], async () => { throw new Error('x'); });
    expect(describePartialFailure(none)).toMatch(/None of the 2/);
  });

  it('an empty selection is not a success to report', async () => {
    const out = await applyToSelection([], async () => {});
    expect(out.total).toBe(0);
    // `fullySucceeded` is false for an empty batch: there is nothing to announce.
    expect(fullySucceeded(out)).toBe(false);
    expect(describePartialFailure(out)).toBeNull();
  });

  it('surfaces a non-Error throw as text rather than "[object Object]"', async () => {
    const out = await applyToSelection(['a'], async () => { throw 'plain string failure'; });
    expect(out.firstError).toBe('plain string failure');
  });
});

describe('every register offers bulk status, and only statuses it can render', () => {
  const REGISTERS = [
    { file: 'RfiLog.tsx', label: 'Upplýsingabeiðni', vocab: RFI_STATUSES, channel: 'rfi:update' },
    { file: 'TransmittalRegister.tsx', label: 'Fylgibréfaskrá', vocab: TRANSMITTAL_STATUSES, channel: 'transmittal:update' },
    { file: 'ChangeOrderRegister.tsx', label: 'Breytingaskrá', vocab: CHANGE_ORDER_STATUSES, channel: 'co:update' },
    { file: 'RiskRegister.tsx', label: 'Áhættuskrá', vocab: RISK_STATUSES, channel: 'risk:update' },
  ];

  it.each(REGISTERS)('$label renders the shared BulkActionBar', ({ file }) => {
    const src = readFileSync(join(PAGES, file), 'utf8');
    expect(src).toContain('<BulkActionBar');
    // The hand-written banner must be gone, not merely supplemented — four
    // copies of it is the drift this component exists to end.
    expect(src).not.toContain('{selectedIds.size > 0 && (');
  });

  it.each(REGISTERS)('$label can change status on a selection', ({ file, channel }) => {
    const src = readFileSync(join(PAGES, file), 'utf8');
    expect(src).toContain('handleBulkStatus');
    expect(src).toContain(channel);
    // The batch must go through the shared reporter, not a bare loop.
    expect(src).toContain('applyToSelection');
    expect(src).toContain('describePartialFailure');
  });

  it.each(REGISTERS)('$label keeps failed rows selected instead of clearing blindly', ({ file }) => {
    const src = readFileSync(join(PAGES, file), 'utf8');
    expect(src).toContain('setSelectedIds(new Set(outcome.failedIds))');
  });

  it.each(REGISTERS)('$label refreshes other views after a bulk change', ({ file }) => {
    // Without this the register updates and every other surface reading the same
    // rows keeps showing the old status until a manual reload.
    const src = readFileSync(join(PAGES, file), 'utf8');
    const handler = src.slice(src.indexOf('const handleBulkStatus'));
    expect(handler.slice(0, 1400)).toContain('emitDataChanged');
  });

  it.each(REGISTERS)('$label builds its options from the shared vocabulary, not a retyped list', ({ file, vocab }) => {
    const src = readFileSync(join(PAGES, file), 'utf8');
    const line = src.split('\n').find((l) => l.includes('const bulkStatusOptions'))!;
    expect(line, `${file} has no bulkStatusOptions`).toBeDefined();
    // The options must map over an imported vocabulary constant. A literal array
    // here is how `resubmit` came to be offered on a register that renders
    // `revise_resubmit`.
    expect(line).toMatch(/\b(RFI_STATUSES|RISK_STATUSES|TRANSMITTAL_STATUSES|CHANGE_ORDER_STATUSES)\b/);
    expect(line).not.toMatch(/\[\s*'/);
    expect(vocab.length).toBeGreaterThan(2);
  });
});

describe('the shared banner itself', () => {
  const src = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'components', 'registers', 'BulkActionBar.tsx'),
    'utf8'
  );

  it('never renders a SelectItem with an empty value', () => {
    // An empty string crashes Radix outright — the placeholder belongs on the
    // trigger, never as an item.
    expect(src).not.toMatch(/<SelectItem[^>]*value=""/);
    expect(src).not.toMatch(/value=\{''\}/);
  });

  it('hides the status control entirely when a register offers no vocabulary', () => {
    expect(src).toContain('statusOptions.length > 0');
  });

  it('disables its actions while a batch is running', () => {
    expect(src).toContain('disabled={busy}');
  });
});
