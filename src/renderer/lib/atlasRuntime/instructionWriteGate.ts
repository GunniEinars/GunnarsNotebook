/**
 * The ONE write decision derived from the instruction/content boundary.
 *
 * `jarvis/instructionBoundary.ts` splits one user message into the operator's
 * INSTRUCTION and pasted/quoted CONTENT, and says whether that split is
 * trustworthy enough to authorise a write (`reliable` + `writesAllowed`).
 *
 * Until this module existed, only the JARVIS workflow path consumed that answer.
 * The ordinary Atlas chat path read `boundary.instruction` and then resolved its
 * mutation grants, write envelope and turn mutation policy from the same text —
 * so a long, structurally ambiguous message whose boundary explicitly denied
 * writes could still authorise one. That was the last confirmed HIGH of the
 * 96aeb152 verification.
 *
 * This module is the shared carrier for that one answer. It is deliberately
 * pure and tiny: the caller computes the gate ONCE from the boundary the
 * application already established, then passes it through `gateWriteGrants`,
 * `gateWriteEnvelope` and `gateTurnMutationPolicy` at every ordinary-chat
 * mutation path. There is no second classifier and no second interpretation of
 * the boundary.
 *
 * NOT a proof of operator intent. The boundary is a deterministic content
 * heuristic; this gate is what makes the application's OWN conservative refusal
 * binding downstream. When it denies, the turn is read-only.
 */

import type { ResolvedWriteGrant } from './mutationAuthority';
import type { TurnMutationPolicy } from './turnPolicy';
import type { WriteAuthorityEnvelope } from './writeEnvelope';

/** The minimum the gate needs from `JarvisInstructionBoundary`. */
export interface InstructionBoundaryView {
  instruction: string;
  reliable: boolean;
  writesAllowed: boolean;
  reason: string;
}

export interface TurnWriteGate {
  /** True only when the boundary explicitly authorised writes. */
  writesAllowed: boolean;
  /** Why the gate is open or closed, for the app log and refusal copy. */
  reason: string;
}

export const INSTRUCTION_WRITE_DENIED_DETAIL =
  'This message could not be reliably separated into an instruction and pasted content, ' +
  'so no change was authorised from it. Nothing was changed.';

/** The gate for a turn whose boundary is not the ordinary trusted case. */
export function deniedWriteGate(reason: string): TurnWriteGate {
  return { writesAllowed: false, reason };
}

/**
 * Decide from the boundary ALONE. An absent instruction, an untrusted split, or
 * an explicit write refusal all close the gate; only `reliable === true` AND
 * `writesAllowed === true` open it.
 */
export function instructionWriteGate(
  boundary: Pick<InstructionBoundaryView, 'instruction' | 'reliable' | 'writesAllowed' | 'reason'>
): TurnWriteGate {
  if (!String(boundary?.instruction ?? '').trim()) {
    return deniedWriteGate('the message carries no authoritative instruction');
  }
  if (boundary.reliable !== true || boundary.writesAllowed !== true) {
    return deniedWriteGate(
      boundary.reason ||
        'the instruction and pasted content could not be reliably separated, so writes were not authorised'
    );
  }
  return {
    writesAllowed: true,
    reason: 'the instruction/content boundary authorised writes',
  };
}

/** No grant survives a closed gate. */
export function gateWriteGrants(
  grants: readonly ResolvedWriteGrant[],
  gate: TurnWriteGate
): ResolvedWriteGrant[] {
  return gate.writesAllowed ? [...grants] : [];
}

/**
 * A closed gate turns the envelope into an explicit no-write result, exactly the
 * shape `applyProvenanceToWriteEnvelope` produces for a legacy caller. `noWrite`
 * is checked before every other rule in `checkWriteAuthority`, including
 * `unrestricted`.
 */
export function gateWriteEnvelope(
  envelope: WriteAuthorityEnvelope,
  gate: TurnWriteGate
): WriteAuthorityEnvelope {
  if (gate.writesAllowed) return envelope;
  return { ...envelope, unrestricted: false, noWrite: true };
}

/**
 * A closed gate refuses project-scoped writes on this turn. The legacy
 * `untrusted-provenance` policy is preserved as-is so its own refusal copy is
 * unchanged; every other policy becomes an `instruction-boundary` refusal.
 */
export function gateTurnMutationPolicy(
  policy: TurnMutationPolicy,
  gate: TurnWriteGate
): TurnMutationPolicy {
  if (gate.writesAllowed) return policy;
  if (policy.reason === 'untrusted-provenance') return policy;
  return {
    projectWritesAllowed: false,
    reason: 'instruction-boundary',
    detail: INSTRUCTION_WRITE_DENIED_DETAIL,
  };
}
