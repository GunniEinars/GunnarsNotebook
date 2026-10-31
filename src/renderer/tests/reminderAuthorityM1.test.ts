/**
 * M1 corrective (B1/B2) — a reminder command owns its register, and a reminder
 * INFORMATION question authorises nothing.
 *
 * The two defects this file replays:
 *
 *   B1 — "Remind me to check RFI-031 on Friday." named the RFI register, and the
 *        clause resolver's `firstOf(intent.registers)` therefore issued a
 *        `create_rfi` grant while the reminder itself earned nothing. A reminder
 *        about a task, a meeting, a risk or a note had the same wrong grant.
 *
 *   B2 — "Can you remind me what the status is?" is a request for information,
 *        not for a new commitment, but the bare `remind me` write signal
 *        authorised `schedule_reminder`.
 *
 * Both halves are exercised through the REAL candidate extractor and resolver,
 * and then through the REAL executor with a mocked adapter, so a rule that only
 * works against a hand-built fixture would fail here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { createChatMutationAuthority, matchGrant } from '../lib/atlasRuntime/mutationAuthority';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const RFI_1 = '11111111-1111-4111-8111-111111111111';

let tasks: any[] = [];
let rfis: any[] = [];
let intents: any[] = [];
let events: any[] = [];
let risks: any[] = [];
let notes: any[] = [];
let nextId = 1;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return [{ id: P1, name: 'Alpha', lifecycle: 'active', status: 'active' }];
    case 'project:get':
      return { id: P1, name: 'Alpha', lifecycle: 'active', status: 'active', metadata: {} };
    case 'task:list':
      return [...tasks];
    case 'task:create': {
      const row = { id: `task_${nextId++}`, status: 'todo', ...args };
      tasks.push(row);
      return row;
    }
    case 'rfi:list':
      return [...rfis];
    case 'rfi:create': {
      const row = { id: `rfi_${nextId++}`, status: 'draft', ...args };
      rfis.push(row);
      return row;
    }
    case 'event:create': {
      const row = { id: `event_${nextId++}`, ...args };
      events.push(row);
      return row;
    }
    case 'risk:create': {
      const row = { id: `risk_${nextId++}`, ...args };
      risks.push(row);
      return row;
    }
    case 'note:create': {
      const row = { id: `note_${nextId++}`, ...args };
      notes.push(row);
      return row;
    }
    case 'scheduled_intent_create': {
      const row = { id: `si_${nextId++}`, status: 'pending', ...(args?.data ?? {}) };
      intents.push(row);
      return row;
    }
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

beforeEach(() => {
  tasks = [];
  rfis = [];
  intents = [];
  events = [];
  risks = [];
  notes = [];
  nextId = 1;
  invoke.mockClear();
});

const resolve = (message: string, entities: ResolvedEntity[] = []) =>
  resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId: P1 },
    entityResolution: entities,
    turnIdentity: 'turn_reminder_m1',
  });

const families = (message: string) => resolve(message).map((g) => g.family).sort();

const authorityFor = (message: string) =>
  createChatMutationAuthority({
    turnId: 'turn_reminder_m1',
    projectBinding: P1,
    grants: resolve(message),
  });

const ctx = (message: string, authority: any) => ({
  projectId: P1,
  projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
  rawUserMessage: message,
  mutationAuthority: authority,
});

const wasInvoked = (command: string) => invoke.mock.calls.some(([c]) => c === command);

describe('B1 — a reminder command owns its register', () => {
  it.each([
    'Remind me to check RFI-031 on Friday.',
    'Remind me to chase the task on Friday.',
    'Remind me about the meeting on Friday.',
    'Remind me to call the client about the risk.',
    'Remind me to note the decision on Friday.',
  ])('authorises only schedule_reminder for: %s', (message) => {
    expect(families(message)).toEqual(['schedule_reminder']);
  });

  it.each([
    'Minntu mig á að athuga RFI-031 á föstudag.',
    'Minntu mig á að elta verkþáttinn á föstudag.',
    'Minntu mig á fundinn á morgun.',
    'Minntu mig á að hringja í viðskiptavininn vegna áhættunnar.',
    'Minntu mig á að skrá ákvörðunina á föstudag.',
  ])('authorises only schedule_reminder in Icelandic: %s', (message) => {
    expect(families(message)).toEqual(['schedule_reminder']);
  });

  it('does not grant the subject register when several nouns appear', () => {
    expect(families('Remind me to check RFI-031 and the task on Friday.')).toEqual(['schedule_reminder']);
  });

  it('does not let a reminder’s subject become a meeting-minutes or readiness grant', () => {
    // The auxiliary whole-message detectors must read only the non-reminder
    // clauses; a reminder to write minutes LATER is not a minutes write now.
    expect(families('Remind me to write the meeting minutes on Friday.')).toEqual(['schedule_reminder']);
    expect(families('Remind me to record the coordination readiness on Friday.')).toEqual(['schedule_reminder']);
  });

  it('keeps a genuinely separate instruction as its own grant', () => {
    const grants = resolve('Remind me to check RFI-031 and create a task for the inspection.');
    expect(grants.map((g) => g.family).sort()).toEqual(['schedule_reminder', 'task']);
    // The reminder grant is still the only thing that can match the reminder.
    expect(matchGrant(grants, 'schedule_reminder', { title: 'Check RFI-031', fireDate: '2026-11-06' }, P1)).toEqual({
      ok: true,
    });
    expect(matchGrant(grants, 'create_rfi', { subject: 'anything' }, P1).ok).toBe(false);
  });

  it('keeps the separate Icelandic instruction clause-scoped', () => {
    expect(families('Minntu mig á að athuga RFI-031 og búa til verkþátt fyrir skoðunina.')).toEqual([
      'schedule_reminder',
      'task',
    ]);
  });
});

describe('B2 — an information question is not a reminder command', () => {
  it.each([
    'Can you remind me what the status is?',
    'Can you remind me when the meeting is?',
    'Can you remind me where the RFI is?',
    'Can you remind me why the task is blocked?',
    'Can you remind me how the risk was closed?',
    'Can you remind me who owns the RFI?',
    'Can you remind me whether the meeting happened?',
    'Can you remind me if the task is done?',
    'Remind me what the status is.',
    'Remind me tomorrow what the status is.',
    'Remind me next Friday afternoon after the project meeting what the status is.',
  ])('grants no reminder mutation: %s', (message) => {
    expect(resolve(message)).toEqual([]);
  });

  it.each([
    'Geturðu minnt mig á hvað staðan er?',
    'Geturðu minnt mig á hvenær fundurinn er?',
    'Minntu mig á hvort verkþátturinn sé búinn.',
    'Minntu mig á ef verkþátturinn klárast.',
  ])('grants no reminder mutation in Icelandic: %s', (message) => {
    expect(resolve(message)).toEqual([]);
  });

  it.each([
    'Can you remind me to call the client on Friday?',
    'Remind me about the meeting tomorrow.',
    'Minntu mig á að hringja á morgun.',
    'Remind me next Friday afternoon after the project meeting to call the client.',
  ])('preserves a legitimate reminder request: %s', (message) => {
    expect(resolve(message).map((g) => g.family)).toEqual(['schedule_reminder']);
  });
});

describe('executor regression — a reminder mentioning another register creates nothing there', () => {
  const executor = async () => (await import('../lib/toolExecutor')).toolExecutor;

  it.each([
    {
      message: 'Remind me to check RFI-031 on Friday.',
      tool: 'create_rfi',
      args: { projectId: P1, subject: 'duplicate from a reminder' },
      command: 'rfi:create',
      rows: () => rfis,
    },
    {
      message: 'Remind me to chase the task on Friday.',
      tool: 'create_task',
      args: { projectId: P1, title: 'duplicate from a reminder' },
      command: 'task:create',
      rows: () => tasks,
    },
    {
      message: 'Remind me about the meeting on Friday.',
      tool: 'create_event',
      args: { projectId: P1, title: 'duplicate from a reminder', startTime: Date.now() },
      command: 'event:create',
      rows: () => events,
    },
    {
      message: 'Remind me to call the client about the risk.',
      tool: 'create_risk',
      args: { projectId: P1, title: 'duplicate from a reminder' },
      command: 'risk:create',
      rows: () => risks,
    },
    {
      message: 'Remind me to note the decision on Friday.',
      tool: 'create_note',
      args: { projectId: P1, title: 'duplicate from a reminder' },
      command: 'note:create',
      rows: () => notes,
    },
  ])('refuses $tool for "$message"', async ({ message, tool, args, command, rows }) => {
    const ex = await executor();
    const res = await ex.execute({ name: tool, args } as any, ctx(message, authorityFor(message)) as any);
    expect(res.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(wasInvoked(command)).toBe(false);
    expect(rows()).toHaveLength(0);
  });

  it('allows the requested reminder and persists exactly one intent', async () => {
    const ex = await executor();
    const message = 'Remind me to check RFI-031 on Friday.';
    const res = await ex.execute(
      {
        name: 'schedule_reminder',
        args: {
          projectId: P1,
          title: 'Check RFI-031',
          fireDate: '2026-11-06',
          conditionType: 'always',
        },
      } as any,
      ctx(message, authorityFor(message)) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasInvoked('scheduled_intent_create')).toBe(true);
    expect(intents).toHaveLength(1);
    expect(rfis).toHaveLength(0);
  });

  it('refuses the correct reminder tool on an information question', async () => {
    const ex = await executor();
    const message = 'Can you remind me what the status is?';
    const res = await ex.execute(
      { name: 'schedule_reminder', args: { projectId: P1, title: 'Status', fireDate: '2026-11-06' } } as any,
      ctx(message, authorityFor(message)) as any
    );
    expect(res.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(wasInvoked('scheduled_intent_create')).toBe(false);
    expect(intents).toHaveLength(0);
  });

  it('still resolves a row the message named for an update grant', () => {
    // The reminder rule must not weaken ordinary write authority: an explicit
    // close command on a resolved RFI still binds and constrains the row.
    const entity: ResolvedEntity = {
      reference: 'RFI-031',
      register: 'rfi',
      id: RFI_1,
      label: 'Lift pit',
      status: 'submitted',
      via: 'reference',
      projectId: P1,
    };
    const grants = resolve('Lokaðu RFI-031.', [entity]);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'update', family: 'rfi', exactTargetId: RFI_1 });
  });
});
