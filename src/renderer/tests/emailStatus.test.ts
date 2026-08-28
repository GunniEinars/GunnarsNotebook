/**
 * The Email Register's status vocabulary — and the row that took the page down.
 *
 * Replayed from the live database: 18 rows, 17 of them fine, one carrying
 * `urgency: "medium"`. `EmailCard` did `URGENCY_CONFIG[email.urgency].icon` with
 * no guard, so that single row produced
 *
 *     Cannot read properties of undefined (reading 'icon')
 *
 * and the error boundary replaced the ENTIRE /emails page — including the 17
 * healthy rows and the UI needed to correct the bad one.
 *
 * `medium` got there because `log_email` wrote `String(args.urgency ?? 'routine')`
 * with no check, and `update_email.status` had no enum at all while advertising
 * `"handled"`, `"archived"` and `"pending"` — three values `EmailStatus` has
 * never contained. Same drift as RFI, risk, transmittal, submittal and change
 * order; the one place it crashed rather than counted zero.
 *
 * Two properties, and they are deliberately different:
 *   WRITE  — an unrecognised value is REFUSED, never coerced onto a default.
 *   RENDER — an unrecognised value is DISPLAYED as untriaged, never thrown on.
 */
import { describe, it, expect } from 'vitest';
import {
  EMAIL_STATUSES,
  EMAIL_URGENCIES,
  normalizeEmailStatus,
  normalizeEmailUrgency,
  displayEmailStatus,
  displayEmailUrgency,
  isActionableEmail,
  isUrgentEmail,
  isResolvedEmail,
  isPendingEmail,
} from '../lib/emailStatus';

describe('a write resolves onto the vocabulary or is refused', () => {
  it('keeps every valid value untouched', () => {
    for (const v of EMAIL_URGENCIES) expect(normalizeEmailUrgency(v)).toBe(v);
    for (const v of EMAIL_STATUSES) expect(normalizeEmailStatus(v)).toBe(v);
  });

  it('maps the high/medium/low vocabulary a model actually reaches for', () => {
    // `medium` is the exact value that was on disk. `high`/`low` are the rest of
    // the same scale — api_server.rs uses it for its own flags.
    expect(normalizeEmailUrgency('medium')).toBe('action_required');
    expect(normalizeEmailUrgency('high')).toBe('urgent');
    expect(normalizeEmailUrgency('low')).toBe('routine');
    expect(normalizeEmailUrgency('HIGH')).toBe('urgent');
  });

  it('maps the statuses the old schema wrongly advertised', () => {
    // These three were in `update_email`'s description, so Atlas was explicitly
    // told to use them and rows may already carry them.
    expect(normalizeEmailStatus('handled')).toBe('resolved');
    expect(normalizeEmailStatus('archived')).toBe('resolved');
    expect(normalizeEmailStatus('pending')).toBe('action_pending');
  });

  it('folds spacing and hyphens the way the other registers do', () => {
    expect(normalizeEmailStatus('action pending')).toBe('action_pending');
    expect(normalizeEmailStatus('action-pending')).toBe('action_pending');
    expect(normalizeEmailUrgency('Action Required')).toBe('action_required');
  });

  it('returns null for an unknown value rather than falling back', () => {
    // Coercing onto the vocabulary's first entry reads as safe and is not: on an
    // update it silently rewrites a live row — an `urgent` email quietly back to
    // `routine`. The executor turns this null into a refusal listing the real
    // values, ending in the `wasApplied()` contract sentence.
    for (const raw of ['nonsense', 'eitthvað', 'escalated', '', null, undefined]) {
      expect(normalizeEmailUrgency(raw)).toBeNull();
      expect(normalizeEmailStatus(raw)).toBeNull();
    }
  });
});

describe('a render never throws on a row already on disk', () => {
  it('gives every unrecognised value a renderable one', () => {
    for (const raw of ['medium', 'nonsense', '', null, undefined]) {
      expect(EMAIL_URGENCIES).toContain(displayEmailUrgency(raw));
      expect(EMAIL_STATUSES).toContain(displayEmailStatus(raw));
    }
  });

  it('reproduces the crash: the raw lookup is undefined where display is not', () => {
    // Without this assertion the test could go vacuous if the config map ever
    // grew a `medium` key. The point is that the map does NOT have one.
    const URGENCY_CONFIG: Record<string, { icon: unknown }> = {
      routine: { icon: null },
      action_required: { icon: 'Clock' },
      urgent: { icon: 'AlertTriangle' },
    };
    expect(URGENCY_CONFIG['medium']).toBeUndefined();
    expect(() => (URGENCY_CONFIG['medium'] as any).icon).toThrow(/icon/);
    expect(URGENCY_CONFIG[displayEmailUrgency('medium')]).toBeDefined();
  });

  it('files an unrecognised value as untriaged, never as done', () => {
    // The asymmetry the other registers settled on: losing a row off the board
    // is worse than showing one too many. `medium` is real correspondence
    // somebody has to answer, so it must not resolve itself.
    expect(displayEmailStatus('nonsense')).toBe('new');
    expect(isResolvedEmail('nonsense')).toBe(false);
    expect(isPendingEmail('nonsense')).toBe(true);
  });
});

describe('the predicates count the row the string compare dropped', () => {
  it('counts a `medium` email as actionable', () => {
    // `e.urgency === 'action_required' || e.urgency === 'urgent'` was written out
    // in the register page, the observation layer and the chain service. All
    // three scored this row as zero, so the loop never escalated it.
    expect(isActionableEmail('medium')).toBe(true);
    expect(isActionableEmail('high')).toBe(true);
    expect(isUrgentEmail('high')).toBe(true);
    expect(isActionableEmail('routine')).toBe(false);
  });

  it('treats an unrecognised urgency as routine, not as an error', () => {
    expect(isActionableEmail('nonsense')).toBe(false);
    expect(isUrgentEmail('nonsense')).toBe(false);
  });
});
