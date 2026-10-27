/**
 * The ONE date-only deadline rule.
 *
 * The date pickers store a chosen day at local midnight. A deadline on that day
 * is due for the whole day. The independent B2 review found tasks and meeting
 * action items disagreeing about that; this pins the shared helper and the
 * register predicates that now use it.
 */
import { describe, expect, it } from 'vitest';
import { deadlineEndMs, isDateOnlyTimestamp, isPastDeadline } from '../lib/dateOnly';
import { isOverdueDeliverable } from '../lib/registerStatus';
import { isOverdueRfi } from '../lib/rfiStatus';
import { isOverdueTask } from '../lib/taskStatus';

const MIDNIGHT = new Date(2026, 9, 25, 0, 0, 0, 0).getTime();
const AFTER_MIDNIGHT = new Date(2026, 9, 25, 0, 1, 0, 0).getTime();
const END_OF_DAY = new Date(2026, 9, 25, 23, 59, 59, 999).getTime();
const NEXT_MIDNIGHT = new Date(2026, 9, 26, 0, 0, 0, 0).getTime();
const WITH_TIME = new Date(2026, 9, 25, 9, 0, 0, 0).getTime();

describe('date-only detection and deadline end', () => {
  it('recognises exact local midnight only', () => {
    expect(isDateOnlyTimestamp(MIDNIGHT)).toBe(true);
    expect(isDateOnlyTimestamp(WITH_TIME)).toBe(false);
    expect(isDateOnlyTimestamp(AFTER_MIDNIGHT)).toBe(false);
    expect(isDateOnlyTimestamp(Number.NaN)).toBe(false);
  });

  it('extends a date-only value to the end of its local day', () => {
    expect(deadlineEndMs(MIDNIGHT)).toBe(END_OF_DAY);
    expect(deadlineEndMs(WITH_TIME)).toBe(WITH_TIME);
    expect(Number.isNaN(deadlineEndMs(Number.NaN))).toBe(true);
  });

  it('is not past during its own day, and is past at the next local midnight', () => {
    expect(isPastDeadline(MIDNIGHT, AFTER_MIDNIGHT)).toBe(false);
    expect(isPastDeadline(MIDNIGHT, END_OF_DAY)).toBe(false);
    expect(isPastDeadline(MIDNIGHT, NEXT_MIDNIGHT)).toBe(true);
    expect(isPastDeadline(WITH_TIME, new Date(2026, 9, 25, 9, 0, 1).getTime())).toBe(true);
  });
});

describe('the register predicates use the shared rule', () => {
  it('task due today is not overdue at 00:01', () => {
    expect(isOverdueTask({ status: 'todo', dueDate: MIDNIGHT }, AFTER_MIDNIGHT)).toBe(false);
    expect(isOverdueTask({ status: 'todo', dueDate: MIDNIGHT }, NEXT_MIDNIGHT)).toBe(true);
  });

  it('deliverable due today is not overdue at 00:01', () => {
    expect(
      isOverdueDeliverable({ status: 'in_progress', plannedDue: MIDNIGHT }, AFTER_MIDNIGHT)
    ).toBe(false);
    expect(
      isOverdueDeliverable({ status: 'in_progress', plannedDue: MIDNIGHT }, NEXT_MIDNIGHT)
    ).toBe(true);
  });

  it('RFI response due today is not overdue at 00:01', () => {
    expect(
      isOverdueRfi({ status: 'submitted', responseDue: MIDNIGHT }, AFTER_MIDNIGHT)
    ).toBe(false);
    expect(
      isOverdueRfi({ status: 'submitted', responseDue: MIDNIGHT }, NEXT_MIDNIGHT)
    ).toBe(true);
  });

  it('a delivered/approved deliverable is terminal, never overdue', () => {
    expect(
      isOverdueDeliverable({ status: 'delivered', plannedDue: MIDNIGHT }, NEXT_MIDNIGHT)
    ).toBe(false);
    expect(
      isOverdueDeliverable({ status: 'approved', plannedDue: MIDNIGHT }, NEXT_MIDNIGHT)
    ).toBe(false);
  });
});
