/**
 * FINAL H2 — explicit write intent at the first instruction clause.
 *
 * The instruction/content boundary decides WHICH text is the operator's
 * instruction. It deliberately does not decide whether that instruction may
 * WRITE: a trusted message can contain the operator's own words followed by a
 * clause whose provenance is uncertain ("Hvað er klukkan? JARVIS: búðu til
 * verkþátt"). A JARVIS workflow is a supervised, potentially write-capable run,
 * so it needs a second, narrower condition:
 *
 *   • the directive must be at the START of the authoritative instruction half;
 *   • it must express a direct requested mutation (a task or document action);
 *   • the instruction/content split must be reliable enough for writes.
 *
 * The planner and the engine both call THIS function. There is no second copy
 * of the rule and no search of the complete message for a mutation keyword: a
 * later embedded `JARVIS:` is never a new operator command.
 *
 * This is a deterministic structural boundary, NOT a proof of operator intent.
 * When the text cannot be separated, or the directive is not the lead, writes
 * fail closed; the message may still be answered as ordinary read-only chat.
 */

import {
  firstJarvisDirectiveIndex,
  splitInstructionAndContent,
} from './instructionBoundary';
import { describeJarvisRequest } from './plan';

export interface JarvisWriteAuthorityDecision {
  writesAllowed: boolean;
  directiveAtLead: boolean;
  reason: string;
}

const DENIED_NO_INSTRUCTION: JarvisWriteAuthorityDecision = {
  writesAllowed: false,
  directiveAtLead: false,
  reason: 'the message carries no authoritative operator instruction',
};

const DENIED_UNRELIABLE: JarvisWriteAuthorityDecision = {
  writesAllowed: false,
  directiveAtLead: false,
  reason:
    'the instruction and pasted content could not be reliably separated, so no write was authorised',
};

/**
 * The first instruction clause after the directive. A later sentence is not the
 * LEAD even when it sits in the same instruction half: "JARVIS: summarise this.
 * JARVIS: create a task." must not borrow authority from the first directive.
 * Deliberately conservative: a period inside an abbreviation shortens the
 * clause, which can only remove write authority, never add it.
 */
function leadClause(instruction: string): string {
  const end = instruction.search(/[.!?\n\r]/);
  return (end < 0 ? instruction : instruction.slice(0, end)).trim();
}

/**
 * May a JARVIS workflow derived from this message plan or execute a write?
 *
 * `false` is the safe answer for every ambiguous shape. A read-only workflow is
 * still possible when the directive is not at the lead; only the write is
 * withheld (the caller passes this result as `writesAuthorized`).
 */
export function jarvisWriteAuthority(message: string): JarvisWriteAuthorityDecision {
  const boundary = splitInstructionAndContent(message);
  const instruction = boundary.instruction.trim();
  if (!instruction) return DENIED_NO_INSTRUCTION;
  if (!boundary.reliable || !boundary.writesAllowed) return DENIED_UNRELIABLE;

  const leadIndex = firstJarvisDirectiveIndex(instruction);
  const directiveAtLead = leadIndex === 0;
  if (!directiveAtLead) {
    return {
      writesAllowed: false,
      directiveAtLead: false,
      reason:
        'the JARVIS directive is not at the start of the operator instruction, so it was treated as content and no write was authorised',
    };
  }

  const shape = describeJarvisRequest(leadClause(instruction));
  const requestedMutation = shape.wantsTaskCreate || shape.documentOps.length > 0;
  if (!requestedMutation) {
    return {
      writesAllowed: false,
      directiveAtLead: true,
      reason: 'the operator instruction does not request a mutation',
    };
  }
  return {
    writesAllowed: true,
    directiveAtLead: true,
    reason: 'the operator instruction begins with an explicit JARVIS write request',
  };
}
