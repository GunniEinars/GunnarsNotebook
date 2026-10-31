/**
 * The assistant senses, driven through the REAL executor.
 *
 * Three wiring facts these pin, each of which is invisible to `tsc` because
 * `invoke` returns `any`:
 *
 *   • `fetch_inbox` now writes what it read to the ONE `communications` ledger
 *     (manual reads used to evaporate, leaving chat and the loop with two
 *     memories of the same mailbox);
 *   • `check_calendar` reads through the ONE reader and reports the computed
 *     diff — and its `outlookEntryId` is the identity the sync later checks;
 *   • `sync_calendar` previews by default, writes only on `preview: false`,
 *     reports "not applied" whenever it changed nothing, and refuses an unknown
 *     project id instead of filtering everything away.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  projects: [] as any[],
  meetings: [] as any[],
  events: [] as any[],
  communications: [] as any[],
  activities: [] as any[],
  appState: {} as Record<string, string>,
  calls: [] as Array<{ command: string; args: any }>,
}));

const invoke = vi.fn(async (command: string, args: any) => {
  state.calls.push({ command, args });
  switch (command) {
    case 'outlook_fetch_calendar':
      return {
        ok: true,
        meetings: state.meetings.map((m) => ({ ...m })),
        scanned: state.meetings.length,
        truncated: false,
        incomplete: false,
        complete: true,
        cursorStartMs: 0,
        cursorEntryId: '',
      };
    case 'outlook_fetch_inbox':
      return {
        ok: true,
        messages: [
          {
            entryId: 'MAIL-1',
            conversationId: 'C-1',
            receivedAt: Date.now() - 3_600_000,
            receivedText: 'í dag',
            senderName: 'Jón',
            senderEmail: 'jon@verkis.is',
            toRecipients: 'gunnar@verkis.is',
            subject: 'Svör við RFI-031',
            body: 'Hér er svarið.',
            unread: true,
            hasAttachments: false,
            attachments: [],
          },
        ],
        scanned: 1,
        truncated: false,
        incomplete: false,
        complete: true,
        cursorTimeMs: 0,
        cursorEntryId: '',
        hoursBack: 24,
      };
    case 'communication_upsert': {
      const incoming = args?.data ?? args;
      const existing = state.communications.find(
        (c) => c.provider === (incoming.provider ?? 'outlook') && c.externalId === incoming.externalId,
      );
      if (existing) return { record: { ...existing }, created: false };
      const row = { id: `comm_${state.communications.length + 1}`, ...incoming, analysisState: 'pending', analysisAttempts: 0 };
      state.communications.push(row);
      return { record: { ...row }, created: true };
    }
    case 'communication_list':
      return state.communications.map((c) => ({ ...c }));
    case 'communication_pending_analysis':
      return [];
    case 'project:list':
      return state.projects.map((p) => ({ ...p }));
    case 'project:get':
      return state.projects.find((p) => p.id === (typeof args === 'string' ? args : args?.id)) ?? null;
    case 'emailIntel:list':
      return [];
    case 'event_list':
      return state.events.filter((e) => !args?.projectId || e.projectId === args.projectId).map((e) => ({ ...e }));
    case 'event_create': {
      const row = { id: `ev-${state.events.length + 1}`, ...args };
      state.events.push(row);
      return { ...row };
    }
    case 'atlas_activity_list':
      return state.activities.map((a) => ({ ...a }));
    case 'appState:get':
      return state.appState[String(args?.key)] ?? null;
    case 'appState:set':
      state.appState[String(args?.key)] = String(args?.value ?? '');
      return true;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

const PROJECT = 'aaaaaaaa-0000-4000-8000-00000000000a';
const reviewedScope = (ids: string[] = ['E-1']) => ({ projectId: PROJECT, outlookEntryIds: ids });

function meeting(overrides: Record<string, unknown> = {}) {
  // Anchored to local noon today: safely inside a "today" window whatever time
  // the suite runs at, so the test cannot expire at 23:30.
  const d = new Date();
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime();
  return {
    entryId: 'E-1',
    globalId: 'G-1',
    subject: '24017 samræming',
    startAt: start,
    endAt: start + 3_600_000,
    startText: '',
    location: 'Verkís',
    organizerName: 'Gunnar',
    requiredAttendees: 'Jón',
    body: 'Dagskrá.',
    isRecurring: false,
    ...overrides,
  };
}

const run = async (name: string, args: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return (await toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['sync_calendar']),
  })) as { content: string; metadata?: any };
};

beforeEach(() => {
  state.projects = [
    { id: PROJECT, name: 'Menningarhús', projectNr: '24017', status: 'active', lifecycle: 'active' },
  ];
  state.meetings = [meeting()];
  state.events = [];
  state.communications = [];
  state.activities = [
    {
      id: 'act_1',
      projectId: PROJECT,
      eventType: 'communication.entity_linked',
      title: 'An email was linked to this project',
      summary: 'An email was linked to this project: "Svör við RFI-031".',
      // Anchored to local noon today for the same reason `meeting()` is: a
      // fixture one hour in the past falls OUTSIDE "today" when the suite runs
      // just after midnight, and the test then reads as a broken feature.
      createdAt: (() => {
        const d = new Date();
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime();
      })(),
    },
  ];
  state.appState = {};
  state.calls = [];
  invoke.mockClear();
});

describe('fetch_inbox — a manual read becomes durable', () => {
  it('writes every read message to the communications ledger, keyed on the provider id', async () => {
    const result = await run('fetch_inbox', { hoursBack: 24 });

    const upserts = state.calls.filter((c) => c.command === 'communication_upsert');
    expect(upserts).toHaveLength(1);
    expect(upserts[0].args.data.provider).toBe('outlook');
    expect(upserts[0].args.data.externalId).toBe('MAIL-1');
    expect(state.communications).toHaveLength(1);
    expect(result.content).toContain('new on the communications record');
  });

  it('re-reading the same window reuses the record instead of duplicating it', async () => {
    await run('fetch_inbox', { hoursBack: 24 });
    await run('fetch_inbox', { hoursBack: 24 });
    expect(state.communications).toHaveLength(1);
  });
});

describe('check_calendar — a real read with a computed diff', () => {
  it('asks the reader for an EXPLICIT bounded interval resolved by the app', async () => {
    await run('check_calendar', { range: 'today' });
    const call = state.calls.find((c) => c.command === 'outlook_fetch_calendar');
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    expect(call?.args.windowStartMs).toBe(midnight.getTime());
    expect(call?.args.windowEndMs).toBeGreaterThan(midnight.getTime());
  });

  it('a BACKWARD window sends backward bounds — no forward-only fake', async () => {
    await run('check_calendar', { range: 'yesterday' });
    const call = state.calls.find((c) => c.command === 'outlook_fetch_calendar');
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    expect(call?.args.windowEndMs).toBe(midnight.getTime() - 1);
    expect(call?.args.windowStartMs).toBeLessThan(call?.args.windowEndMs as number);
  });

  it('reports the missing meeting and ingests it into the shared ledger', async () => {
    const result = await run('check_calendar', { range: 'today' });

    expect(result.content).toContain('NOT in Dagatal');
    expect(result.content).toContain('1 missing');
    expect(result.content).toContain('project: Menningarhús');
    expect(state.communications.map((c) => c.externalId)).toEqual(['E-1']);
  });

  it('marks a meeting already carrying its Outlook identity as present', async () => {
    state.events = [{ id: 'ev-9', projectId: PROJECT, outlookEntryId: 'E-1' }];
    const result = await run('check_calendar', { range: 'today' });
    expect(result.content).toContain('already in Dagatal');
    expect(result.content).toContain('0 missing');
  });
});

describe('sync_calendar — preview first, exactly once, never guessed', () => {
  it('previews by default: nothing is created and the result reads as not-applied', async () => {
    const result = await run('sync_calendar', { range: 'today' });

    expect(result.content).toContain('Would create 1 event(s)');
    expect(result.content).toContain('Nothing has been created yet');
    expect(result.metadata?.notApplied).toBe(true);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('creates exactly the missing meeting on preview:false for ONE named project', async () => {
    const result = await run('sync_calendar', { range: 'today', preview: false, projectId: PROJECT, _reviewedSyncScope: reviewedScope() });

    const creates = state.calls.filter((c) => c.command === 'event_create');
    expect(creates).toHaveLength(1);
    expect(creates[0].args.outlookEntryId).toBe('E-1');
    expect(creates[0].args.projectId).toBe(PROJECT);
    expect(result.content).toContain('Created 1 event(s)');
    expect(result.content).toContain('Verified');
    expect(result.metadata?.notApplied).toBeUndefined();
  });

  it('a repeat sync creates nothing', async () => {
    await run('sync_calendar', { range: 'today', preview: false, projectId: PROJECT, _reviewedSyncScope: reviewedScope() });
    const second = await run('sync_calendar', { range: 'today', preview: false, projectId: PROJECT, _reviewedSyncScope: reviewedScope() });

    expect(state.calls.filter((c) => c.command === 'event_create')).toHaveLength(1);
    expect(second.content).toContain('Nothing was created');
    expect(second.metadata?.notApplied).toBe(true);
  });

  it('refuses an unknown project id rather than filtering every row away', async () => {
    const result = await run('sync_calendar', { range: 'today', preview: false, projectId: 'nope' });
    expect(result.content).toContain('no project has the id');
    expect(result.metadata?.notApplied).toBe(true);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('never creates an ambiguous meeting, in any scope', async () => {
    state.projects.push({ id: 'bbbbbbbb-0000-4000-8000-00000000000b', name: 'Borgartún 12', projectNr: '22104', status: 'active' });
    state.meetings = [meeting({ entryId: 'E-X', subject: 'Menningarhús og Borgartún 12 sameiginlegur fundur' })];

    const result = await run('sync_calendar', { range: 'today', preview: false, projectId: PROJECT, _reviewedSyncScope: reviewedScope(['E-X']) });
    expect(result.content).toContain('could not be safely matched to one project');
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });
});

describe('list_atlas_activity — answered from the record', () => {
  it('renders the recorded action with its project name', async () => {
    const result = await run('list_atlas_activity', { range: 'today' });
    expect(result.content).toContain('1 recorded');
    expect(result.content).toContain('An email was linked to this project');
    expect(result.content).toContain('Menningarhús');
  });

  it('says nothing was recorded instead of inventing a summary', async () => {
    state.activities = [];
    const result = await run('list_atlas_activity', { range: 'today' });
    expect(result.content).toContain('nothing recorded');
  });
});
