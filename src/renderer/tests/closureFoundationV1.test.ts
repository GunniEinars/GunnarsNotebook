/**
 * Foundation v1 closure — Activity vocabulary, the durable watch trace, and
 * delivery honesty.
 *
 * Non-vacuous properties: a watch that fires writes exactly ONE durable Activity
 * row even when the external push FAILS; a duplicate delivery of the same event
 * writes no second row; a failed push is NOT counted as a delivered message; and
 * the registry contains no type the product cannot produce.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

const ledger: any[] = [];
let intents: any[] = [];
let messengerStatus: any = { status: 'sent', channel: 'chat', text: 'x' };

vi.mock('../lib/ipc', () => ({
  ipc: {
    atlasActivity: {
      create: async (data: any) => {
        const existing = ledger.find((r) => r.dedupeKey === data.dedupeKey);
        if (existing) return existing;
        const row = { ...data, id: `act_${ledger.length + 1}`, createdAt: Date.now(), resolvedAt: null };
        ledger.push(row);
        return row;
      },
      list: async () => ledger,
      attentionCount: async () => 0,
      markSeen: async () => 0,
      acknowledge: async () => true,
      resolveBySource: async () => 0,
    },
    scheduledIntent: {
      list: async () => intents,
      claim: async () => true,
      beginDelivery: async () => true,
      release: async () => true,
      resolve: async () => true,
      reschedule: async () => true,
      updateMission: async () => true,
      releaseStaleClaims: async () => 0,
      recoverStaleDeliveries: async () => [],
    },
  },
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appError: () => {}, appWarn: () => {} }));
vi.mock('../lib/autonomousAgent/atlasMessenger', () => ({
  deliverAtlasMessage: async () => messengerStatus,
}));
vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      // `projectStillExists` asks `project:get`; returning null made every
      // evaluation treat the project as deleted and block. The mock must mirror
      // the command.
      if (channel === 'project:get') return { id: args?.id };
      // The watch path verifies its watched ENTITY still exists; a null here
      // expires the commitment as "the item was deleted".
      if (channel === 'task:get') return { id: args?.id };
      return null;
    },
  },
}));

import { handleDomainEvent, resetHandledEventsForTests } from '../lib/autonomousAgent/eventTriggers';
import {
  ATLAS_ACTIVITY_REGISTRY,
  ATLAS_ACTIVITY_TYPES,
  isActivityEventType,
  activityEventLabel,
} from '../lib/atlasActivity';

const PROJECT_A = 'proj-a';
const TASK_ID = 'task-1';
const WATCH_ID = 'si_watch_1';

const watch = (over: Record<string, unknown> = {}) => ({
  id: WATCH_ID,
  projectId: PROJECT_A,
  commitmentKind: 'routine',
  triggerKind: 'event',
  status: 'pending',
  missionKind: '',
  missionStatus: '',
  eventType: 'task.completed',
  eventFilter: JSON.stringify({ entityId: TASK_ID, entityType: 'task' }),
  fireAt: 1_000,
  action: 'notify',
  actionPayload: '{}',
  title: 'Watch the pour task',
  detail: 'Tell me when it is done',
  ...over,
});

const event = (over: Record<string, unknown> = {}) => ({
  eventId: 'evt-1',
  type: 'task.completed',
  projectId: PROJECT_A,
  entityType: 'task',
  entityId: TASK_ID,
  occurredAt: new Date().toISOString(),
  ...over,
});

beforeEach(() => {
  ledger.length = 0;
  intents = [watch()];
  messengerStatus = { status: 'sent', channel: 'chat', text: 'x' };
  // The dispatcher's (commitment, event) dedupe is process-global by design, so
  // it must be reset between tests or every later test is silently skipped.
  resetHandledEventsForTests();
});

describe('Foundation v1 closure — Activity vocabulary', () => {
  it('contains no type the product cannot produce', () => {
    // The four types the handoff found unemitted are resolved: `watch.triggered`
    // is now wired, and the other three were removed rather than kept as
    // vocabulary that can never occur.
    for (const dead of ['watch.failed', 'routine.blocked', 'system.delivery_failed']) {
      expect(ATLAS_ACTIVITY_TYPES).not.toContain(dead);
      expect(isActivityEventType(dead)).toBe(false);
    }
    expect(ATLAS_ACTIVITY_TYPES).toContain('watch.triggered');
  });

  it('every registered type the delivery paths emit is renderable', () => {
    for (const entry of ATLAS_ACTIVITY_REGISTRY) {
      expect(activityEventLabel(entry.eventType)).toBeTruthy();
      expect(activityEventLabel(entry.eventType)).not.toContain('.');
    }
  });
});

describe('Foundation v1 closure — durable watch trace (A2)', () => {
  it('a watch that fires writes ONE durable Activity row even when the push FAILS', async () => {
    messengerStatus = { status: 'telegram_failed' };
    const summary = await handleDomainEvent(event() as any, 1_000);
    await new Promise((r) => setTimeout(r, 15)); // let the fire-and-forget Activity write settle

    const rows = ledger.filter((r) => r.eventType === 'watch.triggered');
    expect(rows).toHaveLength(1);
    expect(rows[0].projectId).toBe(PROJECT_A);
    expect(rows[0].entityId).toBe(TASK_ID);
    expect(rows[0].sourceId).toBe(WATCH_ID);
    // The occurrence is visibly recorded even though nothing reached the user.
    expect(summary.fired).toBe(1);
  });

  it('a DUPLICATE delivery of the same event writes no second row', async () => {
    await handleDomainEvent(event({ eventId: 'evt-dup' }) as any, 1_000);
    await handleDomainEvent(event({ eventId: 'evt-dup' }) as any, 1_000);
    await new Promise((r) => setTimeout(r, 15)); // let the fire-and-forget Activity write settle
    expect(ledger.filter((r) => r.eventType === 'watch.triggered')).toHaveLength(1);
  });

  it('a DIFFERENT occurrence is its own row', async () => {
    await handleDomainEvent(event({ eventId: 'evt-a' }) as any, 1_000);
    await handleDomainEvent(event({ eventId: 'evt-b' }) as any, 1_000);
    await new Promise((r) => setTimeout(r, 15)); // let the fire-and-forget Activity write settle
    expect(ledger.filter((r) => r.eventType === 'watch.triggered')).toHaveLength(2);
  });

  it('an UNMATCHED event writes nothing', async () => {
    intents = [watch({ eventFilter: JSON.stringify({ entityId: 'other-task' }) })];
    await handleDomainEvent(event() as any, 1_000);
    await new Promise((r) => setTimeout(r, 15)); // let the fire-and-forget Activity write settle
    expect(ledger).toHaveLength(0);
  });
});

describe('Foundation v1 closure — delivery honesty (A3)', () => {
  // The dispatcher's summary does not expose per-intent messages, so the
  // OBSERVABLE proof is the stored Activity summary: it is built from the
  // outcome, and the outcome distinguishes a confirmed send from a failed push.
  it('a failed external push is NOT counted as delivered', async () => {
    messengerStatus = { status: 'telegram_failed' };
    const summary = await handleDomainEvent(event({ eventId: 'e-fail' }) as any, 1_000);
    await new Promise((r) => setTimeout(r, 15)); // let the fire-and-forget Activity write settle
    const rows = ledger.filter((r) => r.eventType === 'watch.triggered');
    // The watch fired and the durable trace exists…
    expect(summary.fired).toBe(1);
    expect(rows).toHaveLength(1);
    // …and the outcome says the push failed rather than claiming delivery.
    expect(String(rows[0].summary)).toMatch(/external push failed/i);
  });

  it('a confirmed send IS reported as a delivery', async () => {
    messengerStatus = { status: 'sent', channel: 'chat', text: 'x' };
    await handleDomainEvent(event({ eventId: 'e-sent' }) as any, 1_000);
    await new Promise((r) => setTimeout(r, 15)); // let the fire-and-forget Activity write settle
    const rows = ledger.filter((r) => r.eventType === 'watch.triggered');
    expect(rows).toHaveLength(1);
    expect(String(rows[0].summary)).not.toMatch(/external push failed/i);
  });

  it('a BLOCKED alert is NOT reported as delivered or fired (M1 truthfulness)', async () => {
    messengerStatus = { status: 'blocked', reason: 'garbled' };
    const summary = await handleDomainEvent(event({ eventId: 'e-blocked' }) as any, 1_000);
    await new Promise((r) => setTimeout(r, 15)); // let the fire-and-forget Activity write settle
    // The quality gate refused the text before any channel was chosen, so this
    // occurrence did not fire and the watch trace must not claim it did.
    expect(summary.fired).toBe(0);
    expect(summary.failed).toBe(1);
    expect(ledger.filter((r) => r.eventType === 'watch.triggered')).toHaveLength(0);
    // The user-visible trace is an attention item saying it was not delivered.
    const blocked = ledger.filter((r) => r.eventType === 'commitment.delivery_blocked');
    expect(blocked).toHaveLength(1);
    expect(String(blocked[0].summary)).toMatch(/not delivered/i);
  });
});
