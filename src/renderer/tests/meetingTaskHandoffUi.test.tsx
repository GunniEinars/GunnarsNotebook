/**
 * ONE ATLAS Increment 1D — the handoff card and its reuse of P-11.
 *
 * The card owns no proposal UI: it delegates the ENTIRE review to the existing
 * `MeetingTaskProposalReview` surface, and it passes `autoRunIfEmpty={false}` so
 * opening a handoff cannot start a provider call. The P-11 panel's own
 * behaviour under that flag is proven in `meetingTaskProposalReviewPanel.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const reviewMock = vi.hoisted(() => ({
  props: [] as any[],
}));

vi.mock('../components/meetings/MeetingTaskProposalReview', async () => {
  const React = await import('react');
  return {
    MeetingTaskProposalReview: (props: any) => {
      reviewMock.props.push(props);
      return React.createElement('div', {
        'data-testid': 'meeting-task-review-mock',
        'data-auto-run': String(props.autoRunIfEmpty),
        'data-meeting-id': props.meeting?.id ?? '',
        'data-project-id': props.meeting?.projectId ?? '',
        'data-open': String(props.open),
      });
    },
  };
});

import '../i18n';
import { MeetingReviewHandoff } from '../components/ai/MeetingReviewHandoff';
import type { MeetingMinutes } from '../lib/bindings';
import type { MeetingHandoffRevalidationDeps } from '../lib/meetingTaskHandoff';

const ALPHA = 'aaaaaaaa-1111-4111-8111-111111111111';
const BRAVO = 'bbbbbbbb-2222-4222-8222-222222222222';

function meeting(overrides: Partial<MeetingMinutes> = {}): MeetingMinutes {
  return {
    id: 'm-new',
    projectId: ALPHA,
    title: 'Alpha design meeting',
    summary: '',
    data: { items: [{ id: 'i-1', itemNo: '1', content: 'Steypa kjallara' }] },
    meetingTitle: 'Alpha design meeting',
    meetingNo: '003',
    meetingDate: '2026-03-01',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } as MeetingMinutes;
}

const HANDOFF = {
  version: 1 as const,
  projectId: ALPHA,
  projectName: 'Alpha Build',
  meetingId: 'm-new',
  meetingTitle: 'Alpha design meeting',
  meetingDate: '2026-03-01',
  selectedAt: 1,
};

function deps(
  overrides: Partial<MeetingHandoffRevalidationDeps> = {}
): MeetingHandoffRevalidationDeps {
  return {
    getMeeting: vi.fn(async () => meeting()),
    getProject: vi.fn(async () => ({ id: ALPHA, name: 'Alpha Build' })),
    ...overrides,
  };
}

async function flush(times = 10) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('MeetingReviewHandoff', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    reviewMock.props = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
    vi.clearAllMocks();
  });

  it('revalidates the meeting and delegates the review with no automatic extraction', async () => {
    const revalidation = deps();
    await act(async () => {
      root.render(createElement(MeetingReviewHandoff, { handoff: HANDOFF, deps: revalidation }));
    });
    await flush();

    const text = container.textContent ?? '';
    expect(text).toContain('Alpha Build');
    expect(text).toContain('Alpha design meeting');
    expect(text).toContain('01.03.2026');
    expect(revalidation.getMeeting).toHaveBeenCalledWith('m-new');

    const open = container.querySelector(
      '[data-testid="meeting-review-handoff-open"]'
    ) as HTMLButtonElement | null;
    expect(open).toBeTruthy();

    await act(async () => open!.click());
    await flush();

    const dialog = container.querySelector('[data-testid="meeting-task-review-mock"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.getAttribute('data-auto-run')).toBe('false');
    expect(dialog?.getAttribute('data-open')).toBe('true');
    expect(dialog?.getAttribute('data-meeting-id')).toBe('m-new');
    expect(dialog?.getAttribute('data-project-id')).toBe(ALPHA);

    // The card itself exposes no approve/reject control: the ONE approval
    // interface is inside P-11.
    expect(container.querySelector('[data-testid="meeting-proposal-approve"]')).toBeNull();
    expect(container.querySelector('[data-testid="meeting-proposal-reject"]')).toBeNull();
  });

  it('rechecks the meeting when the review is opened', async () => {
    const getMeeting = vi.fn().mockResolvedValueOnce(meeting()).mockResolvedValueOnce(null);
    const revalidation = deps({ getMeeting });
    await act(async () => {
      root.render(createElement(MeetingReviewHandoff, { handoff: HANDOFF, deps: revalidation }));
    });
    await flush();
    const open = container.querySelector(
      '[data-testid="meeting-review-handoff-open"]'
    ) as HTMLButtonElement;
    expect(open).toBeTruthy();

    await act(async () => open.click());
    await flush();

    expect(getMeeting).toHaveBeenCalledTimes(2);
    expect(
      container.querySelector('[data-testid="meeting-review-handoff-unavailable"]')
    ).toBeTruthy();
    const dialog = container.querySelector('[data-testid="meeting-task-review-mock"]');
    expect(dialog?.getAttribute('data-open')).toBe('false');
    expect(dialog?.getAttribute('data-meeting-id')).toBe('');
  });

  it('shows a truthful stale notice for a deleted meeting', async () => {
    const revalidation = deps({ getMeeting: vi.fn(async () => null) });
    await act(async () => {
      root.render(createElement(MeetingReviewHandoff, { handoff: HANDOFF, deps: revalidation }));
    });
    await flush();

    const notice = container.querySelector('[data-testid="meeting-review-handoff-unavailable"]');
    expect(notice?.getAttribute('data-reason')).toBe('meeting-deleted');
    expect(container.querySelector('[data-testid="meeting-review-handoff-open"]')).toBeNull();
    expect(container.textContent).toMatch(/has been deleted/i);
  });

  it('refuses a meeting that moved to another project', async () => {
    const revalidation = deps({
      getMeeting: vi.fn(async () => meeting({ projectId: BRAVO })),
      getProject: vi.fn(async () => ({ id: BRAVO, name: 'Bravo Build' })),
    });
    await act(async () => {
      root.render(createElement(MeetingReviewHandoff, { handoff: HANDOFF, deps: revalidation }));
    });
    await flush();
    const notice = container.querySelector('[data-testid="meeting-review-handoff-unavailable"]');
    expect(notice?.getAttribute('data-reason')).toBe('meeting-project-changed');
    expect(container.querySelector('[data-testid="meeting-review-handoff-open"]')).toBeNull();
  });

  it('renders nothing for an incomplete persisted shape', async () => {
    await act(async () => {
      root.render(
        createElement(MeetingReviewHandoff, {
          handoff: { version: 1, projectId: ALPHA },
          deps: deps(),
        })
      );
    });
    await flush();
    expect(container.textContent).toBe('');
  });
});
