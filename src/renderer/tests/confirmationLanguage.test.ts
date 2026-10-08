/**
 * v3.79.20 — confirmation language, through the SAME predicates the live
 * controller uses.
 *
 * `agentController.processMessageStream` decides a confirmation turn in this
 * order: `checkConfirmation(clean)` → execute the stored canonical target;
 * else `checkRejection(clean)` → cancel. This suite drives those two exported
 * functions exactly as the controller does (no private re-implementation), and
 * then proves the *effect* on a stored destructive proposal through the real
 * `confirmedExecutionArgs` + `toolExecutor` chain.
 *
 * The defect this pins: the predicates were English-oriented, so the ordinary
 * Icelandic confirmation `já` was neither a confirmation nor a rejection — a
 * user typing `já` after "should I delete …?" got nothing, while any turn
 * containing a stray English "yes"/"ok" short-circuited a destructive write.
 */

import { checkConfirmation, checkRejection } from '../lib/smartRouter';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── The real effect chain the controller uses on a confirmation turn ────────
// `agentController` does exactly this when `checkConfirmation` is true:
//   confirmedExecutionArgs(storedProposal) → withAuth(toolExecutor, { name, args })
// We reproduce that chain against a mocked IPC adapter, so "já" is proved to
// execute the STORED canonical row, and a conditional/negative does not.
const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

let rfiRows: any[] = [];
const invoke = vi.fn(async (command: string, args: any) => {
  const c = command.toLowerCase();
  const id = typeof args === 'string' ? args : args?.id;
  if (c.startsWith('rfi')) {
    if (c.includes('list')) return [...rfiRows];
    if (c.includes('get')) return rfiRows.find((r) => r.id === id) ?? null;
    if (c.includes('delete')) {
      const idx = rfiRows.findIndex((r) => r.id === id);
      if (idx >= 0) rfiRows.splice(idx, 1);
      return idx >= 0 ? 1 : 0;
    }
  }
  if (c.startsWith('project')) {
    if (c.includes('get')) return { id: P1, name: 'Operator Acceptance', lifecycle: 'active', status: 'active' };
    if (c.includes('list')) return [{ id: P1, name: 'Operator Acceptance', lifecycle: 'active', status: 'active' }];
  }
  return null;
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['delete_rfi']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  rfiRows = [
    { id: uuid(1), projectId: P1, rfiNo: 'RFI-004', subject: 'A beidni', status: 'submitted' },
    { id: uuid(2), projectId: P1, rfiNo: 'RFI-005', subject: 'B beidni', status: 'submitted' },
  ];
  invoke.mockClear();
});

/**
 * Emulate `agentController`'s confirmation branch faithfully: the stored
 * canonical target is the ONLY authority for what runs.
 */
async function runConfirmationTurn(userSays: string, stored: { action: string; resolvedTarget: any; parameters: any }) {
  if (!checkConfirmation(userSays)) {
    if (checkRejection(userSays)) return { branch: 'rejected' as const };
    return { branch: 'fell-through' as const };
  }
  const { confirmedExecutionArgs } = await import('../lib/atlasRuntime/confirmationTarget');
  const { toolExecutor } = await import('../lib/toolExecutor');
  const res = await withAuth(toolExecutor, { name: stored.action, args: confirmedExecutionArgs(stored) } as any);
  return { branch: 'confirmed' as const, res };
}

describe('v3.79.20 — the confirmation effect chain', () => {
  it('"já" executes the stored canonical target and deletes exactly that row', async () => {
    const { resolveDeleteTargetForConfirmation } = await import('../lib/toolExecutor');
    const resolved = await resolveDeleteTargetForConfirmation('delete_rfi', { targetName: 'A beidni' });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    // The confirmation turn tries to substitute B; the stored target must win.
    const stored = {
      action: 'delete_rfi',
      resolvedTarget: { ...resolved.target, resolvedAt: Date.now() },
      parameters: { targetName: 'B beidni' },
    };
    const outcome = await runConfirmationTurn('já', stored);
    expect(outcome.branch).toBe('confirmed');
    expect((outcome as any).res.metadata?.deleted).toBe(true);
    // Read-back: A gone, B kept.
    expect(rfiRows.some((r) => r.id === uuid(1))).toBe(false);
    expect(rfiRows.some((r) => r.id === uuid(2))).toBe(true);
  });

  it('"nei" cancels — nothing is deleted', async () => {
    const stored = { action: 'delete_rfi', resolvedTarget: { id: uuid(1), label: 'A beidni', tool: 'delete_rfi', resolvedAt: Date.now() }, parameters: {} };
    const outcome = await runConfirmationTurn('nei', stored);
    expect(outcome.branch).toBe('rejected');
    expect(rfiRows.length).toBe(2);
  });

  it('a conditional yes does NOT execute the destructive target', async () => {
    const stored = { action: 'delete_rfi', resolvedTarget: { id: uuid(1), label: 'A beidni', tool: 'delete_rfi', resolvedAt: Date.now() }, parameters: {} };
    const outcome = await runConfirmationTurn('já, en ekki eyða því', stored);
    expect(outcome.branch).not.toBe('confirmed');
    expect(rfiRows.some((r) => r.id === uuid(1))).toBe(true);
  });
});


describe('v3.79.20 — Icelandic and English confirmation corpus', () => {
  const POSITIVE = [
    // Icelandic deliberate confirmations
    'já',
    'Já',
    'JÁ',
    'já takk',
    'jájá',
    'já já',
    'staðfesti',
    'staðfest',
    'staðfesti það',
    'já staðfesti',
    'gerðu það',
    'já gerðu það',
    // English (existing behaviour preserved)
    'yes',
    'yes please',
    'yes do it',
    'yeah',
    'yep',
    'yup',
    'sure',
    'ok',
    'okay',
    'go ahead',
    'do it',
    'proceed',
    'confirm',
    'confirmed',
    'approved',
    'execute',
    'run it',
    'sounds good',
    'that works',
    "let's do it",
    'do that',
    'go for it',
  ];

  const NEGATIVE = [
    'no',
    'nei',
    'cancel',
    'hætta við',
    'hættu við',
    'ekki gera það',
    'never mind',
    'stop',
    'list my tasks',
    '',
  ];

  const CONDITIONAL_OR_NEGATED = [
    'já, en ekki eyða því',
    'já en ekki eyða því',
    'já kannski',
    'já, kannski seinna',
    'já ef þú ert viss',
    'já ef allt er í lagi',
    'já, bíddu aðeins',
    'já nema það sé öruggt',
    'yes, but do not delete it',
    "yes but don't delete it",
    'maybe',
    'yes maybe',
  ];

  it('recognises deliberate Icelandic affirmative confirmations', () => {
    for (const phrase of POSITIVE) {
      expect(checkConfirmation(phrase), `expected confirmation for "${phrase}"`).toBe(true);
    }
  });

  it('does not treat a negative/cancellation as confirmation', () => {
    for (const phrase of NEGATIVE) {
      expect(checkConfirmation(phrase), `must NOT confirm "${phrase}"`).toBe(false);
    }
  });

  it('does not treat a conditional/negated yes as unconditional confirmation', () => {
    for (const phrase of CONDITIONAL_OR_NEGATED) {
      expect(checkConfirmation(phrase), `must NOT confirm "${phrase}"`).toBe(false);
    }
  });

  it('recognises Icelandic and English cancellations', () => {
    for (const phrase of ['nei', 'ekki', 'hætta við', 'hættu við', 'cancel', 'no']) {
      expect(checkRejection(phrase), `expected rejection for "${phrase}"`).toBe(true);
    }
  });

  it('never treats an affirmative as a rejection', () => {
    for (const phrase of ['já', 'já takk', 'staðfesti', 'gerðu það', 'yes', 'yes please', 'do it']) {
      expect(checkRejection(phrase), `must NOT reject "${phrase}"`).toBe(false);
    }
  });

  it('a conditional yes is neither a confirmation nor a blind cancellation that hides intent', () => {
    // "já, en ekki eyða því" explicitly forbids the destructive act. It must at
    // minimum not confirm it. (It may be read as a rejection; both are safe.)
    const phrase = 'já, en ekki eyða því';
    expect(checkConfirmation(phrase)).toBe(false);
  });
});
