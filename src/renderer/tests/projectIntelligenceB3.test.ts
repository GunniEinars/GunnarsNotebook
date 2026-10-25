/**
 * B2 Phase 5 — the B3 proposal INTERFACE.
 *
 * These are contract tests, not an extractor test. Nothing here writes a task,
 * a risk, an RFI or a milestone. They prove the rules a future B3 extractor must
 * satisfy before any proposal can reach the ONE executor and a human approval:
 * verbatim evidence, no invented dates/owners, no hedged write, report-only
 * decisions and milestone impact, structural deduplication and supersession.
 */

import { describe, it, expect } from 'vitest';
import {
  dedupeMeetingProposals,
  proposalDedupeKey,
  proposalSupersedeKey,
  validateMeetingProposal,
  type MeetingProposal,
} from '../lib/projectIntelligence';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const MEETING = 'meeting-1';
const ITEM = 'item-1';
const ITEM_TEXT =
  'Ákveðið að steypa kjallara fyrir 15. nóvember. Anna tekur að sér að senda teikningar fyrir 1. nóvember.';

function proposal(overrides: Partial<MeetingProposal> = {}): MeetingProposal {
  return {
    id: 'prop-1',
    kind: 'create_task',
    projectId: PROJECT,
    source: {
      meetingId: MEETING,
      itemId: ITEM,
      quote: 'steypa kjallara fyrir 15. nóvember',
    },
    payload: { title: 'Steypa kjallara' },
    certainty: 'confirmed',
    requiresApproval: true,
    applyPath: 'toolExecutor',
    mayAutoApply: false,
    createdAt: 1,
    status: 'proposed',
    ...overrides,
  };
}

const context = {
  projectId: PROJECT,
  itemTextByItemId: { [ITEM]: ITEM_TEXT },
};

describe('B3 proposal validation — evidence and authority', () => {
  it('accepts a create proposal whose quote is verbatim in the meeting item', () => {
    expect(validateMeetingProposal(proposal(), context)).toEqual({ ok: true });
  });

  it('rejects a paraphrased or missing quote', () => {
    expect(
      validateMeetingProposal(
        proposal({ source: { meetingId: MEETING, itemId: ITEM, quote: 'steypa kjallarann' } }),
        context
      )
    ).toEqual({ ok: false, reason: 'the source quote is not present in the meeting item' });
  });

  it('rejects a proposal bound to a different project', () => {
    expect(
      validateMeetingProposal(proposal({ projectId: 'bbbbbbbb-2222-4222-8222-222222222222' }), context)
    ).toEqual({ ok: false, reason: 'the proposal is bound to a different project' });
  });

  it('rejects a hedged statement as an applicable proposal', () => {
    expect(validateMeetingProposal(proposal({ certainty: 'hedged' }), context)).toEqual({
      ok: false,
      reason:
        'a hedged statement may be reported as information but may not become an applicable proposal',
    });
  });

  it('rejects a proposal that could auto-apply', () => {
    expect(
      validateMeetingProposal(proposal({ mayAutoApply: true as any }), context)
    ).toEqual({ ok: false, reason: 'a proposal must require approval and must never auto-apply' });
  });

  it('rejects an invented due date with no verbatim field evidence', () => {
    const update = proposal({
      kind: 'update_task',
      target: { type: 'task', id: 'task-1' },
      payload: { status: 'done', dueDate: Date.UTC(2026, 10, 15) },
      source: { meetingId: MEETING, itemId: ITEM, quote: 'Anna tekur að sér' },
      fieldEvidence: { status: 'Anna tekur að sér' },
    });
    expect(validateMeetingProposal(update, context)).toEqual({
      ok: false,
      reason: '"dueDate" needs a verbatim evidence quote from the meeting item',
    });
  });

  it('accepts an update whose consequential fields carry verbatim evidence', () => {
    const update = proposal({
      kind: 'update_task',
      target: { type: 'task', id: 'task-1' },
      payload: { dueDate: Date.UTC(2026, 10, 15) },
      source: { meetingId: MEETING, itemId: ITEM, quote: 'fyrir 15. nóvember' },
      fieldEvidence: { dueDate: 'fyrir 15. nóvember' },
    });
    expect(validateMeetingProposal(update, context)).toEqual({ ok: true });
  });

  it('keeps a decision and a milestone impact REPORT-ONLY', () => {
    const decision = proposal({
      kind: 'record_decision',
      payload: { text: 'Steypt verður í nóvember.' },
      applyPath: 'none',
      source: { meetingId: MEETING, itemId: ITEM, quote: 'Ákveðið að steypa kjallara' },
    });
    expect(validateMeetingProposal(decision, context)).toEqual({ ok: true });

    expect(
      validateMeetingProposal({ ...decision, applyPath: 'toolExecutor' }, context)
    ).toEqual({ ok: false, reason: 'this kind is report-only and has no apply path' });

    const impact = proposal({
      kind: 'milestone_impact',
      target: { type: 'coordination_milestone', id: 'cm-1' },
      payload: { impact: 'Frumhönnun seinkar um eina viku.' },
      applyPath: 'none',
      source: { meetingId: MEETING, itemId: ITEM, quote: 'fyrir 15. nóvember' },
    });
    expect(validateMeetingProposal(impact, context)).toEqual({ ok: true });
  });
});

describe('B3 proposal deduplication — structural, not prose', () => {
  it('collapses the same value said twice into one proposal', () => {
    const a = proposal({ id: 'prop-a' });
    const b = proposal({ id: 'prop-b', source: { meetingId: 'meeting-2', itemId: ITEM, quote: 'steypa kjallara fyrir 15. nóvember' } });
    expect(proposalDedupeKey(a)).toBe(proposalDedupeKey(b));

    const result = dedupeMeetingProposals([a, b], context);
    expect(result.accepted.map((p) => p.id)).toEqual(['prop-a']);
    expect(result.duplicates).toEqual([{ proposal: b, duplicateOf: 'prop-a' }]);
    expect(result.rejected).toEqual([]);
  });

  it('supersedes an earlier pending update with a different value for the same target', () => {
    const first = proposal({
      id: 'prop-first',
      kind: 'update_task',
      target: { type: 'task', id: 'task-1' },
      payload: { status: 'done' },
      source: { meetingId: MEETING, itemId: ITEM, quote: 'Ákveðið að steypa kjallara' },
      fieldEvidence: { status: 'Ákveðið að steypa kjallara' },
    });
    const second = proposal({
      id: 'prop-second',
      kind: 'update_task',
      target: { type: 'task', id: 'task-1' },
      payload: { status: 'blocked' },
      source: { meetingId: MEETING, itemId: ITEM, quote: 'fyrir 15. nóvember' },
      fieldEvidence: { status: 'fyrir 15. nóvember' },
    });
    expect(proposalSupersedeKey(first)).toBe(proposalSupersedeKey(second));

    const result = dedupeMeetingProposals([first, second], context);
    expect(result.accepted.map((p) => p.id)).toEqual(['prop-second']);
    expect(result.superseded).toEqual([{ proposal: first, supersededBy: 'prop-second' }]);
  });

  it('rejects every invalid proposal instead of silently dropping it', () => {
    const invalid = proposal({
      id: 'prop-bad',
      source: { meetingId: MEETING, itemId: ITEM, quote: 'ekki til staðar' },
    });
    const result = dedupeMeetingProposals([invalid], context);
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].reason).toContain('quote is not present');
  });
});

describe('B3 is an interface, not an automatic writer', () => {
  it('is not imported by the tool executor or advertised as a tool', () => {
    const executor = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'toolExecutor.ts'),
      'utf8'
    );
    const schemas = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'toolSchemas.ts'),
      'utf8'
    );
    expect(executor).not.toContain('b3Proposals');
    expect(executor).not.toContain('dedupeMeetingProposals');
    expect(schemas).not.toContain('meeting_proposal');
  });
});
