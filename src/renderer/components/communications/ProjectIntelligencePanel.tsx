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
  denyProposal,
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
import { CommunicationDetailDialog } from './CommunicationDetailDialog';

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
}

export function ProjectIntelligencePanel() {
  const { t } = useTranslation(['communications', 'common']);
  const toast = useToast();
  const navigate = useNavigate();

  const [rows, setRows] = React.useState<ProposalRow[]>([]);
  const [ambiguous, setAmbiguous] = React.useState<Communication[]>([]);
  const [information, setInformation] = React.useState<Communication[]>([]);
  const [projectNames, setProjectNames] = React.useState<Map<string, string>>(new Map());
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [openSourceId, setOpenSourceId] = React.useState<string | null>(null);
  const hasLoadedRef = React.useRef(false);

  const load = React.useCallback(async () => {
    try {
      const [proposals, ambiguousRows, recent, projects] = await Promise.all([
        loadCommunicationProposals({ status: 'pending', limit: 50 }),
        ipc.communication.list(undefined, 'ambiguous', undefined, undefined, 20).catch(() => []),
        ipc.communication.list(undefined, undefined, undefined, undefined, 40).catch(() => []),
        ipc.project.list().catch(() => []),
      ]);

      const names = new Map<string, string>();
      for (const project of projects ?? []) names.set(String(project.id), String(project.name ?? ''));
      setProjectNames(names);

      const byId = new Map<string, Communication>((recent ?? []).map((c) => [c.id, c]));
      const built: ProposalRow[] = [];
      for (const proposal of proposals) {
        const communication = byId.get(proposal.sourceCommunicationId) ?? null;
        const live =
          proposal.projectId && proposal.targetId
            ? await fetchEntityRow(proposal.targetType as any, proposal.projectId, proposal.targetId)
            : null;
        built.push({
          proposal,
          communication,
          currentRow: live,
          currentText: describeCurrent(proposal, live),
          proposedText: describeProposed(proposal, t),
        });
      }
      setRows(built);
      setAmbiguous(ambiguousRows ?? []);

      // Information: an analysis that produced only readings, no proposed change.
      const proposedSources = new Set(proposals.map((p) => p.sourceCommunicationId));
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

  const nothingToShow = rows.length === 0 && ambiguous.length === 0 && information.length === 0;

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
        <div className="space-y-2" data-testid="proposed-updates">
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-600/80">
            {t('communications:sectionProposedUpdates')}
          </p>
          {rows.map(({ proposal, communication, currentText, proposedText }) => (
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
                {proposal.projectId ? (
                  <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                    {projectNames.get(proposal.projectId) ?? ''}
                  </span>
                ) : null}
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
              <div className="flex flex-wrap gap-1.5 mt-2">
                <button
                  type="button"
                  data-testid="communication-approve"
                  disabled={busyId === proposal.id}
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
                  data-testid="communication-decline"
                  disabled={busyId === proposal.id}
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

      <CommunicationDetailDialog
        communicationId={openSourceId}
        onOpenChange={(open) => !open && setOpenSourceId(null)}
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
