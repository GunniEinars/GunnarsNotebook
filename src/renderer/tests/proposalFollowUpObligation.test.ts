/**
 * A proposal turn must actually propose (2026-11-07).
 *
 * Measured live on the configured DeepSeek route: the task-plan turn ran three
 * document searches, the follow-up returned the raw search blocks, and
 * `propose_canonical_records` was never called. The user asked for tasks and got
 * a document dump; "Búðu þau til" then had no proposal set to apply.
 *
 * This is the proposal twin of the existing document obligation: the router
 * settled that the turn is a PLAN, so the follow-up restates that the plan is
 * still owed. It grants nothing.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { proposalFollowUpObligation, toolsForProposalFollowUp } from '../lib/atlasRuntime/toolLoop';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { routeCapability } from '../lib/atlasRuntime/capability';

const REPO = join(__dirname, '..', '..', '..');

describe('the live task-plan request is a proposal', () => {
  it('classifies the measured request as a task proposal', () => {
    const message =
      'Gerðu mér hagnýta verkefnaáætlun fyrir þetta verkefni: verkþættir, tillögur að eigendum, ' +
      'háðir, dagsetningar þar sem skjölin styðja það, áhættur, upplýsingar sem vantar og ákvörðunarpunktar. ' +
      'Sýndu mér áætlunina fyrst. Ekki búa til neitt strax.';
    const intent = classifyTurn(message);
    expect(intent.proposal).toBe(true);
    expect(intent.proposalRegister).toBe('task');
    expect(routeCapability(message, intent).target).toBe('propose_canonical_records');
  });
});

describe('proposal follow-up obligation', () => {
  it('demands the proposal after a grounding read', () => {
    const text = proposalFollowUpObligation('propose_canonical_records', [
      'search_knowledge_base',
      'get_project_overview',
    ]);
    expect(text).toContain('propose_canonical_records');
    expect(text).toContain('NOT been proposed');
    expect(text).not.toContain('brief summary');
  });

  it('stays silent once the proposal tool ran', () => {
    expect(
      proposalFollowUpObligation('propose_canonical_records', [
        'search_knowledge_base',
        'propose_canonical_records',
      ]),
    ).toBe('');
  });

  it('does not affect any other capability', () => {
    expect(proposalFollowUpObligation('answer_in_chat', ['list_tasks'])).toBe('');
    expect(proposalFollowUpObligation('create_artifact', ['search_knowledge_base'])).toBe('');
    expect(proposalFollowUpObligation(undefined, [])).toBe('');
  });

  it('is wired into the ONE production follow-up prompt', () => {
    const source = readFileSync(join(REPO, 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');
    expect(source).toContain('proposalFollowUpObligation');
    expect(source).toContain('${outstandingProposalObligation}');
  });
});

describe('proposal follow-up tool narrowing', () => {
  const tools = [
    { type: 'function', function: { name: 'search_knowledge_base' } },
    { type: 'function', function: { name: 'propose_canonical_records' } },
    { type: 'function', function: { name: 'create_task' } },
  ];

  it('offers ONLY the proposal tool on a plan turn', () => {
    const narrowed = toolsForProposalFollowUp('propose_canonical_records', tools);
    expect(narrowed.map((t) => t.function.name)).toEqual(['propose_canonical_records']);
  });

  it('leaves every other turn untouched', () => {
    expect(toolsForProposalFollowUp('answer_in_chat', tools)).toEqual(tools);
    expect(toolsForProposalFollowUp(undefined, tools)).toEqual(tools);
  });

  it('falls back rather than starving if the schema is absent', () => {
    expect(toolsForProposalFollowUp('propose_canonical_records', tools.slice(0, 1))).toEqual(tools.slice(0, 1));
  });
});
