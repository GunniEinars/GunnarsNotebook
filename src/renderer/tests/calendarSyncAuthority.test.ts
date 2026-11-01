/**
 * M2-A — the Outlook → Dagatal sync's AUTHORITY boundary.
 *
 * The prior operational review found one specific defect: `sync_calendar` could
 * create calendar events across every project the association engine matched,
 * without validating the lifecycle/write authority of each destination. These
 * tests pin the correction at the two seams that actually decide it:
 *
 *   • `syncCalendarWindow` — per-destination authority, re-read immediately
 *     before each write, plus a bounded reviewed scope;
 *   • the REAL `toolExecutor` — a confirmed sync must name ONE project, the
 *     approval card states the project and the eligible count, and the approved
 *     execution cannot grow beyond the candidate set the person reviewed.
 *
 * Nothing here touches Outlook, a real database or a live calendar: the reader
 * is the existing `read` dependency seam, and the executor's IPC is mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const P_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const P_B = 'bbbbbbbb-0000-4000-8000-00000000000b';

// ── The mocked IPC surface (executor-level tests only) ───────────────────────

const state = vi.hoisted(() => ({
  projects: [] as any[],
  meetings: [] as any[],
  events: [] as any[],
  calls: [] as Array<{ command: string; args: any }>,
  communications: [] as any[],
  appState: {} as Record<string, string>,
  failProjectGet: false,
}));

const invoke = vi.fn(async (command: string, args: any) => {
  state.calls.push({ command, args });
  switch (command) {
    case 'project:list':
      return state.projects.map((p) => ({ ...p }));
    case 'project:get':
      if (state.failProjectGet) throw new Error('database is locked');
      return state.projects.find((p) => p.id === (typeof args === 'string' ? args : args?.id)) ?? null;
    case 'outlook_fetch_calendar':
      return {
        ok: true,
        meetings: state.meetings
          .filter((m) => {
            const start = Number(args?.windowStartMs ?? 0);
            const end = Number(args?.windowEndMs ?? 0);
            if (!start || !end) return true;
            return Number(m.startAt) >= start && Number(m.startAt) <= end;
          })
          .map((m) => ({ ...m })),
        scanned: state.meetings.length,
        truncated: false,
        incomplete: false,
        complete: true,
        cursorStartMs: 0,
        cursorEntryId: '',
      };
    case 'event_list':
      return state.events
        .filter((e) => !args?.projectId || e.projectId === args.projectId)
        .map((e) => ({ ...e }));
    case 'event_create': {
      const row = { id: `ev-${state.events.length + 1}`, ...args };
      state.events.push(row);
      return { ...row };
    }
    case 'communication_list':
      return state.communications.map((c) => ({ ...c }));
    case 'communication_upsert': {
      const incoming = args?.data ?? args;
      const existing = state.communications.find(
        (c) => c.provider === (incoming.provider ?? 'outlook') && c.externalId === incoming.externalId,
      );
      if (existing) return { record: { ...existing }, created: false };
      const row = {
        id: `comm_${state.communications.length + 1}`,
        ...incoming,
        analysisState: 'pending',
        analysisAttempts: 0,
        analysisVersion: '',
      };
      state.communications.push(row);
      return { record: { ...row }, created: true };
    }
    case 'emailIntel:list':
      return [];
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

import {
  renderCalendarSync,
  syncCalendarWindow,
  type CalendarProjectWriteAuthority,
  type CalendarReadResult,
  type CalendarSenseDeps,
  type ExistingEvent,
} from '../lib/calendarSense';
import type { CalendarMeeting } from '../lib/calendarWatcher';
import {
  pollCalendar,
  __resetCalendarRecommendations,
  type CalendarBatchResult,
} from '../lib/calendarWatcher';
import type { ProjectRef } from '../lib/projectTextMatch';

const projectA: ProjectRef = { id: P_A, name: 'Menningarhús', projectNr: '24017' };
const projectB: ProjectRef = { id: P_B, name: 'Borgartún 12', projectNr: '22104' };

function todayNoon(): number {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime();
}

function meeting(overrides: Partial<CalendarMeeting> = {}): CalendarMeeting {
  const start = todayNoon();
  return {
    entryId: 'E-A',
    globalId: 'G-A',
    subject: '24017 samræming',
    startAt: start,
    endAt: start + 3_600_000,
    startText: '',
    location: 'Verkís',
    organizerName: 'Gunnar',
    requiredAttendees: 'Jón',
    body: '',
    isRecurring: false,
    ...overrides,
  };
}

interface Harness {
  deps: CalendarSenseDeps;
  meetings: CalendarMeeting[];
  /** Change a destination's authority after a preview (the real race). */
  setAuthority: (projectId: string, value: CalendarProjectWriteAuthority) => void;
  /** Complete the approval's reviewed scope from what is missing right now. */
  reviewedScope: (projectId: string, entryIds?: string[]) => { projectId: string; outlookEntryIds: string[] };
  createEvent: ReturnType<typeof vi.fn>;
  events: Map<string, ExistingEvent[]>;
  projectIdsCreated: () => string[];
}

function harness(meetings: CalendarMeeting[]): Harness {
  const authority = new Map<string, CalendarProjectWriteAuthority>();
  const events = new Map<string, ExistingEvent[]>();
  let nextId = 1;

  const createEvent = vi.fn(async (payload: Record<string, unknown>) => {
    const projectId = String(payload.projectId ?? '');
    const row: ExistingEvent = {
      id: `ev-${nextId++}`,
      outlookEntryId: String(payload.outlookEntryId ?? ''),
      outlookOccurrenceKey: String(payload.outlookOccurrenceKey ?? ''),
    };
    const list = events.get(projectId) ?? [];
    list.push(row);
    events.set(projectId, list);
    return row;
  });

  const deps: CalendarSenseDeps = {
    read: async (): Promise<CalendarReadResult> => ({
      ok: true,
      reason: '',
      meetings,
      complete: true,
      truncated: false,
      scanned: meetings.length,
      ingested: meetings.length,
      refreshed: 0,
      failed: 0,
    }),
    listProjects: async () => [projectA, projectB],
    loadKnownContacts: async () => new Map<string, string[]>(),
    loadThreadProjects: async () => new Map<string, string>(),
    resolveEntityProjects: async () => [],
    authorizeProject: async (projectId) => authority.get(projectId) ?? { writable: true },
    eventsForProject: async (projectId) => events.get(projectId) ?? [],
    createEvent,
  };

  return {
    deps,
    meetings,
    setAuthority: (projectId, value) => authority.set(projectId, value),
    reviewedScope: (projectId, entryIds) => ({
      projectId,
      outlookEntryIds:
        entryIds ??
        meetings
          .map((m) => m.entryId)
          .filter((id) => id.startsWith('E-')),
    }),
    createEvent,
    events,
    projectIdsCreated: () =>
      [...events.entries()].filter(([, rows]) => rows.length > 0).map(([projectId]) => projectId),
  };
}

// ── Pure sync-authority rules ────────────────────────────────────────────────

describe('M2-A — every destination is authorised before a write', () => {
  it('1. an Active project receives its missing event', async () => {
    const h = harness([meeting()]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: h.reviewedScope(P_A),
      ...h.deps,
    });

    expect(result.created).toHaveLength(1);
    expect(h.createEvent).toHaveBeenCalledTimes(1);
    expect(h.projectIdsCreated()).toEqual([P_A]);
  });

  it('2. a Frozen project is excluded from the preview and never written', async () => {
    const h = harness([meeting()]);
    h.setAuthority(P_A, { writable: false, reason: '"Menningarhús" is frozen' });
    const preview = await syncCalendarWindow({ window: { startMs: 0, endMs: 1, label: 'today' }, projectId: P_A, ...h.deps });

    expect(preview.analysis.diff.blocked).toHaveLength(1);
    expect(preview.analysis.diff.missing).toHaveLength(0);
    expect(renderCalendarSync(preview)).toContain('frozen');
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('3. a Closed project is excluded from the preview and never written', async () => {
    const h = harness([meeting()]);
    h.setAuthority(P_A, { writable: false, reason: '"Menningarhús" is closed' });
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: h.reviewedScope(P_A),
      ...h.deps,
    });

    expect(result.created).toHaveLength(0);
    expect(result.blocked[0].reason).toContain('closed');
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('4. an unknown destination is refused, never written', async () => {
    const h = harness([meeting()]);
    h.setAuthority(P_A, { writable: false, reason: 'the project no longer exists' });
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: h.reviewedScope(P_A),
      ...h.deps,
    });

    expect(result.created).toHaveLength(0);
    expect(result.blocked[0].reason).toContain('no longer exists');
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('5. an ambiguous project match is never written', async () => {
    const h = harness([meeting({ entryId: 'E-X', subject: 'Menningarhús og Borgartún 12 sameiginlegur fundur' })]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: h.reviewedScope(P_A),
      ...h.deps,
    });

    expect(result.analysis.diff.ambiguous).toHaveLength(1);
    expect(result.created).toHaveLength(0);
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('6. an unscoped multi-project confirmed sync is refused outright', async () => {
    const h = harness([meeting(), meeting({ entryId: 'E-B', subject: '22104 Borgartún 12 fundur' })]);
    const result = await syncCalendarWindow({ window: { startMs: 0, endMs: 1, label: 'today' }, preview: false, ...h.deps });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('must name ONE project');
    expect(result.created).toHaveLength(0);
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('7. a lifecycle change AFTER the preview is refused at write time', async () => {
    const h = harness([meeting()]);
    const preview = await syncCalendarWindow({ window: { startMs: 0, endMs: 1, label: 'today' }, projectId: P_A, ...h.deps });
    expect(preview.analysis.diff.missing).toHaveLength(1);

    // The user freezes the project between the preview and the confirmation.
    h.setAuthority(P_A, { writable: false, reason: '"Menningarhús" is frozen' });
    const confirmed = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: h.reviewedScope(P_A),
      ...h.deps,
    });

    expect(confirmed.created).toHaveLength(0);
    expect(confirmed.blocked).toHaveLength(1);
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('8. a reviewed approval cannot be re-aimed at another project', async () => {
    const h = harness([meeting(), meeting({ entryId: 'E-B', subject: '22104 Borgartún 12 fundur' })]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_B,
      reviewedScope: { projectId: P_A, outlookEntryIds: ['E-A'] },
      ...h.deps,
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('different project');
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('8b. a candidate that moved to another project is not silently retargeted', async () => {
    const h = harness([meeting({ entryId: 'E-A', subject: '24017 samræming' })]);
    // Review pA/E-A, then the meeting's text comes to match pB only.
    h.meetings.splice(0, 1, meeting({ entryId: 'E-A', subject: '22104 Borgartún 12 fundur' }));
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: { projectId: P_A, outlookEntryIds: ['E-A'] },
      ...h.deps,
    });

    expect(result.created).toHaveLength(0);
    expect(h.createEvent).not.toHaveBeenCalled();
    // D3 — the moved occurrence is named, not dropped.
    expect(result.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: 'E-A', state: 'changed_project' }),
    ]);
  });

  it('9. a mixed eligible/blocked window is previewed truthfully and writes only the eligible project', async () => {
    const h = harness([meeting(), meeting({ entryId: 'E-B', subject: '22104 Borgartún 12 fundur' })]);
    h.setAuthority(P_B, { writable: false, reason: '"Borgartún 12" is closed' });

    const preview = await syncCalendarWindow({ window: { startMs: 0, endMs: 1, label: 'today' }, ...h.deps });
    const text = renderCalendarSync(preview);
    expect(preview.analysis.diff.missing.map((r) => r.meeting.entryId)).toEqual(['E-A']);
    expect(preview.analysis.diff.blocked.map((r) => r.meeting.entryId)).toEqual(['E-B']);
    expect(text).toContain('excluded');
    expect(text).toContain('closed');

    const confirmed = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: h.reviewedScope(P_A),
      ...h.deps,
    });
    expect(confirmed.created.map((c) => c.outlookEntryId)).toEqual(['E-A']);
    expect(h.projectIdsCreated()).toEqual([P_A]);
  });

  it('10. an approval never creates occurrences outside its reviewed scope', async () => {
    const h = harness([meeting({ entryId: 'E-A' }), meeting({ entryId: 'E-B' })]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: { projectId: P_A, outlookEntryIds: ['E-A'] },
      ...h.deps,
    });

    expect(result.created.map((c) => c.outlookEntryId)).toEqual(['E-A']);
    expect(result.outsideReviewedScope).toEqual(['E-B']);
    expect(h.createEvent).toHaveBeenCalledTimes(1);
  });

  it('11. a repeated sync never duplicates', async () => {
    const h = harness([meeting()]);
    const opts = {
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: h.reviewedScope(P_A),
      ...h.deps,
    };
    await syncCalendarWindow(opts);
    const second = await syncCalendarWindow(opts);

    expect(h.createEvent).toHaveBeenCalledTimes(1);
    expect(second.created).toHaveLength(0);
    expect(second.analysis.diff.alreadyInDagatal).toBe(1);
    expect(second.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: 'E-A', state: 'already_present' }),
    ]);
  });

  // ── D2 — a confirmed write is FAIL-CLOSED on the reviewed scope ────────────

  it('D2-1. a confirmed sync with NO reviewed scope is refused, and writes nothing', async () => {
    const h = harness([meeting()]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      ...h.deps,
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('reviewed occurrences');
    expect(result.created).toHaveLength(0);
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('D2-2. a malformed scope type, empty list and duplicate ids are all refused', async () => {
    const cases: Array<Record<string, unknown>> = [
      { projectId: P_A, outlookEntryIds: 'E-A' },
      { projectId: P_A, outlookEntryIds: [] },
      { projectId: P_A, outlookEntryIds: ['E-A', 'E-A'] },
      { projectId: '', outlookEntryIds: ['E-A'] },
    ];
    for (const reviewedScope of cases) {
      const h = harness([meeting()]);
      const result = await syncCalendarWindow({
        window: { startMs: 0, endMs: 1, label: 'today' },
        preview: false,
        projectId: P_A,
        reviewedScope: reviewedScope as any,
        ...h.deps,
      });
      expect(result.ok, JSON.stringify(reviewedScope)).toBe(false);
      expect(h.createEvent, JSON.stringify(reviewedScope)).not.toHaveBeenCalled();
    }
  });

  // ── D3 — every reviewed occurrence is accounted for ────────────────────────

  it('D3-1. a reviewed occurrence that is already present is reported as such', async () => {
    const h = harness([meeting({ entryId: 'E-A' })]);
    h.events.set(P_A, [{ id: 'ev-existing', outlookEntryId: 'E-A' }]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: h.reviewedScope(P_A),
      ...h.deps,
    });

    expect(result.created).toHaveLength(0);
    expect(result.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: 'E-A', state: 'already_present' }),
    ]);
    expect(renderCalendarSync(result)).toContain('every reviewed occurrence is already in Dagatal');
  });

  it('D3-2. a reviewed occurrence that vanished is named, never claimed as already synced', async () => {
    const h = harness([meeting({ entryId: 'E-A' })]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: { projectId: P_A, outlookEntryIds: ['E-GONE'] },
      ...h.deps,
    });

    expect(result.created).toHaveLength(0);
    expect(result.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: 'E-GONE', state: 'not_in_window' }),
    ]);
    const text = renderCalendarSync(result);
    expect(text).toContain('E-GONE');
    expect(text).toContain('not present in the selected Outlook window');
    expect(text).not.toContain('every missing event had already been synced');
  });

  it('D3-3. a reviewed occurrence that becomes ambiguous is named', async () => {
    const h = harness([meeting({ entryId: 'E-X', subject: 'Menningarhús og Borgartún 12 sameiginlegur fundur' })]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: { projectId: P_A, outlookEntryIds: ['E-X'] },
      ...h.deps,
    });

    expect(result.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: 'E-X', state: 'ambiguous' }),
    ]);
    expect(renderCalendarSync(result)).toContain('E-X');
  });

  it('D3-4. a NEW occurrence outside the review is not created, and is distinguished from reviewed ones', async () => {
    const h = harness([meeting({ entryId: 'E-A' }), meeting({ entryId: 'E-NEW' })]);
    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: { projectId: P_A, outlookEntryIds: ['E-A'] },
      ...h.deps,
    });

    expect(result.created.map((c) => c.outlookEntryId)).toEqual(['E-A']);
    expect(result.outsideReviewedScope).toEqual(['E-NEW']);
    const text = renderCalendarSync(result);
    expect(text).toContain('NOT part of this approval');
    expect(text).toContain('E-NEW');
    expect(text).toContain('Created 1 event(s)');
    expect(text).not.toContain('Created 2 event(s)');
  });

  it('D3-5. mixed created / already / blocked / not-found outcomes are all accounted for', async () => {
    const h = harness([
      meeting({ entryId: 'E-A' }),
      meeting({ entryId: 'E-B' }),
      meeting({ entryId: 'E-C' }),
    ]);
    h.events.set(P_A, [{ id: 'ev-existing', outlookEntryId: 'E-B' }]);
    // analysis call 1: writable; E-A call 2: writable; E-C call 3: refused.
    // E-B is already in Dagatal, so it never reaches the authority check.
    let authorityCalls = 0;
    h.deps.authorizeProject = async () => {
      authorityCalls += 1;
      return authorityCalls <= 2
        ? { writable: true }
        : { writable: false, reason: '"Menningarhús" is frozen' };
    };

    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'today' },
      preview: false,
      projectId: P_A,
      reviewedScope: { projectId: P_A, outlookEntryIds: ['E-A', 'E-B', 'E-C', 'E-GONE'] },
      ...h.deps,
    });

    expect(result.created.map((c) => c.outlookEntryId)).toEqual(['E-A']);
    const byId = new Map(result.reviewedOutcomes.map((o) => [o.outlookEntryId, o.state]));
    expect(byId.get('E-A')).toBe('created');
    expect(byId.get('E-B')).toBe('already_present');
    expect(byId.get('E-C')).toBe('blocked_authority');
    expect(byId.get('E-GONE')).toBe('not_in_window');
    const text = renderCalendarSync(result);
    expect(text).toContain('E-C');
    expect(text).toContain('E-GONE');
    expect(text).toContain('frozen');
  });
});

// ── The real executor: scope requirement + approval truthfulness ────────────

function executorMeeting(entryId = 'E-1'): Record<string, unknown> {
  const start = todayNoon();
  return {
    entryId,
    globalId: `G-${entryId}`,
    subject: '24017 samræming',
    startAt: start,
    endAt: start + 3_600_000,
    startText: '',
    location: 'Verkís',
    organizerName: 'Gunnar',
    requiredAttendees: 'Jón',
    body: '',
    isRecurring: false,
  };
}

async function runTool(name: string, args: Record<string, unknown>, context: Record<string, unknown>) {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return (await toolExecutor.execute({ id: 'm2a', name, args } as any, context as any)) as {
    content: string;
    metadata?: any;
  };
}

beforeEach(() => {
  state.projects = [
    { id: P_A, name: 'Menningarhús', projectNr: '24017', status: 'active', lifecycle: 'active' },
    { id: P_B, name: 'Borgartún 12', projectNr: '22104', status: 'active', lifecycle: 'active' },
  ];
  state.meetings = [executorMeeting()];
  state.events = [];
  state.calls = [];
  state.communications = [];
  state.appState = {};
  state.failProjectGet = false;
});

describe('M2-A — the ONE executor route', () => {
  it('6b. refuses a confirmed sync that names no project, and writes nothing', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const result = await runTool(
      'sync_calendar',
      { range: 'today', preview: false },
      { mutationAuthority: testAuthority(['sync_calendar']) },
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('must name ONE project');
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  // ── D2 — the executor boundary refuses an invalid/absent reviewed scope ────

  const confirmed = (over: Record<string, unknown> = {}) => ({
    range: 'today',
    preview: false,
    projectId: P_A,
    _reviewedSyncScope: { projectId: P_A, outlookEntryIds: ['E-1'] },
    ...over,
  });

  it('D2-e1. a confirmed write with NO reviewed scope is refused and writes nothing', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const args = { range: 'today', preview: false, projectId: P_A };
    const result = await runTool('sync_calendar', args, { mutationAuthority: testAuthority(['sync_calendar']) });

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('reviewed occurrences');
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('D2-e2. malformed, empty and duplicate scopes are refused at the executor boundary', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const badScopes: unknown[] = [
      'not-an-object',
      { projectId: P_A, outlookEntryIds: 'E-1' },
      { projectId: P_A, outlookEntryIds: [] },
      { projectId: P_A, outlookEntryIds: ['E-1', 'E-1'] },
      { outlookEntryIds: ['E-1'] },
    ];
    for (const bad of badScopes) {
      const result = await runTool(
        'sync_calendar',
        confirmed({ _reviewedSyncScope: bad }),
        { mutationAuthority: testAuthority(['sync_calendar']) },
      );
      expect(result.metadata?.notApplied, JSON.stringify(bad)).toBe(true);
      expect(state.calls.some((c) => c.command === 'event_create'), JSON.stringify(bad)).toBe(false);
    }
  });

  it('D2-e3. a reviewed scope naming a DIFFERENT project is refused', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const result = await runTool(
      'sync_calendar',
      confirmed({ _reviewedSyncScope: { projectId: P_B, outlookEntryIds: ['E-1'] } }),
      { mutationAuthority: testAuthority(['sync_calendar']) },
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('different project');
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('D2-e4. an old approval that lacks the scope is refused instead of being executed', async () => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { createHumanApprovalGrant } = await import('../lib/humanApproval');
    const args = { range: 'today', preview: false, projectId: P_A };
    const grant = createHumanApprovalGrant({ approvalId: 'old-approval', toolName: 'sync_calendar', args });
    const result = await runTool('sync_calendar', args, {
      mutationAuthority: createSystemAuthority({
        subsystem: 'approved-proposal',
        projectId: P_A,
        tools: ['sync_calendar'],
        oneShot: true,
        boundArgs: args,
      }),
      humanApproval: grant,
      projectId: P_A,
    });

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('reviewed occurrences');
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('D2-e5. a forged extra reviewed occurrence is not created', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const result = await runTool(
      'sync_calendar',
      confirmed({ _reviewedSyncScope: { projectId: P_A, outlookEntryIds: ['E-1', 'E-FORGED'] } }),
      { mutationAuthority: testAuthority(['sync_calendar']) },
    );

    const creates = state.calls.filter((c) => c.command === 'event_create');
    expect(creates.map((c) => c.args.outlookEntryId)).toEqual(['E-1']);
    expect(result.content).toContain('E-FORGED');
    expect(result.content).toContain('not present in the selected Outlook window');
  });

  it('D2-e6. a changed range after review creates nothing and reports the reviewed id', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const result = await runTool(
      'sync_calendar',
      confirmed({ range: 'tomorrow' }),
      { mutationAuthority: testAuthority(['sync_calendar']) },
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
    expect(result.content).toContain('E-1');
    expect(result.content).toContain('not present in the selected Outlook window');
  });

  it('D2-e6b. a forged EXTRA occurrence in the execution args cannot execute the approved card', async () => {
    const { executeApprovedAction } = await import('../lib/autonomousAgent/executionLayer');
    state.meetings = [executorMeeting('E-1'), executorMeeting('E-2')];
    const approvedArgs = {
      range: 'today',
      preview: false,
      projectId: P_A,
      _reviewedSyncScope: { projectId: P_A, outlookEntryIds: ['E-1'] },
    };
    const forgedPlan = {
      goalId: '',
      priority: 10,
      reasoning: 'forged expansion',
      steps: [
        {
          id: 'step-forged',
          toolName: 'sync_calendar',
          status: 'pending',
          args: {
            ...approvedArgs,
            _reviewedSyncScope: { projectId: P_A, outlookEntryIds: ['E-1', 'E-2'] },
          },
        },
      ],
    } as any;

    const result = await executeApprovedAction(forgedPlan, P_A, {
      approvalId: 'forged-expansion',
      toolName: 'sync_calendar',
      args: approvedArgs,
    });

    expect(result.success).toBe(false);
    expect(String(result.content)).toMatch(/arguments changed after the approval/i);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('D2-e7. a valid single-project scope still executes exactly what was reviewed', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const result = await runTool('sync_calendar', confirmed(), {
      mutationAuthority: testAuthority(['sync_calendar']),
    });

    const creates = state.calls.filter((c) => c.command === 'event_create');
    expect(creates).toHaveLength(1);
    expect(creates[0].args.outlookEntryId).toBe('E-1');
    expect(result.metadata?.notApplied).toBeUndefined();
    expect(result.content).toContain('Created 1 event(s)');
  });

  it('binds the approval to ONE project and the exact reviewed occurrences; execution cannot grow', async () => {
    const { eventBus } = await import('../lib/eventBus');
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { createHumanApprovalGrant } = await import('../lib/humanApproval');

    const captured: Array<Record<string, any>> = [];
    const unsubscribe = eventBus.on('agent:approval_required', (event: any) => {
      captured.push(event?.data?.approvalRequest);
    });

    const authority = createSystemAuthority({
      subsystem: 'autonomous',
      projectId: P_A,
      tools: ['sync_calendar'],
    });

    const raised = await runTool(
      'sync_calendar',
      { range: 'today', preview: false, projectId: P_A },
      { mutationAuthority: authority, projectId: P_A },
    );
    unsubscribe();

    expect(raised.metadata?.requiresApproval).toBe(true);
    expect(raised.metadata?.notApplied).toBe(true);
    expect(raised.metadata?.approvalTarget).toContain('Menningarhús');
    expect(raised.metadata?.approvalAction).toMatch(/1 calendar entr/);
    expect(captured).toHaveLength(1);

    const approvedArgs = captured[0].plan.steps[0].args;
    expect(approvedArgs.projectId).toBe(P_A);
    expect(approvedArgs._reviewedSyncScope).toEqual({ projectId: P_A, outlookEntryIds: ['E-1'] });
    // The numbers the card shows are persisted with the request, so a restored
    // card cannot fall back to "the project named in the request".
    expect(captured[0].plan.syncApprovalSummary).toMatchObject({
      projectName: 'Menningarhús',
      eligibleCount: 1,
      blockedCount: 0,
    });

    // A second meeting in the same project appears AFTER the card was raised.
    state.meetings.push(executorMeeting('E-2'));

    const grant = createHumanApprovalGrant({
      approvalId: captured[0].id,
      toolName: 'sync_calendar',
      args: approvedArgs,
    });
    const executed = await runTool('sync_calendar', approvedArgs, {
      mutationAuthority: createSystemAuthority({
        subsystem: 'approved-proposal',
        projectId: P_A,
        tools: ['sync_calendar'],
        oneShot: true,
        boundArgs: approvedArgs,
      }),
      humanApproval: grant,
      projectId: P_A,
    });

    const creates = state.calls.filter((c) => c.command === 'event_create');
    expect(creates).toHaveLength(1);
    expect(creates[0].args.outlookEntryId).toBe('E-1');
    expect(executed.content).toContain('NOT part of this approval');
    // D3 — the new occurrence is accounted for, not silently dropped.
    expect(executed.content).toContain('E-2');
  });

  it('4b. an ABSENT destination project is refused by the strict resolver (no row, no write)', async () => {
    const { resolveProjectWriteAuthority } = await import('../lib/projectAuthority');
    state.projects = []; // the row disappeared between the list and the write
    const authority = await resolveProjectWriteAuthority(P_A);
    expect(authority).toMatchObject({ writable: false, code: 'not-found' });
    expect(authority.reason).toContain('no longer exists');
  });

  it('4c. an UNREADABLE destination project fails closed', async () => {
    const { resolveProjectWriteAuthority } = await import('../lib/projectAuthority');
    state.failProjectGet = true;
    const authority = await resolveProjectWriteAuthority(P_A);
    expect(authority).toMatchObject({ writable: false, code: 'unverified' });
    expect(authority.refusal).toContain('Nothing was changed');
  });

  it('12. a calendar sync performs no task or unrelated register write', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    await runTool('sync_calendar', confirmed(), {
      mutationAuthority: testAuthority(['sync_calendar']),
    });

    const unrelated = state.calls.filter((c) =>
      /^(task|rfi|risk|note|deliverable|change_order|submittal|transmittal|meetingMinutes|meeting_minutes)/i.test(
        c.command,
      ),
    );
    expect(unrelated).toEqual([]);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(true);
  });

  // ── D1 — the CHAT authority the resolver actually produces ────────────────
  //
  // These drive the REAL extractor + resolver into a REAL chat authority and
  // then the REAL executor. They are the end-to-end half of the D1 fix: a
  // task-only instruction must refuse a proposed `sync_calendar` call even when
  // the call names a valid project and the reviewed scope the handler accepts.

  const chatAuthorityFor = async (message: string) => {
    const { findExplicitWriteCandidates } = await import('../lib/atlasRuntime/writeBasis');
    const { resolveChatMutationAuthority } = await import('../lib/atlasRuntime/chatAuthority');
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P_A },
    });
    return {
      grants,
      authority: createChatMutationAuthority({ turnId: 'd1', projectBinding: P_A, grants }),
    };
  };

  it('D1-e1. a task-only chat instruction refuses a proposed sync with a valid project and reviewed scope', async () => {
    const { grants, authority } = await chatAuthorityFor(
      'Bættu við verkþætti fyrir fundina sem vantar í Dagatal.',
    );
    expect(grants.map((g) => g.family)).toEqual(['task']);

    const result = await runTool(
      'sync_calendar',
      {
        range: 'today',
        preview: false,
        projectId: P_A,
        _reviewedSyncScope: { projectId: P_A, outlookEntryIds: ['E-1'] },
      },
      { mutationAuthority: authority, projectId: P_A },
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('D1-e2. a genuine sync instruction still matches the chat grant and reaches the approval gate', async () => {
    const { grants, authority } = await chatAuthorityFor(
      'Bættu fundunum sem vantar í Dagatal fyrir verkefni X.',
    );
    expect(grants.map((g) => g.family)).toEqual(['sync_calendar']);

    const result = await runTool(
      'sync_calendar',
      {
        range: 'today',
        preview: false,
        projectId: P_A,
        _reviewedSyncScope: { projectId: P_A, outlookEntryIds: ['E-1'] },
      },
      { mutationAuthority: authority, projectId: P_A },
    );

    // The grant MATCHED (the call was not refused by the mutation-authority
    // gate) and the handler reached the one-shot human approval that a confirmed
    // sync always requires. Nothing is written until that click.
    expect(result.metadata?.mutationAuthority).toBeUndefined();
    expect(result.metadata?.requiresApproval).toBe(true);
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.approvalTarget).toContain('Menningarhús');
    expect(result.metadata?.approvalAction).toMatch(/1 calendar entr/);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });
});

// ── M2-B1 corrective (P1/P2) ─────────────────────────────────────────────────
//
// P1: a watcher match is a RECOMMENDATION. The executor refuses an autonomous
// `create_event` derived from one, because the event cannot carry provider
// occurrence identity and the next sync would duplicate it.
//
// P2: an occurrence-identity exclusion is NOT a project-write-authority refusal,
// and neither the card nor the receipt may describe it as one.

function identityBlockedMeeting(overrides: Partial<CalendarMeeting> = {}): CalendarMeeting {
  return meeting({
    entryId: 'E-UNVERIFIED',
    // Recurring occurrence with no provider series identity: unverified, so it
    // can never be written through the sync route.
    globalId: '',
    isRecurring: true,
    recurrenceState: 2,
    ...overrides,
  });
}

function batchOf(meetings: CalendarMeeting[]): CalendarBatchResult {
  return {
    ok: true,
    meetings,
    scanned: meetings.length,
    truncated: false,
    incomplete: false,
    complete: true,
    cursorStartMs: 0,
    cursorOccurrenceStartMs: 0,
    cursorEntryId: '',
  };
}

const noopIngest = async (rows: CalendarMeeting[]) => ({
  seen: rows.length,
  created: rows.length,
  refreshed: 0,
  failed: 0,
  createdIds: rows.map((_, index) => `c${index}`),
});

beforeEach(() => {
  __resetCalendarRecommendations();
});

describe('P1 — the watcher recommendation guard in the ONE executor', () => {
  it('refuses an autonomous create_event derived from a live watcher recommendation', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const recommended = meeting({ entryId: 'E-REC', subject: '24017 samræming' });
    await pollCalendar({
      fetchBatch: async () => batchOf([recommended]),
      ingest: noopIngest,
      now: Date.now(),
    });

    const result = await runTool(
      'create_event',
      {
        title: '24017 samræming',
        startDate: new Date(todayNoon()).toISOString().slice(0, 10),
        startTime: '10:00',
        projectId: P_A,
      },
      { mutationAuthority: testAuthority(['create_event']), aiSource: 'autonomous_agent' },
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toMatch(/recommendation/i);
    expect(result.content).toMatch(/duplicate/i);
    expect(result.content).toMatch(/Nothing was changed/);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('does not let a queued recommendation become a second event after the sync wrote it', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const recommended = meeting({ entryId: 'E-REC2', subject: '24017 samræming' });
    await pollCalendar({
      fetchBatch: async () => batchOf([recommended]),
      ingest: noopIngest,
      now: Date.now(),
    });

    // The calendar sync is the only linked write route; it persists the row
    // carrying the occurrence identity.
    state.events = [{ id: 'ev-synced', projectId: P_A, outlookEntryId: 'E-REC2' }];

    const result = await runTool(
      'create_event',
      {
        title: '24017 samræming',
        startDate: new Date(todayNoon()).toISOString().slice(0, 10),
        startTime: '10:00',
        projectId: P_A,
      },
      { mutationAuthority: testAuthority(['create_event']), aiSource: 'autonomous_agent' },
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toMatch(/already in Dagatal/i);
    expect(result.content).toMatch(/Nothing was changed/);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('leaves independent manual event creation unaffected', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    const recommended = meeting({ entryId: 'E-REC3', subject: '24017 samræming' });
    await pollCalendar({
      fetchBatch: async () => batchOf([recommended]),
      ingest: noopIngest,
      now: Date.now(),
    });

    // A person's own request is not a watcher recommendation: no aiSource.
    const result = await runTool(
      'create_event',
      {
        title: 'Handbókaður fundur',
        startDate: new Date(todayNoon()).toISOString().slice(0, 10),
        startTime: '14:00',
        projectId: P_A,
        // A model must be able to ASK for these and still not get them: both
        // identity columns are application-supplied only (M2-B2).
        outlookEntryId: 'SERIES-FORGED',
        outlookOccurrenceKey: 'occ:v1:GLOBAL-FORGED:1234',
      },
      { mutationAuthority: testAuthority(['create_event']) },
    );

    const creates = state.calls.filter((c) => c.command === 'event_create');
    expect(creates).toHaveLength(1);
    // A model-authored create never asserts provider identity.
    expect(creates[0].args.outlookEntryId).toBeUndefined();
    expect(creates[0].args.outlookOccurrenceKey).toBeUndefined();
    expect(result.metadata?.notApplied).toBeUndefined();
  });
});

describe('P2 — an identity exclusion is never reported as a project refusal', () => {
  it('reports an unverified occurrence as an identity refusal, not "project not writable"', async () => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    state.meetings = [identityBlockedMeeting()];

    const result = await runTool(
      'sync_calendar',
      { range: 'today', preview: false, projectId: P_A },
      {
        mutationAuthority: createSystemAuthority({
          subsystem: 'autonomous',
          projectId: P_A,
          tools: ['sync_calendar'],
        }),
      },
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toMatch(/occurrence identity could not be verified/i);
    expect(result.content).not.toMatch(/not open for Atlas writes/i);
    expect(result.metadata?.outcomeCode).toBe('CALENDAR_OCCURRENCE_IDENTITY_UNVERIFIED');
    expect(result.metadata?.outcomeCode).not.toBe('CALENDAR_PROJECT_NOT_WRITABLE');
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('keeps the lifecycle wording for a frozen project', async () => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    state.projects = [
      { id: P_A, name: 'Menningarhús', projectNr: '24017', status: 'active', lifecycle: 'frozen' },
    ];
    state.meetings = [identityBlockedMeeting()];

    const result = await runTool(
      'sync_calendar',
      { range: 'today', preview: false, projectId: P_A },
      {
        mutationAuthority: createSystemAuthority({
          subsystem: 'autonomous',
          projectId: P_A,
          tools: ['sync_calendar'],
        }),
      },
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toMatch(/frozen/i);
    expect(result.metadata?.outcomeCode).toBe('PROJECT_FROZEN');
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('separates authority and identity exclusions in a mixed preview', async () => {
    const { testAuthority } = await import('./helpers/testAuthority');
    state.projects = [
      { id: P_A, name: 'Menningarhús', projectNr: '24017', status: 'active', lifecycle: 'active' },
      { id: P_B, name: 'Borgartún 12', projectNr: '22104', status: 'active', lifecycle: 'frozen' },
    ];
    state.meetings = [
      identityBlockedMeeting(),
      meeting({ entryId: 'E-FROZEN', subject: '22104 Borgartún 12 fundur' }),
    ];

    const result = await runTool(
      'sync_calendar',
      { range: 'today', preview: true },
      { mutationAuthority: testAuthority(['sync_calendar']) },
    );

    expect(result.content).toContain('2 excluded');
    expect(result.content).toMatch(/1 by project write authority/i);
    expect(result.content).toMatch(/1 by unverified occurrence identity/i);
    // The frozen reason is still stated for its own row, and the identity row is
    // not relabelled as a frozen project.
    expect(result.content).toMatch(/frozen/i);
    expect(result.content).toMatch(/occurrence identity/i);
    expect(state.calls.some((c) => c.command === 'event_create')).toBe(false);
  });

  it('names both causes on the approval card when an eligible row and an identity row coexist', async () => {
    const { eventBus } = await import('../lib/eventBus');
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');

    const captured: Array<Record<string, any>> = [];
    const unsubscribe = eventBus.on('agent:approval_required', (event: any) => {
      captured.push(event?.data?.approvalRequest);
    });

    state.meetings = [meeting({ entryId: 'E-OK' }), identityBlockedMeeting()];
    const raised = await runTool(
      'sync_calendar',
      { range: 'today', preview: false, projectId: P_A },
      {
        mutationAuthority: createSystemAuthority({
          subsystem: 'autonomous',
          projectId: P_A,
          tools: ['sync_calendar'],
        }),
        projectId: P_A,
      },
    );
    unsubscribe();

    expect(raised.metadata?.requiresApproval).toBe(true);
    expect(raised.metadata?.notApplied).toBe(true);
    expect(captured).toHaveLength(1);
    expect(captured[0].plan.syncApprovalSummary).toMatchObject({
      eligibleCount: 1,
      blockedCount: 1,
      blockedAuthorityCount: 0,
      blockedIdentityCount: 1,
    });
    expect(String(captured[0].plan.reasoning)).toMatch(/occurrence identity could not be verified/i);
    expect(String(captured[0].plan.reasoning)).not.toMatch(/project is not open for Atlas writes/i);
  });
});
