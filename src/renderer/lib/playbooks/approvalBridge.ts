/**
 * One-way notification from the ONE durable approval path into the Playbook
 * engine (v3.79.36 corrective).
 *
 * A Playbook tool step that needs the shared `ApprovalCard` pauses with status
 * `paused` and records `(approvalId -> executionId, stepId)`. When the card
 * applies the action, `executeApprovedAction` notifies this bridge; the engine
 * verifies that the execution is STILL paused, that the completed step is the
 * one it recorded, and then continues AFTER that step.
 *
 * This is notification only. The engine never executes the approved action:
 * `executeApprovedAction` did that through the one executor, and the executor's
 * one-shot `HumanApprovalGrant` is the execution boundary. A duplicate callback,
 * a cancelled execution, a rejection or a restart finds no valid continuation
 * and performs no write.
 *
 * Kept dependency-free (apart from types) so `executionLayer` can import it
 * without creating an engine/executor cycle.
 */

export interface PlaybookApprovalOutcome {
  status: 'applied' | 'rejected';
  content?: string;
  metadata?: Record<string, unknown>;
  reason?: string;
}

type PlaybookApprovalHandler = (approvalId: string, outcome: PlaybookApprovalOutcome) => void;
type PlaybookApprovalValidator = (approvalId: string) => boolean;

let handler: PlaybookApprovalHandler | null = null;
let validator: PlaybookApprovalValidator | null = null;

export function setPlaybookApprovalHandler(next: PlaybookApprovalHandler | null): void {
  handler = next;
}

/**
 * Registered by the engine. It answers "is this approval still the live pause
 * of a Playbook run?" — the execution boundary's check against a stale card
 * that survived a cancellation, a rejection, a restart or a consumed approval.
 * A validator that is absent or throws cannot prove liveness, so it reads as
 * NOT live and the write is refused.
 */
export function setPlaybookApprovalValidator(next: PlaybookApprovalValidator | null): void {
  validator = next;
}

export function isPlaybookApprovalLive(approvalId: string): boolean {
  if (!approvalId || !validator) return false;
  try {
    return validator(approvalId) === true;
  } catch {
    return false;
  }
}

export function notifyPlaybookApproval(
  approvalId: string,
  outcome: PlaybookApprovalOutcome,
): void {
  if (!handler) return;
  try {
    handler(approvalId, outcome);
  } catch (error) {
    // Observability must never break the approval execution that just landed.
    console.warn('[PlaybookApprovalBridge] Handler failed', error);
  }
}
