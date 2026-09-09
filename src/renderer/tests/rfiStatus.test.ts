/**
 * Guards for `rfiStatus.ts` — the third register to need one, after tasks and
 * risks, and the one where the vocabularies did not merely disagree but had no
 * value in common.
 *
 * The rows below are the shape a real Menningarhúsið RFI arrives in from IPC.
 * The point of using real statuses rather than invented ones is that the bug
 * this module fixes was invisible to every test that made its own fixtures up:
 * `status === 'open'` passes cleanly against a fixture that says `'open'`, and
 * that is precisely the value no RFI has ever held.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  RFI_STATUSES,
  isAwaitingResponse,
  isOpenRfi,
  isAnsweredRfi,
  isOverdueRfi,
  isTerminalRfiStatus,
  rfiDaysOverdue,
  normalizeRfiStatus,
} from '../lib/rfiStatus';

const DAY = 86_400_000;
const NOW = Date.parse('2026-08-27T09:00:00Z');

/** Statuses the register can actually produce, one row each. */
const ROWS = [
  { rfiNo: 'RFI-001', subject: 'Uppsteypa á kjallara', status: 'draft', responseDue: NOW - 3 * DAY },
  { rfiNo: 'RFI-002', subject: 'Lagnaleiðir í tæknirými', status: 'submitted', responseDue: NOW + 5 * DAY },
  { rfiNo: 'RFI-004', subject: 'Loftræsing í varðveisluhúsi', status: 'under_review', responseDue: NOW - 14 * DAY },
  { rfiNo: 'RFI-005', subject: 'Frágangur á þaki', status: 'answered', responseDue: NOW - 20 * DAY, answeredAt: NOW - 18 * DAY },
  { rfiNo: 'RFI-006', subject: 'Brunahólfun', status: 'closed', responseDue: NOW - 40 * DAY },
  { rfiNo: 'RFI-007', subject: 'Efnisval á klæðningu', status: 'rejected', responseDue: NOW - 30 * DAY },
];

describe('rfiStatus — what the register actually writes', () => {
  it('counts the three unresolved statuses as awaiting a response', () => {
    const awaiting = ROWS.filter(isAwaitingResponse).map((r) => r.rfiNo);
    expect(awaiting).toEqual(['RFI-001', 'RFI-002', 'RFI-004']);
  });

  it('the old check would have counted ZERO — the bug this module exists for', () => {
    // Every one of these rows is a real register status, and not one is 'open'.
    const oldWay = ROWS.filter((r) => (r as { status: string }).status === 'open');
    expect(oldWay).toHaveLength(0);
    // So the guard cannot go vacuous: the new predicate must find some.
    expect(ROWS.filter(isAwaitingResponse).length).toBeGreaterThan(0);
  });

  it('treats answered as no longer waiting, but still on the log', () => {
    const answered = ROWS.find((r) => r.rfiNo === 'RFI-005')!;
    expect(isAwaitingResponse(answered)).toBe(false);
    expect(isAnsweredRfi(answered)).toBe(true);
    expect(isOpenRfi(answered)).toBe(true);
  });

  it('closed and rejected are terminal', () => {
    expect(isOpenRfi(ROWS.find((r) => r.status === 'closed'))).toBe(false);
    expect(isOpenRfi(ROWS.find((r) => r.status === 'rejected'))).toBe(false);
    expect(isTerminalRfiStatus('closed')).toBe(true);
    expect(isTerminalRfiStatus('rejected')).toBe(true);
    expect(isTerminalRfiStatus('under_review')).toBe(false);
  });

  it('an unknown status stays on the log rather than being lost', () => {
    expect(isOpenRfi({ status: 'eitthvað annað' })).toBe(true);
    expect(isOpenRfi({ status: '' })).toBe(true);
    expect(isOpenRfi({})).toBe(true);
    expect(isOpenRfi(null)).toBe(true);
  });

  it('still reads legacy rows that hold the retired "open" value', () => {
    // toolSchemas advertised 'open' for a long time, so rows may carry it.
    // Reading them as outstanding is the entire point.
    expect(isAwaitingResponse({ status: 'open' })).toBe(true);
    expect(isAwaitingResponse({ status: 'pending' })).toBe(true);
  });
});

describe('rfiStatus — overdue', () => {
  it('is overdue only while still awaiting a response', () => {
    expect(isOverdueRfi(ROWS.find((r) => r.rfiNo === 'RFI-004'), NOW)).toBe(true);
    expect(isOverdueRfi(ROWS.find((r) => r.rfiNo === 'RFI-001'), NOW)).toBe(true);
    // Answered 18 days ago, due 20 days ago — answered, so not overdue.
    expect(isOverdueRfi(ROWS.find((r) => r.rfiNo === 'RFI-005'), NOW)).toBe(false);
    // Closed long past its date is not an outstanding chase either.
    expect(isOverdueRfi(ROWS.find((r) => r.rfiNo === 'RFI-006'), NOW)).toBe(false);
  });

  it('is not overdue when it has no response date', () => {
    expect(isOverdueRfi({ status: 'submitted', responseDue: null }, NOW)).toBe(false);
    expect(isOverdueRfi({ status: 'submitted' }, NOW)).toBe(false);
  });

  it('reports whole days late', () => {
    expect(rfiDaysOverdue(ROWS.find((r) => r.rfiNo === 'RFI-004'), NOW)).toBe(14);
    expect(rfiDaysOverdue(ROWS.find((r) => r.rfiNo === 'RFI-002'), NOW)).toBe(0);
  });
});

describe('rfiStatus — normalisation', () => {
  it('maps every status onto one the register can render', () => {
    for (const raw of [
      'draft', 'submitted', 'sent', 'issued', 'Under Review', 'under-review',
      'in review', 'answered', 'responded', 'closed', 'resolved', 'rejected',
      'declined', 'cancelled', 'open', 'pending', 'nonsense', '',
    ]) {
      expect(RFI_STATUSES).toContain(normalizeRfiStatus(raw));
    }
  });

  it('maps "open" to submitted, never to draft', () => {
    // `draft` asserts the RFI was never sent — a stronger and checkable claim.
    // Guessing that way tells a PM to issue an RFI the consultant already has.
    expect(normalizeRfiStatus('open')).toBe('submitted');
    expect(normalizeRfiStatus('pending')).toBe('submitted');
  });

  it('never normalises an unknown value into a terminal state', () => {
    for (const raw of ['nonsense', 'eitthvað', 'in flight']) {
      expect(isTerminalRfiStatus(normalizeRfiStatus(raw))).toBe(false);
    }
  });

  it('handles the underscore/hyphen/case variants a model produces', () => {
    expect(normalizeRfiStatus('UNDER_REVIEW')).toBe('under_review');
    expect(normalizeRfiStatus('under-review')).toBe('under_review');
    expect(normalizeRfiStatus('  Answered ')).toBe('answered');
  });
});

describe('rfiStatus — no second opinion survives in the tree', () => {
  const SRC = path.resolve(__dirname, '..');

  function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === 'tests' || e.name === 'bindings' || e.name === 'node_modules') continue;
        walk(p, out);
      } else if (/\.tsx?$/.test(e.name)) out.push(p);
    }
    return out;
  }

  const files = walk(SRC).filter((f) => !f.endsWith(path.join('lib', 'rfiStatus.ts')));

  /**
   * The precise invariant, not a blanket ban.
   *
   * Comparing to `'answered'` is fine — that status exists. The bug was
   * comparing to `'open'`, a value the register has never written, which is
   * why it failed silently: no error, no type complaint, just a count of zero
   * forever. So the rule is that no RFI status may be compared against a
   * literal that is not in RFI_STATUSES.
   */
  it('no RFI is compared against a status that does not exist', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        const where = `${path.relative(SRC, f)}:${i + 1}`;

        if (/openRfiStatuses/.test(line)) {
          offenders.push(`${where} hand-rolled open-status set`);
          return;
        }
        // PromiseSettledResult.status also reads .status === 'fulfilled',
        // and the settled array is often named rfis. Not an RFI status.
        if (/=== .fulfilled./.test(line)) return;
        // Only lines that are demonstrably about RFIs.
        if (!/\brfi/i.test(line)) return;

        for (const m of line.matchAll(/\.status\s*===\s*'([a-z_]+)'/gi)) {
          const literal = m[1];
          if (!(RFI_STATUSES as readonly string[]).includes(literal)) {
            offenders.push(`${where} compares an RFI status to '${literal}', which no RFI can hold`);
          }
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  /**
   * The second shape the drift took — and the one the original guard could not
   * see at all.
   *
   * `=== 'open'` was caught. `!['answered','closed'].includes(status)` was not,
   * and it is the same defect wearing different syntax: it silently classes a
   * REJECTED or CANCELLED RFI as still outstanding. Twenty sites carried it,
   * with five mutually inconsistent opinions about which statuses end an RFI —
   * including the autonomous loop's urgency score, the daily digest, the
   * scheduled-reminder condition, the register-chain rules and the hand-over
   * PDF. `rfiStatus.ts` had existed the whole time; nothing made the call sites
   * use it.
   *
   * So: an RFI's terminal set may not be written out inline. Ask the module.
   */
  it('no file hand-rolls an RFI terminal set instead of asking the module', () => {
    const offenders: string[] = [];
    // An array literal mixing RFI end-states, used with .includes(...).
    const HAND_ROLLED = /\[[^\]]*'(?:answered|closed)'[^\]]*\]\s*\.includes\s*\(/;
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        if (line.trim().startsWith('//') || line.trim().startsWith('*')) return;
        if (!/\brfi/i.test(line)) return;
        if (!HAND_ROLLED.test(line)) return;
        offenders.push(
          `${path.relative(SRC, f)}:${i + 1} hand-rolls an RFI terminal set — use isAwaitingResponse / isOverdueRfi`
        );
      });
    }
    expect(offenders).toEqual([]);
  });

  it('that second guard would have caught the sites it was written for', () => {
    // Anti-vacuous: the exact expressions that were live in observationLayer,
    // intentRunner, handoverService and RfiLog must all be rejected.
    const HAND_ROLLED = /\[[^\]]*'(?:answered|closed)'[^\]]*\]\s*\.includes\s*\(/;
    const wasLive = [
      "const openRfis = rfis.filter((r) => !['closed', 'answered'].includes(r.status));",
      "const answered = ['answered', 'closed'].includes(rfi.status);",
      "const od = r.responseDue && r.responseDue < now && !['answered', 'closed'].includes(r.status);",
      "!['answered','closed','rejected'].includes(r.status)",
    ];
    for (const line of wasLive) expect(HAND_ROLLED.test(line), line).toBe(true);
    // ...and the replacement must NOT trip it.
    expect(HAND_ROLLED.test('const openRfis = rfis.filter(isAwaitingResponse);')).toBe(false);
  });

  it('the guard would have caught the original bug', () => {
    // Anti-vacuous: the pattern the five broken sites used must be rejected.
    const line = "const openRfis = rfis.filter((r: RFI) => r.status === 'open');";
    const hits = [...line.matchAll(/\.status\s*===\s*'([a-z_]+)'/gi)]
      .map((m) => m[1])
      .filter((l) => !(RFI_STATUSES as readonly string[]).includes(l));
    expect(hits).toEqual(['open']);
  });

  it('the tool schema derives its enum rather than repeating it', () => {
    // The enum used to be typed out here as a literal, which is exactly how it
    // came to offer 'open' and 'cancelled'. It now spreads RFI_STATUSES, and
    // registerStatusParity.test.ts asserts the resulting values for every
    // register at once.
    const schemas = fs.readFileSync(path.join(SRC, 'lib', 'toolSchemas.ts'), 'utf8');
    const block = schemas.slice(
      schemas.indexOf("name: 'update_rfi'"),
      schemas.indexOf("name: 'list_rfis'")
    );
    expect(block, 'update_rfi block not found').toBeTruthy();
    expect(block).toContain('enum: [...RFI_STATUSES]');
  });
});
