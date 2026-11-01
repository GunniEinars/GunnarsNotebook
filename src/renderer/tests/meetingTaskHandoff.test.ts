/**
 * ONE ATLAS Increment 1D — application-owned project/meeting resolution.
 *
 * The handoff may only name a meeting that belongs to the resolved project, and
 * "latest" is decided by the real MEETING date — never by insertion order, never
 * by `createdAt`. A tie on the newest date is refused instead of silently
 * picking one. Persisted metadata is revalidated before it may be used.
 */
import { describe, expect, it, vi } from 'vitest';
import type { MeetingMinutes } from '../lib/bindings';
import {
  buildMeetingReviewHandoff,
  handoffDayLabel,
  readMeetingReviewHandoff,
  renderMeetingHandoffResponse,
  resolveMeetingReviewSelection,
  revalidateMeetingReviewHandoff,
} from '../lib/meetingTaskHandoff';

const ALPHA = 'aaaaaaaa-1111-4111-8111-111111111111';
const BRAVO = 'bbbbbbbb-2222-4222-8222-222222222222';
const OLDER_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const NEWER_ID = 'aaaaaaaa-0000-4000-8000-000000000002';
const SAME_DAY_ID = 'aaaaaaaa-0000-4000-8000-000000000003';
const BRAVO_ID = 'bbbbbbbb-0000-4000-8000-000000000001';

function meeting(overrides: Partial<MeetingMinutes> & { id: string }): MeetingMinutes {
  return {
    id: overrides.id,
    projectId: ALPHA,
    title: 'Weekly design meeting',
    summary: '',
    data: { items: [{ id: 'i-1', itemNo: '1', content: 'Do the thing' }] },
    meetingTitle: 'Weekly design meeting',
    meetingNo: '003',
    meetingDate: '2026-03-01',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } as MeetingMinutes;
}

const OLDER = meeting({
  id: OLDER_ID,
  title: 'Kickoff meeting',
  meetingTitle: 'Kickoff meeting',
  meetingDate: '2026-01-10',
  // Insertion order would pick this one first (the list is created_at DESC in
  // SQL); the meeting DATE says otherwise.
  createdAt: 9_000,
});
const NEWER = meeting({
  id: NEWER_ID,
  title: 'Alpha design meeting',
  meetingTitle: 'Alpha design meeting',
  meetingDate: '2026-03-01',
  createdAt: 1_000,
});
const SAME_DAY = meeting({
  id: SAME_DAY_ID,
  title: 'Alpha design meeting',
  meetingTitle: 'Alpha design meeting',
  meetingDate: '2026-03-01',
  createdAt: 800,
});
const BRAVO_MEETING = meeting({
  id: BRAVO_ID,
  projectId: BRAVO,
  title: 'Bravo design meeting',
  meetingTitle: 'Bravo design meeting',
  meetingDate: '2026-04-01',
});

function resolve(message: string, meetings: MeetingMinutes[], projectId = ALPHA) {
  return resolveMeetingReviewSelection({
    message,
    projectId,
    projectName: projectId === ALPHA ? 'Alpha Build' : 'Bravo Build',
    meetings,
  });
}

describe('meeting resolution — latest by MEETING date', () => {
  it('picks the real newest meeting, not the last inserted row', () => {
    const result = resolve('Review the latest meeting minutes and show proposed tasks.', [
      OLDER,
      NEWER,
    ]);
    expect(result.kind).toBe('resolved');
    if (result.kind !== 'resolved') return;
    expect(result.meeting.id).toBe(NEWER_ID);
    expect(result.basis).toBe('latest');
    expect(result.handoff.meetingDate).toBe('2026-03-01');
    expect(result.handoff.projectId).toBe(ALPHA);
    expect(result.handoff.projectName).toBe('Alpha Build');
  });

  it('refuses a tie on the newest meeting date instead of choosing one', () => {
    const result = resolve('Show the task proposals from the latest meeting.', [
      OLDER,
      NEWER,
      SAME_DAY,
    ]);
    expect(result.kind).toBe('ambiguous');
    if (result.kind !== 'ambiguous') return;
    expect(result.candidates.map((row) => row.id).sort()).toEqual([NEWER_ID, SAME_DAY_ID]);
    expect(result.message).toMatch(/newest meeting date/i);
    expect(result.message).toMatch(/Nothing was changed\./);
  });

  it('cannot claim a "latest" when no meeting date is recorded on several rows', () => {
    const undated = [
      meeting({ id: 'u-1', title: 'Undated one', meetingDate: '' }),
      meeting({ id: 'u-2', title: 'Undated two', meetingDate: '' }),
    ];
    const result = resolve('Review the latest meeting minutes and show proposed tasks.', undated);
    expect(result.kind).toBe('ambiguous');
  });

  it('accepts the single record when it is the only one, even without a date', () => {
    const result = resolve('Review the latest meeting minutes and show proposed tasks.', [
      meeting({ id: 'only', title: 'Only meeting', meetingDate: '' }),
    ]);
    expect(result.kind).toBe('resolved');
    if (result.kind !== 'resolved') return;
    expect(result.handoff.meetingDate).toBe('');
  });
});

describe('meeting resolution — explicit identity', () => {
  it('resolves an explicit meeting id inside the project', () => {
    const result = resolve(`Show task proposals from meeting ${NEWER.id}.`, [OLDER, NEWER]);
    expect(result.kind).toBe('resolved');
    if (result.kind !== 'resolved') return;
    expect(result.meeting.id).toBe(NEWER.id);
    expect(result.basis).toBe('id');
  });

  it('refuses a meeting id that belongs to another project', () => {
    const result = resolve(`Show task proposals from meeting ${BRAVO_MEETING.id}.`, [
      OLDER,
      NEWER,
      BRAVO_MEETING,
    ]);
    expect(result.kind).toBe('not-found');
    if (result.kind !== 'not-found') return;
    expect(result.message).toMatch(/Nothing was changed\./);
  });

  it('resolves an explicit ISO meeting date through the existing resolver', () => {
    const result = resolve(
      'Find proposed tasks in the meeting minutes from 2026-01-10.',
      [OLDER, NEWER]
    );
    expect(result.kind).toBe('resolved');
    if (result.kind !== 'resolved') return;
    expect(result.meeting.id).toBe(OLDER_ID);
    expect(result.basis).toBe('date');
  });

  it('refuses two different dates in one request', () => {
    const result = resolve(
      'Compare the meeting from 2026-01-10 with 2026-03-01 and show proposed tasks.',
      [OLDER, NEWER]
    );
    expect(result.kind).toBe('ambiguous');
  });

  it('resolves a meeting title the operator typed', () => {
    const result = resolve(
      'Review the Alpha design meeting and show proposed task proposals.',
      [OLDER, NEWER]
    );
    expect(result.kind).toBe('resolved');
    if (result.kind !== 'resolved') return;
    expect(result.meeting.id).toBe(NEWER_ID);
    expect(result.basis).toBe('title');
  });

  it('refuses an ambiguous title that two meetings share', () => {
    const result = resolve('Review the Alpha design meeting and show proposed tasks.', [
      OLDER,
      NEWER,
      SAME_DAY,
    ]);
    expect(result.kind).toBe('ambiguous');
  });

  it('reports an unknown date truthfully, without picking another meeting', () => {
    const result = resolve(
      'Find proposed tasks in the meeting minutes from 2026-05-05.',
      [OLDER, NEWER]
    );
    expect(result.kind).toBe('not-found');
  });
});

describe('meeting resolution — project isolation', () => {
  it('never opens a meeting from another project when no meeting is selected', () => {
    const result = resolve('Review the latest meeting minutes and show proposed tasks.', [
      BRAVO_MEETING,
    ]);
    expect(result.kind).toBe('no-meetings');
    if (result.kind !== 'no-meetings') return;
    expect(result.message).toMatch(/No saved meeting minutes/i);
    expect(result.message).not.toContain('Bravo design meeting');
  });

  it('never resolves a meeting whose row belongs to another project', () => {
    const mislabelled = { ...BRAVO_MEETING, projectId: ALPHA, id: 'm-lookalike' };
    const result = resolve(`Review meeting ${BRAVO_MEETING.id}.`, [mislabelled, BRAVO_MEETING]);
    expect(result.kind).toBe('not-found');
  });

  it('needs a project id (no silent portfolio-wide read)', () => {
    const result = resolveMeetingReviewSelection({
      message: 'Review the latest meeting minutes and show proposed tasks.',
      projectId: '',
      projectName: '',
      meetings: [NEWER],
    });
    expect(result.kind).toBe('missing-reference');
  });
});

describe('handoff metadata and rendering', () => {
  it('builds a complete typed handoff and renders a no-work-done answer', () => {
    const handoff = buildMeetingReviewHandoff({
      projectId: ALPHA,
      projectName: 'Alpha Build',
      meeting: NEWER,
      now: 1234,
    });
    expect(handoff).toMatchObject({
      version: 1,
      projectId: ALPHA,
      projectName: 'Alpha Build',
      meetingId: NEWER_ID,
      meetingTitle: 'Alpha design meeting',
      meetingDate: '2026-03-01',
      selectedAt: 1234,
    });
    const text = renderMeetingHandoffResponse(handoff!, 'latest');
    expect(text).toContain('MEETING SELECTED FOR REVIEW');
    expect(text).toContain('Alpha Build');
    expect(text).toContain('Alpha design meeting');
    expect(text).toContain('01.03.2026');
    expect(text).toMatch(/No extraction has run/i);
    expect(text).toMatch(/no tasks have been created/i);
    expect(text).not.toMatch(/created [0-9]+ tasks/i);
    expect(handoffDayLabel(handoff!)).toBe('01.03.2026');
  });

  it('reads only a complete v1 metadata shape', () => {
    expect(readMeetingReviewHandoff(null)).toBeNull();
    expect(readMeetingReviewHandoff({ version: 1, projectId: ALPHA })).toBeNull();
    expect(readMeetingReviewHandoff({ version: 2, projectId: ALPHA, meetingId: 'm' })).toBeNull();
    expect(
      readMeetingReviewHandoff({
        version: 1,
        projectId: ALPHA,
        projectName: 'Alpha Build',
        meetingId: NEWER_ID,
        meetingTitle: 'Alpha design meeting',
        meetingDate: '2026-03-01',
        selectedAt: 1,
      })
    ).toMatchObject({ meetingId: NEWER_ID });
  });
});

describe('persisted handoff revalidation', () => {
  const handoff = buildMeetingReviewHandoff({
    projectId: ALPHA,
    projectName: 'Alpha Build',
    meeting: NEWER,
  })!;

  it('accepts a meeting that still exists in the same project', async () => {
    const deps = {
      getMeeting: vi.fn(async () => NEWER),
      getProject: vi.fn(async () => ({ id: ALPHA, name: 'Alpha Build (renamed)' })),
    };
    const result = await revalidateMeetingReviewHandoff(handoff, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.meetingTitle).toBe('Alpha design meeting');
    expect(result.projectName).toBe('Alpha Build (renamed)');
    expect(deps.getMeeting).toHaveBeenCalledWith(NEWER_ID);
  });

  it('refuses a deleted meeting', async () => {
    const result = await revalidateMeetingReviewHandoff(handoff, {
      getMeeting: vi.fn(async () => null),
      getProject: vi.fn(async () => ({ id: ALPHA, name: 'Alpha Build' })),
    });
    expect(result).toEqual({ ok: false, reason: 'meeting-deleted' });
  });

  it('refuses a meeting re-bound to another project', async () => {
    const result = await revalidateMeetingReviewHandoff(handoff, {
      getMeeting: vi.fn(async () => ({ ...NEWER, projectId: BRAVO })),
      getProject: vi.fn(async () => ({ id: BRAVO, name: 'Bravo Build' })),
    });
    expect(result).toEqual({ ok: false, reason: 'meeting-project-changed' });
  });

  it('refuses a deleted project', async () => {
    const result = await revalidateMeetingReviewHandoff(handoff, {
      getMeeting: vi.fn(async () => NEWER),
      getProject: vi.fn(async () => null),
    });
    expect(result).toEqual({ ok: false, reason: 'project-deleted' });
  });

  it('reports an unreadable meeting rather than assuming it is valid', async () => {
    const result = await revalidateMeetingReviewHandoff(handoff, {
      getMeeting: vi.fn(async () => {
        throw new Error('read failed');
      }),
      getProject: vi.fn(async () => ({ id: ALPHA, name: 'Alpha Build' })),
    });
    expect(result).toEqual({ ok: false, reason: 'unreadable' });
  });
});
