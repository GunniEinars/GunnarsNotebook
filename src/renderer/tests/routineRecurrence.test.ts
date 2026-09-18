/**
 * ATLAS_EVOLUTION_PLAN.md Delivery 2 — deterministic recurrence tests.
 * Pure, no IPC — every case is reproducible from its inputs alone.
 */
import { describe, it, expect } from 'vitest';
import {
  nextOccurrence,
  describeRecurrence,
  validateRecurrenceArgs,
  type RoutineRecurrenceRule,
} from '../lib/autonomousAgent/routineRecurrence';

/** Local-time constructor so the test's intent is readable, not epoch-ms noise. */
function local(y: number, m: number, d: number, h = 0, min = 0): number {
  return new Date(y, m - 1, d, h, min, 0, 0).getTime();
}

describe('nextOccurrence — daily', () => {
  it('before the fire time today rolls to today at the fire time', () => {
    const rule: RoutineRecurrenceRule = { type: 'daily', hour: 8, minute: 0 };
    const from = local(2026, 9, 21, 6, 0); // Monday 06:00
    expect(nextOccurrence(rule, from)).toBe(local(2026, 9, 21, 8, 0));
  });

  it('after the fire time today rolls to tomorrow', () => {
    const rule: RoutineRecurrenceRule = { type: 'daily', hour: 8, minute: 0 };
    const from = local(2026, 9, 21, 9, 0); // Monday 09:00, past 08:00
    expect(nextOccurrence(rule, from)).toBe(local(2026, 9, 22, 8, 0));
  });

  it('exactly AT the fire time is not the next occurrence — it is due now, not later', () => {
    const rule: RoutineRecurrenceRule = { type: 'daily', hour: 8, minute: 0 };
    const from = local(2026, 9, 21, 8, 0);
    expect(nextOccurrence(rule, from)).toBe(local(2026, 9, 22, 8, 0));
  });
});

describe('nextOccurrence — weekdays (Mon-Fri)', () => {
  it('Friday evening rolls to Monday, skipping the weekend', () => {
    const rule: RoutineRecurrenceRule = { type: 'weekdays', hour: 8, minute: 0 };
    const from = local(2026, 9, 18, 18, 0); // Friday 18:00
    const next = new Date(nextOccurrence(rule, from));
    expect(next.getDay()).toBe(1); // Monday
    expect(next.getTime()).toBe(local(2026, 9, 21, 8, 0));
  });

  it('Saturday still rolls forward to Monday, not Sunday', () => {
    const rule: RoutineRecurrenceRule = { type: 'weekdays', hour: 8, minute: 0 };
    const from = local(2026, 9, 19, 12, 0); // Saturday
    expect(new Date(nextOccurrence(rule, from)).getDay()).toBe(1);
  });

  it('mid-week rolls to the very next day', () => {
    const rule: RoutineRecurrenceRule = { type: 'weekdays', hour: 8, minute: 0 };
    const from = local(2026, 9, 22, 20, 0); // Tuesday evening
    expect(nextOccurrence(rule, from)).toBe(local(2026, 9, 23, 8, 0)); // Wednesday
  });
});

describe('nextOccurrence — weekly on a selected weekday', () => {
  it('today is the target weekday but the time already passed — rolls a full week, not one day', () => {
    const rule: RoutineRecurrenceRule = { type: 'weekly', weekday: 1, hour: 8, minute: 0 }; // Monday
    const from = local(2026, 9, 21, 9, 0); // Monday 09:00, past 08:00
    const next = new Date(nextOccurrence(rule, from));
    expect(next.getDay()).toBe(1);
    expect(next.getTime()).toBe(local(2026, 9, 28, 8, 0));
  });

  it('today is the target weekday and the time has not passed yet — fires today', () => {
    const rule: RoutineRecurrenceRule = { type: 'weekly', weekday: 1, hour: 8, minute: 0 };
    const from = local(2026, 9, 21, 6, 0); // Monday 06:00
    expect(nextOccurrence(rule, from)).toBe(local(2026, 9, 21, 8, 0));
  });

  it('a different weekday advances to the correct upcoming day', () => {
    const rule: RoutineRecurrenceRule = { type: 'weekly', weekday: 5, hour: 8, minute: 0 }; // Friday
    const from = local(2026, 9, 21, 6, 0); // Monday
    const next = new Date(nextOccurrence(rule, from));
    expect(next.getDay()).toBe(5);
    expect(next.getTime()).toBe(local(2026, 9, 25, 8, 0));
  });
});

describe('nextOccurrence — interval (every N days)', () => {
  it('advances exactly N days from the reference point once due', () => {
    const rule: RoutineRecurrenceRule = { type: 'interval', days: 3, hour: 8, minute: 0 };
    const from = local(2026, 9, 21, 9, 0);
    expect(nextOccurrence(rule, from)).toBe(local(2026, 9, 24, 8, 0));
  });

  it('non-integer/out-of-range days are clamped defensively (validation should have refused earlier)', () => {
    const rule: RoutineRecurrenceRule = { type: 'interval', days: 9999, hour: 8, minute: 0 };
    const from = local(2026, 9, 21, 9, 0);
    // Clamped to the module's own MAX rather than producing a multi-year gap.
    const next = new Date(nextOccurrence(rule, from));
    const days = Math.round((next.getTime() - local(2026, 9, 21, 8, 0)) / 86_400_000);
    expect(days).toBeLessThanOrEqual(90);
  });
});

describe('nextOccurrence — missed occurrences self-heal (§10)', () => {
  it('a daily routine unattended for 14 days lands on the NEXT future slot, not a 14-occurrence backlog', () => {
    const rule: RoutineRecurrenceRule = { type: 'daily', hour: 8, minute: 0 };
    const staleFireAt = local(2026, 9, 7, 8, 0); // what the DB still says — 14 days stale
    const now = local(2026, 9, 21, 10, 0); // the app only just reopened
    // Computed from NOW, never from the stale fire_at.
    const next = nextOccurrence(rule, now);
    expect(next).toBe(local(2026, 9, 22, 8, 0));
    expect(next).toBeGreaterThan(staleFireAt);
  });

  it('a weekly Monday routine unattended for a month still lands on the very next Monday from now', () => {
    const rule: RoutineRecurrenceRule = { type: 'weekly', weekday: 1, hour: 8, minute: 0 };
    const now = local(2026, 10, 5, 10, 0); // a Monday, well past several missed occurrences
    const next = new Date(nextOccurrence(rule, now));
    expect(next.getDay()).toBe(1);
    expect(next.getTime()).toBe(local(2026, 10, 12, 8, 0));
  });
});

describe('nextOccurrence — non-vacuous: a buggy "always return the same day" implementation would be caught', () => {
  it('two successive calls, feeding each result back in, strictly advance', () => {
    const rule: RoutineRecurrenceRule = { type: 'daily', hour: 8, minute: 0 };
    const first = nextOccurrence(rule, local(2026, 9, 21, 6, 0));
    const second = nextOccurrence(rule, first);
    expect(second).toBeGreaterThan(first);
    // A defective implementation that always returns "today at 08:00"
    // regardless of `afterMs` would fail this — second === first.
  });
});

describe('describeRecurrence', () => {
  it('renders each rule type in plain language', () => {
    expect(describeRecurrence({ type: 'daily', hour: 8, minute: 0 })).toBe('every day at 08:00');
    expect(describeRecurrence({ type: 'weekdays', hour: 8, minute: 30 })).toBe('every weekday at 08:30');
    expect(describeRecurrence({ type: 'weekly', weekday: 1, hour: 8, minute: 0 })).toBe('every Monday at 08:00');
    expect(describeRecurrence({ type: 'weekly', weekday: 5, hour: 14, minute: 0 })).toBe('every Friday at 14:00');
    expect(describeRecurrence({ type: 'interval', days: 3, hour: 9, minute: 0 })).toBe('every 3 days at 09:00');
  });
});

describe('validateRecurrenceArgs', () => {
  it('no recurrenceType at all — a plain deferred intent, not an error', () => {
    const out = validateRecurrenceArgs({});
    expect(out.ok).toBe(true);
    expect((out as any).rule).toBeNull();
  });

  it('a valid daily rule validates with sensible defaults', () => {
    const out = validateRecurrenceArgs({ recurrenceType: 'daily', recurrenceHour: 8 });
    expect(out).toEqual({ ok: true, rule: { type: 'daily', hour: 8, minute: 0 } });
  });

  it('a valid weekly rule requires and validates recurrenceWeekday', () => {
    const out = validateRecurrenceArgs({ recurrenceType: 'weekly', recurrenceWeekday: 1, recurrenceHour: 8 });
    expect(out).toEqual({ ok: true, rule: { type: 'weekly', weekday: 1, hour: 8, minute: 0 } });
  });

  it('weekly with no weekday is refused, not defaulted to Sunday', () => {
    const out = validateRecurrenceArgs({ recurrenceType: 'weekly', recurrenceHour: 8 });
    expect(out.ok).toBe(false);
    expect((out as any).error).toMatch(/recurrenceWeekday/);
  });

  it('an out-of-range hour is refused, never clamped into something unrequested', () => {
    const out = validateRecurrenceArgs({ recurrenceType: 'daily', recurrenceHour: 25 });
    expect(out.ok).toBe(false);
    expect((out as any).error).toMatch(/recurrenceHour/);
  });

  it('an unrecognised recurrenceType is refused, not silently ignored', () => {
    const out = validateRecurrenceArgs({ recurrenceType: 'monthly' });
    expect(out.ok).toBe(false);
    expect((out as any).error).toMatch(/recurrenceType/);
  });

  it('interval requires recurrenceIntervalDays in range', () => {
    expect(validateRecurrenceArgs({ recurrenceType: 'interval', recurrenceIntervalDays: 3 }).ok).toBe(true);
    const bad = validateRecurrenceArgs({ recurrenceType: 'interval', recurrenceIntervalDays: 0 });
    expect(bad.ok).toBe(false);
  });
});
