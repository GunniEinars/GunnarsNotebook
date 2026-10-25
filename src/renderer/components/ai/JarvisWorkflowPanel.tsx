/**
 * One understandable workflow-progress surface.
 *
 * It renders the engine's own state: completed steps decide the percentage, a
 * worker is listed only because its record says it is running, and an action is
 * "applied" only after the parent read it back. The operator never has to
 * manage individual workers — only Pause / Resume / Cancel on the run.
 */
import { useEffect } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Coins,
  Loader2,
  Pause,
  Play,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';
import { Progress } from '../ui/progress';
import { InlineApproval } from './InlineApproval';
import { jarvisEngine } from '../../lib/jarvis/engine';
import { localAttemptLimits } from '../../lib/jarvis/attemptLedger';
import { planProgress } from '../../lib/jarvis/plan';
import type { JarvisRun, JarvisStep } from '../../lib/jarvis/types';
import { selectVisibleRun, useJarvisStore } from '../../store/useJarvisStore';
import { formatTime } from '../../lib/dateFormat';

const STATUS_LABEL: Record<JarvisRun['status'], string> = {
  planning: 'Planning',
  running: 'Running',
  paused: 'Paused',
  cancelling: 'Cancelling',
  cancelled: 'Cancelled',
  awaiting_approval: 'Awaiting approval',
  completed: 'Completed',
  failed: 'Failed',
};

const STATUS_TONE: Record<JarvisRun['status'], string> = {
  planning: 'bg-slate-500/10 text-slate-600 border-slate-500/30 dark:text-slate-300',
  running: 'bg-blue-500/10 text-blue-600 border-blue-500/30 dark:text-blue-300',
  paused: 'bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300',
  cancelling: 'bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300',
  cancelled: 'bg-slate-500/10 text-slate-600 border-slate-500/30 dark:text-slate-300',
  awaiting_approval: 'bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300',
  completed: 'bg-green-500/10 text-green-700 border-green-500/30 dark:text-green-300',
  failed: 'bg-red-500/10 text-red-700 border-red-500/30 dark:text-red-300',
};

function StepIcon({ status }: { status: JarvisStep['status'] }) {
  if (status === 'running') return <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />;
  if (status === 'completed') return <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />;
  if (status === 'failed') return <AlertCircle className="h-3.5 w-3.5 text-red-500" />;
  if (status === 'awaiting_approval') return <ShieldCheck className="h-3.5 w-3.5 text-amber-500" />;
  return <Clock className="h-3.5 w-3.5 text-muted-foreground" />;
}

function currentTask(run: JarvisRun): string {
  const running = Object.values(run.steps).find((s) => s.status === 'running');
  if (running) return running.title;
  const ready = Object.values(run.steps).find((s) => s.status === 'pending');
  if (ready) return `Next: ${ready.title}`;
  if (run.status === 'awaiting_approval') return 'Waiting for your approval';
  if (run.status === 'completed') return 'All steps completed';
  if (run.status === 'failed') return run.error ?? 'The workflow failed';
  return 'Idle';
}

function RunSurface({ run }: { run: JarvisRun }) {
  const progress = planProgress(run.steps);
  const localAttempts =
    run.workerRuntime === 'local'
      ? {
          providerAttempts: run.usage.providerAttempts ?? Math.min(run.usage.attempts ?? 0, 6),
          recoveryAttempts: run.usage.recoveryAttempts ?? 0,
          preDispatchCancellations: run.usage.preDispatchCancellations ?? 0,
          limits: localAttemptLimits(run),
        }
      : null;
  const analysisSteps = Object.values(run.steps).filter((s) => s.kind === 'analysis');
  const actionSteps = Object.values(run.steps).filter((s) => s.kind === 'action');
  const synthesis = Object.values(run.steps).find((s) => s.kind === 'synthesis');
  const approvals = actionSteps.filter(
    (s) => s.status === 'awaiting_approval' && run.actions.find((a) => a.stepId === s.id)?.approvalId
  );
  const terminal = ['completed', 'failed', 'cancelled'].includes(run.status);
  const pauseable = run.status === 'running' || run.status === 'planning';

  return (
    <Card
      className="border-primary/20 bg-primary/[0.02]"
      data-jarvis-panel="true"
      data-jarvis-run-id={run.id}
      data-jarvis-status={run.status}
      data-jarvis-progress={progress.percent}
    >
      <CardContent className="p-3 space-y-2.5">
        <div className="flex items-start gap-2">
          <div className="mt-0.5 h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold">JARVIS workflow</span>
              <Badge variant="outline" className={`text-[9px] uppercase tracking-wider ${STATUS_TONE[run.status]}`}>
                {STATUS_LABEL[run.status]}
              </Badge>
              {run.plan.mode !== 'direct' && (
                <span className="text-[10px] text-muted-foreground">{run.plan.mode}</span>
              )}
              {run.workerRuntime === 'local' && (
                <span
                  className="text-[9px] uppercase tracking-wider text-emerald-700 dark:text-emerald-300"
                  data-jarvis-runtime="local"
                  title="Explicit offline read-only analysis on a local runtime whose identity matched the pinned model and build as reported by the server. No cloud request and no action."
                >
                  explicit offline · read-only · sequential
                </span>
              )}
              <span className="ml-auto text-[10px] text-muted-foreground" data-jarvis-last-activity>
                {formatTime(run.lastActivityAt)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2" title={run.goal}>
              {run.goal}
            </p>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
            <span data-jarvis-current>{currentTask(run)}</span>
            <span data-jarvis-completed={`${progress.completed}/${progress.total}`}>
              {progress.completed}/{progress.total}
            </span>
          </div>
          <Progress value={progress.percent} className="h-1.5" />
        </div>

        <div className="grid grid-cols-1 gap-1" data-jarvis-workers>
          {analysisSteps.map((step) => (
            <div
              key={step.id}
              className="flex items-center gap-1.5 text-[11px]"
              data-jarvis-worker={step.id}
              data-jarvis-worker-status={step.status}
              data-jarvis-worker-outcome={step.outcome ?? ''}
            >
              <StepIcon status={step.status} />
              <span className="truncate flex-1">{step.title}</span>
              <span className="text-muted-foreground">
                {step.status === 'running'
                  ? 'running'
                  : step.status === 'completed'
                    ? step.outcome === 'no_findings'
                      ? 'no findings'
                      : 'done'
                    : step.status === 'failed'
                      ? 'failed'
                      : 'waiting'}
              </span>
              {step.provider && <span className="text-[9px] text-muted-foreground opacity-70">{step.provider}</span>}
            </div>
          ))}
          {synthesis && (
            <div className="flex items-center gap-1.5 text-[11px]" data-jarvis-synthesis-status={synthesis.status}>
              <StepIcon status={synthesis.status} />
              <span className="truncate flex-1">Combine verified findings</span>
              <span className="text-muted-foreground">{synthesis.status}</span>
            </div>
          )}
          {actionSteps.map((step) => (
            <div
              key={step.id}
              className="flex items-center gap-1.5 text-[11px]"
              data-jarvis-action={step.id}
              data-jarvis-action-status={step.status}
            >
              <StepIcon status={step.status} />
              <span className="truncate flex-1">{step.title}</span>
              <span className="text-muted-foreground">{step.status === 'awaiting_approval' ? 'approval' : step.status}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[10px] text-muted-foreground flex-wrap">
          <span className="inline-flex items-center gap-1" data-jarvis-requests>
            <Coins className="h-3 w-3" />
            {localAttempts ? (
              <>
                <span data-jarvis-provider-attempts={localAttempts.providerAttempts}>
                  {localAttempts.providerAttempts} provider attempt
                  {localAttempts.providerAttempts === 1 ? '' : 's'}
                </span>
                {' · '}
                <span data-jarvis-recovery-attempts={localAttempts.recoveryAttempts}>
                  recovery {localAttempts.recoveryAttempts}/{localAttempts.limits.recoveryLimit}
                </span>
                {' · '}
                {run.usage.requests} response{run.usage.requests === 1 ? '' : 's'}
                {' · '}
                {`local · $0.0000${
                  run.usage.estimatedPromptTokens != null
                    ? ` · est. ${run.usage.estimatedPromptTokens}+${run.usage.estimatedCompletionTokens ?? 0} tok`
                    : ''
                }`}
              </>
            ) : (
              <>
                {run.usage.attempts ?? run.usage.requests} attempt
                {(run.usage.attempts ?? run.usage.requests) === 1 ? '' : 's'} · {run.usage.requests} response
                {run.usage.requests === 1 ? '' : 's'} · ${run.usage.estimatedCostUsd.toFixed(4)}
              </>
            )}
          </span>
          {localAttempts && localAttempts.preDispatchCancellations > 0 && (
            <span data-jarvis-predispatch-cancellations>
              {localAttempts.preDispatchCancellations} pre-send pause(s) cost no provider attempt
            </span>
          )}
          {localAttempts &&
            run.status === 'paused' &&
            localAttempts.recoveryAttempts >= localAttempts.limits.recoveryLimit && (
              <span className="text-amber-600 dark:text-amber-400" data-jarvis-recovery-exhausted>
                recovery allowance exhausted — resume would need another real request and will be refused
              </span>
            )}
          {run.restartRecovered && (
            <span className="text-amber-600 dark:text-amber-400">paused after an application restart</span>
          )}
          {run.pauseReason === 'manual' && <span>paused by you</span>}
          {run.pauseReason === 'proposed' && <span>proposed — nothing has run yet</span>}
          {run.projectName && <span className="truncate">· {run.projectName}</span>}

          <div className="ml-auto flex items-center gap-1">
            {pauseable && (
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[10px] gap-1"
                data-jarvis-action="pause"
                onClick={() => void jarvisEngine.pause(run.id)}
              >
                <Pause className="h-3 w-3" /> Pause
              </Button>
            )}
            {run.status === 'paused' && (
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[10px] gap-1"
                data-jarvis-action={run.requiresReauthorization ? 'reauthorize' : 'resume'}
                title={
                  run.requiresReauthorization
                    ? run.authorizationInvalidationReason ||
                      'This restored workflow needs an explicit operator re-authorisation before it can resume.'
                    : undefined
                }
                onClick={() =>
                  void jarvisEngine.resume(run.id, {
                    reauthorize: run.requiresReauthorization === true,
                  })
                }
              >
                <Play className="h-3 w-3" />{' '}
                {run.requiresReauthorization ? 'Re-authorize & resume' : 'Resume'}
              </Button>
            )}
            {!terminal && (
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[10px] gap-1 text-red-600 border-red-300 hover:bg-red-50 dark:hover:bg-red-950/20"
                data-jarvis-action="cancel"
                onClick={() => void jarvisEngine.cancel(run.id)}
              >
                <X className="h-3 w-3" /> Cancel
              </Button>
            )}
          </div>
        </div>

        {approvals.map((step) => {
          const approvalId = run.actions.find((a) => a.stepId === step.id)?.approvalId;
          return approvalId ? (
            <div key={step.id} className="pt-1">
              <InlineApproval approvalId={approvalId} />
            </div>
          ) : null;
        })}

        {run.actions.filter((a) => a.status !== 'pending').length > 0 && (
          <div className="rounded-md border bg-background/60 p-2 space-y-1" data-jarvis-actions>
            {run.actions
              .filter((a) => a.status !== 'pending')
              .map((action) => (
                <div key={action.stepId} className="flex items-start gap-1.5 text-[10px]">
                  <StepIcon
                    status={
                      action.status === 'applied'
                        ? 'completed'
                        : action.status === 'awaiting_approval'
                          ? 'awaiting_approval'
                          : 'failed'
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{action.toolName.replace(/_/g, ' ')}</span>
                    {action.status === 'applied' ? ' — applied and read back' : ''}
                    {action.status === 'refused' ? ' — refused, nothing changed' : ''}
                    {action.status === 'awaiting_approval' ? ' — waiting for approval' : ''}
                    {action.status === 'failed' ? ' — did not verify' : ''}
                    {action.readBack ? ` · ${action.readBack}` : ''}
                  </span>
                </div>
              ))}
          </div>
        )}

        {run.requiresReauthorization && run.authorizationInvalidationReason && (
          <div
            className="rounded-md border border-amber-300 bg-amber-50/60 p-2 text-[10px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-200"
            data-jarvis-reauthorization
          >
            {run.authorizationInvalidationReason} Nothing has been sent or changed.
          </div>
        )}

        {run.coverage && (
          <div
            className="rounded-md border bg-background/60 p-2 text-[10px] text-muted-foreground"
            data-jarvis-coverage
            data-jarvis-coverage-partial={run.coverage.partial ? 'true' : 'false'}
          >
            <span className="font-semibold">Source coverage: </span>
            {run.coverage.potentiallyRelevant == null ? (
              <>
                {run.coverage.supplied} record{run.coverage.supplied === 1 ? '' : 's'} supplied · the
                full relevant count is UNKNOWN
              </>
            ) : (
              <>
                {run.coverage.supplied} of {run.coverage.potentiallyRelevant} potentially relevant
                record{run.coverage.potentiallyRelevant === 1 ? '' : 's'} supplied ·{' '}
                {run.coverage.omittedByCap} omitted by caps
              </>
            )}{' '}
            · excerpts clipped at {run.coverage.truncationChars} characters
            {(run.coverage.unreadDocuments ?? 0) > 0
              ? ` · ${run.coverage.unreadDocuments} document(s) NOT read`
              : ''}
            {(run.coverage.refusedDocuments ?? 0) > 0
              ? ` · ${run.coverage.refusedDocuments} document(s) refused (out of project scope)`
              : ''}
            {run.coverage.partial ? ' · analysis is PARTIAL' : ''}
            {run.coverage.unknownReason ? ` · ${run.coverage.unknownReason}` : ''}
            {run.coverage.unreadReasons && run.coverage.unreadReasons.length > 0 ? (
              <div className="mt-1" data-jarvis-unread-reasons>
                {run.coverage.unreadReasons.join(' · ')}
              </div>
            ) : null}
          </div>
        )}

        {run.synthesis && (
          <div className="rounded-md border bg-background/60 p-2 space-y-1" data-jarvis-result>
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              <CheckCircle2 className="h-3 w-3" /> Reference-validated — model-authored
              <span className="font-normal normal-case tracking-normal">
                ({run.synthesis.verifiedEvidence} reference{run.synthesis.verifiedEvidence === 1 ? '' : 's'} present in the supplied sources)
              </span>
            </div>
            <p className="text-xs whitespace-pre-wrap" data-jarvis-answer>
              {run.synthesis.answer}
            </p>
            {run.workerRuntime === 'local' && (
              <div className="text-[10px] text-muted-foreground" data-jarvis-model-identity>
                Matched runtime identity (server-reported): {(() => {
                  const identity = Object.values(run.steps).find(
                    (s) => s.kind === 'analysis' && s.stages?.transport.identity?.modelIdentityVerified
                  )?.stages?.transport.identity;
                  return identity
                    ? [
                        identity.expectedModel || 'qwen3.5:4b',
                        identity.buildInfo ? `build ${identity.buildInfo}` : undefined,
                        identity.expectedModelFile || undefined,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : 'identity not reported';
                })()}
              </div>
            )}
            {(run.synthesis.contradictionEntries?.length ?? 0) > 0 && (
              <div className="rounded border border-amber-500/40 bg-amber-500/5 p-1.5 space-y-1" data-jarvis-contradictions>
                <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  Contradiction established between sources
                </div>
                {(run.synthesis.contradictionEntries ?? []).map((entry) => (
                  <div
                    key={entry.id}
                    className="text-[10px] text-amber-800 dark:text-amber-200"
                    data-jarvis-contradiction={entry.id}
                    data-jarvis-contradiction-basis={entry.basis}
                  >
                    <div data-jarvis-contradiction-subject>
                      <span className="font-semibold">Subject: </span>
                      {entry.subject}
                    </div>
                    <div data-jarvis-contradiction-a={entry.a.sourceId}>
                      <span className="font-semibold">{entry.a.label}: </span>“{entry.a.quote}”
                    </div>
                    <div data-jarvis-contradiction-b={entry.b.sourceId}>
                      <span className="font-semibold">{entry.b.label}: </span>“{entry.b.quote}”
                    </div>
                  </div>
                ))}
              </div>
            )}
            {run.synthesis.contradictions.length > 0 && (
              <div className="text-[10px] text-amber-700 dark:text-amber-300" data-jarvis-contradiction-lines>
                <span className="font-semibold">Contradictions: </span>
                {run.synthesis.contradictions.join(' · ')}
              </div>
            )}
            {run.synthesis.uncertainties.length > 0 && (
              <div className="text-[10px] text-muted-foreground">
                <span className="font-semibold">Uncertainty: </span>
                {run.synthesis.uncertainties.join(' · ')}
              </div>
            )}
          </div>
        )}

        {run.status === 'failed' && run.error && (
          <div className="text-[10px] text-red-600 dark:text-red-400" data-jarvis-error>
            {run.error}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function JarvisWorkflowPanel({ className = '' }: { className?: string }) {
  const runs = useJarvisStore((s) => s.runs);
  const activeRunId = useJarvisStore((s) => s.activeRunId);
  const restoring = useJarvisStore((s) => s.restoring);
  const restoreError = useJarvisStore((s) => s.restoreError);
  const bind = useJarvisStore((s) => s.bind);

  useEffect(() => bind(), [bind]);

  const run = selectVisibleRun({ runs, activeRunId });
  if (!run) {
    // FINAL H2/M1 — restored runs are withheld when restoration failed. Saying
    // nothing here reads as "no workflow"; saying "completed" would be false.
    // The message is deliberately fixed and non-sensitive: the raw error stays
    // in the app log, and no source content, id or credential is rendered. It
    // also never implies that a previously executed action was undone.
    if (restoreError) {
      return (
        <div className={className} aria-live="polite">
          <Card data-jarvis-restore-error="true" className="border-amber-500/40">
            <CardContent className="py-3 flex items-start gap-2 text-xs">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <div className="font-medium">
                  Saved workflow history could not be verified.
                </div>
                <div className="text-muted-foreground">
                  No saved workflow is shown, and no workflow was started, resumed or re-run
                  from the stored record. This says nothing about work that already happened —
                  check the project registers for the current state. The technical reason is in
                  the application log.
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      );
    }
    // Sixth-gate M1 — a restored run is not shown until its attribution and
    // integrity checks finish. Say that explicitly rather than rendering
    // nothing (which reads as "no workflow") or a stale success.
    if (!restoring) return null;
    return (
      <div className={className} aria-live="polite">
        <Card data-jarvis-restoring="true">
          <CardContent className="py-3 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Restoring saved workflow state — verifying durable execution records before showing any result.
          </CardContent>
        </Card>
      </div>
    );
  }
  return (
    <div className={className} aria-live="polite">
      <RunSurface run={run} />
    </div>
  );
}
