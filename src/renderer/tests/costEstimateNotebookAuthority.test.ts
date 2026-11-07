/**
 * Cost estimate -> Notebook chat authority (2026-11-07).
 *
 * The acceptance found an advertised, implemented tool with no grant family:
 * `save_cost_estimate_to_notebook` is a single-record write, but
 * `resolveChatMutationAuthority` issued nothing for "Vistaðu kostnaðaráætlunina
 * … í verkefnasafnið", so the ONE executor refused it with NO_MATCHING_GRANT.
 * The application could save only by bypassing the assistant.
 *
 * The grant is bounded exactly like every other chat write:
 *   • the app must have resolved ONE cost estimate from the user's own words;
 *   • that estimate must belong to the project the turn is bound to;
 *   • the grant is single-use and bound to that exact estimate id;
 *   • a different estimate, an unresolved title or another project is refused.
 */
import { describe, it, expect } from 'vitest';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import {
  authorizeMutation,
  createChatMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const OTHER_PROJECT = '22222222-2222-4222-8222-222222222222';
const ESTIMATE = '33333333-3333-4333-8333-333333333333';
const OTHER_ESTIMATE = '44444444-4444-4444-8444-444444444444';
const TITLE = 'Synthetic Cost Estimate - Fjord Community Centre';
const MESSAGE = `Vistaðu kostnaðaráætlunina "${TITLE}" í verkefnasafnið (Notebook) fyrir þetta verkefni.`;

const entity = (overrides: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: TITLE,
  register: 'costEstimate',
  id: ESTIMATE,
  label: TITLE,
  projectId: PROJECT,
  via: 'title',
  ...overrides,
});

function grantsFor(entities: ResolvedEntity[], message = MESSAGE) {
  return resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    entityResolution: entities,
    establishedProjectContext: { projectId: PROJECT },
  });
}

function call(entities: ResolvedEntity[], args: Record<string, unknown>) {
  const authority = createChatMutationAuthority({
    projectBinding: PROJECT,
    grants: grantsFor(entities),
  });
  return authorizeMutation(
    { name: 'save_cost_estimate_to_notebook', args },
    { mutationAuthority: authority, projectId: PROJECT },
  );
}

describe('cost estimate save-to-notebook authority', () => {
  it('issues ONE grant bound to the resolved estimate', () => {
    const grants = grantsFor([entity()]);
    expect(grants).toHaveLength(1);
    expect(grants[0].family).toBe('save_cost_estimate_to_notebook');
    expect(grants[0].register).toBe('costEstimate');
    expect(grants[0].operation).toBe('create');
    expect(grants[0].cardinality).toBe('single');
    expect(grants[0].exactTargetId).toBe(ESTIMATE);
  });

  it('authorises that estimate and refuses a different one', () => {
    expect(call([entity()], { id: ESTIMATE }).allowed).toBe(true);
    expect(call([entity()], { id: OTHER_ESTIMATE }).allowed).toBe(false);
  });

  it('refuses when the user named no resolvable estimate', () => {
    expect(grantsFor([])).toHaveLength(0);
  });

  it('refuses an estimate that belongs to another project', () => {
    expect(grantsFor([entity({ projectId: OTHER_PROJECT })])).toHaveLength(0);
  });

  it('is not issued for an ordinary question about the estimate', () => {
    const question = `Hver er heildarkostnaður kostnaðaráætlunarinnar "${TITLE}"?`;
    expect(grantsFor([entity()], question)).toHaveLength(0);
  });
});
