import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Badge } from '../components/ui/badge';
import { EmailCard } from '../components/email/EmailCard';
import { EmailImportDialog } from '../components/email/EmailImportDialog';
import { ipc } from '../lib/ipc';
import type { EmailIntel, EmailUrgency, EmailStatus } from '../components/email/types';
import type { Project } from '@/shared/types';
import { tauriAdapter } from '../lib/tauriAdapter';
import { DATA_CHANGED_EVENT } from '../lib/toolExecutor';
import { useToast } from '../components/ui/toast';
import { downloadCSV, printHtmlReport } from '../lib/exportUtils';
import {
  Mail,
  Plus,
  Search,
  Inbox,
  Trash2,
  Square,
  CheckSquare2,
  X,
  Download,
  Printer,
} from 'lucide-react';
import { formatDate } from '../lib/dateFormat';
import {
  displayEmailStatus,
  displayEmailUrgency,
  isPendingEmail,
  isResolvedEmail,
  isUrgentEmail,
} from '../lib/emailStatus';

interface EmailRegisterProps {
  /** When provided, locks the view to a single project (used in ProjectDetail tab) */
  lockedProjectId?: string;
}

// ── Print report ──────────────────────────────────────────────────────────────

type TFn = (key: string, options?: Record<string, unknown>) => string;

function buildEmailRegisterHtml(emails: EmailIntel[], t: TFn, projectName?: string): string {
  const now = formatDate(Date.now());
  const title = projectName ? t('registers:emailRegisterPrintTitleWithProject', { project: projectName }) : t('registers:emailRegisterPrintTitle');

  const urgencyColor: Record<string, string> = {
    urgent: '#dc2626', action_required: '#d97706', routine: '#2563eb',
  };
  const urgencyBg: Record<string, string> = {
    urgent: '#fef2f2', action_required: '#fffbeb', routine: '#eff6ff',
  };
  const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');

  const urgentCount = emails.filter(e => isUrgentEmail(e.urgency)).length;
  const actionCount = emails.filter(e => displayEmailUrgency(e.urgency) === 'action_required').length;
  const resolvedCount = emails.filter(e => isResolvedEmail(e.status)).length;

  const cards = emails.map(e => {
    const urg = displayEmailUrgency(e.urgency);
    const sts = displayEmailStatus(e.status);
    const actions = (e.suggestedActions || []).filter(a => a.reason);
    const linked = (e.linkedItems || []);
    const fmtDate = (ts: number | null) => ts ? formatDate(ts) : '—';
    return `
    <div style="margin-bottom:14px;border:1px solid #e2e8f0;border-radius:6px;overflow:hidden;break-inside:avoid;page-break-inside:avoid">
      <div style="display:flex;align-items:baseline;gap:10px;padding:7px 12px;background:#0f172a;color:#fff">
        <span style="font-weight:700;font-size:9.5pt;flex:1">${esc(e.subject || '(no subject)')}</span>
        <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${urgencyBg[urg]};color:${urgencyColor[urg] || '#64748b'};white-space:nowrap">${urg.replace('_', ' ').toUpperCase()}</span>
        <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:#1e293b;color:#94a3b8;border:1px solid #334155;white-space:nowrap">${sts.replace('_', ' ')}</span>
      </div>
      <div style="padding:5px 12px;font-size:8pt;color:#475569;background:#f8fafc;border-bottom:1px solid #e2e8f0;display:flex;gap:16px;flex-wrap:wrap">
        <span><strong>${t('registers:printFromLabel')}</strong> ${esc(e.senderName)}${e.senderCompany ? ` · ${esc(e.senderCompany)}` : ''} &lt;${esc(e.senderEmail)}&gt;</span>
        <span><strong>${t('registers:printDateLabel')}</strong> ${fmtDate(e.emailDate || e.createdAt)}</span>
        ${e.projectName ? `<span><strong>${t('registers:printProjectLabel')}</strong> ${esc(e.projectName)}</span>` : ''}
      </div>
      ${e.summary ? `<div style="padding:8px 12px;border-left:3px solid ${urgencyColor[urg] || '#94a3b8'}"><div style="font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-bottom:3px">${t('registers:summaryLabel')}</div><div style="font-size:8.5pt;color:#1e293b;line-height:1.5;white-space:pre-wrap">${esc(e.summary)}</div></div>` : ''}
      ${actions.length > 0 ? `<div style="padding:6px 12px;background:#fffbeb;border-top:1px solid #fde68a"><div style="font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#92400e;margin-bottom:4px">${t('registers:printSuggestedActionsLabel')}</div>${actions.map(a => `<div style="font-size:8pt;color:#1e293b;padding:1px 0">· ${esc(a.reason)}</div>`).join('')}</div>` : ''}
      ${linked.length > 0 ? `<div style="padding:5px 12px;background:#f0fdf4;border-top:1px solid #bbf7d0"><div style="font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#14532d;margin-bottom:3px">${t('registers:printLinkedItemsLabel')}</div>${linked.map(l => `<span style="display:inline-block;margin:1px 4px 1px 0;padding:1px 8px;border-radius:99px;font-size:7.5pt;background:#dcfce7;color:#166534;border:1px solid #86efac">${esc(l.label || l.type)}</span>`).join('')}</div>` : ''}
    </div>`;
  }).join('');

  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<title>${title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4;margin:0}
  body{margin:12mm 14mm;font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid #0f172a">
  <div>
    <div style="font-size:20pt;font-weight:800;color:#0f172a;letter-spacing:-0.5px">${title}</div>
    <div style="font-size:9pt;color:#64748b;margin-top:3px">${emails.length === 1 ? t('registers:printEmailsGeneratedOne', { n: emails.length, date: now }) : t('registers:printEmailsGeneratedOther', { n: emails.length, date: now })}</div>
  </div>
</div>
<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:18px">
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc"><div style="font-size:18pt;font-weight:800;color:#0f172a">${emails.length}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#94a3b8;margin-top:2px">${t('common:total')}</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #fecaca;background:#fef2f2"><div style="font-size:18pt;font-weight:800;color:#dc2626">${urgentCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#dc2626;margin-top:2px">${t('registers:emailUrgencyUrgent')}</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #fed7aa;background:#fffbeb"><div style="font-size:18pt;font-weight:800;color:#d97706">${actionCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#d97706;margin-top:2px">${t('registers:emailUrgencyActionRequired')}</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #bbf7d0;background:#f0fdf4"><div style="font-size:18pt;font-weight:800;color:#16a34a">${resolvedCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#16a34a;margin-top:2px">${t('registers:emailStatusResolved')}</div></div>
</div>
${cards || `<p style="text-align:center;color:#94a3b8;padding:32px">${t('registers:printNoEmailsToDisplay')}</p>`}
<div style="margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8">
  <span>${t('registers:emailRegisterPrintTitle')}${projectName ? ` — ${projectName}` : ''}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>
</body></html>`;
}

const URGENCY_OPTIONS: { value: EmailUrgency | 'all'; labelKey: string }[] = [
  { value: 'all', labelKey: 'registers:allUrgencyOption' },
  { value: 'urgent', labelKey: 'registers:emailUrgencyUrgent' },
  { value: 'action_required', labelKey: 'registers:emailUrgencyActionRequired' },
  { value: 'routine', labelKey: 'registers:emailUrgencyRoutine' },
];

const STATUS_OPTIONS: { value: EmailStatus | 'all'; labelKey: string }[] = [
  { value: 'all', labelKey: 'registers:allStatusOption' },
  { value: 'new', labelKey: 'registers:emailStatusNew' },
  { value: 'action_pending', labelKey: 'registers:emailStatusActionPending' },
  { value: 'noted', labelKey: 'registers:emailStatusNoted' },
  { value: 'resolved', labelKey: 'registers:emailStatusResolved' },
];

export function EmailRegister({ lockedProjectId }: EmailRegisterProps) {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);
  const [emails, setEmails] = useState<EmailIntel[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [importOpen, setImportOpen] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterProject, setFilterProject] = useState<string>('all');
  const [filterUrgency, setFilterUrgency] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  // Multi-select
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [emailList, projectList] = await Promise.all([
        ipc.emailIntel.list<EmailIntel[]>(lockedProjectId || undefined),
        lockedProjectId ? Promise.resolve([]) : tauriAdapter.invoke<Project[]>('project:list', undefined),
      ]);

      const projMap = new Map((projectList || []).map((p) => [p.id, p.name]));
      const parsed = (emailList || [])
        .map((e) => ({ ...e, projectName: e.projectId ? (projMap.get(e.projectId) ?? null) : null }))
        .sort((a, b) => b.createdAt - a.createdAt);

      setEmails(parsed);
      if (!lockedProjectId) setProjects(projectList || []);
    } catch (err) {
      console.error('[EmailRegister] Load failed:', err);
    } finally {
      setLoading(false);
    }
  }, [lockedProjectId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // React to data changes from other components (Atlas, other registers)
  useEffect(() => {
    const handler = () => loadData();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [loadData]);

  // Clear selection when filters change
  useEffect(() => {
    setSelectedIds(new Set());
  }, [searchQuery, filterProject, filterUrgency, filterStatus]);

  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const visibility = partitionByProjectVisibility(emails, (row) => row.projectId, parked, { showParked, explicitProjectId: lockedProjectId || filterProject });
  const inView = visibility.visible;

  // Filtered list
  const filtered = inView.filter((e) => {
    if (filterProject !== 'all' && e.projectId !== filterProject) return false;
    if (filterUrgency !== 'all' && displayEmailUrgency(e.urgency) !== filterUrgency) return false;
    if (filterStatus !== 'all' && displayEmailStatus(e.status) !== filterStatus) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        e.subject.toLowerCase().includes(q) ||
        e.senderName.toLowerCase().includes(q) ||
        e.senderEmail.toLowerCase().includes(q) ||
        e.senderCompany.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const allSelected = filtered.length > 0 && filtered.every((e) => selectedIds.has(e.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((e) => e.id)));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      // Rows affected per row: a selection that was already gone must not read
      // as a completed deletion. Report what ACTUALLY changed.
      const results = await Promise.all([...selectedIds].map((id) => ipc.emailIntel.delete(id)));
      const removed = results.filter((n) => n > 0).length;
      if (removed === 0) {
        toast.error(t('registers:deleteNothingChangedToast'));
      } else {
        toast.success(removed === 1
          ? t('registers:deletedEmailsToastOne', { n: removed })
          : t('registers:deletedEmailsToastOther', { n: removed }));
      }
      setSelectedIds(new Set());
      loadData();
    } catch {
      toast.error(t('registers:failedToDeleteSelectedEmails'));
    } finally {
      setBulkDeleting(false);
    }
  };

  // Stats
  const stats = {
    total: inView.length,
    urgent: inView.filter((e) => isUrgentEmail(e.urgency)).length,
    actionRequired: inView.filter((e) => displayEmailUrgency(e.urgency) === 'action_required').length,
    pending: inView.filter((e) => isPendingEmail(e.status)).length,
  };

  const allProjects = projects;

  return (
    <div className="space-y-4">
      {/* Header — hidden when locked to project (ProjectDetail provides its own header context) */}
      {!lockedProjectId && (
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <Mail className="h-6 w-6 text-primary" />
              {t('registers:emailRegisterHeaderTitle')}
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {t('registers:emailRegisterSubtitle')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="gap-2"
              onClick={() => {
                // Lean CSV: structured metadata only — no long summary text
                const rows = filtered.map(e => {
                  const proj = projects.find(p => p.id === e.projectId)?.name || e.projectName || e.projectId || '';
                  const actionRequired = (e.suggestedActions || []).some(a => !a.executed) ? t('common:yes') : t('common:no');
                  const emailDate = (e.emailDate || e.createdAt)
                    ? formatDate(e.emailDate || e.createdAt!)
                    : '';
                  return [
                    e.subject,
                    e.senderName || '',
                    e.senderEmail || '',
                    e.senderCompany || '',
                    proj,
                    displayEmailUrgency(e.urgency).replace('_', ' '),
                    displayEmailStatus(e.status).replace('_', ' '),
                    actionRequired,
                    emailDate,
                  ];
                });
                const ok = downloadCSV(
                  [t('registers:csvColumnSubject'), t('registers:csvColumnSender'), t('registers:csvColumnEmail'), t('registers:csvColumnCompany'), t('registers:csvColumnProject'), t('registers:csvColumnUrgency'), t('registers:csvColumnStatus'), t('registers:csvColumnActionRequired'), t('registers:csvColumnDate')],
                  rows,
                  'email-register.csv'
                );
                if (ok) toast.success(filtered.length === 1
                  ? t('registers:exportedEmailsToCsvOne', { n: filtered.length })
                  : t('registers:exportedEmailsToCsvOther', { n: filtered.length }));
                else toast.error(t('registers:csvExportFailed'));
              }}>
              <Download className="h-4 w-4" />
              CSV
            </Button>
            <Button variant="outline" size="sm" className="gap-2"
              onClick={() => {
                const projectName = lockedProjectId
                  ? projects.find(p => p.id === lockedProjectId)?.name
                  : undefined;
                const ok = printHtmlReport(buildEmailRegisterHtml(filtered, t, projectName));
                if (ok) toast.success(t('registers:reportSentToPrinter'));
                else toast.error(t('registers:printDialogFailed'));
              }}>
              <Printer className="h-4 w-4" />
              {t('registers:printButton')}
            </Button>
            <Button onClick={() => setImportOpen(true)} className="gap-2">
              <Plus className="h-4 w-4" />
              {t('registers:importEmailTitle')}
            </Button>
          </div>
        </div>
      )}

      {/* Stats row — standalone page only */}
      {!lockedProjectId && (
        <div className="grid grid-cols-4 gap-3">
          <div className="rounded-lg border border-border bg-card p-3 text-center">
            <div className="text-2xl font-bold">{stats.total}</div>
            <div className="text-xs text-muted-foreground">{t('common:total')}</div>
          </div>
          <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-3 text-center">
            <div className="text-2xl font-bold text-red-700 dark:text-red-300">{stats.urgent}</div>
            <div className="text-xs text-red-600 dark:text-red-400">{t('registers:emailUrgencyUrgent')}</div>
          </div>
          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-3 text-center">
            <div className="text-2xl font-bold text-amber-700 dark:text-amber-300">{stats.actionRequired}</div>
            <div className="text-xs text-amber-600 dark:text-amber-400">{t('registers:emailUrgencyActionRequired')}</div>
          </div>
          <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 p-3 text-center">
            <div className="text-2xl font-bold text-blue-700 dark:text-blue-300">{stats.pending}</div>
            <div className="text-xs text-blue-600 dark:text-blue-400">{t('registers:emailStatNeedsAttention')}</div>
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('registers:emailSearchPlaceholder')}
            className="pl-9 h-9"
          />
        </div>

        {!lockedProjectId && (
          <Select value={filterProject} onValueChange={setFilterProject}>
            <SelectTrigger className="h-9 w-44">
              <SelectValue placeholder={t('registers:allProjects')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('registers:allProjects')}</SelectItem>
              {allProjects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {projectOptionLabel(p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Select value={filterUrgency} onValueChange={setFilterUrgency}>
          <SelectTrigger className="h-9 w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {URGENCY_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {t(o.labelKey)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="h-9 w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {t(o.labelKey)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Import button in project-locked mode */}
        {lockedProjectId && (
          <Button onClick={() => setImportOpen(true)} size="sm" className="gap-2 ml-auto">
            <Plus className="h-4 w-4" />
            {t('registers:importEmailTitle')}
          </Button>
        )}
      </div>

      {/* Active filter chips */}
      {(filterUrgency !== 'all' || filterStatus !== 'all' || filterProject !== 'all') && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-muted-foreground">{t('registers:filtersColonLabel')}</span>
          {filterUrgency !== 'all' && (
            <Badge
              variant="secondary"
              className="text-xs cursor-pointer gap-1"
              onClick={() => setFilterUrgency('all')}
            >
              {t(URGENCY_OPTIONS.find((o) => o.value === filterUrgency)?.labelKey ?? 'registers:allUrgencyOption')} ×
            </Badge>
          )}
          {filterStatus !== 'all' && (
            <Badge
              variant="secondary"
              className="text-xs cursor-pointer gap-1"
              onClick={() => setFilterStatus('all')}
            >
              {t(STATUS_OPTIONS.find((o) => o.value === filterStatus)?.labelKey ?? 'registers:allStatusOption')} ×
            </Badge>
          )}
          {filterProject !== 'all' && !lockedProjectId && (
            <Badge
              variant="secondary"
              className="text-xs cursor-pointer gap-1"
              onClick={() => setFilterProject('all')}
            >
              {allProjects.find((p) => p.id === filterProject)?.name} ×
            </Badge>
          )}
        </div>
      )}

      <ParkedProjectsNotice hiddenCount={visibility.hiddenCount} hasParked={parked.size > 0} />

      {/* Email list */}
      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
          {t('common:loading')}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center gap-3">
          <div className="h-16 w-16 rounded-full bg-muted flex items-center justify-center">
            <Inbox className="h-8 w-8 text-muted-foreground" />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">
              {emails.length === 0 ? t('registers:noEmailsImportedYet') : t('registers:noEmailsMatchFilters')}
            </p>
            {emails.length === 0 && (
              <p className="text-xs text-muted-foreground mt-1">
                {t('registers:clickImportEmailHint')}
              </p>
            )}
          </div>
          {emails.length === 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setImportOpen(true)}
              className="gap-2 mt-1"
            >
              <Plus className="h-4 w-4" />
              {t('registers:importFirstEmailButton')}
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Bulk action bar */}
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              className="rounded border-border"
              checked={allSelected}
              onChange={toggleSelectAll}
              aria-label={t('registers:selectAllEmailsAriaLabel')}
            />
            <p className="text-xs text-muted-foreground flex-1">
              {filtered.length === 1
                ? t('registers:emailCountLabelOne', { n: filtered.length })
                : t('registers:emailCountLabelOther', { n: filtered.length })}
              {filtered.length !== inView.length && ` (${t('registers:totalCount', { n: inView.length })})`}
            </p>
            {selectedIds.size > 0 && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-primary/5 border border-primary/20">
                <span className="text-sm font-medium text-primary">{t('registers:selectedCount', { n: selectedIds.size })}</span>
                <Button size="sm" variant="outline" onClick={toggleSelectAll} className="h-7 gap-1 text-xs">
                  {allSelected ? <Square className="h-3 w-3" /> : <CheckSquare2 className="h-3 w-3" />}
                  {allSelected ? t('registers:deselectAll') : t('registers:selectAll')}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={handleBulkDelete}
                  disabled={bulkDeleting}
                  className="h-7 gap-1 text-xs"
                >
                  <Trash2 className="h-3 w-3" />
                  {bulkDeleting ? t('registers:deletingEllipsis') : t('registers:deleteCount', { n: selectedIds.size })}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())} className="h-7 w-7 p-0">
                  <X className="h-3 w-3" />
                </Button>
              </div>
            )}
          </div>

          {filtered.map((email) => (
            <div key={email.id} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-4 rounded border-border"
                checked={selectedIds.has(email.id)}
                onChange={() => {
                  const next = new Set(selectedIds);
                  next.has(email.id) ? next.delete(email.id) : next.add(email.id);
                  setSelectedIds(next);
                }}
                aria-label={t('registers:selectEmailAriaLabel', { subject: email.subject })}
              />
              <div className="flex-1 min-w-0">
                <EmailCard email={email} onUpdated={loadData} />
              </div>
            </div>
          ))}
        </div>
      )}

      <EmailImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        projects={allProjects}
        lockedProjectId={lockedProjectId}
        onImported={loadData}
      />
    </div>
  );
}
