/**
 * useAgentNotifications — React hook that bridges agent eventBus events to toast notifications.
 *
 * Mount this once inside AutonomousAgentPanel (which is inside ToastProvider).
 * It subscribes to agent events and surfaces user-visible toasts.
 */

import { useEffect } from 'react';
import { useToast } from '../../components/ui/toast';
import { eventBus } from '../eventBus';

export function useAgentNotifications(): void {
  const toast = useToast();

  useEffect(() => {
    // Significant autonomous actions (create_task, create_event, etc.)
    const unsubAction = eventBus.on('agent:notification', (event) => {
      const { title, message } = event.data as { title: string; message: string };
      toast.info(title || 'Autonomous Agent', message);
    });

    // Approval requests — alert the user to review in the panel
    const unsubApproval = eventBus.on('agent:approval_required', (event) => {
      const req = event.data?.approvalRequest;
      if (req) {
        toast.warning(
          'Agent approval needed',
          `"${req.toolName.replace(/_/g, ' ')}" requires your approval — expand the Autonomous Agent panel.`
        );
      }
    });

    // Error conditions — skip silently for: rate limits, duplicates (skipped), approvals
    const unsubError = eventBus.on('agent:autonomous_action', (event) => {
      const result = event.data?.result;
      if (result && !result.success
        && !result.metadata?.requiresApproval
        && !result.metadata?.skipped
      ) {
        if (result.content && !result.content.includes('Rate limited')) {
          toast.error('Agent action failed', result.content.substring(0, 120));
        }
      }
    });

    return () => {
      unsubAction();
      unsubApproval();
      unsubError();
    };
  }, [toast]);
}
