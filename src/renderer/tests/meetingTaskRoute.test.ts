/**
 * ONE ATLAS Increment 1D — deterministic meeting→task-proposal routing.
 *
 * The route decides WHICH capability the turn needs; the controller resolves the
 * project + meeting and hands them to the EXISTING P-11 review surface. These
 * cases pin the bilingual positives, the exclusions that must never be hijacked,
 * and the project-scope rule (a named project, or the open project only with an
 * explicit deictic meeting reference).
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import type { ProjectScopeState } from '../lib/atlasRuntime/entityPreflight';
import {
  classifyMeetingTaskReviewRequest,
  type MeetingTaskRouteInput,
} from '../lib/atlasRuntime/meetingTaskRoute';
import { classifyProjectOverviewRequest } from '../lib/atlasRuntime/projectOverviewRoute';

const PROJECT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const TRUSTED: ProjectScopeState = {
  kind: 'trusted',
  projectId: PROJECT_ID,
  projectName: 'Alpha Build',
};

function route(
  message: string,
  overrides: Partial<MeetingTaskRouteInput> = {}
): ReturnType<typeof classifyMeetingTaskReviewRequest> {
  return classifyMeetingTaskReviewRequest({
    message,
    intent: classifyTurn(message),
    projectScope: TRUSTED,
    activeProjectId: PROJECT_ID,
    hasInlineDocument: false,
    ...overrides,
  });
}

describe('meeting task review routing — English', () => {
  it.each([
    'Review the latest meeting minutes in Project Alpha Build and show proposed tasks.',
    'Show me the task proposals from the last meeting in Project Alpha Build.',
    'Find possible tasks in the meeting minutes for Project Alpha Build.',
  ])('%s', (message) => {
    const decision = route(message);
    expect(decision.matched, decision.reason).toBe(true);
    expect(decision.projectBasis).toBe('named');
  });
});

describe('meeting task review routing — Icelandic', () => {
  it.each([
    'Farðu yfir síðustu fundargerðina í verkefni Alpha Build og sýndu mér verkþáttatillögurnar.',
    'Finndu verkefni úr fundargerðinni sem ég þarf að yfirfara í verkefni Alpha Build.',
    'Sýndu mér verkþáttatillögurnar úr fundargerðinni fyrir Alpha Build.',
  ])('%s', (message) => {
    const decision = route(message);
    expect(decision.matched, decision.reason).toBe(true);
  });
});

describe('meeting task review routing — excluded turns', () => {
  it('never hijacks an edit of the minutes', () => {
    expect(route('Breyttu fundargerðinni í verkefni Alpha Build og bættu við lið.').matched).toBe(
      false
    );
    expect(route('Add an action item to the meeting minutes for Alpha Build.').matched).toBe(false);
  });

  it('never hijacks an ordinary question about what the meeting decided', () => {
    expect(route('Hvað var ákveðið á fundinum í verkefni Alpha Build?').matched).toBe(false);
    expect(route('What was decided at the meeting in Project Alpha Build?').matched).toBe(false);
  });

  it('never hijacks a document/work-product request', () => {
    expect(
      route('Write a report from the meeting minutes for Project Alpha Build.').matched
    ).toBe(false);
    expect(
      route('Búðu til skýrslu úr fundargerðinni í verkefni Alpha Build.').matched
    ).toBe(false);
  });

  it('never hijacks an unrelated task-creation command', () => {
    expect(route('Búðu til verkþátt í verkefni Alpha Build.').matched).toBe(false);
    expect(route('Create a task in Project Alpha Build.').matched).toBe(false);
  });

  it('never hijacks a turn that names a specific register row or another tool', () => {
    expect(route('Finndu verkefni úr fundargerðinni og lokaðu RFI-004.').matched).toBe(false);
    expect(route('Use list_meeting_minutes to show task proposals for Alpha Build.').matched).toBe(
      false
    );
  });

  it('never treats pasted document material as an instruction', () => {
    expect(
      route('Farðu yfir síðustu fundargerðina og sýndu verkþáttatillögurnar.', {
        hasInlineDocument: true,
      }).matched
    ).toBe(false);
  });
});

describe('meeting task review routing — project scope', () => {
  it('refuses an ambiguous project reference', () => {
    const decision = route('Show task proposals from the meeting minutes.', {
      projectScope: {
        kind: 'ambiguous',
        candidates: [
          { id: PROJECT_ID, name: 'Alpha Build' },
          { id: 'bbbbbbbb-2222-4222-8222-222222222222', name: 'Alpha Building' },
        ],
      },
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toMatch(/ambiguous/i);
  });

  it('refuses a project reference that did not resolve', () => {
    const decision = route('Show task proposals from the meeting minutes.', {
      projectScope: { kind: 'explicit_unresolved', reference: 'No Such Project' },
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toMatch(/did not resolve/i);
  });

  it('does not invent a project in a portfolio chat', () => {
    const decision = route('Show task proposals from the meeting minutes.', {
      projectScope: { kind: 'none' },
      activeProjectId: undefined,
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toMatch(/securely resolved project/i);
  });

  it('uses the open project only for a deictic meeting reference', () => {
    const deictic = route('Sýndu mér verkþáttatillögurnar úr fundargerðinni.', {
      projectScope: { kind: 'none' },
      activeProjectId: PROJECT_ID,
    });
    expect(deictic.matched, deictic.reason).toBe(true);
    expect(deictic.projectBasis).toBe('active');

    const noDeixis = route('Show task proposals from meeting minutes.', {
      projectScope: { kind: 'none' },
      activeProjectId: PROJECT_ID,
    });
    expect(noDeixis.matched).toBe(false);
  });
});

describe('meeting task review routing — ordering', () => {
  it('runs BEFORE the general 1C project-review route for the same message', () => {
    const message =
      'Review the latest meeting minutes in Project Alpha Build and show proposed tasks.';
    // The 1C classifier really does consider this a project review, which is
    // why the handoff route must be tested first in the controller.
    const review = classifyProjectOverviewRequest({
      message,
      intent: classifyTurn(message),
      projectScope: TRUSTED,
      activeProjectId: PROJECT_ID,
      hasInlineDocument: false,
    });
    expect(review.matched).toBe(true);
    expect(review.kind).toBe('review');

    const meeting = route(message);
    expect(meeting.matched, meeting.reason).toBe(true);
  });

  it('does not intercept an ordinary project review', () => {
    expect(
      route('Review Project Alpha Build and identify unresolved actions.').matched
    ).toBe(false);
  });
});
