/**
 * ONE ATLAS — broad project-analysis routing.
 *
 * Reproduces the owner's real 2026-11-11 G9 request and its natural variations.
 * The request names the registers, the meetings and the documents in EVERY
 * linked Notebook and explicitly prohibits changes. It must be settled as a
 * read-only ANALYSIS before the meeting-review routes, without a document noun
 * disabling it and without a write turn being routed.
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { splitInstructionAndContent } from '../lib/jarvis/instructionBoundary';
import type { ProjectScopeState } from '../lib/atlasRuntime/entityPreflight';
import {
  classifyProjectOverviewRequest,
  type ProjectOverviewRouteInput,
} from '../lib/atlasRuntime/projectOverviewRoute';

const PROJECT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const TRUSTED: ProjectScopeState = {
  kind: 'trusted',
  projectId: PROJECT_ID,
  projectName: 'G9 - Ölgerðin',
};

const OWNER_REQUEST = `Atlas, farðu ítarlega yfir verkefnið G9 - Ölgerðin.

Skoðaðu núverandi verkefnaskráningu, opin verkefni, áhættur, nýjustu fundargerðir og skjöl í öllum Notebook-möppum sem tengjast verkefninu.

Ég vil fá faglegt og hnitmiðað stöðumat:

1. Hver er raunveruleg staða verkefnisins?
2. Hvaða atriði eru mikilvægust að leysa næst?
3. Eru upplýsingar í skjölunum sem vantar í núverandi verkefnaskráningu?
4. Eru mótsagnir eða óvissa sem ég þarf að skoða?
5. Hverju myndir þú mæla með að ég geri næst sem verkefnastjóri?

Vísaðu í tiltekin skjöl og fundargerðir fyrir mikilvægar niðurstöður. Greindu skýrt á milli staðfestra upplýsinga, ályktana og þess sem þú getur ekki staðfest.

Ekki breyta neinum verkefnagögnum, stofna verkefni eða búa til skrár ennþá. Þetta er eingöngu yfirferð.`;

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

describe('the owner’s exact project-analysis request', () => {
  it('is a broad ANALYSIS, not a meeting handoff and not a write', () => {
    const decision = route(OWNER_REQUEST);
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('analysis');
    expect(decision.reason).toContain('read-only project analysis');
  });

  it('the conservative first-paragraph boundary is not the analysis request', () => {
    // The live failure: the long instruction boundary narrowed this message to
    // its first paragraph, which names the project but not the documents or the
    // read-only fence. The controller now uses the FULL operator message for
    // read-only classification when that message itself says no change.
    const boundary = splitInstructionAndContent(OWNER_REQUEST);
    expect(boundary.writesAllowed).toBe(false);
    expect(boundary.reliable).toBe(false);
    const firstParagraph = route(boundary.instruction);
    expect(firstParagraph.kind).not.toBe('analysis');
    expect(classifyTurn(OWNER_REQUEST).noWrite).toBe(true);
  });

  it.each([
    'Hvað er raunveruleg staða G9 - Ölgerðin? Farðu yfir opin verkefni, áhættur og nýjustu fundargerðir og skjölin í tengdum Notebook-möppum. Ekki breyta neinu.',
    'Gerðu mér hnitmiðað stöðumat á G9 - Ölgerðin: verkefnaskrá, áhættur, fundargerðir og skjöl. Segðu mér hvað þarf að gera næst og hvað er óvíst. Aðeins lestur.',
    'Farðu yfir verkefnið, fundargerðirnar, áhætturnar og skjölin í öllum tengdum Notebook-möppum og gefðu mér heildstætt stöðumat.',
    'Review the whole project for me: tasks, risks, recent meeting minutes and the documents in every linked Notebook. Read only, change nothing.',
  ])('accepts the natural variation: %s', (message) => {
    const decision = route(message);
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('analysis');
  });
});

describe('analysis rejects what is not a whole-project read', () => {
  it('does not turn a write request into an analysis', () => {
    const decision = route(
      'Farðu ítarlega yfir verkefnið, áhættur, fundargerðir og skjölin og uppfærðu verkþættina.'
    );
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('write turn');
  });

  it('does not turn one document into a project analysis', () => {
    expect(route('Farðu yfir skjalið og segðu mér hvað það segir.').matched).toBe(false);
    expect(route('Review the lift-pit report.').matched).toBe(false);
  });

  it('does not turn a narrow status question into a deep analysis', () => {
    const decision = route('Hvað er staðan á verkefninu?');
    expect(decision.matched).toBe(true);
    expect(decision.kind).not.toBe('analysis');
  });

  it('needs a securely resolved project', () => {
    const decision = route(OWNER_REQUEST, {
      projectScope: { kind: 'none' },
      activeProjectId: undefined,
    });
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('needs a securely resolved project');
  });

  it('refuses a specific row reference', () => {
    const decision = route(`${OWNER_REQUEST}\n\nSérstaklega RFI-031.`);
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('specific row');
  });

  it('accepts a deictic analysis on the open project', () => {
    const decision = route(
      'Farðu yfir þetta verkefni og gefðu mér stöðumat: opin verkefni, áhættur, fundargerðir og skjölin í öllum tengdum Notebook-möppum. Aðeins lestur.',
      { projectScope: { kind: 'none' } }
    );
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('analysis');
  });
});
