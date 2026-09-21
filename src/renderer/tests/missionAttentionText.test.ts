/**
 * PM-facing Mission attention wording.
 *
 * The engine decides WHEN a Mission escalates; this module decides only how it
 * reads. The previous sentences ("RFI-031 is approaching its deadline.") named
 * neither the date, the distance to it, nor the record's actual state, so the
 * Inbox item was a dead end.
 *
 * Tests pin the LITERAL output (like dateFormat/currencyFormat do) rather than a
 * shape, because the whole point of this module is the wording. The impact
 * clause is asserted structurally where it embeds a formatted date, so the test
 * cannot go flaky on a different machine timezone.
 */

import { describe, it, expect } from 'vitest';
import {
  deadlineDayPhrase,
  describeImpactDetail,
  describeMissionAttention,
  humanizeDeliverableStatus,
  humanizeRfiStatus,
  deliverableStatusesWithoutLabels,
} from '../lib/autonomousAgent/missionAttentionText';

const NOW = 1_700_000_000_000; // 2023-11-14T22:13:20Z — no DST boundary within +/-3 days
const DAY = 86_400_000;

const deliverableInput = (over: Record<string, unknown> = {}) => ({
  targetType: 'deliverable',
  targetLabel: 'AF-102 — Burðarþolshönnun',
  target: { status: 'internal_review' },
  deadline: NOW + 2 * DAY,
  deadlinePassed: false,
  now: NOW,
  ...over,
});

const rfiInput = (over: Record<string, unknown> = {}) => ({
  targetType: 'rfi',
  targetLabel: 'RFI-031 — Foundation detail clarification',
  target: { status: 'under_review' },
  deadline: NOW + 2 * DAY,
  deadlinePassed: false,
  now: NOW,
  ...over,
});

describe('vocabulary is never leaked as a raw slug', () => {
  it('every deliverable status has a human label', () => {
    expect(deliverableStatusesWithoutLabels()).toEqual([]);
  });

  it('renders deliverable statuses as a PM writes them', () => {
    expect(humanizeDeliverableStatus('internal_review')).toBe('Internal review');
    expect(humanizeDeliverableStatus('planned')).toBe('Planned');
    expect(humanizeDeliverableStatus('revision_required')).toBe('Revision required');
  });

  it('uses the RFI register’s OWN labels, so the Inbox and the register cannot drift', () => {
    expect(humanizeRfiStatus('under_review')).toBe('Under Review');
    expect(humanizeRfiStatus('answered')).toBe('Answered');
    expect(humanizeRfiStatus('rejected')).toBe('Rejected');
  });

  it('an unrecognised status is de-slugged, never hidden and never invented', () => {
    expect(humanizeDeliverableStatus('revise_resubmit')).toBe('revise resubmit');
    expect(humanizeRfiStatus('awaiting_consultant')).toBe('awaiting consultant');
    expect(humanizeRfiStatus('')).toBe('an unknown status');
  });
});

describe('deadlineDayPhrase', () => {
  it.each([
    [2, 'in 2 days'],
    [1, 'tomorrow'],
    [0, 'today'],
    [-1, 'yesterday'],
    [-3, '3 days ago'],
  ])('%i days from now reads "%s"', (days, expected) => {
    expect(deadlineDayPhrase(NOW + days * DAY, NOW)).toBe(expected);
  });
});

describe('describeMissionAttention — deliverable', () => {
  it('names the deliverable, the date, the distance and its real state', () => {
    expect(describeMissionAttention(deliverableInput())).toBe(
      'AF-102 — Burðarþolshönnun: due in 2 days and still in Internal review — issuance deadline approaching.',
    );
  });

  it('says how long ago an overdue date passed, and never calls lateness "blocked"', () => {
    const text = describeMissionAttention(
      deliverableInput({ deadline: NOW - DAY, deadlinePassed: true }),
    );
    expect(text).toBe(
      'AF-102 — Burðarþolshönnun: the due date passed yesterday and the deliverable is still in Internal review — past its issuance deadline, not yet issued.',
    );
    expect(text).not.toMatch(/blocked/i);
  });

  it('uses the real status word — no raw id anywhere in the sentence', () => {
    const text = describeMissionAttention(
      deliverableInput({ target: { status: 'external_review' } }),
    );
    expect(text).toContain('External review');
    expect(text).not.toContain('external_review');
  });
});

describe('describeMissionAttention — RFI', () => {
  it('states the status, the deadline and how close it is', () => {
    expect(describeMissionAttention(rfiInput())).toBe(
      'RFI-031 — Foundation detail clarification is still Under Review. The response deadline is in 2 days, and the question is still unanswered.',
    );
  });

  it('an overdue deadline names the delay in days, never a raw status id', () => {
    const text = describeMissionAttention(rfiInput({ deadline: NOW - DAY, deadlinePassed: true }));
    expect(text).toBe(
      'RFI-031 — Foundation detail clarification is still Under Review. The response deadline passed yesterday.',
    );
    expect(text).not.toContain('under_review');
  });

  it('an unresolved RFI with no response date recorded still says something true', () => {
    expect(describeMissionAttention(rfiInput({ deadline: null }))).toBe(
      'RFI-031 — Foundation detail clarification is still Under Review.',
    );
  });

  /**
   * §14: ONE attention responsibility. A deadline AND a material impact produce a
   * SINGLE combined sentence, never two notifications — and the impact clause
   * names the real work, resolved from validated task ids, never a model's prose.
   */
  it('states the deadline and the impact together in one sentence', () => {
    const text = describeMissionAttention(
      rfiInput({ impactDetail: 'may affect "Steypuvinna" (due 25.09.2026)' }),
    );
    expect(text).toBe(
      'RFI-031 — Foundation detail clarification is still Under Review. The response deadline is in 2 days, ' +
        'and it may affect "Steypuvinna" (due 25.09.2026) — a likely material impact.',
    );
  });

  it('an impact with no deadline still reads as one sentence', () => {
    expect(
      describeMissionAttention(rfiInput({ deadline: null, impactDetail: 'may affect near-term project work' })),
    ).toBe(
      'RFI-031 — Foundation detail clarification is still Under Review. ' +
        'It may affect near-term project work — a likely material impact.',
    );
  });

  it('an overdue deadline plus an impact states both', () => {
    const text = describeMissionAttention(
      rfiInput({ deadline: NOW - DAY, deadlinePassed: true, impactDetail: 'may affect "Steypuvinna"' }),
    );
    expect(text).toBe(
      'RFI-031 — Foundation detail clarification is still Under Review. The response deadline passed yesterday, ' +
        'and it may affect "Steypuvinna" — a likely material impact.',
    );
  });
});

describe('describeImpactDetail', () => {
  it('names the affected work, with the date when the task has one', () => {
    expect(describeImpactDetail({ tasks: [{ title: 'Steypuvinna', dueDate: NOW }] })).toMatch(
      /^may affect "Steypuvinna" \(due \d{2}\.\d{2}\.\d{4}\)$/,
    );
  });

  it('names up to three and counts the rest rather than truncating silently', () => {
    const tasks = ['A', 'B', 'C', 'D'].map((title) => ({ title }));
    expect(describeImpactDetail({ tasks })).toBe('may affect "A", "B", "C" and 1 more');
  });

  it('a finding that names no task degrades to project work — it never invents a reference', () => {
    expect(describeImpactDetail({ tasks: [] })).toBe('may affect near-term project work');
    expect(describeImpactDetail({ tasks: [{ title: '   ' }] })).toBe('may affect near-term project work');
  });
});

describe('any other Mission type keeps its original sentence', () => {
  it('an unknown target type falls back rather than inventing vocabulary', () => {
    expect(
      describeMissionAttention({
        targetType: 'risk',
        targetLabel: 'R-14',
        target: { status: 'open' },
        deadline: NOW + DAY,
        deadlinePassed: false,
        now: NOW,
      }),
    ).toBe('R-14 is approaching its deadline');
    expect(
      describeMissionAttention({
        targetType: 'risk',
        targetLabel: 'R-14',
        target: { status: 'open' },
        deadline: NOW - DAY,
        deadlinePassed: true,
        now: NOW,
      }),
    ).toBe('R-14 is past its deadline and not yet in its required state');
  });

  it('a deliverable with no deadline falls back to the generic sentence rather than guessing one', () => {
    expect(describeMissionAttention(deliverableInput({ deadline: null }))).toBe(
      'AF-102 — Burðarþolshönnun is approaching its deadline',
    );
  });
});
