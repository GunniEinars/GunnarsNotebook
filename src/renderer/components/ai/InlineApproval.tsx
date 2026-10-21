/**
 * The ONE inline approval surface.
 *
 * A chat message that carries `metadata.approvalId` renders the SAME
 * `ApprovalCard` the dashboard uses. It resolves through
 * `useAutonomousAgentStore` live, so approving here, on the dashboard, from the
 * global chat or from Notebook Atlas are the same request: once it is gone
 * (approved or rejected anywhere) every card disappears.
 *
 * Extracted from ChatInterface when Notebook Atlas was found not to render the
 * card at all; the fix must not become a second copy of a safety surface.
 */
import { ApprovalCard } from './ApprovalCard';
import { useAutonomousAgentStore } from '../../store/useAutonomousAgentStore';

export function InlineApproval({ approvalId }: { approvalId: string }) {
  const request = useAutonomousAgentStore((s) => s.pendingApprovals.find((r) => r.id === approvalId));
  if (!request) return null;
  return (
    <div className="mt-3">
      <ApprovalCard request={request} />
    </div>
  );
}
