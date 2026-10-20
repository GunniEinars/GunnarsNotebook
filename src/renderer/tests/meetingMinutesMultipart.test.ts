/**
 * Bounded multi-part meeting analysis — segmentation, consolidation and the
 * orchestration that decides when to use them.
 *
 * The reported failure: analysing a long Icelandic meeting (13 October) came back
 * `Greining tókst ekki` because a single model reply could not carry the whole
 * structured extraction. v3.79.25 correctly REFUSED the truncated reply; this
 * suite proves the replacement — split into bounded parts, extract each, merge in
 * source order — keeps every part, never invents, never loses a late section, and
 * still refuses to present a partial analysis as complete.
 *
 * No provider is called: the model is an injected function returning scripted
 * replies, so every decision here is deterministic.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  segmentMeetingSource,
  mergeSegmentResults,
  analyzeMeetingMinutes,
  buildMeetingExtractionPrompt,
  MAX_SEGMENT_CHARS,
  MAX_SEGMENTS,
  SINGLE_PASS_MAX_CHARS,
  type MeetingModelCall,
  type MeetingEventContext,
} from '../lib/meetingMinutesAnalysis';
import { coerceMeeting } from '../components/meetings/meetingMinutesTypes';

const ctx: MeetingEventContext = {
  title: 'Hönnunarfundur',
  date: '2026-10-13',
  projectName: 'Menningarhúsið í Skagafirði',
  projectNo: '24123',
  sourceEventId: 'series-9#2026-10-13',
};

/** The header block the model must never be allowed to overwrite. */
const LONG_HEADER = `HÖNNUNARFUNDUR - NR 004
Verkefni: Menningarhúsið í Skagafirði (24123)
DAGS.: 13.10.2026, kl. 09:00–11:00, Verkís
Boðaðir: Jón Jónsson, Anna Sigríður, Hafsteinn Ólafsson`;

function section(n: number, detailChars: number): string {
  const detail = 'Umræður: staða mála og ákvarðanir. Aðgerð: Ábyrgðaraðili staðfestir fyrir skilafrest. '.repeat(
    Math.ceil(detailChars / 90),
  );
  return `${n}. Fundarefni ${n} — kafli ${n}.${n}\n${detail}`;
}

/** A genuinely long meeting — several agenda sections each large enough that the
 *  whole structured reply would outrun one output budget. */
function longMeeting(sections = 8, detailChars = 2200): string {
  return [LONG_HEADER, ...Array.from({ length: sections }, (_, i) => section(i + 1, detailChars))].join('\n\n');
}

/** A model reply naming ONE agenda section — used to prove order and no loss. */
function replyForPart(part: number, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    items: [
      {
        itemNo: String(part),
        topic: `SEG-${part}`,
        content: `Efni hluta ${part}.`,
        actionBy: `Ábyrgð-${part}`,
        dateRequired: '2026-11-01',
      },
    ],
    attendees: [{ name: `Þátttakandi ${part}`, present: true }],
    ...extra,
  });
}

/** Read the PART index the app told the model it was looking at. */
function partIndexFromPrompt(prompt: string): number {
  const m = /PART (\d+) OF (\d+)/.exec(prompt);
  return m ? Number(m[1]) : 0;
}

// ── A — segmentation ─────────────────────────────────────────────────────────

describe('A — segmentation respects the source', () => {
  it('splits before agenda headings and keeps the heading with its section', () => {
    const src = [
      'HÖNNUNARFUNDUR - NR 004',
      '1. Burðarveggur',
      'Samþykkt að steypa.',
      '2. Loftræsing',
      'Óútkljáð: staðsetning ræsa.',
    ].join('\n');
    const { segments, overBound } = segmentMeetingSource(src);
    expect(overBound).toBe(false);
    expect(segments.length).toBeGreaterThanOrEqual(3);
    // Order preserved, header first, each heading starting its own part.
    expect(segments[0].text).toContain('HÖNNUNARFUNDUR');
    expect(segments[1].text.startsWith('1. Burðarveggur')).toBe(true);
    expect(segments[1].text).toContain('Samþykkt að steypa.');
    expect(segments[2].text.startsWith('2.')).toBe(true);
    expect(segments[2].heading).toBe('2. Loftræsing');
  });

  it('breaks an over-long block at whitespace, losing nothing', () => {
    // One long paragraph with no headings — the bounded fallback path.
    const words = Array.from({ length: 2000 }, (_, i) => `orð${i}`);
    const blob = words.join(' ');
    const { segments } = segmentMeetingSource(blob);
    expect(segments.length).toBeGreaterThan(1);
    for (const s of segments) expect(s.text.length).toBeLessThanOrEqual(MAX_SEGMENT_CHARS);
    // Concatenation is byte-identical: no word, identifier or table was cut.
    expect(segments.map((s) => s.text).join('')).toBe(blob);
    // Every word survives intact.
    const joined = segments.map((s) => s.text).join(' ');
    for (const w of ['orð0', 'orð999', 'orð1999']) expect(joined.includes(w)).toBe(true);
  });

  it('never cuts a long technical identifier in half', () => {
    const id = 'TEIKNING-A-101-ÍTARLEG-LÝSING-Á-BURÐARVEGGJUM-2026';
    const filler = 'x'.repeat(MAX_SEGMENT_CHARS - 20);
    const { segments } = segmentMeetingSource(`${filler} ${id} endir`);
    expect(segments.length).toBeGreaterThan(1);
    const carrying = segments.filter((s) => s.text.includes(id));
    expect(carrying).toHaveLength(1);
  });

  it('reports an over-bound source rather than dropping content', () => {
    const many = Array.from({ length: MAX_SEGMENTS + 5 }, (_, i) => `${i + 1}. Liður ${i + 1}`).join('\n');
    const { overBound } = segmentMeetingSource(many);
    expect(overBound).toBe(true);
  });
});

// ── B — consolidation ────────────────────────────────────────────────────────

describe('B — consolidation is order-preserving and loses nothing', () => {
  const part = (n: number) => coerceMeeting({ items: [{ topic: `SEG-${n}`, content: `efni ${n}` }], attendees: [{ name: `P${n}` }] });

  it('concatenates agenda items in source order and unions attendees', () => {
    const merged = mergeSegmentResults([part(1), part(2), part(3)], ctx, 'is');
    expect(merged.items.map((i) => i.topic)).toEqual(['SEG-1', 'SEG-2', 'SEG-3']);
    expect(merged.attendees.map((a) => a.name)).toEqual(['P1', 'P2', 'P3']);
    // The selected meeting's identity wins over anything the parts said.
    expect(merged.date).toBe('2026-10-13');
    expect(merged.meetingTitle).toBe('Hönnunarfundur');
    expect(merged.projectNo).toBe('24123');
    expect(merged.sourceEventId).toBe('series-9#2026-10-13');
  });

  it('drops an exact duplicate but never merges merely-similar items', () => {
    const a = coerceMeeting({ items: [{ topic: 'Burðarveggur', content: 'Samþykkt að steypa.' }] });
    const b = coerceMeeting({ items: [{ topic: 'Burðarveggur', content: 'Samþykkt að steypa.' }] }); // identical
    const c = coerceMeeting({ items: [{ topic: 'Burðarveggur', content: 'Frestað um eina viku.' }] }); // different
    const merged = mergeSegmentResults([a, b, c], ctx, 'is');
    expect(merged.items).toHaveLength(2);
    expect(merged.items.map((i) => i.content)).toEqual(['Samþykkt að steypa.', 'Frestað um eina viku.']);
  });

  it('leaves a model-extracted meeting number flagged unverified (identity is not invented)', () => {
    const merged = mergeSegmentResults([coerceMeeting({ meetingNo: '004', items: [{ topic: 'A', content: 'b' }] })], ctx, 'is');
    expect(merged.meetingNo).toBe('004');
    expect(merged.meetingNoUnverified).toBe(true);
  });
});

// ── C — orchestration ────────────────────────────────────────────────────────

describe('C — orchestration: single pass, bounded fallback, completeness', () => {
  it('uses ONE call for a short meeting', async () => {
    const src = `${LONG_HEADER}\n1. Burðarveggur\nSamþykkt að steypa.`;
    const callModel = vi.fn<MeetingModelCall>(async () => ({ text: replyForPart(1), truncated: false }));
    const r = await analyzeMeetingMinutes(src, { callModel, ctx, language: 'is' });
    expect(r.ok).toBe(true);
    expect(callModel).toHaveBeenCalledTimes(1);
    if (r.ok) {
      expect(r.data.date).toBe('2026-10-13');
      expect(r.data.items[0].topic).toBe('SEG-1');
    }
  });

  it('falls back to bounded parts when the single pass is TRUNCATED, keeping every part', async () => {
    const src = longMeeting(4, 400); // short enough to try single first, multi-segment
    let calls = 0;
    const callModel: MeetingModelCall = async (prompt) => {
      calls += 1;
      if (!/PART/.test(prompt)) return { text: replyForPart(1), truncated: true }; // single pass cut off
      return { text: replyForPart(partIndexFromPrompt(prompt)), truncated: false };
    };
    const r = await analyzeMeetingMinutes(src, { callModel, ctx, language: 'is' });
    expect(r.ok).toBe(true);
    // 1 truncated single pass + one call per part.
    expect(calls).toBeGreaterThan(1);
    if (r.ok) {
      const topics = r.data.items.map((i) => i.topic);
      expect(topics).toContain('SEG-1');
      // Late sections are not lost.
      expect(topics).toContain(`SEG-${topics.length}`);
      expect(new Set(topics).size).toBe(topics.length); // no false duplicates
    }
  });

  it('goes straight to parts for a source larger than the single-pass budget', async () => {
    const src = longMeeting(8, 2200);
    expect(src.length).toBeGreaterThan(SINGLE_PASS_MAX_CHARS);
    const seen: string[] = [];
    const callModel: MeetingModelCall = async (prompt) => {
      seen.push(prompt);
      return { text: replyForPart(partIndexFromPrompt(prompt)), truncated: false };
    };
    const r = await analyzeMeetingMinutes(src, { callModel, ctx, language: 'is' });
    expect(r.ok).toBe(true);
    const segments = segmentMeetingSource(src).segments;
    expect(seen).toHaveLength(segments.length);
    // The single pass was never attempted for a long source.
    expect(seen.every((p) => /PART/.test(p))).toBe(true);
    if (r.ok) {
      // Every segment's section is present, in order, from first to last.
      expect(r.data.items.map((i) => i.topic)).toEqual(segments.map((_, i) => `SEG-${i + 1}`));
    }
  });

  it('applies the selected meeting identity across every part', async () => {
    const src = longMeeting(6, 2200);
    const callModel: MeetingModelCall = async (prompt) => ({
      // Each part CLAIMS a different identity; the selected meeting must win.
      text: JSON.stringify({
        projectNo: '00000',
        projectName: 'Rangt verkefni',
        date: '2000-01-01',
        items: [{ topic: `SEG-${partIndexFromPrompt(prompt)}`, content: 'x' }],
        attendees: [{ name: 'Jón' }],
      }),
      truncated: false,
    });
    const r = await analyzeMeetingMinutes(src, { callModel, ctx, language: 'is' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.date).toBe('2026-10-13');
      expect(r.data.projectNo).toBe('24123');
      expect(r.data.projectName).toBe('Menningarhúsið í Skagafirði');
      expect(r.data.sourceEventId).toBe('series-9#2026-10-13');
    }
  });

  it('a failed part is NOT presented as a completed draft', async () => {
    const src = longMeeting(6, 2200);
    const callModel: MeetingModelCall = async (prompt) => {
      if (partIndexFromPrompt(prompt) === 3) return { text: '{"items":[{"topic":"A"', truncated: false };
      return { text: replyForPart(partIndexFromPrompt(prompt)), truncated: false };
    };
    const r = await analyzeMeetingMinutes(src, { callModel, ctx, language: 'is' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('malformed_json');
      expect(r.segment).toBe(2); // 0-based part 3
    }
  });

  it('a truncated part is not accepted either', async () => {
    const src = longMeeting(6, 2200);
    const callModel: MeetingModelCall = async (prompt) =>
      partIndexFromPrompt(prompt) === 2
        ? { text: replyForPart(2), truncated: true }
        : { text: replyForPart(partIndexFromPrompt(prompt)), truncated: false };
    const r = await analyzeMeetingMinutes(src, { callModel, ctx, language: 'is' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('truncated');
  });

  it('reports progress for each part', async () => {
    const src = longMeeting(6, 2200);
    const progress: Array<{ done: number; total: number }> = [];
    const callModel: MeetingModelCall = async (prompt) => ({ text: replyForPart(partIndexFromPrompt(prompt)), truncated: false });
    await analyzeMeetingMinutes(src, { callModel, ctx, language: 'is', onProgress: (p) => progress.push(p) });
    const total = segmentMeetingSource(src).segments.length;
    expect(progress[0]).toEqual({ done: 0, total });
    expect(progress[progress.length - 1]).toEqual({ done: total, total });
  });

  it('cancellation stops the run and produces NO draft', async () => {
    const src = longMeeting(6, 2200);
    let calls = 0;
    const callModel: MeetingModelCall = async (prompt) => {
      calls += 1;
      return { text: replyForPart(partIndexFromPrompt(prompt)), truncated: false };
    };
    // Cancel after the first part.
    const r = await analyzeMeetingMinutes(src, {
      callModel,
      ctx,
      language: 'is',
      isCancelled: () => calls >= 1,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('cancelled');
    expect(calls).toBeLessThan(segmentMeetingSource(src).segments.length);
  });

  it('refuses a source too large to segment within bounds, losing nothing', async () => {
    const many = Array.from({ length: 2000 }, (_, i) => `${i + 1}. Liður ${i + 1} — ${'x'.repeat(20)}`).join('\n');
    const callModel = vi.fn<MeetingModelCall>(async () => ({ text: replyForPart(1), truncated: false }));
    const r = await analyzeMeetingMinutes(many, { callModel, ctx, language: 'is' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('too_large');
    expect(callModel).not.toHaveBeenCalled();
  });
});

// ── D — prompt contract for parts ────────────────────────────────────────────

describe('D — the part prompt states the segment rule', () => {
  it('names its part and forbids inventing content for the others', () => {
    const p = buildMeetingExtractionPrompt('2. Loftræsing\nx', 'is', { index: 1, total: 4, heading: '2. Loftræsing' });
    expect(p).toContain('SEGMENT RULE');
    expect(p).toContain('PART 2 OF 4');
    expect(p).toContain('do NOT fabricate');
    expect(p).toContain('2. Loftræsing');
  });

  it('carries no segment rule for a single-pass prompt', () => {
    const p = buildMeetingExtractionPrompt('x', 'is');
    expect(p).not.toContain('SEGMENT RULE');
  });
});
