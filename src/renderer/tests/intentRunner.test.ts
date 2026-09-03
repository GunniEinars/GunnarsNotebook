/**
 * A reminder that nags about finished work teaches you to ignore reminders.
 *
 * Before schema v25 the app could not act in the future at all — the only
 * future-facing mechanism was `snoozeService`, which is the inverse (it HIDES a
 * task from the agent). So "chase this on Friday if it is still open" had
 * nowhere to live, and Atlas could only ever act on the present moment.
 *
 * The load-bearing behaviour is the CONDITION: an intent whose reason has since
 * cleared must expire quietly with a recorded reason, never fire. These pin
 * that, and pin that an intent is never silently dropped either way.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 7, 28, 9, 0, 0);

let dueIntents: any[] = [];
let tasks: Record<string, any> = {};
let rfis: any[] = [];
let deliverables: any[] = [];
const resolved: Array<{ id: string; status: string; summary?: string }> = [];
const pushed: string[] = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      due: async () => [...dueIntents],
      list: async () => dueIntents.filter((i) => i.status === 'pending'),
      resolve: async (id: string, status: string, summary?: string) => {
        resolved.push({ id, status, summary });
        return { id, status };
      },
    },
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (cmd: string, args: any) => {
      if (cmd === 'task:get') return tasks[args.id] ?? null;
      if (cmd === 'rfi:list') return rfis;
      if (cmd === 'deliverable_list') return deliverables;
      if (cmd === 'telegram:sendPush') { pushed.push(args.text); return true; }
      return null;
    },
    listen: async () => () => {},
  },
}));

// This file predates presence — every `notify` intent is expected to reach
// Telegram, which is what 'away' resolves to. Presence-specific routing is
// covered by atlasMessenger.test.ts.
vi.mock('../lib/autonomousAgent/presenceTracking', () => ({
  getCurrentPresence: () => 'away',
}));

import { runDueIntents, renderPendingIntentsForPrompt } from '../lib/autonomousAgent/intentRunner';

const intent = (over: Partial<any> = {}) => ({
  id: 'si_1',
  projectId: 'p1',
  kind: 'reminder',
  title: 'Chase the ventilation drawings',
  detail: 'Sigurdur owes the varðveisluhús layout',
  fireAt: NOW - HOUR,
  conditionType: 'always',
  conditionTargetId: '',
  action: 'notify',
  actionPayload: '{}',
  status: 'pending',
  firedAt: null,
  resultSummary: '',
  createdAt: NOW - 48 * HOUR,
  updatedAt: NOW - 48 * HOUR,
  ...over,
});

beforeEach(() => {
  dueIntents = [];
  tasks = {};
  rfis = [];
  deliverables = [];
  resolved.length = 0;
  pushed.length = 0;
});

describe('conditions', () => {
  it('fires when the task it was about is still open', async () => {
    tasks.t1 = { id: 't1', title: 'Issue ventilation layout', status: 'in-progress' };
    dueIntents = [intent({ conditionType: 'task_open', conditionTargetId: 't1' })];

    const s = await runDueIntents(NOW);
    expect(s.fired).toBe(1);
    expect(s.expired).toBe(0);
    expect(resolved[0].status).toBe('fired');
  });

  it('expires quietly when the task was completed', async () => {
    // The whole point: no reminder about finished work.
    tasks.t1 = { id: 't1', title: 'Issue ventilation layout', status: 'done' };
    dueIntents = [intent({ conditionType: 'task_open', conditionTargetId: 't1' })];

    const s = await runDueIntents(NOW);
    expect(s.fired).toBe(0);
    expect(s.expired).toBe(1);
    expect(pushed).toHaveLength(0);
  });

  it('records WHY it did not fire, rather than vanishing', async () => {
    tasks.t1 = { id: 't1', title: 'Issue ventilation layout', status: 'done' };
    dueIntents = [intent({ conditionType: 'task_open', conditionTargetId: 't1' })];

    await runDueIntents(NOW);
    expect(resolved[0].status).toBe('expired');
    expect(resolved[0].summary).toContain('was completed');
  });

  it('treats an archived task as no longer needing a chase', async () => {
    // `archived` is terminal but not completed — either way there is nothing to chase.
    tasks.t1 = { id: 't1', title: 'Old scope', status: 'archived' };
    dueIntents = [intent({ conditionType: 'task_open', conditionTargetId: 't1' })];

    const s = await runDueIntents(NOW);
    expect(s.expired).toBe(1);
  });

  it('expires when the target row no longer exists', async () => {
    dueIntents = [intent({ conditionType: 'task_open', conditionTargetId: 'gone' })];
    const s = await runDueIntents(NOW);
    expect(s.expired).toBe(1);
    expect(resolved[0].summary).toContain('no longer exists');
  });

  it('does not fire for an answered RFI', async () => {
    rfis = [{ id: 'r1', rfiNo: 'RFI-142', status: 'answered' }];
    dueIntents = [intent({ conditionType: 'rfi_unanswered', conditionTargetId: 'r1' })];
    const s = await runDueIntents(NOW);
    expect(s.expired).toBe(1);
  });

  it('fires for an RFI still awaiting a response', async () => {
    rfis = [{ id: 'r1', rfiNo: 'RFI-142', status: 'under_review' }];
    dueIntents = [intent({ conditionType: 'rfi_unanswered', conditionTargetId: 'r1' })];
    const s = await runDueIntents(NOW);
    expect(s.fired).toBe(1);
  });

  it('does not fire for a deliverable that has been issued', async () => {
    deliverables = [{ id: 'd1', title: 'A-101', status: 'issued' }];
    dueIntents = [intent({ conditionType: 'deliverable_not_issued', conditionTargetId: 'd1' })];
    expect((await runDueIntents(NOW)).expired).toBe(1);
  });

  it('fires an unrecognised condition rather than dropping the commitment', async () => {
    // Losing something the user asked for is worse than one redundant reminder.
    dueIntents = [intent({ conditionType: 'some_future_condition', conditionTargetId: 'x' })];
    expect((await runDueIntents(NOW)).fired).toBe(1);
  });
});

describe('the message', () => {
  it('says what to chase AND why it is still relevant', async () => {
    tasks.t1 = { id: 't1', title: 'Issue ventilation layout', status: 'in-progress' };
    dueIntents = [intent({ conditionType: 'task_open', conditionTargetId: 't1' })];

    const s = await runDueIntents(NOW);
    const msg = s.messages[0];
    expect(msg).toContain('Chase the ventilation drawings');
    expect(msg).toContain('Sigurdur owes');
    expect(msg).toContain('still in-progress');
  });

  it('reaches the user on Telegram', async () => {
    dueIntents = [intent()];
    await runDueIntents(NOW);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toContain('Chase the ventilation drawings');
  });
});

describe('scope', () => {
  it('touches nothing that is not yet due', async () => {
    // `due` is the DB's job; the runner must not invent its own window.
    dueIntents = [];
    const s = await runDueIntents(NOW);
    expect(s.evaluated).toBe(0);
    expect(resolved).toHaveLength(0);
  });

  it('keeps going when one intent fails', async () => {
    tasks.t1 = { id: 't1', title: 'Fine', status: 'todo' };
    dueIntents = [
      intent({ id: 'bad', conditionType: 'task_open', conditionTargetId: null as any }),
      intent({ id: 'good', conditionType: 'task_open', conditionTargetId: 't1' }),
    ];
    const s = await runDueIntents(NOW);
    expect(s.evaluated).toBe(2);
    expect(s.fired).toBeGreaterThanOrEqual(1);
  });
});

describe('telling the planner what is already promised', () => {
  it('lists pending commitments so Atlas does not act now on a deferred thing', async () => {
    dueIntents = [intent({ status: 'pending', fireAt: NOW + 48 * HOUR })];
    const block = await renderPendingIntentsForPrompt('p1');
    expect(block).toContain('ALREADY SCHEDULED');
    expect(block).toContain('Chase the ventilation drawings');
    expect(block).toContain('do not re-raise them now');
  });

  it('is empty when nothing is scheduled', async () => {
    dueIntents = [];
    expect(await renderPendingIntentsForPrompt('p1')).toBe('');
  });
});
