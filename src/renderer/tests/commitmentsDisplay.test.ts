/**
 * Pure display-shaping tests for the Atlas Commitments UI (`scheduled_intents`).
 * No IPC, no rendering — see `commitmentsDisplay.ts` for why.
 */
import { describe, it, expect } from 'vitest';
import {
  humanizeCondition,
  humanizeAction,
  humanizeKind,
  humanizeStatus,
  resolveProjectDisplay,
  buildDisplayCommitments,
  splitCommitments,
} from '../lib/autonomousAgent/commitmentsDisplay';
import type { ScheduledIntent } from '../lib/bindings';

function makeIntent(overrides: Partial<ScheduledIntent> = {}): ScheduledIntent {
  return {
    id: 'intent-1',
    projectId: 'proj-a',
    kind: 'reminder',
    title: 'Follow up on RFI-004',
    detail: 'Check whether the consultant has answered.',
    fireAt: 1_000,
    conditionType: 'rfi_unanswered',
    conditionTargetId: 'rfi-4',
    action: 'notify',
    actionPayload: '{}',
    status: 'pending',
    firedAt: null,
    resultSummary: '',
    createdAt: 500,
    updatedAt: 500,
    commitmentKind: 'deferred',
    recurrenceRule: null,
    ...overrides,
  };
}

describe('humanizeCondition', () => {
  it('renders the five known condition types in plain language', () => {
    expect(humanizeCondition('always')).toMatch(/no condition/i);
    expect(humanizeCondition('task_open')).toBe('If the task is still open');
    expect(humanizeCondition('rfi_unanswered')).toBe('If the RFI is still awaiting a response');
    expect(humanizeCondition('deliverable_not_issued')).toMatch(/deliverable/i);
    expect(humanizeCondition('event_upcoming')).toMatch(/meeting/i);
  });

  it('an unrecognised condition type is shown readably, never thrown or hidden', () => {
    expect(humanizeCondition('some_new_condition')).toContain('some new condition');
  });
});

describe('humanizeAction', () => {
  it('renders the three known actions', () => {
    expect(humanizeAction('notify')).toMatch(/notify/i);
    expect(humanizeAction('escalate_task')).toMatch(/escalate/i);
    expect(humanizeAction('create_task')).toMatch(/create/i);
  });

  it('an unrecognised action falls back to a readable, de-slugged string', () => {
    expect(humanizeAction('do_something_new')).toBe('do something new');
  });
});

describe('humanizeKind', () => {
  it('renders the three known kinds', () => {
    expect(humanizeKind('reminder')).toBe('Reminder');
    expect(humanizeKind('followup')).toBe('Follow-up');
    expect(humanizeKind('check')).toBe('Check-in');
  });

  it('an unrecognised kind falls back to a readable string, never crashes', () => {
    expect(humanizeKind('mission')).toBe('mission');
  });
});

describe('humanizeStatus', () => {
  it.each([
    ['pending', 'active'],
    ['paused', 'paused'],
    ['fired', 'done'],
    ['expired', 'cancelled'],
    ['cancelled', 'cancelled'],
    ['delivery_unconfirmed', 'paused'],
  ] as const)('%s status maps to tone %s', (status, tone) => {
    expect(humanizeStatus(status).tone).toBe(tone);
  });

  it('an unconfirmed delivery is named as such, never as Paused or Fired', () => {
    expect(humanizeStatus('delivery_unconfirmed').label).toBe('Delivery unconfirmed');
  });

  it('an unrecognised status is shown verbatim rather than hidden — losing a row is worse', () => {
    const { label, tone } = humanizeStatus('some_future_status');
    expect(label).toBe('some_future_status');
    expect(tone).toBe('cancelled');
  });
});

describe('resolveProjectDisplay', () => {
  const projects = [
    { id: 'proj-a', name: 'Menningarhúsið í Skagafirði' },
    { id: 'proj-b', name: 'Ölgerðin' },
  ];

  it('a null projectId is an unscoped, workspace-wide commitment — not a missing project', () => {
    const out = resolveProjectDisplay(null, projects);
    expect(out.missing).toBe(false);
    expect(out.name).toBe('All projects');
    expect(out.id).toBeNull();
  });

  it('a projectId matching a real project resolves its name', () => {
    const out = resolveProjectDisplay('proj-b', projects);
    expect(out.missing).toBe(false);
    expect(out.name).toBe('Ölgerðin');
  });

  it('a projectId matching NO real project is reported as missing, truthfully — never reattached elsewhere', () => {
    const out = resolveProjectDisplay('deleted-project-id', projects);
    expect(out.missing).toBe(true);
    expect(out.name).toMatch(/no longer exists/i);
    // The id is preserved even though the project is gone — never silently
    // swapped for another project's id or name.
    expect(out.id).toBe('deleted-project-id');
  });
});

describe('buildDisplayCommitments', () => {
  const projects = [{ id: 'proj-a', name: 'Menningarhúsið í Skagafirði' }];

  it('maps every field for a real row, including a deleted-project case', () => {
    const intents = [
      makeIntent({ id: 'a', projectId: 'proj-a' }),
      makeIntent({ id: 'b', projectId: 'gone', status: 'fired' }),
    ];
    const out = buildDisplayCommitments(intents, projects);
    expect(out).toHaveLength(2);
    expect(out[0].project.name).toBe('Menningarhúsið í Skagafirði');
    expect(out[0].conditionLabel).toBe('If the RFI is still awaiting a response');
    expect(out[0].actionLabel).toMatch(/notify/i);
    expect(out[0].statusLabel).toBe('Watching');
    expect(out[0].recurrenceLabel).toBeNull();
    expect(out[1].project.missing).toBe(true);
    expect(out[1].statusLabel).toBe('Fired');
  });

  it('a routine row carries a recurrenceLabel humanised from its stored rule', () => {
    const intents = [
      makeIntent({
        id: 'r1',
        commitmentKind: 'routine',
        recurrenceRule: JSON.stringify({ type: 'weekly', weekday: 1, hour: 8, minute: 0 }),
      }),
    ];
    const out = buildDisplayCommitments(intents, projects);
    expect(out[0].recurrenceLabel).toBe('every Monday at 08:00');
  });

  it('a routine row with a malformed/missing rule falls back to a generic label, never throws', () => {
    const intents = [makeIntent({ id: 'r2', commitmentKind: 'routine', recurrenceRule: 'not json' })];
    const out = buildDisplayCommitments(intents, projects);
    expect(out[0].recurrenceLabel).toBe('recurring');
  });

  it('a deferred row never carries a recurrenceLabel even if recurrenceRule is somehow set', () => {
    const intents = [
      makeIntent({
        id: 'd1',
        commitmentKind: 'deferred',
        recurrenceRule: JSON.stringify({ type: 'daily', hour: 8, minute: 0 }),
      }),
    ];
    const out = buildDisplayCommitments(intents, projects);
    expect(out[0].recurrenceLabel).toBeNull();
  });
});

describe('splitCommitments', () => {
  const projects: Array<{ id: string; name: string }> = [];

  it('separates routines from deferred commitments even when both are active', () => {
    const items = buildDisplayCommitments(
      [
        makeIntent({ id: 'routine-1', commitmentKind: 'routine', status: 'pending', fireAt: 2000 }),
        makeIntent({ id: 'deferred-1', commitmentKind: 'deferred', status: 'pending', fireAt: 1000 }),
      ],
      projects
    );
    const { routines, deferred, resolved } = splitCommitments(items);
    expect(routines.map((i) => i.intent.id)).toEqual(['routine-1']);
    expect(deferred.map((i) => i.intent.id)).toEqual(['deferred-1']);
    expect(resolved).toHaveLength(0);
  });

  it('active items (routines and deferred) sort soonest-first within their own group', () => {
    const items = buildDisplayCommitments(
      [
        makeIntent({ id: 'late', commitmentKind: 'routine', fireAt: 3000, status: 'pending' }),
        makeIntent({ id: 'soon', commitmentKind: 'routine', fireAt: 1000, status: 'pending' }),
        makeIntent({ id: 'mid', commitmentKind: 'routine', fireAt: 2000, status: 'pending' }),
      ],
      projects
    );
    const { routines } = splitCommitments(items);
    expect(routines.map((i) => i.intent.id)).toEqual(['soon', 'mid', 'late']);
  });

  it('a PAUSED routine counts as active (still shown among routines), not resolved', () => {
    const items = buildDisplayCommitments(
      [makeIntent({ id: 'paused-routine', commitmentKind: 'routine', status: 'paused' })],
      projects
    );
    const { routines, resolved } = splitCommitments(items);
    expect(routines.map((i) => i.intent.id)).toEqual(['paused-routine']);
    expect(resolved).toHaveLength(0);
  });

  it('resolved (fired/expired/cancelled) commitments sort most-recent-first and are separated from active', () => {
    const items = buildDisplayCommitments(
      [
        makeIntent({ id: 'old-fired', fireAt: 1000, status: 'fired' }),
        makeIntent({ id: 'new-expired', fireAt: 3000, status: 'expired' }),
        makeIntent({ id: 'still-pending', fireAt: 2000, status: 'pending' }),
        makeIntent({ id: 'cancelled-one', fireAt: 500, status: 'cancelled' }),
      ],
      projects
    );
    const { deferred, resolved } = splitCommitments(items);
    expect(deferred.map((i) => i.intent.id)).toEqual(['still-pending']);
    expect(resolved.map((i) => i.intent.id)).toEqual(['new-expired', 'old-fired', 'cancelled-one']);
  });

  it('a cancelled ROUTINE moves to resolved, not routines — cancellation is terminal for both kinds', () => {
    const items = buildDisplayCommitments(
      [makeIntent({ id: 'cancelled-routine', commitmentKind: 'routine', status: 'cancelled' })],
      projects
    );
    const { routines, resolved } = splitCommitments(items);
    expect(routines).toHaveLength(0);
    expect(resolved.map((i) => i.intent.id)).toEqual(['cancelled-routine']);
  });

  it('an unconfirmed delivery is its own group — neither an active reminder nor history', () => {
    const items = buildDisplayCommitments(
      [
        makeIntent({ id: 'unconfirmed', commitmentKind: 'deferred', status: 'delivery_unconfirmed' }),
        makeIntent({ id: 'pending', commitmentKind: 'deferred', status: 'pending' }),
      ],
      projects
    );
    const { unconfirmed, deferred, resolved } = splitCommitments(items);
    expect(unconfirmed.map((i) => i.intent.id)).toEqual(['unconfirmed']);
    expect(deferred.map((i) => i.intent.id)).toEqual(['pending']);
    expect(resolved).toHaveLength(0);
  });
});

/**
 * Deliverable Issuance Control (ATLAS_PM_WORKFLOWS.md) — a Mission must show the
 * date it is working to, which for a deliverable is DERIVED from the live
 * `plannedDue` (the Mission row deliberately stores none). Without this the row
 * showed `fireAt` — the next evaluation time — which reads as a due date and is
 * not one.
 */
describe('buildDisplayCommitments — Mission deadline', () => {
  const projects = [{ id: 'proj-a', name: 'Menningarhúsið' }];
  const missionIntent = (over: Record<string, unknown> = {}) =>
    makeIntent({
      id: 'm1',
      commitmentKind: 'mission',
      triggerKind: 'mission',
      missionKind: 'deliverable_issuance',
      missionStatus: 'active',
      missionTargetType: 'deliverable',
      missionTargetId: 'del-1',
      missionDeadlineAt: null,
      ...over,
    });

  it('uses the live target deadline when the Mission carries none', () => {
    const out = buildDisplayCommitments([missionIntent()], projects, { 'del-1': 5_000 });
    expect(out[0].isMission).toBe(true);
    expect(out[0].missionDeadlineAt).toBe(5_000);
  });

  it('an explicit Mission deadline wins over the target lookup', () => {
    const out = buildDisplayCommitments([missionIntent({ missionDeadlineAt: 9_000 })], projects, { 'del-1': 5_000 });
    expect(out[0].missionDeadlineAt).toBe(9_000);
  });

  it('is null when no date is known — never the next evaluation time', () => {
    const out = buildDisplayCommitments([missionIntent({ fireAt: 1_234 })], projects);
    expect(out[0].missionDeadlineAt).toBeNull();
  });

  it('a non-Mission never picks up a deadline', () => {
    const out = buildDisplayCommitments([makeIntent({ id: 'x' })], projects, { 'del-1': 5_000 });
    expect(out[0].missionDeadlineAt).toBeNull();
  });

  it('shows the Mission OUTCOME, not the lifecycle word', () => {
    const out = buildDisplayCommitments([missionIntent({ missionStatus: 'needs_attention' })], projects);
    expect(out[0].statusLabel).toBe('Needs your attention');
  });
});
