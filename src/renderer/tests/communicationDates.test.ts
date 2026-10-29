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
import {
  resolveCommunicationDate,
  resolveCommunicationDateCandidates,
} from '../lib/communications/dates';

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

describe('date candidates: a due date needs exactly one day', () => {
  it('returns one candidate for an explicit day', () => {
    const scan = resolveCommunicationDateCandidates('12.03.2026', REF);
    expect(scan.candidates.map((c) => c.iso)).toEqual(['2026-03-12']);
    expect(scan.ambiguous).toBe(false);
    expect(scan.range).toBeNull();
    expect(scan.monthOnly).toBe(false);
    expect(scan.candidates[0].referenceDependent).toBe(false);
  });

  it('flags two distinct days as ambiguous, in either language', () => {
    const english = resolveCommunicationDateCandidates(
      'Send it 12.03.2026 or 19.03.2026.',
      REF,
    );
    expect(new Set(english.candidates.map((c) => c.iso))).toEqual(
      new Set(['2026-03-12', '2026-03-19']),
    );
    expect(english.ambiguous).toBe(true);

    const icelandic = resolveCommunicationDateCandidates(
      'Þetta verður næsta föstudag eða mánudag.',
      REF,
    );
    expect(new Set(icelandic.candidates.map((c) => c.iso))).toEqual(
      new Set(['2026-09-25', '2026-09-21']),
    );
    expect(icelandic.ambiguous).toBe(true);
  });

  it('does not call the SAME day said twice ambiguous', () => {
    const scan = resolveCommunicationDateCandidates(
      'fyrir föstudaginn, það er föstudagur',
      REF,
    );
    expect(new Set(scan.candidates.map((c) => c.iso))).toEqual(new Set(['2026-09-25']));
    expect(scan.ambiguous).toBe(false);
  });

  it('reports an explicit range instead of choosing one endpoint', () => {
    // March is behind the September reference, so the existing year rule moves
    // the range forward — exactly as it already did for a lone year-less day.
    const icelandic = resolveCommunicationDateCandidates('12.–16. mars', REF);
    expect(icelandic.range).toEqual({ from: '2027-03-12', to: '2027-03-16' });
    expect(icelandic.ambiguous).toBe(true);

    const english = resolveCommunicationDateCandidates('12 March to 16 March', REF);
    expect(english.range).toEqual({ from: '2027-03-12', to: '2027-03-16' });
    expect(english.ambiguous).toBe(true);
  });

  it('reports month-only precision without pretending it is a day', () => {
    const scan = resolveCommunicationDateCandidates('í byrjun október', REF);
    expect(scan.monthOnly).toBe(true);
    expect(scan.ambiguous).toBe(false);
    expect(scan.candidates.every((c) => c.precision === 'month')).toBe(true);

    const week = resolveCommunicationDateCandidates('next week', REF);
    expect(week.monthOnly).toBe(true);
    expect(week.weekOnly).toBe(true);
    expect(week.candidates[0].precision).toBe('week');
  });

  it('uses Unicode scalar offsets, including astral characters', () => {
    const scan = resolveCommunicationDateCandidates('😀 12.03.2026', REF);
    expect(scan.candidates[0].offset).toBe(2);
    expect(scan.candidates[0].matched).toBe('12.03.2026');
  });

  it('marks a year-less day/month as reference-dependent and a full date as not', () => {
    const relative = resolveCommunicationDateCandidates('25. september', REF);
    expect(relative.candidates[0].referenceDependent).toBe(true);
    const absolute = resolveCommunicationDateCandidates('25. september 2026', REF);
    expect(absolute.candidates[0].referenceDependent).toBe(false);
    expect(absolute.candidates[0].iso).toBe('2026-09-25');
    const englishAbsolute = resolveCommunicationDateCandidates('September 25, 2026', REF);
    expect(englishAbsolute.candidates[0].referenceDependent).toBe(false);
    expect(englishAbsolute.candidates[0].iso).toBe('2026-09-25');
  });

  it('preserves the existing resolver as the first single-date answer', () => {
    // A projection fixture: the legacy callers keep their exact answers.
    const fixtures: Array<[string, string | null]> = [
      ["We'll send it Thursday.", '2026-09-24'],
      ['Correction — Friday.', '2026-09-25'],
      ['2026-10-02', '2026-10-02'],
      ['02.10.2026', '2026-10-02'],
      ['25. september', '2026-09-25'],
      ['September 25', '2026-09-25'],
      ['í 3 daga', '2026-09-24'],
    ];
    for (const [text, iso] of fixtures) {
      expect(resolveCommunicationDate(text, REF)?.iso ?? null).toBe(iso);
    }
  });
});

describe('D1 — one owner, strict calendar validation, no invented range', () => {
  it('rejects a date the calendar does not have instead of normalising it', () => {
    for (const text of ['2026-02-31', '31.04.2026', '29.02.2027', '30.02.2026']) {
      expect(resolveCommunicationDate(text, REF), text).toBeNull();
      const scan = resolveCommunicationDateCandidates(text, REF);
      expect(scan.candidates, text).toEqual([]);
      expect(scan.invalidDates.length, text).toBeGreaterThan(0);
    }
  });

  it('rejects month 13 and day 32 as date-shaped but invalid', () => {
    for (const text of ['13.13.2026', '32.01.2026']) {
      expect(resolveCommunicationDate(text, REF), text).toBeNull();
      expect(resolveCommunicationDateCandidates(text, REF).invalidDates.length, text).toBeGreaterThan(0);
    }
  });

  it('does not pick a different date when the text also contains an invalid one', () => {
    const text = 'deadline 2026-02-31, extension 2026-03-05';
    expect(resolveCommunicationDate(text, REF)).toBeNull();
    const scan = resolveCommunicationDateCandidates(text, REF);
    expect(scan.candidates.map((c) => c.iso)).toContain('2026-03-05');
    expect(scan.invalidDates.length).toBeGreaterThan(0);
  });

  it('accepts a real leap day', () => {
    expect(resolveCommunicationDate('29.02.2028', REF)?.iso).toBe('2028-02-29');
    expect(resolveCommunicationDateCandidates('29.02.2028', REF).candidates[0].iso).toBe(
      '2028-02-29',
    );
  });

  it('reads a four-digit year after an English month-and-day phrase', () => {
    expect(resolveCommunicationDate('March 12, 2027', REF)?.iso).toBe('2027-03-12');
    expect(resolveCommunicationDate('September 25, 2027', REF)?.iso).toBe('2027-09-25');
  });

  it('does not turn a year after a dash into a range endpoint', () => {
    const scan = resolveCommunicationDateCandidates('12. mars - 2026', REF);
    expect(scan.range).toBeNull();
    expect(scan.ambiguous).toBe(false);
    expect(scan.candidates.map((c) => c.iso)).toContain('2026-03-12');
    expect(resolveCommunicationDate('12. mars - 2026', REF)?.iso).toBe('2026-03-12');
  });

  it('still reads a genuine range as a range', () => {
    expect(resolveCommunicationDateCandidates('12.–16. mars', REF).range).toEqual({
      from: '2027-03-12',
      to: '2027-03-16',
    });
    expect(resolveCommunicationDateCandidates('12 March to 16 March', REF).range).toEqual({
      from: '2027-03-12',
      to: '2027-03-16',
    });
  });
});
