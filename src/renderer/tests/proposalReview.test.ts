/**
 * Review aids for communication proposals — and the thread context that makes a
 * stale question preventable.
 *
 * The 3.79.51 live acceptance produced 55 proposals. A manual audit found
 * paraphrase duplicates, a duplicate of an existing open task, and questions
 * that a LATER reply in the same thread had already answered. These tests pin the
 * deterministic signals the review surface now shows; they do not claim to solve
 * semantic duplication, and the helper never suppresses a proposal.
 */
import { describe, it, expect } from 'vitest';
import {
  findLaterThreadReply,
  findPossibleExistingRecord,
  findSimilarPendingProposal,
  proposalTitleSimilarity,
} from '../lib/communications/proposalReview';
import { buildAnalysisPacket, buildAnalysisPrompt } from '../lib/communications/analysis';
import type { AtlasActionProposal, Communication } from '../lib/bindings';

function proposal(overrides: Partial<AtlasActionProposal> = {}): AtlasActionProposal {
  return {
    id: 'p1',
    projectId: 'g9',
    sourceCommunicationId: 'comm-a',
    sourceKind: 'communication',
    actionType: 'create_task',
    toolName: 'create_task',
    toolArgs: JSON.stringify({ title: 'Innmæling á eldri tengingu og þykkt plötu' }),
    reason: '',
    evidenceText: '',
    targetType: '',
    targetId: '',
    status: 'pending',
    dedupeKey: '',
    createdAt: 1,
    ...overrides,
  } as AtlasActionProposal;
}

function communication(overrides: Partial<Communication> = {}): Communication {
  return {
    id: 'comm-a',
    provider: 'outlook',
    externalId: 'e1',
    threadId: 'thread-1',
    kind: 'email',
    subject: 'G9 - Stál í millivegg',
    bodyText: '',
    timestamp: Date.parse('2026-11-10T13:43:00Z'),
    senderName: 'Þórður',
    senderEmail: 'trb@verkis.is',
    projectId: 'g9',
    associationState: 'trusted',
    ...overrides,
  } as Communication;
}

describe('a proposed creation can see an existing open row', () => {
  it('finds the near-identical existing task', () => {
    const hint = findPossibleExistingRecord(
      proposal(),
      [{ id: 't1', title: 'Innmæling á eldri tengingu', status: 'todo' }],
      [],
    );
    expect(hint?.id).toBe('t1');
    expect(hint?.kind).toBe('task');
  });

  it('does not use a completed or archived task as the counterpart', () => {
    const hint = findPossibleExistingRecord(
      proposal(),
      [
        { id: 'done', title: 'Innmæling á eldri tengingu', status: 'done' },
        { id: 'shelved', title: 'Innmæling á eldri tengingu', status: 'archived' },
      ],
      [],
    );
    expect(hint).toBeNull();
  });

  it('checks risks for a create_risk proposal', () => {
    const hint = findPossibleExistingRecord(
      proposal({
        toolName: 'create_risk',
        actionType: 'risk_signal',
        toolArgs: JSON.stringify({ title: 'Aukinn kostnaður við útvíkkun niðurrifs léttra veggja' }),
      }),
      [],
      [
        { id: 'r1', title: 'Aukinn kostnaður við útvíkkun niðurrifs', status: 'open' },
        { id: 'r2', title: 'Snobb-brúin hangir á miðsúlunni', status: 'open' },
      ],
    );
    expect(hint?.id).toBe('r1');
    expect(hint?.kind).toBe('risk');
  });

  it('does not pretend to detect a paraphrase — the human keeps that decision', () => {
    // P01 in the audit: "Uppfæra opnun 1 í lágmarkshæð 3.600 mm" duplicates an
    // existing task whose wording is different. A lexical signal must not invent
    // certainty here; the audit found it by reading the row.
    const hint = findPossibleExistingRecord(
      proposal({ toolArgs: JSON.stringify({ title: 'Uppfæra opnun 1 í lágmarkshæð 3.600 mm' }) }),
      [{ id: 't1', title: '[ÁRÍÐANDI] V02 - Uppfæra op 1 á teikningum: hæð 3100→3600mm (Krones staðfesti)', status: 'todo' }],
      [],
    );
    expect(hint).toBeNull();
  });

  it('ignores updates, which already name their target', () => {
    const hint = findPossibleExistingRecord(
      proposal({ toolName: 'update_task', targetType: 'task', targetId: 't1' }),
      [{ id: 't1', title: 'Innmæling á eldri tengingu', status: 'todo' }],
      [],
    );
    expect(hint).toBeNull();
  });

  it('scores an identical title at 1', () => {
    expect(proposalTitleSimilarity('Senda Rönning fyrirspurn', 'Senda Rönning fyrirspurn')).toBe(1);
  });
});

describe('a pending sibling that describes the same action is surfaced', () => {
  it('uses the same evidence sentence as the strongest signal', () => {
    const first = proposal({
      id: 'p-a',
      toolArgs: JSON.stringify({ title: 'Uppdráttur Verkís passar ekki við layout Krones' }),
      evidenceText: 'We compared you sketch with our layout. Unfortunately it does not fit 100%.',
    });
    const second = proposal({
      id: 'p-b',
      toolArgs: JSON.stringify({ title: 'Misræmi milli skissu Verkís og útlits Krones' }),
      evidenceText: 'We compared you sketch with our layout. Unfortunately it does not fit 100%.',
    });
    const hint = findSimilarPendingProposal(first, [first, second]);
    expect(hint?.id).toBe('p-b');
    expect(hint?.sameEvidence).toBe(true);
  });

  it('catches similar titles even when the evidence differs', () => {
    const first = proposal({
      id: 'p-a',
      toolArgs: JSON.stringify({ title: 'Senda Rönning beiðni um samanburðartilboð í lampa' }),
      evidenceText: 'evidence one',
    });
    const second = proposal({
      id: 'p-b',
      toolArgs: JSON.stringify({ title: 'Senda Rönning fyrirspurn um samanburðartilboð í sambærilega lampa' }),
      evidenceText: 'evidence two',
    });
    const hint = findSimilarPendingProposal(first, [first, second]);
    expect(hint?.id).toBe('p-b');
  });

  it('never compares across projects or creation kinds', () => {
    const task = proposal({ id: 'p-a', projectId: 'g9' });
    const otherProject = proposal({ id: 'p-b', projectId: 'other' });
    const risk = proposal({ id: 'p-c', toolName: 'create_risk', actionType: 'risk_signal' });
    expect(findSimilarPendingProposal(task, [task, otherProject, risk])).toBeNull();
  });

  it('does not compare an update with a creation', () => {
    const creation = proposal({ id: 'p-a' });
    const update = proposal({
      id: 'p-b',
      toolName: 'update_task',
      actionType: 'task_date_change',
      targetType: 'task',
      targetId: 't1',
      toolArgs: JSON.stringify({ title: 'Innmæling á eldri tengingu' }),
    });
    expect(findSimilarPendingProposal(creation, [creation, update])).toBeNull();
  });
});

describe('a later reply in the source thread is surfaced', () => {
  it('returns the newest later sibling and ignores earlier ones', () => {
    const source = communication();
    const hint = findLaterThreadReply(proposal(), [
      communication({ id: 'earlier', timestamp: source.timestamp - 86_400_000, senderName: 'Earlier' }),
      source,
      communication({
        id: 'later-1',
        timestamp: source.timestamp + 60_000,
        senderName: 'Palli',
        subject: 'RE: G9 - Stál í millivegg',
      }),
      communication({
        id: 'later-2',
        timestamp: source.timestamp + 120_000,
        senderName: 'Steini',
        subject: 'RE: G9 - Stál í millivegg',
      }),
      communication({ id: 'other-thread', threadId: 'thread-2', timestamp: source.timestamp + 300_000 }),
    ]);
    expect(hint?.id).toBe('later-2');
    expect(hint?.sender).toBe('Steini');
  });

  it('returns nothing when the message has no thread siblings', () => {
    expect(findLaterThreadReply(proposal(), [communication()])).toBeNull();
  });

  it('never crosses into another thread', () => {
    const source = communication();
    expect(
      findLaterThreadReply(proposal(), [
        source,
        communication({ id: 'other', threadId: 'thread-2', timestamp: source.timestamp + 60_000 }),
      ]),
    ).toBeNull();
  });
});

describe('the analysis packet labels thread direction', () => {
  it('marks earlier and later siblings against the message timestamp', () => {
    const packet = buildAnalysisPacket({
      kind: 'email',
      subject: 'RE: G9 - Stál í millivegg',
      body: 'Mig vantar upplýsingar um tenginguna.',
      senderName: 'pr.stal',
      senderEmail: 'pr.stal@simnet.is',
      timestamp: Date.parse('2026-11-12T14:36:00Z'),
      projectId: 'g9',
      projectName: 'G9 - Ölgerðin',
      projectNr: 'G9',
      candidates: [],
      thread: [
        { timestamp: Date.parse('2026-11-12T14:22:00Z'), sender: 'Steini', body: 'Já það ætti að ganga.' },
        { timestamp: Date.parse('2026-11-12T15:56:00Z'), sender: 'Fjalar', body: 'Þórður sendir deili í fyrramálið.' },
      ],
    });
    expect(packet.thread.map((m) => m.relation)).toEqual(['earlier', 'later']);
    const prompt = buildAnalysisPrompt(packet);
    expect(prompt.user).toContain('"relation": "later"');
    expect(prompt.system).toContain('SUPERSEDED');
  });
});
