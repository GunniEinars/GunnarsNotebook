/**
 * The authority decision for a MODEL-originated `start_jarvis_workflow` call.
 *
 * A model may ask for a workflow; it may not create the authority for one. All
 * of this is derived from the AUTHORITATIVE user message and the
 * application-resolved project context:
 *
 *   • the turn must carry a validated, immutable full-message authority grant
 *     minted by the interactive controller (`issueJarvisTurnAuthority`);
 *   • the user's own INSTRUCTION must carry an explicit JARVIS marker;
 *   • a model-supplied goal may not ADD a write intention;
 *   • a model-supplied project may not conflict with the resolved project, and
 *     may never create a project scope on its own;
 *   • offline/local selection is decided from the user's words only.
 *
 * v3.79.37 — the grant is REQUIRED. Before it existed this function re-derived
 * authority from whatever text the caller supplied, so a narrowed instruction
 * could promote `writesAuthorized: false` (computed from the full message) to
 * `true`. A missing grant now fails closed; a supplied message that differs from
 * the grant's full message is refused rather than trusted.
 *
 * Pure: no IPC, no engine, no model call. The engine re-checks the same facts
 * when it builds and resumes the run.
 */

import { splitInstructionAndContent } from './instructionBoundary';
import { describeJarvisRequest, isJarvisWorkflowRequest, resolveRequestedWorkerRuntime } from './plan';
import { isJarvisTurnAuthority } from './turnAuthority';
import { jarvisWriteAuthority } from './writeInstructionLead';
import type { JarvisWorkerRuntime } from './types';

export interface JarvisToolAuthorityInput {
  goal: unknown;
  projectId: unknown;
  workerRuntime: unknown;
  offline: unknown;
  /**
   * The immutable authority decision issued by the operator's own turn. REQUIRED:
   * its absence means no trustworthy full-message provenance exists.
   */
  turnAuthority: unknown;
  /**
   * The user's own message for this turn. Optional; when supplied it must be
   * byte-identical to the grant's full message (a narrowed instruction is
   * refused, never trusted).
   */
  userMessage?: string;
  /**
   * Retained from the earlier contract as an explicit statement that the caller
   * holds the operator's message. `false` always refuses; it can never replace
   * the grant.
   */
  userMessageTrusted?: boolean;
  /** The project the application already resolved for this turn. */
  contextProjectId?: string;
}

export type JarvisToolAuthority =
  | {
      ok: true;
      userMessage: string;
      goal: string;
      instructionText: string;
      writesAuthorized: boolean;
      projectId?: string;
      workerRuntime?: JarvisWorkerRuntime;
    }
  | { ok: false; reason: string };

const NOT_APPLIED = 'Nothing was started and nothing was changed.';

export function authorizeJarvisToolStart(input: JarvisToolAuthorityInput): JarvisToolAuthority {
  const goal = String(input.goal ?? '').trim();
  if (input.userMessageTrusted === false || !isJarvisTurnAuthority(input.turnAuthority)) {
    return {
      ok: false,
      reason:
        'The workflow request could not be tied to the operator’s own full message, so none was started. ' +
        NOT_APPLIED,
    };
  }
  const grant = input.turnAuthority;
  const userMessage = grant.fullUserMessage;
  const supplied = String(input.userMessage ?? '').trim();
  // A shortened instruction (or any other text) must not stand in for the full
  // operator message. Equality, not containment: the whole turn is authority.
  if (supplied && supplied !== userMessage.trim()) {
    return {
      ok: false,
      reason:
        'The workflow request supplied text that is not the operator’s full message, so none was started. ' +
        NOT_APPLIED,
    };
  }
  const boundary = splitInstructionAndContent(userMessage);
  // FINAL H2 — ONE bounded write decision, shared with the planner and the
  // engine. A directive that is not the lead of the operator instruction cannot
  // turn a model-originated start into a write workflow. The grant and this
  // recomputation can only agree or narrow — never widen.
  const writeDecision = jarvisWriteAuthority(userMessage);
  const writesAuthorized = grant.writesAuthorized === true && writeDecision.writesAllowed;

  // The directive must be in the INSTRUCTION half; a marker inside pasted
  // material is content, not an operator request.
  if (!isJarvisWorkflowRequest(boundary.instruction) || grant.jarvisRequested !== true) {
    return {
      ok: false,
      reason: `The user did not ask for a JARVIS workflow, so none was started. ${NOT_APPLIED}`,
    };
  }
  if (!goal) {
    return { ok: false, reason: `A JARVIS workflow needs a goal. ${NOT_APPLIED}` };
  }

  // A model-supplied goal may describe the work; it may not add an action.
  // Only the INSTRUCTION half of the user's message is authority.
  const userShape = describeJarvisRequest(boundary.instruction);
  const modelShape = describeJarvisRequest(goal);
  const userOps = writesAuthorized ? userShape.documentOps : [];
  const userTask = writesAuthorized && userShape.wantsTaskCreate;
  const addedOps = modelShape.documentOps.filter((op) => !userOps.includes(op));
  if (addedOps.length > 0 || (modelShape.wantsTaskCreate && !userTask)) {
    return {
      ok: false,
      reason: `The workflow request added an action the user did not ask for, so it was refused. ${NOT_APPLIED}`,
    };
  }

  // The project is the app-resolved context. A model-supplied id may only agree
  // with it; it never establishes a new data scope.
  const trustedProjectId = String(input.contextProjectId ?? '').trim();
  const modelProjectId = String(input.projectId ?? '').trim();
  if (modelProjectId && trustedProjectId && modelProjectId !== trustedProjectId) {
    return {
      ok: false,
      reason: `The workflow named a different project than the app-resolved context, so it was refused. ${NOT_APPLIED}`,
    };
  }

  const selection = resolveRequestedWorkerRuntime(boundary.instruction, input.workerRuntime, input.offline);
  if (selection.error) {
    return { ok: false, reason: selection.error };
  }

  return {
    ok: true,
    userMessage,
    goal,
    instructionText: boundary.instruction,
    writesAuthorized,
    ...(trustedProjectId ? { projectId: trustedProjectId } : {}),
    ...(selection.runtime ? { workerRuntime: selection.runtime } : {}),
  };
}
