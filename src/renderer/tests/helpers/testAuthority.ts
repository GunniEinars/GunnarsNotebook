/**
 * v3.79.23 checkpoint 2b-1 — a narrowly scoped, test-only mutation authority.
 *
 * The mutation-authority gate refuses any write without a trusted authority, so
 * a test that exercises a HANDLER below the authorization boundary (resolution,
 * envelope scope, lifecycle, provenance, read-back) must present one. This
 * helper is DELIBERATELY not a universal all-tools bypass: the caller must name
 * the exact tools the test uses, mirroring how a real non-chat subsystem
 * declares its own bounded scope.
 *
 * It must never be used to make a SECURITY test pass — the mutation-authority
 * tests themselves use a chat authority (empty grants) or a forged authority,
 * never this helper.
 */
import { createSystemAuthority, type TurnMutationAuthority } from '../../lib/atlasRuntime/mutationAuthority';

/** A bounded dev-seed authority for a handler test's declared tool list. */
export function testAuthority(tools: string[], projectId?: string): TurnMutationAuthority {
  if (!tools || tools.length === 0) {
    throw new Error('testAuthority requires at least one tool name');
  }
  return createSystemAuthority({ subsystem: 'dev-seed', projectId, tools });
}
