/**
 * A numeric settings field must be typeable.
 *
 * `NumericField` was a controlled input that propagated a keystroke only when
 * the value was ALREADY within range:
 *
 *     const n = parseInt(e.target.value, 10);
 *     if (!isNaN(n) && n >= min && n <= max) onChange(n);
 *
 * To type any multi-digit number you must pass through a shorter prefix, and
 * that prefix is below the minimum — so it is rejected and the box snaps back
 * before you can finish. Seven of the ten numeric settings on the AI page could
 * not be edited at all:
 *
 *     Chat max output        min 128  -> "1" rejected, unusable
 *     Deep analysis output   min 256  -> unusable
 *     Tool max output        min  64  -> unusable
 *     Actions per day        min  10  -> unusable   <- the one that got noticed
 *     Compress after         min   6  -> "12" impossible
 *     Keep recent            min   2  -> "10" impossible
 *
 * This exercises the commit rule directly rather than through the DOM: the bug
 * was never in React, it was in the decision about WHEN a keystroke counts.
 */

import { describe, it, expect } from 'vitest';

/**
 * The old rule, kept so the regression is visible rather than described.
 * Returns the value that would be committed, or null for "swallowed".
 */
function oldCommit(raw: string, min: number, max: number): number | null {
  const n = parseInt(raw, 10);
  if (!isNaN(n) && n >= min && n <= max) return n;
  return null;
}

/** The rule now: commit live when valid, and clamp whatever is left on blur. */
function liveCommit(raw: string, value: number, min: number, max: number): number | null {
  const n = parseInt(raw, 10);
  if (!isNaN(n) && n >= min && n <= max && n !== value) return n;
  return null;
}
function blurCommit(raw: string, value: number, min: number, max: number): number {
  const n = parseInt(raw, 10);
  if (isNaN(n)) return value; // nothing usable typed — keep the old value
  return Math.min(max, Math.max(min, n));
}

/** Type a value one character at a time, as a person does. */
function typeIt(
  target: string,
  start: number,
  min: number,
  max: number
): { committed: number; sawSnapBack: boolean } {
  let value = start;
  let text = '';
  let sawSnapBack = false;

  for (const ch of target) {
    text += ch;
    const live = liveCommit(text, value, min, max);
    if (live !== null) value = live;
    // The old field re-rendered from `value`, so an uncommitted keystroke was
    // visually discarded — the "snap back" the user sees.
    if (oldCommit(text, min, max) === null) sawSnapBack = true;
  }
  return { committed: blurCommit(text, value, min, max), sawSnapBack };
}

describe('the fields that could not be edited', () => {
  const cases: Array<[string, number, number, number, string, number]> = [
    // label,                  min, max,   start, typed, expected
    ['Actions per day', 10, 100, 50, '20', 20],
    ['Chat max output', 128, 8000, 2000, '4000', 4000],
    ['Deep analysis max output', 256, 8000, 3000, '1500', 1500],
    ['Tool max output', 64, 2000, 350, '500', 500],
    ['Compress after (messages)', 6, 50, 8, '12', 12],
    ['Keep recent (messages)', 2, 20, 4, '10', 10],
  ];

  for (const [label, min, max, start, typed, expected] of cases) {
    it(`lets you type ${typed} into "${label}" (min ${min})`, () => {
      const { committed, sawSnapBack } = typeIt(typed, start, min, max);
      expect(committed).toBe(expected);
      // Proves the old rule really did block this, so the test is not vacuous.
      expect(sawSnapBack).toBe(true);
    });
  }
});

describe('what must still hold', () => {
  it('commits a straight-through valid value as you type', () => {
    expect(liveCommit('5', 2, 1, 10)).toBe(5);
  });

  it('clamps above the maximum rather than writing it', () => {
    expect(blurCommit('9999', 50, 10, 100)).toBe(100);
  });

  it('clamps below the minimum rather than writing it', () => {
    expect(blurCommit('1', 50, 10, 100)).toBe(10);
  });

  it('keeps the previous value when the box is left empty', () => {
    // Never write NaN into settings.
    expect(blurCommit('', 50, 10, 100)).toBe(50);
    expect(blurCommit('abc', 50, 10, 100)).toBe(50);
  });

  it('does not fire onChange when the value did not change', () => {
    expect(liveCommit('50', 50, 10, 100)).toBeNull();
  });

  it('handles a value that is valid at every prefix', () => {
    // "Actions per hour" min 1: 1 then 10 are both valid, so it always worked —
    // which is why only the per-DAY field got reported.
    const { committed } = typeIt('10', 2, 1, 10);
    expect(committed).toBe(10);
  });
});
