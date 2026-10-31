/**
 * M1 — time-based commitments must run while the app is running, even with
 * proactive AI monitoring OFF.
 *
 * These exercise the REAL runtime, the REAL `runDueIntents` and the REAL
 * delivery gate. Only IPC and the Activity writer are faked, because a unit
 * environment has no SQLite and no Tauri webview. The claim/resolve semantics
 * below mirror the Rust commands' observable contract exactly.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RENDERER = join(process.cwd(), 'src/renderer');

const H = vi.hoisted(() => ({
  rows: [] as any[],
  resolved: [] as Array<{ id: string; status: string; summary?: string }>,
  rescheduled: [] as Array<{ id: string; nextFireAt: number; summary?: string }>,
  activity: [] as any[],
  pushed: [] as string[],
  dueCalls: 0,
  claimCalls: 0,
  telegramResult: true as boolean | 'throw',
  deferDue: false,
  releaseDue: null as null | ((rows: any[]) => void),
  recordActivity: vi.fn(),
}));

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      due: async (now?: number) => {
        H.dueCalls += 1;
        const due = H.rows.filter(
          (r) =>
            r.status === 'pending' &&
            r.triggerKind !== 'event' &&
            r.triggerKind !== 'mission' &&
            (now === undefined || r.fireAt <= now)
        );
        if (H.deferDue) {
          return await new Promise<any[]>((resolve) => {
            H.releaseDue = (rows) => resolve(rows);
          });
        }
        return due;
      },
      list: async (projectId?: string, status?: string) =>
        H.rows.filter(
          (r) => (projectId === undefined || r.projectId === projectId) && (status === undefined || r.status === status)
        ),
      claim: async (id: string) => {
        H.claimCalls += 1;
        const row = H.rows.find((r) => r.id === id);
        if (!row || row.status !== 'pending') return false;
        row.status = 'claimed';
        return true;
      },
      beginDelivery: async (id: string) => {
        const row = H.rows.find((r) => r.id === id);
        if (!row || row.status !== 'claimed') return false;
        row.status = 'delivering';
        return true;
      },
      release: async (id: string) => {
        const row = H.rows.find((r) => r.id === id);
        if (!row || row.status !== 'claimed') return false;
        row.status = 'pending';
        return true;
      },
      releaseStaleClaims: async () => 0,
      recoverStaleDeliveries: async () => [],
      resolve: async (id: string, status: string, summary?: string) => {
        H.resolved.push({ id, status, summary });
        const row = H.rows.find((r) => r.id === id);
        if (row) {
          row.status = status;
          row.resultSummary = summary ?? '';
        }
        return row;
      },
      reschedule: async (id: string, nextFireAt: number, summary?: string) => {
        H.rescheduled.push({ id, nextFireAt, summary });
        const row = H.rows.find((r) => r.id === id);
        if (!row || (row.status !== 'claimed' && row.status !== 'delivering')) return false;
        row.status = 'pending';
        row.fireAt = nextFireAt;
        row.resultSummary = summary ?? '';
        return true;
      },
    },
    atlasActivity: { create: async () => ({}) },
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (cmd: string, args: any) => {
      if (cmd === 'telegram:sendPush') {
        H.pushed.push(args.text);
        if (H.telegramResult === 'throw') throw new Error('telegram unavailable');
        return H.telegramResult;
      }
      if (cmd === 'project:get') return { id: args.id, name: 'Project One', status: 'active', lifecycle: 'active' };
      if (cmd === 'event:get') return null;
      if (cmd === 'task:get') return null;
      if (cmd === 'rfi:list') return [];
      if (cmd === 'deliverable_get') return null;
      return null;
    },
    listen: async () => () => {},
  },
}));

vi.mock('../lib/autonomousAgent/presenceTracking', () => ({
  getCurrentPresence: () => 'away',
}));

vi.mock('../lib/atlasActivity', () => ({
  recordAtlasActivity: (entry: any) => {
    H.activity.push(entry);
    H.recordActivity(entry);
  },
  resolveActivityForSource: async () => 0,
}));

import { eventBus } from '../lib/eventBus';
import { __resetAlertDedup } from '../lib/autonomousAgent/alertQuality';
import { runDueIntents } from '../lib/autonomousAgent/intentRunner';
import {
  runDueCommitments,
  startCommitmentRuntime,
  stopCommitmentRuntime,
} from '../lib/autonomousAgent/commitmentRuntime';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 7, 28, 9, 0, 0);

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
  commitmentKind: 'deferred',
  recurrenceRule: null,
  triggerKind: 'schedule',
  ...over,
});

const routine = (over: Partial<any> = {}) =>
  intent({
    commitmentKind: 'routine',
    recurrenceRule: JSON.stringify({ type: 'daily', hour: 8, minute: 0 }),
    ...over,
  });

beforeEach(() => {
  stopCommitmentRuntime();
  eventBus.stop();
  H.rows = [];
  H.resolved.length = 0;
  H.rescheduled.length = 0;
  H.activity.length = 0;
  H.pushed.length = 0;
  H.dueCalls = 0;
  H.claimCalls = 0;
  H.telegramResult = true;
  H.deferDue = false;
  H.releaseDue = null;
  __resetAlertDedup();
  H.recordActivity.mockClear();
});

afterEach(() => {
  stopCommitmentRuntime();
  eventBus.stop();
});

describe('M1 — due commitments run with proactive monitoring OFF', () => {
  it('fires a due reminder exactly once, with no proactive agent and no model', async () => {
    H.rows = [intent()];

    startCommitmentRuntime();
    await vi.waitFor(() => expect(H.pushed).toHaveLength(1));

    expect(H.resolved).toEqual([
      expect.objectContaining({ id: 'si_1', status: 'fired' }),
    ]);
    // The run is deterministic: the only notification is the reminder itself,
    // and the quality gate passed it. No planning path exists in this module.
    expect(H.activity).toHaveLength(0);
  });

  it('repeated heartbeats do not deliver a reminder twice', async () => {
    H.rows = [intent()];

    startCommitmentRuntime();
    await vi.waitFor(() => expect(H.pushed).toHaveLength(1));

    eventBus.emit('timer:minute', {});
    await vi.waitFor(() => expect(H.dueCalls).toBeGreaterThanOrEqual(2));
    // The row is resolved, so a later evaluation finds nothing due.
    await vi.waitFor(() => expect(H.pushed).toHaveLength(1));
    expect(H.resolved.filter((r) => r.status === 'fired')).toHaveLength(1);
  });

  it('fires a recurring routine once per occurrence and reschedules it', async () => {
    H.rows = [routine()];

    await runDueCommitments(NOW);
    await runDueCommitments(NOW);

    expect(H.pushed).toHaveLength(1);
    expect(H.rescheduled).toHaveLength(1);
    expect(H.rescheduled[0].nextFireAt).toBeGreaterThan(NOW);
    expect(H.rows[0].status).toBe('pending');
    expect(H.rows[0].fireAt).toBe(H.rescheduled[0].nextFireAt);
  });

  it('a restart fires a reminder that became due while the app was closed, once', async () => {
    H.rows = [intent()];

    startCommitmentRuntime();
    await vi.waitFor(() => expect(H.pushed).toHaveLength(1));
    stopCommitmentRuntime();

    // Fresh mount / process restart: the durable row is already resolved, so
    // startup recovery finds nothing to repeat.
    startCommitmentRuntime();
    await vi.waitFor(() => expect(H.dueCalls).toBeGreaterThanOrEqual(2));
    expect(H.pushed).toHaveLength(1);
    expect(H.resolved.filter((r) => r.status === 'fired')).toHaveLength(1);
  });
});

describe('M1 — overlapping evaluation is prevented', () => {
  it('a heartbeat during an in-flight pass is skipped', async () => {
    H.rows = [intent()];
    H.deferDue = true;

    startCommitmentRuntime();
    await vi.waitFor(() => expect(H.dueCalls).toBe(1));
    eventBus.emit('timer:minute', {});

    await new Promise((r) => setTimeout(r, 10));
    expect(H.dueCalls).toBe(1);

    H.releaseDue?.([H.rows[0]]);
    await vi.waitFor(() => expect(H.pushed).toHaveLength(1));
  });

  it('two concurrent evaluations share the authoritative atomic claim', async () => {
    H.rows = [intent()];

    await Promise.all([runDueIntents(NOW), runDueIntents(NOW)]);

    expect(H.claimCalls).toBe(2);
    expect(H.pushed).toHaveLength(1);
    expect(H.resolved.filter((r) => r.status === 'fired')).toHaveLength(1);
  });
});

describe('M1 — delivery truthfulness', () => {
  it('a quality-gate refusal is NOT reported as delivered or fired', async () => {
    // Long looping word-salad: rejected before any channel is chosen.
    H.rows = [intent({ title: 'kóða fyrir aðrar '.repeat(8) })];

    await runDueCommitments(NOW);

    expect(H.pushed).toHaveLength(0);
    expect(H.resolved[0].status).toBe('expired');
    expect(H.resolved[0].summary).toContain('Not delivered');
    expect(H.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'commitment.delivery_blocked',
        sourceId: 'si_1',
      })
    );
  });

  it('an exact duplicate is identified as previously delivered, without a second push', async () => {
    H.rows = [intent({ id: 'first' })];
    await runDueCommitments(NOW);
    expect(H.pushed).toHaveLength(1);

    H.rows.push(intent({ id: 'second' }));
    H.resolved.length = 0;
    await runDueCommitments(NOW);

    expect(H.pushed).toHaveLength(1);
    expect(H.resolved[0].status).toBe('fired');
    expect(H.resolved[0].summary).toContain('identical notification was already delivered');
  });

  it('a failed external push withholds the delivered message but preserves its truthful outcome', async () => {
    H.telegramResult = false;
    H.rows = [intent()];

    const summary = await runDueCommitments(NOW);

    expect(H.pushed).toHaveLength(1);
    expect(summary.messages).toHaveLength(0);
    expect(H.resolved[0].status).toBe('fired');
    expect(H.resolved[0].summary).toContain('external push failed');
  });
});

describe('M1 — lifecycle and scope', () => {
  it('starts the existing heartbeat idempotently and never adds a second listener', async () => {
    H.rows = [];

    startCommitmentRuntime();
    startCommitmentRuntime();
    await vi.waitFor(() => expect(H.dueCalls).toBe(1));

    eventBus.emit('timer:minute', {});
    await vi.waitFor(() => expect(H.dueCalls).toBe(2));
  });

  it('shutdown unsubscribes — a later heartbeat evaluates nothing', async () => {
    H.rows = [];

    startCommitmentRuntime();
    await vi.waitFor(() => expect(H.dueCalls).toBe(1));
    stopCommitmentRuntime();

    eventBus.emit('timer:minute', {});
    await new Promise((r) => setTimeout(r, 10));
    expect(H.dueCalls).toBe(1);
  });

  it('does not evaluate event-triggered commitments or Missions', () => {
    const runtime = readFileSync(join(RENDERER, 'lib/autonomousAgent/commitmentRuntime.ts'), 'utf8');
    for (const forbidden of [
      /runDueMissions\s*\(/,
      /startEventTriggers\s*\(/,
      /evaluateEventTriggeredCommitment\s*\(/,
      /evaluateMission\s*\(/,
      /from '\.\/AutonomousAgent'/,
    ]) {
      expect(runtime).not.toMatch(forbidden);
    }
  });

  it('the autonomous loop no longer evaluates time-based intents (single owner)', () => {
    const agent = readFileSync(join(RENDERER, 'lib/autonomousAgent/AutonomousAgent.ts'), 'utf8');
    expect(agent).not.toMatch(/runDueIntents\s*\(/);
    expect(agent).not.toMatch(/import \{[^}]*\brunDueIntents\b/);
    expect(agent).toMatch(/runDueMissions\s*\(/);
  });

  it('boot starts the runtime before the proactive start decision', () => {
    const idx = readFileSync(join(RENDERER, 'lib/autonomousAgent/index.ts'), 'utf8');
    expect(idx.indexOf('startCommitmentRuntime()')).toBeGreaterThan(-1);
    expect(idx.indexOf('startCommitmentRuntime()')).toBeLessThan(idx.indexOf('if (!decision.start)'));
  });

  it('introduces no Telegram approval execution path', () => {
    const runtime = readFileSync(join(RENDERER, 'lib/autonomousAgent/commitmentRuntime.ts'), 'utf8');
    for (const forbidden of [
      'executeApprovedAction',
      'agent_approval',
      'approval',
      'telegram_bot',
      'callback',
      'renderer_bridge',
    ]) {
      expect(runtime.toLowerCase(), forbidden).not.toContain(forbidden.toLowerCase());
    }
  });
});

describe('M1 — creation and evaluation need no proactive planning', () => {
  it('neither the runtime nor the intent runner imports a provider or planner', () => {
    const runtime = readFileSync(join(RENDERER, 'lib/autonomousAgent/commitmentRuntime.ts'), 'utf8');
    const runner = readFileSync(join(RENDERER, 'lib/autonomousAgent/intentRunner.ts'), 'utf8');
    for (const src of [runtime, runner]) {
      for (const forbidden of [
        'cloudProviderFactory',
        'openRouterService',
        'geminiService',
        'deepseek',
        'generatePlan',
        'planningLayer',
        'agentController',
      ]) {
        expect(src, forbidden).not.toContain(forbidden);
      }
    }
  });
});
