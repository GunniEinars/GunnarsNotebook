/**
 * `validateFindings` — the gate between "a model read an email" and "the PM is
 * asked to approve a change to a contractual record" (§16).
 *
 * Two failure modes, treated differently on purpose:
 *   - FABRICATED evidence, an unknown kind or no evidence at all is REJECTED.
 *     If the model cannot point at words actually in the message, there is
 *     nothing to show the PM and nothing to be right about.
 *   - A real finding that cannot be pinned to a row, whose date the app cannot
 *     resolve, or whose certainty is a hedge DEGRADES to information. The
 *     sentence is still worth reading — it just may not become a proposed write.
 *
 * That asymmetry is the same one `taskStatus.ts` and `riskStatus.ts` use: losing
 * a signal is worse than showing one too many, and letting a guess become a
 * write is worse than both.
 *
 * Pure module. No mocks: every rule below is a refusal or a downgrade the
 * production code owns, and the fixture `text` really contains every evidence
 * string, so containment is exercised rather than bypassed.
 *
 * KNOWN BLOCKERS on the current working tree (uncommitted WIP, reported rather
 * than worked around):
 *
 *   1. `types.ts:228` carries a stray `}` (TS1128). The module does not parse,
 *      so this file cannot even load `findings.ts` — esbuild transform error.
 *   2. `findings.ts:254` calls `isAwaitingResponse(candidate.status)`, but the
 *      predicate takes the ROW (`{ status }`) and reads `rfi?.status`. Passing a
 *      string makes it read `undefined`, so EVERY `rfi_answer` degrades with
 *      "it is already <status>" and no RFI is ever proposed (tests 1, 8c, 13).
 *   3. The one-action-per-row guard at `findings.ts:281` keys creations on
 *      `title|undefined:-`, so the first `new_action`/`risk_signal` claims the
 *      key and every later one is dropped silently — 12 distinct creations
 *      yield ONE result (test 15, and the distinct-creations test).
 */

import { describe, it, expect } from 'vitest';
import { validateFindings, MAX_FINDINGS } from '../lib/communications/findings';
import type { EntityCandidate } from '../lib/communications/entityCandidates';
import type { Certainty, CommunicationFinding, FindingKind } from '../lib/communications/types';

/** Monday 21 September 2026 — the communication's OWN timestamp. */
const TS = new Date(2026, 8, 21).getTime();

/** Evidence strings, each a verbatim sentence of `TEXT` below. */
const EVIDENCE = {
  rfi: 'Samningurinn er endurskoðaður og við sendum uppfært skjal á fimmtudag.',
  deliverable: 'Við eigum að skila burðarþolshönnun á fimmtudag.',
  task: 'Steypuvinnan er komin í gang og verður kláruð í næstu viku.',
  newAction: 'Þarf að panta steypu fyrir sökkulinn.',
  risk: 'Það er hætta á töfum vegna veðurs.',
  info: 'Fundurinn var haldinn í gær og var vel heppnaður.',
};

const TEXT = [
  'Sæl, hér er stutt samantekt.',
  EVIDENCE.task,
  EVIDENCE.newAction,
  EVIDENCE.risk,
  EVIDENCE.deliverable,
  EVIDENCE.rfi,
  EVIDENCE.info,
].join(' ');

/** Long enough to trip the containment check, and definitely not in `TEXT`. */
const FABRICATED = 'Þetta er ekki í textanum og er nógu langt til að vera hafnað.';

const rfi = (over: Partial<EntityCandidate> = {}): EntityCandidate => ({
  id: 'rfi-1',
  entityType: 'rfi',
  label: 'RFI-004',
  status: 'under_review',
  ...over,
});

const deliverable = (over: Partial<EntityCandidate> = {}): EntityCandidate => ({
  id: 'del-1',
  entityType: 'deliverable',
  label: 'AF-102',
  status: 'planned',
  ...over,
});

const task = (over: Partial<EntityCandidate> = {}): EntityCandidate => ({
  id: 'task-1',
  entityType: 'task',
  label: 'Steypuvinna',
  status: 'todo',
  ...over,
});

function run(findings: CommunicationFinding[], candidates: EntityCandidate[] = []) {
  return validateFindings({
    findings,
    candidates,
    projectId: 'proj-1',
    text: TEXT,
    timestamp: TS,
  });
}

function finding(over: Partial<CommunicationFinding> = {}): CommunicationFinding {
  return {
    kind: 'rfi_answer',
    entityType: 'rfi',
    entityId: 'rfi-1',
    evidence: EVIDENCE.rfi,
    certainty: 'likely',
    ...over,
  };
}

describe('evidence is the one thing that cannot be invented', () => {
  // FAILS today: `isAwaitingResponse(candidate.status)` at findings.ts:254 is
  // handed a status string, not the row, so it reports `false` for every value
  // and this finding degrades to `it is already under_review`.
  it('builds mark_rfi_answered for a well-formed rfi_answer', () => {
    const { validated, rejected } = run(
      [finding({ statusText: 'answered' })],
      [rfi()],
    );

    expect(rejected).toBe(0);
    expect(validated).toHaveLength(1);
    const f = validated[0];
    expect(f.kind).toBe('rfi_answer');
    expect(f.originalKind).toBe('rfi_answer');
    expect(f.entityId).toBe('rfi-1');
    expect(f.entityLabel).toBe('RFI-004');
    expect(f.action).not.toBeNull();
    expect(f.action!.actionType).toBe('mark_rfi_answered');
    expect(f.action!.toolName).toBe('update_rfi');
    expect(f.action!.args).toEqual({ id: 'rfi-1', status: 'answered' });
    expect(f.action!.field).toBe('status');
  });

  it('rejects evidence that is not in the text, and counts it', () => {
    // The same finding with real evidence survives — so the rejection below is
    // containment, not some other rule firing on a malformed fixture.
    const good = run([finding({ statusText: 'answered' })], [rfi()]);
    expect(good.validated).toHaveLength(1);

    const { validated, rejected } = run(
      [finding({ evidence: FABRICATED, statusText: 'answered' })],
      [rfi()],
    );
    expect(validated).toHaveLength(0);
    expect(rejected).toBe(1);
  });

  it('rejects an unknown kind', () => {
    const { validated, rejected } = run(
      [{ kind: 'banana' as FindingKind, evidence: EVIDENCE.rfi, certainty: 'confirmed' }],
      [rfi()],
    );
    expect(validated).toHaveLength(0);
    expect(rejected).toBe(1);
  });
});

describe('a hedge never proposes', () => {
  it('degrades a watch-certainty rfi_answer to information_only', () => {
    const { validated } = run(
      [finding({ certainty: 'watch', statusText: 'answered' })],
      [rfi()],
    );
    expect(validated).toHaveLength(1);
    const f = validated[0];
    expect(f.kind).toBe('information_only');
    expect(f.originalKind).toBe('rfi_answer');
    expect(f.infoReason).toBeTruthy();
    expect(f.infoReason).toMatch(/confirmation/i);
    expect(f.action).toBeNull();
  });
});

describe('entity and date resolution are app-owned', () => {
  it('degrades to information when the entity is not in the candidate list', () => {
    const { validated } = run(
      [finding({ entityId: 'rfi-404', statusText: 'answered' })],
      [rfi()],
    );
    expect(validated).toHaveLength(1);
    const f = validated[0];
    expect(f.kind).toBe('information_only');
    expect(f.action).toBeNull();
    expect(f.infoReason).toMatch(/matched/i);
  });

  it('degrades a date phrase the app cannot read', () => {
    const { validated } = run(
      [
        {
          kind: 'deliverable_date_change',
          entityType: 'deliverable',
          entityId: 'del-1',
          evidence: EVIDENCE.deliverable,
          certainty: 'likely',
          dateText: 'sometime soon',
        },
      ],
      [deliverable()],
    );
    expect(validated).toHaveLength(1);
    const f = validated[0];
    expect(f.kind).toBe('information_only');
    expect(f.action).toBeNull();
    expect(f.infoReason).toMatch(/could not be read/i);
  });

  it('resolves "Thursday" against the communication timestamp, not today', () => {
    const { validated } = run(
      [
        {
          kind: 'deliverable_date_change',
          entityType: 'deliverable',
          entityId: 'del-1',
          evidence: EVIDENCE.deliverable,
          certainty: 'likely',
          dateText: 'Thursday',
        },
      ],
      [deliverable()],
    );

    expect(validated).toHaveLength(1);
    const f = validated[0];
    expect(f.action).not.toBeNull();
    expect(f.action!.actionType).toBe('update_deliverable_date');
    expect(f.action!.toolName).toBe('update_deliverable');
    // Monday 21 Sep + 3 days.
    expect(f.action!.args.plannedDue).toBe(new Date(2026, 8, 24).getTime());
    expect(f.action!.field).toBe('plannedDue');
  });

  it('treats month precision as information, never a date', () => {
    const { validated } = run(
      [
        {
          kind: 'deliverable_date_change',
          entityType: 'deliverable',
          entityId: 'del-1',
          evidence: EVIDENCE.deliverable,
          certainty: 'likely',
          dateText: 'early October',
        },
      ],
      [deliverable()],
    );
    expect(validated).toHaveLength(1);
    const f = validated[0];
    expect(f.kind).toBe('information_only');
    expect(f.action).toBeNull();
    expect(f.infoReason).toMatch(/not a specific day/i);
  });
});

describe('status vocabulary is register-owned', () => {
  it('refuses a status no RFI register uses', () => {
    const { validated } = run([finding({ statusText: 'banana' })], [rfi()]);
    expect(validated[0].kind).toBe('information_only');
    expect(validated[0].action).toBeNull();
    expect(validated[0].infoReason).toMatch(/not a status this register uses/i);
  });

  it('refuses a backwards move (the "open" alias means submitted, not a forward step)', () => {
    const { validated } = run([finding({ statusText: 'open' })], [rfi()]);
    expect(validated[0].kind).toBe('information_only');
    expect(validated[0].action).toBeNull();
    expect(validated[0].infoReason).toMatch(/not something a message can establish/i);
  });

  // FAILS today for the same reason as the first case: the awaiting-response
  // guard refuses every candidate before `closed` is ever considered.
  it('accepts closed as a forward move', () => {
    const { validated } = run([finding({ statusText: 'closed' })], [rfi()]);
    expect(validated[0].action).not.toBeNull();
    expect(validated[0].action!.args.status).toBe('closed');
    expect(validated[0].action!.field).toBe('status');
  });
});

describe('a register row that is already settled cannot be moved again', () => {
  it.each(['answered', 'closed', 'rejected'])(
    'refuses to "answer" an RFI that is already %s (§23)',
    (status) => {
      const { validated } = run([finding({ statusText: 'answered' })], [rfi({ status })]);
      expect(validated).toHaveLength(1);
      expect(validated[0].kind).toBe('information_only');
      expect(validated[0].action).toBeNull();
      expect(validated[0].infoReason).toContain(`already ${status}`);
    },
  );

  it('resolves the "in progress" alias for a task, and builds update_task_status', () => {
    const { validated } = run(
      [
        {
          kind: 'task_status_change',
          entityType: 'task',
          entityId: 'task-1',
          evidence: EVIDENCE.task,
          certainty: 'likely',
          statusText: 'in progress',
        },
      ],
      [task()],
    );
    expect(validated).toHaveLength(1);
    expect(validated[0].action).not.toBeNull();
    expect(validated[0].action!.actionType).toBe('update_task_status');
    expect(validated[0].action!.toolName).toBe('update_task');
    expect(validated[0].action!.args).toEqual({ id: 'task-1', status: 'in-progress' });
    expect(validated[0].action!.field).toBe('status');
  });

  it('refuses to move a done task', () => {
    const { validated } = run(
      [
        {
          kind: 'task_status_change',
          entityType: 'task',
          entityId: 'task-1',
          evidence: EVIDENCE.task,
          certainty: 'likely',
          statusText: 'in progress',
        },
      ],
      [task({ status: 'done' })],
    );
    expect(validated[0].kind).toBe('information_only');
    expect(validated[0].action).toBeNull();
    expect(validated[0].infoReason).toContain('already done');
  });
});

describe('new items need no candidate — but need their own substance', () => {
  it('builds create_task for a confirmed new_action', () => {
    const { validated } = run([
      {
        kind: 'new_action',
        title: 'Panta steypu',
        evidence: EVIDENCE.newAction,
        certainty: 'confirmed',
      },
    ]);
    expect(validated).toHaveLength(1);
    const action = validated[0].action;
    expect(action).not.toBeNull();
    expect(action!.actionType).toBe('create_task');
    expect(action!.toolName).toBe('create_task');
    expect(action!.args.projectId).toBe('proj-1');
    expect(action!.args.title).toBe('Panta steypu');
    expect(action!.args.status).toBe('todo');
    expect(action!.args.priority).toBe('medium');
  });

  it('degrades a new_action title too short to be an action', () => {
    const { validated } = run([
      {
        kind: 'new_action',
        title: 'ab',
        evidence: EVIDENCE.newAction,
        certainty: 'confirmed',
      },
    ]);
    expect(validated).toHaveLength(1);
    expect(validated[0].kind).toBe('information_only');
    expect(validated[0].action).toBeNull();
  });

  it('builds create_risk with code-owned defaults, never model-chosen scores', () => {
    const { validated } = run([
      {
        kind: 'risk_signal',
        title: 'Veðurtöf',
        evidence: EVIDENCE.risk,
        certainty: 'likely',
      },
    ]);
    expect(validated).toHaveLength(1);
    const action = validated[0].action;
    expect(action).not.toBeNull();
    expect(action!.actionType).toBe('create_risk');
    expect(action!.toolName).toBe('create_risk');
    expect(action!.args.likelihood).toBe(2);
    expect(action!.args.impact).toBe(3);
  });

  it('degrades a risk title too short to raise', () => {
    const { validated } = run([
      {
        kind: 'risk_signal',
        title: 'Töf.',
        evidence: EVIDENCE.risk,
        certainty: 'likely',
      },
    ]);
    expect(validated).toHaveLength(1);
    expect(validated[0].kind).toBe('information_only');
    expect(validated[0].action).toBeNull();
    expect(validated[0].infoReason).toMatch(/too short/i);
  });
});

describe('one action per row + field', () => {
  // FAILS today via blocker (2): both findings degrade before the row+field
  // guard runs, so there is no action to collapse. Once (2) is fixed this pins
  // the guard: the second finding about the same candidate adds no action.
  it('collapses two identical rfi_answer findings onto ONE action', () => {
    const { validated } = run(
      [
        finding({ statusText: 'answered' }),
        finding({ statusText: 'answered' }),
      ],
      [rfi()],
    );
    expect(validated.filter((f) => f.action)).toHaveLength(1);
    expect(validated).toHaveLength(1);
  });
});

describe('kinds that describe meaning never carry an action', () => {
  it.each(['decision', 'commitment', 'schedule_impact', 'information_only'] as FindingKind[])(
    'keeps %s as its own kind with action null',
    (kind) => {
      const { validated } = run([
        { kind, evidence: EVIDENCE.info, certainty: 'confirmed' },
      ]);
      expect(validated).toHaveLength(1);
      expect(validated[0].kind).toBe(kind);
      expect(validated[0].action).toBeNull();
    },
  );
});

describe('the cap is enforced', () => {
  // FAILS today via blocker (3): the row+field claim is
  // `title|undefined:-` for creations, so the first new_action claims it and
  // the other eleven are dropped silently. The cap is never reached — the
  // actual result is 1, not MAX_FINDINGS.
  it(`returns at most MAX_FINDINGS (${MAX_FINDINGS}) results`, () => {
    const findings: CommunicationFinding[] = Array.from({ length: 12 }, (_, i) => ({
      kind: 'new_action' as const,
      title: `Verkþáttur ${i + 1}`,
      evidence: EVIDENCE.newAction,
      certainty: 'confirmed' as Certainty,
    }));
    const { validated } = run(findings);
    expect(validated).toHaveLength(MAX_FINDINGS);
    expect(validated.every((f) => f.action !== null)).toBe(true);
  });

  // The crisp form of blocker (3): distinct creations are distinct decisions,
  // and neither may vanish because they share a claim key.
  it('two DISTINCT new_action titles each earn an action', () => {
    const { validated } = run([
      {
        kind: 'new_action',
        title: 'Panta steypu',
        evidence: EVIDENCE.newAction,
        certainty: 'confirmed',
      },
      {
        kind: 'new_action',
        title: 'Panta járnbendingu',
        evidence: EVIDENCE.newAction,
        certainty: 'confirmed',
      },
    ]);
    expect(validated.filter((f) => f.action)).toHaveLength(2);
  });
});
