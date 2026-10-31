/**
 * M1 corrective (B3) — durable handling of an UNCONFIRMED delivery.
 *
 * The reproduced failure: a reminder is claimed, its notification is sent, the
 * process dies before the durable resolve, the stale claim is released, and the
 * reminder is delivered again. The policy is narrower and honest:
 *
 *   • a crash BEFORE delivery began is safe to retry automatically;
 *   • a crash AFTER delivery began is `delivery_unconfirmed` — never re-sent
 *     automatically, visible in Activity, and retryable only by the user;
 *   • at-most-once ATTEMPTED delivery is what this proves; exactly-once
 *     external delivery needs a provider idempotency/acknowledgement mechanism
 *     the app does not have.
 *
 * The IPC doubles below mirror the observable Rust state machine exactly:
 * `claim` is a pending→claimed compare-and-swap, `beginDelivery` is
 * claimed→delivering, `recoverStaleDeliveries` is delivering→delivery_unconfirmed
 * for rows older than the interval, and `releaseStaleClaims` is claimed→pending.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const NOW = Date.UTC(2026, 8, 15, 9, 0, 0);
const HOUR = 3_600_000;
const STALE = 5 * 60_000;

const H = vi.hoisted(() => ({
  rows: [] as any[],
  pushed: [] as string[],
  resolved: [] as Array<{ id: string; status: string; summary?: string; token?: number }>,
  rescheduled: [] as Array<{ id: string; nextFireAt: number; summary?: string; token?: number }>,
  released: [] as string[],
  activity: [] as any[],
  claimWins: true,
  beginDelivery: 'ok' as 'ok' | 'false' | 'throw',
  deliverThrows: false,
  resolveThrows: false,
  /** Simulate another runner replacing the claim between the action and resolve. */
  stealClaimBeforeResolve: false,
  /** Monotonic claim/attempt generation — the token model the Rust commands use. */
  tokenSeq: 0,
  lastBeginToken: 0,
}));

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      due: async (now?: number) =>
        H.rows.filter(
          (r) =>
            r.status === 'pending' &&
            r.triggerKind !== 'event' &&
            r.triggerKind !== 'mission' &&
            (now === undefined || r.fireAt <= now)
        ),
      list: async (projectId?: string, status?: string) =>
        H.rows.filter(
          (r) => (projectId === undefined || r.projectId === projectId) && (status === undefined || r.status === status)
        ),
      claim: async (id: string) => {
        const row = H.rows.find((r) => r.id === id);
        if (!H.claimWins || !row || row.status !== 'pending') return null;
        row.status = 'claimed';
        row.updatedAt = Date.now();
        row.token = ++H.tokenSeq;
        return row.token as number;
      },
      beginDelivery: async (id: string, claimToken: number) => {
        if (H.beginDelivery === 'false') return null;
        if (H.beginDelivery === 'throw') throw new Error('database unavailable');
        const row = H.rows.find((r) => r.id === id);
        if (!row || row.status !== 'claimed' || row.token !== claimToken) return null;
        row.status = 'delivering';
        row.updatedAt = Date.now();
        row.token = ++H.tokenSeq;
        H.lastBeginToken = row.token;
        return row.token as number;
      },
      release: async (id: string, claimToken: number) => {
        const row = H.rows.find((r) => r.id === id);
        if (!row || row.status !== 'claimed' || row.token !== claimToken) return false;
        H.released.push(id);
        row.status = 'pending';
        row.updatedAt = Date.now();
        row.token = ++H.tokenSeq;
        return true;
      },
      releaseStaleClaims: async (olderThanMs: number) => {
        const cutoff = Date.now() - olderThanMs;
        let n = 0;
        for (const row of H.rows) {
          if (row.status === 'claimed' && (row.updatedAt ?? 0) < cutoff) {
            row.status = 'pending';
            row.updatedAt = Date.now();
            n += 1;
          }
        }
        return n;
      },
      recoverStaleDeliveries: async (olderThanMs: number) => {
        const cutoff = Date.now() - olderThanMs;
        const recovered = H.rows.filter((r) => r.status === 'delivering' && (r.updatedAt ?? 0) < cutoff);
        for (const row of recovered) {
          row.status = 'delivery_unconfirmed';
          row.resultSummary =
            'Delivery unconfirmed — the app stopped after a delivery attempt began, so it was not sent again automatically. Retry it if you want it delivered.';
          row.updatedAt = Date.now();
        }
        return recovered.map((r) => ({ ...r }));
      },
      resolve: async (id: string, status: string, summary: string | undefined, claimToken: number) => {
        if (H.resolveThrows) throw new Error('resolve write failed');
        const row = H.rows.find((r) => r.id === id);
        if (H.stealClaimBeforeResolve && row) row.token = ++H.tokenSeq;
        // Mirror the Rust contract: only a live claim owned by this token may be
        // resolved, and only to a real runner outcome.
        if (!row || row.token !== claimToken) throw new Error('claim lost or replaced');
        if (row.status !== 'claimed' && row.status !== 'delivering') throw new Error('not an active claim');
        if (status !== 'fired' && status !== 'expired') throw new Error('not a runner outcome');
        H.resolved.push({ id, status, summary, token: claimToken });
        row.status = status;
        row.resultSummary = summary ?? '';
        row.token = ++H.tokenSeq;
        return row;
      },
      reschedule: async (id: string, nextFireAt: number, summary: string | undefined, claimToken: number) => {
        const row = H.rows.find((r) => r.id === id);
        if (!row || row.token !== claimToken) return false;
        if (row.status !== 'claimed' && row.status !== 'delivering') return false;
        H.rescheduled.push({ id, nextFireAt, summary, token: claimToken });
        row.status = 'pending';
        row.fireAt = nextFireAt;
        row.resultSummary = summary ?? '';
        row.updatedAt = Date.now();
        row.token = ++H.tokenSeq;
        return true;
      },
    },
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (cmd: string, args: any) => {
      if (cmd === 'project:get') return { id: args.id, name: 'Project One', status: 'active', lifecycle: 'active' };
      return null;
    },
    listen: async () => () => {},
  },
}));

vi.mock('../lib/autonomousAgent/atlasMessenger', () => ({
  deliverAtlasMessage: async (args: { text: string }) => {
    if (H.deliverThrows) throw new Error('delivery backend unreachable');
    H.pushed.push(args.text);
    return { status: 'sent', channel: 'chat', text: args.text };
  },
}));

vi.mock('../lib/atlasActivity', () => ({
  recordAtlasActivity: (entry: any) => H.activity.push(entry),
  resolveActivityForSource: async () => 0,
}));

vi.mock('../lib/autonomousAgent/presenceTracking', () => ({
  getCurrentPresence: () => 'away',
}));

import { runDueIntents } from '../lib/autonomousAgent/intentRunner';
import { __resetAlertDedup } from '../lib/autonomousAgent/alertQuality';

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

const row = () => H.rows[0];
const age = () => {
  row().updatedAt = Date.now() - 10 * STALE;
};

beforeEach(() => {
  H.rows = [];
  H.pushed.length = 0;
  H.resolved.length = 0;
  H.rescheduled.length = 0;
  H.released.length = 0;
  H.activity.length = 0;
  H.claimWins = true;
  H.beginDelivery = 'ok';
  H.deliverThrows = false;
  H.resolveThrows = false;
  H.stealClaimBeforeResolve = false;
  H.tokenSeq = 0;
  H.lastBeginToken = 0;
  __resetAlertDedup();
});

describe('B3 — crash windows', () => {
  it('process termination BEFORE delivery begins: a stale claim is a safe automatic retry', async () => {
    H.rows = [intent({ status: 'claimed', updatedAt: NOW - 10 * STALE })];
    // The stale-claim sweep returns the unattempted row to pending BEFORE the
    // due scan, so this pass safely delivers it — exactly the retry that is
    // legitimate when no delivery began.
    await runDueIntents(NOW);
    expect(row().status).toBe('fired');
    expect(H.pushed).toHaveLength(1);
    // The resolve presents the ATTEMPT token, not the pre-delivery claim token.
    expect(H.resolved[0].token).toBe(H.lastBeginToken);

    // And it is not delivered again.
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(1);
    expect(H.resolved.filter((r) => r.status === 'fired')).toHaveLength(1);
  });

  it('termination AFTER delivery begins but before confirmation: unconfirmed, never re-sent', async () => {
    H.rows = [intent()];
    H.deliverThrows = true;
    await runDueIntents(NOW);

    // The marker was written before the throw, so the row is NOT claimable again.
    expect(row().status).toBe('delivering');
    expect(H.resolved).toHaveLength(0);
    expect(H.pushed).toHaveLength(0);

    // A later pass within the stale interval does not act.
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(0);

    // After the interval the attempt becomes `delivery_unconfirmed`, with
    // durable evidence and an Activity item — still no automatic resend.
    age();
    await runDueIntents(NOW);
    expect(row().status).toBe('delivery_unconfirmed');
    expect(String(row().resultSummary)).toContain('Delivery unconfirmed');
    expect(H.activity.some((a) => a.eventType === 'commitment.delivery_unconfirmed')).toBe(true);
    expect(H.pushed).toHaveLength(0);

    // Repeated later passes still do not resend.
    await runDueIntents(NOW);
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(0);
    expect(row().status).toBe('delivery_unconfirmed');
  });

  it('termination AFTER a confirmed send but before durable resolve: unconfirmed, not re-sent', async () => {
    H.rows = [intent()];
    H.resolveThrows = true;
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(1); // the send happened
    expect(row().status).toBe('delivering'); // the resolve did not

    age();
    await runDueIntents(NOW);
    expect(row().status).toBe('delivery_unconfirmed');
    expect(H.activity.some((a) => a.eventType === 'commitment.delivery_unconfirmed')).toBe(true);
    expect(H.pushed).toHaveLength(1); // never sent again
  });

  it('failure to persist the pre-send marker: nothing is sent, and the claim is released for retry', async () => {
    H.rows = [intent()];
    H.beginDelivery = 'false';
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(0);
    expect(row().status).toBe('pending');
    expect(H.released).toEqual(['si_1']);

    H.beginDelivery = 'ok';
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(1);
    expect(H.resolved.at(-1)).toMatchObject({ id: 'si_1', status: 'fired' });
  });

  it('concurrent runner that loses the claim neither begins delivery nor sends', async () => {
    H.rows = [intent({ status: 'pending' })];
    H.claimWins = false;
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(0);
    expect(row().status).toBe('pending');
    expect(H.resolved).toHaveLength(0);
  });

  it('a claim replaced between delivery and resolve is not reported as fired', async () => {
    H.rows = [intent()];
    H.stealClaimBeforeResolve = true;
    const s = await runDueIntents(NOW);

    // The send had already happened, so the message is real — but the row
    // belongs to the newer claimant now, and this runner must not claim it.
    expect(H.pushed).toHaveLength(1);
    expect(H.resolved).toHaveLength(0);
    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(row().status).toBe('delivering');
  });

  it('explicit operator retry is the only way an unconfirmed delivery is sent again', async () => {
    H.rows = [intent()];
    H.deliverThrows = true;
    await runDueIntents(NOW);
    age();
    await runDueIntents(NOW);
    expect(row().status).toBe('delivery_unconfirmed');

    // What the Commitments UI does: an explicit user "Retry delivery" moves it
    // back to pending. The runtime alone never does this.
    row().status = 'pending';
    H.deliverThrows = false;
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(1);
    expect(H.resolved.at(-1)).toMatchObject({ id: 'si_1', status: 'fired' });
  });

  it('routine rescheduling still works after the delivery marker moved the row to delivering', async () => {
    H.rows = [routine()];
    await runDueIntents(NOW);
    expect(H.pushed).toHaveLength(1);
    expect(H.resolved).toHaveLength(0);
    expect(H.rescheduled).toHaveLength(1);
    // The re-arm presents the attempt token: after `beginDelivery` the claim
    // token is stale, so a reschedule that used it would be refused.
    expect(H.rescheduled[0].token).toBe(H.lastBeginToken);
    expect(row().status).toBe('pending');
    expect(row().fireAt).toBeGreaterThan(NOW);
  });

  it('a routine whose delivery began and crashed stops as unconfirmed instead of rescheduling blindly', async () => {
    H.rows = [routine()];
    H.deliverThrows = true;
    await runDueIntents(NOW);
    expect(row().status).toBe('delivering');
    expect(H.rescheduled).toHaveLength(0);

    age();
    await runDueIntents(NOW);
    expect(row().status).toBe('delivery_unconfirmed');
    expect(H.rescheduled).toHaveLength(0);
    expect(H.pushed).toHaveLength(0);
  });
});
