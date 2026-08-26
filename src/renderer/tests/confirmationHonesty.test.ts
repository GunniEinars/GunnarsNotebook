/**
 * A confirmation must never describe work the tool refused to do.
 *
 * Reported from a live Ölgerðin re-baseline. Atlas emitted twelve update_task
 * calls with invented ids ("task_olgerdin_008", then fabricated UUIDs). The
 * resolver refused every one of them correctly — nothing was written to the
 * wrong row — but the user still read twelve lines of:
 *
 *   "task" updated (status → todo, due → 2026-09-10). No task matching
 *   "task_olgerdin_008". … Nothing was changed.
 *
 * `buildNaturalConfirmation` composes that opening sentence purely from the
 * REQUEST parameters and appends the tool result, without ever asking whether
 * the tool succeeded. So the dates it named were the ones asked for, not ones
 * written, and the row it named was the literal word "task" — the fallback used
 * when the call carries only an id. The write-targeting fix worked; the sentence
 * in front of it lied.
 */

import { describe, it, expect } from 'vitest';
import { resolveWriteTarget } from '../lib/targetResolution';
import { wasApplied } from '../lib/toolOutcome';

/** Mirror of the executor's refusal shape. */
const REFUSAL_META = { notApplied: true };

const TASKS = [
  { id: 'c871a52b-f9bc-4763-9ecf-3b64776af6c5', title: 'Ástandsmat á botnplötu (BUR)' },
  { id: '2ed8db26-becc-498b-baca-0c38d7cf7884', title: 'Forhönnun og teikningar' },
  { id: '75ca78e4-208d-44ae-a4fa-0b29a32931ac', title: 'Útboð og samningagerð' },
];
const titleOf = (t: { title: string }) => t.title;

describe('a refused write is never reported as applied', () => {
  it('flags the invented-alias refusal from the Ölgerðin transcript', () => {
    const r = resolveWriteTarget(TASKS, 'task_olgerdin_008', titleOf, 'task');
    expect(r.kind).toBe('not-found');
    if (r.kind === 'not-found') {
      expect(r.message).toContain('Nothing was changed.');
      expect(wasApplied(r.message, REFUSAL_META)).toBe(false);
      // Even without the metadata flag, the text convention catches it.
      expect(wasApplied(r.message)).toBe(false);
    }
  });

  it('flags the fabricated-UUID refusal', () => {
    const r = resolveWriteTarget(TASKS, '29094770-3882-4f3b-b620-804157771746', titleOf, 'task');
    expect(r.kind).toBe('not-found');
    if (r.kind === 'not-found') expect(wasApplied(r.message, REFUSAL_META)).toBe(false);
  });

  it('flags an ambiguous refusal', () => {
    const dupes = [
      { id: 'aaaaaaaa-1111-4111-8111-111111111111', title: 'Ástandsmat á botnplötu (BUR)' },
      { id: 'bbbbbbbb-2222-4222-8222-222222222222', title: 'Ástandsmat á botnplötu (LAG)' },
    ];
    const r = resolveWriteTarget(dupes, 'Ástandsmat', titleOf, 'task');
    expect(r.kind).toBe('ambiguous');
    if (r.kind === 'ambiguous') expect(wasApplied(r.message, REFUSAL_META)).toBe(false);
  });

  it('treats the executor\'s Error: convention as not applied', () => {
    expect(wasApplied('Error: title is required.')).toBe(false);
  });

  /**
   * The autonomous action log used a prefix-only test ("error", "failed",
   * "could not", …). Every resolver refusal starts with an ordinary word, so
   * refused writes were recorded as successful actions in the log the user
   * reads. Both surfaces now share this predicate.
   */
  it.each([
    ['an invented alias', 'task_olgerdin_008'],
    ['a fabricated UUID', '29094770-3882-4f3b-b620-804157771746'],
    ['no reference at all', undefined],
    ['an ambiguous name', 'Ástandsmat'],
  ])('catches the real refusal for %s, which a prefix test misses', (_label, ref) => {
    const candidates = [
      ...TASKS,
      { id: 'aaaaaaaa-1111-4111-8111-111111111111', title: 'Ástandsmat á lögnum (LAG)' },
      { id: 'bbbbbbbb-2222-4222-8222-222222222222', title: 'Ástandsmat á raflögnum (RAF)' },
    ];
    const r = resolveWriteTarget(candidates, ref, titleOf, 'task');

    expect(r.kind).not.toBe('resolved');
    if (r.kind !== 'resolved') {
      // Every refusal carries the marker — that is the contract wasApplied reads.
      expect(r.message, `refusal lacks the "Nothing was changed." marker: ${r.message}`).toContain(
        'Nothing was changed.'
      );
      expect(wasApplied(r.message)).toBe(false);
    }
  });

  it('leaves no refusal branch without the marker', () => {
    // The empty-set branch has no other caller in these tests.
    const empty = resolveWriteTarget([], 'anything', titleOf, 'task');
    if (empty.kind !== 'resolved') expect(wasApplied(empty.message)).toBe(false);
  });

  it('keeps the prefix conventions the action log relied on', () => {
    for (const s of ['Failed to reach the server', 'Could not resolve', 'Unable to write', '⚠ blocked']) {
      expect(wasApplied(s)).toBe(false);
    }
  });

  it('still reports a genuine success as applied', () => {
    expect(wasApplied('Updated "Ástandsmat á botnplötu (BUR)" — due 2026-09-15.')).toBe(true);
    expect(wasApplied('Updated RFI RFI-004 — Frágangur (status → answered).')).toBe(true);
    // Unknown shapes count as applied — a missing confirmation on a real write
    // is worse than a redundant one.
    expect(wasApplied('')).toBe(true);
    expect(wasApplied('Something the executor has never said before.')).toBe(true);
  });
});

describe('a refusal never presents a truncated list as the whole set', () => {
  it('names how to get the rest instead of inviting a guess', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `${String(i % 10).repeat(8)}-1111-4111-8111-${String(i).padStart(12, '0')}`,
      title: `Verkþáttur ${i}`,
    }));

    const r = resolveWriteTarget(many, 'ekkert svona', titleOf, 'task');
    expect(r.kind).toBe('not-found');
    if (r.kind === 'not-found') {
      expect(r.message).toMatch(/Do NOT guess an id/);
      expect(r.message).toMatch(/list them to get the remaining ids/);
    }
  });

  it('shows a whole realistic register without truncating', () => {
    // The reported project had 13 tasks; the old cap of 8 hid five of them and
    // the model invented UUIDs for the remainder.
    const thirteen = Array.from({ length: 13 }, (_, i) => ({
      id: `${String(i % 10).repeat(8)}-1111-4111-8111-${String(i).padStart(12, '0')}`,
      title: `Verkþáttur ${i}`,
    }));

    const r = resolveWriteTarget(thirteen, 'ekkert svona', titleOf, 'task');
    if (r.kind === 'not-found') {
      expect(r.message).not.toMatch(/and \d+ more/);
      for (const t of thirteen) expect(r.message).toContain(t.id);
    }
  });
});
