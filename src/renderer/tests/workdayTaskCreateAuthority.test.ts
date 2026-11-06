/**
 * The natural project-page task request must authorise `create_task`.
 *
 * Live workday acceptance reproduced the defect: on a project page, the user
 * asked "Búðu til verkþátt í þessu verkefni sem heitir …". `classifyTurn` saw
 * both `verkþátt` (task) and `verkefni` (project), `intent.registers` is built
 * in REGISTERS order, and `firstOf` returned `project` — so the write basis
 * reported a PROJECT create, no task grant was issued, and the ONE executor
 * refused `create_task` with NO_MATCHING_GRANT. The task was never created.
 *
 * The write object is the noun the user wrote first, not the first register in
 * the vocabulary's array order.
 */

import { describe, it, expect } from 'vitest';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

function resolve(message: string) {
  const candidates = findExplicitWriteCandidates(message);
  const grants = resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: candidates,
    establishedProjectContext: { projectId: PROJECT },
    entityResolution: [],
  });
  return { candidates, grants };
}

describe('task creation on a project-page conversation', () => {
  it('authorises create_task when the project is named as "í þessu verkefni"', () => {
    const { candidates, grants } = resolve(
      'Búðu til verkþátt í þessu verkefni sem heitir "Skoða brunahólfun með Arkís", ábyrgð Anna Jónsdóttir, skiladagur 2026-11-15.'
    );

    expect(candidates).toHaveLength(1);
    expect(candidates[0].actionFamily).toBe('create');
    expect(candidates[0].register).toBe('task');
    expect(grants.map((g) => `${g.operation}:${g.family}`)).toEqual(['create:task']);
  });

  it('authorises create_task when the project is named explicitly', () => {
    const { candidates, grants } = resolve(
      'Búðu til verkþátt í Norðurljós — Aðalbygging sem heitir "Skoða brunahólfun", ábyrgð Anna Jónsdóttir.'
    );

    expect(candidates[0].register).toBe('task');
    expect(grants.map((g) => g.family)).toEqual(['task']);
  });

  it('authorises create_task with no project words at all', () => {
    const { candidates, grants } = resolve('Búðu til verkþátt sem heitir "Skoða brunahólfun".');

    expect(candidates[0].register).toBe('task');
    expect(grants.map((g) => g.family)).toEqual(['task']);
  });

  it('still classifies a genuine project creation as a project, and authorises exactly it', () => {
    const { candidates, grants } = resolve('Búðu til verkefni sem heitir "Nýtt verkefni".');

    expect(candidates[0].register).toBe('project');
    // The new-project workflow starts with one project CREATE grant (single-use);
    // it must never be a task grant.
    expect(grants.map((g) => `${g.operation}:${g.family}`)).toEqual(['create:project']);
  });

  it('does not turn an RFI creation into a task because a project is also mentioned', () => {
    const { candidates, grants } = resolve('Búðu til RFI-500 í þessu verkefni um burðarvegg.');

    expect(candidates[0].register).toBe('rfi');
    expect(grants.map((g) => g.family)).toEqual(['rfi']);
  });
});
