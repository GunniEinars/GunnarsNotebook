/**
 * Atlas must not do the same thing twice — it must escalate.
 *
 * Replayed from the live Menningarhúsið í Skagafirði action log: 191 actions
 * over ten weeks, of which 156 (82%) were `update_task`, one task was "updated"
 * fifteen times with an identical result summary, and only five actions in the
 * whole period created anything new. On 18 June the same task was re-updated
 * eight times in one day at exactly 35-minute intervals — the loop's own
 * minimum cycle — each time re-asserting a status the row already had.
 *
 * The only thing standing in the way was a line of prompt text:
 *
 *     AGENT HISTORY — RECENT ACTIONS (do NOT repeat these): …
 *
 * That is a request, not a rule. The `create_note` path had already learned
 * this and been given a hard guard ("AI sometimes ignores the advisory text");
 * the lesson was never generalised to writes, which are the overwhelming
 * majority of what the agent does.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '222b0aa7-a5fb-4c0f-aa8c-f60461478fd1';
const HOUR = 3_600_000;

let log: any[] = [];
vi.mock('../lib/autonomousAgent/reportingLayer', () => ({
  getActionLog: () => [...log],
}));

import {
  checkRepeat, getStuckActions, renderStuckActionsForPrompt, actionFingerprint, STUCK_THRESHOLD,
} from '../lib/autonomousAgent/repeatGuard';

const NOW = Date.UTC(2026, 7, 27, 12, 0, 0);

const entry = (over: Partial<any>) => ({
  id: `log_${Math.random()}`,
  timestamp: NOW - HOUR,
  projectId: PROJECT,
  projectName: 'Menningarhúsið í Skagafirði',
  goalId: 'goal_1',
  toolName: 'update_task',
  argsSummary: 'id: 67095da3-2e6f-4745-a781-fcdcd1…, status: in-progress, priority: urgent',
  result: 'success',
  resultSummary: 'Successfully updated task "Klára þverfaglega samræmingu (lagnir fyrst)"',
  relatedTaskId: '67095da3-2e6f-4745-a781-fcdcd10d4857',
  ...over,
});

const step = (over: Partial<any> = {}) => ({
  id: 'step_1',
  toolName: 'update_task',
  args: { id: '67095da3-2e6f-4745-a781-fcdcd10d4857', status: 'in-progress', priority: 'urgent' },
  status: 'pending' as const,
  relatedTaskId: '67095da3-2e6f-4745-a781-fcdcd10d4857',
  ...over,
});

beforeEach(() => { log = []; });

describe('the incident', () => {
  it('blocks the second identical update inside the window', () => {
    log = [entry({ timestamp: NOW - 35 * 60_000 })]; // 35 min ago — one loop cycle
    const v = checkRepeat(step(), PROJECT, NOW);
    expect(v.blocked).toBe(true);
    expect(v.priorCount).toBe(1);
  });

  it('would have stopped all but the first of the eight-in-one-day run', () => {
    // 18 June: eight updates at 35-minute intervals.
    const start = NOW - 8 * HOUR;
    let allowed = 0;
    for (let i = 0; i < 8; i++) {
      const at = start + i * 35 * 60_000;
      if (!checkRepeat(step(), PROJECT, at).blocked) {
        allowed += 1;
        log.push(entry({ timestamp: at }));
      }
    }
    expect(allowed).toBe(1);
  });

  it('says why, so the suppression is visible rather than silent', () => {
    log = [entry({ timestamp: NOW - 2 * HOUR }), entry({ timestamp: NOW - HOUR })];
    const v = checkRepeat(step(), PROJECT, NOW);
    expect(v.reason).toContain('Already did this 2×');
    expect(v.reason).toContain('no-op');
  });

  it('escalates its wording once the action is clearly not working', () => {
    log = Array.from({ length: STUCK_THRESHOLD }, (_, i) => entry({ timestamp: NOW - (i + 1) * HOUR }));
    expect(checkRepeat(step(), PROJECT, NOW).reason).toContain('escalate or change approach');
  });
});

describe('what it must NOT block', () => {
  it('allows the same action again once the window has passed', () => {
    log = [entry({ timestamp: NOW - 25 * HOUR })]; // update_ window is 24h
    expect(checkRepeat(step(), PROJECT, NOW).blocked).toBe(false);
  });

  it('allows a retry after a FAILED attempt — nothing was written', () => {
    log = [entry({ timestamp: NOW - HOUR, result: 'failed' })];
    expect(checkRepeat(step(), PROJECT, NOW).blocked).toBe(false);
  });

  it('does not block a different task', () => {
    log = [entry({ timestamp: NOW - HOUR })];
    const other = step({
      args: { id: 'd6593af5-64f4-4b77-9bf8-13e1b90130b1' },
      relatedTaskId: 'd6593af5-64f4-4b77-9bf8-13e1b90130b1',
    });
    expect(checkRepeat(other, PROJECT, NOW).blocked).toBe(false);
  });

  it('does not block a different tool on the same row', () => {
    log = [entry({ timestamp: NOW - HOUR })];
    expect(checkRepeat(step({ toolName: 'update_risk' }), PROJECT, NOW).blocked).toBe(false);
  });

  it('does not block the same action on a different project', () => {
    log = [entry({ timestamp: NOW - HOUR, projectId: 'other-project' })];
    expect(checkRepeat(step(), PROJECT, NOW).blocked).toBe(false);
  });
});

describe('telegram alerts', () => {
  /**
   * `alertQuality` dedups on the message TEXT, and the model rewrites the prose
   * every cycle — so 10 of the 24 real alerts fired inside its own 6h window.
   * Keying on the project instead of the wording is what actually holds.
   */
  it('blocks a re-alert even when the model rewrote the message', () => {
    log = [entry({
      timestamp: NOW - 2 * HOUR,
      toolName: 'send_telegram_message',
      relatedTaskId: undefined,
      argsSummary: 'message: ⚠️ Atlas varúð: Menningarhúsið…',
      resultSummary: 'Telegram notification sent: "⚠️ Atlas alert — first wording"',
    })];
    const s = step({
      toolName: 'send_telegram_message',
      relatedTaskId: undefined,
      args: { message: 'Completely different wording, same underlying alert', project: 'Menningarhúsið' },
    });
    expect(checkRepeat(s, PROJECT, NOW).blocked).toBe(true);
  });

  it('lets a genuinely new alert through after the window', () => {
    log = [entry({
      timestamp: NOW - 13 * HOUR,
      toolName: 'send_telegram_message',
      relatedTaskId: undefined,
      resultSummary: 'Telegram notification sent: "old"',
    })];
    const s = step({ toolName: 'send_telegram_message', relatedTaskId: undefined, args: { message: 'new' } });
    expect(checkRepeat(s, PROJECT, NOW).blocked).toBe(false);
  });
});

describe('escalation, not silence', () => {
  it('reports an action tried three or more times as stuck', () => {
    log = Array.from({ length: 15 }, (_, i) => entry({ timestamp: NOW - (i + 1) * HOUR }));
    const stuck = getStuckActions(PROJECT, 7, NOW);
    expect(stuck).toHaveLength(1);
    expect(stuck[0].attempts).toBe(15);
    expect(stuck[0].label).toBe('Klára þverfaglega samræmingu (lagnir fyrst)');
  });

  it('does not report a one-off as stuck', () => {
    log = [entry({ timestamp: NOW - HOUR })];
    expect(getStuckActions(PROJECT, 7, NOW)).toHaveLength(0);
  });

  it('tells the planner what failed and demands a different approach', () => {
    log = Array.from({ length: 5 }, (_, i) => entry({ timestamp: NOW - (i + 1) * HOUR }));
    const block = renderStuckActionsForPrompt(PROJECT, NOW);
    expect(block).toContain('ALREADY TRIED');
    expect(block).toContain('tried 5×');
    expect(block).toContain('Klára þverfaglega samræmingu (lagnir fyrst)');
    // The point is not to go quiet — it is to do something else.
    expect(block).toMatch(/escalate differently/);
  });

  it('is empty when the agent is behaving', () => {
    log = [entry({ timestamp: NOW - HOUR })];
    expect(renderStuckActionsForPrompt(PROJECT, NOW)).toBe('');
  });
});

describe('fingerprinting', () => {
  it('ignores arg wording for a write — the target row is the identity', () => {
    const a = actionFingerprint(step({ args: { id: 'abc', status: 'in-progress' } }), PROJECT);
    const b = actionFingerprint(step({ args: { id: 'abc', priority: 'urgent', note: 'different' } }), PROJECT);
    expect(a).toBe(b);
  });

  it('treats two different new records as different actions', () => {
    const a = actionFingerprint(step({ toolName: 'create_task', relatedTaskId: undefined, args: { title: 'Alpha' } }), PROJECT);
    const b = actionFingerprint(step({ toolName: 'create_task', relatedTaskId: undefined, args: { title: 'Beta' } }), PROJECT);
    expect(a).not.toBe(b);
  });

  it('treats the same new record as the same action regardless of case', () => {
    const a = actionFingerprint(step({ toolName: 'create_task', relatedTaskId: undefined, args: { title: 'Alpha' } }), PROJECT);
    const b = actionFingerprint(step({ toolName: 'create_task', relatedTaskId: undefined, args: { title: '  alpha ' } }), PROJECT);
    expect(a).toBe(b);
  });
});
