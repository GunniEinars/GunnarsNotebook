/**
 * Meeting-minutes PASTE analysis — the contract of the ONE pure module.
 *
 * Reconstructed failure: minutes created by Paste for a 6 October occurrence of
 * a recurring meeting did not match the selected Calendar meeting. These tests
 * pin the rules that make that impossible and that turn an unusable model reply
 * into a visible retry rather than a silently empty form.
 *
 * None of these make a provider call: the model reply is a string, and every
 * decision about what it means is made here.
 */

import { describe, it, expect } from 'vitest';
import {
  buildMeetingExtractionPrompt,
  interpretMeetingExtraction,
  applyEventContext,
  parseJsonObject,
  parseExtractionObject,
  describeExtractionFailure,
  detectTruncation,
  type MeetingEventContext,
} from '../lib/meetingMinutesAnalysis';
import { occurrenceKey } from '../lib/eventEditability';
import { coerceMeeting } from '../components/meetings/meetingMinutesTypes';

// ── Representative synthetic Icelandic source & a plausible model reply ───────

const SOURCE_6OCT = `Fundargerð — Hönnunarfundur
Verkefni: Menningarhúsið í Skagafirði (24123)
Fundur nr. 002 — 6. október 2026, kl. 09:00–10:00, Verkís

1. Burðarveggur við anddyri
Rafteikning A-101 liggur fyrir. Samþykkt að steypa eftir að járnbending hefur verið staðfest.
Verkefni: Jón Jónsson staðfestir járnbendingu fyrir 1. nóvember 2026.

2. Loftræsing í kjallara
Framkvæmdastjóri óskaði eftir samræmingu við M-hús. Óútkljáð: staðsetning ræsa.

3. Við samþykktum á fundi 29. september 2026 að halda áfram með burðarvegg.
Næsti fundur: 20. október 2026.`;

/** A reply that deliberately carries the WRONG identity — as a model reading a
 *  source that quotes the previous meeting might return. */
const MODEL_REPLY_WRONG_IDENTITY = JSON.stringify({
  projectNo: '99999',
  projectName: 'Annað verkefni',
  meetingTitle: 'Fyrri fundur',
  date: '2026-09-29',
  items: [
    {
      itemNo: '1',
      topic: 'Burðarveggur við anddyri',
      content: 'Rafteikning A-101 liggur fyrir.\nSamþykkt að steypa eftir staðfestingu járnbendingar.',
      actionBy: 'Jón Jónsson',
      dateRequired: '2026-11-01',
    },
    { itemNo: '2', topic: 'Loftræsing í kjallara', content: 'Óútkljáð: staðsetning ræsa.', actionBy: '', dateRequired: '' },
  ],
  attendees: [{ name: 'Jón Jónsson', company: 'Verkís', present: true }],
  nextMeeting: '2026-10-20',
});

const ctx29: MeetingEventContext = {
  title: 'Hönnunarfundur',
  date: '2026-09-29',
  projectName: 'Menningarhúsið í Skagafirði',
  projectNo: '24123',
  sourceEventId: 'ev-29',
};

const ctx6oct: MeetingEventContext = {
  title: 'Hönnunarfundur',
  date: '2026-10-06',
  projectName: 'Menningarhúsið í Skagafirði',
  projectNo: '24123',
  sourceEventId: 'series-1#2026-10-06',
};

function ok(result: ReturnType<typeof interpretMeetingExtraction>) {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`);
  return result.data;
}

// ── A — the previously successful case ───────────────────────────────────────

describe('A — a normal stored meeting produces correctly linked minutes', () => {
  it('keeps the 29 September identity and the extracted content', () => {
    const data = ok(interpretMeetingExtraction(MODEL_REPLY_WRONG_IDENTITY, { ctx: ctx29, language: 'is' }));
    expect(data.date).toBe('2026-09-29');
    expect(data.sourceEventId).toBe('ev-29');
    expect(data.meetingTitle).toBe('Hönnunarfundur');
    expect(data.items[0].topic).toBe('Burðarveggur við anddyri');
    expect(data.attendees.map((a) => a.name)).toEqual(['Jón Jónsson']);
  });
});

// ── B — the reported failure date ────────────────────────────────────────────

describe('B — the 6 October meeting keeps its selected Calendar identity', () => {
  it('the extracted date, title, project and meeting number cannot override the event', () => {
    const data = ok(interpretMeetingExtraction(MODEL_REPLY_WRONG_IDENTITY, { ctx: ctx6oct, language: 'is' }));
    // The model said 2026-09-29 / "Fyrri fundur" / project 99999. The SELECTED
    // meeting wins on every identity field.
    expect(data.date).toBe('2026-10-06');
    expect(data.meetingTitle).toBe('Hönnunarfundur');
    expect(data.projectName).toBe('Menningarhúsið í Skagafirði');
    expect(data.projectNo).toBe('24123');
    expect(data.sourceEventId).toBe('series-1#2026-10-06');
  });

  it('the draft is linked to the exact event when saved (sourceEventId survives the paste path)', () => {
    // The bug: the paste path dropped `sourceEventId`, so pasted minutes were
    // only ever a same-day guess. It must be present on the draft that is saved.
    const data = ok(interpretMeetingExtraction(MODEL_REPLY_WRONG_IDENTITY, { ctx: ctx6oct, language: 'is' }));
    expect(data.sourceEventId).toBe('series-1#2026-10-06');
  });
});

// ── C — recurring occurrence ─────────────────────────────────────────────────

describe('C — a virtual recurring occurrence keeps a stable identity', () => {
  it('uses the stable occurrence key, never the -recur-<n> display id', () => {
    const occurrence = { id: 'series-1-recur-3', startDate: Date.UTC(2026, 9, 6, 9, 0, 0) } as any;
    const key = occurrenceKey(occurrence);
    expect(key).toBe('series-1#2026-10-06');
    expect(key).not.toContain('-recur-');

    const data = ok(interpretMeetingExtraction(MODEL_REPLY_WRONG_IDENTITY, {
      ctx: { ...ctx6oct, sourceEventId: key },
      language: 'is',
    }));
    expect(data.sourceEventId).toBe('series-1#2026-10-06');
  });

  it('the same occurrence stays linked after the series is re-expanded with a different index', () => {
    const before = occurrenceKey({ id: 'series-1-recur-0', startDate: Date.UTC(2026, 9, 6) } as any);
    const after = occurrenceKey({ id: 'series-1-recur-9', startDate: Date.UTC(2026, 9, 6) } as any);
    expect(after).toBe(before);
  });
});

// ── D — mixed dates ──────────────────────────────────────────────────────────

describe('D — dates inside the discussion never replace the selected meeting date', () => {
  it('keeps the meeting date while preserving deadlines and future milestones', () => {
    const data = ok(interpretMeetingExtraction(MODEL_REPLY_WRONG_IDENTITY, { ctx: ctx6oct, language: 'is' }));
    // The meeting being documented is 6 October.
    expect(data.date).toBe('2026-10-06');
    // A deadline mentioned in the discussion is NOT the meeting date.
    expect(data.items[0].dateRequired).toBe('2026-11-01');
    // The next-meeting date is preserved verbatim, not folded into the header.
    expect(data.nextMeeting).toBe('2026-10-20');
    // Nothing swapped the meeting date for the referenced previous meeting.
    expect(data.items.every((i) => i.dateRequired !== '2026-10-06')).toBe(true);
  });
});

// ── E — Icelandic technical text ─────────────────────────────────────────────

describe('E — Icelandic engineering text keeps its meaning', () => {
  const reply = JSON.stringify({
    items: [{
      itemNo: '1',
      topic: 'Raflagnir - RAF',
      content: 'Teikning A-101 og skjal S-204 lagt fram.\nSamþykkt að framkvæma steypu.',
      actionBy: 'Rafverktaki',
      dateRequired: '2026-11-15',
    }],
    attendees: [{ name: 'Jón Jónsson', company: 'Verkís', present: true }],
  });

  it('retains agenda headings, decisions, owners, deadlines and references', () => {
    const data = ok(interpretMeetingExtraction(reply, { ctx: ctx6oct, language: 'is' }));
    const item = data.items[0];
    expect(item.topic).toBe('Raflagnir - RAF');
    expect(item.content).toContain('Teikning A-101');
    expect(item.content).toContain('skjal S-204');
    expect(item.content).toContain('Samþykkt að framkvæma steypu.');
    expect(item.actionBy).toBe('Rafverktaki');
    expect(item.dateRequired).toBe('2026-11-15');
    expect(data.attendees[0].name).toBe('Jón Jónsson');
  });
});

// ── F — incomplete source: never fabricate ───────────────────────────────────

describe('F — an incomplete extraction is refused, not filled in', () => {
  it('valid JSON with no agenda items and no attendees is reported as no_content', () => {
    const r = interpretMeetingExtraction(JSON.stringify({ meetingTitle: 'X', date: '2026-10-06' }), {
      ctx: ctx6oct,
      language: 'is',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('no_content');
  });

  it('the calendar context is never used to invent agenda items', () => {
    // Meeting context supplies identity, not content: with no extracted items the
    // result is a failure even though the event has a title and attendees.
    const r = interpretMeetingExtraction(JSON.stringify({ items: [], attendees: [] }), {
      ctx: { ...ctx6oct, attendees: ['Jón', 'Anna'] },
      language: 'is',
    });
    expect(r.ok).toBe(false);
  });
});

// ── G — parser failure is visible, never a silent empty form ─────────────────

describe('G — an unusable reply is a reported failure, not an empty draft', () => {
  it('a truncated reply is malformed_json', () => {
    const r = interpretMeetingExtraction('{"items":[{"topic":"A"', { ctx: ctx6oct });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('malformed_json');
  });

  it('a reply with no JSON object at all is malformed_json', () => {
    const r = interpretMeetingExtraction('Ég get ekki lesið þetta.', { ctx: ctx6oct });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('malformed_json');
  });

  it('an empty reply is empty_response', () => {
    const r = interpretMeetingExtraction('   ', { ctx: ctx6oct });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('empty_response');
  });

  it('each failure has a truthful, actionable message in both languages', () => {
    for (const code of ['empty_response', 'malformed_json', 'truncated', 'no_content'] as const) {
      expect(describeExtractionFailure(code, 'is').length).toBeGreaterThan(0);
      expect(describeExtractionFailure(code, 'en').length).toBeGreaterThan(0);
      expect(describeExtractionFailure(code, 'is')).not.toBe(describeExtractionFailure(code, 'en'));
    }
  });
});

// ── I — the meeting NUMBER is never inherited from a quoted meeting ──────────

describe('I — a reference to a previous meeting cannot become the current meeting number', () => {
  // A reply that names the PREVIOUS meeting's number (002), exactly as a model
  // reading "… á fundi 29. september … fundur nr. 002" could return.
  const replyQuotingPreviousNumber = JSON.stringify({
    meetingNo: '002',
    meetingTitle: 'Hönnunarfundur',
    date: '2026-09-29',
    items: [{ itemNo: '1', topic: 'Burðarveggur', content: 'Samþykkt að steypa.' }],
    attendees: [{ name: 'Jón Jónsson' }],
  });

  it('an extracted number with no authoritative event number is flagged UNVERIFIED', () => {
    const data = ok(interpretMeetingExtraction(replyQuotingPreviousNumber, { ctx: ctx6oct, language: 'is' }));
    // The number is KEPT (the user can see and correct it) but is never trusted.
    expect(data.meetingNo).toBe('002');
    expect(data.meetingNoUnverified).toBe(true);
    // The identity that IS authoritative still wins.
    expect(data.date).toBe('2026-10-06');
    expect(data.sourceEventId).toBe('series-1#2026-10-06');
  });

  it('an authoritative event number wins and is marked verified', () => {
    const data = ok(interpretMeetingExtraction(replyQuotingPreviousNumber, {
      ctx: { ...ctx6oct, meetingNo: '003' },
      language: 'is',
    }));
    expect(data.meetingNo).toBe('003');
    expect(data.meetingNoUnverified).toBe(false);
  });

  it('an absent number is left empty — no numbering sequence is invented', () => {
    const reply = JSON.stringify({ items: [{ topic: 'A', content: 'b' }], attendees: [{ name: 'J' }] });
    const data = ok(interpretMeetingExtraction(reply, { ctx: ctx6oct, language: 'is' }));
    expect(data.meetingNo).toBe('');
    expect(data.meetingNoUnverified).toBe(false);
  });

  it('the extraction prompt forbids carrying a previous meeting number forward', () => {
    const p = buildMeetingExtractionPrompt(SOURCE_6OCT, 'is');
    expect(p).toContain('MEETING NUMBER RULE');
    expect(p).toMatch(/Do NOT continue a numbering sequence/i);
  });
});

// ── J — a truncated reply is refused, never a partial draft ──────────────────

describe('J — a reply cut off at the output budget is a failure, not a draft', () => {
  const completeButFlagged = JSON.stringify({
    meetingNo: '003',
    items: [{ itemNo: '1', topic: 'Burðarveggur', content: 'Samþykkt.' }],
    attendees: [{ name: 'Jón' }],
  });

  it('an explicit truncation flag fails EVEN when the JSON happens to parse', () => {
    const r = interpretMeetingExtraction(completeButFlagged, { ctx: ctx6oct, language: 'is', truncated: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('truncated');
  });

  it('detectTruncation reads the provider finish reason, the budget and the structure', () => {
    // Provider finish reasons that mean "output budget exhausted".
    expect(detectTruncation({ finishReason: 'length' })).toBe(true);
    expect(detectTruncation({ finishReason: 'MAX_TOKENS' })).toBe(true);
    expect(detectTruncation({ finishReason: 'stop' })).toBe(false);
    // Equivalent metadata: the completion used the whole budget.
    expect(detectTruncation({ completionTokens: 8192, maxTokens: 8192 })).toBe(true);
    expect(detectTruncation({ completionTokens: 100, maxTokens: 8192 })).toBe(false);
    // Structural fallback for a provider that exposes no finish reason at all.
    expect(detectTruncation({ raw: '{"items":[{"topic":"A"' })).toBe(true);
    expect(detectTruncation({ raw: '{"items":[{"topic":"A"}]}' })).toBe(false);
    // Nothing reported is never a manufactured failure.
    expect(detectTruncation(undefined)).toBe(false);
    expect(detectTruncation({})).toBe(false);
  });

  it('a truncated reply is not saved as a completed draft (the caller keeps the text)', () => {
    // The reply is deliberately parsed-able: the point is that the flag alone is
    // sufficient to refuse it, so a provider that truncates but happens to close
    // the JSON cannot slip a partial extraction through.
    const r = interpretMeetingExtraction(completeButFlagged, { ctx: ctx6oct, language: 'is', truncated: true });
    expect(r.ok).toBe(false);
  });
});

// ── H — preservation ─────────────────────────────────────────────────────────

describe('H — applying context preserves extracted content and mutates nothing', () => {
  it('does not mutate the input draft', () => {
    const base = coerceMeeting({
      meetingTitle: 'Frá textanum',
      date: '2026-09-29',
      projectName: 'Texti',
      items: [{ id: 'i-1', itemNo: '1', topic: 'X', content: 'Y', actionBy: '', dateRequired: '', isNew: true }],
      files: [],
    });
    const snapshot = JSON.parse(JSON.stringify(base));
    const out = applyEventContext(base, ctx6oct);
    expect(base).toEqual(snapshot); // untouched
    expect(out.meetingTitle).toBe('Hönnunarfundur');
    expect(out.date).toBe('2026-10-06');
    // Content is identical, not regenerated.
    expect(out.items).toEqual(base.items);
  });

  it('preserves attached files across interpretation', () => {
    const reply = JSON.stringify({
      items: [{ topic: 'X', content: 'Y' }],
      files: [{ id: 'f-1', name: 'g.pdf', storedPath: 'C:/x/g.pdf' }],
    });
    const data = ok(interpretMeetingExtraction(reply, { ctx: ctx6oct, language: 'is' }));
    expect(data.files).toHaveLength(1);
    expect(data.files?.[0].storedPath).toBe('C:/x/g.pdf');
  });

  it('leaves an unrelated record untouched by the pure functions', () => {
    const other = coerceMeeting({ meetingTitle: 'Annar fundur', date: '2026-01-01', items: [] });
    interpretMeetingExtraction(MODEL_REPLY_WRONG_IDENTITY, { ctx: ctx6oct, language: 'is' });
    expect(other.meetingTitle).toBe('Annar fundur');
    expect(other.date).toBe('2026-01-01');
  });
});

// ── Parsing envelope + the tolerant path ─────────────────────────────────────

describe('parsing envelope', () => {
  it('strips a think block and a JSON code fence', () => {
    const raw = '<think>hmm</think>\n```json\n{"items":[{"topic":"A"}],"attendees":[{"name":"J"}]}\n```';
    const r = interpretMeetingExtraction(raw, { ctx: ctx6oct, language: 'is' });
    expect(r.ok).toBe(true);
  });

  it('the tolerant object parser still returns {} on garbage (Atlas-analysis path)', () => {
    expect(parseJsonObject('nope')).toEqual({});
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 });
  });

  it('the strict parser reports failure on a top-level array', () => {
    expect(parseExtractionObject('[1,2,3]').ok).toBe(false);
  });
});

// ── Prompt contract ──────────────────────────────────────────────────────────

describe('extraction prompt', () => {
  it('states the date rule, the grounding rule, and never declares a persona', () => {
    const p = buildMeetingExtractionPrompt(SOURCE_6OCT, 'is');
    expect(p).toContain('DATE RULE');
    expect(p).toContain('GROUNDING RULE');
    expect(p).toContain('Never invent');
    // A pure extractor, not an assistant.
    expect(p).not.toMatch(/You are an? /);
    // Icelandic output is required, not translated.
    expect(p).toContain('Do NOT translate to English');
    // The source text is included verbatim.
    expect(p).toContain('Hönnunarfundur');
  });
});
