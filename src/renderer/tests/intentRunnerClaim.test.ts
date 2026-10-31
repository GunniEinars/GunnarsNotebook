/**
 * Stage 2D (N8) — `runDueIntents`'s check-then-act race.
 *
 * `ipc.scheduledIntent.due()` and `resolve()` used to be the whole loop:
 * anything that could see the same `pending` row twice (two overlapping
 * evaluation cycles, or — before the single-instance guard — two app
 * processes) could both deliver the reminder and both call `resolve()`,
 * whose UPDATE had no guard of its own. `claim()`'s atomic
 * `WHERE status='pending'` UPDATE is the fix; these tests prove the LOOP
 * actually respects it — a lost claim must skip the intent entirely, never
 * fall through to evaluating its condition or delivering anything.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const NOW = Date.UTC(2026, 8, 15, 9, 0, 0);
const HOUR = 3_600_000;

let dueIntents: any[] = [];
const claimCalls: string[] = [];
const releaseCalls: string[] = [];
let claimReturns: (id: string) => boolean = () => true;
const resolved: Array<{ id: string; status: string }> = [];
const pushed: string[] = [];
let staleClaimsSwept = 0;

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      due: async () => [...dueIntents],
      list: async () => [],
      claim: async (id: string) => {
        claimCalls.push(id);
        return claimReturns(id);
      },
      beginDelivery: async () => true,
      release: async (id: string) => {
        releaseCalls.push(id);
        return true;
      },
      releaseStaleClaims: async () => {
        staleClaimsSwept += 1;
        return 0;
      },
      recoverStaleDeliveries: async () => [],
      resolve: async (id: string, status: string) => {
        resolved.push({ id, status });
        return { id, status };
      },
    },
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (cmd: string, args: any) => {
      if (cmd === 'telegram:sendPush') { pushed.push(args.text); return true; }
      return null;
    },
    listen: async () => () => {},
  },
}));

vi.mock('../lib/autonomousAgent/presenceTracking', () => ({
  getCurrentPresence: () => 'away',
}));

let deliverShouldThrow = false;
vi.mock('../lib/autonomousAgent/atlasMessenger', () => ({
  deliverAtlasMessage: async (args: { text: string }) => {
    if (deliverShouldThrow) throw new Error('delivery backend unreachable');
    pushed.push(args.text);
    return { status: 'sent' };
  },
}));

import { runDueIntents } from '../lib/autonomousAgent/intentRunner';

const intent = (over: Partial<any> = {}) => ({
  id: 'si_1',
  projectId: 'p1',
  kind: 'reminder',
  title: 'Chase the drawings',
  detail: '',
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
  claimCalls.length = 0;
  releaseCalls.length = 0;
  resolved.length = 0;
  pushed.length = 0;
  staleClaimsSwept = 0;
  claimReturns = () => true;
  deliverShouldThrow = false;
});

describe('runDueIntents respects the atomic claim', () => {
  it('sweeps stale claims once, before fetching due intents', async () => {
    await runDueIntents(NOW);
    expect(staleClaimsSwept).toBe(1);
  });

  it('a lost claim skips the intent entirely — no delivery, no resolve', async () => {
    dueIntents = [intent()];
    claimReturns = () => false; // another caller won the race

    const s = await runDueIntents(NOW);

    expect(claimCalls).toEqual(['si_1']); // the claim was attempted
    expect(pushed).toHaveLength(0); // but nothing was ever delivered
    expect(resolved).toHaveLength(0); // and nothing was resolved by THIS caller
    expect(s.evaluated).toBe(1);
    expect(s.fired).toBe(0);
  });

  it('a won claim proceeds to evaluate and deliver normally', async () => {
    dueIntents = [intent()];
    claimReturns = () => true;

    const s = await runDueIntents(NOW);

    expect(claimCalls).toEqual(['si_1']);
    expect(pushed).toHaveLength(1);
    expect(resolved).toEqual([{ id: 'si_1', status: 'fired' }]);
    expect(s.fired).toBe(1);
  });

  it('releases the claim back to pending when acting on it throws', async () => {
    dueIntents = [intent()];
    claimReturns = () => true;
    deliverShouldThrow = true; // simulates a crash/error mid-delivery

    const s = await runDueIntents(NOW);

    expect(claimCalls).toEqual(['si_1']);
    expect(releaseCalls).toEqual(['si_1']); // released, not stranded in 'claimed'
    expect(resolved).toHaveLength(0); // never reached a successful resolve
    expect(s.failed).toBe(1);
  });

  it('two intents: a lost claim on the first does not block the second from running', async () => {
    dueIntents = [intent({ id: 'si_1' }), intent({ id: 'si_2' })];
    claimReturns = (id) => id === 'si_2'; // only the second wins

    const s = await runDueIntents(NOW);

    expect(claimCalls).toEqual(['si_1', 'si_2']);
    expect(resolved).toEqual([{ id: 'si_2', status: 'fired' }]);
    expect(s.fired).toBe(1);
  });
});
