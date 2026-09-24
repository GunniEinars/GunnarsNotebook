/**
 * "What changed since we last spoke?" — the boundary must MOVE when the answer
 * is delivered.
 *
 * The 3.66.0 watermark was built with one writer, `commitBriefing()`, and the
 * rule that it advances on DELIVERY, never on analysis. Nothing in the app ever
 * called it (found in the 3.67.1 review), so the boundary never moved: every
 * briefing measured from "never briefed", and the situation block told Atlas
 * forever that no briefing had been delivered.
 *
 * Pinned here, against the real situation assembly and the real watermark
 * module (IPC mocked at the adapter):
 *   • only a turn that ASKED for the news may commit it (`isBriefingRequest`),
 *     in both languages, and ordinary questions are not briefings;
 *   • committing records what the block SHOWED — so the next block says
 *     "nothing new", and an item that arrives afterwards is still new.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const appState = new Map<string, string>();
let messages: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'appState:get':
    case 'app_state_get':
      return appState.get(args?.key) ?? null;
    case 'appState:set':
    case 'app_state_set':
      appState.set(args.key, args.value);
      return null;
    case 'communication_list':
      // Only the unfiltered read is the briefing's; the ambiguous read is empty.
      return args?.associationState ? [] : messages;
    default:
      return [];
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

import { __resetSituationCache, buildAtlasSituation, commitDeliveredBriefing, isBriefingRequest } from '../lib/assistantSituation';
import { __resetBriefingWatermark } from '../lib/communications/briefingWatermark';

const NOW = Date.now();
const msg = (id: string, minutesAgo: number, subject: string) => ({
  id,
  timestamp: NOW - minutesAgo * 60_000,
  subject,
});

beforeEach(() => {
  appState.clear();
  // A mailbox that HAS been read — otherwise the block is one 'nothing recorded' line.
  appState.set('communication_sync_state', JSON.stringify({ lastInboxAttemptAt: NOW - 60_000, lastInboxOk: true, lastInboxSyncAt: NOW - 60_000 }));
  __resetBriefingWatermark();
  __resetSituationCache();
  messages = [msg('c1', 90, 'Loftræsing'), msg('c2', 60, 'Burðarþol'), msg('c3', 30, 'Lagnir')];
});

describe('isBriefingRequest — only a turn that asked for the news', () => {
  it.each([
    'Hvað hefur breyst síðan við töluðum síðast?',
    'hvað er nýtt',
    'Hvað er að frétta?',
    'Eitthvað nýtt síðan síðast?',
    "What's new?",
    'What changed since we last spoke?',
    'catch me up',
  ])('%s', (text) => expect(isBriefingRequest(text)).toBe(true));

  it.each([
    'Lokaðu RFI-004',
    'Hvað segir útboðsskjalið um steypu?',
    'Þarf ég að svara henni?',
    'Create a task for the drainage',
    'hvað hefur hún sagt um lagnirnar',
  ])('not: %s', (text) => expect(isBriefingRequest(text)).toBe(false));
});

describe('delivery moves the boundary', () => {
  it('before any delivery: no boundary; after delivery: nothing new; a later arrival is new again', async () => {
    const first = await buildAtlasSituation({ projectId: undefined, now: NOW });
    expect(first).toContain('none has been delivered yet');

    // The answer to "hvað er nýtt?" reached the user.
    expect(await commitDeliveredBriefing()).toBe(true);
    expect(appState.has('communication_briefing_state')).toBe(true);

    const second = await buildAtlasSituation({ projectId: undefined, now: NOW });
    expect(second).toContain('nothing new has been recorded');

    // Something arrives AFTER the delivered briefing: it is new.
    messages = [...messages, msg('c4', -1, 'Nýtt bréf')];
    __resetSituationCache(); // the block is cached for 20 s within one turn
    const third = await buildAtlasSituation({ projectId: undefined, now: NOW + 120_000 });
    expect(third).toMatch(/1 new message\(s\)/);
  });
});

describe('the commit is actually WIRED to delivery', () => {
  it('the chat turn commits a delivered briefing, gated on the request and on a non-empty, non-aborted answer', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, '..', 'lib', 'agentController.ts'), 'utf8');
    expect(src).toMatch(/!signal\?\.aborted && fullContent\.trim\(\) && isBriefingRequest\(message\)/);
    expect(src).toContain('commitDeliveredBriefing()');
  });
});
