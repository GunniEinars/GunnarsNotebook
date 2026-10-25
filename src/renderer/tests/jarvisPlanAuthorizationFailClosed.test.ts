/**
 * A plan-builder call without an authorization decision fails CLOSED.
 *
 * `buildJarvisPlan` took `writesAuthorized` and treated an OMITTED value as
 * permission (`!== false`). Every production caller passes it explicitly, but a
 * future caller that forgot would plan a write-capable workflow from text nobody
 * validated — the same "omission is consent" shape the engine itself already
 * refuses for `userMessageTrusted`.
 *
 * These tests pin the fail-closed default and verify the real callers still pass
 * the validated decision.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildJarvisPlan } from '../lib/jarvis/plan';
import { splitInstructionAndContent } from '../lib/jarvis/instructionBoundary';
import { jarvisWriteAuthority } from '../lib/jarvis/writeInstructionLead';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const PROJECT_ID = 'p-plan-fail-closed';
const MESSAGE = 'JARVIS: búðu til verkefni sem heitir "Steypa".';

function planWith(writesAuthorized: boolean | undefined) {
  const boundary = splitInstructionAndContent(MESSAGE);
  return buildJarvisPlan({
    input: {
      userMessage: MESSAGE,
      goal: boundary.instruction,
      userMessageTrusted: true,
      conversationId: 'plan-fail-closed',
      projectId: PROJECT_ID,
      ...(writesAuthorized === undefined ? {} : { writesAuthorized }),
    },
    intent: classifyTurn(boundary.instruction),
    sources: [],
  });
}

describe('buildJarvisPlan — omission is not consent', () => {
  it('plans NO action step when writesAuthorized is omitted', () => {
    expect(jarvisWriteAuthority(MESSAGE).writesAllowed).toBe(true);
    const plan = planWith(undefined);
    expect(plan.steps.some((step) => step.kind === 'action')).toBe(false);
  });

  it('plans NO action step when writesAuthorized is false', () => {
    const plan = planWith(false);
    expect(plan.steps.some((step) => step.kind === 'action')).toBe(false);
  });

  it('positive control: an explicit true still plans the controlled write', () => {
    const plan = planWith(true);
    const action = plan.steps.find((step) => step.kind === 'action');
    expect(action?.actionTool).toBe('create_task');
    expect(action?.actionArgs?.projectId).toBe(PROJECT_ID);
  });
});

describe('buildJarvisPlan callers pass the validated decision explicitly', () => {
  it('the engine passes its own validated writesAuthorized into the plan builder', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'jarvis', 'engine.ts'),
      'utf8'
    );
    expect(source).toContain('writesAuthorized,');
    expect(source).toContain('input.writesAuthorized === true');
  });

  it('the tool bridge and chat entry pass their authority decision explicitly', () => {
    const index = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'jarvis', 'index.ts'),
      'utf8'
    );
    expect(index).toContain('writesAuthorized: authority.writesAuthorized');
    const controller = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'),
      'utf8'
    );
    expect(controller).toContain('writesAuthorized: jarvisWriteAuthority(trustedUserText).writesAllowed');
  });
});
