/**
 * The assistant-state block — what Atlas already knows, before it answers.
 *
 * This is the fix for the asymmetry: the loop could see the world and chat could
 * not. The block is built from RECORDED state — the syncs' own freshness fields,
 * the ledger's queue, the ONE proposal subsystem, Dagatal and the Activity
 * record — so two things are impossible:
 *
 *   • "nothing new" said on top of a FAILED read (the failed attempt is a fact
 *     and it is rendered);
 *   • a fresh provider read performed for a question the record already answers.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  freshnessLine,
  summarizeSituation,
  buildAtlasSituation,
  __resetSituationCache,
  type SituationInputs,
} from '../lib/assistantSituation';
import type { CommunicationSyncState } from '../lib/communications/sync';

const NOW = new Date(2026, 8, 23, 12, 0, 0, 0).getTime();

function syncState(overrides: Partial<CommunicationSyncState> = {}): CommunicationSyncState {
  return {
    lastInboxSyncAt: 0,
    lastCalendarSyncAt: 0,
    lastInboxScanned: 0,
    lastCalendarScanned: 0,
    inboxCatchUp: null,
    lastCatchUpIncomplete: null,
    lastInboxAttemptAt: 0,
    lastInboxOk: false,
    lastInboxReason: '',
    lastCalendarAttemptAt: 0,
    lastCalendarOk: false,
    lastCalendarReason: '',
    ...overrides,
  };
}

function inputs(overrides: Partial<SituationInputs> = {}): SituationInputs {
  return {
    now: NOW,
    sync: syncState(),
    pendingAnalysis: 0,
    pendingAnalysisCapped: false,
    pendingProposals: 0,
    ambiguous: 0,
    todayEvents: [],
    activityToday: [],
    ...overrides,
  };
}

beforeEach(() => {
  __resetSituationCache();
});

describe('freshness — a fact with a time, never an assumption', () => {
  it('says never-read when nothing was ever attempted', () => {
    expect(freshnessLine('Mailbox', 0, false, '', NOW)).toBe('Mailbox: never read yet.');
  });

  it('states how long ago a successful read was', () => {
    expect(freshnessLine('Mailbox', NOW - 7 * 60_000, true, '', NOW)).toBe('Mailbox: last read 7 min ago.');
    expect(freshnessLine('Calendar', NOW - 3 * 3_600_000, true, '', NOW)).toBe('Calendar: last read 3 h ago.');
  });

  it('states a FAILED read with its reason — never a silent stale', () => {
    const line = freshnessLine('Mailbox', NOW - 4 * 3_600_000, false, 'Outlook is not running', NOW);
    expect(line).toContain('failed 4 h ago');
    expect(line).toContain('Outlook is not running');
  });
});

describe('the block', () => {
  it('carries mail/calendar freshness, pending work, ambiguity, Dagatal and Activity', () => {
    const text = summarizeSituation(
      inputs({
        sync: syncState({
          lastInboxAttemptAt: NOW - 9 * 60_000,
          lastInboxOk: true,
          lastCalendarAttemptAt: NOW - 40 * 60_000,
          lastCalendarOk: false,
          lastCalendarReason: 'Outlook is not running',
        }),
        pendingAnalysis: 4,
        pendingProposals: 2,
        ambiguous: 1,
        todayEvents: [{ title: 'Hönnunarfundur', startDate: NOW + 3_600_000 }],
        activityToday: [{ title: 'An email was linked to this project', eventType: 'communication.entity_linked' }],
      }),
    );

    expect(text).toContain('Mailbox: last read 9 min ago.');
    expect(text).toContain('Calendar: the last read attempt failed 40 min ago (Outlook is not running).');
    expect(text).toContain('4 project message(s) await analysis');
    expect(text).toContain("awaiting the user's approval: 2");
    expect(text).toContain('could not be matched to one project: 1');
    expect(text).toContain('Hönnunarfundur');
    expect(text).toContain('An email was linked to this project');
  });

  it('marks a capped queue as a floor, not a count', () => {
    const text = summarizeSituation(inputs({ pendingAnalysis: 50, pendingAnalysisCapped: true }));
    expect(text).toContain('50+ project messages await analysis (at least)');
  });

  it('says so when nothing is recorded rather than presenting an empty section', () => {
    const text = summarizeSituation(inputs());
    expect(text).toContain('No assistant state recorded yet');
  });

  it('stays bounded: the budget truncates and the block says it did', async () => {
    const long = 'x'.repeat(500);
    const text = await buildAtlasSituation({
      now: NOW,
      budgetChars: 200,
      loadInputs: async () =>
        inputs({
          sync: syncState({ lastInboxAttemptAt: NOW - 60_000, lastInboxOk: true }),
          activityToday: Array.from({ length: 30 }, (_, i) => ({ title: `${long} ${i}`, eventType: 'x' })),
        }),
    });
    expect(text.length).toBeLessThanOrEqual(230);
    expect(text).toContain('Mailbox: last read 1 min ago.');
    expect(text).toContain('state truncated');
  });

  it('returns an empty string when state cannot be read — a prompt is more important than its tail', async () => {
    const text = await buildAtlasSituation({
      now: NOW,
      loadInputs: async () => {
        throw new Error('database is locked');
      },
    });
    expect(text).toBe('');
  });

  it('caches briefly, so rapid turns do not re-query five times', async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return inputs({ sync: syncState({ lastInboxAttemptAt: NOW, lastInboxOk: true }) });
    };
    await buildAtlasSituation({ now: NOW, loadInputs: loader });
    await buildAtlasSituation({ now: NOW + 1_000, loadInputs: loader });
    expect(calls).toBe(1);
  });
});

describe('recorded decision notes — pre-inference truth from an existing record', () => {
  it('names the saved decision note so a fresh conversation cannot say nothing is registered', () => {
    const text = summarizeSituation(
      inputs({
        decisionNotes: [
          {
            id: 'note-1',
            title: 'Ákvörðun: BREEAM Excellent',
            excerpt: 'Notast verður við BREEAM Excellent.',
          },
        ],
        decisionNotesState: 'read',
      }),
    );
    expect(text).toContain('Recorded decision notes in this project (1)');
    expect(text).toContain('Ákvörðun: BREEAM Excellent');
    expect(text).toContain('Notast verður við BREEAM Excellent.');
    // A note is never promoted to an approval.
    expect(text).not.toMatch(/approved|samþykkt/i);
  });

  it('says the note record is empty without claiming no decision was made', () => {
    const text = summarizeSituation(inputs({ decisionNotes: [], decisionNotesState: 'read' }));
    expect(text).toContain('none found');
    expect(text).toContain('not evidence that no decision was made');
  });

  it('a failed note read is reported, never rendered as an empty record', () => {
    const text = summarizeSituation(
      inputs({
        decisionNotes: [],
        decisionNotesState: 'failed',
        decisionNotesError: 'database is locked',
      }),
    );
    expect(text).toContain('could not be read');
    expect(text).toContain('database is locked');
    expect(text).toContain('Do not say that none are recorded');
    expect(text).not.toContain('none found');
  });

  it('does not read notes on a portfolio turn', () => {
    const text = summarizeSituation(inputs({ decisionNotesState: 'not_scoped' }));
    expect(text).not.toContain('Recorded decision notes');
  });
});
