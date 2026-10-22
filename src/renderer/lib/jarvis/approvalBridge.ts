/**
 * The narrow seam between the ONE human-approval queue and a durable JARVIS run.
 *
 * A JARVIS action step can reach a gated tool (`publish_artifact`), which hands
 * the decision to the SAME `agent_approvals` card every other Atlas action uses.
 * That approval is its own state machine and `executionLayer`/`ApprovalCard`
 * already run it correctly. What was missing in the first v3.79.34 build was the
 * return path: the card published the document and deleted its request while the
 * run stayed `awaiting_approval` for ever.
 *
 * This module only translates a RESOLVED approval into a reconciliation request.
 * It never executes a tool, never writes a register, and never decides that an
 * action applied — the engine verifies the persisted result. A dynamic import
 * keeps the dependency one-way (engine → executor; approval path → seam).
 */

import { appLog, appWarn } from '../../store/useLogStore';
import type { JarvisApprovalOutcome } from './types';

export async function reconcileJarvisApproval(
  approvalId: string,
  outcome: JarvisApprovalOutcome
): Promise<void> {
  if (!approvalId) return;
  try {
    const { jarvisEngine } = await import('./engine');
    const handled = await jarvisEngine.reconcileApproval(approvalId, outcome);
    if (handled) {
      appLog('[Jarvis]', 'Approval reconciled with its workflow run', {
        approvalId,
        outcome: outcome.status,
      });
    }
  } catch (e) {
    // The approval itself already succeeded or was deliberately rejected; a
    // failure to update the workflow must not be reported as a failed action.
    // The heartbeat/boot reconciliation retries against persisted state.
    appWarn('[Jarvis]', 'Approval could not be reconciled with its workflow run', {
      approvalId,
      outcome: outcome.status,
      error: String(e),
    });
  }
}
