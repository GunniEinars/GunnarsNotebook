/**
 * Handover View Component
 *
 * In-app project handover dashboard. Shows a complete picture of the project
 * state for the incoming owner: tasks, RFIs, change orders, transmittals,
 * events, notes and dynamic recommendations.
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  FileOutput,
  Download,
  Calendar,
  Coins,
  CheckCircle2,
  AlertCircle,
  ListChecks,
  CalendarDays,
  FileText,
  Users,
  Loader2,
  HelpCircle,
  FileSignature,
  Package,
  Clock,
  TrendingUp,
  ArrowRight,
} from 'lucide-react';
import { exportHandoverAsPDF } from '../../lib/handoverService';
import { useToast } from '../ui/toast';
import type { Project, Task, Note, CalendarEvent } from '@/shared/types';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { formatDate, formatTime, MONTHS_IS_SHORT } from '../../lib/dateFormat';
import { isOpenTask, isCompletedTask } from '../../lib/taskStatus';
import { formatCurrency } from '../../lib/currencyFormat';

interface HandoverViewProps {
  project: Project;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const fmtDate = (v: string | number | undefined) => {
  if (!v) return null;
  try { return formatDate(v); }
  catch { return null; }
};

const fmtCurrency = (n: number) =>
  formatCurrency(n, 'USD');

const TASK_STATUS_LABEL_KEY: Record<string, string> = {
  done: 'tasks:statusDoneOption', in_progress: 'tasks:statusInProgressOption', 'in-progress': 'tasks:statusInProgressOption',
  review: 'tasks:statusReviewLabel', todo: 'tasks:statusTodoOption', blocked: 'tasks:statusBlockedOption',
};
const TASK_STATUS_COLOR: Record<string, string> = {
  done: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  in_progress: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
  'in-progress': 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
  review: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
  todo: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  blocked: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
};
const RFI_STATUS_COLOR: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600', submitted: 'bg-blue-100 text-blue-700',
  under_review: 'bg-yellow-100 text-yellow-700', answered: 'bg-green-100 text-green-700',
  closed: 'bg-green-100 text-green-700', rejected: 'bg-red-100 text-red-700',
};
const CO_STATUS_COLOR: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600', submitted: 'bg-blue-100 text-blue-700',
  under_review: 'bg-yellow-100 text-yellow-700', approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700', withdrawn: 'bg-slate-100 text-slate-600',
};
const TX_STATUS_COLOR: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600', sent: 'bg-blue-100 text-blue-700',
  under_review: 'bg-yellow-100 text-yellow-700', approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
};

const RFI_STATUS_LABEL_KEY: Record<string, string> = {
  draft: 'project:rfiStatusDraft', submitted: 'project:rfiStatusSubmitted',
  under_review: 'project:rfiStatusUnderReview', answered: 'project:rfiStatusAnswered',
  closed: 'project:rfiStatusClosed', rejected: 'project:rfiStatusRejected',
};
const CO_STATUS_LABEL_KEY: Record<string, string> = {
  draft: 'registers:coStatusDraft', submitted: 'registers:coStatusSubmitted',
  under_review: 'registers:coStatusUnderReview', approved: 'registers:coStatusApproved',
  rejected: 'registers:coStatusRejected', withdrawn: 'registers:coStatusWithdrawn',
};
const TX_STATUS_LABEL_KEY: Record<string, string> = {
  draft: 'registers:transmittalStatusDraft', sent: 'registers:transmittalStatusSent',
  under_review: 'registers:transmittalStatusUnderReview', approved: 'registers:transmittalStatusApproved',
  rejected: 'registers:transmittalStatusRejected',
};

function StatusPill({ status, map, labelKeyMap, t }: { status: string; map: Record<string, string>; labelKeyMap: Record<string, string>; t: (key: string) => string }) {
  const cls = map[status] || 'bg-slate-100 text-slate-600';
  const labelKey = labelKeyMap[status];
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}>
      {labelKey ? t(labelKey) : status.replace(/_/g, ' ')}
    </span>
  );
}

// ── Component ──────────────────────────────────────────────────────────────────

export function HandoverView({ project }: HandoverViewProps) {
  const { t } = useTranslation(['project', 'registers', 'tasks', 'common']);
  const toast = useToast();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [rfis, setRfis] = useState<any[]>([]);
  const [changeOrders, setChangeOrders] = useState<any[]>([]);
  const [transmittals, setTransmittals] = useState<any[]>([]);
  const [coverage, setCoverage] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [generatingPdf, setGeneratingPdf] = useState(false);

  useEffect(() => { load(); }, [project.id]);

  const load = async () => {
    setLoading(true);
    try {
      const [taskList, allNotes, eventList, rfiList, coList, transmittalList] = await Promise.all([
        tauriAdapter.invoke<Task[]>('task:list', { projectId: project.id }),
        tauriAdapter.invoke<Note[]>('note:list', {}),
        tauriAdapter.invoke<CalendarEvent[]>('event:list', { projectId: project.id }),
        tauriAdapter.invoke<any[]>('rfi:list', { projectId: project.id }).catch(() => []),
        tauriAdapter.invoke<any[]>('co:list', { projectId: project.id }).catch(() => []),
        tauriAdapter.invoke<any[]>('transmittal:list', { projectId: project.id }).catch(() => []),
      ]);
      setTasks(taskList || []);
      setEvents((eventList || []).filter((e: any) => !e.projectId || e.projectId === project.id));
      setRfis(rfiList || []);
      setChangeOrders(coList || []);

      const projectNotes = (allNotes || []).filter(
        (n: any) => n.projectId === project.id && (!n.metadata?.type || n.metadata?.type !== 'transmittal')
      );
      setNotes(projectNotes);
      setTransmittals(transmittalList || []);

      // This view used to read six registers while the exported PDF rendered
      // fourteen, so the screen quietly understated what the hand-over covers.
      // The remaining eight are summarised as counts rather than duplicated as
      // tables — the PDF is the artefact, this is the scope statement for it.
      const pid = project.id;
      const count = async (cmd: string, args: any = { projectId: pid }) =>
        ((await tauriAdapter.invoke<any[]>(cmd, args).catch(() => [])) || []).length;
      const [risks, submittals, packages, gates, ifaces, meetings, deliverables, disciplines, allContacts] =
        await Promise.all([
          count('risk:list'), count('submittal:list'), count('procurementPackage:list'),
          count('coordinationMilestone:list'), count('coordinationInterface:list'),
          count('meetingMinutes:list'), count('deliverable_list'), count('discipline:list'),
          tauriAdapter.invoke<any[]>('contact:list', {}).catch(() => []),
        ]);
      const contacts = (allContacts || []).filter((c: any) => {
        try { return (JSON.parse(c.projects || '[]') as string[]).includes(pid); }
        catch { return false; }
      }).length;
      setCoverage({ risks, submittals, packages, gates, ifaces, meetings, deliverables, disciplines, contacts });
    } catch (err) {
      console.error('Failed to load handover data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleExportPDF = async () => {
    setGeneratingPdf(true);
    try {
      await exportHandoverAsPDF(project.id, () => {});
      toast.success(t('project:printDialogOpened'), t('project:printDialogOpenedDetail'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('project:failedToOpenPrintDialogFallback'));
    } finally {
      setGeneratingPdf(false);
    }
  };

  // ── Derived stats ─────────────────────────────────────────────────────────

  const now = Date.now();

  const taskDone = tasks.filter((tk) => isCompletedTask(tk)).length;
  const taskActive = tasks.filter((tk) => ['in_progress', 'in-progress', 'review'].includes(tk.status)).length;
  const taskBlocked = tasks.filter((tk) => tk.status === 'blocked').length;
  const taskTodo = tasks.filter((tk) => tk.status === 'todo').length;
  const taskTotal = tasks.length;
  const pct = taskTotal > 0 ? Math.round((taskDone / taskTotal) * 100) : 0;

  const openRfis = rfis.filter((r) => !['answered', 'closed'].includes(r.status));
  const overdueRfis = openRfis.filter((r) => r.responseDue && r.responseDue < now);

  const approvedCos = changeOrders.filter((c) => c.status === 'approved');
  const pendingCos = changeOrders.filter((c) => ['submitted', 'under_review', 'pending'].includes(c.status));
  // The money column on a change order is `costImpact`; `value` does not exist
  // on a real row, so this total silently read 0 for every project.
  const totalApprovedValue = approvedCos.reduce((s: number, c: any) => s + (c.costImpact ?? c.value ?? 0), 0);

  const txUnderReview = transmittals.filter((tx: any) => tx.status === 'under_review').length;
  const txApproved = transmittals.filter((tx: any) => tx.status === 'approved').length;

  const upcomingEvents = events
    .filter((e) => new Date(e.startDate).getTime() >= now)
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
    .slice(0, 6);

  const openTaskList = tasks
    .filter((tk) => isOpenTask(tk))
    .sort((a, b) => {
      const order = ['blocked', 'in_progress', 'in-progress', 'review', 'todo'];
      return order.indexOf(a.status) - order.indexOf(b.status);
    })
    .slice(0, 12);

  // ── Loading state ─────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6 pb-8">

      {/* ── Header ── */}
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <FileOutput className="h-6 w-6 text-primary" />
            {t('project:handoverSectionTitle')}
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t('project:handoverPageSubtitle')}
          </p>
        </div>
        <Button onClick={handleExportPDF} disabled={generatingPdf} className="gap-2 shrink-0">
          {generatingPdf
            ? <Loader2 className="h-4 w-4 animate-spin" />
            : <Download className="h-4 w-4" />}
          {t('project:exportPdfButton')}
        </Button>
      </div>

      {/* ── What the exported document covers ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" />
            {t('project:includedInHandoverTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-1.5">
            {([
              [t('project:openTasksLabel'), tasks.filter(isOpenTask).length],
              [t('project:rfiRegisterLabel'), rfis.length],
              [t('project:changeOrdersLabel'), changeOrders.length],
              [t('project:transmittalsLabel'), transmittals.length],
              [t('project:riskRegisterLabel'), coverage.risks ?? 0],
              [t('project:submittalsLabel'), coverage.submittals ?? 0],
              [t('project:procurementUtbodLabel'), coverage.packages ?? 0],
              [t('project:coordinationGatesLabel'), coverage.gates ?? 0],
              [t('project:coordinationInterfacesLabel'), coverage.ifaces ?? 0],
              [t('project:deliverablesAfurdirLabel'), coverage.deliverables ?? 0],
              [t('project:meetingMinutesLabel'), coverage.meetings ?? 0],
              [t('project:timayfirlitDisciplinesLabel'), coverage.disciplines ?? 0],
              [t('project:keyContactsLabel'), coverage.contacts ?? 0],
              [t('project:keyNotesLabel'), notes.length],
            ] as [string, number][]).map(([label, n]) => (
              <div
                key={label}
                className="flex items-baseline justify-between gap-2 text-sm border-b border-dotted py-1"
              >
                <span className="text-muted-foreground truncate">{label}</span>
                {/* A zero is stated, never hidden — an empty register and an
                    omitted one must not look the same to whoever takes over. */}
                <span className={n === 0 ? 'text-muted-foreground/50 tabular-nums' : 'font-semibold tabular-nums'}>
                  {n}
                </span>
              </div>
            ))}
          </div>
          {coverage.contacts === 0 && (
            <p className="text-xs text-amber-600 dark:text-amber-500 mt-3">
              {t('project:noContactsWarning')}
            </p>
          )}
        </CardContent>
      </Card>

      {/* ── Project details card ── */}
      <Card className="border-l-4" style={{ borderLeftColor: project.color || '#6366f1' }}>
        <CardContent className="pt-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{t('common:status')}</div>
              <Badge variant={project.status === 'active' ? 'default' : 'secondary'} className="uppercase text-xs">
                {project.status || t('project:activeStatusFallback')}
              </Badge>
            </div>
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{t('project:budget')}</div>
              <div className="font-semibold flex items-center gap-1">
                <Coins className="h-3.5 w-3.5 text-muted-foreground" />
                {project.budget ? formatCurrency(project.budget) : t('project:notSetLabel')}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{t('common:startDate')}</div>
              <div className="font-semibold flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                {fmtDate(project.startDate ? String(project.startDate) : undefined) || t('project:tbdLabel')}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{t('common:endDate')}</div>
              <div className="font-semibold flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                {fmtDate(project.endDate ? String(project.endDate) : undefined) || t('project:tbdLabel')}
              </div>
            </div>
          </div>

          {/* Progress bar */}
          <div className="mt-5 pt-4 border-t">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('project:overallCompletionLabel')}</span>
              <span className="text-2xl font-bold tabular-nums" style={{ color: project.color || '#6366f1' }}>{pct}%</span>
            </div>
            <div className="h-2.5 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-700"
                style={{ width: `${pct}%`, background: project.color || '#6366f1' }}
              />
            </div>
            <div className="text-xs text-muted-foreground mt-1">{t('project:tasksCompletedLabel', { done: taskDone, total: taskTotal })}</div>
          </div>
        </CardContent>
      </Card>

      {/* ── 8-stat summary strip ── */}
      <div className="grid grid-cols-4 gap-3">
        {[
          { label: t('tasks:statusDoneOption'), value: taskDone, sub: t('project:statDoneSub', { pct }), cls: 'border-l-green-500 bg-green-50 dark:bg-green-950/20', val: 'text-green-600 dark:text-green-400', icon: <CheckCircle2 className="h-5 w-5 text-green-400/50" /> },
          { label: t('project:statInFlightLabel'), value: taskActive, sub: t('project:statInFlightSub'), cls: 'border-l-blue-500 bg-blue-50 dark:bg-blue-950/20', val: 'text-blue-600 dark:text-blue-400', icon: <TrendingUp className="h-5 w-5 text-blue-400/50" /> },
          { label: t('tasks:statusBlockedOption'), value: taskBlocked, sub: t('project:statBlockedSub'), cls: `border-l-red-500 ${taskBlocked > 0 ? 'bg-red-50 dark:bg-red-950/20' : 'bg-muted/30'}`, val: taskBlocked > 0 ? 'text-red-600 dark:text-red-400' : '', icon: <AlertCircle className="h-5 w-5 text-red-400/50" /> },
          { label: t('tasks:statusTodoOption'), value: taskTodo, sub: t('project:statTodoSub'), cls: 'border-l-amber-500 bg-amber-50 dark:bg-amber-950/20', val: 'text-amber-600 dark:text-amber-400', icon: <ListChecks className="h-5 w-5 text-amber-400/50" /> },
          { label: t('project:statOpenRfisLabel'), value: openRfis.length, sub: overdueRfis.length > 0 ? t('project:statOpenRfisSubOverdue', { n: overdueRfis.length }) : t('project:statOpenRfisSubOnTime'), cls: `border-l-purple-500 ${overdueRfis.length > 0 ? 'bg-red-50 dark:bg-red-950/20' : 'bg-purple-50 dark:bg-purple-950/20'}`, val: overdueRfis.length > 0 ? 'text-red-600' : 'text-purple-600 dark:text-purple-400', icon: <HelpCircle className="h-5 w-5 text-purple-400/50" /> },
          { label: t('project:changeOrdersLabel'), value: changeOrders.length, sub: t('project:statChangeOrdersSub', { n: approvedCos.length }), cls: 'border-l-orange-500 bg-orange-50 dark:bg-orange-950/20', val: 'text-orange-600 dark:text-orange-400', icon: <FileSignature className="h-5 w-5 text-orange-400/50" /> },
          { label: t('project:transmittalsLabel'), value: transmittals.length, sub: t('project:statTransmittalsSub', { n: txUnderReview }), cls: 'border-l-teal-500 bg-teal-50 dark:bg-teal-950/20', val: 'text-teal-600 dark:text-teal-400', icon: <Package className="h-5 w-5 text-teal-400/50" /> },
          { label: t('project:statUpcomingEventsLabel'), value: upcomingEvents.length, sub: t('project:statUpcomingEventsSub'), cls: 'border-l-sky-500 bg-sky-50 dark:bg-sky-950/20', val: 'text-sky-600 dark:text-sky-400', icon: <CalendarDays className="h-5 w-5 text-sky-400/50" /> },
        ].map((s) => (
          <Card key={s.label} className={`border-l-4 ${s.cls}`}>
            <CardContent className="pt-3 pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className={`text-2xl font-bold tabular-nums ${s.val}`}>{s.value}</div>
                  <div className="text-xs text-muted-foreground uppercase tracking-wider mt-0.5">{s.label}</div>
                  <div className="text-[10px] text-muted-foreground/70 mt-0.5">{s.sub}</div>
                </div>
                {s.icon}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* ── Open tasks ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <ListChecks className="h-4.5 w-4.5" />
            {t('project:openTasksTitle')}
            <span className="ml-auto text-xs font-normal text-muted-foreground">{t('project:ofCountLabel', { shown: openTaskList.length, total: tasks.filter(tk => isOpenTask(tk)).length })}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {openTaskList.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">{t('project:allTasksCompleteMsg')}</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground uppercase border-b bg-muted/30">
                  <th className="text-left px-4 py-2">{t('project:taskColumnHeader')}</th>
                  <th className="text-left px-4 py-2 w-28">{t('common:status')}</th>
                  <th className="text-left px-4 py-2 w-24">{t('project:dueColumnHeader')}</th>
                </tr>
              </thead>
              <tbody>
                {openTaskList.map((tk) => (
                  <tr key={tk.id} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-medium">{tk.title}</td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${TASK_STATUS_COLOR[tk.status] || 'bg-slate-100 text-slate-600'}`}>
                        {TASK_STATUS_LABEL_KEY[tk.status] ? t(TASK_STATUS_LABEL_KEY[tk.status]) : tk.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {fmtDate((tk as any).dueDate) || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* ── RFI Register ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <HelpCircle className="h-4.5 w-4.5 text-purple-500" />
            {t('project:rfiRegisterTitle')}
            {overdueRfis.length > 0 && (
              <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">
                {t('project:overdueCount', { n: overdueRfis.length })}
              </span>
            )}
            <span className="ml-auto text-xs font-normal text-muted-foreground">{t('project:rfiTotalOpenLabel', { total: rfis.length, open: openRfis.length })}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {rfis.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">{t('project:noRfisRecorded')}</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground uppercase border-b bg-muted/30">
                  <th className="text-left px-4 py-2 w-20">{t('project:rfiNoColumnHeader')}</th>
                  <th className="text-left px-4 py-2">{t('project:subjectColumnHeader')}</th>
                  <th className="text-left px-4 py-2 w-28">{t('common:status')}</th>
                  <th className="text-left px-4 py-2 w-24">{t('project:dueColumnHeader')}</th>
                </tr>
              </thead>
              <tbody>
                {rfis.map((r) => {
                  const isOverdue = r.responseDue && r.responseDue < now && !['answered', 'closed'].includes(r.status);
                  return (
                    <tr key={r.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-mono text-xs font-bold">{r.rfiNo || '—'}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{r.subject || '—'}</div>
                        {r.costImpact && <div className="text-[10px] text-orange-600 font-medium mt-0.5">{t('project:costImpactBadge')}</div>}
                      </td>
                      <td className="px-4 py-2.5"><StatusPill status={r.status} map={RFI_STATUS_COLOR} labelKeyMap={RFI_STATUS_LABEL_KEY} t={t} /></td>
                      <td className={`px-4 py-2.5 text-xs ${isOverdue ? 'text-red-600 font-bold' : 'text-muted-foreground'}`}>
                        {fmtDate(r.responseDue) || '—'}{isOverdue ? ' ⚠' : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* ── Change Orders ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <FileSignature className="h-4.5 w-4.5 text-orange-500" />
            {t('project:changeOrdersTitle')}
            {pendingCos.length > 0 && (
              <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-700">
                {t('project:pendingCountBadge', { n: pendingCos.length })}
              </span>
            )}
            <span className="ml-auto text-xs font-normal text-muted-foreground">
              {totalApprovedValue > 0
                ? t('project:coTotalApprovedLine', { total: changeOrders.length, value: fmtCurrency(totalApprovedValue) })
                : t('project:coTotalNoApprovedValueLine', { total: changeOrders.length })}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {changeOrders.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">{t('project:noChangeOrdersRecorded')}</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground uppercase border-b bg-muted/30">
                  <th className="text-left px-4 py-2 w-20">{t('project:coNoColumnHeader')}</th>
                  <th className="text-left px-4 py-2">{t('common:title')}</th>
                  <th className="text-left px-4 py-2 w-28">{t('common:status')}</th>
                  <th className="text-right px-4 py-2 w-28">{t('project:valueColumnHeader')}</th>
                </tr>
              </thead>
              <tbody>
                {changeOrders.map((c) => (
                  <tr key={c.id} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-mono text-xs font-bold">{c.coNo || '—'}</td>
                    <td className="px-4 py-2.5 font-medium">{c.title || '—'}</td>
                    <td className="px-4 py-2.5"><StatusPill status={c.status} map={CO_STATUS_COLOR} labelKeyMap={CO_STATUS_LABEL_KEY} t={t} /></td>
                    <td className="px-4 py-2.5 text-xs text-right tabular-nums">
                      {c.value ? fmtCurrency(c.value) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* ── Transmittals ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Package className="h-4.5 w-4.5 text-teal-500" />
            {t('project:transmittalRegisterTitle')}
            <span className="ml-auto text-xs font-normal text-muted-foreground">
              {t('project:transmittalSummaryLine', { total: transmittals.length, approved: txApproved, review: txUnderReview })}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {transmittals.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">{t('project:noTransmittalsRecorded')}</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground uppercase border-b bg-muted/30">
                  <th className="text-left px-4 py-2 w-24">{t('project:refNoColumnHeader')}</th>
                  <th className="text-left px-4 py-2">{t('common:title')}</th>
                  <th className="text-left px-4 py-2 w-32">{t('common:status')}</th>
                  <th className="text-left px-4 py-2 w-24">{t('project:sentColumnHeader')}</th>
                </tr>
              </thead>
              <tbody>
                {transmittals.map((tx: any) => (
                  <tr key={tx.id} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-mono text-xs font-bold">{tx.refNo || '—'}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{tx.title || '—'}</div>
                      {tx.sentTo && <div className="text-xs text-muted-foreground">{tx.sentTo}</div>}
                    </td>
                    <td className="px-4 py-2.5"><StatusPill status={tx.status || 'draft'} map={TX_STATUS_COLOR} labelKeyMap={TX_STATUS_LABEL_KEY} t={t} /></td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{fmtDate(tx.sentDate) || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* ── Events + Notes ── */}
      <div className="grid md:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarDays className="h-4.5 w-4.5 text-sky-500" />
              {t('project:upcomingEventsTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {upcomingEvents.length === 0 ? (
              <div className="text-center py-6 text-muted-foreground text-sm">{t('project:noUpcomingEvents')}</div>
            ) : (
              <div className="space-y-2">
                {upcomingEvents.map((e) => {
                  const d = new Date(e.startDate);
                  return (
                    <div key={e.id} className="flex items-start gap-3 p-2 rounded-lg hover:bg-muted/40">
                      <div className="text-center min-w-[40px] bg-sky-50 dark:bg-sky-950/30 rounded-md px-1.5 py-1 border border-sky-200 dark:border-sky-800">
                        <div className="text-base font-black leading-none text-sky-600">{d.getDate()}</div>
                        <div className="text-[9px] text-sky-500 uppercase tracking-wide">{MONTHS_IS_SHORT[d.getMonth()]}</div>
                      </div>
                      <div className="flex-1 min-w-0 pt-0.5">
                        <div className="font-medium text-sm truncate">{e.title}</div>
                        <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                          <Clock className="h-3 w-3" />
                          {formatTime(d)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="h-4.5 w-4.5 text-indigo-500" />
              {t('project:keyNotesTitle')}
              <span className="ml-auto text-xs font-normal text-muted-foreground">{t('registers:totalCount', { n: notes.length })}</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {notes.length === 0 ? (
              <div className="text-center py-6 text-muted-foreground text-sm">{t('project:noNotesRecorded')}</div>
            ) : (
              <div className="space-y-2">
                {notes.slice(0, 6).map((n) => (
                  <div key={n.id} className="p-2.5 rounded-lg border bg-card hover:bg-muted/40 transition-colors">
                    <div className="font-semibold text-sm line-clamp-1">{n.title}</div>
                    <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                      {(n.content || '').substring(0, 120)}{(n.content || '').length > 120 ? '…' : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Recommendations ── */}
      <Card className="bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-950/50 dark:to-slate-900/50 border-slate-200 dark:border-slate-800">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Users className="h-4.5 w-4.5 text-indigo-500" />
            <span className="bg-gradient-to-r from-indigo-600 to-purple-600 bg-clip-text text-transparent">
              {t('project:recommendationsTitle')}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid md:grid-cols-2 gap-3">
            {[
              {
                color: 'bg-red-100 dark:bg-red-900/30', icon: <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400" />,
                title: taskBlocked === 1 ? t('project:blockedTaskRecOne', { n: taskBlocked }) : t('project:blockedTaskRecOther', { n: taskBlocked }),
                body: t('project:blockedTaskRecBody'),
                urgent: taskBlocked > 0,
              },
              {
                color: 'bg-purple-100 dark:bg-purple-900/30', icon: <HelpCircle className="h-4 w-4 text-purple-600 dark:text-purple-400" />,
                title: openRfis.length === 1 ? t('project:openRfiRecOne', { n: openRfis.length }) : t('project:openRfiRecOther', { n: openRfis.length }),
                body: overdueRfis.length > 0 ? t('project:openRfiRecBodyOverdue', { n: overdueRfis.length }) : t('project:openRfiRecBodyOnTime'),
                urgent: overdueRfis.length > 0,
              },
              {
                color: 'bg-orange-100 dark:bg-orange-900/30', icon: <FileSignature className="h-4 w-4 text-orange-600 dark:text-orange-400" />,
                title: pendingCos.length === 1 ? t('project:pendingCoRecOne', { n: pendingCos.length }) : t('project:pendingCoRecOther', { n: pendingCos.length }),
                body: t('project:pendingCoRecBody'),
                urgent: pendingCos.length > 0,
              },
              {
                color: 'bg-teal-100 dark:bg-teal-900/30', icon: <Package className="h-4 w-4 text-teal-600 dark:text-teal-400" />,
                title: txUnderReview === 1 ? t('project:txUnderReviewRecOne', { n: txUnderReview }) : t('project:txUnderReviewRecOther', { n: txUnderReview }),
                body: t('project:txUnderReviewRecBody'),
                urgent: txUnderReview > 0,
              },
              {
                color: 'bg-sky-100 dark:bg-sky-900/30', icon: <CalendarDays className="h-4 w-4 text-sky-600 dark:text-sky-400" />,
                title: t('project:reviewScheduleRecTitle'),
                body: t('project:reviewScheduleRecBody', { n: upcomingEvents.length }),
                urgent: false,
              },
              {
                color: 'bg-indigo-100 dark:bg-indigo-900/30', icon: <FileText className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />,
                title: t('project:readKeyNotesRecTitle'),
                body: t('project:readKeyNotesRecBody', { n: notes.length }),
                urgent: false,
              },
            ].map((r, i) => (
              <div key={i} className={`flex items-start gap-3 p-3 rounded-lg bg-white dark:bg-slate-900/50 border ${r.urgent ? 'border-red-200 dark:border-red-800' : 'border-slate-200 dark:border-slate-700'} hover:shadow-sm transition-shadow`}>
                <div className={`p-1.5 rounded-lg ${r.color} shrink-0`}>{r.icon}</div>
                <div>
                  <div className="font-semibold text-sm">{r.title}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{r.body}</div>
                </div>
                {r.urgent && <ArrowRight className="h-3.5 w-3.5 text-red-500 ml-auto mt-0.5 shrink-0" />}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ── Footer ── */}
      <div className="text-center text-xs text-muted-foreground py-3 border-t">
        {t('project:handoverGeneratedFooterLine', { date: formatDate(Date.now()) })}
      </div>
    </div>
  );
}
