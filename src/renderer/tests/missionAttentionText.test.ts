/**
 * PM-facing Mission attention wording.
 *
 * The engine decides WHEN a Mission escalates; this module decides only how it
 * reads. The previous sentence ("AF-102 — Burðarþolshönnun is approaching its
 * deadline.") named neither the date, the distance to it, nor the deliverable's
 * actual state, so the Inbox item was a dead end.
 *
 * Tests pin the LITERAL output (like dateFormat/currencyFormat do) rather than a
 * shape, because the whole point of this module is the wording.
 */

import { describe, it, expect } from 'vitest';
import {
  deadlineDayPhrase,
  describeMissionDeadlineAttention,
  humanizeDeliverableStatus,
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

describe('deliverable vocabulary is never leaked as a raw slug', () => {
  it('every deliverable status has a human label', () => {
    expect(deliverableStatusesWithoutLabels()).toEqual([]);
  });

  it('renders the real statuses as a PM writes them', () => {
    expect(humanizeDeliverableStatus('internal_review')).toBe('Internal review');
    expect(humanizeDeliverableStatus('planned')).toBe('Planned');
    expect(humanizeDeliverableStatus('revision_required')).toBe('Revision required');
  });

  it('an unrecognised status is de-slugged, never hidden and never invented', () => {
    expect(humanizeDeliverableStatus('revise_resubmit')).toBe('revise resubmit');
    expect(humanizeDeliverableStatus('')).toBe('an unknown status');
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

describe('describeMissionDeadlineAttention — deliverable', () => {
  it('names the deliverable, the date, the distance and its real state', () => {
    expect(describeMissionDeadlineAttention(deliverableInput())).toBe(
      'AF-102 — Burðarþolshönnun: due in 2 days and still in Internal review — issuance deadline approaching.',
    );
  });

  it('says how long ago an overdue date passed, and never calls lateness "blocked"', () => {
    const text = describeMissionDeadlineAttention(
      deliverableInput({ deadline: NOW - DAY, deadlinePassed: true }),
    );
    expect(text).toBe(
      'AF-102 — Burðarþolshönnun: the due date passed yesterday and the deliverable is still in Internal review — past its issuance deadline, not yet issued.',
    );
    expect(text).not.toMatch(/blocked/i);
  });

  it('uses the real status word — no raw id anywhere in the sentence', () => {
    const text = describeMissionDeadlineAttention(
      deliverableInput({ target: { status: 'external_review' } }),
    );
    expect(text).toContain('External review');
    expect(text).not.toContain('external_review');
  });
});

describe('every other Mission type keeps its original sentence', () => {
  it('an RFI Mission is unchanged — this is additive, not a rewrite', () => {
    expect(
      describeMissionDeadlineAttention({
        targetType: 'rfi',
        targetLabel: 'RFI-031',
        target: { status: 'submitted' },
        deadline: NOW + DAY,
        deadlinePassed: false,
        now: NOW,
      }),
    ).toBe('RFI-031 is approaching its deadline');
    expect(
      describeMissionDeadlineAttention({
        targetType: 'rfi',
        targetLabel: 'RFI-031',
        target: { status: 'submitted' },
        deadline: NOW - DAY,
        deadlinePassed: true,
        now: NOW,
      }),
    ).toBe('RFI-031 is past its deadline and not yet in its required state');
  });

  it('a deliverable with no deadline falls back to the generic sentence rather than guessing one', () => {
    expect(
      describeMissionDeadlineAttention(deliverableInput({ deadline: null })),
    ).toBe('AF-102 — Burðarþolshönnun is approaching its deadline');
  });
});
