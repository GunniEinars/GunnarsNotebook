/**
 * B2 reliability closeout — deterministic project-overview routing.
 *
 * The independent verification's HIGH finding: the local 4B did not reliably
 * choose `get_project_overview` for an ordinary status question, and answered
 * the unguided native turn with a fabricated `project_pulse` execution. These
 * cases pin the six required shapes, both languages, and the negatives that
 * must NOT be routed into a project roll-up.
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import type { ProjectScopeState } from '../lib/atlasRuntime/entityPreflight';
import {
  claimsProjectPulseExecution,
  classifyProjectOverviewRequest,
  type ProjectOverviewRouteInput,
} from '../lib/atlasRuntime/projectOverviewRoute';

const PROJECT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const TRUSTED: ProjectScopeState = {
  kind: 'trusted',
  projectId: PROJECT_ID,
  projectName: 'Alpha B2 Native',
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

describe('the six required project-status shapes — English', () => {
  it('routes "What is the project status?"', () => {
    const decision = route('What is the project status?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('status');
  });

  it('routes "What is overdue?"', () => {
    const decision = route('What is overdue?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('overdue');
  });

  it('routes "What is blocking progress?"', () => {
    const decision = route('What is blocking progress?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('blocking');
  });

  it('routes "Which RFIs need attention?"', () => {
    const decision = route('Which RFIs need attention?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('rfis');
  });

  it('routes "What changed since the previous review?"', () => {
    const decision = route('What changed since the previous review?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('changed');
  });

  it('routes "What should I prioritize next?"', () => {
    const decision = route('What should I prioritize next?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('priority');
  });
});

describe('the six required project-status shapes — Icelandic', () => {
  it('routes "Hvað er staðan á verkefninu?"', () => {
    const decision = route('Hvað er staðan á verkefninu?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('status');
  });

  it('routes "Hvað er á eftir?"', () => {
    const decision = route('Hvað er á eftir?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('overdue');
  });

  it('routes "Hvað er að tefja framgang?"', () => {
    const decision = route('Hvað er að tefja framgang?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('blocking');
  });

  it('routes "Hvaða fyrirspurnir þurfa athygli?"', () => {
    const decision = route('Hvaða fyrirspurnir þurfa athygli?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('rfis');
  });

  it('routes "Hvað breyttist síðan síðasta yfirlit?"', () => {
    const decision = route('Hvað breyttist síðan síðasta yfirlit?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('changed');
  });

  it('routes "Hverju ætti ég að forgangsraða næst?"', () => {
    const decision = route('Hverju ætti ég að forgangsraða næst?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('priority');
  });

  it('matches the exact native unguided wording', () => {
    // The wording used in the independent native run that failed.
    const decision = route('Hvað er staðan á verkefninu Alpha B2 Native?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('status');
  });
});

describe('negatives — unrelated or unsafe turns are not routed', () => {
  it('does not route a generic question', () => {
    expect(route('What is the weather today?').matched).toBe(false);
    expect(route('Hvað er klukkan?').matched).toBe(false);
    expect(route('What is new in the morning?').matched).toBe(false);
  });

  it('does not route a generic question about something else in the project view', () => {
    // These arrive while a project page is open, so project context alone must
    // not turn them into a project-status question.
    expect(route('What is blocking the deployment?').matched).toBe(false);
    expect(route('What is the status of the server?').matched).toBe(false);
    expect(route('Hvað er að tefja bygginguna?').matched).toBe(false);
  });

  it('does not route a specific row reference', () => {
    expect(route('What is overdue on RFI-004?').matched).toBe(false);
    expect(route('Hvað er staðan á RFI-004?').matched).toBe(false);
  });

  it('does not route a write turn', () => {
    expect(route('Close RFI-004 and tell me what is overdue.').matched).toBe(false);
    expect(route('Lokaðu RFI-004 og segðu mér hvað er á eftir.').matched).toBe(false);
  });

  it('does not route a document turn', () => {
    expect(route('What is the project status according to the document?').matched).toBe(false);
    expect(
      route('What is overdue?', { hasInlineDocument: true }).matched
    ).toBe(false);
  });

  it('does not route a generic status question with no project context', () => {
    expect(
      route('What is overdue?', {
        projectScope: { kind: 'none' },
        activeProjectId: undefined,
      }).matched
    ).toBe(false);
    expect(
      route('What should I prioritize next?', {
        projectScope: { kind: 'none' },
        activeProjectId: undefined,
      }).matched
    ).toBe(false);
  });

  it('does not treat "since yesterday" as the recorded review baseline', () => {
    expect(route('What changed since yesterday?').matched).toBe(false);
    expect(route('Hvað breyttist síðan í gær?').matched).toBe(false);
  });
});

describe('project_pulse precedence', () => {
  it('routes an explicit pulse request to the deterministic overview', () => {
    const decision = route('Keyrðu project pulse');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('status');
    expect(decision.reason).toContain('project_pulse is a project-page Skill');
  });

  it('detects the fabricated execution claim from the native transcript', () => {
    const answer =
      'Running project pulse review … Done — Executed `project_pulse` skill … No new alerts found in the current snapshot.';
    expect(claimsProjectPulseExecution(answer)).toBe(true);
    expect(claimsProjectPulseExecution('The project has no new alerts.')).toBe(false);
    expect(claimsProjectPulseExecution('The pulse skill is on the project page.')).toBe(false);
  });
});
