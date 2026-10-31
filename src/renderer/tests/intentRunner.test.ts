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
let events: Record<string, any> = {};
let projects: Record<string, any> = {};
const resolved: Array<{ id: string; status: string; summary?: string }> = [];
const rescheduled: Array<{ id: string; nextFireAt: number; summary?: string }> = [];
const pushed: string[] = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      due: async () => [...dueIntents],
      list: async () => dueIntents.filter((i) => i.status === 'pending'),
      // Stage 2D (N8) — the claim/release/releaseStaleClaims race-safety
      // mechanism has its own dedicated coverage in
      // intentRunnerClaim.test.ts (mocked to actually contend). Here,
      // where every test is about condition-evaluation logic with no
      // contention, claim always wins so existing behaviour is unchanged.
      claim: async () => true,
      beginDelivery: async () => true,
      release: async () => true,
      releaseStaleClaims: async () => 0,
      recoverStaleDeliveries: async () => [],
      resolve: async (id: string, status: string, summary?: string) => {
        resolved.push({ id, status, summary });
        return { id, status };
      },
      reschedule: async (id: string, nextFireAt: number, summary?: string) => {
        rescheduled.push({ id, nextFireAt, summary });
        return true;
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
      // The condition reads ONE row by id: `deliverable_list` REQUIRES
      // projectId (no "all projects" mode), so the old `{}` call threw, was
      // caught into an empty array, and every reminder about a live deliverable
      // expired as "no longer exists".
      if (cmd === 'deliverable_get') return deliverables.find((d) => d.id === args.id) ?? null;
      if (cmd === 'event:get') return events[args.id] ?? null;
      if (cmd === 'project:get') return projects[args.id] ?? null;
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

// ATLAS_EVOLUTION_PLAN.md Delivery 3 — the Skill executor/registry has its own
// dedicated coverage (skillExecutor.test.ts, deadlineReview.test.ts,
// rfiImpactReview.test.ts). Here the concern is purely "does the RUNNER
// dispatch a run_skill action correctly", so `runSkill` itself is a
// fully-controlled fake — the real `deadline_review`/`rfi_impact_review`
// modules never execute (no real IPC, no real model call) from this file.
// A partial mock (not a full replacement) because `toolSchemas.ts` — pulled
// in transitively — calls the module's real `listSkills()` at import time to
// build the `run_skill` tool's enum; replacing the whole module would leave
// that undefined and crash on load.
let mockSkillResult: any = null;
const mockSkillCalls: Array<{ skillId: string; input: any; ctx: any; opts: any }> = [];
vi.mock('../lib/skills', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/skills')>();
  return {
    ...actual,
    runSkill: async (skillId: string, input: any, ctx: any, opts: any) => {
      mockSkillCalls.push({ skillId, input, ctx, opts });
      return mockSkillResult;
    },
  };
});

import { runDueIntents, renderPendingIntentsForPrompt } from '../lib/autonomousAgent/intentRunner';
import { __resetAlertDedup } from '../lib/autonomousAgent/alertQuality';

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
  ...over,
});

/** A daily-at-08:00 routine due right now, unless overridden. */
const routine = (over: Partial<any> = {}) =>
  intent({
    commitmentKind: 'routine',
    recurrenceRule: JSON.stringify({ type: 'daily', hour: 8, minute: 0 }),
    ...over,
  });

beforeEach(() => {
  dueIntents = [];
  tasks = {};
  rfis = [];
  deliverables = [];
  events = {};
  projects = { p1: { id: 'p1', name: 'Project One' } };
  resolved.length = 0;
  rescheduled.length = 0;
  pushed.length = 0;
  mockSkillResult = null;
  mockSkillCalls.length = 0;
  // Delivery de-duplication is text-based and persists for 6h across tests in
  // this file; without a reset a later test's identical reminder is suppressed
  // and its `messages` assertion has nothing to read.
  __resetAlertDedup();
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

  /**
   * This test used to write `status: 'issued'` — a value NO deliverable can
   * hold. `DELIVERABLE_STATUSES` is planned | in_progress | internal_review |
   * external_review | revision_required | approved | delivered | cancelled.
   *
   * Production hand-rolled the same invented value (`['issued','approved',
   * 'cancelled']`), so the fixture and the bug agreed with each other and the
   * test passed while the feature was broken: a genuinely DELIVERED deliverable
   * never satisfied the terminal check, so the reminder could never expire and
   * nagged about finished work for ever — the exact failure this module's
   * expiry rule exists to prevent. A fixture that uses an invented value
   * proves nothing.
   */
  it('does not fire for a deliverable that has been delivered', async () => {
    deliverables = [{ id: 'd1', title: 'A-101', status: 'delivered' }];
    dueIntents = [intent({ conditionType: 'deliverable_not_issued', conditionTargetId: 'd1' })];
    expect((await runDueIntents(NOW)).expired).toBe(1);
  });

  it('does not fire for an approved or cancelled deliverable either', async () => {
    for (const status of ['approved', 'cancelled']) {
      deliverables = [{ id: 'd1', title: 'A-101', status }];
      dueIntents = [intent({ conditionType: 'deliverable_not_issued', conditionTargetId: 'd1' })];
      expect((await runDueIntents(NOW)).expired, status).toBe(1);
    }
  });

  it('still fires while a deliverable is genuinely outstanding', async () => {
    // Anti-vacuous: if the terminal check went too wide, every intent would
    // expire and this suite would still be green on the cases above.
    for (const status of ['planned', 'in_progress', 'external_review', 'revision_required']) {
      deliverables = [{ id: 'd1', title: 'A-101', status }];
      dueIntents = [intent({ conditionType: 'deliverable_not_issued', conditionTargetId: 'd1' })];
      expect((await runDueIntents(NOW)).fired, status).toBe(1);
    }
  });

  it('expires an RFI reminder once the RFI is rejected, not only when answered', async () => {
    // The old check was `['answered','closed'].includes(status)`, so a REJECTED
    // RFI kept its reminder alive indefinitely.
    for (const status of ['rejected', 'answered', 'closed']) {
      rfis = [{ id: 'r1', rfiNo: 'RFI-142', status }];
      dueIntents = [intent({ conditionType: 'rfi_unanswered', conditionTargetId: 'r1' })];
      expect((await runDueIntents(NOW)).expired, status).toBe(1);
    }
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

  it('a routine renders its recurrence and next check, not a bare due date', async () => {
    dueIntents = [routine({ status: 'pending', fireAt: NOW + 48 * HOUR })];
    const block = await renderPendingIntentsForPrompt('p1');
    expect(block).toContain('ROUTINE');
    expect(block).toContain('every day at 08:00');
    expect(block).toContain('do not schedule a second one for the same thing');
  });
});

// ── ATLAS_EVOLUTION_PLAN.md Delivery 2 — Routines ──────────────────────────
//
// A routine never reaches a terminal state on a normal cycle: it is
// RESCHEDULED (status back to 'pending', fire_at advanced), never RESOLVED
// (a terminal status). These tests are the direct analogue of the
// `conditions`/`scope` blocks above, generalised to the case that does not
// terminate.
describe('routines', () => {
  it('condition holds — notifies AND reschedules; never resolved to a terminal status', async () => {
    // A distinctive title/detail — alertQuality's dedup is TEXT-based (6h
    // window, module-level state) and several earlier tests in this file
    // already "send" the default intent()'s title, which would otherwise
    // make this test's own delivery look like a duplicate of one of THOSE.
    dueIntents = [routine({ title: 'Routine cycle notify check', detail: 'Distinct from other fixtures in this file' })];
    const s = await runDueIntents(NOW);

    expect(pushed).toHaveLength(1); // notified
    expect(resolved).toHaveLength(0); // never a terminal resolve()
    expect(rescheduled).toHaveLength(1);
    expect(rescheduled[0].id).toBe('si_1');
    expect(rescheduled[0].nextFireAt).toBeGreaterThan(NOW); // always strictly in the future
    expect(s.fired).toBe(1);
  });

  it('condition does NOT hold — reschedules silently, no notification, never expired', async () => {
    tasks.t1 = { id: 't1', title: 'Done already', status: 'done' };
    dueIntents = [routine({ conditionType: 'task_open', conditionTargetId: 't1' })];
    const s = await runDueIntents(NOW);

    expect(pushed).toHaveLength(0); // §22 — nothing worth telling the user
    expect(resolved).toHaveLength(0); // a routine's condition clearing is NOT the same as a deferred intent expiring
    expect(rescheduled).toHaveLength(1);
    expect(rescheduled[0].summary).toMatch(/not raised/i);
    expect(s.expired).toBe(0);
  });

  it('the next occurrence is always computed from NOW, not from the stale fire_at — missed occurrences self-heal', async () => {
    // A daily routine that was due 5 days ago (app was closed) must land on
    // the NEXT future slot from NOW, never re-fire once per missed day.
    dueIntents = [routine({ fireAt: NOW - 5 * 24 * HOUR })];
    await runDueIntents(NOW);

    expect(rescheduled).toHaveLength(1);
    const next = rescheduled[0].nextFireAt;
    expect(next).toBeGreaterThan(NOW);
    // At most ~1 day ahead — proves it did NOT walk forward one missed
    // occurrence at a time (which would land it still deep in the past).
    expect(next - NOW).toBeLessThan(25 * HOUR);
  });

  it("the routine's project no longer exists — expires (terminal), never loops forever on a dead project", async () => {
    projects = {}; // p1 no longer resolves
    dueIntents = [routine({ projectId: 'p1' })];
    const s = await runDueIntents(NOW);

    expect(resolved).toEqual([{ id: 'si_1', status: 'expired', summary: 'Expired — its project no longer exists.' }]);
    expect(rescheduled).toHaveLength(0);
    expect(pushed).toHaveLength(0);
    expect(s.expired).toBe(1);
  });

  it('a workspace-wide routine (no projectId) is never blocked by the project-existence check', async () => {
    dueIntents = [routine({ projectId: null })];
    const s = await runDueIntents(NOW);
    expect(s.expired).toBe(0);
    expect(rescheduled).toHaveLength(1);
  });

  it('a malformed recurrence rule releases without acting rather than guessing a next occurrence', async () => {
    dueIntents = [routine({ recurrenceRule: 'not valid json' })];
    const s = await runDueIntents(NOW);

    expect(resolved).toHaveLength(0);
    expect(rescheduled).toHaveLength(0);
    expect(pushed).toHaveLength(0);
    expect(s.fired).toBe(0);
    expect(s.expired).toBe(0);
  });

  it('a routine with NO recurrence rule at all releases without acting (defensive — should not occur via the tool)', async () => {
    dueIntents = [routine({ recurrenceRule: null })];
    await runDueIntents(NOW);
    expect(rescheduled).toHaveLength(0);
    expect(resolved).toHaveLength(0);
  });

  it('two routines due in the same cycle are each evaluated and rescheduled independently', async () => {
    dueIntents = [routine({ id: 'r1' }), routine({ id: 'r2' })];
    const s = await runDueIntents(NOW);
    expect(rescheduled.map((r) => r.id).sort()).toEqual(['r1', 'r2']);
    expect(s.fired).toBe(2);
  });
});

// ── event_upcoming (Delivery 2, §14) — latent since schema v25, ────────────
//     unevaluated until now.
describe('conditions — event_upcoming', () => {
  const event = (over: Partial<any> = {}) => ({
    id: 'ev1',
    title: 'Samræmingarfundur',
    startTime: NOW + 10 * HOUR,
    ...over,
  });

  it('holds when the event is within the default 24h threshold', async () => {
    events.ev1 = event({ startTime: NOW + 10 * HOUR });
    dueIntents = [intent({ conditionType: 'event_upcoming', conditionTargetId: 'ev1' })];
    const s = await runDueIntents(NOW);
    expect(s.fired).toBe(1);
    expect(resolved[0].status).toBe('fired');
  });

  it('does not hold when the event is further away than the configured threshold', async () => {
    events.ev1 = event({ startTime: NOW + 72 * HOUR });
    dueIntents = [
      intent({
        conditionType: 'event_upcoming',
        conditionTargetId: 'ev1',
        actionPayload: JSON.stringify({ thresholdHours: 24 }),
      }),
    ];
    const s = await runDueIntents(NOW);
    expect(s.expired).toBe(1);
    expect(resolved[0].why ?? resolved[0].summary).toMatch(/more than 24h away/);
  });

  it('respects a custom thresholdHours from action_payload', async () => {
    events.ev1 = event({ startTime: NOW + 40 * HOUR });
    dueIntents = [
      intent({
        conditionType: 'event_upcoming',
        conditionTargetId: 'ev1',
        actionPayload: JSON.stringify({ thresholdHours: 48 }),
      }),
    ];
    const s = await runDueIntents(NOW);
    expect(s.fired).toBe(1); // 40h away is within a 48h threshold
  });

  it('an event exactly at the boundary holds (<=, not <)', async () => {
    events.ev1 = event({ startTime: NOW + 24 * HOUR });
    dueIntents = [
      intent({
        conditionType: 'event_upcoming',
        conditionTargetId: 'ev1',
        actionPayload: JSON.stringify({ thresholdHours: 24 }),
      }),
    ];
    const s = await runDueIntents(NOW);
    expect(s.fired).toBe(1);
  });

  it('an event already in the past does not hold', async () => {
    events.ev1 = event({ startTime: NOW - HOUR });
    dueIntents = [intent({ conditionType: 'event_upcoming', conditionTargetId: 'ev1' })];
    const s = await runDueIntents(NOW);
    expect(s.expired).toBe(1);
  });

  it('a deleted/missing event does not hold', async () => {
    // events.ev1 intentionally absent
    dueIntents = [intent({ conditionType: 'event_upcoming', conditionTargetId: 'ev1' })];
    const s = await runDueIntents(NOW);
    expect(s.expired).toBe(1);
    expect(resolved[0].summary).toMatch(/no longer exists/i);
  });

  it('no target recorded at all is treated as unconditional, matching every other condition type', async () => {
    dueIntents = [intent({ conditionType: 'event_upcoming', conditionTargetId: '' })];
    const s = await runDueIntents(NOW);
    expect(s.fired).toBe(1);
  });

  it('a routine using event_upcoming reschedules on hold, never resolves', async () => {
    events.ev1 = event({ startTime: NOW + 10 * HOUR });
    dueIntents = [routine({ conditionType: 'event_upcoming', conditionTargetId: 'ev1' })];
    const s = await runDueIntents(NOW);
    expect(rescheduled).toHaveLength(1);
    expect(resolved).toHaveLength(0);
    expect(s.fired).toBe(1);
  });
});

// ── ATLAS_EVOLUTION_PLAN.md Delivery 3 — run_skill, and the escalate_task/
//    create_task gap it closes ────────────────────────────────────────────
//
// Before this delivery `action` had exactly one live branch (`=== 'notify'`).
// `escalate_task`/`create_task` were declared in the schema/vocabulary and
// the Rust doc comment, but were never creatable (schedule_reminder never
// exposed an `action` param) and never implemented — anything that was not
// 'notify' silently fell through to the tail-end resolve/reschedule call
// with NO delivery and no effect, reported as a success. The tests below for
// an unsupported action are the non-vacuous proof of that fix: under the
// pre-fix single-`if` code, `action: 'escalate_task'` skipped the notify
// block entirely and fell through to `resolve(id, 'fired', ...)` /
// `reschedule(...)` with `summary.fired` incremented and nothing pushed to
// `pushed` — i.e. exactly the phantom-success shape this suite now asserts
// is GONE (status 'expired' / `s.failed`, never 'fired' / `s.fired`).
const skillPayload = (skillId: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({ skillId, skillVersion: 1, input: { lookaheadDays: 14 }, ...over });

describe('run_skill action', () => {
  it('a one-shot run_skill intent delivers and resolves fired when the Skill finds something', async () => {
    mockSkillResult = {
      ok: true,
      skillId: 'deadline_review',
      version: 1,
      output: {
        overdue: [{ id: 't1', type: 'task', label: 'Steypuvinna', dueAt: NOW - 86_400_000, daysOverdue: 1 }],
        upcoming: [],
        summary: { overdueCount: 1, upcomingCount: 0 },
      },
    };
    dueIntents = [intent({ action: 'run_skill', actionPayload: skillPayload('deadline_review') })];
    const s = await runDueIntents(NOW);

    expect(s.fired).toBe(1);
    expect(s.failed).toBe(0);
    expect(resolved[0].status).toBe('fired');
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toContain('Steypuvinna');
  });

  it('passes the cycle’s own clock and trusted scope into the Skill — never letting it re-derive `now`', async () => {
    mockSkillResult = {
      ok: true,
      skillId: 'deadline_review',
      version: 1,
      output: { overdue: [], upcoming: [], summary: { overdueCount: 0, upcomingCount: 0 } },
    };
    dueIntents = [routine({ action: 'run_skill', actionPayload: skillPayload('deadline_review') })];
    await runDueIntents(NOW);

    expect(mockSkillCalls).toHaveLength(1);
    expect(mockSkillCalls[0].skillId).toBe('deadline_review');
    // The cycle's clock, not a fresh Date.now() inside the Skill — so the
    // Skill's deadline arithmetic agrees with the condition that triggered it.
    expect(mockSkillCalls[0].ctx.now).toBe(NOW);
    expect(mockSkillCalls[0].ctx.source).toBe('routine');
    expect(mockSkillCalls[0].ctx.projectId).toBe('p1');
    expect(mockSkillCalls[0].ctx.commitmentId).toBe('si_1');
  });

  it('a one-shot run_skill intent resolves fired but delivers NOTHING when the Skill finds nothing worth reporting', async () => {
    mockSkillResult = {
      ok: true,
      skillId: 'deadline_review',
      version: 1,
      output: { overdue: [], upcoming: [], summary: { overdueCount: 0, upcomingCount: 3 } },
    };
    dueIntents = [intent({ action: 'run_skill', actionPayload: skillPayload('deadline_review') })];
    const s = await runDueIntents(NOW);

    expect(s.fired).toBe(1); // the commitment DID run this cycle
    expect(pushed).toHaveLength(0); // §19/§22 — nothing worth telling the user
    expect(resolved[0].status).toBe('fired');
  });

  it('a routine running rfi_impact_review delivers only when materialCount > 0, and reschedules either way', async () => {
    mockSkillResult = {
      ok: true,
      skillId: 'rfi_impact_review',
      version: 1,
      output: {
        findings: [{ rfiId: 'r1', label: 'RFI r1 — x', impact: 'material', reasons: ['blocks the pour'], affectedTaskIds: [], recommendedNextStep: 'Escalate' }],
        materialCount: 1,
        reviewSummary: { reviewedRfis: 1, totalUnresolved: 1, reviewedTasks: 0, totalRelevantTasks: 1 },
        truncated: false,
      },
    };
    dueIntents = [routine({ action: 'run_skill', actionPayload: skillPayload('rfi_impact_review') })];
    const s = await runDueIntents(NOW);

    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toContain('RFI r1 — x');
    expect(resolved).toHaveLength(0); // a routine never resolves on a normal cycle
    expect(rescheduled).toHaveLength(1);
    expect(s.fired).toBe(1);
  });

  it('a routine running rfi_impact_review with nothing material reschedules silently', async () => {
    mockSkillResult = {
      ok: true,
      skillId: 'rfi_impact_review',
      version: 1,
      output: { findings: [], materialCount: 0 },
    };
    dueIntents = [routine({ action: 'run_skill', actionPayload: skillPayload('rfi_impact_review') })];
    const s = await runDueIntents(NOW);

    expect(pushed).toHaveLength(0);
    expect(rescheduled).toHaveLength(1);
    expect(s.fired).toBe(1);
  });

  it('a one-shot run_skill intent whose Skill FAILS resolves expired, never fired, and delivers nothing', async () => {
    mockSkillResult = { ok: false, skillId: 'deadline_review', error: 'execution_failed', detail: 'boom' };
    dueIntents = [intent({ action: 'run_skill', actionPayload: skillPayload('deadline_review') })];
    const s = await runDueIntents(NOW);

    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(resolved[0].status).toBe('expired');
    expect(pushed).toHaveLength(0);
  });

  it('a routine whose Skill FAILS reschedules (does not kill a recurring commitment) but is counted as failed, not fired', async () => {
    mockSkillResult = { ok: false, skillId: 'rfi_impact_review', error: 'execution_failed', detail: 'cloud unreachable' };
    dueIntents = [routine({ action: 'run_skill', actionPayload: skillPayload('rfi_impact_review') })];
    const s = await runDueIntents(NOW);

    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(resolved).toHaveLength(0);
    expect(rescheduled).toHaveLength(1);
    expect(pushed).toHaveLength(0);
  });

  it('a malformed run_skill action_payload is rejected, never guessed at', async () => {
    dueIntents = [intent({ action: 'run_skill', actionPayload: 'not valid json' })];
    const s = await runDueIntents(NOW);

    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(resolved[0].status).toBe('expired');
    expect(pushed).toHaveLength(0);
  });

  it('a legacy/unsupported action (escalate_task) is REJECTED, never a phantom notify-style success — one-shot', async () => {
    dueIntents = [intent({ action: 'escalate_task' })];
    const s = await runDueIntents(NOW);

    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(resolved[0].status).toBe('expired');
    expect(pushed).toHaveLength(0);
  });

  it('a legacy/unsupported action (create_task) is REJECTED, never a phantom notify-style success — routine', async () => {
    dueIntents = [routine({ action: 'create_task' })];
    const s = await runDueIntents(NOW);

    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(resolved).toHaveLength(0);
    expect(rescheduled).toHaveLength(1); // a routine still keeps its cadence — cancel is the user's call, not a silent kill
    expect(pushed).toHaveLength(0);
  });
});
