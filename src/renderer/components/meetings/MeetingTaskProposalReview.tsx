/**
 * P-11 — the user-facing meeting-task proposal review.
 *
 * This surface composes the EXISTING services; it owns no extraction, no
 * proposal writer and no task writer:
 *
 *   P-10 `extractMeetingTasks` (saved minutes -> validated proposals)
 *     -> P-8a stored rows (the list below is read back from SQLite)
 *     -> P-12 reconciliation (state per row)
 *     -> P-9 `approveAndApplyProposal` (one explicit click per proposal)
 *
 * Nothing here creates a task directly. The only write path is the P-9 route,
 * with `reviewProjectId` bound to the meeting record's authoritative project.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  FileText,
  Info,
  Loader2,
  Quote,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { CloudConsentBar } from '../ai/CloudConsentBar';
import { formatDate } from '../../lib/dateFormat';
import { localDayFromKey } from '../../lib/meetingMinutesService';
import { ipc } from '../../lib/ipc';
import {
  approveAndApplyProposal,
  denyProposal,
  recoverMeetingProposals,
  type ApplyProposalOptions,
  type ApplyProposalResult,
} from '../../lib/actionProposals';
import {
  extractMeetingTasks,
  meetingExtractionConversationId,
  type MeetingTaskExtractionRequest,
  type MeetingTaskExtractionResult,
} from '../../lib/meetingMinutesTaskExtraction';
import {
  buildMeetingProposalReviewRows,
  describeExtractionReview,
  proposalPageCoverage,
  type AssumptionCode,
  type MeetingProposalReviewRow,
  type ReconciliationState,
} from '../../lib/meetingTaskProposalReview';
import type {
  AtlasActionProposal,
  MeetingProposalPage,
  MeetingProposalReconcileResult,
  MeetingProposalRecoveryResult,
} from '../../lib/bindings';

export const MEETING_PROPOSAL_REVIEW_PAGE_SIZE = 100;

export interface MeetingTaskReviewTarget {
  id: string;
  title: string;
  date: string;
  /** The saved meeting row's own project. Never inferred from the title. */
  projectId: string;
}

export interface MeetingTaskReviewDeps {
  extract(request: MeetingTaskExtractionRequest): Promise<MeetingTaskExtractionResult>;
  listProposals(meetingId: string, offset: number, limit: number): Promise<MeetingProposalPage>;
  recover(meetingId: string): Promise<MeetingProposalRecoveryResult | null>;
  reconcile(meetingId: string): Promise<MeetingProposalReconcileResult>;
  approve(proposalId: string, options: ApplyProposalOptions): Promise<ApplyProposalResult>;
  reject(proposalId: string): Promise<boolean>;
}

export function defaultMeetingTaskReviewDeps(): MeetingTaskReviewDeps {
  return {
    extract: (request) => extractMeetingTasks(request),
    listProposals: (meetingId, offset, limit) =>
      ipc.atlasMeetingProposal.list(meetingId, undefined, limit, offset),
    recover: (meetingId) => recoverMeetingProposals(meetingId),
    reconcile: (meetingId) => ipc.atlasMeetingProposal.reconcile(meetingId),
    approve: (proposalId, options) => approveAndApplyProposal(proposalId, options),
    reject: (proposalId) => denyProposal(proposalId),
  };
}

interface ActionNotice {
  proposalId: string;
  ok: boolean;
  status: string;
  message: string;
}

function statusLabelKey(status: string): string {
  switch (status) {
    case 'pending':
      return 'project:mtStatusPending';
    case 'approved':
      return 'project:mtStatusApproved';
    case 'applied':
      return 'project:mtStatusApplied';
    case 'denied':
      return 'project:mtStatusDenied';
    case 'failed':
      return 'project:mtStatusFailed';
    case 'expired':
      return 'project:mtStatusExpired';
    default:
      return 'project:mtStatusUnknown';
  }
}

function reconciliationLabelKey(state: ReconciliationState): string {
  switch (state) {
    case 'pending':
      return 'project:mtReconcilePending';
    case 'promoted':
      return 'project:mtReconcilePromoted';
    case 'expired':
      return 'project:mtReconcileExpired';
    case 'skipped':
      return 'project:mtReconcileSkipped';
    default:
      return 'project:mtReconcileNotChecked';
  }
}

function certaintyLabelKey(certainty: MeetingProposalReviewRow['certainty']): string {
  switch (certainty) {
    case 'confirmed':
      return 'project:mtCertaintyConfirmed';
    case 'likely':
      return 'project:mtCertaintyLikely';
    default:
      return 'project:mtCertaintyUnknown';
  }
}

function assumptionLabelKey(code: AssumptionCode): string {
  switch (code) {
    case 'description-unverified':
      return 'project:mtAssumptionDescription';
    case 'assignee-unverified':
      return 'project:mtAssumptionAssignee';
    case 'due-unverified':
      return 'project:mtAssumptionDue';
    case 'likely':
      return 'project:mtAssumptionLikely';
    case 'local-engine':
      return 'project:mtAssumptionLocal';
    case 'title-missing':
      return 'project:mtAssumptionTitleMissing';
    default:
      return 'project:mtAssumptionNoQuote';
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function ProposalCard({
  row,
  busy,
  notice,
  onApprove,
  onReject,
}: {
  row: MeetingProposalReviewRow;
  busy: boolean;
  notice: ActionNotice | null;
  onApprove: (row: MeetingProposalReviewRow) => void;
  onReject: (row: MeetingProposalReviewRow) => void;
}) {
  const { t } = useTranslation(['project', 'common']);
  const dueDay = row.dueDateIso ? localDayFromKey(row.dueDateIso) : null;
  const dueLabel = row.dueDateIso ? (dueDay ? formatDate(dueDay) : row.dueDateIso) : '';
  const sourceRef = row.sourceItemRef || row.sourceItemToken;
  const receiptReason =
    row.status === 'failed' || row.status === 'expired'
      ? row.failureReason
      : row.status === 'applied'
        ? row.resultSummary
        : '';

  return (
    <Card
      className="border shadow-none"
      data-testid="meeting-proposal-card"
      data-proposal-id={row.id}
      data-status={row.status}
      data-can-approve={row.canApprove ? 'true' : 'false'}
    >
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-medium text-sm" data-testid="meeting-proposal-title">
              {row.title || t('project:mtAssumptionTitleMissing')}
            </div>
            {row.description ? (
              <p className="text-xs text-muted-foreground mt-1 whitespace-pre-wrap">
                {row.description}
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Badge variant="outline" data-testid="meeting-proposal-review-status">
              {t(statusLabelKey(row.status))}
            </Badge>
            <Badge variant={row.certainty === 'confirmed' ? 'secondary' : 'outline'}>
              {t(certaintyLabelKey(row.certainty))}
            </Badge>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 text-xs">
          <div className="flex items-start gap-1.5">
            <User className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
            <div>
              <div className="text-muted-foreground">{t('project:mtFieldAssignee')}</div>
              <div>{row.assignee || t('project:mtNoAssignee')}</div>
              {row.assignee && row.evidence.assigneeQuote ? (
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  {t('project:mtAssigneeEvidence', { quote: row.evidence.assigneeQuote })}
                </div>
              ) : null}
            </div>
          </div>
          <div className="flex items-start gap-1.5">
            <CalendarDays className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
            <div>
              <div className="text-muted-foreground">{t('project:mtFieldDueDate')}</div>
              <div>{dueLabel || t('project:mtNoDueDate')}</div>
              {row.dueDateIso && row.evidence.dueQuote ? (
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  {t('project:mtDueEvidence', { quote: row.evidence.dueQuote })}
                  {row.evidence.dueBasis === 'meeting_date'
                    ? ` · ${t('project:mtDueBasisMeeting')}`
                    : ''}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="rounded-md border bg-muted/30 p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground mb-1">
            <Quote className="h-3.5 w-3.5" />
            {t('project:mtSourceQuote')}
          </div>
          <blockquote
            className="text-xs leading-relaxed border-l-2 pl-2"
            data-testid="meeting-proposal-quote"
          >
            {row.quote || t('project:mtAssumptionNoQuote')}
          </blockquote>
          <div className="mt-1.5 text-[11px] text-muted-foreground">
            {t('project:mtSourceReference', {
              ref: sourceRef || t('project:mtSourceReferenceUnknown'),
            })}
          </div>
        </div>

        {row.assumptions.length > 0 ? (
          <div
            className="rounded-md border border-amber-200 bg-amber-50/70 p-2.5 text-xs"
            data-testid="meeting-proposal-assumptions"
          >
            <div className="flex items-center gap-1.5 font-medium text-amber-800 mb-1">
              <AlertTriangle className="h-3.5 w-3.5" />
              {t('project:mtAssumptionTitle')}
            </div>
            <ul className="list-disc pl-4 space-y-0.5 text-amber-900">
              {row.assumptions.map((code) => (
                <li key={code} data-testid="meeting-proposal-assumption">
                  {t(assumptionLabelKey(code))}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span>
            {t('project:mtReconciliation')}: {t(reconciliationLabelKey(row.reconciliation))}
          </span>
          {row.extractionEngine ? (
            <span>
              {t('project:mtEngine')}:{' '}
              {row.extractionEngine === 'cloud'
                ? t('project:mtEngineCloud')
                : row.extractionEngine === 'local'
                  ? t('project:mtEngineLocal')
                  : row.extractionEngine}
            </span>
          ) : null}
          {row.extractionVersion ? <span>{row.extractionVersion}</span> : null}
        </div>

        {!row.matchesContext ? (
          <div
            className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive"
            data-testid="meeting-proposal-wrong-project"
          >
            <ShieldAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            {t('project:mtWrongProject')}
          </div>
        ) : null}

        {row.status !== 'pending' ? (
          <div
            className="rounded-md border p-2 text-xs"
            data-testid="meeting-proposal-receipt"
            data-receipt-status={row.status}
          >
            <span className="font-medium">{t('project:mtReceipt')}: </span>
            {t(statusLabelKey(row.status))}
            {receiptReason ? ` — ${receiptReason}` : ''}
            {row.status === 'applied' && row.resultId ? (
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {t('project:mtAppliedTask', {
                  title: row.resultSummary || row.title,
                  id: row.resultId,
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {notice && notice.proposalId === row.id ? (
          <div
            className={`rounded-md border p-2 text-xs ${
              notice.ok
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : 'border-destructive/30 bg-destructive/5 text-destructive'
            }`}
            data-testid="meeting-proposal-action-notice"
            data-notice-status={notice.status}
          >
            {notice.message}
          </div>
        ) : null}

        {row.canApprove || row.canReject ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {row.canApprove ? (
              <Button
                size="sm"
                className="h-8 text-xs gap-1.5"
                disabled={busy}
                data-testid="meeting-proposal-approve"
                onClick={() => onApprove(row)}
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                {busy ? t('project:mtApproving') : t('project:mtApprove')}
              </Button>
            ) : null}
            {row.canReject ? (
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs gap-1.5"
                disabled={busy}
                data-testid="meeting-proposal-reject"
                onClick={() => onReject(row)}
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <XCircle className="h-3.5 w-3.5" />
                )}
                {busy ? t('project:mtRejecting') : t('project:mtReject')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function MeetingTaskProposalReviewPanel({
  meeting,
  projectName = '',
  autoRunIfEmpty = true,
  deps,
}: {
  meeting: MeetingTaskReviewTarget;
  projectName?: string;
  autoRunIfEmpty?: boolean;
  deps?: MeetingTaskReviewDeps;
}) {
  const { t } = useTranslation(['project', 'common']);
  const resolvedDeps = useMemo(() => deps ?? defaultMeetingTaskReviewDeps(), [deps]);
  const conversationId = useMemo(
    () => meetingExtractionConversationId(meeting.id),
    [meeting.id],
  );

  const [initialising, setInitialising] = useState(true);
  const [running, setRunning] = useState(false);
  const [extraction, setExtraction] = useState<MeetingTaskExtractionResult | null>(null);
  const [runError, setRunError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [proposals, setProposals] = useState<AtlasActionProposal[]>([]);
  const [page, setPage] = useState<MeetingProposalPage | null>(null);
  const [reconcile, setReconcile] = useState<MeetingProposalReconcileResult | null>(null);
  const [reconcileError, setReconcileError] = useState('');
  const [recovery, setRecovery] = useState<MeetingProposalRecoveryResult | null>(null);
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const autoRunKeyRef = useRef('');

  const context = useMemo(
    () => ({ meetingId: meeting.id, projectId: meeting.projectId }),
    [meeting.id, meeting.projectId],
  );

  const refreshProposals = useCallback(
    async (reconcileFirst: boolean): Promise<MeetingProposalPage> => {
      setLoadError('');
      if (reconcileFirst) {
        try {
          const result = await resolvedDeps.reconcile(meeting.id);
          if (mountedRef.current) {
            setReconcile(result);
            setReconcileError('');
          }
        } catch (error) {
          if (mountedRef.current) {
            setReconcile(null);
            setReconcileError(errorText(error));
          }
        }
      }
      const loaded = await resolvedDeps.listProposals(
        meeting.id,
        0,
        MEETING_PROPOSAL_REVIEW_PAGE_SIZE,
      );
      if (mountedRef.current) {
        setProposals(Array.isArray(loaded.items) ? loaded.items : []);
        setPage(loaded);
      }
      return loaded;
    },
    [meeting.id, resolvedDeps],
  );

  const runExtraction = useCallback(async () => {
    if (!meeting.id || !meeting.projectId) {
      setRunError(t('project:mtNoProject'));
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setRunError('');
    try {
      const result = await resolvedDeps.extract({
        meetingId: meeting.id,
        projectId: meeting.projectId,
        surface: 'interactive',
        conversationId,
        signal: controller.signal,
      });
      if (!mountedRef.current) return;
      setExtraction(result);
      try {
        await refreshProposals(true);
      } catch (error) {
        if (mountedRef.current) setLoadError(errorText(error));
      }
    } catch (error) {
      if (mountedRef.current) setRunError(errorText(error));
    } finally {
      if (mountedRef.current) setRunning(false);
    }
  }, [conversationId, meeting.id, meeting.projectId, refreshProposals, resolvedDeps, t]);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const initialise = async () => {
      setInitialising(true);
      setExtraction(null);
      setRunError('');
      setNotice(null);
      try {
        const recovered = await resolvedDeps.recover(meeting.id);
        if (!cancelled && mountedRef.current) setRecovery(recovered);
      } catch {
        // Recovery is a bounded best-effort read; the proposal list below is
        // still authoritative and is always loaded.
      }
      try {
        await refreshProposals(true);
      } catch (error) {
        if (!cancelled && mountedRef.current) setLoadError(errorText(error));
      }
      if (!cancelled && mountedRef.current) setInitialising(false);
    };

    void initialise();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      // Do NOT abort an extraction on a StrictMode remount. The guard below
      // keeps the run single-flight per meeting; a real close simply stops the
      // panel from publishing state, and the bounded extraction finishes on its
      // own. A manual re-run aborts the previous request explicitly.
    };
  }, [meeting.id, refreshProposals, resolvedDeps]);

  // One automatic extraction per opened meeting, only when the durable list is
  // genuinely empty. Revisiting an existing review shows the stored proposals
  // without spending a provider call; the explicit button re-runs it.
  useEffect(() => {
    const key = `${meeting.id}|${meeting.projectId}`;
    if (autoRunKeyRef.current === key) return;
    if (!autoRunIfEmpty || initialising || running || loadError || !page) return;
    if (proposalPageCoverage(page.total, page.items?.length ?? 0).total > 0) return;
    autoRunKeyRef.current = key;
    void runExtraction();
  }, [autoRunIfEmpty, initialising, loadError, meeting.id, meeting.projectId, page, runExtraction, running]);

  const loadMore = async () => {
    const shown = proposals.length;
    setLoadingMore(true);
    try {
      const next = await resolvedDeps.listProposals(
        meeting.id,
        shown,
        MEETING_PROPOSAL_REVIEW_PAGE_SIZE,
      );
      if (!mountedRef.current) return;
      const items = Array.isArray(next.items) ? next.items : [];
      setProposals((current) => {
        const seen = new Set(current.map((p) => p.id));
        return [...current, ...items.filter((p) => !seen.has(p.id))];
      });
      setPage(next);
    } catch (error) {
      if (mountedRef.current) setLoadError(errorText(error));
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  };

  const approve = async (row: MeetingProposalReviewRow) => {
    if (!row.canApprove || busyId) return;
    setBusyId(row.id);
    try {
      const result = await resolvedDeps.approve(row.id, {
        reviewProjectId: meeting.projectId,
      });
      if (!mountedRef.current) return;
      setNotice({
        proposalId: row.id,
        ok: result.ok,
        status: result.status,
        message: result.message,
      });
      try {
        await refreshProposals(true);
      } catch (error) {
        if (mountedRef.current) setLoadError(errorText(error));
      }
    } catch (error) {
      if (mountedRef.current) {
        setNotice({
          proposalId: row.id,
          ok: false,
          status: 'failed',
          message: errorText(error),
        });
      }
    } finally {
      if (mountedRef.current) setBusyId('');
    }
  };

  const reject = async (row: MeetingProposalReviewRow) => {
    if (!row.canReject || busyId) return;
    setBusyId(row.id);
    try {
      const accepted = await resolvedDeps.reject(row.id);
      if (!mountedRef.current) return;
      setNotice({
        proposalId: row.id,
        ok: accepted,
        status: accepted ? 'denied' : '',
        message: accepted ? t('project:mtRejectSuccess') : t('project:mtRejectFailed'),
      });
      try {
        await refreshProposals(true);
      } catch (error) {
        if (mountedRef.current) setLoadError(errorText(error));
      }
    } catch (error) {
      if (mountedRef.current) {
        setNotice({
          proposalId: row.id,
          ok: false,
          status: 'failed',
          message: errorText(error),
        });
      }
    } finally {
      if (mountedRef.current) setBusyId('');
    }
  };

  const rows = useMemo(
    () => buildMeetingProposalReviewRows(proposals, context, reconcile),
    [context, proposals, reconcile],
  );
  const state = describeExtractionReview({
    extraction,
    preparing: initialising && !running,
    running,
    error: runError,
  });
  const coverage = proposalPageCoverage(page?.total ?? proposals.length, proposals.length);
  const showStateCard = loadError
    ? state.phase !== 'idle' && state.phase !== 'preparing'
    : state.phase !== 'idle' || proposals.length === 0;

  return (
    <div className="space-y-4" data-testid="meeting-task-review">
      <div>
        <div className="text-sm font-medium">{t('project:mtReviewTitle')}</div>
        <p className="text-xs text-muted-foreground mt-0.5">
          {t('project:mtReviewDescription', {
            title: meeting.title || meeting.date,
            project: projectName || meeting.projectId,
          })}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className="h-8 text-xs gap-1.5"
          disabled={running || initialising || !meeting.projectId}
          data-testid="meeting-task-find"
          onClick={() => void runExtraction()}
        >
          {running ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : extraction ? (
            <RefreshCw className="h-3.5 w-3.5" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {running
            ? t('project:mtRunning')
            : extraction
              ? t('project:mtRunAgain')
              : t('project:mtExtractNow')}
        </Button>
        {!meeting.projectId ? (
          <span className="text-xs text-destructive">{t('project:mtNoProject')}</span>
        ) : null}
      </div>

      {showStateCard ? (
        <div
          className="rounded-md border p-3 text-xs space-y-1"
          data-testid="meeting-task-extraction-state"
          data-state={state.phase}
        >
          <div className="flex items-center gap-1.5 font-medium">
            {state.phase === 'analyzing' || state.phase === 'preparing' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : state.phase === 'candidates' ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            ) : state.phase === 'failed' || state.phase === 'refused' ? (
              <AlertCircle className="h-3.5 w-3.5 text-destructive" />
            ) : state.phase === 'partial' || state.phase === 'none' ? (
              <Info className="h-3.5 w-3.5 text-muted-foreground" />
            ) : (
              <FileText className="h-3.5 w-3.5 text-muted-foreground" />
            )}
            {state.phase === 'preparing'
              ? t('project:mtStatePreparing')
              : state.phase === 'analyzing'
                ? t('project:mtStateAnalyzing')
                : state.phase === 'candidates'
                  ? t('project:mtStateCandidates')
                  : state.phase === 'partial'
                    ? t('project:mtStatePartial')
                    : state.phase === 'none'
                      ? t('project:mtStateNone')
                      : state.phase === 'refused'
                        ? t('project:mtStateRefused')
                        : state.phase === 'failed'
                          ? t('project:mtStateFailed')
                          : state.phase === 'cancelled'
                            ? t('project:mtStateCancelled')
                            : t('project:mtStateIdle')}
          </div>
          {state.message ? <div className="text-muted-foreground">{state.message}</div> : null}
          {extraction ? (
            <div className="text-[11px] text-muted-foreground">
              {t('project:mtCoverageCandidates', {
                examined: extraction.candidatesExamined,
                total: extraction.candidatesTotal,
              })}
              {' · '}
              {t('project:mtCoverageHistory', {
                state: extraction.historyComplete
                  ? t('project:mtCoverageHistoryComplete')
                  : t('project:mtCoverageHistoryIncomplete'),
              })}
            </div>
          ) : null}
          {reconcileError ? (
            <div className="text-[11px] text-destructive">
              {t('project:mtReconcileError', { error: reconcileError })}
            </div>
          ) : null}
        </div>
      ) : null}

      {recovery &&
      (recovery.reconciledApplied > 0 || recovery.failed > 0 || recovery.truncated) ? (
        <div
          className="rounded-md border border-blue-200 bg-blue-50/60 p-2.5 text-xs text-blue-900 space-y-0.5"
          data-testid="meeting-task-recovery"
        >
          <div className="font-medium">{t('project:mtRecoveryTitle')}</div>
          {recovery.reconciledApplied > 0 ? (
            <div>{t('project:mtRecoveryReconciled', { n: recovery.reconciledApplied })}</div>
          ) : null}
          {recovery.failed > 0 ? (
            <div>{t('project:mtRecoveryFailed', { n: recovery.failed })}</div>
          ) : null}
          {recovery.truncated ? <div>{t('project:mtRecoveryTruncated')}</div> : null}
        </div>
      ) : null}

      {loadError ? (
        <div
          className="rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive"
          data-testid="meeting-task-load-error"
        >
          {t('project:mtLoadFailed', { error: loadError })}
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <div className="font-medium">{t('project:mtProposalsTitle', { n: coverage.total })}</div>
            {coverage.truncated ? (
              <span className="text-muted-foreground">
                {t('project:mtPageTruncated', {
                  shown: coverage.shown,
                  total: coverage.total,
                })}
              </span>
            ) : null}
          </div>
          {rows.map((row) => (
            <ProposalCard
              key={row.id}
              row={row}
              busy={busyId === row.id}
              notice={notice}
              onApprove={(next) => void approve(next)}
              onReject={(next) => void reject(next)}
            />
          ))}
          {coverage.truncated ? (
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={loadingMore}
              data-testid="meeting-task-load-more"
              onClick={() => void loadMore()}
            >
              {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {t('project:mtLoadMore')}
            </Button>
          ) : null}
        </div>
      ) : (
        <div
          className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground"
          data-testid="meeting-task-empty"
        >
          {t('project:mtNoProposalsYet')}
        </div>
      )}

      {extraction && extraction.dispositions.length > 0 ? (
        <div className="space-y-1" data-testid="meeting-task-dispositions">
          <div className="text-xs font-medium">{t('project:mtDispositionsTitle')}</div>
          {extraction.dispositions.map((item, index) => (
            <div
              key={`${item.proposalId || item.itemToken}:${item.disposition}:${index}`}
              className="text-xs text-muted-foreground"
            >
              {item.title || item.itemToken} —{' '}
              <span className="font-mono text-[10px]">{item.disposition}</span>
              {item.reason ? ` — ${item.reason}` : ''}
            </div>
          ))}
        </div>
      ) : null}

      {extraction && extraction.reportOnly.length > 0 ? (
        <div className="space-y-1" data-testid="meeting-task-report-only">
          <div className="text-xs font-medium">{t('project:mtReportOnlyTitle')}</div>
          {extraction.reportOnly.map((item) => (
            <div key={`${item.candidateNumber}:${item.itemToken}`} className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{item.title}</span> — “{item.quote}”
            </div>
          ))}
        </div>
      ) : null}

      {extraction && extraction.refusals.length > 0 ? (
        <div className="space-y-1" data-testid="meeting-task-refusals">
          <div className="text-xs font-medium">{t('project:mtRefusalsTitle')}</div>
          {extraction.refusals.map((refusal, index) => (
            <div
              key={`${refusal.candidateNumber ?? 'x'}:${refusal.code}:${index}`}
              className="text-xs text-muted-foreground"
            >
              {refusal.candidateNumber != null ? `#${refusal.candidateNumber} ` : ''}
              <span className="font-mono text-[10px]">{refusal.code}</span> — {refusal.reason}
            </div>
          ))}
        </div>
      ) : null}

      {extraction && extraction.needsReview.length > 0 ? (
        <div className="space-y-1" data-testid="meeting-task-needs-review">
          <div className="text-xs font-medium">{t('project:mtNeedsReviewTitle')}</div>
          {extraction.needsReview.map((item, index) => (
            <div key={`${item.itemRef}:${index}`} className="text-xs text-muted-foreground">
              {item.itemRef || item.itemNo || '—'} — {item.reason}
            </div>
          ))}
          {extraction.needsReviewOmitted > 0 ? (
            <div className="text-[11px] text-muted-foreground">
              {t('project:mtNeedsReviewOmitted', { n: extraction.needsReviewOmitted })}
            </div>
          ) : null}
        </div>
      ) : null}

      {extraction && extraction.dateObservations.length > 0 ? (
        <div className="space-y-1" data-testid="meeting-task-date-observations">
          <div className="text-xs font-medium">{t('project:mtDateObservationsTitle')}</div>
          {extraction.dateObservations.map((observation, index) => (
            <div key={`${observation.status}:${index}`} className="text-xs text-muted-foreground">
              <span className="font-mono text-[10px]">{observation.status}</span> —{' '}
              {observation.reason}
            </div>
          ))}
        </div>
      ) : null}

      <CloudConsentBar conversationId={conversationId} />
    </div>
  );
}

export function MeetingTaskProposalReview({
  open,
  onOpenChange,
  meeting,
  projectName = '',
  autoRunIfEmpty = true,
  deps,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meeting: MeetingTaskReviewTarget | null;
  projectName?: string;
  /**
   * Existing behaviour, unchanged by default: opening a review runs ONE
   * extraction when the durable list is genuinely empty. The ONE ATLAS 1D
   * handoff passes `false` so opening its card cannot start a provider call —
   * extraction stays the user's explicit action inside the panel.
   */
  autoRunIfEmpty?: boolean;
  deps?: MeetingTaskReviewDeps;
}) {
  const { t } = useTranslation(['project', 'common']);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4" />
            {t('project:mtReviewTitle')}
          </DialogTitle>
          <DialogDescription>
            {meeting
              ? t('project:mtMeetingReference', {
                  title: meeting.title || meeting.date,
                  date: meeting.date || '—',
                })
              : t('project:mtNoMeeting')}
          </DialogDescription>
        </DialogHeader>
        {meeting ? (
          <MeetingTaskProposalReviewPanel
            meeting={meeting}
            projectName={projectName}
            autoRunIfEmpty={autoRunIfEmpty}
            deps={deps}
          />
        ) : null}
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t('project:mtClose')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
