import type { ChangeOrderStatus } from '../lib/registerStatus';
import { useState, useEffect, useCallback } from 'react';
import { printHtmlReport, downloadCSV } from '../lib/exportUtils';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus, Edit2, Trash2, Filter, X, Download, Printer,
  CheckCircle2, Clock, FileText, AlertTriangle, XCircle, RotateCcw,
  DollarSign, Link2, CalendarDays, Square, CheckSquare2, Sparkles, FileCheck, FileDown,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { DatePicker } from '../components/ui/date-picker';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { useToast } from '../components/ui/toast';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '../components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../components/ui/select';
import { tauriAdapter } from '../lib/tauriAdapter';
import { emitDataChanged, DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import { buildChangeNotificationHtml } from '../components/changeorder/ChangeNotificationPrint';
import { exportChangeNotificationDocx } from '../components/changeorder/ChangeNotificationDocx';
import { ChangeNotificationDialog } from '../components/changeorder/ChangeNotificationDialog';
import { ChainSuggestionBanner } from '../components/registers/ChainSuggestionBanner';
import { getChangeOrderChainSuggestions } from '../lib/registerChainService';
import { RelatedItemsSection } from '../components/registers/RelatedItemsSection';
import { isTilkynning, parseTilkynning, type ChangeNotificationData } from '../components/changeorder/changeNotificationTypes';
import type { Project } from '@/shared/types';
import type { ChangeOrder as ChangeOrderWire } from '../lib/bindings';
import { formatDate } from '../lib/dateFormat';
import { formatCurrency, formatNumber } from '../lib/currencyFormat';

// ── Types ─────────────────────────────────────────────────────────────────────

// Derived from the shared vocabulary so toolSchemas and this page cannot
// disagree — the schema used to advertise `cancelled`, which has never
// existed here, while `withdrawn` was unreachable to Atlas.
export type CoStatus = ChangeOrderStatus;
export type CoType = 'addition' | 'omission' | 'substitution' | 'acceleration' | 'variation' | 'other';

// Derived from the ts-rs–generated wire type (single source of truth from the Rust
// ChangeOrder struct). Narrows coType/status to enums + UI-only projectName.
// A Rust field rename/retype now fails compilation here.
export interface ChangeOrder extends Omit<ChangeOrderWire, 'coType' | 'status' | 'projectId'> {
  coType: CoType;
  status: CoStatus;
  projectId: string;     // UI always operates within a selected project
  projectName?: string;  // frontend-only display convenience (not from Rust)
}

// ── Config ────────────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<CoStatus, { label: string; color: string; icon: React.ComponentType<any> }> = {
  draft:        { label: 'Draft',        color: 'bg-muted text-muted-foreground border-border',                      icon: FileText },
  submitted:    { label: 'Submitted',    color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',     icon: Clock },
  under_review: { label: 'Under Review', color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300', icon: AlertTriangle },
  approved:     { label: 'Approved',     color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300', icon: CheckCircle2 },
  rejected:     { label: 'Rejected',     color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',         icon: XCircle },
  withdrawn:    { label: 'Withdrawn',    color: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',     icon: RotateCcw },
};

// Safe accessor — a change order whose status isn't in STATUS_CONFIG (legacy/dirty data)
// must not crash the page; fall back to a neutral chip showing the raw status string.
function statusCfg(status: string): { label: string; color: string; icon: React.ComponentType<any> } {
  return STATUS_CONFIG[status as CoStatus]
    ?? { label: status || 'Unknown', color: 'bg-muted text-muted-foreground border-border', icon: STATUS_CONFIG.draft.icon };
}

const TYPE_LABELS: Record<CoType, string> = {
  addition:     'Addition',
  omission:     'Omission',
  substitution: 'Substitution',
  acceleration: 'Acceleration',
  variation:    'Variation',
  other:        'Other',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function backendToCo(r: any, projects: Project[]): ChangeOrder {
  return {
    id: r.id, coNumber: r.coNumber || '', title: r.title || '',
    description: r.description || '', coType: (r.coType as CoType) || 'addition',
    status: (r.status as CoStatus) || 'draft',
    raisedBy: r.raisedBy || '', submittedTo: r.submittedTo || '',
    dateRaised: r.dateRaised ?? null, dateRequired: r.dateRequired ?? null,
    dateApproved: r.dateApproved ?? null,
    costImpact: typeof r.costImpact === 'number' ? r.costImpact : 0,
    scheduleImpactDays: r.scheduleImpactDays || 0,
    contractRef: r.contractRef || '', linkedRfiId: r.linkedRfiId || '',
    linkedTransmittalId: r.linkedTransmittalId || '', notes: r.notes || '',
    projectId: r.projectId || '',
    projectName: projects.find((p) => p.id === r.projectId)?.name,
    createdAt: r.createdAt || Date.now(), updatedAt: r.updatedAt || Date.now(),
  };
}

function formatCost(n: number) {
  // `toLocaleString(undefined)` follows the MACHINE locale, so an ISK change-order
  // value rendered with comma grouping on this en-US install. ICU-free now.
  if (n === 0) return '—';
  return (n > 0 ? '+' : '') + formatCurrency(n);
}

function exportCOsToCSV(cos: ChangeOrder[]): boolean {
  const headers = ['CO No.', 'Title', 'Type', 'Status', 'Raised By', 'Submitted To',
    'Date Raised', 'Date Required', 'Date Approved', 'Cost Impact', 'Schedule Impact (days)',
    'Contract Ref', 'Linked RFI', 'Project'];
  const rows = cos.map(c => [
    c.coNumber, c.title, TYPE_LABELS[c.coType], statusCfg(c.status).label,
    c.raisedBy, c.submittedTo,
    c.dateRaised ? formatDate(c.dateRaised) : '',
    c.dateRequired ? formatDate(c.dateRequired) : '',
    c.dateApproved ? formatDate(c.dateApproved) : '',
    String(c.costImpact), String(c.scheduleImpactDays),
    c.contractRef, c.linkedRfiId, c.projectName || c.projectId,
  ]);
  return downloadCSV(headers, rows, `change-orders-${new Date().toISOString().slice(0, 10)}.csv`);
}

function printCORegister(cos: ChangeOrder[], projectName = 'All Projects'): boolean {
  const fmtDate = (ms: number | null) => ms ? formatDate(ms) : '—';
  const now = formatDate(Date.now());

  const statusColor: Record<CoStatus, string> = {
    draft: '#94a3b8', submitted: '#3b82f6', under_review: '#f59e0b',
    approved: '#22c55e', rejected: '#ef4444', withdrawn: '#6b7280',
  };
  const statusBg: Record<CoStatus, string> = {
    draft: '#f8fafc', submitted: '#eff6ff', under_review: '#fffbeb',
    approved: '#f0fdf4', rejected: '#fef2f2', withdrawn: '#f9fafb',
  };
  const typeColor: Record<CoType, string> = {
    addition: '#2563eb', omission: '#dc2626', substitution: '#7c3aed',
    acceleration: '#0891b2', variation: '#ca8a04', other: '#64748b',
  };

  const totalCost = cos.reduce((sum, c) => sum + (c.costImpact || 0), 0);
  const totalDays = cos.reduce((sum, c) => sum + (c.scheduleImpactDays || 0), 0);
  const summary = {
    total: cos.length,
    approved: cos.filter(c => c.status === 'approved').length,
    pending: cos.filter(c => ['submitted', 'under_review'].includes(c.status)).length,
    totalCost,
    totalDays,
  };

  const fmtCost = (n: number) => {
    if (n === 0) return '—';
    const abs = formatNumber(Math.abs(n));
    return (n > 0 ? '+' : '−') + abs;
  };

  const tableRows = cos.map((c, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="font-weight:700;font-family:monospace;color:#0f172a;white-space:nowrap">${c.coNumber || '—'}</td>
      <td style="font-weight:600;color:#0f172a">${c.title}</td>
      <td><span style="padding:1px 7px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${typeColor[c.coType]}18;color:${typeColor[c.coType]};border:1px solid ${typeColor[c.coType]}40">${TYPE_LABELS[c.coType]}</span></td>
      <td><span style="padding:1px 7px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[c.status]};color:${statusColor[c.status]};border:1px solid ${statusColor[c.status]}40">${statusCfg(c.status).label}</span></td>
      <td style="color:#475569;font-size:8.5pt">${c.raisedBy || '—'}</td>
      <td style="color:#475569;font-size:8.5pt">${c.submittedTo || '—'}</td>
      <td style="color:#64748b;white-space:nowrap;font-size:8.5pt">${fmtDate(c.dateRaised)}</td>
      <td style="color:#64748b;white-space:nowrap;font-size:8.5pt">${fmtDate(c.dateRequired)}</td>
      <td style="font-weight:700;color:${c.costImpact > 0 ? '#dc2626' : c.costImpact < 0 ? '#16a34a' : '#94a3b8'};text-align:right;font-family:monospace;white-space:nowrap">${fmtCost(c.costImpact)}</td>
      <td style="text-align:center;color:${c.scheduleImpactDays !== 0 ? '#ea580c' : '#94a3b8'};font-weight:${c.scheduleImpactDays !== 0 ? '700' : '400'}">${c.scheduleImpactDays || '—'}</td>
    </tr>
  `).join('');

  const detailSections = cos
    .filter(c => c.description || c.notes)
    .map(c => `
      <div class="detail-card">
        <div class="detail-header">
          <span class="detail-ref">${c.coNumber || '—'}</span>
          <span class="detail-subject">${c.title}</span>
          <span style="margin-left:auto;display:flex;gap:6px;align-items:center">
            <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${typeColor[c.coType]}18;color:${typeColor[c.coType]};border:1px solid ${typeColor[c.coType]}40">${TYPE_LABELS[c.coType]}</span>
            <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[c.status]};color:${statusColor[c.status]};border:1px solid ${statusColor[c.status]}40">${statusCfg(c.status).label}</span>
          </span>
        </div>
        <div class="detail-meta">
          Raised by: <strong>${c.raisedBy || '—'}</strong> &nbsp;·&nbsp;
          Submitted to: <strong>${c.submittedTo || '—'}</strong> &nbsp;·&nbsp;
          Date raised: <strong>${fmtDate(c.dateRaised)}</strong>
          ${c.dateRequired ? ` &nbsp;·&nbsp; Required by: <strong>${fmtDate(c.dateRequired)}</strong>` : ''}
          ${c.dateApproved ? ` &nbsp;·&nbsp; Approved: <strong>${fmtDate(c.dateApproved)}</strong>` : ''}
          ${c.costImpact !== 0 ? ` &nbsp;·&nbsp; <span style="color:${c.costImpact > 0 ? '#dc2626' : '#16a34a'};font-weight:700">Cost: ${fmtCost(c.costImpact)}</span>` : ''}
          ${c.scheduleImpactDays !== 0 ? ` &nbsp;·&nbsp; <span style="color:#ea580c;font-weight:700">Schedule: ${c.scheduleImpactDays > 0 ? '+' : ''}${c.scheduleImpactDays} day${Math.abs(c.scheduleImpactDays) !== 1 ? 's' : ''}</span>` : ''}
          ${c.contractRef ? ` &nbsp;·&nbsp; Contract Ref: <strong>${c.contractRef}</strong>` : ''}
          ${c.linkedRfiId ? ` &nbsp;·&nbsp; Linked RFI: <strong>${c.linkedRfiId}</strong>` : ''}
        </div>
        ${c.description ? `<div class="detail-section"><div class="detail-label">Description / Scope of Change</div><div class="detail-text">${c.description}</div></div>` : ''}
        ${c.notes ? `<div class="detail-section" style="background:#fffbeb;border-left-color:#f59e0b"><div class="detail-label" style="color:#92400e">Notes</div><div class="detail-text">${c.notes}</div></div>` : ''}
      </div>
    `).join('');

  const html = `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<title>Change Order Register — ${projectName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 landscape;margin:0}
  body{margin:12mm 14mm;font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}
  .report-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid #dc2626}
  .report-title{font-size:20pt;font-weight:800;color:#0f172a;letter-spacing:-0.5px}
  .report-sub{font-size:9.5pt;color:#64748b;margin-top:3px}
  .report-date{font-size:8.5pt;color:#94a3b8;text-align:right;margin-top:4px}
  .stats{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:18px}
  .stat{padding:8px 12px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc}
  .stat-val{font-size:18pt;font-weight:800;line-height:1;color:#0f172a}
  .stat-lbl{font-size:7.5pt;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-top:2px}
  .section-title{font-size:10pt;font-weight:700;color:#0f172a;letter-spacing:.03em;text-transform:uppercase;margin-bottom:8px;padding-bottom:5px;border-bottom:1px solid #e2e8f0}
  table{width:100%;border-collapse:collapse}
  th{background:#991b1b;color:#fff;text-align:left;padding:5px 8px;font-size:7.5pt;font-weight:600;letter-spacing:.07em;text-transform:uppercase;white-space:nowrap}
  td{padding:5px 8px;border-bottom:1px solid #f1f5f9;vertical-align:middle}
  .totals-row td{font-weight:700;background:#f8fafc;border-top:2px solid #e2e8f0;color:#0f172a}
  .detail-card{margin-bottom:10px;border:1px solid #e2e8f0;border-radius:6px;overflow:hidden;break-inside:avoid;page-break-inside:avoid}
  .detail-header{display:flex;align-items:baseline;gap:10px;padding:7px 12px;background:#991b1b;color:#fff}
  .detail-ref{font-family:monospace;font-weight:800;font-size:9.5pt;white-space:nowrap}
  .detail-subject{font-weight:700;font-size:9.5pt;flex:1}
  .detail-meta{padding:5px 12px;font-size:8pt;color:#475569;background:#f8fafc;border-bottom:1px solid #e2e8f0}
  .detail-section{padding:8px 12px;border-left:3px solid #dc2626;margin:0}
  .detail-label{font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-bottom:3px}
  .detail-text{font-size:8.5pt;color:#1e293b;line-height:1.5;white-space:pre-wrap}
  .footer{margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head><body>

<div class="report-header">
  <div>
    <div class="report-title">Change Order Register</div>
    <div class="report-sub">${projectName}</div>
  </div>
  <div class="report-date">Generated ${now}<br>${cos.length} change order${cos.length !== 1 ? 's' : ''}</div>
</div>

<div class="stats">
  <div class="stat"><div class="stat-val">${summary.total}</div><div class="stat-lbl">Total COs</div></div>
  <div class="stat" style="background:#f0fdf4;border-color:#bbf7d0"><div class="stat-val" style="color:#16a34a">${summary.approved}</div><div class="stat-lbl">Approved</div></div>
  <div class="stat" style="background:#eff6ff;border-color:#bfdbfe"><div class="stat-val" style="color:#2563eb">${summary.pending}</div><div class="stat-lbl">Pending</div></div>
  <div class="stat" style="background:${totalCost >= 0 ? '#fef2f2' : '#f0fdf4'};border-color:${totalCost >= 0 ? '#fecaca' : '#bbf7d0'}">
    <div class="stat-val" style="color:${totalCost >= 0 ? '#dc2626' : '#16a34a'};font-size:14pt">${fmtCost(totalCost)}</div>
    <div class="stat-lbl">Total Cost Impact</div>
  </div>
  <div class="stat" style="background:#fff7ed;border-color:#fed7aa">
    <div class="stat-val" style="color:#ea580c">${totalDays >= 0 ? (totalDays > 0 ? '+' : '') : ''}${totalDays}</div>
    <div class="stat-lbl">Schedule Days</div>
  </div>
</div>

<div class="section-title">Change Order Register</div>
<table>
  <thead><tr>
    <th style="width:65px">CO No.</th>
    <th>Title</th>
    <th style="width:90px">Type</th>
    <th style="width:95px">Status</th>
    <th style="width:95px">Raised By</th>
    <th style="width:105px">Submitted To</th>
    <th style="width:72px">Date Raised</th>
    <th style="width:72px">Required By</th>
    <th style="width:80px;text-align:right">Cost Impact</th>
    <th style="width:55px;text-align:center">Days</th>
  </tr></thead>
  <tbody>
    ${tableRows || '<tr><td colspan="10" style="text-align:center;color:#94a3b8;font-style:italic;padding:16px">No change orders logged.</td></tr>'}
    ${cos.length > 0 ? `<tr class="totals-row">
      <td colspan="8" style="text-align:right;font-size:8pt;color:#64748b;text-transform:uppercase;letter-spacing:.05em">Totals</td>
      <td style="text-align:right;font-family:monospace;color:${totalCost >= 0 ? '#dc2626' : '#16a34a'}">${fmtCost(totalCost)}</td>
      <td style="text-align:center;color:#ea580c">${totalDays >= 0 ? (totalDays > 0 ? '+' : '') : ''}${totalDays}</td>
    </tr>` : ''}
  </tbody>
</table>

${detailSections ? `
  <div style="margin-top:20px">
    <div class="section-title">Change Order Details</div>
    ${detailSections}
  </div>
` : ''}

<div class="footer">
  <span>Change Order Register — ${projectName}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>
</body></html>`;

  return printHtmlReport(html);
}

// ── Form ──────────────────────────────────────────────────────────────────────

interface CoFormProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial?: ChangeOrder | null;
  projects: Project[];
  defaultProjectId?: string;
  onSaved: () => void;
}

function CoForm({ open, onOpenChange, initial, projects, defaultProjectId, onSaved }: CoFormProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [coNumber, setCoNumber] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [coType, setCoType] = useState<CoType>('addition');
  const [status, setStatus] = useState<CoStatus>('draft');
  const [raisedBy, setRaisedBy] = useState('');
  const [submittedTo, setSubmittedTo] = useState('');
  const [dateRaised, setDateRaised] = useState<Date | undefined>();
  const [dateRequired, setDateRequired] = useState<Date | undefined>();
  const [dateApproved, setDateApproved] = useState<Date | undefined>();
  const [costImpact, setCostImpact] = useState('0');
  const [scheduleImpactDays, setScheduleImpactDays] = useState('0');
  const [contractRef, setContractRef] = useState('');
  const [linkedRfiId, setLinkedRfiId] = useState('');
  const [notes, setNotes] = useState('');
  const [projectRfis, setProjectRfis] = useState<{ id: string; rfiNo: string; subject: string }[]>([]);

  useEffect(() => {
    if (!open) return;
    if (initial) {
      setProjectId(initial.projectId); setCoNumber(initial.coNumber); setTitle(initial.title);
      setDescription(initial.description); setCoType(initial.coType); setStatus(initial.status);
      setRaisedBy(initial.raisedBy); setSubmittedTo(initial.submittedTo);
      setDateRaised(initial.dateRaised ? new Date(initial.dateRaised) : undefined);
      setDateRequired(initial.dateRequired ? new Date(initial.dateRequired) : undefined);
      setDateApproved(initial.dateApproved ? new Date(initial.dateApproved) : undefined);
      setCostImpact(String(initial.costImpact)); setScheduleImpactDays(String(initial.scheduleImpactDays));
      setContractRef(initial.contractRef); setLinkedRfiId(initial.linkedRfiId); setNotes(initial.notes);
    } else {
      setProjectId(defaultProjectId || projects[0]?.id || ''); setCoNumber(''); setTitle('');
      setDescription(''); setCoType('addition'); setStatus('draft');
      setRaisedBy(''); setSubmittedTo(''); setDateRaised(undefined);
      setDateRequired(undefined); setDateApproved(undefined);
      setCostImpact('0'); setScheduleImpactDays('0'); setContractRef(''); setLinkedRfiId(''); setNotes('');
    }
  }, [open, initial, defaultProjectId, projects]);

  useEffect(() => {
    if (!projectId) return;
    tauriAdapter.invoke<any[]>('rfi:list', { projectId }).then(list => {
      setProjectRfis((list || []).map(r => ({ id: r.id, rfiNo: r.rfiNo || r.id, subject: r.subject || '' })));
    }).catch(() => {});
  }, [projectId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !projectId) return;
    setLoading(true);
    try {
      const payload = {
        projectId, coNumber, title, description, coType, status,
        raisedBy, submittedTo,
        dateRaised: dateRaised ? dateRaised.getTime() : null,
        dateRequired: dateRequired ? dateRequired.getTime() : null,
        dateApproved: dateApproved ? dateApproved.getTime() : null,
        costImpact: parseFloat(costImpact) || 0,
        scheduleImpactDays: parseInt(scheduleImpactDays) || 0,
        contractRef, linkedRfiId, notes,
      };
      if (initial) {
        await tauriAdapter.invoke('co:update', { id: initial.id, data: payload });
        emitDataChanged({ type: 'change_order', action: 'update', id: initial.id });
        toast.success('Change order updated');
      } else {
        const co = await tauriAdapter.invoke<any>('co:create', payload);
        if (co) emitDataChanged({ type: 'change_order', action: 'create', id: co.id });
        toast.success('Change order created');
      }
      onOpenChange(false); onSaved();
    } catch (err) {
      console.error('[CoForm] save failed:', err);
      toast.error('Failed to save change order');
    } finally { setLoading(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[680px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit Change Order' : 'New Change Order'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-3 py-2">
          <div className="grid gap-1.5">
            <Label>Project *</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder="Select project" /></SelectTrigger>
              <SelectContent>{projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>CO Number</Label>
              <Input value={coNumber} onChange={e => setCoNumber(e.target.value)} placeholder="CO-001" />
            </div>
            <div className="grid gap-1.5 col-span-2">
              <Label>Title *</Label>
              <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Change order title" required />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>Type</Label>
              <Select value={coType} onValueChange={v => setCoType(v as CoType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(TYPE_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Status</Label>
              <Select value={status} onValueChange={v => setStatus(v as CoStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(STATUS_CONFIG).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Contract Ref</Label>
              <Input value={contractRef} onChange={e => setContractRef(e.target.value)} placeholder="Clause / Item" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Raised By</Label>
              <Input value={raisedBy} onChange={e => setRaisedBy(e.target.value)} placeholder="Name / Company" />
            </div>
            <div className="grid gap-1.5">
              <Label>Submitted To</Label>
              <Input value={submittedTo} onChange={e => setSubmittedTo(e.target.value)} placeholder="Recipient" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>Date Raised</Label>
              <DatePicker date={dateRaised} setDate={setDateRaised} placeholder="Pick date" />
            </div>
            <div className="grid gap-1.5">
              <Label>Date Required</Label>
              <DatePicker date={dateRequired} setDate={setDateRequired} placeholder="Pick date" />
            </div>
            <div className="grid gap-1.5">
              <Label>Date Approved</Label>
              <DatePicker date={dateApproved} setDate={setDateApproved} placeholder="Pick date" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5"><DollarSign className="h-3.5 w-3.5" />Cost Impact</Label>
              <Input type="number" value={costImpact} onChange={e => setCostImpact(e.target.value)} placeholder="e.g. 15000 or -5000" />
              <p className="text-xs text-muted-foreground">Positive = addition, negative = omission</p>
            </div>
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" />Schedule Impact (days)</Label>
              <Input type="number" value={scheduleImpactDays} onChange={e => setScheduleImpactDays(e.target.value)} placeholder="e.g. 7" />
            </div>
          </div>
          {projectRfis.length > 0 && (
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5"><Link2 className="h-3.5 w-3.5" />Linked RFI (optional)</Label>
              <Select value={linkedRfiId || '__none__'} onValueChange={v => setLinkedRfiId(v === '__none__' ? '' : v)}>
                <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">None</SelectItem>
                  {projectRfis.map(r => <SelectItem key={r.id} value={r.id}>{r.rfiNo}{r.subject ? ` — ${r.subject}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label>Description / Scope</Label>
            <Textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} placeholder="Describe the change…" />
          </div>
          <div className="grid gap-1.5">
            <Label>Notes</Label>
            <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} placeholder="Internal notes, references…" />
          </div>
          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={loading || !title.trim() || !projectId}>
              {loading ? 'Saving…' : initial ? 'Save Changes' : 'Create Change Order'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Detail Dialog ─────────────────────────────────────────────────────────────

function Field({ label, value, block }: { label: string; value?: string | number | null; block?: boolean }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div className={block ? 'col-span-2' : ''}>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">{label}</div>
      <div className={`text-sm${block ? ' whitespace-pre-wrap' : ''}`}>{String(value)}</div>
    </div>
  );
}

function CoDetailDialog({ co, onClose, onEdit }: { co: ChangeOrder | null; onClose: () => void; onEdit: (c: ChangeOrder) => void }) {
  if (!co) return null;
  const sc = statusCfg(co.status);
  const StatusIcon = sc.icon;
  return (
    <Dialog open={!!co} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[620px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="flex-1">
              <DialogTitle>{co.coNumber ? `${co.coNumber} — ` : ''}{co.title}</DialogTitle>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                  <StatusIcon className="h-3 w-3" />{sc.label}
                </span>
                <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium border bg-muted text-muted-foreground border-border">
                  {TYPE_LABELS[co.coType]}
                </span>
              </div>
            </div>
            <Button size="sm" variant="outline" className="shrink-0 mt-0.5" onClick={() => { onEdit(co); onClose(); }}>
              <Edit2 className="h-3.5 w-3.5 mr-1.5" />Edit
            </Button>
          </div>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-2">
          <Field label="CO Number" value={co.coNumber} />
          <Field label="Type" value={TYPE_LABELS[co.coType]} />
          <Field label="Status" value={sc.label} />
          <Field label="Raised By" value={co.raisedBy} />
          <Field label="Submitted To" value={co.submittedTo} />
          <Field label="Date Raised" value={co.dateRaised ? formatDate(co.dateRaised) : null} />
          <Field label="Date Required" value={co.dateRequired ? formatDate(co.dateRequired) : null} />
          <Field label="Date Approved" value={co.dateApproved ? formatDate(co.dateApproved) : null} />
          <Field label="Cost Impact" value={co.costImpact !== 0 ? formatCost(co.costImpact) : '—'} />
          <Field label="Schedule Impact" value={co.scheduleImpactDays !== 0 ? `${co.scheduleImpactDays} days` : null} />
          <Field label="Contract Ref" value={co.contractRef} />
          <Field label="Project" value={co.projectName || co.projectId} />
          <Field label="Description" value={co.description} block />
          {/* Notes: hide raw JSON for Tilkynning items — they have their own view */}
          {!isTilkynning(co.notes) && <Field label="Notes" value={co.notes} block />}
          {isTilkynning(co.notes) && (
            <div className="col-span-2 text-xs text-muted-foreground italic">
              Tilkynning um breytingu — open via Edit to view full form
            </div>
          )}
          {co.linkedRfiId && (
            <div className="col-span-2">
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300 border border-orange-300">
                <Link2 className="h-3 w-3" />Linked RFI: {co.linkedRfiId}
              </span>
            </div>
          )}
        </div>
        {co.linkedRfiId && (
          <RelatedItemsSection type="co-source-rfi" linkedRfiId={co.linkedRfiId} projectId={co.projectId} />
        )}
        <ChainSuggestionBanner suggestions={getChangeOrderChainSuggestions(co)} />
      </DialogContent>
    </Dialog>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export function ChangeOrderRegister({ projectId: fixedProjectId }: { projectId?: string } = {}) {
  const toast = useToast();
  const [cos, setCos] = useState<ChangeOrder[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ChangeOrder | null>(null);
  const [deleting, setDeleting] = useState<ChangeOrder | null>(null);
  const [viewing, setViewing] = useState<ChangeOrder | null>(null);
  const [tilkynningOpen, setTilkynningOpen] = useState(false);
  const [tilkynningEditId, setTilkynningEditId] = useState<string | null>(null);
  const [tilkynningEditData, setTilkynningEditData] = useState<ChangeNotificationData | null>(null);
  const [tilkynningEditProjectId, setTilkynningEditProjectId] = useState<string | null>(null);
  const [tilkynningEditStatus, setTilkynningEditStatus] = useState<CoStatus | null>(null);
  const [projectFilter, setProjectFilter] = useState(fixedProjectId || 'all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [subtypeFilter, setSubtypeFilter] = useState<'all' | 'manual' | 'tilkynning'>('all');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [coList, projList] = await Promise.all([
        tauriAdapter.invoke<any[]>('co:list', {}),
        tauriAdapter.invoke<Project[]>('project:list', {}),
      ]);
      const projs = projList || [];
      setProjects(projs);
      setCos((coList || []).map(r => backendToCo(r, projs)));
    } catch (err) {
      console.error('[ChangeOrderRegister] load failed:', err);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const handler = (e: Event) => {
      const { type } = (e as CustomEvent<DataChangedDetail>).detail;
      if (type === 'change_order' || type === 'all') load();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await tauriAdapter.invoke('co:delete', deleting.id);
      emitDataChanged({ type: 'change_order', action: 'delete', id: deleting.id });
      toast.success('Change order deleted'); setDeleting(null); load();
    } catch { toast.error('Failed to delete'); }
  };

  const filtered = cos.filter(c => {
    if (projectFilter !== 'all' && c.projectId !== projectFilter) return false;
    if (statusFilter !== 'all' && c.status !== statusFilter) return false;
    if (typeFilter !== 'all' && c.coType !== typeFilter) return false;
    if (subtypeFilter === 'tilkynning' && !isTilkynning(c.notes)) return false;
    if (subtypeFilter === 'manual' && isTilkynning(c.notes)) return false;
    if (search && !c.title.toLowerCase().includes(search.toLowerCase()) &&
        !c.coNumber.toLowerCase().includes(search.toLowerCase()) &&
        !c.raisedBy.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const allSelected = filtered.length > 0 && filtered.every((c) => selectedIds.has(c.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((c) => c.id)));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      await Promise.all([...selectedIds].map((id) => tauriAdapter.invoke('co:delete', id)));
      emitDataChanged({ type: 'change_order', action: 'delete', id: '' });
      toast.success(`Deleted ${selectedIds.size} change order${selectedIds.size !== 1 ? 's' : ''}`);
      setSelectedIds(new Set());
      load();
    } catch (err) {
      toast.error('Failed to delete selected change orders');
    } finally {
      setBulkDeleting(false);
    }
  };

  const openTilkynningEdit = (c: ChangeOrder) => {
    const d = parseTilkynning(c.notes);
    if (d) {
      setTilkynningEditId(c.id);
      setTilkynningEditData(d);
      setTilkynningEditProjectId(c.projectId);
      setTilkynningEditStatus(c.status);
      setTilkynningOpen(true);
    }
  };

  const exportTilkynningWord = async (c: ChangeOrder) => {
    const d = parseTilkynning(c.notes);
    if (!d) return;
    try {
      await exportChangeNotificationDocx(d);
      toast.success('Word skjal sótt');
    } catch (err: any) {
      console.error('[ChangeOrderRegister] Word export failed:', err);
      toast.error('Word útflutningur mistókst');
    }
  };

  const hasFilters = projectFilter !== 'all' || statusFilter !== 'all' || typeFilter !== 'all' || subtypeFilter !== 'all' || !!search;

  const counts = Object.fromEntries(
    (['draft','submitted','under_review','approved','rejected'] as CoStatus[]).map(s => [s, cos.filter(c => c.status === s).length])
  ) as Record<CoStatus, number>;

  const totalCostApproved = cos.filter(c => c.status === 'approved').reduce((sum, c) => sum + c.costImpact, 0);
  const totalCostPending = cos.filter(c => ['submitted','under_review'].includes(c.status)).reduce((sum, c) => sum + c.costImpact, 0);
  const defaultProjectId = fixedProjectId || projects.find(p => p.status === 'active')?.id;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b shrink-0">
        <div className="flex items-center gap-3">
          <DollarSign className="h-5 w-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">Change Order Register</h1>
            <p className="text-xs text-muted-foreground">Contract variations — track, approve, and close</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const pName = fixedProjectId
              ? projects.find(p => p.id === fixedProjectId)?.name
              : projectFilter !== 'all'
                ? projects.find(p => p.id === projectFilter)?.name
                : 'All Projects';
            const ok = printCORegister(filtered, pName);
            if (ok) toast.success('Report sent to printer'); else toast.error('Could not open print dialog');
          }} disabled={filtered.length === 0}>
            <Printer className="h-3.5 w-3.5" />Report
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const ok = exportCOsToCSV(filtered);
            if (ok) toast.success(`Exported ${filtered.length} change order${filtered.length !== 1 ? 's' : ''} to CSV`); else toast.error('CSV export failed');
          }} disabled={filtered.length === 0}>
            <Download className="h-3.5 w-3.5" />CSV
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { setTilkynningEditId(null); setTilkynningEditData(null); setTilkynningEditProjectId(null); setTilkynningEditStatus(null); setTilkynningOpen(true); }}>
            <Sparkles className="h-4 w-4" />Tilkynning
          </Button>
          <Button onClick={() => { setEditing(null); setFormOpen(true); }} size="sm" className="gap-1.5">
            <Plus className="h-4 w-4" />New Change Order
          </Button>
        </div>
      </div>

      {/* Summary strip */}
      <div className="flex gap-3 px-6 py-3 border-b bg-muted/30 shrink-0 overflow-x-auto">
        {(['draft','submitted','under_review','approved','rejected'] as CoStatus[]).map(s => {
          const cfg = STATUS_CONFIG[s];
          const Icon = cfg.icon;
          return (
            <button key={s} onClick={() => { setStatusFilter(statusFilter === s ? 'all' : s); setSelectedIds(new Set()); }}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border transition-all ${statusFilter === s ? 'ring-2 ring-primary' : ''} ${cfg.color}`}>
              <Icon className="h-3 w-3" />{cfg.label}<span className="font-bold ml-0.5">{counts[s] || 0}</span>
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-4 text-xs text-muted-foreground self-center whitespace-nowrap">
          {totalCostApproved !== 0 && (
            <span className={totalCostApproved >= 0 ? 'text-green-600 dark:text-green-400 font-medium' : 'text-red-600 dark:text-red-400 font-medium'}>
              Approved: {formatCost(totalCostApproved)}
            </span>
          )}
          {totalCostPending !== 0 && (
            <span className="text-yellow-600 dark:text-yellow-400 font-medium">Pending: {formatCost(totalCostPending)}</span>
          )}
          <span>{cos.length} total</span>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-2 px-6 py-2 border-b shrink-0 flex-wrap">
        <Filter className="h-3.5 w-3.5 text-muted-foreground" />
        <Input value={search} onChange={e => { setSearch(e.target.value); setSelectedIds(new Set()); }} placeholder="Search title, CO no…" className="h-7 w-52 text-sm" />
        {!fixedProjectId && (
          <Select value={projectFilter} onValueChange={(v) => { setProjectFilter(v); setSelectedIds(new Set()); }}>
            <SelectTrigger className="h-7 w-40 text-xs"><SelectValue placeholder="All Projects" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Projects</SelectItem>
              {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setSelectedIds(new Set()); }}>
          <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder="All Types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            {Object.entries(TYPE_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={subtypeFilter} onValueChange={(v) => { setSubtypeFilter(v as typeof subtypeFilter); setSelectedIds(new Set()); }}>
          <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder="All Records" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Records</SelectItem>
            <SelectItem value="manual">Manual COs</SelectItem>
            <SelectItem value="tilkynning">Tilkynningar</SelectItem>
          </SelectContent>
        </Select>
        {hasFilters && (
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setProjectFilter('all'); setStatusFilter('all'); setTypeFilter('all'); setSubtypeFilter('all'); setSearch(''); setSelectedIds(new Set()); }}>
            <X className="h-3 w-3" />Clear
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{filtered.length} of {cos.length}</span>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-60 gap-3 text-muted-foreground">
            <DollarSign className="h-10 w-10 opacity-30" />
            <p className="text-sm">{hasFilters ? 'No change orders match your filters.' : 'No change orders yet. Create your first one.'}</p>
            {!hasFilters && <Button size="sm" onClick={() => { setEditing(null); setFormOpen(true); }}>New Change Order</Button>}
          </div>
        ) : (
          <>
          {selectedIds.size > 0 && (
            <div className="mb-3 flex items-center gap-3 px-3 py-2 rounded-lg bg-primary/5 border border-primary/20 mx-4 mt-3">
              <span className="text-sm font-medium text-primary">{selectedIds.size} selected</span>
              <Button size="sm" variant="outline" onClick={toggleSelectAll} className="h-7 gap-1 text-xs">
                {allSelected ? <Square className="h-3 w-3" /> : <CheckSquare2 className="h-3 w-3" />}
                {allSelected ? 'Deselect all' : 'Select all'}
              </Button>
              <Button size="sm" variant="destructive" onClick={handleBulkDelete} disabled={bulkDeleting} className="h-7 gap-1 text-xs ml-auto">
                <Trash2 className="h-3 w-3" />
                {bulkDeleting ? 'Deleting…' : `Delete ${selectedIds.size}`}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())} className="h-7 w-7 p-0">
                <X className="h-3 w-3" />
              </Button>
            </div>
          )}
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background border-b">
              <tr className="text-xs text-muted-foreground uppercase">
                <th className="w-8 px-2">
                  <input type="checkbox" className="rounded border-border" checked={allSelected} onChange={toggleSelectAll} aria-label="Select all" />
                </th>
                <th className="text-left px-4 py-2 w-24">CO No.</th>
                <th className="text-left px-4 py-2">Title</th>
                <th className="text-left px-4 py-2 w-28">Type</th>
                <th className="text-left px-4 py-2 w-28">Raised By</th>
                <th className="text-left px-4 py-2 w-28">Date Raised</th>
                <th className="text-right px-4 py-2 w-28">Cost Impact</th>
                <th className="text-right px-4 py-2 w-20">Days</th>
                <th className="text-left px-4 py-2 w-36">Status</th>
                <th className="px-4 py-2 w-16"></th>
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {filtered.map(c => {
                  const sc = statusCfg(c.status);
                  const StatusIcon = sc.icon;
                  const costColor = c.costImpact > 0 ? 'text-red-600 dark:text-red-400' : c.costImpact < 0 ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground';
                  return (
                    <motion.tr key={c.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                      className="border-b hover:bg-muted/40 transition-colors group cursor-pointer"
                      onClick={() => setViewing(c)}>
                      <td className="w-8 px-2" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          className="rounded border-border"
                          checked={selectedIds.has(c.id)}
                          onChange={(e) => {
                            const next = new Set(selectedIds);
                            e.target.checked ? next.add(c.id) : next.delete(c.id);
                            setSelectedIds(next);
                          }}
                        />
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs font-semibold">{c.coNumber || '—'}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium line-clamp-1 flex items-center gap-1.5">
                          {c.title}
                          {isTilkynning(c.notes) && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300 px-1.5 py-0.5 text-xs font-medium">
                              <FileCheck className="h-2.5 w-2.5" />Tilkynning
                            </span>
                          )}
                          {c.linkedRfiId && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300 px-1.5 py-0.5 text-xs font-medium">
                              <Link2 className="h-2.5 w-2.5" />RFI
                            </span>
                          )}
                        </div>
                        {c.projectName && !fixedProjectId && <div className="text-xs text-muted-foreground">{c.projectName}</div>}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-muted-foreground">{TYPE_LABELS[c.coType]}</td>
                      <td className="px-4 py-2.5 text-xs">{c.raisedBy || '—'}</td>
                      <td className="px-4 py-2.5 text-xs text-muted-foreground">
                        {c.dateRaised ? formatDate(c.dateRaised) : '—'}
                      </td>
                      <td className={`px-4 py-2.5 text-xs font-semibold text-right ${costColor}`}>
                        {c.costImpact !== 0 ? formatCost(c.costImpact) : '—'}
                      </td>
                      <td className={`px-4 py-2.5 text-xs text-right ${c.scheduleImpactDays !== 0 ? 'font-semibold' : 'text-muted-foreground'}`}>
                        {c.scheduleImpactDays !== 0 ? (c.scheduleImpactDays > 0 ? '+' : '') + c.scheduleImpactDays : '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                          <StatusIcon className="h-3 w-3" />{sc.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          {isTilkynning(c.notes) && (
                            <Button variant="ghost" size="icon" className="h-6 w-6" title="Prenta tilkynningu" onClick={(e) => {
                              e.stopPropagation();
                              const d = parseTilkynning(c.notes);
                              if (d) {
                                const ok = printHtmlReport(buildChangeNotificationHtml(d));
                                if (ok) toast.success('Sent til prentara'); else toast.error('Gat ekki opnað prentglugga');
                              }
                            }}>
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {isTilkynning(c.notes) && (
                            <Button variant="ghost" size="icon" className="h-6 w-6" title="Sækja sem Word skjal" onClick={(e) => {
                              e.stopPropagation();
                              exportTilkynningWord(c);
                            }}>
                              <FileDown className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button variant="ghost" size="icon" className="h-6 w-6" onClick={(e) => { e.stopPropagation(); if (isTilkynning(c.notes)) { openTilkynningEdit(c); } else { setEditing(c); setFormOpen(true); } }}>
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setDeleting(c); }}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </motion.tr>
                  );
                })}
              </AnimatePresence>
            </tbody>
          </table>
          </>
        )}
      </div>

      <CoDetailDialog co={viewing} onClose={() => setViewing(null)} onEdit={(c) => { setViewing(null); if (isTilkynning(c.notes)) { openTilkynningEdit(c); } else { setEditing(c); setFormOpen(true); } }} />

      <CoForm open={formOpen} onOpenChange={setFormOpen} initial={editing} projects={projects} defaultProjectId={defaultProjectId} onSaved={load} />

      <ChangeNotificationDialog
        open={tilkynningOpen}
        onOpenChange={(v) => { setTilkynningOpen(v); if (!v) { setTilkynningEditId(null); setTilkynningEditData(null); setTilkynningEditProjectId(null); setTilkynningEditStatus(null); } }}
        projects={projects}
        defaultProjectId={tilkynningEditProjectId || defaultProjectId}
        onSaved={load}
        editingId={tilkynningEditId || undefined}
        initialData={tilkynningEditData || undefined}
        initialStatus={tilkynningEditStatus || undefined}
      />

      <ConfirmDialog
        open={!!deleting} onOpenChange={v => !v && setDeleting(null)}
        title="Delete Change Order"
        description={`Delete "${deleting?.title}"? This cannot be undone.`}
        confirmText="Delete" variant="destructive" onConfirm={handleDelete}
      />
    </div>
  );
}
