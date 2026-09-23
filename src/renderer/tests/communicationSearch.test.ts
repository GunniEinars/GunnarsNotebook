/**
 * `search_communications` — the read-only mailbox sense.
 *
 * Two things are being pinned, and only one of them is about search:
 *
 *   1. The criteria a PM actually uses (who, when, subject, project, thread,
 *      text) reach a bounded query, dates become epoch bounds, and an
 *      unusable date is REFUSED rather than silently dropped — a search that
 *      quietly widens to all time answers a different question.
 *   2. The result carries the [id:…] of every row, so the source can be opened
 *      and quoted. A search that returns prose Atlas cannot cite is a second
 *      representation of the mail, which is exactly what this release forbids.
 *
 * The Rust command itself is exercised through its real envelope: the fixture
 * rows are shaped like `communication_list`/`communication_search` return them
 * (camelCase `analysisJson`, `bodyText`, `senderName`, `associationState`), not
 * like anything invented here — the `global_search` lesson.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

let rows: any[] = [];
const searchCalls: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'communication_search': {
      searchCalls.push(args);
      // Emulate the SQL: newest first, bounded.
      return rows.slice(0, Number(args?.limit) || 25);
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

beforeEach(() => {
  searchCalls.length = 0;
  rows = [
    {
      id: 'comm-1',
      provider: 'outlook',
      kind: 'email',
      timestamp: new Date(2026, 8, 14, 9, 14).getTime(),
      senderName: 'Arkís ehf.',
      senderEmail: 'birgir@arkis.is',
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
        version: 'v1',
      }),
    },
  ];
  invoke.mockClear();
});

const run = async (args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name: 'search_communications', args } as any);
};

describe('the criteria reach the query', () => {
  it('passes text, sender, subject, project, thread and kind through', async () => {
    await run({
      text: 'lift pit',
      sender: 'Arkís',
      subject: 'loftræsing',
      projectId: PROJECT,
      threadId: 'thread-9',
      kind: 'email',
      limit: 10,
    });

    expect(searchCalls).toHaveLength(1);
    expect(searchCalls[0]).toMatchObject({
      text: 'lift pit',
      sender: 'Arkís',
      subject: 'loftræsing',
      projectId: PROJECT,
      threadId: 'thread-9',
      kind: 'email',
      limit: 10,
    });
  });

  it('turns a date range into epoch bounds that INCLUDE the whole day', async () => {
    await run({ sinceDate: '2026-09-14', untilDate: '2026-09-14' });

    const call = searchCalls[0];
    const start = new Date(2026, 8, 14, 0, 0, 0, 0).getTime();
    expect(call.sinceMs).toBe(start);
    // The upper bound is the END of the day, not its midnight — otherwise "last
    // month" excludes everything that happened on the last day of the month.
    expect(call.untilMs).toBe(start + 86_400_000 - 1);
  });

  it('sends no bound at all when no date was given', async () => {
    await run({ text: 'anything' });
    expect(searchCalls[0].sinceMs).toBeUndefined();
    expect(searchCalls[0].untilMs).toBeUndefined();
  });

  it('REFUSES an unusable date instead of silently searching all time', async () => {
    const res = await run({ sinceDate: 'last month sometime' });
    expect(res.content).toContain('not a date I can use');
    expect(res.content).toContain('Nothing was changed.');
    expect(searchCalls).toHaveLength(0);
  });

  it('caps the limit, so a search cannot become a listing', async () => {
    await run({ text: 'x', limit: 5000 });
    expect(searchCalls[0].limit).toBe(50);
    expect((await run({ text: 'x', limit: 0 })).content).toContain('Menningarhúsið');
    expect(searchCalls[1].limit).toBe(20); // 0 is not a limit, it is absent
  });
});

describe('the result is citable and honest', () => {
  it('gives every row an id, a date and its project, and quotes the body', async () => {
    const res = await run({ text: 'lift pit' });

    expect(res.content).toContain('[id:comm-1]');
    expect(res.content).toContain('Arkís ehf.');
    expect(res.content).toContain('Menningarhúsið í Skagafirði');
    // The register's own words, so the answer can stay faithful to them.
    expect(res.content).toContain('no additional bars are required');
    // And it says the search did not analyse anything.
    expect(res.content).toContain('READ ONLY');
    expect(res.content).toContain('nothing has been changed');
  });

  it('marks a stored analysis as Atlas reading it, never as the message', async () => {
    const res = await run({ text: 'lift pit' });
    expect(res.content).toContain('Atlas read it as:');
    expect(res.content).toContain('Arkís confirms the lift pit reinforcement arrangement.');
  });

  it('says WHICH criteria found nothing, so the user can widen them', async () => {
    rows = [];
    const res = await run({ text: 'kaffi', sender: 'enginn', sinceDate: '2026-01-01' });
    // The record has nothing, so the MAILBOX is searched too (3.66.1) — and
    // this fixture's reader cannot answer, which is a FAILED READ, never
    // "there is no such email". Both facts are stated.
    expect(res.content).toMatch(/could NOT be searched|No communications match/);
    expect(res.content).toContain('failed read');
    // Ambiguity between "nothing matched" and "could not look" is the honesty
    // contract: this branch is the latter and says so.
    expect(res.content).toContain('Nothing was changed.');
  });

  it('searches the MAILBOX when the record has nothing, and says which found it', async () => {
    rows = [];
    // A reader that answers with an empty, COMPLETE walk: the honest "the
    // mailbox has no such message", which an incomplete walk could not support.
    const { toolExecutor } = await import('../lib/toolExecutor');
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (channel: string, args: any) => {
      if (channel === 'outlook_fetch_inbox') {
        return { ok: true, messages: [], complete: true, truncated: false, incomplete: false, cursorTimeMs: 0, cursorEntryId: '' };
      }
      return original(channel, args);
    });
    const res = await toolExecutor.execute({ name: 'search_communications', args: { text: 'kaffi' } } as any);
    invoke.mockImplementation(original);

    expect(res.content).toContain('No communications match the criteria on record OR in the mailbox itself');
    expect(res.content).toContain('the whole window was searched');
    expect(res.content).toContain('Nothing was changed.');
  });

  it('says which criteria were applied when it searched only the record', async () => {
    rows = [];
    const res = await run({ kind: 'email', projectId: 'p-1' });
    // No text/sender/subject criteria means no mailbox walk is warranted — a
    // bare "list everything" must not become a bounded sweep of the mailbox.
    expect(res.content).toContain('No communications match');
    expect(res.content).toContain('kind email');
    expect(res.content).toContain('not been read yet');
    expect(res.content).toContain('refresh the mailbox first');
  });

  it('reports a provider failure as a failure, not as an empty result', async () => {
    // A throw from the command must not read as "nothing found" — that is the
    // exact confusion `reviewNow` and the freshness rules exist to prevent.
    const { toolExecutor } = await import('../lib/toolExecutor');
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementationOnce(async () => {
      throw new Error('database is locked');
    });
    const res = await toolExecutor.execute({ name: 'search_communications', args: { text: 'x' } } as any);
    invoke.mockImplementation(original);

    expect(res.content).toContain('could not be run');
    expect(res.content).toContain('database is locked');
    expect(res.metadata).toMatchObject({ isError: true });
  });

  it('names an undecided project rather than leaving it blank', async () => {
    rows = [{ ...rows[0], projectId: null, associationState: 'ambiguous' }];
    const res = await run({ text: 'lift pit' });
    expect(res.content).toContain('PROJECT NOT DECIDED');
  });
});
