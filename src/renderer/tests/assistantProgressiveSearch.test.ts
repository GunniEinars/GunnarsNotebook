/**
 * The progressive communication search — the assistant's retrieval strategy.
 *
 * THE LIVE FAILURE, REPLAYED (2026-09, reproduced against the real mailbox
 * before this module was written):
 *
 *   "Hekla Birna sendi mér email varðandi m-húsið og brunahólfun í kjallara.
 *    Hvað þarf ég að vita?"
 *
 *   The mail existed, was in the Inbox, and was 126 days old. The old search
 *   ran ONE criteria set over a 90-day window, flattened person + project +
 *   topic into one text string (the mail says "M-hús", the user says "m-húsið"),
 *   and reported "nothing matched".
 *
 * The provider mock below mirrors `scripts/outlook_inbox.ps1` EXACTLY where it
 * matters: every whitespace-separated word of a phrase must appear, window
 * bounds are inclusive, and a page is complete only when it reached the end.
 * A mock that ignored those rules would certify a search that filters nothing.
 *
 * Fixture note: the messages here are SYNTHETIC (paraphrased bodies, a
 * fictional address) — the real mailbox content is never committed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  progressiveCommunicationSearch,
  resolveClueProject,
  buildProviderWindows,
  buildProviderPasses,
  buildLedgerPasses,
  rankCommunications,
  isSufficient,
  renderSearchOutcome,
  provisionalRow,
  SUFFICIENT_SCORE,
  type AssistantWorld,
  type CommunicationSearchClues,
} from '../lib/assistant/progressiveSearch';
import type { Communication } from '../lib/bindings';

const NOW = new Date(2026, 8, 24, 8, 0).getTime(); // the release date, 126 days after the mail
const DAY = 86_400_000;

const PROJECT_ID = 'p-mhus';
const OTHER_ID = 'p-olgerdin';

const MAY_20 = new Date(2026, 4, 20, 15, 35).getTime();
const MAY_21A = new Date(2026, 4, 21, 15, 12).getTime();
const MAY_21B = new Date(2026, 4, 21, 15, 56).getTime();

// ── The mailbox fixture (synthetic) ─────────────────────────────────────────
const INBOX = [
  {
    entryId: 'E-1',
    conversationId: 'THREAD-BRUNI',
    receivedAt: MAY_20,
    senderName: 'Hekla Birna Jónsdóttir',
    senderEmail: 'hekla@example.is',
    toRecipients: '[{"name":"Ari Freyr Dagsson"}]',
    subject: 'RE: M-hús, brunahólfun í kjallara',
    body: 'Já, það ætti að vera í lagi. Við skoðuðum brunahólfun í kjallara og hún stenst kröfur.',
    unread: false,
    hasAttachments: false,
    attachments: [],
  },
  {
    entryId: 'E-2',
    conversationId: 'THREAD-SKYRSLA',
    receivedAt: MAY_21A,
    senderName: 'Hekla Birna Jónsdóttir',
    senderEmail: 'hekla@example.is',
    toRecipients: '[{"name":"Jón Jónsson"}]',
    subject: 'M-hús - Brunaskýrsla - brunavarnartexti og brunavarnaruppdrættir',
    body: 'Hér eru innsiglaðir uppdrættir.',
    unread: false,
    hasAttachments: true,
    attachments: ['brunaskyrsla.pdf'],
  },
  {
    entryId: 'E-3',
    conversationId: 'THREAD-BRUNI',
    receivedAt: MAY_21B,
    senderName: 'Hekla Birna Jónsdóttir',
    senderEmail: 'hekla@example.is',
    toRecipients: '[{"name":"Jón Jónsson"}]',
    subject: 'RE: M-hús - Brunaskýrsla - brunavarnartexti og brunavarnaruppdrættir',
    body: 'Viðbót: uppfærð skýrsla fylgir.',
    unread: false,
    hasAttachments: true,
    attachments: ['brunaskyrsla-v2.pdf'],
  },
  {
    entryId: 'E-9',
    conversationId: 'THREAD-OTHER',
    receivedAt: new Date(2026, 7, 1).getTime(),
    senderName: 'Ólafur Sveinsson',
    senderEmail: 'olafur@olgerdin.is',
    toRecipients: '[]',
    subject: 'Ölgerðin — hönnunarfundur',
    body: 'Fundur á fimmtudag.',
    unread: false,
    hasAttachments: false,
    attachments: [],
  },
];

// ── The fake ledger + the provider mock ─────────────────────────────────────
let ledger: Communication[] = [];
let providerFail = false;
/** Simulate a reader whose walk hits its enumeration bound for windows reaching back before this. */
let providerIncompleteBefore = 0;
const providerCalls: any[] = [];

const tokenMatch = (haystack: string, query: unknown): boolean => {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return true;
  const text = String(haystack ?? '').toLowerCase();
  return q.split(/\s+/).every((token) => text.includes(token));
};

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'outlook_fetch_inbox': {
      providerCalls.push(args);
      if (providerFail) return { ok: false, reason: 'Outlook is not running', messages: [], complete: false };
      const since = Number(args?.sinceMs) || 0;
      if (providerIncompleteBefore && since < providerIncompleteBefore) {
        return { ok: true, messages: [], scanned: 12000, truncated: false, incomplete: true, complete: false, cursorTimeMs: 0, cursorEntryId: '', foldersWalked: ['Inbox'] };
      }
      const until = Number(args?.untilMs) || Number.MAX_SAFE_INTEGER;
      const filtered = INBOX.filter((m) => {
        if (!tokenMatch(`${m.subject} ${m.senderName} ${m.senderEmail} ${m.body}`, args?.searchText)) return false;
        if (!tokenMatch(`${m.senderName} ${m.senderEmail}`, args?.fromText)) return false;
        if (!tokenMatch(m.subject, args?.subjectText)) return false;
        return true;
      })
        .filter((m) => m.receivedAt >= since && m.receivedAt <= until)
        .sort((a, b) => b.receivedAt - a.receivedAt || String(b.entryId).localeCompare(String(a.entryId)));
      const max = Number(args?.maxItems) || 25;
      const page = filtered.slice(0, max);
      return {
        ok: true,
        messages: page.map((m) => ({ ...m })),
        scanned: filtered.length,
        truncated: page.length < filtered.length,
        incomplete: false,
        complete: page.length >= filtered.length,
        cursorTimeMs: page.length ? page[page.length - 1].receivedAt : 0,
        cursorEntryId: page.length ? page[page.length - 1].entryId : '',
        foldersWalked: ['Inbox'],
      };
    }
    case 'communication_search': {
      const matches = ledger
        .filter((row) => {
          if (args?.projectId && row.projectId !== args.projectId) return false;
          if (args?.threadId && row.threadId !== args.threadId) return false;
          if (args?.sender) {
            const q = String(args.sender).toLowerCase();
            const hay = `${row.senderName} ${row.senderEmail}`.toLowerCase();
            if (!q.split(/\s+/).every((t: string) => hay.includes(t))) return false;
          }
          if (args?.text) {
            const q = String(args.text).toLowerCase();
            const hay = `${row.subject} ${row.bodyText}`.toLowerCase();
            if (!q.split(/\s+/).every((t: string) => hay.includes(t))) return false;
          }
          if (args?.subject) {
            const q = String(args.subject).toLowerCase();
            if (!q.split(/\s+/).every((t: string) => row.subject.toLowerCase().includes(t))) return false;
          }
          if (args?.sinceMs && Number(row.timestamp) < Number(args.sinceMs)) return false;
          if (args?.untilMs && Number(row.timestamp) > Number(args.untilMs)) return false;
          return true;
        })
        .sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
      return matches.slice(0, Number(args?.limit) || 25);
    }
    case 'communication_list':
      return ledger;
    case 'project:list':
      return [
        { id: PROJECT_ID, name: 'Menningarhús í Skagafirði', projectNr: '25150001', status: 'active', lifecycle: 'active' },
        { id: OTHER_ID, name: 'Ólgerðin', projectNr: '98007013', status: 'planning', lifecycle: 'active' },
      ];
    case 'contact:list':
      // The LIVE case: Hekla had NO contact row at all.
      return [];
    case 'emailIntel:list':
      return [];
    case 'assistant_alias_list':
      return [];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

/** The exactly-once ingest, mirrored from `ingestInboxMessages`. */
async function ingest(messages: any[]) {
  let created = 0;
  for (const m of messages) {
    if (ledger.some((r) => r.externalId === m.entryId)) continue;
    ledger.push({
      id: `comm-${ledger.length + 1}`,
      provider: 'outlook',
      account: '',
      externalId: m.entryId,
      threadId: m.conversationId ?? '',
      kind: 'email',
      subject: m.subject ?? '',
      bodyText: m.body ?? '',
      timestamp: Number(m.receivedAt) || 0,
      endTimestamp: null,
      senderName: m.senderName ?? '',
      senderEmail: m.senderEmail ?? '',
      participants: m.toRecipients ?? '[]',
      projectId: null,
      associationState: 'unresolved',
      associationEvidence: '',
      associationSource: '',
      associationCandidates: '[]',
      analysisState: 'pending',
      analysisVersion: '',
      analysisJson: '',
      analysisError: '',
      analysisAttempts: 0,
      analysisAt: null,
      dismissed: false,
      rawMetadata: '{}',
      createdAt: 0,
      updatedAt: 0,
    } as unknown as Communication);
    created += 1;
  }
  return { seen: messages.length, created, refreshed: 0, failed: 0, ids: [] };
}

const world: AssistantWorld = {
  projects: [
    { id: PROJECT_ID, name: 'Menningarhús í Skagafirði', projectNr: '25150001' },
    { id: OTHER_ID, name: 'Ólgerðin', projectNr: '98007013' },
  ],
  contacts: [],
  observed: [
    {
      name: 'Hekla Birna Jónsdóttir',
      email: 'hekla@example.is',
      projectIds: [],
      count: 3,
    },
  ],
  aliases: [],
};

const search = (clues: Partial<CommunicationSearchClues>) =>
  progressiveCommunicationSearch(
    { now: NOW, ingest, ...clues } as CommunicationSearchClues,
    world,
  );

beforeEach(() => {
  ledger = [];
  providerFail = false;
  providerIncompleteBefore = 0;
  providerCalls.length = 0;
  invoke.mockClear();
});

// ── The acceptance shape ────────────────────────────────────────────────────

describe('the Hekla request, exactly as it was asked', () => {
  it('finds the right message WITHOUT a date, and does not stop at 90 days', async () => {
    const outcome = await search({
      person: 'Hekla Birna',
      projectAlias: 'm-húsið',
      topic: 'brunahólfun í kjallara',
    });

    // 1. The person was resolved from the OBSERVED mailbox identity (no contact
    //    row exists — the live case).
    expect(outcome.resolvedPerson?.email).toBe('hekla@example.is');
    expect(outcome.resolvedPerson?.name).toContain('Hekla Birna');

    // 2. "m-húsið" was understood as Menningarhús through the definite-article
    //    fold + the project's own abbreviation — no alias row needed.
    expect(outcome.resolvedProjects.map((p) => p.id)).toContain(PROJECT_ID);

    // 3. The mail was found — 126 days old, so no 90-day window could have.
    expect(outcome.candidates.length).toBeGreaterThan(0);
    const top = outcome.candidates[0].communication;
    expect(top.subject).toContain('brunahólfun');
    expect(top.senderEmail).toBe('hekla@example.is');

    // 4. It was stored exactly once, and read back canonically. The search is
    //    BOUNDED: it stops widening as soon as the shortlist is strong, so only
    //    the pass that answered was ingested — not the sender's whole history.
    expect(outcome.created).toBe(1);
    expect(ledger).toHaveLength(1);
    expect(String(top.id)).not.toContain('provider:');
    expect(outcome.sufficientEvidence).toBe(true);

    // 5. The search WIDENED — a pass over the wider window found it, which is
    //    the whole difference from the one-shot search that failed live.
    expect(outcome.strategies.some((s) => s.includes('365 days'))).toBe(true);
    expect(outcome.coverage.providerRead).toBe(true);
  });

  it('the flattened query is visibly NOT what found it', async () => {
    // The alias pass and the topic pass each searched correctly and honestly;
    // what found the mail was the SENDER pass in a widened window. The
    // strategies list is the search's own audit trail for that claim.
    const outcome = await search({
      person: 'Hekla Birna',
      projectAlias: 'm-húsið',
      topic: 'brunahólfun í kjallara',
    });
    // The person resolved to an exact mailbox address, and that is what the
    // sender pass used — not a name the mail might spell differently.
    expect(outcome.strategies.some((s) => s.startsWith('mailbox: from "hekla@example.is"'))).toBe(true);
    // And the alias, which the mail does not contain ("M-hús", not "m-húsið"),
    // found nothing on its own — exactly the live defect, visible in the trail.
    // (each mailbox line now ends with the pass's own duration, "[1.2 s]")
    expect(outcome.strategies.some((s) => s.includes('alias "m-húsið"') && /→ 0 \[[\d.]+ s\]$/.test(s))).toBe(true);
  });

  it('ranks the topic mail above the other Hekla mail', async () => {
    // Directly, on the fixture's three messages — the search itself stops at the
    // first strong pass, and this is the ranking rule it relies on.
    const rows = INBOX.slice(0, 3).map(provisionalRow);
    const ranked = rankCommunications(rows, {
      identity: {
        state: 'resolved',
        person: {
          name: 'Hekla Birna Jónsdóttir',
          email: 'hekla@example.is',
          projectIds: [],
          evidence: '',
          source: 'observed',
        },
        alternates: [],
      },
      personQuery: 'Hekla Birna',
      projectId: PROJECT_ID,
      projectName: 'Menningarhús í Skagafirði',
      aliasKeys: [],
      topic: 'brunahólfun í kjallara',
    });
    expect(ranked).toHaveLength(3);
    expect(ranked[0].communication.subject).toContain('brunahólfun');
    expect(ranked[1].communication.subject).toContain('Brunaskýrsla');
  });

  it('is EXACTLY ONCE: repeating the search stores nothing twice and keeps one id', async () => {
    const first = await search({
      person: 'Hekla Birna',
      topic: 'brunahólfun í kjallara',
    });
    const storedId = first.candidates[0].communication.id;
    expect(ledger).toHaveLength(1);

    // The second search answers FROM THE RECORD — the row's evidence is now
    // strong (exact sender + topic), so the mailbox is not walked again at all.
    const second = await search({
      person: 'Hekla Birna',
      topic: 'brunahólfun í kjallara',
    });
    expect(ledger).toHaveLength(1);
    expect(second.created).toBe(0);
    expect(second.coverage.providerRead).toBe(false);
    expect(second.candidates[0].communication.id).toBe(storedId);
    expect(second.sufficientEvidence).toBe(true);
  });

  it('the date hint narrows FIRST, and lands on the right day', async () => {
    const outcome = await search({
      person: 'Hekla Birna',
      projectAlias: 'm-húsið',
      topic: 'brunahólfun í kjallara',
      dateHintMs: new Date(2026, 4, 20, 12, 0).getTime(),
    });
    // The ledger passes come first (they cost nothing); the provider's FIRST
    // window is the hinted one, and it answers in one pass.
    const firstMailbox = outcome.strategies.find((s) => s.startsWith('mailbox:'));
    expect(firstMailbox).toContain('around the date you gave');
    // By her resolved ADDRESS, not her name — the identity resolver's whole point.
    expect(firstMailbox).toContain('hekla@example.is');
    // The message the user meant is the oldest of the three, and the hint is
    // what pinned the window that reaches it.
    expect(outcome.candidates[0].communication.timestamp).toBe(MAY_20);
    expect(outcome.candidates[0].communication.subject).toContain('brunahólfun');
  });
});

// ── Coverage honesty ────────────────────────────────────────────────────────

describe('coverage is reported, never inferred', () => {
  it('a failed read is a failed read — never an empty result', async () => {
    providerFail = true;
    const outcome = await search({ person: 'Hekla', topic: 'brunahólfun' });
    expect(outcome.coverage.providerRead).toBe(false);
    expect(outcome.coverage.incompleteReason).toContain('Outlook is not running');
    expect(outcome.sufficientEvidence).toBe(false);
    const text = renderSearchOutcome(outcome, { person: 'Hekla', topic: 'brunahólfun' });
    expect(text).toContain('could NOT be searched');
    expect(text).not.toContain('complete result');
    expect(text).toContain('Nothing was changed.');
  });

  it('a complete empty walk says so — the honest "it is not there"', async () => {
    const outcome = await search({ person: 'Guðrún Óþekkt', topic: 'eitthvað-ólíkt' });
    expect(outcome.coverage.providerRead).toBe(true);
    expect(outcome.coverage.complete).toBe(true);
    const text = renderSearchOutcome(outcome, { person: 'Guðrún Óþekkt', topic: 'eitthvað-ólíkt' });
    expect(text).toContain('No communication matched');
    expect(text).toContain('complete result');
  });

  it('the ledger alone answers when its evidence is strong — no mailbox walk at all', async () => {
    ledger = [
      {
        id: 'comm-x',
        provider: 'outlook',
        account: '',
        externalId: 'E-1',
        threadId: 'THREAD-BRUNI',
        kind: 'email',
        subject: 'RE: M-hús, brunahólfun í kjallara',
        bodyText: 'Brunahólfun í kjallara er í lagi.',
        timestamp: MAY_20,
        endTimestamp: null,
        senderName: 'Hekla Birna Jónsdóttir',
        senderEmail: 'hekla@example.is',
        participants: '[]',
        projectId: PROJECT_ID,
        associationState: 'trusted',
        associationEvidence: '',
        associationSource: '',
        associationCandidates: '[]',
        analysisState: 'pending',
        analysisVersion: '',
        analysisJson: '',
        analysisError: '',
        analysisAttempts: 0,
        analysisAt: null,
        dismissed: false,
        rawMetadata: '{}',
        createdAt: 0,
        updatedAt: 0,
      } as unknown as Communication,
    ];
    const outcome = await search({
      person: 'Hekla Birna',
      topic: 'brunahólfun í kjallara',
      projectId: PROJECT_ID,
    });
    expect(providerCalls).toHaveLength(0);
    expect(outcome.coverage.providerRead).toBe(false);
    expect(outcome.candidates[0].communication.id).toBe('comm-x');
    expect(outcome.sufficientEvidence).toBe(true);
  });

  it('a plan LARGER than the pass cap is an incomplete search, and says so (3.67.1)', async () => {
    // Every clue plus a date hint: five windows × nine passes. The walk stops at
    // its cap before the widest scope — which used to be reported COMPLETE, so
    // "nothing matched" read as "it is not in the mailbox".
    const clues = {
      person: 'Guðrún Óþekkt',
      topic: 'eitthvað-ólíkt',
      projectAlias: 'm-húsið',
      entityRef: 'RFI-999',
      dateHintMs: new Date(2026, 4, 20, 12, 0).getTime(),
    };
    const outcome = await search(clues);
    expect(outcome.coverage.providerRead).toBe(true);
    expect(outcome.coverage.complete).toBe(false);
    expect(outcome.coverage.incompleteReason).toMatch(/limit of \d+ passes/);
    const text = renderSearchOutcome(outcome, clues);
    expect(text).not.toContain('complete result');
  });

  it('a widest window whose walk hit its bound is NOT complete, even when narrower ones were (3.67.1)', async () => {
    // Narrow windows finish; the 730-day walk stops at the reader's scan bound.
    providerIncompleteBefore = NOW - 400 * 86_400_000;
    const outcome = await search({ person: 'Guðrún Óþekkt', topic: 'eitthvað-ólíkt' });
    expect(outcome.coverage.providerRead).toBe(true);
    expect(outcome.coverage.complete).toBe(false);
    expect(outcome.coverage.incompleteReason).toContain('could not enumerate');
    expect(renderSearchOutcome(outcome, { person: 'Guðrún Óþekkt', topic: 'eitthvað-ólíkt' })).not.toContain('complete result');
  });

  it('a resolved project IS the criterion — the mailbox is walked for it', async () => {
    // The live G9 failure: "read the last three weeks of mail for G9" resolved
    // the project, then produced no provider pass at all and reported that no
    // criterion could narrow a mailbox read. The project's own number/name words
    // now do narrow it; the walk is still bounded and its coverage reported.
    const outcome = await search({ projectId: PROJECT_ID });
    expect(providerCalls.length).toBeGreaterThan(0);
    expect(String(providerCalls[0]?.searchText ?? '')).toMatch(/25150001|menningarhús|skagafirði/i);
    expect(outcome.coverage.providerRead).toBe(true);
  });
});

// ── The pieces, pinned directly ─────────────────────────────────────────────

describe('resolving the project from the clues', () => {
  it('understands "m-húsið" through the definitive fold — no alias needed', () => {
    const r = resolveClueProject({ projectAlias: 'm-húsið' }, world);
    expect(r.map((p) => p.id)).toEqual([PROJECT_ID]);
  });

  it('understands the project number', () => {
    const r = resolveClueProject({ topic: 'varðandi 25150001' }, world);
    expect(r.map((p) => p.id)).toEqual([PROJECT_ID]);
  });

  it('is silent when nothing is named — never a coin flip', () => {
    expect(resolveClueProject({ topic: 'eitthvað almennt' }, world)).toEqual([]);
  });
});

describe('the window tiers', () => {
  it('honours a stated date FIRST, approximately', () => {
    const hint = new Date(2026, 4, 20).getTime();
    const windows = buildProviderWindows({ dateHintMs: hint }, NOW);
    expect(windows[0].label).toContain('±1 day');
    expect(windows[0].sinceMs).toBe(hint - DAY);
    expect(windows[1].label).toContain('±1 week');
  });

  it('widens 90 → 365 → 730 with no hint', () => {
    const labels = buildProviderWindows({}, NOW).map((w) => w.label);
    expect(labels).toEqual(['the last 90 days', 'the last 365 days', 'the last 730 days']);
  });
});

describe('the provider passes', () => {
  it('most specific first, broadened scope last', () => {
    const passes = buildProviderPasses(
      { person: 'Hekla Birna', topic: 'brunahólfun' },
      { personKeys: ['hekla@example.is', 'Hekla Birna Jónsdóttir'] },
    );
    expect(passes[0].fromText).toBe('hekla@example.is');
    expect(passes[0].searchText).toBe('brunahólfun');
    expect(passes[1].fromText).toBe('hekla@example.is');
    expect(passes[1].searchText).toBeUndefined();
    const widened = passes.filter((p) => p.includeArchive);
    expect(widened.length).toBeGreaterThan(0);
    expect(widened[0].includeSubfolders).toBe(true);
  });

  it('nothing to narrow with → NO passes, so nothing sweeps the mailbox', () => {
    expect(buildProviderPasses({ projectId: 'p-1' }, { personKeys: [] })).toEqual([]);
  });

  it('the ledger passes never flatten person + topic into one string', () => {
    const passes = buildLedgerPasses(
      { person: 'Hekla Birna', topic: 'brunahólfun' },
      { personKeys: ['Hekla Birna'], projectId: PROJECT_ID },
    );
    const senderPass = passes.find((p) => p.criteria.sender);
    const textPass = passes.find((p) => p.criteria.text);
    expect(senderPass?.criteria.text).toBeUndefined();
    expect(textPass?.criteria.text).toBe('brunahólfun');
    expect(textPass?.criteria.sender).toBeUndefined();
  });
});

describe('ranking, as arithmetic with named reasons', () => {
  const row = (over: Partial<Communication>): Communication =>
    ({
      id: 'r',
      provider: 'outlook',
      account: '',
      externalId: 'e',
      threadId: '',
      kind: 'email',
      subject: '',
      bodyText: '',
      timestamp: NOW,
      endTimestamp: null,
      senderName: '',
      senderEmail: '',
      participants: '[]',
      projectId: null,
      associationState: 'unresolved',
      associationEvidence: '',
      associationSource: '',
      associationCandidates: '[]',
      analysisState: 'pending',
      analysisVersion: '',
      analysisJson: '',
      analysisError: '',
      analysisAttempts: 0,
      analysisAt: null,
      dismissed: false,
      rawMetadata: '{}',
      createdAt: 0,
      updatedAt: 0,
      ...over,
    }) as unknown as Communication;

  const identity = {
    state: 'resolved',
    person: {
      name: 'Hekla Birna Jónsdóttir',
      email: 'hekla@example.is',
      projectIds: [],
      evidence: '',
      source: 'observed',
    },
    alternates: [],
  } as const;

  it('an exact address outranks a name-token match', () => {
    const ranked = rankCommunications(
      [
        row({ id: 'by-name', senderName: 'Hekla Birna' }),
        row({ id: 'by-email', senderName: 'H. S.', senderEmail: 'hekla@example.is' }),
      ],
      { identity: identity as any, personQuery: 'Hekla Birna' },
    );
    expect(ranked[0].communication.id).toBe('by-email');
  });

  it('a named project outranks an abbreviation, which outranks a stray token', () => {
    const context = {
      identity: identity as any,
      personQuery: 'Hekla Birna',
      projectId: PROJECT_ID,
      projectName: 'Menningarhús í Skagafirði',
      aliasKeys: [],
    };
    const named = rankCommunications(
      [row({ id: 'named', senderName: 'Hekla Birna', subject: 'Menningarhús í Skagafirði — fundur' })],
      context,
    );
    const abbrev = rankCommunications(
      [row({ id: 'abbrev', senderName: 'Hekla Birna', subject: 'M-hús — fundur' })],
      context,
    );
    expect(named[0].score).toBeGreaterThan(abbrev[0].score);
    expect(abbrev[0].projectMatch).toBe('abbreviation');
  });

  it('a topic-only match is NOT sufficient evidence', () => {
    const ranked = rankCommunications([row({ id: 'weak', subject: 'M-hús', bodyText: 'brunahólfun' })], {
      topic: 'brunahólfun',
    });
    expect(ranked.length).toBe(1);
    expect(ranked[0].score).toBeLessThan(SUFFICIENT_SCORE);
    expect(isSufficient(ranked)).toBe(false);
  });

  it('a hedged obligation is not in the search at all — this is ranking, not analysis', () => {
    // (Guarding the boundary: search never upgrades meaning; certainty is the
    // analysis layer's job and is validated there.)
    const ranked = rankCommunications(
      [row({ id: 'x', senderName: 'Hekla Birna Jónsdóttir', senderEmail: 'hekla@example.is', subject: 'M-hús' })],
      {
        identity: identity as any,
        personQuery: 'Hekla Birna',
        projectId: PROJECT_ID,
        projectName: 'Menningarhús í Skagafirði',
        aliasKeys: [],
      },
    );
    expect(ranked[0].reasons.join(' ')).toContain('exact address');
  });
});

describe('a provider-only row is honestly marked', () => {
  it('provisional rows carry a provider: id so nothing mistakes them for ledger rows', () => {
    const p = provisionalRow({ entryId: 'E-1', subject: 'x' } as any);
    expect(String(p.id)).toBe('provider:E-1');
    expect(p.externalId).toBe('E-1');
  });
});

describe('the review fixes hold', () => {
  it('an observed alias is NOT learned from messages that never name the token', async () => {
    // Two messages found by the person/topic passes do not make a shorthand:
    // the evidence for an alias is that messages NAME it. The old code counted
    // placements from every returned message, so a wrong mapping could be
    // learned permanently (only a user confirmation may move one).
    const outcome = await search({
      person: 'Hekla Birna',
      topic: 'brunahólfun',
      projectAlias: 'GXR', // never appears in any fixture message
    });
    expect(outcome.candidates.length).toBeGreaterThan(0);
    const aliasCalls = invoke.mock.calls.filter((c) => c[0] === 'assistant_alias_upsert');
    expect(aliasCalls).toHaveLength(0);
  });

  it('the read-back asks for the EXACT identities it found', async () => {
    await search({ person: 'Hekla Birna', topic: 'brunahólfun' });
    const readBack = invoke.mock.calls.filter(
      (c) => c[0] === 'communication_search' && Array.isArray(c[1]?.externalIds) && c[1].externalIds.length > 0,
    );
    // The search must not rely on "the newest 200 rows": a wide window can push
    // a found message below any row limit, which rendered a STORED message as
    // "not yet on the record".
    expect(readBack.length).toBeGreaterThan(0);
    expect(readBack[0][1].externalIds).toContain('E-1');
  });

  it('a register reference becomes a matching label AND a ledger pass', async () => {
    const { parseEntityRef } = await import('../lib/assistant/progressiveSearch');
    expect(parseEntityRef('RFI-031')).toMatchObject({ type: 'rfi', label: 'RFI-031' });
    expect(parseEntityRef('')).toBeNull();

    const { buildLedgerPasses, resolveClues } = await import('../lib/assistant/progressiveSearch');
    const resolved = resolveClues({ entityRef: 'RFI-031' }, world);
    expect(resolved.entity?.label).toBe('RFI-031');
    const passes = buildLedgerPasses({ entityRef: 'RFI-031' }, resolved);
    expect(passes.some((p) => p.criteria.text === 'RFI-031')).toBe(true);
  });
});

describe('read-only searches do not persist a mailbox side effect', () => {
  it('shows what the provider returned but writes nothing and cannot cite it', async () => {
    const outcome = await search({
      person: 'Hekla Birna',
      topic: 'brunahólfun í kjallara',
      persist: false,
    });

    // The mailbox was read and the mail was found — an absence would be a lie.
    expect(outcome.providerMatches).toBeGreaterThan(0);
    expect(outcome.candidates.length).toBeGreaterThan(0);
    // But no durable row was created and no canonical id was produced.
    expect(outcome.created).toBe(0);
    expect(outcome.persisted).toBe(false);
    expect(ledger).toHaveLength(0);
    expect(outcome.candidates.some((c) => String(c.communication.id).startsWith('provider:'))).toBe(
      true
    );

    // The user-facing text must say the messages were read but NOT saved.
    const text = renderSearchOutcome(outcome, {
      person: 'Hekla Birna',
      topic: 'brunahólfun í kjallara',
    });
    expect(text).toContain('NOT saved to the local communications ledger');
    expect(text).not.toContain('Nothing was changed.');
  });

  it('persists when the turn has write authority', async () => {
    const outcome = await search({
      person: 'Hekla Birna',
      topic: 'brunahólfun í kjallara',
      persist: true,
    });
    expect(outcome.persisted).toBe(true);
    expect(outcome.created).toBeGreaterThan(0);
    expect(ledger.length).toBeGreaterThan(0);
  });
});
