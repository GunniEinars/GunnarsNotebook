/**
 * A date inside a communication means THAT communication's date — never `now`.
 *
 * "We'll send it Thursday." in a message received Monday means that Monday's
 * Thursday; resolving against the clock turns a year-old message into a proposal
 * about this week, which is how a re-analysed backlog rewrites a programme with
 * stale dates. The app does the weekday arithmetic itself (`dates.ts`) and the
 * model only quotes the phrase, so every case here is arithmetic a model is
 * never allowed to do.
 *
 * The assertions are LITERAL iso strings, never a shape — this repo's rule for
 * date code. `toMatch(/^\d{4}-\d{2}-\d{2}$/)` would pass on the one date that
 * matters and on the one that is wrong, which is exactly the test that
 * green-lights a bug the user is staring at.
 */

import { describe, it, expect } from 'vitest';
import { resolveCommunicationDate } from '../lib/communications/dates';

/** Monday 21 September 2026, 10:00 local — every phrase below is read against this. */
const REF = new Date(2026, 8, 21, 10, 0, 0).getTime();

/** Saturday 5 September 2026 — the inside-the-tolerance half of `pickYear`. */
const REF_5_SEP = new Date(2026, 8, 5).getTime();

describe('a weekday resolves within the communication week, inclusive of its own day', () => {
  it("reads 'We'll send it Thursday.' as the coming Thursday", () => {
    const r = resolveCommunicationDate("We'll send it Thursday.", REF);
    expect(r?.iso).toBe('2026-09-24');
    expect(r?.precision).toBe('day');
  });

  it('reads a correction phrase on its own terms', () => {
    const r = resolveCommunicationDate('Correction — Friday.', REF);
    expect(r?.iso).toBe('2026-09-25');
    expect(r?.precision).toBe('day');
  });

  it('treats "on Monday" said on a Monday as that same day, not +7', () => {
    const r = resolveCommunicationDate('on Monday', REF);
    expect(r?.iso).toBe('2026-09-21');
    expect(r?.precision).toBe('day');
  });

  it('understands Icelandic weekday declensions', () => {
    expect(resolveCommunicationDate('á fimmtudag', REF)?.iso).toBe('2026-09-24');
    expect(resolveCommunicationDate('fyrir föstudaginn', REF)?.iso).toBe('2026-09-25');
  });

  it('never reads the English modal "may" as a date', () => {
    // "Thursday may be optimistic" is a real sentence shape, and a bare English
    // month name is only a date when a day number sits beside it.
    const r = resolveCommunicationDate('Thursday may be optimistic', REF);
    expect(r?.iso).toBe('2026-09-24');
    expect(r?.iso.startsWith('2026-05')).toBe(false);
  });
});

describe('an explicit date beats an approximation', () => {
  it('reads a day-and-month phrase', () => {
    expect(resolveCommunicationDate('25. september', REF)?.iso).toBe('2026-09-25');
  });

  it('reads an ISO date verbatim', () => {
    expect(resolveCommunicationDate('2026-10-02', REF)?.iso).toBe('2026-10-02');
  });

  it('reads dd.mm.yyyy day-first, as the app writes dates for humans', () => {
    expect(resolveCommunicationDate('02.10.2026', REF)?.iso).toBe('2026-10-02');
  });

  it('reads an English month-then-day phrase', () => {
    expect(resolveCommunicationDate('September 25', REF)?.iso).toBe('2026-09-25');
  });
});

describe('relative phrases resolve from the message, not from now', () => {
  it('resolves "tomorrow" in both languages', () => {
    expect(resolveCommunicationDate('á morgun', REF)?.iso).toBe('2026-09-22');
    expect(resolveCommunicationDate('tomorrow', REF)?.iso).toBe('2026-09-22');
  });

  it('resolves a day offset', () => {
    expect(resolveCommunicationDate('í 3 daga', REF)?.iso).toBe('2026-09-24');
  });
});

describe('an approximate phrase carries a precision the caller must respect', () => {
  it('marks "in early October" as month precision, never a delivery date', () => {
    const r = resolveCommunicationDate('in early October', REF);
    expect(r?.precision).toBe('month');
    expect(r?.iso.startsWith('2026-10')).toBe(true);
  });

  it('marks the Icelandic "í byrjun október" as month precision too', () => {
    const r = resolveCommunicationDate('í byrjun október', REF);
    expect(r?.precision).toBe('month');
    expect(r?.iso).toBe('2026-10-05');
  });

  it('marks "next week" as week precision', () => {
    const r = resolveCommunicationDate('next week', REF);
    expect(r?.precision).toBe('week');
    expect(r?.iso).toBe('2026-09-28');
  });
});

describe('a year-less date resolves to this year unless it has clearly passed', () => {
  it('moves to next year when the day is more than seven days behind', () => {
    expect(resolveCommunicationDate('3. september', REF)?.iso).toBe('2027-09-03');
  });

  it('stays in this year inside the seven-day tolerance', () => {
    expect(resolveCommunicationDate('3. september', REF_5_SEP)?.iso).toBe('2026-09-03');
  });
});

describe('no phrase resolved means NO date — the finding degrades to information', () => {
  it('returns null for empty or non-date text', () => {
    expect(resolveCommunicationDate('', REF)).toBeNull();
    expect(resolveCommunicationDate('no date here at all', REF)).toBeNull();
    expect(resolveCommunicationDate('Thank you for your email', REF)).toBeNull();
  });
});
