/**
 * AutonomousAgentPanel — Dashboard widget for the Atlas autonomous agent
 *
 * Features:
 *   - Enable/disable toggle
 *   - Loop state indicator
 *   - Goal management with project selector
 *   - Pending approval queue (approve / reject)
 *   - Recent action log with snooze controls
 *   - Fix G: Session override directive input
 *   - Fix I: Rate-limited countdown until next allowed action
 *   - Error badge with dismiss
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Plus,
  Target,
  Trash2,
  CheckCircle2,
  Pause,
  Play,
  Activity,
  ShieldAlert,
  Check,
  X,
  Globe,
  Cpu,
  AlertCircle,
  BellOff,
  BellRing,
  Clock,
  MessageSquare,
  HelpCircle,
  Pencil,
} from 'lucide-react';
import { Switch } from '../ui/switch';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { AgentActionLog } from './AgentActionLog';
import { useAutonomousAgentStore } from '../../store/useAutonomousAgentStore';
import { executeApprovedAction } from '../../lib/autonomousAgent/executionLayer';
import { reportResult } from '../../lib/autonomousAgent/reportingLayer';
import { useToast } from '../ui/toast';
import { getLastExecutionTime, getEffectiveRateLimits } from '../../lib/autonomousAgent/executionLayer';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { isAnyCloudConfigured } from '../../lib/cloudProviderFactory';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import type { AgentLoopState, AgentApprovalRequest } from '../../lib/autonomousAgent/types';
import { getSnoozedTasks, unsnoozeTask, type SnoozedTask } from '../../lib/autonomousAgent/snoozeService';
import { recordFeedback } from '../../lib/autonomousAgent/agentFeedbackService';
import { getPendingQuestions, answerQuestion, type AgentQuestion } from '../../lib/autonomousAgent/agentQuestionService';
import { cn } from '@/shared/utils/cn';
import { providerUsesCloud } from '../../lib/aiRouting';
import { formatTime } from '../../lib/dateFormat';

const LOOP_STATE_META: Record<AgentLoopState, { labelKey: string; color: string; dot: string }> = {
  idle:      { labelKey: 'dashboard:loopStateIdle',      color: 'text-slate-400',   dot: 'bg-slate-400' },
  observing: { labelKey: 'dashboard:loopStateObserving', color: 'text-sky-400',     dot: 'bg-sky-400 animate-pulse' },
  planning:  { labelKey: 'dashboard:loopStatePlanning',  color: 'text-violet-400',  dot: 'bg-violet-400 animate-pulse' },
  executing: { labelKey: 'dashboard:loopStateExecuting', color: 'text-amber-400',   dot: 'bg-amber-400 animate-pulse' },
  reporting: { labelKey: 'dashboard:loopStateReporting', color: 'text-emerald-400', dot: 'bg-emerald-400' },
  paused:    { labelKey: 'dashboard:loopStatePaused',    color: 'text-orange-400',  dot: 'bg-orange-400' },
  stopped:   { labelKey: 'dashboard:loopStateStopped',   color: 'text-slate-500',   dot: 'bg-slate-500' },
};

interface Project {
  id: string;
  name: string;
}

/** Compute seconds remaining until next execution window is open. 0 = ready now. */
function secondsUntilNextAction(): number {
  const last = getLastExecutionTime();
  if (last === 0) return 0;
  const { minIntervalMs } = getEffectiveRateLimits();
  const elapsed = Date.now() - last;
  const remaining = minIntervalMs - elapsed;
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

function formatCountdown(seconds: number): string {
  if (seconds <= 0) return '';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function urgencyLabel(score: number, t: (key: string, opts?: any) => string): { text: string; color: string } {
  if (score === 0) return { text: t('dashboard:urgencyQuiet'),    color: 'text-slate-400' };
  if (score < 5)   return { text: t('dashboard:urgencyLow'),      color: 'text-emerald-400' };
  if (score < 10)  return { text: t('dashboard:urgencyModerate'), color: 'text-amber-400' };
  if (score < 15)  return { text: t('dashboard:urgencyElevated'), color: 'text-orange-400' };
  return               { text: t('dashboard:urgencyCritical'),  color: 'text-red-400' };
}

export function AutonomousAgentPanel() {
  const toast = useToast();
  const { t } = useTranslation(['dashboard', 'common']);
  const {
    loopState,
    activeGoals,
    pendingApprovals,
    isEnabled,
    dailyActionCount,
    sessionActionCount,
    errorState,
    sessionOverride,
    actionLog,
    currentIntervalMs,
    lastUrgencyScore,
    toggleEnabled,
    removeGoal,
    completeGoal,
    refreshCounts,
    refreshActionLog,
    removeApprovalRequest,
    clearError,
    setSessionOverride,
  } = useAutonomousAgentStore();

  const aiProvider = useAiSettingsStore((s) => s.aiProvider);
  const autonomousActionsPerDay = useAiSettingsStore((s) => s.autonomousActionsPerDay);

  const [isExpanded, setIsExpanded] = useState(false);
  const [newGoalText, setNewGoalText] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('*');
  const [projects, setProjects] = useState<Project[]>([]);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  // Edit-before-approve state
  const [editingApprovalId, setEditingApprovalId] = useState<string | null>(null);
  const [editedArgsMap, setEditedArgsMap] = useState<Record<string, Record<string, unknown>>>({});
  const [snoozedTasks, setSnoozedTasks] = useState<SnoozedTask[]>([]);
  const [pendingQuestions, setPendingQuestions] = useState<AgentQuestion[]>([]);
  const [answeringId, setAnsweringId] = useState<string | null>(null);

  // Fix G: session override input state (local draft, committed on blur/enter)
  const [overrideDraft, setOverrideDraft] = useState(sessionOverride ?? '');
  const overrideInputRef = useRef<HTMLTextAreaElement>(null);

  // Fix I: rate countdown
  const [rateSecs, setRateSecs] = useState(0);

  // Load projects for goal selector
  useEffect(() => {
    tauriAdapter
      .invoke<Project[]>('project:list', undefined)
      .then((list) => {
        if (list && list.length > 0) setProjects(list);
      })
      .catch(() => {});
  }, []);

  // Load pending questions
  const loadPendingQuestions = useCallback(() => {
    getPendingQuestions().then(setPendingQuestions).catch(() => {});
  }, []);

  // Periodic refresh (counts, log, snoozed tasks, rate countdown, questions)
  useEffect(() => {
    const refresh = () => {
      refreshCounts();
      refreshActionLog();
      setSnoozedTasks(getSnoozedTasks());
      setRateSecs(secondsUntilNextAction());
      loadPendingQuestions();
    };
    refresh();
    const interval = setInterval(refresh, 5_000);
    return () => clearInterval(interval);
  }, [refreshCounts, refreshActionLog, loadPendingQuestions]);

  // Poll Telegram for inline-keyboard approval results every 10s — only when approvals are pending
  useEffect(() => {
    if (!isEnabled || pendingApprovals.length === 0) return;
    const pollTelegramApprovals = async () => {
      try {
        const results = await tauriAdapter.invoke<Array<{ approvalId: string; approved: boolean }>>(
          'telegram:drainApprovalResults', undefined
        );
        if (!results || results.length === 0) return;

        const store = useAutonomousAgentStore.getState();
        for (const { approvalId, approved } of results) {
          const req = store.pendingApprovals.find((r) => r.id === approvalId);
          if (!req) continue;

          if (approved) {
            try {
              const result = await executeApprovedAction(req.plan, req.projectId);
              reportResult(req.plan, result, req.projectId, req.projectName ?? req.projectId);
              store.removeApprovalRequest(req.id);
              toast.success(t('dashboard:telegramApprovedTitle'), t('dashboard:telegramApprovedDetail', { tool: req.toolName.replace(/_/g, ' ') }));
            } catch (err) {
              console.error('[TelegramApproval] Execution failed', err);
            }
          } else {
            store.removeApprovalRequest(req.id);
            toast.success(t('dashboard:telegramRejectedTitle'), t('dashboard:telegramRejectedDetail', { tool: req.toolName.replace(/_/g, ' ') }));
          }
        }
      } catch {
        // Non-fatal — Telegram may not be configured
      }
    };

    const interval = setInterval(pollTelegramApprovals, 10_000);
    return () => clearInterval(interval);
  }, [isEnabled, pendingApprovals.length, toast]);

  // Keep override draft in sync when external change comes in (e.g. agent stop clears it)
  useEffect(() => {
    setOverrideDraft(sessionOverride ?? '');
  }, [sessionOverride]);

  const activeGoalList = activeGoals.filter((g) => g.status === 'active');
  const completedGoalList = activeGoals.filter((g) => g.status === 'completed');
  const stateMeta = LOOP_STATE_META[loopState] ?? LOOP_STATE_META.stopped;
  const stateInfo = { label: t(stateMeta.labelKey), color: stateMeta.color, dot: stateMeta.dot };
  const cloudAvailable = providerUsesCloud(aiProvider) && isAnyCloudConfigured();

  const handleAddGoal = useCallback(() => {
    const text = newGoalText.trim();
    if (!text) return;
    const store = useAutonomousAgentStore.getState();
    store.addGoal(selectedProjectId, text);
    setNewGoalText('');
  }, [newGoalText, selectedProjectId]);

  const handleTogglePause = useCallback(() => {
    import('../../lib/autonomousAgent/AutonomousAgent').then(({ autonomousAgent }) => {
      if (loopState === 'paused') autonomousAgent.resume();
      else autonomousAgent.pause();
    });
  }, [loopState]);

  const handleApprove = useCallback(async (request: AgentApprovalRequest) => {
    setApprovingId(request.id);
    try {
      // Apply any user-edited args before executing
      const editedArgs = editedArgsMap[request.id];
      const planToExecute = editedArgs
        ? {
            ...request.plan,
            steps: request.plan.steps.map((s, i) =>
              i === 0 ? { ...s, args: { ...s.args, ...editedArgs } } : s
            ),
          }
        : request.plan;

      const result = await executeApprovedAction(planToExecute, request.projectId);
      reportResult(planToExecute, result, request.projectId, request.projectName ?? request.projectId);
      removeApprovalRequest(request.id);
      setEditingApprovalId(null);
      setEditedArgsMap((prev) => { const n = { ...prev }; delete n[request.id]; return n; });
      recordFeedback(
        request.toolName,
        JSON.stringify(request.args || {}).slice(0, 200),
        'approved',
        editedArgs ? 'user-edited args before approving' : '',
        request.projectId
      ).catch(() => {});
    } catch (err) {
      console.error('[AutonomousAgentPanel] Approval execution failed', err);
    } finally {
      setApprovingId(null);
    }
  }, [removeApprovalRequest, editedArgsMap]);

  const handleStartEdit = useCallback((req: AgentApprovalRequest) => {
    setEditingApprovalId(req.id);
    // Initialise editable args from the plan's first step
    const stepArgs = req.plan?.steps?.[0]?.args ?? req.args ?? {};
    setEditedArgsMap((prev) => ({ ...prev, [req.id]: { ...stepArgs as Record<string, unknown> } }));
  }, []);

  const handleArgChange = useCallback((approvalId: string, key: string, value: unknown) => {
    setEditedArgsMap((prev) => ({
      ...prev,
      [approvalId]: { ...prev[approvalId], [key]: value },
    }));
  }, []);

  const handleReject = useCallback((request: AgentApprovalRequest) => {
    removeApprovalRequest(request.id);
    recordFeedback(
      request.toolName,
      JSON.stringify(request.args || {}).slice(0, 200),
      'rejected',
      '',
      request.projectId
    ).catch(() => {});
  }, [removeApprovalRequest]);

  const handleAnswerQuestion = useCallback(async (id: string, answer: 'yes' | 'no') => {
    setAnsweringId(id);
    try {
      await answerQuestion(id, answer);
      loadPendingQuestions();
    } catch (err) {
      console.error('[AutonomousAgentPanel] Failed to answer question', err);
    } finally {
      setAnsweringId(null);
    }
  }, [loadPendingQuestions]);

  // Fix G: commit the override draft to the agent
  const commitOverride = useCallback(() => {
    setSessionOverride(overrideDraft.trim() || null);
  }, [overrideDraft, setSessionOverride]);

  return (
    <div className="rounded-xl border bg-card">
      {/* Header — always visible */}
      <div
        className="flex items-center justify-between p-4 cursor-pointer select-none"
        onClick={() => setIsExpanded(!isExpanded)}
        role="button"
        aria-expanded={isExpanded}
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setIsExpanded(!isExpanded); }}
      >
        <div className="flex items-center gap-3">
          <div className="relative">
            <Bot className="h-5 w-5 text-primary/80" />
            {isEnabled && loopState !== 'stopped' && (
              <span className={cn('absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full', stateInfo.dot)} />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">{t('dashboard:autonomousAgentHeading')}</h3>
              <Badge variant="outline" className={cn('text-[10px] h-5 px-1.5', stateInfo.color)}>
                {stateInfo.label}
              </Badge>
              {cloudAvailable ? (
                <Globe className="h-3 w-3 text-sky-400" aria-label={t('dashboard:cloudAiActiveAriaLabel')} />
              ) : (
                <Cpu className="h-3 w-3 text-slate-400" aria-label={t('dashboard:localAiOnlyAriaLabel')} />
              )}
              {pendingApprovals.length > 0 && (
                <Badge variant="destructive" className="text-[10px] h-5 px-1.5 animate-pulse">
                  {pendingApprovals.length === 1 ? t('dashboard:approvalsNeededOne', { n: pendingApprovals.length }) : t('dashboard:approvalsNeededOther', { n: pendingApprovals.length })}
                </Badge>
              )}
              {pendingQuestions.length > 0 && (
                <Badge variant="outline" className="text-[10px] h-5 px-1.5 animate-pulse text-sky-400 border-sky-400/40">
                  <HelpCircle className="h-2.5 w-2.5 mr-0.5" />
                  {pendingQuestions.length === 1 ? t('dashboard:atlasQuestionsOne', { n: pendingQuestions.length }) : t('dashboard:atlasQuestionsOther', { n: pendingQuestions.length })}
                </Badge>
              )}
              {errorState.hasError && (
                <Badge variant="destructive" className="text-[10px] h-5 px-1.5 gap-0.5">
                  <AlertCircle className="h-2.5 w-2.5" />
                  {t('dashboard:errorLabel')}
                </Badge>
              )}
            </div>
            {isEnabled ? (
              <div className="mt-0.5 space-y-0.5">
                <p className="text-xs text-muted-foreground">
                  {activeGoalList.length === 1 ? t('dashboard:goalsCountOne', { n: activeGoalList.length }) : t('dashboard:goalsCountOther', { n: activeGoalList.length })} · {dailyActionCount}/{autonomousActionsPerDay} {t('dashboard:todaySuffix')}
                  {rateSecs > 0 && <span className="text-amber-400/70"> · {t('dashboard:nextInLabel', { duration: formatCountdown(rateSecs) })}</span>}
                  {loopState !== 'stopped' && currentIntervalMs > 0 && (() => {
                    const { text: uText, color: uColor } = urgencyLabel(lastUrgencyScore, t);
                    const intervalStr = currentIntervalMs >= 60_000
                      ? `${Math.round(currentIntervalMs / 60_000)}min`
                      : `${Math.round(currentIntervalMs / 1_000)}s`;
                    return (
                      <> · <span className={uColor}>{uText}</span><span className="text-slate-500"> · {t('dashboard:scanEveryLabel', { interval: intervalStr })}</span></>
                    );
                  })()}
                </p>
                {!isExpanded && actionLog.length > 0 && (
                  <p className="text-[11px] text-muted-foreground/60 truncate max-w-[340px]">
                    {t('dashboard:lastActionPrefix')}: {actionLog[0].toolName.replace(/_/g, ' ')} — {actionLog[0].resultSummary || actionLog[0].result}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground mt-0.5">
                {t('dashboard:disabledEnableHint')}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <Switch
            checked={isEnabled}
            onCheckedChange={toggleEnabled}
            aria-label={t('dashboard:enableAgentAriaLabel')}
          />
          {isExpanded ? (
            <ChevronUp className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          )}
        </div>
      </div>

      {/* Expanded content */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 space-y-4 border-t border-border/40 pt-3">

              {/* Controls row */}
              {isEnabled && loopState !== 'stopped' && (
                <div className="flex items-center gap-2 flex-wrap">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleTogglePause}
                    className="h-7 text-xs gap-1.5"
                  >
                    {loopState === 'paused' ? (
                      <><Play className="h-3 w-3" /> {t('dashboard:resumeButton')}</>
                    ) : (
                      <><Pause className="h-3 w-3" /> {t('dashboard:pauseButton')}</>
                    )}
                  </Button>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Activity className="h-3 w-3" />
                    {t('dashboard:sessionCountLabel', { n: sessionActionCount })} · {t('dashboard:todayCountLabel', { done: dailyActionCount, total: autonomousActionsPerDay })}
                  </div>
                  {/* Fix I: Rate-limit countdown */}
                  {rateSecs > 0 && (
                    <div className="flex items-center gap-1 text-xs text-amber-400/70 ml-auto">
                      <Clock className="h-3 w-3" />
                      <span>{t('dashboard:nextActionInLabel', { duration: formatCountdown(rateSecs) })}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Fix G: Session override directive */}
              {isEnabled && (
                <div>
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <MessageSquare className="h-3.5 w-3.5 text-violet-400/70" />
                    <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
                      {t('dashboard:sessionDirectiveLabel')}
                    </p>
                    {sessionOverride && (
                      <Badge variant="outline" className="text-[10px] h-4 px-1 text-violet-400 border-violet-400/30 ml-auto">
                        {t('dashboard:activeBadge')}
                      </Badge>
                    )}
                  </div>
                  <div className="flex gap-1.5">
                    <textarea
                      ref={overrideInputRef}
                      value={overrideDraft}
                      onChange={(e) => setOverrideDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          commitOverride();
                          overrideInputRef.current?.blur();
                        }
                      }}
                      placeholder={t('dashboard:sessionDirectivePlaceholder')}
                      rows={2}
                      className="flex-1 text-xs bg-muted/20 border border-border/50 rounded-md px-2 py-1.5 resize-none placeholder:text-muted-foreground/30 focus:outline-none focus:border-violet-500/40 focus:bg-muted/40 transition-colors"
                    />
                    <div className="flex flex-col gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={commitOverride}
                        title={t('dashboard:applyDirectiveTooltip')}
                        className="h-7 w-7 p-0 text-violet-400 hover:text-violet-300 hover:bg-violet-400/10"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </Button>
                      {sessionOverride && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setOverrideDraft('');
                            setSessionOverride(null);
                          }}
                          title={t('dashboard:clearDirectiveTooltip')}
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Pending approvals */}
              {pendingApprovals.length > 0 && (
                <div>
                  <div className="flex items-center gap-1.5 mb-2">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                    <p className="text-xs font-semibold uppercase tracking-widest text-amber-400/80">
                      {t('dashboard:awaitingApprovalLabel')}
                    </p>
                  </div>
                  <ul className="space-y-2">
                    {pendingApprovals.map((req) => {
                      const isEditingThis = editingApprovalId === req.id;
                      const currentArgs = editedArgsMap[req.id] ?? (req.plan?.steps?.[0]?.args ?? req.args ?? {}) as Record<string, unknown>;
                      return (
                        <li
                          key={req.id}
                          className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <p className="font-semibold text-amber-300 truncate">
                                {req.toolName.replace(/_/g, ' ')}
                              </p>
                              <p className="text-muted-foreground mt-0.5 line-clamp-2">
                                {req.reasoning}
                              </p>
                            </div>
                            <div className="flex gap-1 shrink-0">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => isEditingThis ? setEditingApprovalId(null) : handleStartEdit(req)}
                                disabled={approvingId === req.id}
                                className={cn(
                                  'h-6 w-6 p-0',
                                  isEditingThis
                                    ? 'text-amber-400 hover:text-amber-300 hover:bg-amber-400/10'
                                    : 'text-slate-400 hover:text-slate-300 hover:bg-slate-400/10'
                                )}
                                title={isEditingThis ? t('dashboard:cancelEditTooltip') : t('dashboard:editBeforeApprovingTooltip')}
                              >
                                <Pencil className="h-3 w-3" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleApprove(req)}
                                disabled={approvingId === req.id}
                                className="h-6 w-6 p-0 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-400/10"
                                title={editedArgsMap[req.id] ? t('dashboard:approveWithEditsTooltip') : t('dashboard:approveTooltip')}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleReject(req)}
                                disabled={approvingId === req.id}
                                className="h-6 w-6 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-400/10"
                                title={t('dashboard:rejectTooltip')}
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>

                          {/* Inline edit form — fields from the tool's args */}
                          {isEditingThis && (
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
                                        onChange={(e) => handleArgChange(req.id, key, e.target.value)}
                                        rows={3}
                                        className="w-full text-xs bg-background/60 border border-border/50 rounded px-2 py-1 resize-none focus:outline-none focus:border-amber-500/50"
                                      />
                                    ) : isNumber ? (
                                      <input
                                        type="number"
                                        value={Number(currentArgs[key] ?? 0)}
                                        onChange={(e) => handleArgChange(req.id, key, Number(e.target.value))}
                                        className="w-full text-xs bg-background/60 border border-border/50 rounded px-2 py-1 focus:outline-none focus:border-amber-500/50"
                                        min={key === 'likelihood' || key === 'impact' ? 1 : undefined}
                                        max={key === 'likelihood' || key === 'impact' ? 5 : undefined}
                                      />
                                    ) : (
                                      <input
                                        type="text"
                                        value={String(currentArgs[key] ?? '')}
                                        onChange={(e) => handleArgChange(req.id, key, e.target.value)}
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
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Pending questions from Atlas */}
              {pendingQuestions.length > 0 && (
                <div>
                  <div className="flex items-center gap-1.5 mb-2">
                    <HelpCircle className="h-3.5 w-3.5 text-sky-400" />
                    <p className="text-xs font-semibold uppercase tracking-widest text-sky-400/80">
                      Atlas Asks ({pendingQuestions.length})
                    </p>
                  </div>
                  <ul className="space-y-2">
                    {pendingQuestions.map((q) => (
                      <li
                        key={q.id}
                        className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-2.5 text-xs"
                      >
                        <div className="mb-1.5">
                          <p className="text-sky-300 font-medium leading-snug">{q.question}</p>
                          <p className="text-muted-foreground/60 text-[11px] mt-0.5">
                            {q.projectName} · {q.proposedTool.replace(/_/g, ' ')}
                          </p>
                          {q.context && (
                            <p className="text-muted-foreground/50 text-[11px] mt-0.5 line-clamp-2 italic">
                              {q.context}
                            </p>
                          )}
                        </div>
                        <div className="flex gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleAnswerQuestion(q.id, 'yes')}
                            disabled={answeringId === q.id}
                            className="h-6 px-2 text-[11px] text-emerald-400 hover:text-emerald-300 hover:bg-emerald-400/10 gap-1"
                          >
                            <Check className="h-3 w-3" /> Yes
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleAnswerQuestion(q.id, 'no')}
                            disabled={answeringId === q.id}
                            className="h-6 px-2 text-[11px] text-rose-400 hover:text-rose-300 hover:bg-rose-400/10 gap-1"
                          >
                            <X className="h-3 w-3" /> No
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Error state */}
              {errorState.hasError && errorState.message && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-1.5">
                      <AlertCircle className="h-3.5 w-3.5 text-red-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-xs font-semibold text-red-300">Agent encountered repeated errors</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">
                          {errorState.message}
                        </p>
                        {errorState.since && (
                          <p className="text-[10px] text-muted-foreground/50 mt-0.5">
                            Since {formatTime(new Date(errorState.since))}
                          </p>
                        )}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={clearError}
                      className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground shrink-0"
                      title="Dismiss error"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )}

              {/* Snoozed tasks */}
              {snoozedTasks.length > 0 && (
                <div>
                  <div className="flex items-center gap-1.5 mb-2">
                    <BellOff className="h-3.5 w-3.5 text-slate-400" />
                    <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
                      Snoozed ({snoozedTasks.length})
                    </p>
                  </div>
                  <ul className="space-y-1">
                    {snoozedTasks.map((t) => {
                      const expiresIn = Math.ceil((t.snoozedUntil - Date.now()) / (24 * 60 * 60 * 1000));
                      return (
                        <li
                          key={t.taskId}
                          className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-muted/20 text-xs"
                        >
                          <BellOff className="h-3 w-3 text-slate-500 shrink-0" />
                          <span className="flex-1 truncate text-muted-foreground">{t.taskTitle}</span>
                          <span className="text-[10px] text-muted-foreground/40 shrink-0">
                            {expiresIn}d left
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              unsnoozeTask(t.taskId);
                              setSnoozedTasks(getSnoozedTasks());
                            }}
                            className="h-5 w-5 p-0 text-sky-400 hover:text-sky-300"
                            title="Wake up — let agent act on this task again"
                          >
                            <BellRing className="h-3 w-3" />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Goal management */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
                    Goals
                  </p>
                  <div className="flex items-center gap-1">
                    {/* Project selector */}
                    <select
                      value={selectedProjectId}
                      onChange={(e) => setSelectedProjectId(e.target.value)}
                      disabled={!isEnabled}
                      className="h-6 text-[10px] bg-transparent border border-border/50 rounded px-1 text-muted-foreground focus:outline-none focus:border-primary/50 disabled:opacity-50"
                      title="Select project for this goal"
                    >
                      <option value="*">All projects</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={newGoalText}
                      onChange={(e) => setNewGoalText(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleAddGoal()}
                      placeholder="Add a goal…"
                      className="h-6 text-xs bg-transparent border-b border-border/50 focus:border-primary/50 outline-none px-1 w-32 placeholder:text-muted-foreground/40"
                      disabled={!isEnabled}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleAddGoal}
                      disabled={!isEnabled || !newGoalText.trim()}
                      className="h-6 w-6 p-0"
                    >
                      <Plus className="h-3 w-3" />
                    </Button>
                  </div>
                </div>

                {activeGoalList.length === 0 && completedGoalList.length === 0 ? (
                  <p className="text-xs text-muted-foreground/50 py-2">
                    No goals set. The agent will auto-monitor all projects.
                  </p>
                ) : (
                  <ul role="list" className="space-y-1">
                    {activeGoalList.map((goal) => (
                      <li
                        key={goal.id}
                        className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-muted/30 text-xs group"
                      >
                        <Target className="h-3 w-3 text-primary/60 shrink-0" />
                        <span className="flex-1 truncate">{goal.description}</span>
                        <span className="text-[10px] text-muted-foreground/40 shrink-0">
                          {goal.projectId === '*' ? 'all' : projects.find((p) => p.id === goal.projectId)?.name?.slice(0, 8) ?? '…'}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => completeGoal(goal.id)}
                          className="h-5 w-5 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Complete goal"
                        >
                          <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => removeGoal(goal.id)}
                          className="h-5 w-5 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Remove goal"
                        >
                          <Trash2 className="h-3 w-3 text-muted-foreground" />
                        </Button>
                      </li>
                    ))}
                    {completedGoalList.slice(0, 3).map((goal) => (
                      <li
                        key={goal.id}
                        className="flex items-center gap-2 px-2 py-1.5 rounded-md text-xs opacity-40"
                      >
                        <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />
                        <span className="flex-1 truncate line-through">{goal.description}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Action log */}
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60 mb-2">
                  Recent Actions
                </p>
                <AgentActionLog maxEntries={10} />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
