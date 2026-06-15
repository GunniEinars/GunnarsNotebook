import { useState, useEffect, useCallback } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Badge } from '../components/ui/badge';
import { EmailCard } from '../components/email/EmailCard';
import { EmailImportDialog } from '../components/email/EmailImportDialog';
import { noteToEmailIntel } from '../components/email/types';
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

interface EmailRegisterProps {
  /** When provided, locks the view to a single project (used in ProjectDetail tab) */
  lockedProjectId?: string;
}

// ── Print report ──────────────────────────────────────────────────────────────

function buildEmailRegisterHtml(emails: EmailIntel[], projectName?: string): string {
  const now = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const title = projectName ? `Email Intelligence — ${projectName}` : 'Email Intelligence Register';

  const urgencyColor: Record<string, string> = {
    urgent: '#dc2626', action_required: '#d97706', routine: '#2563eb',
  };
  const urgencyBg: Record<string, string> = {
    urgent: '#fef2f2', action_required: '#fffbeb', routine: '#eff6ff',
  };
  const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');

  const urgentCount = emails.filter(e => e.urgency === 'urgent').length;
  const actionCount = emails.filter(e => e.urgency === 'action_required').length;
  const resolvedCount = emails.filter(e => e.status === 'resolved').length;

  const cards = emails.map(e => {
    const urg = e.urgency || 'routine';
    const sts = e.status || 'new';
    const actions = (e.suggestedActions || []).filter(a => a.reason);
    const linked = (e.linkedItems || []);
    const fmtDate = (ts: number | null) => ts ? new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
    return `
    <div style="margin-bottom:14px;border:1px solid #e2e8f0;border-radius:6px;overflow:hidden;break-inside:avoid;page-break-inside:avoid">
      <div style="display:flex;align-items:baseline;gap:10px;padding:7px 12px;background:#0f172a;color:#fff">
        <span style="font-weight:700;font-size:9.5pt;flex:1">${esc(e.subject || '(no subject)')}</span>
        <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${urgencyBg[urg]};color:${urgencyColor[urg] || '#64748b'};white-space:nowrap">${urg.replace('_', ' ').toUpperCase()}</span>
        <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:#1e293b;color:#94a3b8;border:1px solid #334155;white-space:nowrap">${sts.replace('_', ' ')}</span>
      </div>
      <div style="padding:5px 12px;font-size:8pt;color:#475569;background:#f8fafc;border-bottom:1px solid #e2e8f0;display:flex;gap:16px;flex-wrap:wrap">
        <span><strong>From:</strong> ${esc(e.senderName)}${e.senderCompany ? ` · ${esc(e.senderCompany)}` : ''} &lt;${esc(e.senderEmail)}&gt;</span>
        <span><strong>Date:</strong> ${fmtDate(e.emailDate || e.createdAt)}</span>
        ${e.projectName ? `<span><strong>Project:</strong> ${esc(e.projectName)}</span>` : ''}
      </div>
      ${e.summary ? `<div style="padding:8px 12px;border-left:3px solid ${urgencyColor[urg] || '#94a3b8'}"><div style="font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-bottom:3px">Summary</div><div style="font-size:8.5pt;color:#1e293b;line-height:1.5;white-space:pre-wrap">${esc(e.summary)}</div></div>` : ''}
      ${actions.length > 0 ? `<div style="padding:6px 12px;background:#fffbeb;border-top:1px solid #fde68a"><div style="font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#92400e;margin-bottom:4px">Suggested Actions</div>${actions.map(a => `<div style="font-size:8pt;color:#1e293b;padding:1px 0">· ${esc(a.reason)}</div>`).join('')}</div>` : ''}
      ${linked.length > 0 ? `<div style="padding:5px 12px;background:#f0fdf4;border-top:1px solid #bbf7d0"><div style="font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#14532d;margin-bottom:3px">Linked Items</div>${linked.map(l => `<span style="display:inline-block;margin:1px 4px 1px 0;padding:1px 8px;border-radius:99px;font-size:7.5pt;background:#dcfce7;color:#166534;border:1px solid #86efac">${esc(l.label || l.type)}</span>`).join('')}</div>` : ''}
    </div>`;
  }).join('');

  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<title>${title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4;margin:12mm 14mm}
  body{font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid #0f172a">
  <div>
    <div style="font-size:20pt;font-weight:800;color:#0f172a;letter-spacing:-0.5px">${title}</div>
    <div style="font-size:9pt;color:#64748b;margin-top:3px">${emails.length} email${emails.length !== 1 ? 's' : ''} · Generated ${now}</div>
  </div>
</div>
<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:18px">
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc"><div style="font-size:18pt;font-weight:800;color:#0f172a">${emails.length}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#94a3b8;margin-top:2px">Total</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #fecaca;background:#fef2f2"><div style="font-size:18pt;font-weight:800;color:#dc2626">${urgentCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#dc2626;margin-top:2px">Urgent</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #fed7aa;background:#fffbeb"><div style="font-size:18pt;font-weight:800;color:#d97706">${actionCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#d97706;margin-top:2px">Action Required</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #bbf7d0;background:#f0fdf4"><div style="font-size:18pt;font-weight:800;color:#16a34a">${resolvedCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#16a34a;margin-top:2px">Resolved</div></div>
</div>
${cards || '<p style="text-align:center;color:#94a3b8;padding:32px">No emails to display.</p>'}
<div style="margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8">
  <span>Email Intelligence Register${projectName ? ` — ${projectName}` : ''}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>
</body></html>`;
}

const URGENCY_OPTIONS: { value: EmailUrgency | 'all'; label: string }[] = [
  { value: 'all', label: 'All urgency' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'action_required', label: 'Action Required' },
  { value: 'routine', label: 'Routine' },
];

const STATUS_OPTIONS: { value: EmailStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'All status' },
  { value: 'new', label: 'New' },
  { value: 'action_pending', label: 'Action Pending' },
  { value: 'noted', label: 'Noted' },
  { value: 'resolved', label: 'Resolved' },
];

export function EmailRegister({ lockedProjectId }: EmailRegisterProps) {
  const toast = useToast();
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
      const [noteList, projectList] = await Promise.all([
        tauriAdapter.invoke<any[]>('note:list', lockedProjectId ? { projectId: lockedProjectId } : {}),
        lockedProjectId ? Promise.resolve([]) : tauriAdapter.invoke<Project[]>('project:list', undefined),
      ]);

      const emailNotes = (noteList || []).filter(
        (n) => {
          const meta = typeof n.metadata === 'string'
            ? (() => { try { return JSON.parse(n.metadata); } catch { return {}; } })()
            : (n.metadata || {});
          return meta?.type === 'email_intel';
        }
      );
      const parsed = emailNotes
        .map(noteToEmailIntel)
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

  // Filtered list
  const filtered = emails.filter((e) => {
    if (filterProject !== 'all' && e.projectId !== filterProject) return false;
    if (filterUrgency !== 'all' && e.urgency !== filterUrgency) return false;
    if (filterStatus !== 'all' && e.status !== filterStatus) return false;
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
      await Promise.all([...selectedIds].map((id) => tauriAdapter.invoke('note:delete', { id })));
      toast.success(`Deleted ${selectedIds.size} email${selectedIds.size !== 1 ? 's' : ''}`);
      setSelectedIds(new Set());
      loadData();
    } catch {
      toast.error('Failed to delete selected emails');
    } finally {
      setBulkDeleting(false);
    }
  };

  // Stats
  const stats = {
    total: emails.length,
    urgent: emails.filter((e) => e.urgency === 'urgent').length,
    actionRequired: emails.filter((e) => e.urgency === 'action_required').length,
    pending: emails.filter((e) => e.status === 'action_pending' || e.status === 'new').length,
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
              Email Register
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Paste project emails to extract intelligence and create linked actions
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="gap-2"
              onClick={() => {
                // Lean CSV: structured metadata only — no long summary text
                const rows = filtered.map(e => {
                  const proj = projects.find(p => p.id === e.projectId)?.name || e.projectName || e.projectId || '';
                  const actionRequired = (e.suggestedActions || []).some(a => !a.executed) ? 'Yes' : 'No';
                  const emailDate = (e.emailDate || e.createdAt)
                    ? new Date(e.emailDate || e.createdAt!).toLocaleDateString('en-GB')
                    : '';
                  return [
                    e.subject,
                    e.senderName || '',
                    e.senderEmail || '',
                    e.senderCompany || '',
                    proj,
                    e.urgency.replace('_', ' '),
                    e.status.replace('_', ' '),
                    actionRequired,
                    emailDate,
                  ];
                });
                const ok = downloadCSV(
                  ['Subject','Sender','Email','Company','Project','Urgency','Status','Action Required','Date'],
                  rows,
                  'email-register.csv'
                );
                if (ok) toast.success(`Exported ${filtered.length} email${filtered.length !== 1 ? 's' : ''} to CSV`);
                else toast.error('CSV export failed');
              }}>
              <Download className="h-4 w-4" />
              CSV
            </Button>
            <Button variant="outline" size="sm" className="gap-2"
              onClick={() => {
                const projectName = lockedProjectId
                  ? projects.find(p => p.id === lockedProjectId)?.name
                  : undefined;
                const ok = printHtmlReport(buildEmailRegisterHtml(filtered, projectName));
                if (ok) toast.success('Report sent to printer');
                else toast.error('Could not open print dialog');
              }}>
              <Printer className="h-4 w-4" />
              Print
            </Button>
            <Button onClick={() => setImportOpen(true)} className="gap-2">
              <Plus className="h-4 w-4" />
              Import Email
            </Button>
          </div>
        </div>
      )}

      {/* Stats row — standalone page only */}
      {!lockedProjectId && (
        <div className="grid grid-cols-4 gap-3">
          <div className="rounded-lg border border-border bg-card p-3 text-center">
            <div className="text-2xl font-bold">{stats.total}</div>
            <div className="text-xs text-muted-foreground">Total</div>
          </div>
          <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-3 text-center">
            <div className="text-2xl font-bold text-red-700 dark:text-red-300">{stats.urgent}</div>
            <div className="text-xs text-red-600 dark:text-red-400">Urgent</div>
          </div>
          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-3 text-center">
            <div className="text-2xl font-bold text-amber-700 dark:text-amber-300">{stats.actionRequired}</div>
            <div className="text-xs text-amber-600 dark:text-amber-400">Action Required</div>
          </div>
          <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 p-3 text-center">
            <div className="text-2xl font-bold text-blue-700 dark:text-blue-300">{stats.pending}</div>
            <div className="text-xs text-blue-600 dark:text-blue-400">Needs Attention</div>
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
            placeholder="Search sender, subject, summary..."
            className="pl-9 h-9"
          />
        </div>

        {!lockedProjectId && (
          <Select value={filterProject} onValueChange={setFilterProject}>
            <SelectTrigger className="h-9 w-44">
              <SelectValue placeholder="All projects" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              {allProjects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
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
                {o.label}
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
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Import button in project-locked mode */}
        {lockedProjectId && (
          <Button onClick={() => setImportOpen(true)} size="sm" className="gap-2 ml-auto">
            <Plus className="h-4 w-4" />
            Import Email
          </Button>
        )}
      </div>

      {/* Active filter chips */}
      {(filterUrgency !== 'all' || filterStatus !== 'all' || filterProject !== 'all') && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-muted-foreground">Filters:</span>
          {filterUrgency !== 'all' && (
            <Badge
              variant="secondary"
              className="text-xs cursor-pointer gap-1"
              onClick={() => setFilterUrgency('all')}
            >
              {URGENCY_OPTIONS.find((o) => o.value === filterUrgency)?.label} ×
            </Badge>
          )}
          {filterStatus !== 'all' && (
            <Badge
              variant="secondary"
              className="text-xs cursor-pointer gap-1"
              onClick={() => setFilterStatus('all')}
            >
              {STATUS_OPTIONS.find((o) => o.value === filterStatus)?.label} ×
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

      {/* Email list */}
      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
          Loading emails...
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center gap-3">
          <div className="h-16 w-16 rounded-full bg-muted flex items-center justify-center">
            <Inbox className="h-8 w-8 text-muted-foreground" />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">
              {emails.length === 0 ? 'No emails imported yet' : 'No emails match your filters'}
            </p>
            {emails.length === 0 && (
              <p className="text-xs text-muted-foreground mt-1">
                Click "Import Email" to paste an email and extract project intelligence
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
              Import your first email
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
              aria-label="Select all emails"
            />
            <p className="text-xs text-muted-foreground flex-1">
              {filtered.length} email{filtered.length !== 1 ? 's' : ''}
              {filtered.length !== emails.length && ` (${emails.length} total)`}
            </p>
            {selectedIds.size > 0 && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-primary/5 border border-primary/20">
                <span className="text-sm font-medium text-primary">{selectedIds.size} selected</span>
                <Button size="sm" variant="outline" onClick={toggleSelectAll} className="h-7 gap-1 text-xs">
                  {allSelected ? <Square className="h-3 w-3" /> : <CheckSquare2 className="h-3 w-3" />}
                  {allSelected ? 'Deselect all' : 'Select all'}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={handleBulkDelete}
                  disabled={bulkDeleting}
                  className="h-7 gap-1 text-xs"
                >
                  <Trash2 className="h-3 w-3" />
                  {bulkDeleting ? 'Deleting…' : `Delete ${selectedIds.size}`}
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
                aria-label={`Select ${email.subject}`}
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
