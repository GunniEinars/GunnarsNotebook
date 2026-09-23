/**
 * Freshness is a DECISION the application makes, not a judgement the model makes.
 *
 * Every case here corresponds to a way "I checked and there is nothing new" can
 * be wrong, which is the sentence a PM acts on:
 *
 *   • an explicit request must always read, never serve a cache;
 *   • a failed read must never license "nothing new" — it must produce the
 *     failure, honestly;
 *   • a question about a POINT IN TIME needs coverage that reaches it, and a
 *     fresh read does not help if the cursor starts after the point asked about;
 *   • a stale-but-successful read is stale, and says so.
 */

import { describe, it, expect } from 'vitest';
import {
  INTERACTIVE_FRESHNESS_TTL_MS,
  classifyFreshnessIntent,
  decideFreshness,
  describeFreshness,
  freshnessFact,
  type FreshnessFact,
} from '../lib/communications/freshness';
import type { CommunicationSyncState } from '../lib/communications/sync';

const NOW = 1_800_000_000_000;

function state(overrides: Partial<CommunicationSyncState> = {}): CommunicationSyncState {
  return { ...(overrides as CommunicationSyncState) };
}

const fact = (o: Partial<FreshnessFact> = {}): FreshnessFact => ({
  attemptAt: NOW - 60_000,
  ok: true,
  reason: '',
  syncAt: NOW - 30_000,
  ...o,
});

describe('an explicit request always reads', () => {
  it('reads even when the record is one second old', () => {
    const v = decideFreshness({
      domain: 'mail',
      intent: 'explicit',
      fact: fact({ attemptAt: NOW - 1_000 }),
      now: NOW,
    });
    expect(v.refresh).toBe(true);
    expect(v.covered).toBe(true);
    expect(v.reason).toContain('you asked to check');
  });

  it('reads for the calendar too', () => {
    const v = decideFreshness({ domain: 'calendar', intent: 'explicit', fact: fact(), now: NOW });
    expect(v.refresh).toBe(true);
    expect(v.reason).toContain('calendar');
  });
});

describe('"what is new?" may use the record, inside the window', () => {
  it('does not re-read a read that just happened', () => {
    const v = decideFreshness({ domain: 'mail', intent: 'whats-new', fact: fact(), now: NOW });
    expect(v.refresh).toBe(false);
    expect(v.covered).toBe(true);
    expect(v.reason).toContain('1 min ago');
  });

  it('reads once the window has expired, and says how old the read was', () => {
    const v = decideFreshness({
      domain: 'mail',
      intent: 'whats-new',
      fact: fact({ attemptAt: NOW - INTERACTIVE_FRESHNESS_TTL_MS - 60_000 }),
      now: NOW,
    });
    expect(v.refresh).toBe(true);
    expect(v.covered).toBe(true);
    expect(v.reason).toMatch(/older than the 5-minute freshness window/);
  });

  it('reads when nothing has ever been read, and admits there is no record', () => {
    const v = decideFreshness({
      domain: 'mail',
      intent: 'whats-new',
      fact: fact({ attemptAt: 0, ok: false, syncAt: 0 }),
      now: NOW,
    });
    expect(v.refresh).toBe(true);
    expect(v.covered).toBe(false);
    expect(v.reason).toContain('has not been read yet');
  });
});

describe('a failed read never licenses "nothing new"', () => {
  it('reports the failure and refuses to claim coverage', () => {
    const v = decideFreshness({
      domain: 'mail',
      intent: 'whats-new',
      fact: fact({ ok: false, reason: 'connection refused' }),
      now: NOW,
    });
    expect(v.refresh).toBe(true);
    expect(v.covered).toBe(false);
    expect(v.reason).toContain('failed');
    expect(v.reason).toContain('connection refused');
  });

  it('says so in the status line as well, with the reason', () => {
    const line = describeFreshness(
      state({
        lastInboxAttemptAt: NOW - 40 * 60_000,
        lastInboxOk: false,
        lastInboxReason: 'network down',
      }),
      'mail',
      NOW,
    );
    expect(line).toContain('failed');
    expect(line).toContain('40 min ago');
    expect(line).toContain('network down');
    expect(line).not.toContain('last read 40 min ago.');
  });
});

describe('a question about a point in time needs coverage that reaches it', () => {
  it('answers from the record when the cursor covers the point and the read is recent', () => {
    const v = decideFreshness({
      domain: 'mail',
      intent: 'since',
      fact: fact({ attemptAt: NOW - 60_000, syncAt: NOW - 2 * 60_000 }),
      now: NOW,
      sinceMs: NOW - 3 * 60 * 60_000,
    });
    expect(v.refresh).toBe(false);
    expect(v.covered).toBe(true);
  });

  it('reads when the coverage boundary falls SHORT of the point asked about', () => {
    // The real shape of the gap: the cursor lags behind the present while a
    // backlog is being paged, so the region between the cursor and now has not
    // been read and a question about a point INSIDE that gap is unanswerable.
    // Nothing may be claimed about it, least of all "nothing arrived".
    const v = decideFreshness({
      domain: 'mail',
      intent: 'since',
      fact: fact({ attemptAt: NOW - 10_000, syncAt: NOW - 3 * 60 * 60_000 }),
      now: NOW,
      sinceMs: NOW - 60 * 60_000,
    });
    expect(v.refresh).toBe(true);
    expect(v.covered).toBe(false);
    expect(v.reason).toContain('only reaches back to');
  });

  it('reads when the read is simply too old for a precise question', () => {
    const v = decideFreshness({
      domain: 'mail',
      intent: 'since',
      fact: fact({ attemptAt: NOW - 30 * 60_000, syncAt: NOW - 2 * 60_000 }),
      now: NOW,
      sinceMs: NOW - 10 * 60_000,
    });
    expect(v.refresh).toBe(true);
    expect(v.covered).toBe(true);
    expect(v.reason).toContain('too old for a question about a specific time');
  });
});

describe('the recorded facts are read from the ledger state', () => {
  it('reads mail and calendar from their own fields', () => {
    const s = state({
      lastInboxAttemptAt: 111,
      lastInboxOk: true,
      lastInboxReason: 'x',
      lastInboxSyncAt: 222,
      lastCalendarAttemptAt: 333,
      lastCalendarOk: false,
      lastCalendarReason: 'y',
      lastCalendarSyncAt: 444,
    } as Partial<CommunicationSyncState>);
    expect(freshnessFact(s, 'mail')).toEqual({ attemptAt: 111, ok: true, reason: 'x', syncAt: 222 });
    expect(freshnessFact(s, 'calendar')).toEqual({ attemptAt: 333, ok: false, reason: 'y', syncAt: 444 });
  });

  it('uses the ATTEMPT, not the cursor, as the clock — the cursor is a boundary', () => {
    // A backlog being paged keeps the cursor still for hours. If freshness were
    // computed from it, a mailbox being actively read would look stale and one
    // that was never read would look fresh.
    const s = state({ lastInboxAttemptAt: NOW - 30_000, lastInboxOk: true, lastInboxSyncAt: 0 } as any);
    const v = decideFreshness({ domain: 'mail', intent: 'whats-new', fact: freshnessFact(s, 'mail'), now: NOW });
    expect(v.refresh).toBe(false);
    expect(v.covered).toBe(true);
  });
});

describe('intent classification is deterministic and narrow', () => {
  it('treats a direct instruction as explicit', () => {
    for (const m of [
      'Sæktu póstinn núna',
      'kannaðu pósthólfið',
      'Check my email now',
      'Refresh Outlook',
      'read my inbox',
      'athugaðu tölvupóstinn',
    ]) {
      expect(classifyFreshnessIntent(m), m).toBe('explicit');
    }
  });

  it('does NOT treat a question about a message as an instruction to read', () => {
    // "what did the email say" is about a message, not about the mailbox.
    for (const m of ['Hvað sagði tölvupósturinn?', 'what did the email say about the lift pit?']) {
      expect(classifyFreshnessIntent(m), m).toBe('whats-new');
    }
  });

  it('recognises a question about a point in time', () => {
    expect(classifyFreshnessIntent('Hvað hefur komið síðan 11:00?')).toBe('since');
    expect(classifyFreshnessIntent('has anything arrived since 11:00?')).toBe('since');
  });

  it('defaults to whats-new', () => {
    expect(classifyFreshnessIntent('Hvað er nýtt?')).toBe('whats-new');
    expect(classifyFreshnessIntent("What's new?")).toBe('whats-new');
    expect(classifyFreshnessIntent('')).toBe('whats-new');
  });
});
