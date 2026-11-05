/**
 * The narrow classifier behind grounded state answers.
 *
 * These are the cases the live failure needed: a real state question must be
 * recognised, general conversation must not be, and an absence claim must be
 * judged against the application's own read — including cancelled rows, a
 * failed read, and a different project's records.
 */
import { describe, expect, it } from 'vitest';
import {
  detectStateAbsence,
  detectStateQuestions,
  renderStateEvidenceForPrompt,
  type StateEvidence,
} from '../lib/atlasRuntime/stateQuestion';
import { commitmentFact } from '../lib/assistant/stateEvidence';
import type { ScheduledIntent } from '../lib/bindings';

const miss = (over: Partial<ScheduledIntent> = {}): ScheduledIntent =>
  ({
    id: 'mission-1',
    projectId: 'p-a',
    kind: 'check',
    title: 'Tryggja svar við RFI-031',
    detail: '',
    fireAt: 0,
    conditionType: 'always',
    conditionTargetId: '',
    action: 'notify',
    actionPayload: '',
    status: 'pending',
    firedAt: null,
    resultSummary: '',
    createdAt: 0,
    updatedAt: 0,
    commitmentKind: 'mission',
    recurrenceRule: null,
    triggerKind: 'mission',
    eventType: '',
    eventFilter: '',
    missionKind: 'rfi_resolution',
    missionStatus: 'active',
    missionObjective: 'RFI-031 answered',
    missionTargetType: 'rfi',
    missionTargetId: 'rfi-31',
    missionDeadlineAt: null,
    missionLastStatus: '',
    missionLastImpact: '',
    missionMonitorImpact: false,
    ...over,
  }) as ScheduledIntent;

const evidence = (over: Partial<StateEvidence> = {}): StateEvidence => ({
  domain: 'commitments',
  ok: true,
  scope: 'project',
  projectId: 'p-a',
  readAt: 1,
  matches: [
    {
      kind: 'mission',
      label: 'Tryggja svar við RFI-031',
      status: 'active',
      detail: 'RFI-031 answered',
    },
  ],
  total: 1,
  qualifier: 'active',
  ...over,
});

describe('detectStateQuestions', () => {
  it('recognises English existence questions', () => {
    expect(detectStateQuestions('Do I have any active Missions?')[0]).toMatchObject({
      domain: 'commitments',
      kind: 'mission',
      qualifier: 'active',
      projectScoped: false,
    });
    expect(detectStateQuestions('Do I have any watches?')[0]).toMatchObject({
      domain: 'commitments',
      kind: 'watch',
    });
    expect(detectStateQuestions('Do I have any reminders?')[0]).toMatchObject({
      domain: 'commitments',
      kind: 'reminder',
    });
    expect(detectStateQuestions('Is Atlas watching RFI-312?')[0]).toMatchObject({
      domain: 'commitments',
      kind: 'watch',
    });
    expect(detectStateQuestions('Er Atlas að fylgjast með RFI-312?')[0]).toMatchObject({
      domain: 'commitments',
      kind: 'watch',
    });
    expect(detectStateQuestions('Which tasks are overdue?')[0]).toMatchObject({
      domain: 'tasks',
      qualifier: 'overdue',
    });
    expect(detectStateQuestions('Is anything waiting for my approval?')[0]).toMatchObject({
      domain: 'proposals',
      qualifier: 'pending',
    });
  });

  it('marks an explicit "this project" question as project-scoped', () => {
    expect(
      detectStateQuestions('Do I have any active Missions in this project?')[0]?.projectScoped,
    ).toBe(true);
  });

  it('recognises Icelandic existence questions', () => {
    expect(detectStateQuestions('Eru einhverjar virkar Missions?')[0]).toMatchObject({
      domain: 'commitments',
      qualifier: 'active',
    });
    expect(detectStateQuestions('Hvaða verkþættir eru of seint?')[0]).toMatchObject({
      domain: 'tasks',
      qualifier: 'overdue',
    });
    expect(detectStateQuestions('Hef ég einhverjar tillögur í bið?')[0]).toMatchObject({
      domain: 'proposals',
      qualifier: 'pending',
    });
  });

  it('does not turn general conversation or definitions into database reads', () => {
    expect(detectStateQuestions('What is a Mission?')).toEqual([]);
    expect(detectStateQuestions('How could Atlas help me?')).toEqual([]);
    expect(detectStateQuestions('Explain event monitoring.')).toEqual([]);
    expect(detectStateQuestions('Hvað er Mission?')).toEqual([]);
    expect(detectStateQuestions('Hvernig getur Atlas hjálpað mér?')).toEqual([]);
  });

  it('does not treat a past-tense observation as a current-state question', () => {
    expect(detectStateQuestions('The tasks were overdue last week.')).toEqual([]);
  });
});

describe('detectStateAbsence', () => {
  const question = {
    domain: 'commitments' as const,
    kind: 'mission' as const,
    qualifier: 'active' as const,
    projectScoped: false,
    matchedText: 'Do I have any active Missions?',
  };

  it('catches a present Mission reported as absent', () => {
    const finding = detectStateAbsence('You have no active Missions.', question, evidence());
    expect(finding?.kind).toBe('present');
    expect(finding?.facts).toContain('Tryggja svar við RFI-031');
    expect(finding?.facts).toContain('[active]');
  });

  it('catches the Icelandic form, including the participle shape', () => {
    const finding = detectStateAbsence('Engin virk Mission er á skrá.', question, evidence());
    expect(finding?.kind).toBe('present');
  });

  it('leaves a truthful empty read alone', () => {
    expect(
      detectStateAbsence('You have no active Missions.', question, evidence({ matches: [], total: 0 })),
    ).toBeNull();
  });

  it('does not confirm absence from a failed read', () => {
    const finding = detectStateAbsence(
      'You have no active Missions.',
      question,
      evidence({ ok: false, matches: [], total: 0, reason: 'database is locked' }),
    );
    expect(finding?.kind).toBe('unread');
    expect(finding?.reason).toBe('database is locked');
    expect(finding?.scope).toBe('project');
  });

  it('carries the unresolved scope on an ambiguous "this project" question', () => {
    const finding = detectStateAbsence(
      'You have no active Missions.',
      { ...question, projectScoped: true },
      evidence({ ok: false, matches: [], total: 0, scope: 'unknown' }),
    );
    expect(finding?.kind).toBe('unread');
    expect(finding?.scope).toBe('unknown');
  });

  it('treats a missing read as unread, never as empty', () => {
    expect(detectStateAbsence('There are no Missions.', question, null)?.kind).toBe('unread');
  });

  it('does not fire on a hedged statement', () => {
    expect(
      detectStateAbsence("I'm not sure whether there are any active Missions.", question, evidence()),
    ).toBeNull();
  });

  it('does not fire on a different record family', () => {
    expect(detectStateAbsence('There are no overdue tasks.', question, evidence())).toBeNull();
  });

  it('does not let a Watch answer a question about Missions', () => {
    expect(detectStateAbsence('There are no watches.', question, evidence())).toBeNull();
  });

  it('catches "not watching" as an absence claim about a Watch', () => {
    const watchQuestion = {
      domain: 'commitments' as const,
      kind: 'watch' as const,
      qualifier: 'any' as const,
      projectScoped: false,
      matchedText: 'Is Atlas watching RFI-312?',
    };
    const finding = detectStateAbsence(
      'Atlas is not watching RFI-312.',
      watchQuestion,
      evidence({
        kind: 'watch',
        qualifier: 'any',
        matches: [{ kind: 'watch', label: 'Fylgjast með RFI-312', status: 'pending' }],
      }),
    );
    expect(finding?.kind).toBe('present');
    expect(finding?.facts).toContain('Fylgjast með RFI-312');
  });

  it('catches the Icelandic "fylgist ekki" form', () => {
    const watchQuestion = {
      domain: 'commitments' as const,
      kind: 'watch' as const,
      qualifier: 'any' as const,
      projectScoped: false,
      matchedText: 'Er Atlas að fylgjast með RFI-312?',
    };
    expect(
      detectStateAbsence(
        'Atlas fylgist ekki með RFI-312.',
        watchQuestion,
        evidence({
          kind: 'watch',
          qualifier: 'any',
          matches: [{ kind: 'watch', label: 'Fylgjast með RFI-312', status: 'pending' }],
        }),
      )?.kind,
    ).toBe('present');
  });

  it('never describes a cancelled Mission as active', () => {
    const fact = commitmentFact(
      miss({ status: 'cancelled', missionStatus: 'active', title: 'Cancelled Mission' } as any),
    );
    expect(fact.status).toBe('cancelled');
  });

  it('never describes a paused Mission as active', () => {
    const fact = commitmentFact(
      miss({ status: 'paused', missionStatus: 'active', title: 'Paused Mission' } as any),
    );
    expect(fact.status).toBe('paused');
  });
});

describe('renderStateEvidenceForPrompt', () => {
  it('states the scope, the records and the absence rule', () => {
    const block = renderStateEvidenceForPrompt(evidence());
    expect(block).toContain('## Verified current state');
    expect(block).toContain('Scope: current project.');
    expect(block).toContain('Tryggja svar við RFI-031');
    expect(block).toContain('Never say a record does not exist');
  });

  it('renders only the commitment family that was asked about', () => {
    const block = renderStateEvidenceForPrompt(evidence({ kind: 'mission' }));
    expect(block).toContain('Missions (1)');
    expect(block).not.toContain('Watches (');
    expect(block).not.toContain('Reminders (');
  });

  it('puts the activation on the LEAD line, so a trimmed block still cannot read as armed', () => {
    const block = renderStateEvidenceForPrompt(
      evidence({
        matches: [
          {
            kind: 'mission',
            label: 'RFI-901 — Steypa',
            status: 'Saved — monitoring off',
            detail: 'proactive monitoring is currently OFF',
          },
        ],
      }),
    );
    const lead = block.split('\n')[1];
    expect(lead).toContain('APP STATE');
    expect(lead).toContain('Saved — monitoring off');
  });

  it('renders a failed read as a failure, not as an empty result', () => {
    const block = renderStateEvidenceForPrompt(
      evidence({ ok: false, matches: [], total: 0, reason: 'database is locked', scope: 'unknown' }),
    );
    expect(block).toContain('could NOT read');
    expect(block).toContain('Do not say that any of these records exists or does not exist');
    expect(block).toContain('database is locked');
  });

  it('an unresolved "this project" scope asks which project instead of widening', () => {
    const block = renderStateEvidenceForPrompt(
      evidence({
        ok: false,
        matches: [],
        total: 0,
        scope: 'unknown',
        reason: 'the question says "this project" but no project is established',
      }),
    );
    expect(block).toContain('Scope: scope NOT established');
    expect(block).toContain('Ask which project');
    expect(block).toContain('no project is bound to this conversation');
  });

  it('bounds a long list and keeps the absence rule BEFORE any count', () => {
    const matches = Array.from({ length: 60 }, (_, i) => ({
      kind: 'mission' as const,
      label: `Mission ${i + 1}`,
      status: 'active',
    }));
    const block = renderStateEvidenceForPrompt(
      evidence({ matches, total: 60, kind: 'mission' }),
    );
    const lines = block.split('\n');
    // The rule must survive a trim; a count line is what may be cut.
    expect(lines[1]).toContain('APP STATE (read by the application NOW)');
    // No more than four labels are rendered, and the count is stated.
    expect((block.match(/Mission \d+/g) ?? []).length).toBeLessThanOrEqual(4);
    expect(block).toContain('Missions (60)');
  });
});
