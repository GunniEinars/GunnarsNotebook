/**
 * ONE ATLAS Increment 1B — deterministic BRIEFING routing.
 *
 * The briefing kind is additive to the existing six project-overview shapes.
 * These cases pin the bilingual positives, the composite wording, and the
 * negatives that must NOT be intercepted: artifact authoring, writes, specific
 * register rows, ambiguous/unresolved projects and document turns.
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import type { ProjectScopeState } from '../lib/atlasRuntime/entityPreflight';
import {
  classifyProjectOverviewRequest,
  type ProjectOverviewRouteInput,
} from '../lib/atlasRuntime/projectOverviewRoute';

const PROJECT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const TRUSTED: ProjectScopeState = {
  kind: 'trusted',
  projectId: PROJECT_ID,
  projectName: 'Briefing Alpha',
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

describe('briefing routing — explicit English phrasing', () => {
  it('routes "Give me a complete briefing on Project X"', () => {
    const decision = route('Give me a complete briefing on Briefing Alpha');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('briefing');
  });

  it('routes "Brief me on Project X"', () => {
    const decision = route('Brief me on Briefing Alpha');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('briefing');
  });

  it('routes "Give me a full overview of Project X"', () => {
    const decision = route('Give me a full overview of Briefing Alpha');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('briefing');
  });

  it('routes the native composite question', () => {
    const decision = route(
      'Give me a complete briefing on Briefing Alpha. What has happened recently, what is still open, what requires attention, and what should I do next?'
    );
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('briefing');
  });
});

describe('briefing routing — explicit Icelandic phrasing', () => {
  it('routes "Gefðu mér heildaryfirlit yfir verkefni X"', () => {
    const decision = route('Gefðu mér heildaryfirlit yfir verkefni Briefing Alpha');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('briefing');
  });

  it('routes "Gefðu mér heildstæða samantekt á verkefni X"', () => {
    const decision = route('Gefðu mér heildstæða samantekt á verkefni Briefing Alpha');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('briefing');
  });

  it('routes the composite "Hvað er ólokið og hverju þarf ég að sinna næst" wording', () => {
    const decision = route(
      'Hvað er ólokið og hverju þarf ég að sinna næst í verkefni Briefing Alpha?'
    );
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('briefing');
  });
});

describe('briefing routing — the existing six kinds are unchanged', () => {
  it.each([
    ['What is the project status?', 'status'],
    ['What is overdue?', 'overdue'],
    ['What is blocking progress?', 'blocking'],
    ['Which RFIs need attention?', 'rfis'],
    ['What changed since the previous review?', 'changed'],
    ['What should I prioritize next?', 'priority'],
    ['Hvað er staðan á verkefninu?', 'status'],
    ['Hvað er á eftir?', 'overdue'],
    ['Hvað er að tefja framgang?', 'blocking'],
    ['Hvaða fyrirspurnir þurfa athygli?', 'rfis'],
    ['Hvað breyttist síðan síðasta yfirlit?', 'changed'],
    ['Hverju ætti ég að forgangsraða næst?', 'priority'],
  ])('%s → %s', (message, kind) => {
    const decision = route(message);
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe(kind);
  });
});

describe('briefing routing — unsafe turns are never hijacked', () => {
  it('does not route an artifact/document request', () => {
    expect(route('Create a complete briefing document on Briefing Alpha').matched).toBe(false);
    expect(
      route('Búðu til skýrslu með heildaryfirliti yfir verkefni Briefing Alpha').matched
    ).toBe(false);
    expect(
      route('Give me a complete briefing on the lift-pit report').matched
    ).toBe(false);
  });

  it('does not route an explicit write request', () => {
    expect(
      route('Close RFI-004 and give me a complete briefing on Briefing Alpha').matched
    ).toBe(false);
  });

  it('does not route a specific register row', () => {
    expect(route('Brief me on RFI-031 for Briefing Alpha').matched).toBe(false);
  });

  it('does not route an ambiguous project identity', () => {
    const decision = route('Give me a complete briefing on Briefing Alpha', {
      projectScope: {
        kind: 'ambiguous',
        candidates: [
          { id: PROJECT_ID, name: 'Briefing Alpha' },
          { id: 'bbbbbbbb-2222-4222-8222-222222222222', name: 'Briefing Decoy' },
        ],
      },
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('ambiguous');
  });

  it('does not route an unresolved project identity', () => {
    const decision = route('Give me a complete briefing on Missing Project', {
      projectScope: { kind: 'explicit_unresolved', reference: 'Missing Project' },
      activeProjectId: undefined,
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('did not resolve');
  });

  it('does not route without a securely resolved project', () => {
    const decision = route('Give me a complete briefing on Briefing Alpha', {
      projectScope: { kind: 'none' },
      activeProjectId: undefined,
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('securely resolved');
  });

  it('does not route a document turn', () => {
    expect(
      route('Give me a complete briefing on Briefing Alpha', { hasInlineDocument: true }).matched
    ).toBe(false);
  });
});
