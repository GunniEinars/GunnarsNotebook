/**
 * Submittal Register — formal submittal log with status tracking.
 * Submittals are persisted to SQLite project_submittals via submittal:create/list/update/delete IPC.
 */

import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadCSV, printHtmlReport } from '../lib/exportUtils';
import {
  Plus, Edit2, Trash2, X, Download, Printer,
  FileCheck, Clock, CheckCircle2, XCircle, AlertTriangle,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { useToast } from '../components/ui/toast';
import { DatePicker } from '../components/ui/date-picker';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '../components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../components/ui/select';
import { tauriAdapter } from '../lib/tauriAdapter';
import { emitDataChanged, DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import type { Project } from '@/shared/types';
import type { ProjectSubmittal as SubmittalWire } from '../lib/bindings';
import { formatDate } from '../lib/dateFormat';
import { isOpenSubmittal } from '../lib/registerStatus';

// ── Types ─────────────────────────────────────────────────────────────────────

// Derived from the ts-rs–generated wire type (Rust ProjectSubmittal = source of truth)
// + a UI-only projectName. A Rust field rename/retype now fails compilation here.
interface Submittal extends SubmittalWire {
  projectName?: string;
}

const STATUS_CONFIG: Record<string, { labelKey: string; color: string; icon: React.ElementType }> = {
  draft:         { labelKey: 'registers:submittalStatusDraft',          color: 'bg-gray-100 text-gray-700 border-gray-300 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-600', icon: FileCheck },
  submitted:     { labelKey: 'registers:submittalStatusSubmitted',      color: 'bg-blue-100 text-blue-700 border-blue-300 dark:bg-blue-900/40 dark:text-blue-300 dark:border-blue-700', icon: Clock },
  under_review:  { labelKey: 'registers:submittalStatusUnderReview',   color: 'bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-700', icon: AlertTriangle },
  approved:      { labelKey: 'registers:submittalStatusApproved',       color: 'bg-green-100 text-green-700 border-green-300 dark:bg-green-900/40 dark:text-green-300 dark:border-green-700', icon: CheckCircle2 },
  approved_as_noted: { labelKey: 'registers:submittalStatusApprovedAsNoted', color: 'bg-teal-100 text-teal-700 border-teal-300 dark:bg-teal-900/40 dark:text-teal-300 dark:border-teal-700', icon: CheckCircle2 },
  rejected:      { labelKey: 'registers:submittalStatusRejected',       color: 'bg-red-100 text-red-700 border-red-300 dark:bg-red-900/40 dark:text-red-300 dark:border-red-700', icon: XCircle },
  revise_resubmit: { labelKey: 'registers:submittalStatusReviseResubmit', color: 'bg-orange-100 text-orange-700 border-orange-300 dark:bg-orange-900/40 dark:text-orange-300 dark:border-orange-700', icon: Edit2 },
};

const TYPE_LABEL_KEY: Record<string, string> = {
  shop_drawing: 'registers:submittalTypeShopDrawing', specification: 'registers:submittalTypeSpecification',
  material_sample: 'registers:submittalTypeMaterialSample', method_statement: 'registers:submittalTypeMethodStatement',
  calculation: 'registers:submittalTypeCalculation', other: 'registers:submittalTypeOther',
};

function isOverdue(s: Submittal): boolean {
  if (!isOpenSubmittal(s)) return false;
  if (!s.dueDate) return false;
  return s.dueDate < Date.now();
}

// ── Form ──────────────────────────────────────────────────────────────────────

function SubmittalForm({
  initial, projects, fixedProjectId, onSave, onCancel,
}: {
  initial?: Partial<Submittal>;
  projects: Project[];
  fixedProjectId?: string;
  onSave: (data: Partial<Submittal>) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initial?.title || '');
  const [submittalNumber, setSubmittalNumber] = useState(initial?.submittalNumber || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [submittalType, setSubmittalType] = useState(initial?.submittalType || 'shop_drawing');
  const [status, setStatus] = useState(initial?.status || 'draft');
  const [revision, setRevision] = useState(initial?.revision || 'A');
  const [submittedBy, setSubmittedBy] = useState(initial?.submittedBy || '');
  const [submittedTo, setSubmittedTo] = useState(initial?.submittedTo || '');
  const [dueDate, setDueDate] = useState<Date | undefined>(initial?.dueDate ? new Date(initial.dueDate) : undefined);
  const [reviewComments, setReviewComments] = useState(initial?.reviewComments || '');
  const [projectId, setProjectId] = useState(fixedProjectId || initial?.projectId || '');
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { toast.error(t('registers:submittalTitleRequiredError')); return; }
    if (!projectId) { toast.error(t('registers:submittalProjectRequiredError')); return; }
    setSaving(true);
    try {
      await onSave({ title, submittalNumber, description, submittalType, status, revision, submittedBy, submittedTo, dueDate: dueDate?.getTime(), reviewComments, projectId });
    } finally { setSaving(false); }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        {!fixedProjectId && (
          <div className="col-span-2 space-y-1.5">
            <Label>{t('registers:projectRequired')}</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder={t('registers:selectProject')} /></SelectTrigger>
              <SelectContent>
                {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="subNo">{t('registers:submittalNoLabel')}</Label>
          <Input id="subNo" value={submittalNumber} onChange={e => setSubmittalNumber(e.target.value)} placeholder={t('registers:submittalNoPlaceholder')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rev">{t('registers:revisionLabel')}</Label>
          <Input id="rev" value={revision} onChange={e => setRevision(e.target.value)} placeholder={t('registers:revisionPlaceholder')} />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="title">{t('registers:titleRequired')}</Label>
          <Input id="title" value={title} onChange={e => setTitle(e.target.value)} placeholder="Burðarþolsteikningar — Þak" required />
        </div>
        <div className="space-y-1.5">
          <Label>{t('common:type')}</Label>
          <Select value={submittalType} onValueChange={setSubmittalType}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.keys(TYPE_LABEL_KEY).map((v) => <SelectItem key={v} value={v}>{t(TYPE_LABEL_KEY[v])}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>{t('common:status')}</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.keys(STATUS_CONFIG).map((v) => <SelectItem key={v} value={v}>{t(STATUS_CONFIG[v].labelKey)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="subBy">{t('registers:submittedByLabel')}</Label>
          <Input id="subBy" value={submittedBy} onChange={e => setSubmittedBy(e.target.value)} placeholder={t('registers:submittedByPlaceholder')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="subTo">{t('registers:submittedTo')}</Label>
          <Input id="subTo" value={submittedTo} onChange={e => setSubmittedTo(e.target.value)} placeholder={t('registers:submittedToPlaceholder')} />
        </div>
        <div className="space-y-1.5">
          <Label>{t('common:dueDate')}</Label>
          <DatePicker date={dueDate} setDate={setDueDate} />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="desc">{t('common:description')}</Label>
          <Textarea id="desc" value={description} onChange={e => setDescription(e.target.value)} rows={2} />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="rc">{t('registers:reviewCommentsLabel')}</Label>
          <Textarea id="rc" value={reviewComments} onChange={e => setReviewComments(e.target.value)} rows={2} placeholder={t('registers:reviewerNotesPlaceholder')} />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>{t('common:cancel')}</Button>
        <Button type="submit" disabled={saving}>{saving ? t('common:saving') : initial?.id ? t('common:update') : t('common:create')}</Button>
      </DialogFooter>
    </form>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

interface Props { projectId?: string; }

export function SubmittalRegister({ projectId: fixedProjectId }: Props = {}) {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);
  const [submittals, setSubmittals] = useState<Submittal[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Submittal | null>(null);
  const [deleting, setDeleting] = useState<Submittal | null>(null);
  const [projectFilter, setProjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [subs, projs] = await Promise.all([
        tauriAdapter.invoke<Submittal[]>('submittal:list', fixedProjectId ? { projectId: fixedProjectId } : {}),
        tauriAdapter.invoke<Project[]>('project:list', {}),
      ]);
      const projMap = Object.fromEntries((projs || []).map((p: Project) => [p.id, p.name]));
      const enriched = (subs || []).map(s => ({ ...s, projectName: projMap[s.projectId] || s.projectId }));
      setSubmittals(enriched);
      setProjects(projs || []);
    } catch { toast.error(t('registers:loadSubmittalsFailed')); }
    finally { setLoading(false); }
  }, [fixedProjectId, t]);

  useEffect(() => {
    loadData();
    const handler = (e: Event) => {
      const { type } = (e as CustomEvent<DataChangedDetail>).detail;
      if (type === 'submittal' || type === 'all') loadData();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [loadData]);

  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const visibility = partitionByProjectVisibility(submittals, (row) => row.projectId, parked, { showParked, explicitProjectId: fixedProjectId || projectFilter });
  const inView = visibility.visible;

  const filtered = inView.filter(s => {
    if (projectFilter !== 'all' && s.projectId !== projectFilter) return false;
    if (statusFilter !== 'all' && s.status !== statusFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return s.title.toLowerCase().includes(q) ||
        s.submittalNumber.toLowerCase().includes(q) ||
        s.submittedTo.toLowerCase().includes(q) ||
        s.submittedBy.toLowerCase().includes(q);
    }
    return true;
  });

  const overdueCount = inView.filter(isOverdue).length;

  const handleCreate = async (data: Partial<Submittal>) => {
    try {
      const result = await tauriAdapter.invoke<Submittal>('submittal:create', { data });
      if (!result) throw new Error('No result');
      emitDataChanged({ type: 'submittal', action: 'create', id: result.id });
      toast.success(t('registers:submittalCreatedToast', { title: data.title }));
      setFormOpen(false);
      loadData();
    } catch (e) { toast.error(t('registers:submittalFailedToast', { error: e })); throw e; }
  };

  const handleUpdate = async (data: Partial<Submittal>) => {
    if (!editing) return;
    try {
      await tauriAdapter.invoke('submittal:update', { id: editing.id, data });
      emitDataChanged({ type: 'submittal', action: 'update', id: editing.id });
      toast.success(t('registers:submittalUpdatedToast'));
      setEditing(null);
      loadData();
    } catch (e) { toast.error(t('registers:submittalFailedToast', { error: e })); throw e; }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await tauriAdapter.invoke('submittal:delete', { id: deleting.id });
      emitDataChanged({ type: 'submittal', action: 'delete', id: deleting.id });
      toast.success(t('registers:submittalDeletedToast'));
      setDeleting(null);
      loadData();
    } catch (e) { toast.error(t('registers:submittalFailedToast', { error: e })); }
  };

  const handleExportCSV = () => {
    const rows = filtered.map(s => [
      s.submittalNumber, s.title, t(TYPE_LABEL_KEY[s.submittalType] ?? 'registers:submittalTypeOther'),
      t(STATUS_CONFIG[s.status]?.labelKey ?? 'registers:submittalStatusDraft'), s.revision,
      s.submittedBy, s.submittedTo,
      s.dueDate ? formatDate(s.dueDate) : '',
      s.projectName || s.projectId,
      isOverdue(s) ? t('common:yes') : t('common:no'),
    ]);
    downloadCSV([
      t('registers:submittalNoColumn'), t('common:title'), t('common:type'), t('common:status'), t('registers:revColumn'),
      t('registers:fromColumnShort'), t('registers:toColumnShort'), t('registers:dueDateColumn'), t('common:project'), t('registers:overdue'),
    ], rows, 'submittals.csv');
    toast.success(t('registers:csvExportedToast'));
  };

  const handlePrint = () => {
    const html = `<!DOCTYPE html><html><head><title>${t('registers:submittalRegisterTitle')}</title>
<style>
  @page{margin:0}body{margin:16mm;font-family:Arial,sans-serif;font-size:11px}
  h1{font-size:16px;margin-bottom:4px}p{color:#666;margin:0 0 12px}
  table{width:100%;border-collapse:collapse}
  th{background:#1e293b;color:white;padding:6px 8px;text-align:left;font-size:10px}
  td{padding:5px 8px;border-bottom:1px solid #e2e8f0;font-size:10px}
  tr:nth-child(even)td{background:#f8fafc}
  .overdue{color:#dc2626;font-weight:700}
</style></head><body>
<h1>${t('registers:submittalRegisterTitle')}</h1>
<p>${t('registers:printGeneratedSubmittalsCount', { date: formatDate(Date.now()), n: filtered.length })}</p>
<table><thead><tr>
  <th>${t('registers:submittalNoColumn')}</th><th>${t('common:title')}</th><th>${t('common:type')}</th><th>${t('common:status')}</th><th>${t('registers:revColumn')}</th><th>${t('registers:submittedByLabel')}</th><th>${t('registers:submittedTo')}</th><th>${t('registers:dueColumnShort')}</th><th>${t('common:project')}</th>
</tr></thead><tbody>
${filtered.map(s => `<tr>
  <td>${s.submittalNumber}</td>
  <td>${s.title}</td>
  <td>${t(TYPE_LABEL_KEY[s.submittalType] ?? 'registers:submittalTypeOther')}</td>
  <td>${t(STATUS_CONFIG[s.status]?.labelKey ?? 'registers:submittalStatusDraft')}</td>
  <td>${s.revision}</td>
  <td>${s.submittedBy}</td>
  <td>${s.submittedTo}</td>
  <td class="${isOverdue(s) ? 'overdue' : ''}">${s.dueDate ? formatDate(s.dueDate) : '—'}</td>
  <td>${s.projectName || ''}</td>
</tr>`).join('')}
</tbody></table></body></html>`;
    printHtmlReport(html);
    toast.success(t('registers:sentToPrinterToast'));
  };

  return (
    <div className="space-y-5">
      {!fixedProjectId && (
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <FileCheck className="h-6 w-6 text-primary" />
              {t('registers:submittalRegisterTitle')}
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {t('registers:submittalRegisterSubtitle')}
            </p>
          </div>
          <Button onClick={() => setFormOpen(true)} className="gap-2">
            <Plus className="h-4 w-4" />{t('registers:newSubmittalButton')}
          </Button>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-4 gap-3">
        {[
          { label: t('common:total'), value: inView.length, cls: '' },
          { label: t('registers:pendingReviewLabel'), value: inView.filter(s => ['submitted','under_review'].includes(s.status)).length, cls: 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30' },
          { label: t('registers:submittalStatusApproved'), value: inView.filter(s => s.status.startsWith('approved')).length, cls: 'border-green-300 bg-green-50 dark:border-green-800 dark:bg-green-950/30' },
          { label: t('registers:overdue'), value: overdueCount, cls: overdueCount > 0 ? 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30' : '' },
        ].map(stat => (
          <div key={stat.label} className={`rounded-lg border p-3 text-center ${stat.cls}`}>
            <div className="text-2xl font-bold">{stat.value}</div>
            <div className="text-xs text-muted-foreground">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-2 flex-wrap">
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('registers:searchSubmittalsPlaceholder')} className="h-9 w-60" />
        {!fixedProjectId && (
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="h-9 w-44"><SelectValue placeholder={t('registers:allProjects')} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('registers:allProjects')}</SelectItem>
              {projects.map(p => <SelectItem key={p.id} value={p.id}>{projectOptionLabel(p)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-9 w-44"><SelectValue placeholder={t('registers:allStatusesTitleCase')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('registers:allStatusesTitleCase')}</SelectItem>
            {Object.keys(STATUS_CONFIG).map((v) => <SelectItem key={v} value={v}>{t(STATUS_CONFIG[v].labelKey)}</SelectItem>)}
          </SelectContent>
        </Select>
        {(projectFilter !== 'all' || statusFilter !== 'all' || search) && (
          <Button variant="ghost" size="sm" onClick={() => { setProjectFilter('all'); setStatusFilter('all'); setSearch(''); }} className="h-9 gap-1">
            <X className="h-3 w-3" />{t('common:clear')}
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{t('registers:filteredOfTotal', { filtered: filtered.length, total: inView.length })}</span>
          <Button variant="outline" size="sm" onClick={handleExportCSV} className="gap-1.5"><Download className="h-4 w-4" />CSV</Button>
          <Button variant="outline" size="sm" onClick={handlePrint} className="gap-1.5"><Printer className="h-4 w-4" />{t('registers:printButton')}</Button>
          {fixedProjectId && <Button size="sm" onClick={() => setFormOpen(true)} className="gap-1.5"><Plus className="h-4 w-4" />{t('common:newButton')}</Button>}
        </div>
      </div>

      <ParkedProjectsNotice hiddenCount={visibility.hiddenCount} hasParked={parked.size > 0} />

      {/* Table */}
      {loading ? (
        <div className="text-center py-10 text-muted-foreground text-sm">{t('common:loading')}</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground text-sm">
          {submittals.length === 0 ? t('registers:noSubmittalsYet') : t('registers:noSubmittalsMatchFilters')}
        </div>
      ) : (
        <div className="rounded-lg border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/60">
              <tr className="text-xs text-muted-foreground font-semibold uppercase tracking-wide">
                <th className="text-left p-3">{t('registers:noTitleColumn')}</th>
                <th className="text-left p-3">{t('common:type')}</th>
                <th className="text-left p-3">{t('common:status')}</th>
                <th className="text-left p-3">{t('registers:submittedTo')}</th>
                <th className="text-left p-3">{t('registers:dueColumnShort')}</th>
                {!fixedProjectId && <th className="text-left p-3">{t('common:project')}</th>}
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(s => {
                const sc = STATUS_CONFIG[s.status] || STATUS_CONFIG.draft;
                const StatusIcon = sc.icon;
                const overdue = isOverdue(s);
                return (
                  <tr key={s.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                    <td className="p-3">
                      <div className="font-medium">{s.submittalNumber ? `${s.submittalNumber} — ` : ''}{s.title}</div>
                      {s.description && <div className="text-xs text-muted-foreground line-clamp-1 mt-0.5">{s.description}</div>}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">{t(TYPE_LABEL_KEY[s.submittalType] ?? 'registers:submittalTypeOther')}</td>
                    <td className="p-3">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                        <StatusIcon className="h-3 w-3" />{t(sc.labelKey)}
                      </span>
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">{s.submittedTo || '—'}</td>
                    <td className="p-3 text-xs">
                      {s.dueDate
                        ? <span className={overdue ? 'text-red-500 font-semibold' : 'text-muted-foreground'}>
                            {formatDate(s.dueDate)}{overdue ? ' ⚠' : ''}
                          </span>
                        : <span className="text-muted-foreground">—</span>}
                    </td>
                    {!fixedProjectId && <td className="p-3 text-xs text-muted-foreground">{s.projectName || '—'}</td>}
                    <td className="p-3">
                      <div className="flex items-center gap-1 justify-end">
                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setEditing(s)}>
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive" onClick={() => setDeleting(s)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={formOpen} onOpenChange={v => !v && setFormOpen(false)}>
        <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{t('registers:newSubmittalButton')}</DialogTitle></DialogHeader>
          <SubmittalForm projects={projects} fixedProjectId={fixedProjectId} onSave={handleCreate} onCancel={() => setFormOpen(false)} />
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={!!editing} onOpenChange={v => !v && setEditing(null)}>
        <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{t('registers:editSubmittalDialogTitle')}</DialogTitle></DialogHeader>
          {editing && <SubmittalForm initial={editing} projects={projects} fixedProjectId={fixedProjectId} onSave={handleUpdate} onCancel={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={v => !v && setDeleting(null)}
        title={t('registers:deleteSubmittalTitle')}
        description={t('registers:deleteSubmittalConfirmDescription', { title: deleting?.title })}
        onConfirm={handleDelete}
        confirmText={t('common:delete')}
        variant="destructive"
      />
    </div>
  );
}
