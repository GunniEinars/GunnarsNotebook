/**
 * "New project information" — the surface where ambient Atlas meets the PM.
 *
 * Three sections, and the split is the whole product decision:
 *
 *   1. NEEDS CLASSIFICATION — Atlas could not decide which project a message is
 *      about, so it asks. Nothing is inferred from an ambiguous message; the
 *      answer is the PM's, and once given it is remembered for the whole thread.
 *   2. PROPOSED UPDATES — validated changes to real register rows, with the
 *      evidence, the current value and the proposed value, each approved
 *      separately. Whatever is approved executes through the ordinary executor
 *      and is re-checked for staleness first.
 *   3. INFORMATION — what Atlas understood that requires no decision.
 *
 * It never shows raw mail. A message appears here because it concerns a project,
 * and it appears with its evidence attached — the alternative is a second inbox,
 * which is exactly what a PM already has too many of.
 */

import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Check, Clock, Inbox, Mail, Sparkles, Video, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { useToast } from '../ui/toast';
import { formatDate, formatDateTime } from '../../lib/dateFormat';
import { appError } from '../../store/useLogStore';
import { DATA_CHANGED_EVENT } from '../../lib/constants';
import { ipc } from '../../lib/ipc';
import {
  approveAndApplyProposal,
  deferProposal,
  denyProposal,
  restoreProposal,
} from '../../lib/actionProposals';
import {
  fetchEntityRow,
  loadCommunicationProposals,
  parseCandidates,
  parseStoredAnalysis,
  resolveCommunicationProject,
  senderDisplay,
} from '../../lib/communications';
import type { Communication } from '../../lib/communications';
import type { AtlasActionProposal } from '../../lib/bindings';
import {
  findLaterThreadReply,
  findPossibleExistingRecord,
  findSimilarPendingProposal,
  type ExistingRecordHint,
  type LaterReplyHint,
  type SimilarProposalHint,
} from '../../lib/communications/proposalReview';
import { CommunicationDetailDialog } from './CommunicationDetailDialog';
import { ConfirmDialog } from '../ui/confirm-dialog';

/** Proposal headline per action, in the UI's own language. */
const ACTION_LABEL_KEY: Record<string, string> = {
  mark_rfi_answered: 'communications:actionMarkRfiAnswered',
  update_deliverable_date: 'communications:actionMoveDeliverable',
  update_task_date: 'communications:actionMoveTask',
  update_task_status: 'communications:actionChangeTaskStatus',
  create_task: 'communications:actionCreateTask',
  create_risk: 'communications:actionRaiseRisk',
};

const ENTITY_LABEL_KEY: Record<string, string> = {
  rfi: 'communications:entityRfi',
  deliverable: 'communications:entityDeliverable',
  task: 'communications:entityTask',
  risk: 'communications:entityRisk',
};

const CONFIDENCE_KEY: Record<string, string> = {
  confirmed: 'communications:confidenceConfirmed',
  likely: 'communications:confidenceLikely',
  watch: 'communications:confidenceWatch',
  uncertain: 'communications:confidenceUncertain',
};

interface ProposalRow {
  proposal: AtlasActionProposal;
  communication: Communication | null;
  /** The live row the proposal is about, for the `Current` column. */
  currentRow: Record<string, any> | null;
  currentText: string;
  proposedText: string;
  /** A likely existing row a CREATE would duplicate — a hint, never a block. */
  possibleExisting: ExistingRecordHint | null;
  /** The newest later sibling in the source thread — it may already answer this. */
  laterReply: LaterReplyHint | null;
  /** Another pending creation in this project that describes the same action. */
  similarPending: SimilarProposalHint | null;
}

export function ProjectIntelligencePanel() {
  const { t } = useTranslation(['communications', 'common']);
  const toast = useToast();
  const navigate = useNavigate();

  const [rows, setRows] = React.useState<ProposalRow[]>([]);
  const [deferredRows, setDeferredRows] = React.useState<ProposalRow[]>([]);
  const [ambiguous, setAmbiguous] = React.useState<Communication[]>([]);
  const [information, setInformation] = React.useState<Communication[]>([]);
  const [projectNames, setProjectNames] = React.useState<Map<string, string>>(new Map());
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [busyProjectId, setBusyProjectId] = React.useState<string | null>(null);
  const [openSourceId, setOpenSourceId] = React.useState<string | null>(null);
  const [showDeferred, setShowDeferred] = React.useState(false);
  const [confirmReject, setConfirmReject] = React.useState<{
    projectId: string;
    projectName: string;
    proposals: AtlasActionProposal[];
  } | null>(null);
  const hasLoadedRef = React.useRef(false);

  const load = React.useCallback(async () => {
    try {
      const [proposals, deferredProposals, ambiguousRows, recent, projects] = await Promise.all([
        loadCommunicationProposals({ status: 'pending', limit: 200 }),
        loadCommunicationProposals({ status: 'deferred', limit: 200 }),
        ipc.communication.list(undefined, 'ambiguous', undefined, undefined, 20).catch(() => []),
        ipc.communication.list(undefined, undefined, undefined, undefined, 200).catch(() => []),
        ipc.project.list().catch(() => []),
      ]);

      const names = new Map<string, string>();
      for (const project of projects ?? []) names.set(String(project.id), String(project.name ?? ''));
      setProjectNames(names);

      const byId = new Map<string, Communication>((recent ?? []).map((c) => [c.id, c]));

      // Existing rows for the "possible duplicate" hint. One read per project,
      // not one per proposal; a proposal review is a read-only surface and must
      // never become a write or a per-row IPC storm.
      const projectIds = [
        ...new Set(
          [...proposals, ...deferredProposals]
            .map((p) => String(p.projectId ?? ''))
            .filter(Boolean),
        ),
      ];
      const tasksByProject = new Map<string, Array<Record<string, any>>>();
      const risksByProject = new Map<string, Array<Record<string, any>>>();
      await Promise.all(
        projectIds.map(async (projectId) => {
          const [projectTasks, projectRisks] = await Promise.all([
            ipc.task.list(projectId).catch(() => []),
            ipc.risk.list(projectId).catch(() => []),
          ]);
          tasksByProject.set(projectId, (projectTasks ?? []) as Array<Record<string, any>>);
          risksByProject.set(projectId, (projectRisks ?? []) as Array<Record<string, any>>);
        }),
      );

      const allForComparison = [...proposals, ...deferredProposals];
      const buildRow = async (proposal: AtlasActionProposal): Promise<ProposalRow> => {
        const communication = byId.get(proposal.sourceCommunicationId) ?? null;
        const live =
          proposal.projectId && proposal.targetId
            ? await fetchEntityRow(proposal.targetType as any, proposal.projectId, proposal.targetId)
            : null;
        const projectId = String(proposal.projectId ?? '');
        return {
          proposal,
          communication,
          currentRow: live,
          currentText: describeCurrent(proposal, live),
          proposedText: describeProposed(proposal, t),
          possibleExisting: findPossibleExistingRecord(
            proposal,
            tasksByProject.get(projectId) ?? [],
            risksByProject.get(projectId) ?? [],
          ),
          laterReply: findLaterThreadReply(proposal, recent ?? []),
          similarPending: findSimilarPendingProposal(proposal, allForComparison),
        };
      };

      const built = await Promise.all(proposals.map(buildRow));
      const builtDeferred = await Promise.all(deferredProposals.map(buildRow));
      setRows(built);
      setDeferredRows(builtDeferred);
      setAmbiguous(ambiguousRows ?? []);

      // Information: an analysis that produced only readings, no proposed change.
      const proposedSources = new Set(
        [...proposals, ...deferredProposals].map((p) => p.sourceCommunicationId),
      );
      setInformation(
        (recent ?? [])
          .filter((c) => c.analysisState === 'analyzed' && !proposedSources.has(c.id))
          .filter((c) => {
            const analysis = parseStoredAnalysis(c.analysisJson);
            return !!analysis && (analysis.findings.length > 0 || !!analysis.summary);
          })
          .slice(0, 5),
      );
    } catch (e) {
      appError('[Communications]', 'Could not load new project information', { error: String(e) });
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void load();
    const handler = () => void load();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  const approve = async (proposal: AtlasActionProposal) => {
    setBusyId(proposal.id);
    try {
      const result = await approveAndApplyProposal(proposal.id);
      if (result.ok) toast.success(t('communications:appliedToast'), result.message);
      else if (result.status === 'expired') toast.error(t('communications:expiredToast'), result.message);
      else toast.error(t('communications:failedToast'), result.message);
      await load();
    } finally {
      setBusyId(null);
    }
  };

  /**
   * ONE approval step for a reviewed project: apply every pending proposed
   * update for that project through the SAME `approveAndApplyProposal` the
   * per-row button uses. Each proposal is revalidated, claimed exactly once,
   * executed by the ONE executor and read back by `wasApplied`; a duplicate the
   * register already holds is reported as "already recorded", never as a new row.
   */
  const approveAllForProject = async (projectId: string, proposals: AtlasActionProposal[]) => {
    if (proposals.length === 0) return;
    setBusyProjectId(projectId);
    let applied = 0;
    let existing = 0;
    let expired = 0;
    let failed = 0;
    try {
      for (const proposal of proposals) {
        const result = await approveAndApplyProposal(proposal.id);
        if (result.ok) applied += 1;
        else if (result.status === 'existing') existing += 1;
        else if (result.status === 'expired') expired += 1;
        else failed += 1;
      }
      const message = t('communications:approveAllResult', { applied, existing, expired, failed });
      if (failed > 0) toast.error(t('communications:failedToast'), message);
      else toast.success(t('communications:appliedToast'), message);
    } finally {
      setBusyProjectId(null);
      await load();
    }
  };

  /**
   * Set a whole project's pending set aside. DEFER decides nothing: it records
   * "not now", applies no project change, and every row is restorable. It is the
   * third group action a 55-item review needs beside approve-all and reject-all;
   * approving everything must never be the only practical way to clear the list.
   */
  const deferAllForProject = async (projectId: string, proposals: AtlasActionProposal[]) => {
    if (proposals.length === 0) return;
    setBusyProjectId(projectId);
    let deferred = 0;
    let failed = 0;
    try {
      for (const proposal of proposals) {
        const ok = await deferProposal(proposal.id);
        if (ok) deferred += 1;
        else failed += 1;
      }
      const message = t('communications:deferAllResult', { deferred, failed });
      if (failed > 0) toast.error(t('communications:failedToast'), message);
      else toast.success(t('communications:deferredToast'), message);
    } finally {
      setBusyProjectId(null);
      await load();
    }
  };

  /** Reject every pending proposal in one selected project. Requires confirm. */
  const rejectAllForProject = async (projectId: string, proposals: AtlasActionProposal[]) => {
    if (proposals.length === 0) return;
    setBusyProjectId(projectId);
    let rejected = 0;
    let failed = 0;
    try {
      for (const proposal of proposals) {
        const ok = await denyProposal(proposal.id);
        if (ok) rejected += 1;
        else failed += 1;
      }
      const message = t('communications:rejectAllResult', { rejected, failed });
      if (failed > 0) toast.error(t('communications:failedToast'), message);
      else toast.success(t('communications:declinedToast'), message);
    } finally {
      setBusyProjectId(null);
      await load();
    }
  };

  const defer = async (proposal: AtlasActionProposal) => {
    setBusyId(proposal.id);
    try {
      const ok = await deferProposal(proposal.id);
      if (ok) toast.success(t('communications:deferredToast'));
      else toast.error(t('communications:failedToast'), t('communications:deferFailedDetail'));
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const restore = async (proposal: AtlasActionProposal) => {
    setBusyId(proposal.id);
    try {
      const ok = await restoreProposal(proposal.id);
      if (ok) toast.success(t('communications:restoredToast'));
      else toast.error(t('communications:failedToast'), t('communications:restoreFailedDetail'));
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const decline = async (proposal: AtlasActionProposal) => {
    setBusyId(proposal.id);
    try {
      // `denyProposal` returns false when the write did not land (it logs the
      // reason). Toasting success on a refusal is the exact failure this app
      // forbids: the user walks away believing a proposal was dismissed while
      // it is still pending and still approvable.
      const denied = await denyProposal(proposal.id);
      if (denied) toast.success(t('communications:declinedToast'));
      else toast.error(t('communications:failedToast'), t('communications:declineFailedDetail'));
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const classify = async (communicationId: string, projectId: string | null) => {
    setBusyId(communicationId);
    try {
      const result = await resolveCommunicationProject(communicationId, projectId);
      if (!result.ok) {
        // The message could not be read or written; saying "linked" here would
        // leave the item in the queue with the user believing it was filed.
        appError('[Communications]', 'Could not file the message', { communicationId, projectId });
        toast.error(t('communications:failedToast'), t('communications:classifyFailedDetail'));
      } else {
        toast.success(projectId ? t('communications:linkedToProject', { project: projectNames.get(projectId) ?? '' }) : t('communications:notProjectRelated'));
      }
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const openEntity = (proposal: AtlasActionProposal) => {
    if (proposal.targetType === 'rfi') navigate('/rfis');
    else if (proposal.targetType === 'task') navigate('/tasks');
    else if (proposal.targetType === 'deliverable' && proposal.projectId)
      navigate(`/projects/${proposal.projectId}?tab=deliverables`);
    else if (proposal.targetType === 'risk') navigate('/risks');
  };

  const openExisting = (kind: 'task' | 'risk') => {
    navigate(kind === 'task' ? '/tasks' : '/risks');
  };

  // First-paint gate: a data refresh must not tear the surface down under the
  // user's hands (the continuity contract), so the spinner is only for the very
  // first load.
  if (loading && !hasLoadedRef.current) {
    return (
      <section className="rounded-xl border bg-card p-6" data-testid="project-intelligence">
        <p className="text-sm text-muted-foreground">{t('communications:panelLoading')}</p>
      </section>
    );
  }

  const nothingToShow =
    rows.length === 0 && deferredRows.length === 0 && ambiguous.length === 0 && information.length === 0;

  // One approval step per project, so a reviewed project's change set is one
  // decision rather than a click per row. Rows without a project stay a group of
  // their own and are never applied as part of a project's set.
  const proposedGroups: Array<{
    projectId: string;
    projectName: string;
    rows: typeof rows;
  }> = [];
  {
    const byProject = new Map<string, (typeof proposedGroups)[number]>();
    for (const row of rows) {
      const projectId = row.proposal.projectId ?? '';
      const key = projectId || '__no_project__';
      let group = byProject.get(key);
      if (!group) {
        group = {
          projectId,
          projectName: projectId
            ? projectNames.get(projectId) ?? projectId
            : t('communications:noProjectGroup'),
          rows: [],
        };
        byProject.set(key, group);
        proposedGroups.push(group);
      }
      group.rows.push(row);
    }
  }

  return (
    <section className="rounded-xl border bg-card p-6 space-y-5" data-testid="project-intelligence">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary/70" />
          {t('communications:panelTitle')}
        </h2>
        <p className="text-xs text-muted-foreground mt-0.5">{t('communications:panelSubtitle')}</p>
      </div>

      {nothingToShow ? (
        <p className="text-sm text-muted-foreground">{t('communications:panelEmpty')}</p>
      ) : null}

      {ambiguous.length > 0 ? (
        <div className="space-y-2" data-testid="needs-classification">
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600/80">
            {t('communications:sectionNeedsClassification')}
          </p>
          {ambiguous.map((communication) => {
            const candidates = parseCandidates(communication.associationCandidates);
            return (
              <div
                key={communication.id}
                className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3"
                data-testid="classification-card"
                data-communication-id={communication.id}
              >
                <p className="text-sm font-medium">{communication.subject}</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {communication.kind === 'meeting' ? <Video className="inline h-3 w-3" /> : <Mail className="inline h-3 w-3" />}{' '}
                  {senderDisplay(communication) || t('communications:unknownSender')} ·{' '}
                  {formatDateTime(communication.timestamp)}
                </p>
                <p className="text-[11px] text-muted-foreground/80 mt-1">{t('communications:classificationTitle')}</p>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {candidates.slice(0, 4).map((candidate) => (
                    <button
                      key={candidate.projectId}
                      type="button"
                      disabled={busyId === communication.id}
                      onClick={() => void classify(communication.id, candidate.projectId)}
                      className="rounded border border-border/60 px-2 py-0.5 text-[11px] font-medium hover:bg-muted/40 disabled:opacity-50"
                      data-testid="classify-project"
                    >
                      {candidate.projectName}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={busyId === communication.id}
                    onClick={() => void classify(communication.id, null)}
                    className="rounded border border-border/50 px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted/40 disabled:opacity-50"
                    data-testid="classify-not-project"
                  >
                    {t('communications:notProjectRelated')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpenSourceId(communication.id)}
                    className="ml-auto text-[11px] text-muted-foreground underline hover:text-foreground"
                  >
                    {t('communications:openSource')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="space-y-3" data-testid="proposed-updates">
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-600/80">
            {t('communications:sectionProposedUpdates')}
          </p>
          {proposedGroups.map((group) => (
            <div
              key={group.projectId || '__no_project__'}
              className="space-y-2"
              data-testid="proposal-project-group"
              data-project-id={group.projectId}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-foreground/80">
                  {group.projectName} · {group.rows.length}
                </p>
                <div className="flex flex-wrap items-center gap-1.5" data-testid="proposal-group-actions">
                  <button
                    type="button"
                    data-testid="approve-all-project"
                    data-project-id={group.projectId}
                    disabled={busyProjectId !== null || busyId !== null}
                    onClick={() =>
                      void approveAllForProject(
                        group.projectId,
                        group.rows.map((row) => row.proposal)
                      )
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded border border-sky-500/50 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium',
                      'hover:bg-sky-500/20 disabled:opacity-50',
                    )}
                  >
                    <Check className="h-3 w-3" />
                    {t(
                      group.rows.length === 1
                        ? 'communications:approveAllForProject_one'
                        : 'communications:approveAllForProject_other',
                      { n: group.rows.length, project: group.projectName }
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="defer-all-project"
                    data-project-id={group.projectId}
                    disabled={busyProjectId !== null || busyId !== null}
                    onClick={() =>
                      void deferAllForProject(
                        group.projectId,
                        group.rows.map((row) => row.proposal)
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-border/60 px-2 py-0.5 text-[11px] font-medium hover:bg-muted/40 disabled:opacity-50"
                  >
                    <Clock className="h-3 w-3" />
                    {t(
                      group.rows.length === 1
                        ? 'communications:deferAllForProject_one'
                        : 'communications:deferAllForProject_other',
                      { n: group.rows.length, project: group.projectName }
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="reject-all-project"
                    data-project-id={group.projectId}
                    disabled={busyProjectId !== null || busyId !== null}
                    onClick={() =>
                      setConfirmReject({
                        projectId: group.projectId,
                        projectName: group.projectName,
                        proposals: group.rows.map((row) => row.proposal),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-destructive/40 px-2 py-0.5 text-[11px] font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
                  >
                    <X className="h-3 w-3" />
                    {t(
                      group.rows.length === 1
                        ? 'communications:rejectAllForProject_one'
                        : 'communications:rejectAllForProject_other',
                      { n: group.rows.length, project: group.projectName }
                    )}
                  </button>
                </div>
              </div>
              {group.rows.map(({ proposal, communication, currentText, proposedText, possibleExisting, laterReply, similarPending }) => (
                <div
                  key={proposal.id}
                  className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3"
                  data-testid="communication-proposal"
                  data-proposal-id={proposal.id}
                  data-action-type={proposal.actionType}
                  data-project-id={proposal.projectId ?? ''}
                >
                  <p className="text-sm font-medium">
                    {t(ACTION_LABEL_KEY[proposal.actionType] ?? 'communications:sectionProposedUpdates')}
                  </p>
                  {communication ? (
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {communication.kind === 'meeting' ? t('communications:kindMeeting') : t('communications:kindEmail')} ·{' '}
                      {senderDisplay(communication) || t('communications:unknownSender')} ·{' '}
                      {formatDateTime(communication.timestamp)}
                    </p>
                  ) : null}
                  <p className="text-[11px] italic text-muted-foreground/80 mt-1">
                    {t('communications:evidence')}: “{proposal.evidenceText}”
                  </p>
                  <div className="grid grid-cols-2 gap-2 mt-1.5 text-[11px]">
                    <p className="text-muted-foreground">
                      {t('communications:currentValue')}: <span className="text-foreground">{currentText}</span>
                    </p>
                    <p className="text-muted-foreground">
                      {t('communications:proposedValue')}: <span className="font-medium text-foreground">{proposedText}</span>
                    </p>
                  </div>
                  {possibleExisting ? (
                    <p
                      className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300"
                      data-testid="possible-existing-record"
                      data-existing-kind={possibleExisting.kind}
                      data-existing-id={possibleExisting.id}
                    >
                      {t('communications:possibleExistingRecord')}:{' '}
                      <span className="font-medium">{possibleExisting.title}</span>{' '}
                      <button
                        type="button"
                        className="underline"
                        onClick={() => openExisting(possibleExisting.kind)}
                      >
                        {t('communications:openExisting')}
                      </button>
                    </p>
                  ) : null}
                  {similarPending ? (
                    <p
                      className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300"
                      data-testid="similar-pending-proposal"
                      data-similar-id={similarPending.id}
                      data-same-evidence={similarPending.sameEvidence ? 'true' : 'false'}
                    >
                      {t('communications:similarPendingProposal')}:{' '}
                      <span className="font-medium">{similarPending.title}</span>
                    </p>
                  ) : null}
                  {laterReply ? (
                    <p
                      className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300"
                      data-testid="later-thread-reply"
                      data-later-id={laterReply.id}
                    >
                      {t('communications:laterThreadReply', {
                        date: formatDateTime(laterReply.timestamp),
                        sender: laterReply.sender || t('communications:unknownSender'),
                      })}{' '}
                      <button
                        type="button"
                        className="underline"
                        onClick={() => setOpenSourceId(laterReply.id)}
                      >
                        {t('communications:openLaterReply')}
                      </button>
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <button
                      type="button"
                      data-testid="communication-approve"
                      disabled={busyId === proposal.id || busyProjectId !== null}
                      onClick={() => void approve(proposal)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium',
                        'hover:bg-sky-500/20 disabled:opacity-50',
                      )}
                    >
                      <Check className="h-3 w-3" /> {t('communications:approve')}
                    </button>
                    <button
                      type="button"
                      data-testid="communication-defer"
                      disabled={busyId === proposal.id || busyProjectId !== null}
                      onClick={() => void defer(proposal)}
                      className="inline-flex items-center gap-1 rounded border border-border/50 px-2 py-0.5 text-[11px] font-medium hover:bg-muted/40 disabled:opacity-50"
                    >
                      <Clock className="h-3 w-3" /> {t('communications:defer')}
                    </button>
                    <button
                      type="button"
                      data-testid="communication-decline"
                      disabled={busyId === proposal.id || busyProjectId !== null}
                      onClick={() => void decline(proposal)}
                      className="inline-flex items-center gap-1 rounded border border-border/50 px-2 py-0.5 text-[11px] font-medium hover:bg-muted/40 disabled:opacity-50"
                    >
                      <X className="h-3 w-3" /> {t('communications:decline')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpenSourceId(proposal.sourceCommunicationId)}
                      className="inline-flex items-center gap-1 rounded border border-border/50 px-2 py-0.5 text-[11px] font-medium hover:bg-muted/40"
                    >
                      <Inbox className="h-3 w-3" /> {t('communications:openSource')}
                    </button>
                    {proposal.targetType ? (
                      <button
                        type="button"
                        onClick={() => openEntity(proposal)}
                        className="rounded border border-border/50 px-2 py-0.5 text-[11px] font-medium hover:bg-muted/40"
                      >
                        {t('communications:openEntity', {
                          entity: t(ENTITY_LABEL_KEY[proposal.targetType] ?? 'communications:sectionInformation'),
                        })}
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : null}

      {information.length > 0 ? (
        <div className="space-y-2" data-testid="communication-information">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
            {t('communications:sectionInformation')}
          </p>
          {information.map((communication) => {
            const analysis = parseStoredAnalysis(communication.analysisJson);
            return (
              <div key={communication.id} className="rounded-lg border border-border/50 p-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">{communication.subject}</p>
                  <p className="shrink-0 text-[10px] text-muted-foreground/60">
                    <Clock className="inline h-3 w-3" /> {formatDate(communication.timestamp)}
                  </p>
                </div>
                {analysis?.summary ? (
                  <p className="text-muted-foreground/80 mt-0.5">{analysis.summary}</p>
                ) : null}
                {analysis?.findings.slice(0, 3).map((finding, index) => (
                  <p key={`${finding.kind}-${index}`} className="text-[11px] text-muted-foreground/70 mt-0.5">
                    {finding.entityLabel || finding.title || finding.kind}
                    {finding.status ? ` → ${finding.status}` : ''}
                    {finding.infoReason ? ` — ${finding.infoReason}` : ''}
                    {finding.certainty ? ` (${t(CONFIDENCE_KEY[finding.certainty] ?? 'communications:confidenceUncertain')})` : ''}
                  </p>
                ))}
                <button
                  type="button"
                  onClick={() => setOpenSourceId(communication.id)}
                  className="mt-1 text-[11px] text-muted-foreground underline hover:text-foreground"
                >
                  {t('communications:openSource')}
                </button>
              </div>
            );
          })}
        </div>
      ) : null}

      {deferredRows.length > 0 ? (
        <div className="space-y-2" data-testid="deferred-updates">
          <button
            type="button"
            data-testid="toggle-deferred"
            className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-widest text-muted-foreground/70 hover:text-foreground"
            onClick={() => setShowDeferred((value) => !value)}
          >
            <Clock className="h-3 w-3" />
            {showDeferred
              ? t('communications:hideDeferred', { n: deferredRows.length })
              : t('communications:showDeferred', { n: deferredRows.length })}
          </button>
          {showDeferred
            ? deferredRows.map(({ proposal, communication, proposedText, possibleExisting, laterReply, similarPending }) => (
                <div
                  key={proposal.id}
                  className="rounded-lg border border-border/60 bg-muted/20 p-3"
                  data-testid="deferred-proposal"
                  data-proposal-id={proposal.id}
                >
                  <p className="text-sm font-medium">
                    {t(ACTION_LABEL_KEY[proposal.actionType] ?? 'communications:sectionProposedUpdates')}
                  </p>
                  {communication ? (
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {senderDisplay(communication) || t('communications:unknownSender')} ·{' '}
                      {formatDateTime(communication.timestamp)}
                    </p>
                  ) : null}
                  <p className="text-[11px] italic text-muted-foreground/80 mt-1">
                    {t('communications:evidence')}: “{proposal.evidenceText}”
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {t('communications:proposedValue')}: <span className="text-foreground">{proposedText}</span>
                  </p>
                  {possibleExisting ? (
                    <p
                      className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300"
                      data-testid="possible-existing-record"
                      data-existing-kind={possibleExisting.kind}
                      data-existing-id={possibleExisting.id}
                    >
                      {t('communications:possibleExistingRecord')}:{' '}
                      <span className="font-medium">{possibleExisting.title}</span>{' '}
                      <button type="button" className="underline" onClick={() => openExisting(possibleExisting.kind)}>
                        {t('communications:openExisting')}
                      </button>
                    </p>
                  ) : null}
                  {similarPending ? (
                    <p
                      className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300"
                      data-testid="similar-pending-proposal"
                      data-similar-id={similarPending.id}
                      data-same-evidence={similarPending.sameEvidence ? 'true' : 'false'}
                    >
                      {t('communications:similarPendingProposal')}:{' '}
                      <span className="font-medium">{similarPending.title}</span>
                    </p>
                  ) : null}
                  {laterReply ? (
                    <p
                      className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300"
                      data-testid="later-thread-reply"
                      data-later-id={laterReply.id}
                    >
                      {t('communications:laterThreadReply', {
                        date: formatDateTime(laterReply.timestamp),
                        sender: laterReply.sender || t('communications:unknownSender'),
                      })}{' '}
                      <button type="button" className="underline" onClick={() => setOpenSourceId(laterReply.id)}>
                        {t('communications:openLaterReply')}
                      </button>
                    </p>
                  ) : null}
                  <button
                    type="button"
                    data-testid="communication-restore"
                    disabled={busyId === proposal.id || busyProjectId !== null}
                    onClick={() => void restore(proposal)}
                    className="mt-2 inline-flex items-center gap-1 rounded border border-border/60 px-2 py-0.5 text-[11px] font-medium hover:bg-muted/40 disabled:opacity-50"
                  >
                    {t('communications:restore')}
                  </button>
                </div>
              ))
            : null}
        </div>
      ) : null}

      <CommunicationDetailDialog
        communicationId={openSourceId}
        onOpenChange={(open) => !open && setOpenSourceId(null)}
      />

      <ConfirmDialog
        open={confirmReject !== null}
        onOpenChange={(open) => !open && setConfirmReject(null)}
        title={t('communications:confirmRejectAllTitle', {
          project: confirmReject?.projectName ?? '',
        })}
        description={t('communications:confirmRejectAllBody', {
          n: confirmReject?.proposals.length ?? 0,
        })}
        confirmText={t('communications:rejectAllConfirm')}
        variant="destructive"
        loading={busyProjectId !== null}
        onConfirm={() => {
          const target = confirmReject;
          if (!target) return;
          setConfirmReject(null);
          void rejectAllForProject(target.projectId, target.proposals);
        }}
      />
    </section>
  );
}

/** The live value the proposal would change, read from the row itself. */
function describeCurrent(proposal: AtlasActionProposal, row: Record<string, any> | null): string {
  if (!row) return '—';
  try {
    const args = JSON.parse(proposal.toolArgs || '{}');
    if (typeof args.status === 'string') return String(row.status ?? '—');
    if (args.plannedDue !== undefined) return row.plannedDue ? formatDate(row.plannedDue) : '—';
    if (args.plannedStart !== undefined) return row.plannedStart ? formatDate(row.plannedStart) : '—';
    if (args.dueDate !== undefined) return row.dueDate ? formatDate(row.dueDate) : '—';
    if (args.startDate !== undefined) return row.startDate ? formatDate(row.startDate) : '—';
    return row.title ? String(row.title) : '—';
  } catch {
    return '—';
  }
}

/** The frozen value the proposal would write. Never regenerated for display. */
function describeProposed(proposal: AtlasActionProposal, t: (key: string) => string): string {
  try {
    const args = JSON.parse(proposal.toolArgs || '{}');
    if (typeof args.status === 'string') return args.status;
    const date = args.plannedDue ?? args.dueDate ?? args.plannedStart ?? args.startDate;
    if (typeof date === 'number' && date > 0) return formatDate(date);
    if (typeof args.title === 'string') return args.title;
    return t('communications:noDateRecorded');
  } catch {
    return '—';
  }
}
