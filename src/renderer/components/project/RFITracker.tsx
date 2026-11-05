import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Plus, Clock, CheckCircle2, XCircle, AlertTriangle,
  Edit2, Trash2, MessageSquare, HelpCircle, DollarSign,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { DatePicker } from '../ui/date-picker';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useToast } from '../ui/toast';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '../ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { emitDataChanged, DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import { ipc } from '../../lib/ipc';
import { AtlasMonitoringCell } from '../registers/AtlasMonitoringCell';
import type { Project } from '../../../shared/types';
import type { Rfi, RfiStatus, RfiPriority } from '../../pages/RfiLog';
import { formatDate } from '../../lib/dateFormat';
import { isOverdueRfi } from '../../lib/rfiStatus';
import {
  isResolvableRfi,
  pickRfiResolutionMission,
  rfiResolutionMonitoringState,
  startRfiResolutionMonitoring,
} from '../../lib/autonomousAgent/rfiResolution';
import type { MissionMonitoringState } from '../../lib/autonomousAgent/missionMonitoring';
import { missionRuntimeIsLive } from '../../lib/autonomousAgent/commitmentStatus';
import { isManageableProject } from '../../lib/projectLifecycle';
import { useCommitmentRuntimeSnapshot } from '../../lib/useCommitmentRuntime';
import type { ScheduledIntent } from '../../lib/bindings';

/**
 * Atlas monitoring state → label key. Deliberately separate from the status
 * pill beside it: the RFI's own status is authoritative and "Needs attention"
 * describes Atlas's responsibility, never the RFI's register status.
 */
const ATLAS_STATE_LABEL_KEY: Record<MissionMonitoringState, string> = {
  monitoring: 'project:atlasStateMonitoring',
  saved: 'project:atlasStateSaved',
  needs_attention: 'project:atlasStateNeedsAttention',
  completed: 'project:atlasStateCompleted',
  blocked: 'project:atlasStateBlocked',
};

const STATUS_CONFIG: Record<RfiStatus, { labelKey: string; color: string; icon: React.ComponentType<any> }> = {
  draft:        { labelKey: 'project:rfiStatusDraft',       color: 'bg-muted text-muted-foreground border-border',                         icon: MessageSquare },
  submitted:    { labelKey: 'project:rfiStatusSubmitted',   color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',         icon: HelpCircle },
  under_review: { labelKey: 'project:rfiStatusUnderReview', color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300', icon: Clock },
  answered:     { labelKey: 'project:rfiStatusAnswered',    color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',     icon: CheckCircle2 },
  closed:       { labelKey: 'project:rfiStatusClosed',      color: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',         icon: CheckCircle2 },
  rejected:     { labelKey: 'project:rfiStatusRejected',    color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',             icon: XCircle },
};

const PRIORITY_COLOR: Record<RfiPriority, string> = {
  low: 'text-green-600', medium: 'text-yellow-600', high: 'text-orange-600', critical: 'text-red-600',
};
const PRIORITY_LABEL_KEY: Record<RfiPriority, string> = {
  low: 'project:priorityLow', medium: 'project:priorityMedium', high: 'project:priorityHigh', critical: 'project:priorityCritical',
};

function backendToRfi(r: any): Rfi {
  return {
    id: r.id, rfiNo: r.rfiNo || '', subject: r.subject || '',
    question: r.question || '', response: r.response || '',
    specRef: r.specRef || '', raisedBy: r.raisedBy || '', sentTo: r.sentTo || '',
    dateRaised: r.dateRaised ?? null, responseDue: r.responseDue ?? null,
    status: (r.status as RfiStatus) || 'draft',
    priority: (r.priority as RfiPriority) || 'medium',
    category: r.category || 'other', assignedTo: r.assignedTo ?? null,
    answeredAt: r.answeredAt ?? null, tags: r.tags || [],
    costImpact: r.costImpact || false, costNote: r.costNote || '',
    projectId: r.projectId || '', createdAt: r.createdAt || Date.now(),
    updatedAt: r.updatedAt || Date.now(),
  };
}

// ── Inline Form ───────────────────────────────────────────────────────────────

interface RfiFormProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial?: Rfi | null;
  projectId: string;
  onSaved: () => void;
}

function RfiForm({ open, onOpenChange, initial, projectId, onSaved }: RfiFormProps) {
  const toast = useToast();
  const { t } = useTranslation(['project', 'common']);
  const [loading, setLoading] = useState(false);
  const [rfiNo, setRfiNo] = useState('');
  const [subject, setSubject] = useState('');
  const [question, setQuestion] = useState('');
  const [response, setResponse] = useState('');
  const [specRef, setSpecRef] = useState('');
  const [raisedBy, setRaisedBy] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [dateRaised, setDateRaised] = useState<Date | undefined>(undefined);
  const [responseDue, setResponseDue] = useState<Date | undefined>(undefined);
  const [status, setStatus] = useState<RfiStatus>('draft');
  const [priority, setPriority] = useState<RfiPriority>('medium');
  const [costImpact, setCostImpact] = useState(false);
  const [costNote, setCostNote] = useState('');

  useEffect(() => {
    if (open) {
      if (initial) {
        setRfiNo(initial.rfiNo); setSubject(initial.subject); setQuestion(initial.question);
        setResponse(initial.response); setSpecRef(initial.specRef); setRaisedBy(initial.raisedBy);
        setSentTo(initial.sentTo);
        setDateRaised(initial.dateRaised ? new Date(initial.dateRaised) : undefined);
        setResponseDue(initial.responseDue ? new Date(initial.responseDue) : undefined);
        setStatus(initial.status); setPriority(initial.priority);
        setCostImpact(initial.costImpact); setCostNote(initial.costNote);
      } else {
        setRfiNo(''); setSubject(''); setQuestion(''); setResponse(''); setSpecRef('');
        setRaisedBy(''); setSentTo(''); setDateRaised(new Date()); setResponseDue(undefined);
        setStatus('draft'); setPriority('medium'); setCostImpact(false); setCostNote('');
      }
    }
  }, [open, initial]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim()) return;
    setLoading(true);
    try {
      const payload = {
        rfiNo, subject, question, response, specRef, raisedBy, sentTo,
        dateRaised: dateRaised ? dateRaised.getTime() : null,
        responseDue: responseDue ? responseDue.getTime() : null,
        status, priority, costImpact, costNote, projectId,
      };
      if (initial) {
        const updated = await tauriAdapter.invoke<any>('rfi:update', { id: initial.id, data: payload });
        // This form writes straight through IPC, so it must also be the place the
        // semantic event is derived. Without the before/after status, a change
        // made here emitted only a generic refresh: a Mission watching this RFI
        // never saw `rfi.status_changed` and could not complete until the next
        // fallback sweep. The `update_rfi` tool path has always emitted it.
        emitDataChanged(
          { type: 'rfi', action: 'update', id: initial.id, projectId: initial.projectId || projectId },
          {
            origin: 'user',
            previous: { status: initial.status },
            current: { status: updated?.status ?? status },
          },
        );
        toast.success(t('project:rfiUpdated'));
      } else {
        const rfi = await tauriAdapter.invoke<any>('rfi:create', payload);
        if (rfi) emitDataChanged({ type: 'rfi', action: 'create', id: rfi.id, projectId });
        toast.success(t('project:rfiCreated'));
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      console.error('[RFITracker] save failed:', err);
      toast.error(t('project:rfiSaveFailed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? t('project:editRfiTitle') : t('project:newRfiTitle')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-3 py-2">
          <div className="grid grid-cols-4 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('project:rfiNumberLabel')}</Label>
              <Input value={rfiNo} onChange={(e) => setRfiNo(e.target.value)} placeholder="RFI-001" />
            </div>
            <div className="grid gap-1.5 col-span-3">
              <Label>{t('project:subjectRequiredLabel')}</Label>
              <Input value={subject} onChange={(e) => setSubject(e.target.value)} required placeholder={t('project:rfiSubjectPlaceholder')} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('project:specReferenceLabel')}</Label>
              <Input value={specRef} onChange={(e) => setSpecRef(e.target.value)} placeholder={t('project:specRefPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('common:priority')}</Label>
              <Select value={priority} onValueChange={(v) => setPriority(v as RfiPriority)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{t('project:priorityLow')}</SelectItem>
                  <SelectItem value="medium">{t('project:priorityMedium')}</SelectItem>
                  <SelectItem value="high">{t('project:priorityHigh')}</SelectItem>
                  <SelectItem value="critical">{t('project:priorityCritical')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>{t('common:status')}</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as RfiStatus)}>
                <SelectTrigger data-testid="rfi-status-select"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_CONFIG).map(([k, v]) => <SelectItem key={k} value={k}>{t(v.labelKey)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('project:raisedByLabel')}</Label>
              <Input value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} placeholder={t('project:raisedByPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('project:sentToLabel')}</Label>
              <Input value={sentTo} onChange={(e) => setSentTo(e.target.value)} placeholder={t('project:sentToPlaceholder')} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('project:dateRaisedLabel')}</Label>
              <DatePicker date={dateRaised} setDate={setDateRaised} placeholder={t('project:pickDatePlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('project:responseDueLabel')}</Label>
              <DatePicker date={responseDue} setDate={setResponseDue} placeholder={t('project:pickDatePlaceholder')} />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>{t('project:questionDescriptionLabel')}</Label>
            <Textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={3} placeholder={t('project:questionPlaceholder')} />
          </div>
          <div className="grid gap-1.5">
            <Label>{t('project:responseReceivedLabel')}</Label>
            <Textarea value={response} onChange={(e) => setResponse(e.target.value)} rows={2} placeholder={t('project:responsePlaceholder')} />
          </div>
          <div className="flex items-center gap-3">
            <input id="ci" type="checkbox" checked={costImpact} onChange={(e) => setCostImpact(e.target.checked)} className="h-4 w-4 rounded border-input" />
            <Label htmlFor="ci" className="cursor-pointer flex items-center gap-1.5">
              <DollarSign className="h-3.5 w-3.5" />{t('project:costProgrammeImpactLabel')}
            </Label>
          </div>
          {costImpact && (
            <div className="grid gap-1.5">
              <Label>{t('project:impactNoteLabel')}</Label>
              <Input value={costNote} onChange={(e) => setCostNote(e.target.value)} placeholder={t('project:impactNotePlaceholder')} />
            </div>
          )}
          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common:cancel')}</Button>
            <Button type="submit" data-testid="rfi-save" disabled={loading || !subject.trim()}>
              {loading ? t('common:saving') : initial ? t('project:saveChanges') : t('project:createRfiButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

interface RFITrackerProps {
  project: Project;
}

export function RFITracker({ project }: RFITrackerProps) {
  const toast = useToast();
  const { t } = useTranslation(['project', 'common']);
  const [rfis, setRfis] = useState<Rfi[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Rfi | null>(null);
  const [deleting, setDeleting] = useState<Rfi | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<RfiStatus | 'all'>('all');
  const [missions, setMissions] = useState<ScheduledIntent[]>([]);
  const [monitoringBusyId, setMonitoringBusyId] = useState<string | null>(null);
  const commitmentRuntime = useCommitmentRuntimeSnapshot();
  const missionRuntimeActive =
    missionRuntimeIsLive(commitmentRuntime) && isManageableProject(project);

  const load = useCallback(async () => {
    try {
      const [list, missionRows] = await Promise.all([
        tauriAdapter.invoke<any[]>('rfi:list', { projectId: project.id }),
        // A Mission read failure must NOT blank the tracker — the Atlas cell
        // degrades to "not monitored", which is honest.
        ipc.scheduledIntent.list(project.id).catch(() => [] as ScheduledIntent[]),
      ]);
      setRfis((list || []).map(backendToRfi));
      setMissions(missionRows || []);
    } catch (err) {
      console.error('[RFITracker] load failed:', err);
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const handler = () => load();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await tauriAdapter.invoke('rfi:delete', deleting.id);
      emitDataChanged({ type: 'rfi', action: 'delete', id: deleting.id });
      toast.success(t('project:rfiDeleted'));
      setDeleting(null);
      load();
    } catch {
      toast.error(t('project:deleteRfiFailed'));
    }
  };

  /**
   * "Monitor resolution" — the deterministic setup door (ATLAS_PM_WORKFLOWS.md
   * workflow #2). Everything persisted is read off the clicked row: canonical
   * project id, canonical RFI id, its `rfiNo`/`subject` and its response date.
   * No model, no name resolution, no active-page guessing; an existing Mission
   * is reported rather than duplicated.
   */
  const handleMonitor = async (r: Rfi) => {
    if (pickRfiResolutionMission(missions, r.id)) {
      toast.info(t('project:atlasAlreadyMonitoring', { label: r.rfiNo || r.subject }));
      return;
    }
    setMonitoringBusyId(r.id);
    try {
      const result = await startRfiResolutionMonitoring({ projectId: project.id, rfi: r });
      if (!result.ok) {
        if (result.reason === 'not-awaiting-response') {
          toast.error(t('project:atlasRfiMonitorNotPossible', { status: t(STATUS_CONFIG[r.status].labelKey) }));
        } else {
          // A lifecycle refusal states the project state and the way out —
          // never a bare "failed" that hides why the write was blocked.
          toast.error(t('project:atlasMonitorFailed'), result.message);
        }
        return;
      }
      if (result.alreadyMonitoring) {
        toast.info(t('project:atlasAlreadyMonitoring', { label: result.label }));
      } else {
        emitDataChanged({ type: 'event', action: 'create', id: result.mission.id, projectId: project.id });
        if (!missionRuntimeActive) {
          // P1-03 — saved, not monitored.
          toast.info(
            t('project:atlasRfiMonitoringSavedOff', { label: result.label }),
            r.responseDue ? t('project:atlasRfiMonitoringStartedDue', { date: formatDate(r.responseDue) }) : undefined,
          );
        } else {
          toast.success(
            t('project:atlasRfiMonitoringStarted', { label: result.label }),
            r.responseDue ? t('project:atlasRfiMonitoringStartedDue', { date: formatDate(r.responseDue) }) : undefined,
          );
        }
      }
      await load();
    } catch (error) {
      console.error('[RFITracker] monitor failed:', error);
      toast.error(t('project:atlasMonitorFailed'), String(error));
    } finally {
      setMonitoringBusyId(null);
    }
  };

  const filtered = statusFilter === 'all' ? rfis : rfis.filter((r) => r.status === statusFilter);
  const overdue = rfis.filter((r) => isOverdueRfi(r)).length;

  const counts = Object.fromEntries(
    (Object.keys(STATUS_CONFIG) as RfiStatus[]).map((s) => [s, rfis.filter((r) => r.status === s).length])
  ) as Record<RfiStatus, number>;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">{t('project:rfiTrackerTitle')}</h2>
          {overdue > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300 px-2 py-0.5 text-xs font-semibold">
              <AlertTriangle className="h-3 w-3" />{t('project:overdueCount', { n: overdue })}
            </span>
          )}
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => { setEditing(null); setFormOpen(true); }}>
          <Plus className="h-4 w-4" />{t('project:newRfiButton')}
        </Button>
      </div>

      {/* Status filter pills */}
      <div className="flex gap-2 flex-wrap">
        <button
          onClick={() => setStatusFilter('all')}
          className={`rounded-full px-3 py-1 text-xs font-medium border transition-all ${statusFilter === 'all' ? 'ring-2 ring-primary bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}
        >
          {t('project:allCountLabel', { n: rfis.length })}
        </button>
        {(Object.keys(STATUS_CONFIG) as RfiStatus[]).map((s) => {
          const cfg = STATUS_CONFIG[s];
          const Icon = cfg.icon;
          return (
            <button
              key={s}
              onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}
              className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium border transition-all ${statusFilter === s ? 'ring-2 ring-primary' : ''} ${cfg.color}`}
            >
              <Icon className="h-3 w-3" />{t(cfg.labelKey)} <span className="font-bold">{counts[s] || 0}</span>
            </button>
          );
        })}
      </div>

      {/* List */}
      {loading ? (
        <div className="text-center py-8 text-muted-foreground text-sm">{t('common:loading')}</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground">
          <HelpCircle className="h-8 w-8 mx-auto opacity-30 mb-2" />
          <p className="text-sm">{statusFilter !== 'all' ? t('project:noRfisWithStatus') : t('project:noRfisYet')}</p>
          {statusFilter === 'all' && <Button size="sm" className="mt-2" onClick={() => { setEditing(null); setFormOpen(true); }}>{t('project:createFirstRfi')}</Button>}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((r) => {
            const sc = STATUS_CONFIG[r.status];
            const StatusIcon = sc.icon;
            const isOverdue = isOverdueRfi(r);
            const isExpanded = expanded === r.id;
            return (
              <div key={r.id} data-testid="rfi-row" data-rfi-id={r.id} className={`rounded-lg border bg-card overflow-hidden transition-all ${isOverdue ? 'border-red-300 dark:border-red-800' : ''}`}>
                <div
                  className="flex items-start gap-3 p-3 cursor-pointer hover:bg-muted/30 group"
                  onClick={() => setExpanded(isExpanded ? null : r.id)}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {r.rfiNo && <span className="font-mono text-xs font-semibold text-muted-foreground">{r.rfiNo}</span>}
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                        <StatusIcon className="h-3 w-3" />{t(sc.labelKey)}
                      </span>
                      <span className={`text-xs font-medium ${PRIORITY_COLOR[r.priority]}`}>{t(PRIORITY_LABEL_KEY[r.priority])}</span>
                      {r.costImpact && <span className="text-xs text-orange-600" title={t('project:costImpactTooltip')}>💰</span>}
                      {/* Atlas responsibility — its own indicator, never the RFI's own
                          status. The wrapper stops the click from toggling the row. */}
                      <span onClick={(e) => e.stopPropagation()} data-testid="rfi-atlas-cell">
                        <AtlasMonitoringCell
                          state={rfiResolutionMonitoringState(
                    pickRfiResolutionMission(missions, r.id),
                    missionRuntimeActive,
                  )}
                          stateLabel={(state) => t(ATLAS_STATE_LABEL_KEY[state])}
                          monitorLabel={t('project:monitorResolutionButton')}
                          monitorTitle={t('project:monitorResolutionHint')}
                          busy={monitoringBusyId === r.id}
                          canMonitor={isResolvableRfi(r)}
                          onMonitor={() => void handleMonitor(r)}
                          testIdPrefix="rfi"
                        />
                      </span>
                    </div>
                    <div className="font-medium text-sm mt-0.5 truncate">{r.subject}</div>
                    <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground flex-wrap">
                      {r.raisedBy && <span>{t('project:byLabel')} {r.raisedBy}</span>}
                      {r.sentTo && <span>{t('project:toLabel')} {r.sentTo}</span>}
                      {r.responseDue && (
                        <span className={isOverdue ? 'text-red-600 font-semibold' : ''}>
                          {t('project:dueLabel')} {formatDate(r.responseDue)}{isOverdue && ' ⚠'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    <Button variant="ghost" size="icon" className="h-6 w-6" data-testid="rfi-edit" onClick={(e) => { e.stopPropagation(); setEditing(r); setFormOpen(true); }}>
                      <Edit2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive" onClick={(e) => { e.stopPropagation(); setDeleting(r); }}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                {isExpanded && (
                  <div className="px-3 pb-3 border-t bg-muted/20 pt-2 grid grid-cols-1 gap-2 text-sm">
                    {r.specRef && <div className="text-xs text-muted-foreground">{t('project:specLabel')} {r.specRef}</div>}
                    {r.question && (
                      <div>
                        <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">{t('project:questionHeading')}</div>
                        <p className="whitespace-pre-wrap text-sm">{r.question}</p>
                      </div>
                    )}
                    {r.response && (
                      <div>
                        <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">{t('project:responseHeading')}</div>
                        <p className="whitespace-pre-wrap text-sm text-green-700 dark:text-green-400">{r.response}</p>
                      </div>
                    )}
                    {r.costNote && (
                      <div className="text-sm text-orange-600 dark:text-orange-400">{r.costNote}</div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <RfiForm
        open={formOpen}
        onOpenChange={setFormOpen}
        initial={editing}
        projectId={project.id}
        onSaved={load}
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={t('project:deleteRfiTitle')}
        description={t('project:deleteRfiConfirmDescription', { ref: deleting?.rfiNo || deleting?.subject })}
        confirmText={t('common:delete')}
        variant="destructive"
        onConfirm={handleDelete}
      />
    </div>
  );
}

export default RFITracker;
