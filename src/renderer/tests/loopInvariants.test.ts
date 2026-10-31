/**
 * Phase 7 — the autonomous loop's structural invariants.
 *
 * The behaviour these protect is already correct. What they protect against is
 * the correctness being *silently reversed*, which is how the loop got into
 * trouble the first time: the only thing standing between Atlas and 191 actions
 * in ten weeks — 156 of them `update_task`, one row "updated" fifteen times, and
 * eight times in one day at exactly the loop's own 35-minute interval — was a
 * line of prompt text saying `do NOT repeat these`. That is a request, not a
 * rule.
 *
 * These are the rules. Each one is an ordering or a threshold that reads as
 * arbitrary in isolation and is load-bearing in practice, so each is asserted
 * against the source rather than left to a comment.
 *
 * What genuinely needs a live run — a day of real cycles, a real action log to
 * read the verb distribution from — is in the pre-production register. It
 * cannot be simulated honestly and is not simulated here.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

import { STUCK_THRESHOLD } from '../lib/autonomousAgent/repeatGuard';
import { wasApplied } from '../lib/toolOutcome';

const AGENT = path.resolve(__dirname, '../lib/autonomousAgent');
const read = (f: string) => fs.readFileSync(path.join(AGENT, f), 'utf8');

describe('a promise the user asked for outranks the planning budget', () => {
  const src = read('AutonomousAgent.ts');

  it('due reminders have a runtime that outranks the planning budget (M1)', () => {
    // "Chase this on Friday if it is still open" must not be skipped because
    // the planning budget happened to be exhausted, or because proactive
    // monitoring is OFF. It now runs on the application heartbeat in its own
    // runtime, before any planning decision exists at all.
    const runtime = read('commitmentRuntime.ts');
    expect(runtime).toContain("eventBus.on('timer:minute'");
    expect(runtime).toMatch(/runDueIntents\s*\(/);
    // …and the autonomous loop must not evaluate the same rows a second time.
    expect(src).not.toMatch(/runDueIntents\s*\(/);
    const gate = src.indexOf('if (!canExecuteNow()');
    expect(gate, 'the rate-limit gate not found in the tick').toBeGreaterThan(-1);
  });

  it('the inbox is polled before planning, not after', () => {
    // Mail that just landed should be reasoned about in THIS cycle rather than
    // next hour's. It is string matching over what Outlook already has, so it
    // costs nothing and runs on its own cadence.
    const poll = src.indexOf('pollInboxIfDue()');
    const gate = src.indexOf('if (!canExecuteNow()');
    expect(poll).toBeGreaterThan(-1);
    expect(poll).toBeLessThan(gate);
  });

  it('Atlas does not re-observe its own writes', () => {
    // Without a cooldown, every write Atlas makes fires DATA_CHANGED_EVENT,
    // which wakes the loop, which observes the change it just made.
    expect(src).toMatch(/SELF_TRIGGER_COOLDOWN_MS\s*=\s*90_000/);
    expect(src).toContain('lastAtlasAction');
  });
});

describe('repeat suppression is a filter, not a request', () => {
  const src = read('repeatGuard.ts');

  it('windows differ per verb family, for reasons', () => {
    // An update repeated within a day is noise; creating the same thing again
    // within three days is a duplicate row. An alert is keyed on the PROJECT
    // rather than the prose, because alertQuality fingerprints the TEXT and the
    // model rewords it every cycle — 10 of 24 real alerts fired inside its own
    // 6h window.
    expect(src).toMatch(/update_:\s*24/);
    expect(src).toMatch(/create_:\s*72/);
    expect(src).toMatch(/send_telegram_message:\s*12/);
  });

  it('escalates rather than going quiet', () => {
    // Suppression alone would leave the underlying problem unattended. After
    // three attempts the planner is told what it already tried and instructed
    // to do something different — raise a risk, raise an RFI, ask the user.
    expect(STUCK_THRESHOLD).toBe(3);
    expect(src).toContain('getStuckActions');
    expect(src).toContain('renderStuckActionsForPrompt');
  });

  it('a suppressed action is logged, never silently dropped', () => {
    // A silently dropped action would hide exactly the behaviour the guard
    // exists to expose.
    expect(src).toMatch(/skipped/i);
  });

  it('only successful actions count against a repeat', () => {
    // A failed write changed nothing, so retrying it is legitimate.
    expect(src).toMatch(/success/i);
  });
});

describe('one predicate decides whether anything happened', () => {
  it('the action log asks wasApplied rather than matching prefixes', () => {
    // executionLayer.isErrorContent used to be prefix-only — error, failed,
    // could not — and every resolver refusal starts with an ordinary word
    // ("No task matching ..."), so a REFUSED write was recorded in the action
    // log as a successful action. Both surfaces now share one predicate.
    const exec = read('executionLayer.ts');
    expect(exec).toContain('wasApplied');
    expect(exec).toMatch(/function isErrorContent[\s\S]{0,120}?wasApplied/);
  });

  it('a resolver refusal is not an application', () => {
    // The contract sentence every refusal in targetResolution ends with.
    expect(wasApplied('No task matching "Steypuvinna". Nothing was changed.')).toBe(false);
    expect(wasApplied('Updated RFI RFI-004 (status → answered).')).toBe(true);
  });

  it('the metadata flag wins over the wording', () => {
    expect(wasApplied('anything at all', { notApplied: true })).toBe(false);
  });

  it('an unknown shape counts as applied', () => {
    // A missing confirmation on a real write is worse than a redundant one.
    expect(wasApplied('Something the guard has never seen')).toBe(true);
  });
});

describe('every actionable row the planner sees can be acted on', () => {
  const planning = read('planningLayer.ts');
  const observation = read('observationLayer.ts');

  it('the loop observes the whole board, not nine registers', () => {
    // "What will burn me this week?" was answered without looking at the
    // inbox, the meeting record, the deliverables board or the calendar. On
    // the live project that hid 18 email-intel rows and 34 notes while the
    // agent re-nudged one task fifteen times.
    for (const s of ['emailSummary', 'meetingSummary', 'deliverableSummary', 'calendarSummary']) {
      expect(observation, `observation is missing ${s}`).toContain(s);
    }
  });

  it('cloud escalation is urgency-gated, and asks aiRouting for the policy', () => {
    // Routine cycles run free on local; a cycle whose urgency crosses the
    // threshold escalates its whole plan step, so judgment is cloud-quality
    // exactly when the stakes are real.
    expect(planning).toContain('autonomousUsesCloudForUrgency');
    expect(planning).toContain('autonomousCloudUrgencyThreshold');
    expect(planning).toContain('cloudAvailable()');
    expect(planning).not.toMatch(/aiProvider === 'openrouter'\s*\|\|/);
  });
});

describe('a deliberate outcome is never reported as a failure', () => {
  const src = read('AutonomousAgent.ts');

  // Both readers classify on `result.metadata`, never on the content text:
  //   reportingLayer  → 'skipped' / 'approval_needed' / 'failed' in the action log
  //   useAgentNotifications → whether to raise an "Agent action failed" toast
  //
  // The repeat guard's own suppression was reported with a `Skipped — …` STRING
  // and no metadata, so the guard working exactly as designed reached the user
  // as `Agent action failed / Skipped — Already did this 1× in the last 12h`.
  // The same omission on the ask-the-user branch logged a question awaiting an
  // answer as a failed action, despite a comment saying otherwise.
  it('a repeat suppression carries metadata.skipped', () => {
    const at = src.indexOf('Skipped — ${repeat.reason}');
    expect(at, 'repeat suppression result not found').toBeGreaterThan(-1);
    const stmt = src.slice(at, at + 200);
    expect(stmt, 'suppression is reported without metadata.skipped').toMatch(/skipped:\s*true/);
  });

  it('a question sent to the user carries metadata.requiresApproval', () => {
    const at = src.indexOf('approval_needed: question sent to user');
    expect(at, 'ask-user result not found').toBeGreaterThan(-1);
    const stmt = src.slice(at, at + 200);
    expect(stmt, 'the question is reported without metadata.requiresApproval')
      .toMatch(/requiresApproval:\s*true/);
  });

  it('the toast gate still suppresses both, so the flags are load-bearing', () => {
    const notif = fs.readFileSync(path.join(AGENT, 'useAgentNotifications.ts'), 'utf8');
    expect(notif).toMatch(/metadata\?\.skipped/);
    expect(notif).toMatch(/metadata\?\.requiresApproval/);
  });
});

describe('the mail/calendar watchers are not silently gated by loop backoff', () => {
  const src = read('AutonomousAgent.ts');

  it('scheduleNextTick clamps the computed delay to the enabled watcher intervals', () => {
    // pollInboxIfDue/pollCalendarIfDue only ever run at the top of a tick, so a
    // "check every 30 min" setting was meaningless the moment a quiet project
    // backed the loop off to its 3h zero-urgency ceiling — Outlook was never
    // even looked at. The watchers must not be at the mercy of the urgency ladder.
    const clampDef = src.indexOf('private clampToWatcherIntervals');
    const scheduleFn = src.indexOf('private scheduleNextTick');
    expect(clampDef, 'clampToWatcherIntervals not found').toBeGreaterThan(-1);
    expect(scheduleFn, 'scheduleNextTick not found').toBeGreaterThan(-1);
    expect(src.slice(scheduleFn, scheduleFn + 400)).toContain('clampToWatcherIntervals');
  });
});

describe("fresh Outlook signals have a ranked place in the loop's priorities", () => {
  const planning = read('planningLayer.ts');

  it('both prompts rank new mail/meetings explicitly, not just as unranked data', () => {
    // observationLayer injects matched mail/meetings as data blocks carrying
    // their own ACTION instructions, but the fixed priority list predates both
    // watchers — without an explicit tier, a fresh RFI answer by email had no
    // ranked place against overdue tasks when the cycle's action budget is tight.
    expect(planning).toMatch(/NEW MAIL or an UPCOMING MEETING/);
    expect(planning).toMatch(/New mail or an upcoming meeting/);
  });
});

/**
 * Every piece of model-authored prose the user sees passes the same gate.
 *
 * `alertQuality` was built for outbound alerts and applied only there. The
 * loop's "ask" flow — the approval-card question, which is also model-authored
 * and shown directly to the user — had no gate at all. On the live Ölgerðin
 * loop that produced a card reading "setja yfirferðarhæfi (revise) á alla 5
 * stöðluðar verkefnisstökvör um 8 daga óuppfættið": "verkefnisstökvör" and
 * "óuppfættið" are not Icelandic words, and a question the user cannot parse is
 * a question they cannot answer.
 */
describe('the confirmation question is gated like every other model-authored line', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'AutonomousAgent.ts'),
    'utf8'
  );

  it('validates the question before saving it', () => {
    const askBlock = src.slice(src.indexOf("plan.action === 'ask'"));
    expect(askBlock.slice(0, 1600)).toContain('validateAlertMessage');
  });

  it('suppresses rather than showing word-salad', () => {
    // The finding is not lost: the loop re-observes the same state next cycle
    // and gets another attempt at phrasing it.
    const askBlock = src.slice(src.indexOf("plan.action === 'ask'"));
    expect(askBlock.slice(0, 1600)).toMatch(/if \(!questionCheck\.ok\)/);
  });

  it('imports the gate rather than reimplementing it', () => {
    // Its repetition thresholds were tuned against real Icelandic alerts; a
    // second copy drifts away from them.
    expect(src).toContain("from './alertQuality'");
    expect(src).not.toMatch(/hasExcessiveRepetition\s*\(/);
  });
});
