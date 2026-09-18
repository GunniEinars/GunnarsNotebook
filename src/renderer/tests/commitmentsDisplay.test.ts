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
  splitByStatus,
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
    ...overrides,
  };
}

describe('humanizeCondition', () => {
  it('renders the five known condition types in plain language', () => {
    expect(humanizeCondition('always')).toMatch(/no condition/i);
    expect(humanizeCondition('task_open')).toBe('If the task is still open');
    expect(humanizeCondition('rfi_unanswered')).toBe('If the RFI is still awaiting a response');
    expect(humanizeCondition('deliverable_not_issued')).toMatch(/deliverable/i);
    // Not yet evaluated by intentRunner.ts — must still render safely.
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
    ['fired', 'done'],
    ['expired', 'cancelled'],
    ['cancelled', 'cancelled'],
  ] as const)('%s status maps to tone %s', (status, tone) => {
    expect(humanizeStatus(status).tone).toBe(tone);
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
    expect(out[1].project.missing).toBe(true);
    expect(out[1].statusLabel).toBe('Fired');
  });
});

describe('splitByStatus', () => {
  it('active (pending) commitments sort soonest-first', () => {
    const projects: Array<{ id: string; name: string }> = [];
    const items = buildDisplayCommitments(
      [
        makeIntent({ id: 'late', fireAt: 3000, status: 'pending' }),
        makeIntent({ id: 'soon', fireAt: 1000, status: 'pending' }),
        makeIntent({ id: 'mid', fireAt: 2000, status: 'pending' }),
      ],
      projects
    );
    const { active, resolved } = splitByStatus(items);
    expect(active.map((i) => i.intent.id)).toEqual(['soon', 'mid', 'late']);
    expect(resolved).toHaveLength(0);
  });

  it('resolved (fired/expired/cancelled) commitments sort most-recent-first and are separated from active', () => {
    const projects: Array<{ id: string; name: string }> = [];
    const items = buildDisplayCommitments(
      [
        makeIntent({ id: 'old-fired', fireAt: 1000, status: 'fired' }),
        makeIntent({ id: 'new-expired', fireAt: 3000, status: 'expired' }),
        makeIntent({ id: 'still-pending', fireAt: 2000, status: 'pending' }),
        makeIntent({ id: 'cancelled-one', fireAt: 500, status: 'cancelled' }),
      ],
      projects
    );
    const { active, resolved } = splitByStatus(items);
    expect(active.map((i) => i.intent.id)).toEqual(['still-pending']);
    expect(resolved.map((i) => i.intent.id)).toEqual(['new-expired', 'old-fired', 'cancelled-one']);
  });
});
