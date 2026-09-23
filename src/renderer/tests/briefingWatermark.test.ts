/**
 * "Since we last spoke" is DURABLE STATE, not a sentence in a prompt.
 *
 * The failure this feature is built to avoid is specific and expensive: a
 * repeated "what's new?" either re-shows everything (so the PM stops reading) or
 * shows nothing (so the one thing that changed is buried). Both come from having
 * no memory of what was actually delivered.
 *
 * The four properties pinned here are the four that make the memory correct:
 * monotonicity, ID tie-breaking, scope isolation, and — the one that matters
 * most — that the watermark advances on DELIVERY, never on analysis.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

let stored: string | null = null;

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'appState:get') return stored;
  if (command === 'appState:set') {
    if (args.key === 'communication_briefing_state') stored = args.value;
    return true;
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const {
  advanceMark,
  briefingMarkFor,
  commitBriefing,
  computeMark,
  isAfterMark,
  loadBriefingWatermark,
  unseenItems,
  BRIEFING_STATE_KEY,
  __resetBriefingWatermark,
} = await import('../lib/communications/briefingWatermark');

beforeEach(() => {
  stored = null;
  invoke.mockClear();
  __resetBriefingWatermark();
});

describe('ordering — (at, id), never the timestamp alone', () => {
  it('orders strictly after a mark, using the id to break a tie', () => {
    const mark = { at: 1000, id: 'b' };
    expect(isAfterMark({ at: 1001, id: 'a' }, mark)).toBe(true);
    expect(isAfterMark({ at: 999, id: 'z' }, mark)).toBe(false);
    // The tie group: 'c' is after 'b', 'a' is not, and 'b' itself is not.
    expect(isAfterMark({ at: 1000, id: 'c' }, mark)).toBe(true);
    expect(isAfterMark({ at: 1000, id: 'a' }, mark)).toBe(false);
    expect(isAfterMark({ at: 1000, id: 'b' }, mark)).toBe(false);
  });

  it('treats an absent mark as "nothing has been shown"', () => {
    expect(isAfterMark({ at: 1, id: 'a' }, null)).toBe(true);
  });

  it('never loses an item that shares a timestamp with the mark', () => {
    // The digest-hour case: several messages at one instant. A watermark of "the
    // timestamp" either re-shows the group forever or drops it forever; the id
    // makes the boundary total.
    const items = [
      { at: 500, id: 'a', subject: 'A' },
      { at: 500, id: 'b', subject: 'B' },
      { at: 500, id: 'c', subject: 'C' },
    ];
    expect(unseenItems(items, null).map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(unseenItems(items, { at: 500, id: 'a' }).map((i) => i.id)).toEqual(['b', 'c']);
    expect(unseenItems(items, { at: 500, id: 'c' })).toEqual([]);
    // Oldest first, so a briefing reads in the order things happened.
    expect(unseenItems([{ at: 900, id: 'x' }, { at: 100, id: 'y' }], null).map((i) => i.id)).toEqual(['y', 'x']);
  });

  it('computes the furthest position, not the last one seen', () => {
    expect(computeMark([])).toBeNull();
    expect(computeMark([{ at: 5, id: 'a' }, { at: 9, id: 'b' }, { at: 9, id: 'c' }])).toEqual({ at: 9, id: 'c' });
  });

  it('advances monotonically and refuses to move backwards', () => {
    expect(advanceMark({ at: 100, id: 'b' }, { at: 90, id: 'z' })).toEqual({ at: 100, id: 'b' });
    expect(advanceMark({ at: 100, id: 'b' }, { at: 100, id: 'a' })).toEqual({ at: 100, id: 'b' });
    expect(advanceMark({ at: 100, id: 'b' }, { at: 100, id: 'c' })).toEqual({ at: 100, id: 'c' });
    expect(advanceMark(null, { at: 1, id: 'a' })).toEqual({ at: 1, id: 'a' });
    // Nothing to advance with keeps whatever was there.
    expect(advanceMark({ at: 7, id: 'q' }, null)).toEqual({ at: 7, id: 'q' });
  });
});

describe('persistence and scopes', () => {
  it('starts empty and survives a reload', async () => {
    expect(await loadBriefingWatermark()).toEqual({ global: null, projects: {} });

    await commitBriefing({ projectId: null }, { at: 1000, id: 'm1' });
    expect(stored).not.toBeNull();

    // A NEW session reads it back — this is the restart case, and it is the
    // whole reason the watermark lives in `app_state` rather than in a prompt.
    __resetBriefingWatermark();
    const reloaded = await loadBriefingWatermark();
    expect(reloaded.global).toEqual({ at: 1000, id: 'm1' });
  });

  it('keeps project scopes from overwriting the global one', async () => {
    // A project-scoped briefing must not advance the portfolio mark, or asking
    // about one project would hide everything else.
    await commitBriefing({ projectId: 'p1' }, { at: 2000, id: 'x' });
    await commitBriefing({ projectId: null }, { at: 1000, id: 'g' });

    const state = await loadBriefingWatermark();
    expect(state.global).toEqual({ at: 1000, id: 'g' });
    expect(state.projects.p1).toEqual({ at: 2000, id: 'x' });
    expect(await briefingMarkFor('p1')).toEqual({ at: 2000, id: 'x' });
    expect(await briefingMarkFor('p2')).toBeNull();
    expect(await briefingMarkFor(null)).toEqual({ at: 1000, id: 'g' });
  });

  it('does not write when a briefing would not advance anything', async () => {
    await commitBriefing({ projectId: null }, { at: 1000, id: 'm1' });
    invoke.mockClear();
    await commitBriefing({ projectId: null }, { at: 1000, id: 'm1' });
    // Two commit calls for the same delivery is the ordinary double-render case;
    // it must not produce a second write.
    expect(invoke.mock.calls.filter(([c]) => c === 'appState:set')).toHaveLength(0);
  });

  it('reads a corrupted record as empty rather than throwing', async () => {
    stored = 'not json at all';
    __resetBriefingWatermark();
    expect(await loadBriefingWatermark()).toEqual({ global: null, projects: {} });

    stored = JSON.stringify({ global: { at: 'nope' }, projects: { p1: { at: 5, id: 'a' }, p2: {} } });
    __resetBriefingWatermark();
    const state = await loadBriefingWatermark();
    expect(state.global).toBeNull();
    expect(state.projects.p1).toEqual({ at: 5, id: 'a' });
    expect(state.projects.p2).toBeUndefined();
  });

  it('uses the app_state table, so the watermark is in the backup', async () => {
    // Records go in the database, never in a browser draft (durableState.ts's
    // rule) — a watermark in localStorage would survive no reinstall and be
    // invisible to every Rust-side reader.
    await commitBriefing({ projectId: null }, { at: 1, id: 'a' });
    const setCall = invoke.mock.calls.find(([c]) => c === 'appState:set')!;
    expect(setCall[1].key).toBe(BRIEFING_STATE_KEY);
    expect(typeof setCall[1].value).toBe('string');
  });

  it('degrades to "no boundary" when the read fails, never to a claim about what is new', async () => {
    invoke.mockImplementationOnce(async () => {
      throw new Error('database unavailable');
    });
    __resetBriefingWatermark();
    expect(await loadBriefingWatermark()).toEqual({ global: null, projects: {} });
  });
});
