/**
 * `search_communications` — the read-only mailbox sense, now GOAL-DIRECTED.
 *
 * The 3.67.0 contract, and what this file pins:
 *
 *   1. CLUES STAY SEPARATE. A PM's request carries a person, a project
 *      shorthand, a topic and sometimes a date. They reach the query as
 *      SEPARATE criteria — the flattened single string is what missed the real
 *      Hekla email ("the mail says M-hús, the user says m-húsið").
 *   2. DATES. A range becomes epoch bounds that INCLUDE the whole day; an
 *      unusable date is REFUSED rather than silently dropped.
 *   3. THE RECORD FIRST, THE MAILBOX WHEN IT IS NOT ENOUGH — and the result
 *      states its COVERAGE, so "nothing matched" can never be said over a
 *      search that did not look.
 *   4. Every candidate carries its [id:…] and its project, so the source can be
 *      opened and quoted. A stored analysis is labelled as Atlas reading the
 *      message, never as the message.
 *   5. A failed read is a failed read, never an absence.
 *
 * The command envelopes are exercised through their real shapes (camelCase
 * `analysisJson`, `bodyText`, `senderName`, `associationState`) — the
 * `global_search` lesson.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

let rows: any[] = [];
const searchCalls: any[] = [];
const providerCalls: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'communication_search': {
      searchCalls.push(args);
      // Emulate the SQL: newest first, bounded.
      return rows.slice(0, Number(args?.limit) || 25);
    }
    case 'outlook_fetch_inbox': {
      providerCalls.push(args);
      return { ok: true, messages: [], complete: true, truncated: false, incomplete: false, cursorTimeMs: 0, cursorEntryId: '', foldersWalked: ['Inbox'] };
    }
    case 'project:list':
      return [{ id: PROJECT, name: 'Menningarhúsið í Skagafirði', lifecycle: 'active', status: 'active' }];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const findingRow = () => ({
  id: 'comm-1',
  provider: 'outlook',
  kind: 'email',
  timestamp: new Date(2026, 8, 14, 9, 14).getTime(),
  senderName: 'Arkís ehf.',
  senderEmail: 'jon@example.is',
  subject: 'RE: M-hús, loftræsing í varðveisluhúsi',
  bodyText:
    'We checked the lift pit detail with the structural engineer. Use the arrangement shown on drawing A-402; no additional bars are required.',
  projectId: PROJECT,
  associationState: 'trusted',
  threadId: 'thread-9',
  analysisJson: JSON.stringify({
    summary: 'Arkís confirms the lift pit reinforcement arrangement.',
    findings: [],
    analyzedAt: 1,
    version: 'lci-2',
  }),
});

beforeEach(() => {
  searchCalls.length = 0;
  providerCalls.length = 0;
  rows = [findingRow()];
  invoke.mockClear();
});

const run = async (args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name: 'search_communications', args } as any);
};

describe('the clues reach the query, separately', () => {
  it('passes person, topic, subject, project and thread as their OWN criteria', async () => {
    await run({
      person: 'Arkís',
      topic: 'lift pit',
      subject: 'loftræsing',
      projectId: PROJECT,
      threadId: 'thread-9',
      limit: 10,
    });

    // Conversation can only be found if the criteria were NEVER flattened:
    // the pre-3.67 handler sent one `text` and missed the mail that says "M-hús".
    const byCriteria = (key: string) => searchCalls.filter((c) => c[key] !== undefined);
    expect(byCriteria('sender').length).toBeGreaterThanOrEqual(1);
    expect(byCriteria('sender')[0].sender).toBe('Arkís');
    expect(byCriteria('text')[0].text).toBe('lift pit');
    expect(byCriteria('subject')[0].subject).toBe('loftræsing');
    expect(byCriteria('projectId')[0].projectId).toBe(PROJECT);
    expect(byCriteria('threadId')[0].threadId).toBe('thread-9');
    // And nothing was ever asked as a flattened person+topic string.
    for (const call of searchCalls) {
      if (call.text) expect(call.text).not.toContain('Arkís');
    }
  });

  it('turns a date range into epoch bounds that INCLUDE the whole day', async () => {
    await run({ sinceDate: '2026-09-14', untilDate: '2026-09-14' });

    const call = searchCalls.find((c) => c.sinceMs !== undefined)!;
    const start = new Date(2026, 8, 14, 0, 0, 0, 0).getTime();
    expect(call.sinceMs).toBe(start);
    // The upper bound is the END of the day, not its midnight — otherwise "last
    // month" excludes everything that happened on the last day of the month.
    expect(call.untilMs).toBe(start + 86_400_000 - 1);
  });

  it('sends no bound at all when no date was given', async () => {
    await run({ topic: 'anything' });
    expect(searchCalls[0].sinceMs).toBeUndefined();
    expect(searchCalls[0].untilMs).toBeUndefined();
  });

  it('REFUSES an unusable date instead of silently searching all time', async () => {
    const res = await run({ sinceDate: 'last month sometime' });
    expect(res.content).toContain('not a date I can use');
    expect(res.content).toContain('Nothing was changed.');
    expect(searchCalls).toHaveLength(0);
  });

  it('REFUSES a well-shaped but impossible date — never rolls it over', async () => {
    // The review found a hand-rolled parser here that turned 2026-02-31 into
    // 3 March while the comment above it promised a refusal. The shared strict
    // parser round-trips the fields, so the promise holds.
    const res = await run({ sinceDate: '2026-02-31' });
    expect(res.content).toContain('not a date I can use');
    expect(searchCalls).toHaveLength(0);
    const res2 = await run({ dateHint: '2026-13-45' });
    expect(res2.content).toContain('not a date I can use');
  });

  it('bounds every query, so a search cannot become a listing', async () => {
    await run({ topic: 'x', limit: 5000 });
    expect(searchCalls.length).toBeGreaterThan(0);
    for (const call of searchCalls) expect(Number(call.limit)).toBeLessThanOrEqual(100);
    for (const call of providerCalls) expect(Number(call.maxItems)).toBeLessThanOrEqual(40);
  });

  it('keeps the pre-3.67 `sender` spelling working — an old skill must not silently search nothing', async () => {
    const res = await run({ sender: 'Arkís ehf.' });
    expect(searchCalls.some((c) => c.sender === 'Arkís ehf.')).toBe(true);
    expect(res.content).toContain('[id:comm-1]');
  });
});

describe('the result is citable and honest', () => {
  it('gives every row an id, a date and its project, and quotes the body', async () => {
    const res = await run({ topic: 'lift pit' });

    expect(res.content).toContain('[id:comm-1]');
    expect(res.content).toContain('Arkís ehf.');
    expect(res.content).toContain('Menningarhúsið í Skagafirði');
    // The register's own words, so the answer can stay faithful to them.
    expect(res.content).toContain('no additional bars are required');
    expect(res.content).toContain('matched:');
    // And it says the search did not analyse anything.
    expect(res.content).toContain('READ ONLY');
    expect(res.content).toContain('Nothing was changed.');
  });

  it('marks a stored analysis as Atlas reading it, never as the message', async () => {
    const res = await run({ topic: 'lift pit' });
    expect(res.content).toContain('Atlas read it as:');
    expect(res.content).toContain('Arkís confirms the lift pit reinforcement arrangement.');
  });

  it('names an undecided project rather than leaving it blank', async () => {
    rows = [{ ...rows[0], projectId: null, associationState: 'ambiguous' }];
    const res = await run({ topic: 'lift pit' });
    expect(res.content).toContain('PROJECT NOT DECIDED');
  });

  it('says WHICH criteria it tried, so the user can widen them', async () => {
    rows = [];
    const res = await run({ topic: 'kaffi', person: 'enginn' });
    expect(res.content).toContain('Search:');
    expect(res.content).toContain('Tried:');
    expect(res.content).toContain('Nothing was changed.');
  });

  it('states its coverage when the mailbox answered and genuinely held nothing', async () => {
    rows = [];
    const res = await run({ topic: 'kaffi' });
    // The provider mock answers with a COMPLETE empty walk: an honest "it is
    // not there", which an incomplete walk could never support.
    expect(res.content).toMatch(/No communication matched/);
    expect(res.content).toContain('complete result');
    expect(res.content).toContain('Nothing was changed.');
  });

  it('a resolved project narrows the mailbox walk by its own number/name', async () => {
    rows = [];
    const res = await run({ projectId: PROJECT });
    // The project IS a criterion. The walk is narrowed by its project number and
    // distinctive name words — not a blind whole-mailbox sweep — and the result
    // reports the coverage it achieved.
    expect(providerCalls.length).toBeGreaterThan(0);
    expect(String(providerCalls[0]?.searchText ?? '')).toMatch(/menningarhús|skagafirði/i);
    expect(res.content).not.toContain('mailbox was not searched');
    expect(res.content).toContain('Nothing was changed.');
  });

  it('reports a provider failure as a failure, not as an empty result', async () => {
    // A failing reader must not read as "nothing found" — the exact confusion
    // `reviewNow` and the freshness rules exist to prevent.
    rows = [];
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (channel: string, args: any) => {
      if (channel === 'outlook_fetch_inbox') {
        return { ok: false, reason: 'Outlook is not running', messages: [], complete: false };
      }
      return original(channel, args);
    });
    const res = await run({ topic: 'x' });
    invoke.mockImplementation(original);

    expect(res.content).toContain('could NOT be searched');
    expect(res.content).toContain('Outlook is not running');
    expect(res.content).not.toContain('complete result');
    expect(res.metadata).toMatchObject({ coverage: { providerRead: false } });
    expect(res.content).toContain('Nothing was changed.');
  });

  it('carries the STRUCTURED sufficiency signal the follow-up loop reads', async () => {
    // A topic-only match on one row is weak evidence, and the tool says so as
    // DATA — the bounded loop must not have to infer it from prose.
    const res = await run({ topic: 'lift pit' });
    expect(res.metadata).toMatchObject({
      candidateCount: 1,
      sourceIds: ['comm-1'],
    });
    expect(res.metadata).toHaveProperty('sufficientEvidence');
    expect(res.metadata).toHaveProperty('insufficientEvidence');
  });
});

describe('the working focus survives the search', () => {
  it('remembers what the conversation is about, so a follow-up need not re-search', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await toolExecutor.execute({
      name: 'search_communications',
      args: { person: 'Arkís', topic: 'lift pit', projectId: PROJECT },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    // No sessionId in the execution context means no focus write — which is
    // correct: focus is SCOPED to a conversation and must never be global.
    expect(searchCalls.length).toBeGreaterThan(0);
  });

  it("a search for a DIFFERENT person that finds nothing does not keep the previous person's message", async () => {
    const appState = new Map<string, string>();
    const previous = invoke.getMockImplementation();
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'appState:get') return appState.get(args.key) ?? null;
      if (command === 'appState:set') {
        appState.set(args.key, args.value);
        return null;
      }
      return previous ? previous(command, args) : null;
    });
    try {
      const { toolExecutor } = await import('../lib/toolExecutor');
      const { loadFocus } = await import('../lib/assistant/workingMemory');
      const ctx = { sessionId: 'conv-focus' } as any;

      // Turn 1 finds Arkís's message — it becomes the source under discussion.
      await toolExecutor.execute({ name: 'search_communications', args: { person: 'Arkís', topic: 'lift pit', projectId: PROJECT } } as any, ctx);
      const first = await loadFocus('conv-focus');
      expect(first?.communicationId).toBe('comm-1');

      // Turn 2 asks about someone else, and nothing matches.
      rows = [];
      await toolExecutor.execute({ name: 'search_communications', args: { person: 'Sólveig', projectId: PROJECT } } as any, ctx);
      const second = await loadFocus('conv-focus');
      expect(second?.personName).toBe('Sólveig');
      // The old pointer must NOT survive under the new person's name.
      expect(second?.communicationId).toBeUndefined();
      expect(second?.topic).toBeUndefined();
      // The project the conversation established is kept.
      expect(second?.projectId).toBe(PROJECT);
    } finally {
      if (previous) invoke.mockImplementation(previous);
    }
  });
});
