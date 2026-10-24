/**
 * The authority decision for a MODEL-originated `start_jarvis_workflow` call.
 *
 * A model may ask for a workflow; it may not create the authority for one. All
 * of this is derived from the AUTHORITATIVE user message and the
 * application-resolved project context:
 *
 *   • the user's own turn must carry an explicit JARVIS marker;
 *   • a model-supplied goal may not ADD a write intention;
 *   • a model-supplied project may not conflict with the resolved project, and
 *     may never create a project scope on its own;
 *   • offline/local selection is decided from the user's words only.
 *
 * Pure: no IPC, no engine, no model call. The engine re-checks the same facts
 * when it builds and resumes the run.
 */

import { splitInstructionAndContent } from './instructionBoundary';
import { describeJarvisRequest, isJarvisWorkflowRequest, resolveRequestedWorkerRuntime } from './plan';
import { jarvisWriteAuthority } from './writeInstructionLead';
import type { JarvisWorkerRuntime } from './types';

export interface JarvisToolAuthorityInput {
  goal: unknown;
  projectId: unknown;
  workerRuntime: unknown;
  offline: unknown;
  /** The user's own message for this turn. */
  userMessage: string;
  /**
   * True only when the caller holds the operator's actual message, not a
   * concatenated Notebook prompt. Absent/false fails closed: a model-originated
   * workflow start cannot be authorised from composed source text.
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
  const userMessage = String(input.userMessage ?? '').trim();
  // LEGACY / COMPOSED PROMPT: refuse before looking for a marker. A document
  // body can contain "JARVIS: …" and any delimiter, so the only safe answer is
  // that this caller cannot establish the operator asked for a workflow.
  if (input.userMessageTrusted !== true) {
    return {
      ok: false,
      reason:
        'The workflow request could not be tied to the operator’s own message (only a composed prompt was available), so none was started. ' +
        NOT_APPLIED,
    };
  }
  const boundary = splitInstructionAndContent(userMessage);
  // FINAL H2 — ONE bounded write decision, shared with the planner and the
  // engine. A directive that is not the lead of the operator instruction cannot
  // turn a model-originated start into a write workflow.
  const writeDecision = jarvisWriteAuthority(userMessage);

  if (!isJarvisWorkflowRequest(userMessage)) {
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
  const userOps = writeDecision.writesAllowed ? userShape.documentOps : [];
  const userTask = writeDecision.writesAllowed && userShape.wantsTaskCreate;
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
    writesAuthorized: writeDecision.writesAllowed,
    ...(trustedProjectId ? { projectId: trustedProjectId } : {}),
    ...(selection.runtime ? { workerRuntime: selection.runtime } : {}),
  };
}
