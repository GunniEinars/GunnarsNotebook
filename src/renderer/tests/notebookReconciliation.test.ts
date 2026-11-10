/**
 * "Update the project from the documents I just uploaded" must become a
 * REVIEWABLE plan, not an endless read-only tool dump.
 *
 * Live G9 evidence (2026-11-09): the exact owner request settled as
 * `update_canonical_records`; the model read the project overview, the meeting
 * minutes and the tasks, refused to guess a row, and answered with a 26 KB tool
 * dump. It never reached `propose_canonical_records`, so there was nothing to
 * approve. The nearest safe capability is the EXISTING proposal, with a
 * reconciliation classification: genuinely new records are proposed; changes to
 * existing rows are listed for separate approval; conflicts are not guessed.
 *
 * These tests pin the ROUTING and the INSTRUCTION. The apply path is unchanged:
 * a proposal writes nothing, and every canonical write still passes the existing
 * grant, envelope, lifecycle gate and `wasApplied()`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyTurn,
  renderCapabilityForPrompt,
  routeCapability,
} from '../lib/atlasRuntime';
import {
  MAX_TOOL_ITERATIONS,
  TOOL_LOOP_TIME_BUDGET_MS,
  proposalFollowUpObligation,
  toolsForProposalFollowUp,
} from '../lib/atlasRuntime/toolLoop';

const G9_REQUEST =
  'Uppfærðu G9-Ölgerðin verkefnið með þeim nýju upplýsingum sem hafa verið uppfærðar með nýjum skjölum þar inni';
const G9_CLARIFICATION =
  'Ok but I asked you to update the project and its tasks etc, with all the new information I just uploaded in the notebook page - a lot of files and meeting notes etc.';
const G9_EARLIER =
  'Ok geturðu uppfært verkefnið G9- Ölgerðin með þeirri vitneskju sem þú hefur ú skjölum þess';
const STAGE_C_REQUEST =
  'Atlas, ég hef bætt við nýjum skjölum og fundargerðum í verkefnið. Farðu yfir öll ný og breytt gögn, uppfærðu verkefnið samkvæmt staðfestum upplýsingum og stofnaðu þau verkefni sem vantar. Ef eitthvað er óljóst skaltu segja mér það.';

function route(message: string) {
  const intent = classifyTurn(message);
  return { intent, decision: routeCapability(message, intent) };
}

describe('project reconciliation from newly uploaded documents', () => {
  for (const [label, message] of [
    ['the exact live Icelandic request', G9_REQUEST],
    ['the owner clarification that names tasks too', G9_CLARIFICATION],
    ['the earlier "can you update it from its documents" turn', G9_EARLIER],
    ['the Stage C natural request (uploaded documents + create what is missing)', STAGE_C_REQUEST],
  ] as const) {
    it(`routes ${label} to the EXISTING proposal capability`, () => {
      const { decision } = route(message);
      expect(decision.target).toBe('propose_canonical_records');
      expect(decision.reconciliation).toBe(true);
      expect(decision.proposalRegister).toBe('task');
    });
  }

  it('states the full-scan contract in the live-context instruction', () => {
    const { decision } = route(G9_REQUEST);
    const prompt = renderCapabilityForPrompt(decision, 'cloud', true);
    expect(prompt).toContain('RECONCILIATION');
    expect(prompt).toContain('scan:"linked_notebooks"');
    expect(prompt).toContain('EVERY document');
    expect(prompt).toContain('coverage report');
    expect(prompt).toContain('existing TASKS only');
    expect(prompt).toContain('Never pretend a task update covers another register');
    expect(prompt).toContain('never marks a task done');
    expect(prompt).toContain('never chooses between conflicting sources');
    expect(prompt).toContain('NOT complete');
    expect(prompt).toContain('Never claim a complete project refresh');
  });

  it('does not hijack a specific row update or a document creation', () => {
    expect(route('Uppfærðu verkþátt 5 með nýjum skjölum').decision.reconciliation).toBe(
      undefined
    );
    expect(route('Búðu til skýrslu úr nýjum skjölum').decision.target).toBe(
      'create_artifact'
    );
  });

  it('a read-only question about the new documents is never routed as a write', () => {
    for (const message of [
      'Hvað hefur verið uppfært með nýjum skjölum?',
      'Hvaða nýju skjöl eru í verkefninu?',
      'What changed in the project documents?',
      'Show me the newest documents in the notebook.',
    ]) {
      const { decision } = route(message);
      expect(decision.target, message).not.toBe('propose_canonical_records');
      expect(decision.reconciliation, message).toBeUndefined();
    }
  });

  it('the follow-up obligation and narrowing apply to the settleable proposal', () => {
    const obligation = proposalFollowUpObligation('propose_canonical_records', [
      'get_project_overview',
      'list_tasks',
      'search_knowledge_base',
    ]);
    expect(obligation).toContain('propose_canonical_records');
    expect(
      proposalFollowUpObligation('propose_canonical_records', ['propose_canonical_records'])
    ).toBe('');
    const tools = [
      { function: { name: 'propose_canonical_records' } },
      { function: { name: 'create_task' } },
    ];
    expect(toolsForProposalFollowUp('propose_canonical_records', tools)).toEqual([
      { function: { name: 'propose_canonical_records' } },
    ]);
  });

  it('a reconciliation turn is bounded and its obligation promises no write', () => {
    // The follow-up loop is the ONE bounded budget (default 3 iterations, 90s).
    expect(MAX_TOOL_ITERATIONS).toBe(3);
    expect(TOOL_LOOP_TIME_BUDGET_MS).toBe(90_000);
    const obligation = proposalFollowUpObligation('propose_canonical_records', [
      'search_knowledge_base',
      'list_tasks',
    ]);
    // It asks for a PROPOSAL, never claims a canonical row was written.
    expect(obligation).toContain('propose_canonical_records');
    expect(obligation).not.toMatch(/created|updated|saved/i);
  });

  it('the controller actually appends the reconciliation obligation to the follow-up', () => {
    // A routing flag nobody reads changes nothing. This is the same source
    // assertion the other loop-obligation guards use: the string must be in the
    // prompt template, not merely computed beside it.
    const source = readFileSync(join(__dirname, '..', 'lib', 'agentController.ts'), 'utf8');
    expect(source).toContain('const reconciliationObligation =');
    expect(source).toContain('${reconciliationObligation}');
    expect(source).toContain('This is a RECONCILIATION turn');
  });

  it('an incomplete reconciliation outranks proposal-set continuity', () => {
    // Live 2026-11-09: "haltu áfram" was answered with the proposal-set
    // "show" ack and the coverage record never advanced. The reconciliation
    // continuation must be decided BEFORE decideContinuityTurn, and the
    // continuity route must be skipped while it is true.
    const source = readFileSync(join(__dirname, '..', 'lib', 'agentController.ts'), 'utf8');
    const reconciliationCheck = source.indexOf('const reconciliationContinuation =');
    const continuityDecision = source.indexOf('const continuityDecision =');
    expect(reconciliationCheck).toBeGreaterThan(-1);
    expect(continuityDecision).toBeGreaterThan(-1);
    expect(reconciliationCheck).toBeLessThan(continuityDecision);
    expect(source).toContain('!reconciliationContinuation');
    expect(source).toContain('if (effectiveProjectId && reconciliationContinuation)');
  });

  it('the app persists and renders the coverage report when the model omits it', () => {
    // Native 2026-11-09: the model answered with a short summary and did not
    // repeat the coverage counts. The app must still show the persisted facts.
    const source = readFileSync(join(__dirname, '..', 'lib', 'agentController.ts'), 'utf8');
    expect(source).toContain('composeReconciliationBody(');
    expect(source).toContain('metadata.reconciliationCoverage');
    expect(source).toContain('reconciliationCoverage,');
    expect(source).toContain('deterministicReconciliationAnswer: true');
    const card = readFileSync(
      join(__dirname, '..', 'components', 'ai', 'ReconciliationCoverageCard.tsx'),
      'utf8'
    );
    expect(card).toContain('data-testid="atlas-reconciliation-coverage"');
    const chat = readFileSync(join(__dirname, '..', 'components', 'ai', 'ChatInterface.tsx'), 'utf8');
    expect(chat).toContain('<ReconciliationCoverageCard');
    const executor = readFileSync(join(__dirname, '..', 'lib', 'toolExecutor.ts'), 'utf8');
    expect(executor).toContain('reconciliationConflicts: reconciliationRun.conflicts');
    expect(executor).toContain(
      'reconciliationRecommendations: reconciliationRun.recommendations'
    );
    expect(executor).toContain('reconciliationRun.job.proposalSetId = proposalSet.setId');
  });
});
