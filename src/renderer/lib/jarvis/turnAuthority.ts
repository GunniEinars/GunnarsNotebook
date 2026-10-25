/**
 * v3.79.37 — the immutable turn-authority decision for a JARVIS tool start.
 *
 * The independent preflight demonstrated a trust-contract gap: a trusted message
 * whose FULL text fails the write-authority boundary
 *
 *     JARVIS: create a task
 *
 *     <a long pasted section>
 *
 * yields `writesAllowed: false` for the full text, but the NARROWED instruction
 * (`JARVIS: create a task`) passes the same check on its own. The controller used
 * to hand only that narrowed instruction to the tool bridge, which re-derived
 * write authority from it and could promote `false` to `true`.
 *
 * The fix is structural, not a stronger heuristic:
 *
 *   • the turn's authority is computed ONCE, from the FULL operator message;
 *   • it is frozen and branded in a module-private WeakSet, exactly like the
 *     human-approval grant, so a tool argument (or any other value on the wire)
 *     cannot forge one;
 *   • `authorizeJarvisToolStart` accepts ONLY a validated grant, and a supplied
 *     message must be byte-identical to the grant's full message;
 *   • the engine recomputes from the same full message and can only narrow.
 *
 * No cryptography, no DPAPI, no persistence: the grant lives for one turn.
 */

import { splitInstructionAndContent } from './instructionBoundary';
import { isJarvisWorkflowRequest } from './plan';
import { jarvisWriteAuthority } from './writeInstructionLead';

export interface JarvisTurnAuthority {
  /** The operator's FULL message for this turn. Never a narrowed instruction. */
  readonly fullUserMessage: string;
  /** The instruction half derived from that full message. */
  readonly instruction: string;
  /** Computed from the FULL message by the one write-authority rule. */
  readonly writesAuthorized: boolean;
  /** True only when the INSTRUCTION half carries the workflow directive. */
  readonly jarvisRequested: boolean;
}

const issued = new WeakSet<object>();

/**
 * Compute and brand the authority for one trusted turn. The ONLY caller is the
 * interactive chat controller, which holds the operator's actual message. A
 * composed Notebook prompt must never be passed here.
 */
export function issueJarvisTurnAuthority(fullUserMessage: unknown): JarvisTurnAuthority {
  const message = String(fullUserMessage ?? '');
  const boundary = splitInstructionAndContent(message);
  const grant: JarvisTurnAuthority = Object.freeze({
    fullUserMessage: message,
    instruction: boundary.instruction,
    writesAuthorized: jarvisWriteAuthority(message).writesAllowed,
    // The directive must be in the INSTRUCTION half: a `JARVIS:` buried in
    // pasted material is content, not an operator request.
    jarvisRequested: isJarvisWorkflowRequest(boundary.instruction),
  });
  issued.add(grant);
  return grant;
}

/** Only an object minted by `issueJarvisTurnAuthority` is authority. */
export function isJarvisTurnAuthority(value: unknown): value is JarvisTurnAuthority {
  return typeof value === 'object' && value !== null && issued.has(value as object);
}
