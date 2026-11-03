/**
 * A state claim must be supported by the application's own current records.
 *
 * This is the response-side contract for the live failure: "Do I have any active
 * Missions?" was answered "nothing is on record" with no relevant read. The ONE
 * claim checker now judges that sentence against a read the APP performed, while
 * leaving completed-change verification exactly as it was.
 */
import { describe, expect, it, vi } from 'vitest';
import { checkTurnClaim, stateAbsenceNotice } from '../lib/atlasRuntime/claimCheck';
import { correctionNotesFor } from '../lib/atlasRuntime/claimVerification';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import type { StateEvidence } from '../lib/atlasRuntime/stateQuestion';
import {
  filterCommitmentsForQualifier,
  commitmentFact,
  loadStateQuestionEvidence,
} from '../lib/assistant/stateEvidence';
import { ipc } from '../lib/ipc';
import type { ScheduledIntent } from '../lib/bindings';

const question = {
  domain: 'commitments' as const,
  qualifier: 'active' as const,
  projectScoped: false,
  matchedText: 'Do I have any active Missions?',
};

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

function judge(modelText: string, ev: StateEvidence | null, userMessage = 'Do I have any active Missions?') {
  return checkTurnClaim({
    intent: classifyTurn(userMessage),
    modelText,
    appliedTools: [],
    executedTools: [],
    stateQuestions: [{ question, evidence: ev }],
    userMessage,
  });
}

const mission = (over: Partial<ScheduledIntent> = {}): ScheduledIntent =>
  ({
    id: 'm',
    projectId: 'p-a',
    kind: 'check',
    title: 'Mission',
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
    missionObjective: '',
    missionTargetType: 'rfi',
    missionTargetId: 'r',
    missionDeadlineAt: null,
    missionLastStatus: '',
    missionLastImpact: '',
    missionMonitorImpact: false,
    ...over,
  }) as ScheduledIntent;

describe('the state-absence verdict', () => {
  it('fires on an absence claim with no write claim at all', () => {
    const verdict = judge('You have no active Missions.', evidence());
    expect(verdict.fabricated).toBe(false);
    expect(verdict.announcedOnly).toBe(false);
    expect(verdict.stateAbsence?.kind).toBe('present');
    expect(verdict.stateAbsence?.facts).toContain('Tryggja svar við RFI-031');
  });

  it('appends the correction after the model text, naming the real record', () => {
    const verdict = judge('You have no active Missions.', evidence());
    const notes = correctionNotesFor(verdict, 'en', false);
    expect(notes.join('\n')).toContain('The current records say otherwise');
    expect(notes.join('\n')).toContain('Tryggja svar við RFI-031');
    expect(notes.join('\n')).toContain('Nothing was changed.');
  });

  it('stands aside for a truthful empty result', () => {
    const verdict = judge('You have no active Missions.', evidence({ matches: [], total: 0 }));
    expect(verdict.stateAbsence).toBeUndefined();
    expect(correctionNotesFor(verdict, 'en', false)).toEqual([]);
  });

  it('does not accept absence from a failed read', () => {
    const verdict = judge(
      'You have no active Missions.',
      evidence({ ok: false, matches: [], total: 0, reason: 'database is locked' }),
    );
    expect(verdict.stateAbsence?.kind).toBe('unread');
    const notice = correctionNotesFor(verdict, 'en', false).join('\n');
    expect(notice).toContain('could not read the current records');
    expect(notice).toContain('database is locked');
  });

  it('does not fire when the turn was not a state question', () => {
    const verdict = checkTurnClaim({
      intent: classifyTurn('Hello there'),
      modelText: 'You have no active Missions.',
      appliedTools: [],
      executedTools: [],
      userMessage: 'Hello there',
    });
    expect(verdict.stateAbsence).toBeUndefined();
  });

  it('is localised', () => {
    const verdict = judge('Engin virk Mission er á skrá.', evidence());
    const notice = correctionNotesFor(verdict, 'is', false).join('\n');
    expect(notice).toContain('Núverandi skrár segja annað');
    expect(notice).toContain('Tryggja svar við RFI-031');
  });

  it('leaves completed-change verification untouched', () => {
    const verdict = checkTurnClaim({
      intent: classifyTurn('Búðu til verkþátt sem heitir Steypa.'),
      modelText: 'Task created.',
      appliedTools: ['create_task'],
      appliedWrites: [{ tool: 'create_task', refs: ['Steypa'] }],
      executedTools: ['create_task'],
      userMessage: 'Búðu til verkþátt sem heitir Steypa.',
    });
    expect(verdict.fabricated).toBe(false);
    expect(verdict.stateAbsence).toBeUndefined();
  });
});

describe('cancelled and paused commitments are never active', () => {
  it('the active qualifier excludes cancelled, paused and completed rows', () => {
    const rows = [
      mission({ id: 'active', title: 'Active' }),
      mission({ id: 'cancelled', title: 'Cancelled', status: 'cancelled', missionStatus: 'active' }),
      mission({ id: 'paused', title: 'Paused', status: 'paused', missionStatus: 'active' }),
      mission({ id: 'done', title: 'Done', missionStatus: 'completed' }),
    ];
    expect(filterCommitmentsForQualifier(rows, 'active').map((r) => r.id)).toEqual(['active']);
  });

  it('the cancelled qualifier returns only cancelled rows', () => {
    const rows = [
      mission({ id: 'active', title: 'Active' }),
      mission({ id: 'cancelled', title: 'Cancelled', status: 'cancelled', missionStatus: 'active' }),
    ];
    expect(filterCommitmentsForQualifier(rows, 'cancelled').map((r) => r.id)).toEqual(['cancelled']);
    expect(commitmentFact(rows[1]).status).toBe('cancelled');
  });
});

describe('the correction text', () => {
  it('never claims a completed change', () => {
    const notice = stateAbsenceNotice('en', {
      domain: 'commitments',
      kind: 'present',
      facts: '"Mission A" [active]',
    });
    expect(notice).toContain('Nothing was changed.');
    expect(notice).not.toMatch(/I (?:created|updated|closed)/i);
  });

  it('asks which project when "this project" has no binding, and names no records', () => {
    const notice = stateAbsenceNotice('en', {
      domain: 'commitments',
      kind: 'unread',
      facts: '',
      scope: 'unknown',
    });
    expect(notice).toContain('no project is bound to this conversation');
    expect(notice).toContain('Tell me which project');
    expect(notice).toContain('Nothing was changed.');
    expect(notice).not.toContain('Mission A');
  });

  it('asks which project in Icelandic too', () => {
    const notice = stateAbsenceNotice('is', {
      domain: 'commitments',
      kind: 'unread',
      facts: '',
      scope: 'unknown',
    });
    expect(notice).toContain('hvaða verkefni');
    expect(notice).toContain('Engu var breytt.');
  });

  it('a real read failure keeps the read-failed wording, not the scope question', () => {
    const notice = stateAbsenceNotice('en', {
      domain: 'commitments',
      kind: 'unread',
      facts: '',
      scope: 'project',
      reason: 'database is locked',
    });
    expect(notice).toContain('could not read the current records');
    expect(notice).not.toContain('Tell me which project');
  });
});

describe('the authoritative read', () => {
  it('scopes a Missions question to Missions and excludes cancelled rows from active', async () => {
    const spy = vi.spyOn(ipc.scheduledIntent, 'list').mockResolvedValue([
      mission({ id: 'active', title: 'Active Mission' }),
      mission({ id: 'cancelled', title: 'Cancelled Mission', status: 'cancelled', missionStatus: 'active' }),
      mission({
        id: 'watch',
        title: 'A watch',
        commitmentKind: 'deferred',
        triggerKind: 'event',
        missionKind: '',
        missionStatus: '',
        eventType: 'rfi.status_changed',
      } as any),
    ] as any);

    const [entry] = await loadStateQuestionEvidence('Do I have any active Missions?', 'p-a');
    expect(entry.question.kind).toBe('mission');
    expect(entry.evidence).toMatchObject({ ok: true, scope: 'project', kind: 'mission' });
    expect(entry.evidence?.matches.map((m) => m.label)).toEqual(['Active Mission']);
    expect(spy).toHaveBeenCalledWith('p-a', undefined);
    spy.mockRestore();
  });

  it('reports "this project" with no binding as unknown scope, never a portfolio read', async () => {
    const spy = vi.spyOn(ipc.scheduledIntent, 'list').mockResolvedValue([] as any);
    const [entry] = await loadStateQuestionEvidence(
      'Do I have any active Missions in this project?',
      undefined,
    );
    expect(entry.evidence).toMatchObject({ ok: false, scope: 'unknown' });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('fails closed when the turn project scope could not be verified', async () => {
    const spy = vi.spyOn(ipc.scheduledIntent, 'list').mockResolvedValue([] as any);
    const [entry] = await loadStateQuestionEvidence(
      'Do I have any active Missions?',
      undefined,
      { scopeUnverified: true },
    );
    expect(entry.evidence).toMatchObject({
      ok: false,
      scope: 'unknown',
      reason: 'the project scope for this turn could not be verified',
    });
    // An unverified project is NOT the portfolio: widen nothing.
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('a failed read is ok:false, not an empty result', async () => {
    const spy = vi
      .spyOn(ipc.scheduledIntent, 'list')
      .mockRejectedValue(new Error('database is locked'));
    const [entry] = await loadStateQuestionEvidence('Do I have any active Missions?', 'p-a');
    expect(entry.evidence).toMatchObject({ ok: false, reason: 'database is locked' });
    expect(entry.evidence?.matches).toEqual([]);
    spy.mockRestore();
  });

  it('refuses a proposal qualifier the pending read cannot cover', async () => {
    const spy = vi.spyOn(ipc.atlasProposal, 'list').mockResolvedValue([] as any);
    const [entry] = await loadStateQuestionEvidence(
      'Do I have any cancelled approvals?',
      'p-a',
    );
    expect(entry.evidence).toMatchObject({
      ok: false,
      reason: 'only pending approvals can be read',
    });
    // An unsupported qualifier must not even issue a read that would look empty.
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});