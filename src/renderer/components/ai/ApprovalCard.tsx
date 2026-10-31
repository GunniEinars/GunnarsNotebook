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
import { describeApproval, requiresBoundHumanApproval } from '../../lib/humanApproval';
import { notifyPlaybookApproval } from '../../lib/playbooks/approvalBridge';
import { reconcileJarvisApproval } from '../../lib/jarvis/approvalBridge';
import { wasApplied } from '../../lib/toolOutcome';
import { toast } from '../ui/toast';
import type { AgentApprovalRequest } from '../../lib/autonomousAgent/types';

export function ApprovalCard({ request }: { request: AgentApprovalRequest }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const removeApprovalRequest = useAutonomousAgentStore((s) => s.removeApprovalRequest);

  const [approving, setApproving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editedArgs, setEditedArgs] = useState<Record<string, unknown> | null>(null);

  // 3.79.30 (Phase 0) — a high-impact operation is shown with its RESOLVED
  // target and consequence, and is NOT editable: approving a delete and then
  // changing which row it names is exactly the re-aim this card exists to stop.
  // A different target needs a fresh request.
  // v3.79.36 corrective — the SAME bound predicate the execution path uses.
  // A Playbook register create is a one-shot, argument-bound authorization; it
  // must not render as an editable card while executionLayer enforces binding.
  const gated = requiresBoundHumanApproval(request.toolName, request.args);
  // The app resolved the target BEFORE the user was asked (the executor's
  // `describeApproval` had the row); the card must show THAT, not re-derive a
  // name from arguments that may carry only an id. `plan.targetLabel` is the
  // persisted copy, so this survives a restart.
  const description = describeApproval(
    request.toolName,
    request.args,
    undefined,
    // Persisted by the executor when it computed the reviewed calendar-sync
    // scope. Passing it is what makes the card state the eligible/excluded
    // counts instead of falling back to a generic sentence.
    (request.plan as any)?.syncApprovalSummary,
  );
  const targetLabel =
    String((request.plan as any)?.targetLabel || '').trim() || description.target;
  const editable = !gated;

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
      const planToExecute =
        editable && editedArgs
          ? {
              ...request.plan,
              steps: request.plan.steps.map((s, i) => (i === 0 ? { ...s, args: { ...s.args, ...editedArgs } } : s)),
            }
          : request.plan;

      // The approval travels with the exact action it was shown for. The
      // execution path compares it to the plan and refuses a changed-argument
      // or replayed approval.
      const result = await executeApprovedAction(planToExecute, request.projectId, {
        approvalId: request.id,
        toolName: request.toolName,
        args: (request.args ?? {}) as Record<string, unknown>,
        goalId: request.goalId,
      });
      reportResult(planToExecute, result, request.projectId, request.projectName ?? request.projectId);
      const applied = wasApplied(result.content, result.metadata);
      if (applied) {
        removeApprovalRequest(request.id);
        setEditing(false);
      } else {
        // The operation refused or failed: keep the card so it can be retried,
        // and say why. A failure is never removed as if it had succeeded.
        toast.error(
          t('dashboard:approvalFailedTitle'),
          String(result.content ?? '').slice(0, 300) || t('dashboard:approvalFailedTitle')
        );
      }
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
  }, [editable, editedArgs, request, removeApprovalRequest, t]);

  const handleReject = useCallback(async () => {
    // A rejection is an outcome the durable run must learn. The engine verifies
    // whether the action had somehow already landed; only then does it record a
    // truthful terminal state, and it never executes anything.
    await reconcileJarvisApproval(request.id, {
      status: 'rejected',
      reason: 'The action was rejected in the approval card. Nothing was applied.',
    });
    // A Playbook waiting on this card must become truthfully cancelled rather
    // than remaining paused for ever. A rejection never executes anything.
    notifyPlaybookApproval(request.id, {
      status: 'rejected',
      reason: 'The action was rejected in the approval card. Nothing was applied.',
    });
    removeApprovalRequest(request.id);
    // Explicit, so a rejection can never be mistaken for a silent failure.
    toast.info(t('dashboard:approvalRejectedTitle'), t('dashboard:approvalRejectedBody'));
    recordFeedback(
      request.toolName,
      JSON.stringify(request.args || {}).slice(0, 200),
      'rejected',
      '',
      request.projectId
    ).catch(() => {});
  }, [request, removeApprovalRequest, t]);

  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-amber-300 truncate">{request.toolName.replace(/_/g, ' ')}</p>
          <p className="text-muted-foreground mt-0.5 line-clamp-2">{request.reasoning}</p>
          {gated && (
            <div className="mt-1.5 space-y-0.5" data-testid="approval-target">
              <p className="text-[11px] text-amber-200/90">
                <span className="font-medium">{t('dashboard:approvalTargetLabel')}:</span> {targetLabel}
              </p>
              <p className="text-[11px] text-muted-foreground">
                <span className="font-medium">{t('dashboard:approvalConsequenceLabel')}:</span>{' '}
                {description.consequences}
              </p>
            </div>
          )}
        </div>
        <div className="flex gap-1 shrink-0">
          {editable && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => (editing ? setEditing(false) : handleStartEdit())}
              disabled={approving}
              data-testid="approval-edit"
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
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleApprove}
            disabled={approving}
            data-testid="approval-approve"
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
            data-testid="approval-reject"
            className="h-6 w-6 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-400/10"
            title={t('dashboard:rejectTooltip')}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {editing && editable && (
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
