/**
 * B2 final remediation — the independent positive/negative routing matrix.
 *
 * The first closeout routed on the presence of "status"/"overdue" anywhere in a
 * message, so three real requests were hijacked by the project-wide roll-up.
 * This matrix is deliberately broader than the six happy-path shapes:
 *
 *   • all six legitimate project-wide categories, both languages;
 *   • the three exact requests the independent native review reproduced;
 *   • named task / document / RFI / risk requests;
 *   • explicit `list_tasks` / other-tool requests;
 *   • long messages, including the boundary rule for later paragraphs;
 *   • pasted notes containing misleading project-status language;
 *   • mixed read/write requests;
 *   • genuine unrelated Icelandic questions.
 *
 * The routing text is derived exactly as the controller derives it: the shared
 * instruction/content boundary. Lower-trust pasted material never becomes an
 * executable user intent.
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import type { ProjectScopeState } from '../lib/atlasRuntime/entityPreflight';
import { classifyProjectOverviewRequest } from '../lib/atlasRuntime/projectOverviewRoute';
import { splitInstructionAndContent } from '../lib/jarvis/instructionBoundary';

const PROJECT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const TRUSTED: ProjectScopeState = {
  kind: 'trusted',
  projectId: PROJECT_ID,
  projectName: 'Alpha B2 Native',
};

function routeTrusted(fullMessage: string, overrides: Record<string, unknown> = {}) {
  const boundary = splitInstructionAndContent(fullMessage);
  const instruction = boundary.instruction;
  return classifyProjectOverviewRequest({
    message: instruction,
    intent: classifyTurn(instruction),
    projectScope: TRUSTED,
    activeProjectId: PROJECT_ID,
    hasInlineDocument: false,
    ...overrides,
  });
}

const LEGITIMATE: Array<[string, string, string]> = [
  // [language, message, expected kind]
  ['en', 'What is the project status?', 'status'],
  ['en', 'How is the project going?', 'status'],
  ['en', 'What is overdue?', 'overdue'],
  ['en', 'What is overdue on the project?', 'overdue'],
  ['en', 'What is blocking progress?', 'blocking'],
  ['en', 'Which RFIs need attention?', 'rfis'],
  ['en', 'What changed since the previous review?', 'changed'],
  ['en', 'What should I prioritize next?', 'priority'],
  ['is', 'Hvað er staðan á verkefninu?', 'status'],
  ['is', 'Hvernig gengur?', 'status'],
  ['is', 'Hvað er á eftir?', 'overdue'],
  ['is', 'Hvað er að tefja framgang?', 'blocking'],
  ['is', 'Hvaða fyrirspurnir þurfa athygli?', 'rfis'],
  ['is', 'Hvað breyttist síðan síðasta yfirlit?', 'changed'],
  ['is', 'Hverju ætti ég að forgangsraða næst?', 'priority'],
];

describe('positive matrix — every legitimate project-wide category', () => {
  for (const [language, message, kind] of LEGITIMATE) {
    it(`routes (${language}) ${message}`, () => {
      const decision = routeTrusted(message);
      expect(decision.matched).toBe(true);
      expect(decision.kind).toBe(kind);
    });
  }

  it('routes an explicit get_project_overview request even without a status phrase', () => {
    const decision = routeTrusted('Use get_project_overview for this project.');
    expect(decision.matched).toBe(true);
    expect(decision.kind).toBe('status');
  });

  it('keeps the project-wide meaning of a plural register question', () => {
    expect(routeTrusted('Which tasks are overdue?').matched).toBe(true);
    expect(routeTrusted('Hvaða verkþættir eru á eftir?').matched).toBe(true);
  });
});

describe('negative matrix — the three exact reproduced failures', () => {
  it('does not route a named probe task', () => {
    const decision = routeTrusted('What is overdue on the B2 — Steypuvinna probe task?');
    expect(decision.matched).toBe(false);
    expect(decision.reason).toMatch(/specific object|general|not the project/i);
  });

  it('does not route a question about a vehicle', () => {
    expect(routeTrusted('Hvað er staðan á bílnum?').matched).toBe(false);
  });

  it('does not override an explicit list_tasks request', () => {
    const decision = routeTrusted('Use list_tasks to tell me what is overdue.');
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('list_tasks');
  });
});

describe('negative matrix — object-specific questions', () => {
  it('does not route a named task', () => {
    expect(routeTrusted('What is the status of the Steypuvinna task?').matched).toBe(false);
    expect(routeTrusted('Hvað er staðan á verkþættinum Steypuvinna?').matched).toBe(false);
  });

  it('does not route a named document', () => {
    expect(routeTrusted('What is the status of the lift-pit report?').matched).toBe(false);
    expect(routeTrusted('Hvað er staðan á skjalinu um burðarvegg?').matched).toBe(false);
  });

  it('does not route a specific RFI', () => {
    expect(routeTrusted('What is the status of RFI-004?').matched).toBe(false);
    expect(routeTrusted('Hvað er staðan á RFI-004?').matched).toBe(false);
    expect(routeTrusted('Hvað er á eftir á fyrirspurninni?').matched).toBe(false);
  });

  it('does not route a specific risk', () => {
    expect(routeTrusted('What is the status of the steel risk?').matched).toBe(false);
    expect(routeTrusted('Hvað er staðan á áhættunni um stál?').matched).toBe(false);
  });

  it('does not route a question about a server, system or deployment', () => {
    expect(routeTrusted('What is the status of the server?').matched).toBe(false);
    expect(routeTrusted('What is the status of the system?').matched).toBe(false);
    expect(routeTrusted('What is the status of the website?').matched).toBe(false);
    expect(routeTrusted('Hvað er staðan á kerfinu?').matched).toBe(false);
    expect(routeTrusted('What is blocking the deployment?').matched).toBe(false);
  });

  it('does not route a quoted name that is not the resolved project', () => {
    expect(routeTrusted('What is the status of "Steypuvinna vestur"?').matched).toBe(false);
    // A quote that IS the project name is allowed.
    expect(routeTrusted('What is the status of "Alpha B2 Native"?').matched).toBe(true);
  });
});

describe('negative matrix — explicit tool requests', () => {
  it('respects a backticked tool id', () => {
    expect(routeTrusted('Use `list_rfis` and tell me what needs attention.').matched).toBe(false);
    expect(routeTrusted('Notaðu `list_tasks` til að segja mér hvað er á eftir.').matched).toBe(
      false
    );
  });

  it('respects a bare tool id for another register or schedule', () => {
    expect(routeTrusted('Run check_schedule and tell me what is overdue.').matched).toBe(false);
    expect(routeTrusted('Call search_knowledge_base about the status.').matched).toBe(false);
  });

  it('does not override the chosen tool merely because "overdue" appears', () => {
    const decision = routeTrusted('list_tasks — what is overdue?');
    expect(decision.matched).toBe(false);
    expect(decision.reason).toContain('list_tasks');
  });
});

describe('negative matrix — boundaries, mixed turns and unrelated questions', () => {
  it('does not route a write turn even when it asks what is overdue', () => {
    expect(routeTrusted('Close RFI-004 and tell me what is overdue.').matched).toBe(false);
    expect(routeTrusted('Lokaðu RFI-004 og segðu mér hvað er á eftir.').matched).toBe(false);
    expect(routeTrusted('Update the plan and tell me what is overdue.').matched).toBe(false);
  });

  it('does not promote a pasted note containing project-status language', () => {
    const pasted = [
      'Hér eru fundarnótur frá síðasta fundi.',
      '',
      'Frá: Jóni Jónssyni',
      'Efni: Staðan á verkefninu',
      'Hvað er staðan á verkefninu? Hvað er á eftir?',
    ].join('\n');
    const boundary = splitInstructionAndContent(pasted);
    expect(boundary.instruction).not.toContain('Hvað er staðan');
    expect(routeTrusted(pasted).matched).toBe(false);
  });

  it('uses the first paragraph of a long unseparated message as the instruction', () => {
    const instruction = 'What is the status of the project?';
    const padded = `${instruction}\n\n${'Site note '.repeat(120)}`;
    const boundary = splitInstructionAndContent(padded);
    expect(boundary.instruction).toContain(instruction);
    expect(routeTrusted(padded).matched).toBe(true);
  });

  it('does not route a status question that appears only in pasted content', () => {
    const long = [
      'Please review the attached site note.',
      '',
      'DOCUMENT:',
      'What is overdue? Hvað er staðan á verkefninu?',
    ].join('\n');
    const boundary = splitInstructionAndContent(long);
    expect(boundary.instruction).toBe('Please review the attached site note.');
    expect(routeTrusted(long).matched).toBe(false);
  });

  it('does not route genuine unrelated Icelandic questions', () => {
    for (const message of [
      'Hvað er klukkan?',
      'Hvað er í matinn?',
      'Hvað er að frétta af veðrinu?',
      'Hvernig er þetta orðið svona?',
      'Hvað er staðan á bílnum?',
    ]) {
      expect(routeTrusted(message).matched, message).toBe(false);
    }
  });

  it('preserves general chat and creative conversation', () => {
    for (const message of [
      'Write a short poem about concrete.',
      'Skrifaðu stutta sögu um byggingarsvæði.',
      'Tell me a joke.',
      'Hvað finnst þér um þessa hönnun?',
    ]) {
      expect(routeTrusted(message).matched, message).toBe(false);
    }
  });
});
