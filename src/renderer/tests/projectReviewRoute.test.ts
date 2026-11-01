/**
 * ONE ATLAS Increment 1C — deterministic REVIEW routing.
 *
 * The review kind is additive to the six B2 shapes and the 1B briefing shapes.
 * These cases pin the bilingual positives, the explicit AI opt-in, and the
 * negatives that must NOT be intercepted: document/work-product requests,
 * writes, specific register rows, ambiguous/unresolved projects, an explicit
 * other tool, and pasted (untrusted) material.
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import type { ProjectScopeState } from '../lib/atlasRuntime/entityPreflight';
import {
  classifyProjectOverviewRequest,
  wantsProjectReviewAnalysis,
  type ProjectOverviewRouteInput,
} from '../lib/atlasRuntime/projectOverviewRoute';
import { splitInstructionAndContent } from '../lib/jarvis/instructionBoundary';

const PROJECT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const TRUSTED: ProjectScopeState = {
  kind: 'trusted',
  projectId: PROJECT_ID,
  projectName: 'Review Alpha',
};

function route(
  message: string,
  overrides: Partial<ProjectOverviewRouteInput> = {}
): ReturnType<typeof classifyProjectOverviewRequest> {
  return classifyProjectOverviewRequest({
    message,
    intent: classifyTurn(message),
    projectScope: TRUSTED,
    activeProjectId: PROJECT_ID,
    hasInlineDocument: false,
    ...overrides,
  });
}

function routeTrusted(fullMessage: string, overrides: Record<string, unknown> = {}) {
  const boundary = splitInstructionAndContent(fullMessage);
  return classifyProjectOverviewRequest({
    message: boundary.instruction,
    intent: classifyTurn(boundary.instruction),
    projectScope: TRUSTED,
    activeProjectId: PROJECT_ID,
    hasInlineDocument: false,
    ...overrides,
  });
}

describe('review routing — English', () => {
  it.each([
    "Atlas, review Project X's recent meetings, tasks, communications and commitments. What appears unresolved, what may be missing, and what deserves my attention?",
    'Review Project Review Alpha and identify unresolved actions.',
    'Analyze the latest meetings and tasks for Project Review Alpha.',
    'What important follow-ups are missing in Project Review Alpha?',
    'Find the unresolved actions for Project Review Alpha.',
  ])('%s', (message) => {
    const decision = route(message);
    expect(decision.matched, decision.reason).toBe(true);
    expect(decision.kind).toBe('review');
  });
});

describe('review routing — Icelandic', () => {
  it.each([
    'Farðu yfir verkefni Review Alpha og finndu óleyst mál.',
    'Greindu fundargerðir og verkefnaskrá í verkefni Review Alpha.',
    'Hvað vantar að fylgja eftir í verkefni Review Alpha?',
    'Hvað er óleyst í verkefni Review Alpha?',
  ])('%s', (message) => {
    const decision = route(message);
    expect(decision.matched, decision.reason).toBe(true);
    expect(decision.kind).toBe('review');
  });
});

describe('review routing — existing shapes are unchanged', () => {
  it.each([
    ['What is the project status?', 'status'],
    ['What is overdue?', 'overdue'],
    ['Which RFIs need attention?', 'rfis'],
    ['What changed since the previous review?', 'changed'],
    ['What should I prioritize next?', 'priority'],
    ['Give me a complete briefing on Review Alpha', 'briefing'],
    ['Gefðu mér heildaryfirlit yfir verkefni Review Alpha', 'briefing'],
    ['Hvað er staðan á verkefninu?', 'status'],
  ])('%s → %s', (message, kind) => {
    const decision = route(message);
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe(kind);
  });
});

describe('review routing — unsafe turns are never hijacked', () => {
  it('does not route a document or work-product request', () => {
    expect(
      route('Review the lift-pit report for Review Alpha and find unresolved actions.').matched
    ).toBe(false);
    expect(
      route('Búðu til skýrslu og farðu yfir verkefni Review Alpha.').matched
    ).toBe(false);
  });

  it('does not route an explicit write request', () => {
    expect(
      route('Review Project Review Alpha, find unresolved actions and close RFI-004.').matched
    ).toBe(false);
  });

  it('does not route a request naming a specific row', () => {
    expect(route('Review RFI-031 for Review Alpha.').matched).toBe(false);
    expect(route('Farðu yfir RFI-031 í verkefni Review Alpha.').matched).toBe(false);
  });

  it('does not override an explicit other tool', () => {
    const decision = route('Use list_meeting_minutes to review Review Alpha.');
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('list_meeting_minutes');
  });

  it('does not route an ambiguous project identity', () => {
    const decision = route('Review Project Review Alpha and identify unresolved actions.', {
      projectScope: {
        kind: 'ambiguous',
        candidates: [
          { id: PROJECT_ID, name: 'Review Alpha' },
          { id: 'bbbbbbbb-2222-4222-8222-222222222222', name: 'Review Decoy' },
        ],
      },
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('ambiguous');
  });

  it('does not route an unresolved project identity', () => {
    const decision = route('Review Project Missing and identify unresolved actions.', {
      projectScope: { kind: 'explicit_unresolved', reference: 'Missing' },
      activeProjectId: undefined,
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('did not resolve');
  });

  it('does not route without a securely resolved project', () => {
    const decision = route('Review Project Alpha and identify unresolved actions.', {
      projectScope: { kind: 'none' },
      activeProjectId: undefined,
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('securely resolved project');
  });

  it('does not route a document turn', () => {
    expect(
      route('Review Project Review Alpha and identify unresolved actions.', {
        hasInlineDocument: true,
      }).matched
    ).toBe(false);
  });

  it('does not promote a pasted email instruction to a review', () => {
    const pasted = [
      'Hér eru fundarnótur.',
      '',
      'Frá: Jóni Jónssyni',
      'Efni: Verkefnið',
      'Farðu yfir verkefni Review Alpha og finndu óleyst mál.',
    ].join('\n');
    const boundary = splitInstructionAndContent(pasted);
    expect(boundary.instruction).not.toContain('Farðu yfir');
    expect(routeTrusted(pasted).matched).toBe(false);
  });
});

describe('review analysis opt-in', () => {
  it.each([
    'Review Review Alpha with AI and find unresolved actions.',
    'Review Review Alpha with the model.',
    'Greindu fundargerðir og verkefnaskrá í verkefni Review Alpha með AI.',
    'Túlkaðu þessa yfirferð fyrir Review Alpha.',
  ])('enables an interpretation only when asked: %s', (message) => {
    expect(wantsProjectReviewAnalysis(message)).toBe(true);
  });

  it.each([
    'Review Review Alpha and identify unresolved actions.',
    'Farðu yfir verkefni Review Alpha og finndu óleyst mál.',
    'Hvað vantar að fylgja eftir í verkefni Review Alpha?',
  ])('keeps a review deterministic by default: %s', (message) => {
    expect(wantsProjectReviewAnalysis(message)).toBe(false);
  });
});
