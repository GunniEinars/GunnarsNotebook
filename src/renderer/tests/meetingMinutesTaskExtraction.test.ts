/**
 * B3 P-10 — the extraction service, tested as a service.
 *
 * These cases drive the REAL orchestration (`extractMeetingTasks`) with an
 * injected model/IPC seam. They prove admission, evidence, dates, consent,
 * truthful partial results, occurrence tips and reconciliation on the same code
 * path production uses. The isolated-SQLite no-write case lives in
 * `meetingTaskExtractionSqlite.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildMeetingTaskCandidateWindow,
  buildMeetingTaskExtractionPrompt,
  extractMeetingTasks,
  findExpiredOccurrenceTip,
  MAX_RECONCILE_PAGES,
  parseMeetingTaskExtractionReply,
  reconcileMeetingProposalsToCompletion,
  resolveMeetingCandidateDueDate,
  resolveMeetingCandidateFields,
  type MeetingTaskExtractionDeps,
} from '../lib/meetingMinutesTaskExtraction';
import {
  contentAnchorForSavedItem,
  meetingItemText,
  proposalContentAnchor,
  proposalValueKey,
} from '../lib/projectIntelligence/b3Proposals';
import type { MeetingMinutes } from '../lib/bindings';

const PROJECT = {
  id: 'p1',
  name: 'Menningarhúsið',
  projectNr: '26001',
  status: 'active',
  lifecycle: 'active',
} as any;

function minuteRecord(items: any[], overrides: Record<string, any> = {}): MeetingMinutes {
  return {
    id: 'm1',
    projectId: 'p1',
    title: 'Samráðsfundur',
    meetingTitle: 'Samráðsfundur',
    meetingNo: '003',
    meetingDate: '2026-03-12',
    language: 'is',
    summary: '',
    createdAt: 1,
    updatedAt: 1000,
    data: { date: '2026-03-12', language: 'is', items },
    ...overrides,
  } as any;
}

function item(overrides: Record<string, any> = {}) {
  return {
    id: 'i-1',
    itemNo: '1.1',
    topic: 'Steypa',
    content: 'Jón Jónsson á að steypa í kjallara. Frestur er 2026-03-20.',
    actionBy: 'Jón Jónsson',
    dateRequired: '2026-03-20',
    isNew: true,
    ...overrides,
  };
}

const RECIPIENT = { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite', endpoint: 'openrouter' };

function reply(proposals: any[]) {
  return JSON.stringify({ proposals });
}

function baseDeps(
  record: MeetingMinutes,
  overrides: Partial<MeetingTaskExtractionDeps> = {},
): MeetingTaskExtractionDeps & { upsert: any; chatCloud: any; chatLocal: any; authorize: any } {
  let proposalSeq = 0;
  const deps: MeetingTaskExtractionDeps = {
    getMeeting: async (id) => (id === record.id ? record : null),
    listMeetings: async () => [record],
    getProject: async (id) => (id === PROJECT.id ? PROJECT : null),
    getRecipients: () => [RECIPIENT],
    getConfiguredProvider: () => 'openrouter',
    authorize: async () =>
      ({
        allowed: true,
        outcome: 'granted-request',
        notice: null,
        audit: {},
        authorization: {
          grantId: 'g1',
          scope: 'request',
          provider: 'openrouter',
          cloudProvider: RECIPIENT.provider,
          cloudModel: RECIPIENT.model,
          recipients: [RECIPIENT],
        },
      }) as any,
    isAuthorizationActive: () => true,
    chatCloud: async () => ({ text: reply([]) }),
    chatLocal: async () => ({ text: reply([]) }),
    upsert: async (data: any) => {
      proposalSeq += 1;
      return {
        disposition: 'created',
        reason: '',
        proposal: { id: `proposal-${proposalSeq}`, ...data },
      } as any;
    },
    listProposals: async () =>
      ({ items: [], total: 0, limit: 200, offset: 0, truncated: false }) as any,
    reconcile: async () =>
      ({
        meetingId: record.id,
        examined: 0,
        pending: 0,
        promoted: 0,
        expired: 0,
        skipped: 0,
        truncated: false,
        nextCursor: null,
        rows: [],
      }) as any,
    now: () => new Date(2026, 2, 12, 12, 0, 0).getTime(),
  };
  const merged: any = { ...deps, ...overrides };
  // Every seam a test asserts on must be a spy, including a supplied override.
  for (const key of ['upsert', 'chatCloud', 'chatLocal', 'authorize', 'reconcile', 'listProposals']) {
    if (!vi.isMockFunction(merged[key])) merged[key] = vi.fn(merged[key]);
  }
  return merged;
}

describe('P-10 candidate admission and prompt', () => {
  it('admits only saved ids and unique item numbers, never position or a generated id', () => {
    const record = minuteRecord([
      item({ id: 'i-1' }),
      item({ id: '', itemNo: '2.2', topic: 'Málning', content: 'Mála veggi' }),
      item({ id: '', itemNo: '', topic: 'Óskráð', content: 'Ekkert auðkenni' }),
    ]);
    const window = buildMeetingTaskCandidateWindow(record);
    expect(window.candidates.map((c) => c.itemToken)).toEqual(['id:i-1', 'no:2.2']);
    expect(window.needsReview).toHaveLength(1);
    expect(window.needsReview[0].itemNo).toBe('');
    expect(window.candidates.map((c) => c.itemIndex)).toEqual([0, 1]);
  });

  it('flags duplicate saved ids and duplicate item numbers as needs_review', () => {
    const record = minuteRecord([
      item({ id: 'dup', itemNo: '' }),
      item({ id: 'dup', itemNo: '' }),
      item({ id: '', itemNo: '3', topic: 'A', content: 'a' }),
      item({ id: '', itemNo: '3', topic: 'B', content: 'b' }),
    ]);
    const window = buildMeetingTaskCandidateWindow(record);
    expect(window.candidates).toEqual([]);
    expect(window.needsReview).toHaveLength(4);
  });

  it('reports legacy decisions/actionItems as report-only, with no candidate', () => {
    const record = minuteRecord([], {
      data: { date: '2026-03-12', decisions: ['Samþykkt'], actionItems: ['Mála'] },
    });
    const window = buildMeetingTaskCandidateWindow(record);
    expect(window.legacy).toBe(true);
    expect(window.candidates).toEqual([]);
  });

  it('is stable across a reorder: the same token and anchor survive', () => {
    const before = minuteRecord([item({ id: 'i-1' }), item({ id: 'i-2' })]);
    const after = minuteRecord([item({ id: 'i-2' }), item({ id: 'i-1' })]);
    const a = buildMeetingTaskCandidateWindow(before).candidates.find((c) => c.itemToken === 'id:i-1')!;
    const b = buildMeetingTaskCandidateWindow(after).candidates.find((c) => c.itemToken === 'id:i-1')!;
    expect(a.itemTextHash).toBe(b.itemTextHash);
    expect(a.itemText).toBe(b.itemText);
  });

  it('never puts a durable id, UUID or token in the model prompt', () => {
    const record = minuteRecord([item({ id: 'i-secret-id' })]);
    const window = buildMeetingTaskCandidateWindow(record);
    const prompt = buildMeetingTaskExtractionPrompt({
      meetingTitle: 'Fundur',
      meetingDate: '2026-03-12',
      meetingNo: '003',
      projectName: 'Menningarhúsið',
      projectNumber: '26001',
      language: 'is',
      candidates: window.candidates,
    });
    const text = `${prompt.system}\n${prompt.user}`;
    expect(text).not.toContain('m1');
    expect(text).not.toContain('i-secret-id');
    expect(text).not.toContain('p1');
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(text).toContain('#1');
    expect(text).toContain(meetingItemText(item()));
  });

  it('keeps the content anchor stable when a no: token later becomes an id: token', () => {
    const before = minuteRecord([
      item({ id: '', itemNo: '3', topic: 'Steypa', content: 'Steypa í kjallara' }),
    ]);
    const after = minuteRecord([
      item({ id: 'i-9', itemNo: '3', topic: 'Steypa', content: 'Steypa í kjallara' }),
    ]);
    const a = buildMeetingTaskCandidateWindow(before).candidates[0];
    const b = buildMeetingTaskCandidateWindow(after).candidates[0];
    expect(a.itemToken).toBe('no:3');
    expect(b.itemToken).toBe('id:i-9');
    expect(a.itemTextHash).toBe(b.itemTextHash);
    const anchorInput = {
      meetingId: 'm1',
      itemTextHash: a.itemTextHash,
      quoteOffset: 0,
      toolName: 'create_task',
      identityField: 'create',
    };
    expect(contentAnchorForSavedItem(anchorInput)).toBe(
      contentAnchorForSavedItem({ ...anchorInput, itemTextHash: b.itemTextHash }),
    );
    expect(contentAnchorForSavedItem(anchorInput)).not.toContain('no:3');
    expect(contentAnchorForSavedItem(anchorInput)).not.toContain('id:i-9');
  });

  it('reports a bounded window truthfully instead of truncating silently', () => {
    const items = Array.from({ length: 5 }, (_, i) =>
      item({ id: `i-${i}`, topic: `Atriði ${i}`, content: `Verk ${i}` }),
    );
    const window = buildMeetingTaskCandidateWindow(minuteRecord(items), {
      candidateOffset: 2,
      candidateLimit: 2,
    });
    expect(window.candidates.map((c) => c.candidateNumber)).toEqual([3, 4]);
    expect(window.hasMore).toBe(true);
    expect(window.nextCandidateOffset).toBe(4);
    expect(window.totalAdmitted).toBe(5);
  });
});

describe('P-10 model reply parsing', () => {
  it('refuses empty, truncated and malformed replies with distinct codes', () => {
    expect(parseMeetingTaskExtractionReply('', 1, 1).ok).toBe(false);
    expect((parseMeetingTaskExtractionReply('', 1, 1) as any).code).toBe('empty_response');
    const truncated = parseMeetingTaskExtractionReply('{"proposals":[{"candidate":1,"quote":"x"', 1, 1);
    expect(truncated.ok).toBe(false);
    expect((truncated as any).code).toBe('truncated');
    const malformed = parseMeetingTaskExtractionReply('Here is your answer.', 1, 1);
    expect((malformed as any).code).toBe('malformed_json');
  });

  it('admits two distinct proposals for ONE candidate and rejects only an identical repeat', () => {
    const parsed = parseMeetingTaskExtractionReply(
      reply([
        { candidate: 1, quote: 'steypa', title: 'Steypa', certainty: 'confirmed' },
        { candidate: 1, quote: 'mála', title: 'Mála', certainty: 'confirmed' },
        { candidate: 1, quote: 'steypa', title: 'Steypa', certainty: 'confirmed' },
        { candidate: 99, quote: 'x', title: 'X', certainty: 'confirmed' },
        { candidate: 2, quote: 'mála', title: 'Mála', certainty: 'likely' },
      ]),
      1,
      2,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.items.map((i) => [i.candidate, i.title])).toEqual([
      [1, 'Steypa'],
      [1, 'Mála'],
      [2, 'Mála'],
    ]);
    expect(parsed.rejected.map((r) => r.code)).toContain('candidate_duplicate');
    expect(parsed.rejected.map((r) => r.code)).toContain('candidate_out_of_range');
  });
});

describe('P-10 evidence and dates', () => {
  it('preserves the whole actionBy value and its exact evidence', () => {
    const record = minuteRecord([item({ actionBy: 'Jón Jónsson', dateRequired: '' })]);
    const candidate = buildMeetingTaskCandidateWindow(record).candidates[0];
    const fields = resolveMeetingCandidateFields({
      candidate,
      meetingDay: '2026-03-12',
      modelAssignee: 'jón jónsson',
    });
    expect(fields.assignee).toBe('Jón Jónsson');
    expect(fields.assigneeEvidence).toEqual({
      source: 'actionBy',
      quote: 'jón jónsson',
      offset: 0,
    });
  });

  it('refuses an assignee that contradicts actionBy', () => {
    const record = minuteRecord([item({ actionBy: 'Jón Jónsson' })]);
    const candidate = buildMeetingTaskCandidateWindow(record).candidates[0];
    const fields = resolveMeetingCandidateFields({
      candidate,
      meetingDay: '2026-03-12',
      modelAssignee: 'Anna Jónsdóttir',
    });
    expect(fields.needsReview).toContain('different assignee');
    expect(fields.assignee).toBeUndefined();
  });

  it('resolves a year-less date against the saved meeting day, not today', () => {
    const record = minuteRecord([
      item({ dateRequired: 'fyrir föstudag', content: 'Steypa fyrir föstudag' }),
    ]);
    const candidate = buildMeetingTaskCandidateWindow(record).candidates[0];
    const due = resolveMeetingCandidateDueDate(candidate, undefined, '2026-03-12');
    expect(due.dueDate).toBe('2026-03-13');
    expect(due.evidence?.basis).toBe('meeting_date');
    expect(due.evidence?.source).toBe('dateRequired');
  });

  it('keeps the real Icelandic phrase as date evidence (not a semantic label)', () => {
    const record = minuteRecord([
      item({ dateRequired: 'á morgun', content: 'Steypa á morgun' }),
    ]);
    const candidate = buildMeetingTaskCandidateWindow(record).candidates[0];
    const due = resolveMeetingCandidateDueDate(candidate, undefined, '2026-03-12');
    expect(due.dueDate).toBe('2026-03-13');
    expect(due.evidence).toMatchObject({
      source: 'dateRequired',
      quote: 'á morgun',
      basis: 'meeting_date',
    });
  });

  it('uses an ISO dateRequired directly with an absolute basis', () => {
    const record = minuteRecord([item({ dateRequired: '2026-03-20' })]);
    const candidate = buildMeetingTaskCandidateWindow(record).candidates[0];
    const due = resolveMeetingCandidateDueDate(candidate, undefined, '2026-03-12');
    expect(due.dueDate).toBe('2026-03-20');
    expect(due.evidence?.basis).toBe('absolute');
    expect(due.evidence?.quote).toBe('2026-03-20');
  });

  it('refuses two distinct days, a range, or conflicting structured and item dates', () => {
    const twoDays = buildMeetingTaskCandidateWindow(
      minuteRecord([item({ dateRequired: 'föstudag eða mánudag' })]),
    ).candidates[0];
    expect(resolveMeetingCandidateDueDate(twoDays, undefined, '2026-03-12').conflict).toBeTruthy();

    const range = buildMeetingTaskCandidateWindow(
      minuteRecord([item({ dateRequired: '12.–16. mars' })]),
    ).candidates[0];
    expect(resolveMeetingCandidateDueDate(range, undefined, '2026-03-12').conflict).toContain('range');

    const conflicting = buildMeetingTaskCandidateWindow(
      minuteRecord([
        item({
          topic: 'Steypa',
          content: 'Steypa í kjallara. Nýr frestur 2026-03-27.',
          dateRequired: '2026-03-20',
        }),
      ]),
    ).candidates[0];
    const due = resolveMeetingCandidateDueDate(conflicting, '2026-03-27', '2026-03-12');
    expect(due.conflict).toContain('disagree');
  });

  it('omits a relative date when the meeting has no saved day', () => {
    const record = minuteRecord([
      item({ dateRequired: 'fyrir föstudag', content: 'Steypa fyrir föstudag' }),
    ]);
    const candidate = buildMeetingTaskCandidateWindow(record).candidates[0];
    expect(resolveMeetingCandidateDueDate(candidate, undefined, '').dueDate).toBeUndefined();
    expect(resolveMeetingCandidateDueDate(candidate, undefined, '').note).toContain('no saved day');
  });
});

describe('P-10 orchestration', () => {
  it('upserts a validated proposal and reconciles to completion', async () => {
    const record = minuteRecord([item()]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'steypa í kjallara',
            title: 'Steypa í kjallara',
            assignee: 'Jón Jónsson',
            datePhrase: '2026-03-20',
            certainty: 'confirmed',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.ok).toBe(true);
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    const data = deps.upsert.mock.calls[0][0];
    expect(data).toMatchObject({
      projectId: 'p1',
      meetingId: 'm1',
      itemKey: 'id:i-1',
      quote: 'steypa í kjallara',
      toolName: 'create_task',
      actionType: 'create_task',
      extractionEngine: 'cloud',
      sourceKind: 'meeting',
    });
    expect(data.toolArgs).toMatchObject({
      title: 'Steypa í kjallara',
      assignee: 'Jón Jónsson',
      dueDate: '2026-03-20',
    });
    expect(data.meetingDate).toBe('');
    expect(result.counts.created).toBe(1);
    expect(result.coverageComplete).toBe(true);
    expect(result.reconcile?.pages).toBe(1);
  });

  it('keeps a hedged action report-only and never upserts it', async () => {
    const record = minuteRecord([item()]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'steypa í kjallara',
            title: 'Steypa í kjallara',
            certainty: 'hedged',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.reportOnly).toHaveLength(1);
    expect(result.reportOnly[0].certainty).toBe('hedged');
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('reports a good candidate even when another is refused', async () => {
    const record = minuteRecord([
      item({ id: 'i-1' }),
      item({ id: 'i-2', topic: 'Málning', content: 'Mála veggi', actionBy: '', dateRequired: '' }),
    ]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
          { candidate: 2, quote: 'orð sem eru ekki til', title: 'Mála', certainty: 'confirmed' },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    expect(result.counts.created).toBe(1);
    expect(result.refusals).toHaveLength(1);
    expect(result.refusals[0].code).toBe('quote_missing');
  });

  it('continues after an individual upsert failure and reports it as failed', async () => {
    const record = minuteRecord([
      item({ id: 'i-1' }),
      item({ id: 'i-2', topic: 'Málning', content: 'Mála veggi' }),
    ]);
    let call = 0;
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
          { candidate: 2, quote: 'mála veggi', title: 'Mála veggi', certainty: 'confirmed' },
        ]),
      }),
      upsert: async () => {
        call += 1;
        if (call === 1) throw new Error('IPC failed');
        return { disposition: 'created', reason: '', proposal: { id: 'p2' } } as any;
      },
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.counts.failed).toBe(1);
    expect(result.counts.created).toBe(1);
    expect(result.dispositions.map((d) => d.disposition)).toEqual(['failed', 'created']);
  });

  it('does not call a provider for tokenless or legacy meetings', async () => {
    const tokenless = minuteRecord([item({ id: '', itemNo: '' })]);
    const deps1 = baseDeps(tokenless);
    const r1 = await extractMeetingTasks({ meetingId: 'm1' }, deps1);
    expect(r1.outcome).toBe('no-candidates');
    expect(deps1.chatCloud).not.toHaveBeenCalled();
    expect(deps1.upsert).not.toHaveBeenCalled();

    const legacy = minuteRecord([], {
      data: { date: '2026-03-12', decisions: ['Samþykkt'] },
    });
    const deps2 = baseDeps(legacy);
    const r2 = await extractMeetingTasks({ meetingId: 'm1' }, deps2);
    expect(r2.outcome).toBe('legacy');
    expect(deps2.chatCloud).not.toHaveBeenCalled();
  });

  it('reports a provider failure and writes nothing', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => {
        throw new Error('provider unavailable');
      },
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('provider-failed');
    expect(result.message).toContain('provider unavailable');
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('writes nothing on an empty, truncated or malformed reply', async () => {
    for (const [text, outcome] of [
      ['', 'empty_response'],
      ['{"proposals":[{"candidate":1,"quote":"steypa"', 'truncated'],
      ['not json', 'malformed_json'],
    ] as const) {
      const deps = baseDeps(minuteRecord([item()]), { chatCloud: async () => ({ text }) });
      const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
      expect(result.ok).toBe(false);
      expect(result.outcome).toBe(outcome);
      expect(deps.upsert).not.toHaveBeenCalled();
    }
  });

  it('binds cloud consent to the meeting, project, document and exact content', async () => {
    let captured: any = null;
    const deps = baseDeps(minuteRecord([item()]), {
      authorize: async (request: any) => {
        captured = request;
        return {
          allowed: true,
          outcome: 'granted-request',
          notice: null,
          audit: {},
          authorization: {
            grantId: 'g1',
            scope: 'request',
            provider: 'openrouter',
            cloudProvider: RECIPIENT.provider,
            cloudModel: RECIPIENT.model,
            recipients: [RECIPIENT],
          },
        } as any;
      },
    });
    await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud', surface: 'interactive' }, deps);
    expect(captured.trigger).toBe('meeting_extraction');
    expect(captured.projectId).toBe('p1');
    // The request carries the binding as counts + digests, never raw ids/text.
    expect(captured.documentCount).toBe(1);
    expect(captured.messageCount).toBe(1);
    expect(captured.contentFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(captured.payloadDigest).toMatch(/^[0-9a-f]{16}$/);
    expect(captured.recipients).toEqual([RECIPIENT]);
    expect(captured.surface).toBe('interactive');
  });

  it('defaults to a headless consent request and fails closed without a UI', async () => {
    let surface = '';
    const deps = baseDeps(minuteRecord([item()]), {
      authorize: async (request: any) => {
        surface = request.surface;
        return {
          allowed: false,
          outcome: 'headless',
          notice: 'This surface cannot ask for cloud consent. Nothing was sent.',
          audit: {},
        } as any;
      },
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(surface).toBe('headless');
    expect(result.outcome).toBe('consent-headless');
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('stops before any provider or consent call when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const deps = baseDeps(minuteRecord([item()]));
    const result = await extractMeetingTasks(
      { meetingId: 'm1', engine: 'cloud', signal: controller.signal },
      deps,
    );
    expect(result.outcome).toBe('cancelled');
    expect(result.message).toContain('cancelled');
    expect(deps.authorize).not.toHaveBeenCalled();
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.chatLocal).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('reports a failed consent boundary without sending', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      authorize: async () => {
        throw new Error('consent store unavailable');
      },
    });
    const result = await extractMeetingTasks(
      { meetingId: 'm1', engine: 'cloud', surface: 'interactive' },
      deps,
    );
    expect(result.outcome).toBe('consent-failed');
    expect(result.message).toContain('consent store unavailable');
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('sends nothing when no cloud destination is configured', async () => {
    const deps = baseDeps(minuteRecord([item()]), { getRecipients: () => [] });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.outcome).toBe('no-cloud-destination');
    expect(deps.authorize).not.toHaveBeenCalled();
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('sends nothing when cloud consent is denied, and never falls back to local', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      authorize: async () =>
        ({ allowed: false, outcome: 'denied', notice: 'You chose local. Nothing was sent.', audit: {} }) as any,
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('consent-denied');
    expect(result.message).toContain('Nothing was sent');
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.chatLocal).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('uses the local engine without any cloud call', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      chatLocal: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'local' }, deps);
    expect(result.ok).toBe(true);
    expect(deps.chatLocal).toHaveBeenCalledTimes(1);
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.authorize).not.toHaveBeenCalled();
    expect(deps.upsert.mock.calls[0][0].extractionEngine).toBe('local');
  });

  it('reports corrupt saved minutes as unreadable instead of an empty meeting', async () => {
    const corrupt = minuteRecord([item()], { data: '{not json' });
    const deps = baseDeps(corrupt);
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.outcome).toBe('unreadable-source');
    expect(result.message).toContain('not readable');
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('distinguishes an unreadable source from a missing meeting', async () => {
    const unreadable = baseDeps(minuteRecord([item()]), {
      getMeeting: async () => {
        throw new Error('database locked');
      },
    });
    const r1 = await extractMeetingTasks({ meetingId: 'm1' }, unreadable);
    expect(r1.outcome).toBe('unreadable-source');
    expect(r1.message).toContain('database locked');

    const missing = baseDeps(minuteRecord([item()]), { getMeeting: async () => null });
    const r2 = await extractMeetingTasks({ meetingId: 'm1' }, missing);
    expect(r2.outcome).toBe('not-found');
  });

  it('refuses a frozen project before any provider call', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      getProject: async () => ({ ...PROJECT, lifecycle: 'frozen' }) as any,
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.outcome).toBe('lifecycle-refused');
    expect(result.message).toContain('frozen');
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('reports a partial candidate window as incomplete coverage', async () => {
    const items = Array.from({ length: 3 }, (_, i) =>
      item({ id: `i-${i}`, topic: `Atriði ${i}`, content: `Verk ${i}` }),
    );
    const deps = baseDeps(minuteRecord(items), {
      chatCloud: async () => ({
        text: reply([{ candidate: 1, quote: 'verk 0', title: 'Verk 0', certainty: 'confirmed' }]),
      }),
    });
    const result = await extractMeetingTasks(
      { meetingId: 'm1', candidateOffset: 0, candidateLimit: 1 },
      deps,
    );
    expect(result.hasMoreCandidates).toBe(true);
    expect(result.nextCandidateOffset).toBe(1);
    expect(result.coverageComplete).toBe(false);
    expect(result.outcome).toBe('partial');
  });
});

describe('P-10 multi-action identity — one saved item, several supported actions', () => {
  // A real two-action item: two different people, two different verbs, one
  // shared saved deadline. This is the shape the prompt asks for two proposals
  // from, and the shape the old per-candidate gate refused.
  const TWO_ACTIONS = {
    id: 'i-9',
    itemNo: '5.1',
    topic: 'Verkáætlun og tilboð',
    content:
      'Tvær aðgerðir fyrir 18. nóvember 2026: Jón Jónsson uppfærir verkáætlun og Anna Jónsdóttir sendir tilboðsefni.',
    actionBy: '',
    dateRequired: '2026-11-18',
  };
  const ACT_A_QUOTE = 'Jón Jónsson uppfærir verkáætlun';
  const ACT_B_QUOTE = 'Anna Jónsdóttir sendir tilboðsefni';

  function actionA(overrides: Record<string, unknown> = {}) {
    return {
      candidate: 1,
      quote: ACT_A_QUOTE,
      title: 'Uppfæra verkáætlun',
      assignee: 'Jón Jónsson',
      datePhrase: '18. nóvember 2026',
      certainty: 'confirmed',
      ...overrides,
    };
  }
  function actionB(overrides: Record<string, unknown> = {}) {
    return {
      candidate: 1,
      quote: ACT_B_QUOTE,
      title: 'Senda tilboðsefni',
      assignee: 'Anna Jónsdóttir',
      datePhrase: '18. nóvember 2026',
      certainty: 'confirmed',
      ...overrides,
    };
  }

  it('stores two proposals from one item with distinct evidence, owners and identities', async () => {
    const deps = baseDeps(minuteRecord([TWO_ACTIONS]), {
      chatCloud: async () => ({ text: reply([actionA(), actionB()]) }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);

    expect(result.ok).toBe(true);
    expect(result.refusals).toEqual([]);
    expect(deps.upsert).toHaveBeenCalledTimes(2);
    expect(result.dispositions.map((d) => [d.title, d.disposition])).toEqual([
      ['Uppfæra verkáætlun', 'created'],
      ['Senda tilboðsefni', 'created'],
    ]);
    const [a, b] = deps.upsert.mock.calls.map((call) => call[0]);
    // Same saved item, different evidence — which is exactly what the content
    // anchor is built from.
    expect(a.itemKey).toBe('id:i-9');
    expect(b.itemKey).toBe('id:i-9');
    expect(a.quote).toBe(ACT_A_QUOTE.toLowerCase());
    expect(b.quote).toBe(ACT_B_QUOTE.toLowerCase());
    expect(a.quoteOffset).not.toBe(b.quoteOffset);
    expect(a.toolArgs).toMatchObject({
      title: 'Uppfæra verkáætlun',
      // The item-text path stores the CANONICAL (normalised) excerpt, which is
      // the same value its field evidence quotes — never a re-cased invention.
      assignee: 'jón jónsson',
      dueDate: '2026-11-18',
    });
    expect(b.toolArgs).toMatchObject({
      title: 'Senda tilboðsefni',
      assignee: 'anna jónsdóttir',
      dueDate: '2026-11-18',
    });
    // Separate actions with the SAME owner remain independently identifiable.
    expect(a.itemRef).toBe(b.itemRef);
    expect(a.reason).toContain('5.1');
    expect(b.reason).toContain('5.1');
  });

  it('stores three distinct actions from one item', async () => {
    const three = {
      ...TWO_ACTIONS,
      content:
        'Þrjú verk: Jón Jónsson uppfærir verkáætlun, Anna Jónsdóttir sendir tilboðsefni og Gunnar Einarsson skilar lokaskýrslu.',
    };
    const deps = baseDeps(minuteRecord([three]), {
      chatCloud: async () => ({
        text: reply([
          actionA(),
          actionB(),
          {
            candidate: 1,
            quote: 'Gunnar Einarsson skilar lokaskýrslu',
            title: 'Skila lokaskýrslu',
            assignee: 'Gunnar Einarsson',
            certainty: 'confirmed',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).toHaveBeenCalledTimes(3);
    expect(result.counts.created).toBe(3);
    const offsets = deps.upsert.mock.calls.map((call) => call[0].quoteOffset);
    expect(new Set(offsets).size).toBe(3);
  });

  it('keeps similar actions with different evidence as two proposals', async () => {
    const item = {
      id: 'i-1',
      itemNo: '1.1',
      topic: 'Teikningar',
      content:
        'Anna Jónsdóttir sendir teikningar til Arkís. Anna Jónsdóttir uppfærir teikningaskrá.',
      actionBy: 'Anna Jónsdóttir',
      dateRequired: '',
    };
    const deps = baseDeps(minuteRecord([item]), {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'sendir teikningar til Arkís',
            title: 'Senda teikningar til Arkís',
            certainty: 'confirmed',
          },
          {
            candidate: 1,
            quote: 'uppfærir teikningaskrá',
            title: 'Uppfæra teikningaskrá',
            certainty: 'confirmed',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.counts.created).toBe(2);
    const titles = deps.upsert.mock.calls.map((call) => call[0].toolArgs.title);
    expect(titles).toEqual(['Senda teikningar til Arkís', 'Uppfæra teikningaskrá']);
  });

  it('refuses a duplicate model output instead of storing the same action twice', async () => {
    const deps = baseDeps(minuteRecord([TWO_ACTIONS]), {
      chatCloud: async () => ({ text: reply([actionA(), actionA()]) }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    expect(result.counts.created).toBe(1);
    expect(result.refusals.map((r) => r.code)).toContain('candidate_duplicate');
  });

  it('refuses the same action paraphrased with different evidence (no duplicate task)', async () => {
    // Same title, two overlapping quotes: the identity of the ACTION is the
    // value key, so the second is a duplicate — not a second task.
    const deps = baseDeps(minuteRecord([TWO_ACTIONS]), {
      chatCloud: async () => ({
        text: reply([
          actionA(),
          actionA({ quote: 'uppfærir verkáætlun' }),
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    expect(result.refusals.map((r) => r.code)).toContain('duplicate_action');
  });

  it('refuses two different actions that reuse the identical evidence quote', async () => {
    // There is exactly one canonical offset here, so it cannot be the identity
    // of two actions. The first is stored; the second is refused with its
    // reason instead of silently superseding (redirecting approval to) it.
    const deps = baseDeps(minuteRecord([TWO_ACTIONS]), {
      chatCloud: async () => ({
        text: reply([
          actionA({ quote: 'Jón Jónsson uppfærir verkáætlun og Anna Jónsdóttir sendir tilboðsefni' }),
          actionB({ quote: 'Jón Jónsson uppfærir verkáætlun og Anna Jónsdóttir sendir tilboðsefni' }),
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    expect(result.counts.created).toBe(1);
    expect(result.refusals.map((r) => r.code)).toContain('evidence_reused');
  });

  it('resolves identical quote text in two different saved items deterministically', async () => {
    // Same text, two persisted ids: two content locations and two tokens, so two
    // proposals. Identity includes the saved item, never position.
    const shared = {
      itemNo: '',
      topic: 'Teikningar',
      content: 'Anna Jónsdóttir sendir teikningar til Arkís.',
      actionBy: 'Anna Jónsdóttir',
      dateRequired: '',
    };
    const record = minuteRecord([
      { ...shared, id: 'i-a' },
      { ...shared, id: 'i-b' },
    ]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'sendir teikningar til Arkís', title: 'Senda teikningar', certainty: 'confirmed' },
          { candidate: 2, quote: 'sendir teikningar til Arkís', title: 'Senda teikningar', certainty: 'confirmed' },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.counts.created).toBe(2);
    expect(deps.upsert.mock.calls.map((call) => call[0].itemKey)).toEqual(['id:i-a', 'id:i-b']);
    expect(deps.upsert.mock.calls[0][0].quote).toBe(deps.upsert.mock.calls[1][0].quote);
  });

  it('reports an ambiguous quote inside one item and stores nothing from it', async () => {
    const repeated = {
      id: 'i-1',
      itemNo: '1.1',
      topic: 'Málning',
      content: 'Mála vegg. Mála vegg.',
      actionBy: '',
      dateRequired: '',
    };
    const deps = baseDeps(minuteRecord([repeated]), {
      chatCloud: async () => ({
        text: reply([{ candidate: 1, quote: 'Mála vegg', title: 'Mála vegg', certainty: 'confirmed' }]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(result.refusals.map((r) => r.code)).toContain('quote_ambiguous');
  });

  it('extracts the explicit action and not the decision beside it', async () => {
    // Only the action is proposed — the model is responsible for not turning a
    // decision into a task, and the app stores exactly what was proposed.
    const deps = baseDeps(minuteRecord([TWO_ACTIONS]), {
      chatCloud: async () => ({ text: reply([actionA()]) }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    expect(result.counts.created).toBe(1);
  });

  it('keeps a conditional action actionable and a negated/decision/hedged item out', async () => {
    const record = minuteRecord([
      {
        id: 'i-cond',
        itemNo: '1',
        topic: 'Sýnataka',
        content: 'Ef sýnataka mistekst á Jón Jónsson að endurtaka hana og skrá frávik í gæðaskrá.',
        actionBy: 'Jón Jónsson',
        dateRequired: '',
      },
      {
        id: 'i-neg',
        itemNo: '2',
        topic: 'Málning',
        content: 'Ekki þarf að mála anddyrið núna; ákvörðuninni var frestað.',
        actionBy: '',
        dateRequired: '',
      },
      {
        id: 'i-done',
        itemNo: '3',
        topic: 'Steypa',
        content: 'Anna Jónsdóttir kláraði steypuna í kjallara í gær og liðurinn er afgreiddur.',
        actionBy: '',
        dateRequired: '',
      },
      {
        id: 'i-hedge',
        itemNo: '4',
        topic: 'Útboð',
        content: 'Við stefnum á að skila útboðsgögnum í næstu viku.',
        actionBy: '',
        dateRequired: '',
      },
    ]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'endurtaka hana og skrá frávik í gæðaskrá',
            title: 'Endurtaka sýnatöku ef hún mistekst',
            certainty: 'confirmed',
          },
          { candidate: 4, quote: 'stefnum á að skila útboðsgögnum', title: 'Skila útboðsgögnum', certainty: 'hedged' },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    expect(deps.upsert.mock.calls[0][0].toolArgs.title).toBe('Endurtaka sýnatöku ef hún mistekst');
    expect(result.reportOnly.map((r) => r.title)).toEqual(['Skila útboðsgögnum']);
  });

  it('does not invent an owner when the item names no single person', async () => {
    const ambiguous = {
      id: 'i-1',
      itemNo: '1.1',
      topic: 'Brunahólfun',
      content:
        'Það þarf að yfirfara brunahólfun í kjallara. Anna Jónsdóttir og Jón Jónsson munu skoða það saman.',
      actionBy: '',
      dateRequired: '',
    };
    const deps = baseDeps(minuteRecord([ambiguous]), {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'yfirfara brunahólfun í kjallara',
            title: 'Yfirfara brunahólfun',
            certainty: 'confirmed',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    expect(deps.upsert.mock.calls[0][0].toolArgs).not.toHaveProperty('assignee');
    expect(result.counts.created).toBe(1);
  });

  it('treats an existing task reference as non-actionable when the model proposes nothing', async () => {
    const existing = {
      id: 'i-2',
      itemNo: '1.2',
      topic: 'Staða verkþátta',
      content:
        'Verkþátturinn „Senda teikningar til Arkís“ er þegar í vinnslu og engrar nýrrar aðgerðar þarf.',
      actionBy: '',
      dateRequired: '',
    };
    const deps = baseDeps(minuteRecord([existing]), {
      chatCloud: async () => ({ text: reply([]) }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(result.outcome).toBe('no-proposals');
  });

  it('re-extracts two actions idempotently: the same evidence maps to the same proposal', async () => {
    const first = baseDeps(minuteRecord([TWO_ACTIONS]), {
      chatCloud: async () => ({ text: reply([actionA(), actionB()]) }),
    });
    await extractMeetingTasks({ meetingId: 'm1' }, first);
    expect(first.upsert).toHaveBeenCalledTimes(2);
    const offsets = first.upsert.mock.calls.map((call) => call[0].quoteOffset);

    const second = baseDeps(minuteRecord([TWO_ACTIONS]), {
      chatCloud: async () => ({ text: reply([actionA(), actionB()]) }),
      upsert: async (data: any) => ({
        disposition: 'existing',
        reason: 'this proposal is already pending',
        proposal: { id: `proposal-${data.quoteOffset}`, ...data },
      }),
    });
    const repeated = await extractMeetingTasks({ meetingId: 'm1' }, second);
    expect(second.upsert).toHaveBeenCalledTimes(2);
    expect(second.upsert.mock.calls.map((call) => call[0].quoteOffset)).toEqual(offsets);
    expect(repeated.counts.existing).toBe(2);
    expect(repeated.counts.created).toBe(0);
  });
});

describe('P-10 reconciliation and occurrence tips', () => {
  it('follows every cursor page and only claims completion on the final page', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      reconcile: vi
        .fn()
        .mockResolvedValueOnce({
          meetingId: 'm1',
          examined: 500,
          pending: 499,
          promoted: 1,
          expired: 0,
          skipped: 0,
          truncated: true,
          nextCursor: 'a',
          rows: [],
        })
        .mockResolvedValueOnce({
          meetingId: 'm1',
          examined: 1,
          pending: 1,
          promoted: 0,
          expired: 0,
          skipped: 0,
          truncated: false,
          nextCursor: null,
          rows: [],
        }),
    });
    const summary = await reconcileMeetingProposalsToCompletion('m1', deps);
    expect(summary.pages).toBe(2);
    expect(summary.examined).toBe(501);
    expect(summary.truncated).toBe(false);
    expect(summary.error).toBe('');
  });

  it('reports a reached page cap as incomplete, never complete', async () => {
    let page = 0;
    const deps = baseDeps(minuteRecord([item()]), {
      reconcile: vi.fn(async () => {
        page += 1;
        return {
          meetingId: 'm1',
          examined: 1,
          pending: 1,
          promoted: 0,
          expired: 0,
          skipped: 0,
          truncated: true,
          nextCursor: `cursor-${page}`,
          rows: [],
        };
      }),
    });
    const summary = await reconcileMeetingProposalsToCompletion('m1', deps, 2);
    expect(summary.pages).toBe(2);
    expect(summary.truncated).toBe(true);
    expect(summary.error).toContain('2 pages');
  });

  it('reports a reconcile failure without pretending full coverage', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      reconcile: vi.fn(async () => {
        throw new Error('database offline');
      }),
    });
    const summary = await reconcileMeetingProposalsToCompletion('m1', deps);
    expect(summary.error).toContain('database offline');
    expect(summary.truncated).toBe(true);
  });

  it('cites only a proved expired tip, never a failed row', () => {
    const record = minuteRecord([item()]);
    const candidate = buildMeetingTaskCandidateWindow(record).candidates[0];
    const proposal = {
      id: 'preview',
      kind: 'create_task' as const,
      projectId: 'p1',
      source: {
        meetingId: 'm1',
        itemToken: 'id:i-1',
        itemKey: 'id:i-1',
        itemRef: 'id:i-1',
        itemTextHash: candidate.itemTextHash,
        quote: 'steypa í kjallara',
        quoteOffset: candidate.itemText.indexOf('steypa í kjallara'),
        meetingDate: '',
      },
      payload: { title: 'Steypa' },
      certainty: 'confirmed' as const,
      occurrenceId: '',
      requiresApproval: true as const,
      applyPath: 'toolExecutor' as const,
      mayAutoApply: false as const,
      extractionEngine: 'cloud' as const,
      extractionVersion: 'b3.v1',
      createdAt: 1,
      status: 'proposed' as const,
    };
    const context = {
      projectId: 'p1',
      meeting: {
        id: 'm1',
        projectId: 'p1',
        meetingDate: '2026-03-12',
        items: [item()],
        legacy: false,
      },
      persistedItemIds: new Set(['i-1']),
    };
    const anchor = proposalContentAnchor(proposal);
    const valueKey = proposalValueKey(proposal);
    const expired = {
      id: 'expired-1',
      status: 'expired' as const,
      contentAnchor: anchor,
      valueKey,
      occurrenceId: '',
      sourceItemToken: 'id:i-1',
      resultType: '' as const,
      hasTaskLink: false,
    };
    const failed = { ...expired, id: 'failed-1', status: 'failed' as const };
    expect(findExpiredOccurrenceTip(proposal, [expired], context as any)).toBe('expired-1');
    expect(findExpiredOccurrenceTip(proposal, [failed], context as any)).toBeNull();
    expect(findExpiredOccurrenceTip(proposal, [expired, { ...expired, id: 'expired-2' }], context as any)).toBeNull();
  });
});

describe('P-10 B1 — the full saved source decides the due date', () => {
  it('refuses two days in the saved item even when the model quotes one', async () => {
    const record = minuteRecord([
      item({ id: 'i-1', dateRequired: '', content: 'Send it monday or friday' }),
    ]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'send it monday or friday',
            title: 'Send it',
            datePhrase: 'monday',
            certainty: 'confirmed',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(result.refusals).toHaveLength(1);
    expect(result.refusals[0].code).toBe('needs_review');
    expect(result.refusals[0].date?.status).toBe('ambiguous');
    expect(new Set(result.refusals[0].date?.candidates.map((c) => c.iso))).toEqual(
      new Set(['2026-03-13', '2026-03-16']),
    );
  });

  it('detects a structured/item conflict even when the model omits datePhrase', async () => {
    const record = minuteRecord([
      item({
        id: 'i-1',
        dateRequired: '2026-03-20',
        content: 'Nýr frestur 2026-03-27.',
      }),
    ]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'nýr frestur 2026-03-27',
            title: 'Nýr frestur',
            certainty: 'confirmed',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(result.refusals[0].code).toBe('needs_review');
    expect(result.refusals[0].date?.status).toBe('conflict');
    expect(result.refusals[0].date?.candidates.map((c) => c.iso)).toEqual(
      expect.arrayContaining(['2026-03-20', '2026-03-27']),
    );
  });

  it('refuses a saved range even when the model quotes one endpoint', async () => {
    const record = minuteRecord([
      item({ id: 'i-1', dateRequired: '', content: 'Frestur 12.-16. mars' }),
    ]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'frestur 12.-16. mars',
            title: 'Frestur',
            datePhrase: '16. mars',
            certainty: 'confirmed',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(result.refusals[0].code).toBe('needs_review');
    expect(result.refusals[0].date?.status).toBe('range');
    // Resolved against the saved meeting day (12 March 2026), not today.
    expect(result.refusals[0].date?.range).toEqual({
      from: '2026-03-12',
      to: '2026-03-16',
    });
  });

  it('refuses an invalid saved calendar deadline instead of converting it', async () => {
    const record = minuteRecord([
      item({ id: 'i-1', dateRequired: '2026-02-31', content: 'Steypa í kjallara' }),
    ]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          {
            candidate: 1,
            quote: 'steypa í kjallara',
            title: 'Steypa',
            certainty: 'confirmed',
          },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(result.refusals[0].code).toBe('needs_review');
    expect(result.refusals[0].date?.status).toBe('invalid');
    expect(result.refusals[0].date?.invalid.length).toBeGreaterThan(0);
  });
});

describe('P-10 B3 — truthful completion after failed or conflicting upserts', () => {
  it('reports a P-8a conflict disposition as partial, never complete', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
      upsert: async () =>
        ({ disposition: 'conflict', reason: 'another actionable proposal exists', proposal: null }) as any,
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.counts.conflict).toBe(1);
    expect(result.counts.created).toBe(0);
    expect(result.outcome).toBe('partial');
    expect(result.coverageComplete).toBe(false);
    expect(result.message).toContain('conflicted');
  });

  it('reports a failed upsert as partial, never complete', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
      upsert: async () => {
        throw new Error('IPC failed');
      },
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.counts.failed).toBe(1);
    expect(result.outcome).toBe('partial');
    expect(result.coverageComplete).toBe(false);
    expect(result.message).toContain('failed');
  });
});

describe('P-10 B5 — the authorization is re-checked immediately before dispatch', () => {
  it('sends nothing when the grant is no longer active', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      isAuthorizationActive: () => false,
      chatCloud: async () => {
        throw new Error('must not be called');
      },
    });
    const result = await extractMeetingTasks(
      { meetingId: 'm1', engine: 'cloud', surface: 'interactive' },
      deps,
    );
    expect(result.outcome).toBe('consent-inactive');
    expect(result.message).toContain('no longer active');
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ['revoked between consent and dispatch', 'revoked'],
    ['expired between consent and dispatch', 'expired'],
    ['destination or provider settings changed', 'settings-changed'],
  ])('sends nothing when the grant is %s', async (_label, _reason) => {
    const deps = baseDeps(minuteRecord([item()]), {
      isAuthorizationActive: () => false,
      chatCloud: async () => {
        throw new Error('must not be called');
      },
    });
    const result = await extractMeetingTasks(
      { meetingId: 'm1', engine: 'cloud', surface: 'interactive' },
      deps,
    );
    expect(result.outcome).toBe('consent-inactive');
    expect(result.provider.consentOutcome).toContain('inactive');
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('checks the grant AFTER consent and BEFORE the provider call', async () => {
    const order: string[] = [];
    const deps = baseDeps(minuteRecord([item()]), {
      authorize: async () => {
        order.push('authorize');
        return {
          allowed: true,
          outcome: 'granted-request',
          notice: null,
          audit: {},
          authorization: {
            grantId: 'g1',
            scope: 'request',
            provider: 'openrouter',
            cloudProvider: RECIPIENT.provider,
            cloudModel: RECIPIENT.model,
            recipients: [RECIPIENT],
          },
        } as any;
      },
      isAuthorizationActive: () => {
        order.push('active');
        return true;
      },
      chatCloud: async () => {
        order.push('dispatch');
        return { text: reply([]) };
      },
    });
    await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud', surface: 'interactive' }, deps);
    expect(order).toEqual(['authorize', 'active', 'dispatch']);
  });
});

describe('P-10 B6 — incomplete history blocks actionable upserts', () => {
  it('refuses every actionable candidate when a page is truncated', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
      // The expired tip would be on the NEXT page; this page says there is one.
      listProposals: async () =>
        ({
          items: [],
          total: 1,
          limit: 200,
          offset: 0,
          truncated: true,
          nextOffset: 200,
        }) as any,
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(result.historyComplete).toBe(false);
    expect(result.history.complete).toBe(false);
    expect(result.history.nextOffset).toBe(0);
    expect(result.outcome).toBe('partial');
    expect(result.coverageComplete).toBe(false);
    expect(result.refusals[0].code).toBe('history_incomplete');
    expect(result.needsReview.some((n) => n.reason.includes('proposal history'))).toBe(true);
  });
});

describe('P-10 B7 — corrupt saved-item structures', () => {
  it('treats a non-array items value as an unreadable source', async () => {
    for (const badItems of [null, 42, 'oops', { a: 1 }]) {
      const record = minuteRecord([], { data: { date: '2026-03-12', items: badItems } });
      const deps = baseDeps(record);
      const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
      expect(result.outcome).toBe('unreadable-source');
      expect(deps.chatCloud).not.toHaveBeenCalled();
      expect(deps.upsert).not.toHaveBeenCalled();
    }
  });

  it('refuses malformed array entries without throwing and still processes valid items', async () => {
    const record = minuteRecord([
      null as any,
      42 as any,
      'text' as any,
      [] as any,
      { id: 'i-1', topic: 'Steypa', content: 'Steypa í kjallara', dateRequired: '' },
    ]);
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.ok).toBe(true);
    expect(result.counts.created).toBe(1);
    expect(result.needsReviewTotal).toBe(4);
    expect(result.needsReview.every((n) => n.reason.length > 0)).toBe(true);
  });

  it('refuses an item object with no readable topic or content', async () => {
    const record = minuteRecord([{ id: 'i-2' } as any]);
    const deps = baseDeps(record);
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.outcome).toBe('no-candidates');
    expect(result.needsReviewTotal).toBe(1);
    expect(deps.chatCloud).not.toHaveBeenCalled();
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it('treats a genuinely empty items array as an empty meeting', async () => {
    const deps = baseDeps(minuteRecord([]));
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.outcome).toBe('no-candidates');
    expect(result.message).toContain('No admitted meeting items');
    expect(deps.chatCloud).not.toHaveBeenCalled();
  });
});

describe('P-10 B8 — cancellation boundaries', () => {
  it('stops after the provider and before the first write', async () => {
    const controller = new AbortController();
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => {
        controller.abort();
        return {
          text: reply([
            { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
          ]),
        };
      },
    });
    const result = await extractMeetingTasks(
      { meetingId: 'm1', engine: 'cloud', signal: controller.signal },
      deps,
    );
    expect(result.outcome).toBe('cancelled');
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(result.message).toContain('nothing was written');
  });

  it('stops between upserts and reports committed rows without claiming rollback', async () => {
    const record = minuteRecord([
      item({ id: 'i-1' }),
      item({ id: 'i-2', topic: 'Málning', content: 'Mála veggi' }),
    ]);
    const controller = new AbortController();
    let call = 0;
    const deps = baseDeps(record, {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
          { candidate: 2, quote: 'mála veggi', title: 'Mála veggi', certainty: 'confirmed' },
        ]),
      }),
      upsert: async () => {
        call += 1;
        controller.abort();
        return { disposition: 'created', reason: '', proposal: { id: `p-${call}` } } as any;
      },
    });
    const result = await extractMeetingTasks(
      { meetingId: 'm1', engine: 'cloud', signal: controller.signal },
      deps,
    );
    expect(deps.upsert).toHaveBeenCalledTimes(1);
    expect(result.counts.created).toBe(1);
    expect(result.counts.cancelled).toBe(1);
    expect(result.outcome).toBe('cancelled');
    expect(result.message).toContain('NOT rolled back');
  });

  it('does not start reconciliation after a cancellation', async () => {
    const controller = new AbortController();
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
      upsert: async () => {
        controller.abort();
        return { disposition: 'created', reason: '', proposal: { id: 'p-1' } } as any;
      },
    });
    const result = await extractMeetingTasks(
      { meetingId: 'm1', engine: 'cloud', signal: controller.signal },
      deps,
    );
    expect(result.outcome).toBe('cancelled');
    expect(result.reconcile).toBeNull();
    expect(deps.reconcile).not.toHaveBeenCalled();
  });

  it('stops reconciliation between pages when cancelled', async () => {
    const controller = new AbortController();
    let page = 0;
    const deps = baseDeps(minuteRecord([item()]), {
      reconcile: vi.fn(async () => {
        page += 1;
        controller.abort();
        return {
          meetingId: 'm1',
          examined: 1,
          pending: 1,
          promoted: 0,
          expired: 0,
          skipped: 0,
          truncated: true,
          nextCursor: 'next-page',
          rows: [],
        } as any;
      }),
    });
    const summary = await reconcileMeetingProposalsToCompletion(
      'm1',
      deps,
      MAX_RECONCILE_PAGES,
      controller.signal,
    );
    expect(page).toBe(1);
    expect(summary.pages).toBe(1);
    expect(summary.cancelled).toBe(true);
    expect(summary.truncated).toBe(true);
    expect(summary.error).toContain('cancelled');
  });
});

describe('P-10 D2 — structured date evidence', () => {
  it('preserves a resolved date observation on the result', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.dateObservations).toHaveLength(1);
    expect(result.dateObservations[0]).toMatchObject({
      status: 'resolved',
      resolvedIso: '2026-03-20',
      basis: 'absolute',
      meetingDayAvailable: true,
    });
    expect(result.dateObservations[0].candidates.map((c) => c.iso)).toContain('2026-03-20');
  });

  it('explains an unavailable meeting day instead of inventing one', () => {
    const record = minuteRecord([
      item({ dateRequired: 'fyrir föstudag', content: 'Steypa fyrir föstudag' }),
    ]);
    const candidate = buildMeetingTaskCandidateWindow(record).candidates[0];
    const due = resolveMeetingCandidateDueDate(candidate, undefined, '');
    expect(due.dueDate).toBeUndefined();
    expect(due.date).toMatchObject({ status: 'unresolved-relative', meetingDayAvailable: false });
    expect(due.date.omittedReason).toContain('no saved day');
  });
});

describe('P-10 D3 — truthful engine, attribution, redaction and bounds', () => {
  it('selects local for a provider the routing policy does not call cloud', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      getConfiguredProvider: () => 'something-else',
      chatLocal: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.engine).toBe('local');
    expect(deps.chatLocal).toHaveBeenCalledTimes(1);
    expect(deps.chatCloud).not.toHaveBeenCalled();
  });

  it('attributes an early not-found to the routed local engine', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      getConfiguredProvider: () => 'ollama',
      getMeeting: async () => null,
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('not-found');
    expect(result.engine).toBe('local');
    expect(result.provider.engine).toBe('local');
  });

  it('attributes an early unreadable source to the routed local engine', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      getConfiguredProvider: () => 'ollama',
      getMeeting: async () => {
        throw new Error('database locked');
      },
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('unreadable-source');
    expect(result.engine).toBe('local');
    expect(result.provider.engine).toBe('local');
  });

  it('keeps explicit cloud attribution on the same early failures', async () => {
    const missing = baseDeps(minuteRecord([item()]), {
      getConfiguredProvider: () => 'ollama',
      getMeeting: async () => null,
    });
    const r1 = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, missing);
    expect(r1.outcome).toBe('not-found');
    expect(r1.engine).toBe('cloud');
    expect(r1.provider.engine).toBe('cloud');

    const unreadable = baseDeps(minuteRecord([item()]), {
      getConfiguredProvider: () => 'ollama',
      getMeeting: async () => {
        throw new Error('database locked');
      },
    });
    const r2 = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, unreadable);
    expect(r2.outcome).toBe('unreadable-source');
    expect(r2.engine).toBe('cloud');
    expect(r2.provider.engine).toBe('cloud');
  });

  it('keeps a successful local extraction on the routed engine', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      getConfiguredProvider: () => 'ollama',
      chatLocal: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.ok).toBe(true);
    expect(result.engine).toBe('local');
    expect(result.provider.engine).toBe('local');
    expect(deps.chatLocal).toHaveBeenCalledTimes(1);
    expect(deps.chatCloud).not.toHaveBeenCalled();
  });

  it('attributes the answer to the provider that actually answered after fallback', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => ({
        text: reply([
          { candidate: 1, quote: 'steypa í kjallara', title: 'Steypa', certainty: 'confirmed' },
        ]),
        provider: 'gemini',
        model: 'gemini-3.1-flash-lite',
      }),
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.provider.provider).toBe('gemini');
    expect(result.provider.model).toBe('gemini-3.1-flash-lite');
  });

  it('redacts an unsafe provider error before showing it', async () => {
    const deps = baseDeps(minuteRecord([item()]), {
      chatCloud: async () => {
        throw new Error('failed reading C:\\Users\\goe\\secret\\key.txt');
      },
    });
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps);
    expect(result.outcome).toBe('provider-failed');
    expect(result.message).not.toContain('C:\\Users');
    expect(result.message).toContain('<path>');
  });

  it('bounds the needs-review list and declares what it omitted', async () => {
    const items = Array.from({ length: 150 }, (_, i) =>
      item({ id: '', itemNo: '', topic: `Atriði ${i}`, content: `Verk ${i}` }),
    );
    const deps = baseDeps(minuteRecord(items));
    const result = await extractMeetingTasks({ meetingId: 'm1' }, deps);
    expect(result.needsReviewTotal).toBe(150);
    expect(result.needsReview).toHaveLength(100);
    expect(result.needsReviewOmitted).toBe(50);
    expect(deps.chatCloud).not.toHaveBeenCalled();
  });
});

describe('P-10 source guard', () => {
  it('has no direct task, approval or executor path', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'meetingMinutesTaskExtraction.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/task\s*:\s*create/);
    expect(source).not.toMatch(/task_create\s*\(/);
    expect(source).not.toMatch(/ipc\s*\.\s*task\s*\.\s*create/);
    expect(source).not.toMatch(/approveAndApplyProposal/);
    expect(source).not.toMatch(/toolExecutor\s*\.\s*execute/);
    expect(source).not.toMatch(/atlasMeetingProposal\.(claim|dispatch|outcome|recover)/);
  });
});
