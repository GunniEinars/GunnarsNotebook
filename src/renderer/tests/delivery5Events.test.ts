/**
 * Delivery 5 — semantic event triggers.
 *
 * Two halves, both real:
 *   EMISSION  the pure derivation: which single event a mutation produces.
 *   DISPATCH  the matcher + handler, driven through the REAL `handleDomainEvent`
 *             with the commitment store and the evaluation function substituted
 *             (the evaluation itself has its own Delivery 2/3 coverage).
 *
 * The five non-vacuous properties the delivery brief requires are here: a
 * wrong-project event cannot fire another project's commitment, a duplicate
 * event applies once, a paused commitment would have fired without the status
 * guard, a sibling entity does not match an entity filter, and a mutation caused
 * by a commitment's own action cannot re-trigger it.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

let intents: any[] = [];
const evaluated: Array<{ id: string; eventId?: string }> = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      list: async () => intents,
      claim: async () => true,
      release: async () => true,
      resolve: async () => true,
      reschedule: async () => true,
    },
  },
}));

vi.mock('../store/useLogStore', () => ({
  appLog: () => {},
  appError: () => {},
  appWarn: () => {},
}));

vi.mock('../lib/autonomousAgent/intentRunner', () => ({
  evaluateEventTriggeredCommitment: async (intent: any, _now: number, summary: any, event?: any) => {
    evaluated.push({ id: intent.id, eventId: event?.eventId });
    // Faithful to the real function, which increments `fired` on a successful
    // action — the dispatcher aggregates from that summary.
    if (summary) summary.fired += 1;
  },
}));

import {
  deriveDomainEvent,
  emitDomainEventForMutation,
  publishDomainEvent,
  subscribeToDomainEvents,
  resetDomainEventListenersForTests,
  parseEventFilter,
  DOMAIN_EVENT_TYPES,
  isDomainEventType,
  domainEventLabel,
  type DomainEvent,
  type MutationSemantics,
} from '../lib/autonomousAgent/domainEvents';
import {
  matchesDomainEvent,
  handleDomainEvent,
  resetHandledEventsForTests,
} from '../lib/autonomousAgent/eventTriggers';

const PROJECT_A = 'proj-a';
const PROJECT_B = 'proj-b';

const mutation = (over: Partial<MutationSemantics> = {}): MutationSemantics => ({
  entityType: 'task',
  action: 'update',
  entityId: 'task-1',
  projectId: PROJECT_A,
  ...over,
});

const watch = (over: Record<string, unknown> = {}) => ({
  id: 'si_watch_1',
  projectId: PROJECT_A,
  triggerKind: 'event',
  eventType: 'task.completed',
  eventFilter: JSON.stringify({ entityId: 'task-1', entityType: 'task' }),
  status: 'pending',
  commitmentKind: 'routine',
  recurrenceRule: null,
  fireAt: 1_700_000_000_000,
  action: 'notify',
  ...over,
});

const event = (over: Partial<DomainEvent> = {}): DomainEvent => ({
  eventId: 'evt-1',
  type: 'task.completed',
  projectId: PROJECT_A,
  entityType: 'task',
  entityId: 'task-1',
  occurredAt: new Date().toISOString(),
  ...over,
});

beforeEach(() => {
  intents = [];
  evaluated.length = 0;
  resetHandledEventsForTests();
  resetDomainEventListenersForTests();
});

// ── EMISSION ────────────────────────────────────────────────────────────────
describe('domain events — derivation', () => {
  it('a create emits exactly one `<entity>.created` with canonical project + entity ids', () => {
    const e = deriveDomainEvent(mutation({ action: 'create', entityId: 'task-9' }))!;
    expect(e.type).toBe('task.created');
    expect(e.projectId).toBe(PROJECT_A);
    expect(e.entityId).toBe('task-9');
    expect(e.entityType).toBe('task');
    expect(e.eventId).toBeTruthy();
  });

  it('completing a task emits task.completed — the specific fact, not a generic update', () => {
    const e = deriveDomainEvent(mutation({ previous: { status: 'todo' }, current: { status: 'done' } }))!;
    expect(e.type).toBe('task.completed');
  });

  it('changing only the due date emits task.due_date_changed', () => {
    const e = deriveDomainEvent(mutation({ previous: { dueDate: 1 }, current: { dueDate: 2 } }))!;
    expect(e.type).toBe('task.due_date_changed');
  });

  it('an unrelated edit emits task.updated', () => {
    const e = deriveDomainEvent(mutation({ previous: { title: 'A' }, current: { title: 'B' } }))!;
    expect(e.type).toBe('task.updated');
  });

  it('exactly ONE event per mutation — an edit that completes AND re-dates is not two events', () => {
    const e = deriveDomainEvent(
      mutation({ previous: { status: 'todo', dueDate: 1 }, current: { status: 'done', dueDate: 2 } })
    )!;
    expect(e.type).toBe('task.completed');
  });

  it('an RFI status change emits rfi.status_changed; another RFI edit emits rfi.updated', () => {
    expect(deriveDomainEvent(mutation({ entityType: 'rfi', previous: { status: 'submitted' }, current: { status: 'answered' } }))!.type)
      .toBe('rfi.status_changed');
    expect(deriveDomainEvent(mutation({ entityType: 'rfi', previous: { subject: 'A' }, current: { subject: 'B' } }))!.type)
      .toBe('rfi.updated');
  });

  it('a non-status risk/deliverable edit emits NOTHING (no event in the vocabulary for it)', () => {
    expect(deriveDomainEvent(mutation({ entityType: 'risk', previous: { owner: 'A' }, current: { owner: 'B' } }))).toBeNull();
    expect(deriveDomainEvent(mutation({ entityType: 'deliverable', previous: { title: 'A' }, current: { title: 'B' } }))).toBeNull();
    expect(deriveDomainEvent(mutation({ entityType: 'risk', previous: { status: 'open' }, current: { status: 'mitigating' } }))!.type)
      .toBe('risk.status_changed');
  });

  it('NO project id means NO event — an unscoped event cannot be matched safely', () => {
    expect(deriveDomainEvent(mutation({ projectId: undefined }))).toBeNull();
  });

  it('a delete emits nothing in this vocabulary', () => {
    expect(deriveDomainEvent(mutation({ action: 'delete' }))).toBeNull();
  });

  it('the registry is the one vocabulary, and labels are PM-facing', () => {
    expect(DOMAIN_EVENT_TYPES).toContain('task.completed');
    expect(isDomainEventType('task.completed')).toBe(true);
    expect(isDomainEventType('task.nonsense')).toBe(false);
    expect(domainEventLabel('rfi.status_changed')).toBe('RFI status changed');
    // A raw type never leaks as the primary label.
    expect(domainEventLabel('task.completed')).not.toContain('.');
  });

  it('parseEventFilter accepts bounded filters and rejects junk safely', () => {
    expect(parseEventFilter('{"entityId":"x"}').entityId).toBe('x');
    expect(parseEventFilter('{"entityType":"nope"}').entityType).toBeUndefined();
    expect(parseEventFilter('not json')).toEqual({});
    expect(parseEventFilter(null)).toEqual({});
  });

  it('publishes to subscribers and a throwing subscriber cannot break the emit', () => {
    const seen: string[] = [];
    subscribeToDomainEvents(() => { throw new Error('boom'); });
    subscribeToDomainEvents((e) => seen.push(e.type));
    const e = emitDomainEventForMutation(mutation({ action: 'create' }));
    expect(e!.type).toBe('task.created');
    expect(seen).toEqual(['task.created']);
  });
});

// ── MATCHING ────────────────────────────────────────────────────────────────
describe('domain events — trigger matching', () => {
  it('matches on event type + canonical project + entity filter', () => {
    expect(matchesDomainEvent(watch() as any, event())).toBe(true);
  });

  it('a matching event in ANOTHER project does NOT match (the wrong-project guard)', () => {
    expect(matchesDomainEvent(watch() as any, event({ projectId: PROJECT_B }))).toBe(false);
  });

  it('a commitment with NO project never matches a scoped event', () => {
    expect(matchesDomainEvent(watch({ projectId: null }) as any, event())).toBe(false);
  });

  it('a sibling entity does not match an entity filter', () => {
    expect(matchesDomainEvent(watch() as any, event({ entityId: 'task-2' }))).toBe(false);
  });

  it('a different event type does not match', () => {
    expect(matchesDomainEvent(watch({ eventType: 'task.completed' }) as any, event({ type: 'task.due_date_changed' }))).toBe(false);
  });

  it('a PAUSED / cancelled / expired commitment does not match — this is the only guard needed', () => {
    for (const status of ['paused', 'cancelled', 'expired', 'claimed', 'fired']) {
      expect(matchesDomainEvent(watch({ status }) as any, event())).toBe(false);
    }
    // Proof the guard is doing the work: same row, pending, DOES match.
    expect(matchesDomainEvent(watch({ status: 'pending' }) as any, event())).toBe(true);
  });

  it('a SCHEDULE-triggered commitment is untouched by events', () => {
    expect(matchesDomainEvent(watch({ triggerKind: 'schedule' }) as any, event())).toBe(false);
  });

  it('an unscoped/blank event type never matches', () => {
    expect(matchesDomainEvent(watch({ eventType: '' }) as any, event())).toBe(false);
  });
});

// ── DISPATCH: idempotency, wrong project, loop prevention ───────────────────
describe('domain events — dispatch', () => {
  it('fires a matching commitment once', async () => {
    intents = [watch()];
    const summary = await handleDomainEvent(event(), 1_700_000_000_000);
    expect(summary.matched).toBe(1);
    expect(summary.fired).toBe(1);
    expect(evaluated).toHaveLength(1);
    expect(evaluated[0].id).toBe('si_watch_1');
  });

  it('the SAME event delivered twice applies ONCE (idempotency)', async () => {
    intents = [watch()];
    await handleDomainEvent(event({ eventId: 'evt-dup' }), 1);
    await handleDomainEvent(event({ eventId: 'evt-dup' }), 1);
    expect(evaluated).toHaveLength(1);
  });

  it('a DIFFERENT event id applies again — dedup is per occurrence, not per commitment', async () => {
    intents = [watch()];
    await handleDomainEvent(event({ eventId: 'evt-a' }), 1);
    await handleDomainEvent(event({ eventId: 'evt-b' }), 1);
    expect(evaluated).toHaveLength(2);
  });

  it("Project B's event cannot fire Project A's commitment", async () => {
    intents = [watch({ projectId: PROJECT_A })];
    const summary = await handleDomainEvent(event({ projectId: PROJECT_B }), 1);
    expect(summary.matched).toBe(0);
    expect(evaluated).toHaveLength(0);
  });

  it('a mutation caused by a commitment its OWN action is skipped (loop prevention)', async () => {
    intents = [watch()];
    const summary = await handleDomainEvent(event({ correlationId: 'si_watch_1' }), 1);
    expect(summary.matched).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(evaluated).toHaveLength(0);
  });

  it('a DIFFERENT commitment\u2019s action can still trigger this one — the guard is precise, not blanket', async () => {
    intents = [watch()];
    const summary = await handleDomainEvent(event({ correlationId: 'si_some_other_routine' }), 1);
    expect(summary.skipped).toBe(0);
    expect(evaluated).toHaveLength(1);
  });

  it('ignores commitments for other entities and other event types', async () => {
    intents = [
      watch({ id: 'si_other_entity', eventFilter: JSON.stringify({ entityId: 'task-2' }) }),
      watch({ id: 'si_other_type', eventType: 'rfi.status_changed' }),
    ];
    const summary = await handleDomainEvent(event(), 1);
    expect(summary.matched).toBe(0);
    expect(evaluated).toHaveLength(0);
  });

  it('runs every MATCHING watch, not just the first', async () => {
    intents = [watch({ id: 'si_a' }), watch({ id: 'si_b' })];
    const summary = await handleDomainEvent(event(), 1);
    expect(summary.matched).toBe(2);
    expect(summary.fired).toBe(2);
    expect(evaluated.map((e) => e.id).sort()).toEqual(['si_a', 'si_b']);
  });
});

// ── END-TO-END WITHIN THE MODULE ────────────────────────────────────────────
describe('domain events — emit to dispatch in one hop', () => {
  it('a real mutation derivation, published, reaches the matching commitment', async () => {
    intents = [watch()];
    const received: DomainEvent[] = [];
    subscribeToDomainEvents((e) => received.push(e));

    // The mutation path: complete task-1 through the same entry point
    // `emitDataChanged` uses.
    const emitted = emitDomainEventForMutation({
      entityType: 'task',
      action: 'update',
      entityId: 'task-1',
      projectId: PROJECT_A,
      previous: { status: 'todo' },
      current: { status: 'done' },
      origin: 'user',
    });

    expect(emitted!.type).toBe('task.completed');
    expect(received).toHaveLength(1);
    // The subscriber above is a recording listener; the real dispatcher is wired
    // separately, so drive it with the same event to prove the contract end to end.
    const summary = await handleDomainEvent(emitted!, 1);
    expect(summary.fired).toBe(1);
  });
});
