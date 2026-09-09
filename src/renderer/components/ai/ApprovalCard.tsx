/**
 * One pending approval — approve / reject / edit-then-approve.
 *
 * Extracted out of AutonomousAgentPanel's inlined `.map()`, where the state
 * (which request is being edited, its draft args, which is mid-approve) had
 * to be id-keyed maps purely because this wasn't a real component yet. As a
 * real component each card just owns its own local state.
 *
 * Reused verbatim in two places: the dashboard's AutonomousAgentPanel, and
 * inline inside a ChatInterface message bubble when Atlas asks for approval
 * while the user is at their desk (executionLayer.ts routes there instead of
 * Telegram). Both resolve the SAME `useAutonomousAgentStore.pendingApprovals`
 * entry via `executeApprovedAction` — there is no second approval path.
 */

import { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X, Pencil } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '@/shared/utils/cn';
import { useAutonomousAgentStore } from '../../store/useAutonomousAgentStore';
import { executeApprovedAction } from '../../lib/autonomousAgent/executionLayer';
import { reportResult } from '../../lib/autonomousAgent/reportingLayer';
import { recordFeedback } from '../../lib/autonomousAgent/agentFeedbackService';
import { appError } from '../../store/useLogStore';
import { toast } from '../ui/toast';
import type { AgentApprovalRequest } from '../../lib/autonomousAgent/types';

export function ApprovalCard({ request }: { request: AgentApprovalRequest }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const removeApprovalRequest = useAutonomousAgentStore((s) => s.removeApprovalRequest);

  const [approving, setApproving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editedArgs, setEditedArgs] = useState<Record<string, unknown> | null>(null);

  const currentArgs =
    editedArgs ?? ((request.plan?.steps?.[0]?.args ?? request.args ?? {}) as Record<string, unknown>);

  const handleArgChange = useCallback(
    (key: string, value: unknown) => {
      setEditedArgs((prev) => ({ ...(prev ?? currentArgs), [key]: value }));
    },
    [currentArgs]
  );

  const handleStartEdit = useCallback(() => {
    setEditedArgs({ ...currentArgs });
    setEditing(true);
  }, [currentArgs]);

  const handleApprove = useCallback(async () => {
    setApproving(true);
    try {
      const planToExecute = editedArgs
        ? {
            ...request.plan,
            steps: request.plan.steps.map((s, i) => (i === 0 ? { ...s, args: { ...s.args, ...editedArgs } } : s)),
          }
        : request.plan;

      const result = await executeApprovedAction(planToExecute, request.projectId);
      reportResult(planToExecute, result, request.projectId, request.projectName ?? request.projectId);
      removeApprovalRequest(request.id);
      setEditing(false);
      recordFeedback(
        request.toolName,
        JSON.stringify(request.args || {}).slice(0, 200),
        'approved',
        editedArgs ? 'user-edited args before approving' : '',
        request.projectId
      ).catch(() => {});
    } catch (err) {
      // A discrete user action that fails must say so. `console.error` alone
      // reaches a console the user never opens: the card stays on screen with no
      // explanation, which reads as an unresponsive button rather than a failed
      // write. Toast because this is one deliberate click, not a background load
      // that would spam; appError so the reason survives in the in-app log.
      const reason = err instanceof Error ? err.message : String(err);
      appError('[ApprovalCard]', 'Approval execution failed', {
        tool: request.toolName,
        projectId: request.projectId,
        error: reason,
      });
      toast.error(
        t('dashboard:approvalFailedTitle'),
        reason
      );
    } finally {
      setApproving(false);
    }
  }, [editedArgs, request, removeApprovalRequest]);

  const handleReject = useCallback(() => {
    removeApprovalRequest(request.id);
    recordFeedback(
      request.toolName,
      JSON.stringify(request.args || {}).slice(0, 200),
      'rejected',
      '',
      request.projectId
    ).catch(() => {});
  }, [request, removeApprovalRequest]);

  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-amber-300 truncate">{request.toolName.replace(/_/g, ' ')}</p>
          <p className="text-muted-foreground mt-0.5 line-clamp-2">{request.reasoning}</p>
        </div>
        <div className="flex gap-1 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => (editing ? setEditing(false) : handleStartEdit())}
            disabled={approving}
            className={cn(
              'h-6 w-6 p-0',
              editing
                ? 'text-amber-400 hover:text-amber-300 hover:bg-amber-400/10'
                : 'text-slate-400 hover:text-slate-300 hover:bg-slate-400/10'
            )}
            title={editing ? t('dashboard:cancelEditTooltip') : t('dashboard:editBeforeApprovingTooltip')}
          >
            <Pencil className="h-3 w-3" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleApprove}
            disabled={approving}
            className="h-6 w-6 p-0 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-400/10"
            title={editedArgs ? t('dashboard:approveWithEditsTooltip') : t('dashboard:approveTooltip')}
          >
            <Check className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleReject}
            disabled={approving}
            className="h-6 w-6 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-400/10"
            title={t('dashboard:rejectTooltip')}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {editing && (
        <div className="mt-2.5 pt-2.5 border-t border-amber-500/20 space-y-2">
          <p className="text-[10px] text-amber-400/60 uppercase tracking-widest">Edit before approving</p>
          {Object.entries(currentArgs).map(([key, value]) => {
            if (key === 'projectId' || key === 'project_id') return null;
            const isLong = key === 'description' || key === 'content' || key === 'mitigation';
            const isNumber = typeof value === 'number' || key === 'likelihood' || key === 'impact' || key === 'costImpact';
            return (
              <div key={key}>
                <label className="block text-[10px] text-muted-foreground/60 mb-0.5 capitalize">
                  {key.replace(/([A-Z])/g, ' $1').trim()}
                </label>
                {isLong ? (
                  <textarea
                    value={String(currentArgs[key] ?? '')}
                    onChange={(e) => handleArgChange(key, e.target.value)}
                    rows={3}
                    className="w-full text-xs bg-background/60 border border-border/50 rounded px-2 py-1 resize-none focus:outline-none focus:border-amber-500/50"
                  />
                ) : isNumber ? (
                  <input
                    type="number"
                    value={Number(currentArgs[key] ?? 0)}
                    onChange={(e) => handleArgChange(key, Number(e.target.value))}
                    className="w-full text-xs bg-background/60 border border-border/50 rounded px-2 py-1 focus:outline-none focus:border-amber-500/50"
                    min={key === 'likelihood' || key === 'impact' ? 1 : undefined}
                    max={key === 'likelihood' || key === 'impact' ? 5 : undefined}
                  />
                ) : (
                  <input
                    type="text"
                    value={String(currentArgs[key] ?? '')}
                    onChange={(e) => handleArgChange(key, e.target.value)}
                    className="w-full text-xs bg-background/60 border border-border/50 rounded px-2 py-1 focus:outline-none focus:border-amber-500/50"
                  />
                )}
              </div>
            );
          })}
          <p className="text-[10px] text-muted-foreground/40">
            Hit ✓ to approve with these edits, or ✕ to reject entirely.
          </p>
        </div>
      )}
    </div>
  );
}
