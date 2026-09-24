import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { CHANGE_ORDER_STATUSES, type ChangeOrderStatus } from '../lib/registerStatus';
import { BulkActionBar } from '../components/registers/BulkActionBar';
import { applyToSelection, describePartialFailure } from '../lib/bulkRegisterUpdate';
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { printHtmlReport, downloadCSV } from '../lib/exportUtils';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus, Edit2, Trash2, Filter, X, Download, Printer,
  CheckCircle2, Clock, FileText, AlertTriangle, XCircle, RotateCcw,
  DollarSign, Link2, CalendarDays, Sparkles, FileCheck, FileDown,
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

// Translation function shape — module-level helpers (print/CSV/status label
// lookups) run outside React so they take `t` as a parameter rather than the hook.
type TFn = (key: string, options?: Record<string, unknown>) => string;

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

const STATUS_CONFIG: Record<CoStatus, { color: string; icon: React.ComponentType<any> }> = {
  draft:        { color: 'bg-muted text-muted-foreground border-border',                      icon: FileText },
  submitted:    { color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',     icon: Clock },
  under_review: { color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300', icon: AlertTriangle },
  approved:     { color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300', icon: CheckCircle2 },
  rejected:     { color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',         icon: XCircle },
  withdrawn:    { color: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',     icon: RotateCcw },
};

const STATUS_LABEL_KEY: Record<CoStatus, string> = {
  draft: 'registers:coStatusDraft',
  submitted: 'registers:coStatusSubmitted',
  under_review: 'registers:coStatusUnderReview',
  approved: 'registers:coStatusApproved',
  rejected: 'registers:coStatusRejected',
  withdrawn: 'registers:coStatusWithdrawn',
};

// Safe accessor — a change order whose status isn't in STATUS_CONFIG (legacy/dirty data)
// must not crash the page; fall back to a neutral chip showing the raw status string.
function statusCfg(status: string, t: TFn): { label: string; color: string; icon: React.ComponentType<any> } {
  const known = STATUS_CONFIG[status as CoStatus];
  if (known) return { ...known, label: t(STATUS_LABEL_KEY[status as CoStatus]) };
  return { label: status || t('common:unknown'), color: 'bg-muted text-muted-foreground border-border', icon: STATUS_CONFIG.draft.icon };
}

const TYPE_LABEL_KEY: Record<CoType, string> = {
  addition:     'registers:coTypeAddition',
  omission:     'registers:coTypeOmission',
  substitution: 'registers:coTypeSubstitution',
  acceleration: 'registers:coTypeAcceleration',
  variation:    'registers:coTypeVariation',
  other:        'registers:coTypeOther',
};

function typeLabel(coType: CoType, t: TFn): string {
  return t(TYPE_LABEL_KEY[coType]);
}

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

function exportCOsToCSV(cos: ChangeOrder[], t: TFn): boolean {
  const headers = [
    t('registers:coNo'), t('common:title'), t('common:type'), t('common:status'), t('registers:raisedBy'), t('registers:submittedTo'),
    t('registers:dateRaised'), t('registers:dateRequired'), t('registers:dateApproved'), t('registers:costImpact'), t('registers:scheduleImpactDaysLabel'),
    t('registers:contractRef'), t('registers:linkedRfi'), t('common:project'),
  ];
  const rows = cos.map(c => [
    c.coNumber, c.title, typeLabel(c.coType, t), statusCfg(c.status, t).label,
    c.raisedBy, c.submittedTo,
    c.dateRaised ? formatDate(c.dateRaised) : '',
    c.dateRequired ? formatDate(c.dateRequired) : '',
    c.dateApproved ? formatDate(c.dateApproved) : '',
    String(c.costImpact), String(c.scheduleImpactDays),
    c.contractRef, c.linkedRfiId, c.projectName || c.projectId,
  ]);
  return downloadCSV(headers, rows, `change-orders-${new Date().toISOString().slice(0, 10)}.csv`);
}

function printCORegister(cos: ChangeOrder[], projectName: string, t: TFn): boolean {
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
      <td><span style="padding:1px 7px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${typeColor[c.coType]}18;color:${typeColor[c.coType]};border:1px solid ${typeColor[c.coType]}40">${typeLabel(c.coType, t)}</span></td>
      <td><span style="padding:1px 7px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[c.status]};color:${statusColor[c.status]};border:1px solid ${statusColor[c.status]}40">${statusCfg(c.status, t).label}</span></td>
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
            <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${typeColor[c.coType]}18;color:${typeColor[c.coType]};border:1px solid ${typeColor[c.coType]}40">${typeLabel(c.coType, t)}</span>
            <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[c.status]};color:${statusColor[c.status]};border:1px solid ${statusColor[c.status]}40">${statusCfg(c.status, t).label}</span>
          </span>
        </div>
        <div class="detail-meta">
          ${t('registers:raisedByColon')} <strong>${c.raisedBy || '—'}</strong> &nbsp;·&nbsp;
          ${t('registers:submittedToColon')} <strong>${c.submittedTo || '—'}</strong> &nbsp;·&nbsp;
          ${t('registers:dateRaisedColon')} <strong>${fmtDate(c.dateRaised)}</strong>
          ${c.dateRequired ? ` &nbsp;·&nbsp; ${t('registers:requiredByColon')} <strong>${fmtDate(c.dateRequired)}</strong>` : ''}
          ${c.dateApproved ? ` &nbsp;·&nbsp; ${t('registers:approvedColon')} <strong>${fmtDate(c.dateApproved)}</strong>` : ''}
          ${c.costImpact !== 0 ? ` &nbsp;·&nbsp; <span style="color:${c.costImpact > 0 ? '#dc2626' : '#16a34a'};font-weight:700">${t('registers:costColon')} ${fmtCost(c.costImpact)}</span>` : ''}
          ${c.scheduleImpactDays !== 0 ? ` &nbsp;·&nbsp; <span style="color:#ea580c;font-weight:700">${t('registers:scheduleColon')} ${c.scheduleImpactDays > 0 ? '+' : ''}${c.scheduleImpactDays > 0 || c.scheduleImpactDays < -1 || c.scheduleImpactDays > 1 || c.scheduleImpactDays < -1 ? '' : ''}${Math.abs(c.scheduleImpactDays) === 1 ? t('registers:dayCountOne', { n: c.scheduleImpactDays }) : t('registers:dayCountOther', { n: c.scheduleImpactDays })}</span>` : ''}
          ${c.contractRef ? ` &nbsp;·&nbsp; ${t('registers:contractRefColon')} <strong>${c.contractRef}</strong>` : ''}
          ${c.linkedRfiId ? ` &nbsp;·&nbsp; ${t('registers:linkedRfiColon')} <strong>${c.linkedRfiId}</strong>` : ''}
        </div>
        ${c.description ? `<div class="detail-section"><div class="detail-label">${t('registers:descriptionScopeOfChange')}</div><div class="detail-text">${c.description}</div></div>` : ''}
        ${c.notes ? `<div class="detail-section" style="background:#fffbeb;border-left-color:#f59e0b"><div class="detail-label" style="color:#92400e">${t('common:notes')}</div><div class="detail-text">${c.notes}</div></div>` : ''}
      </div>
    `).join('');

  const html = `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<title>${t('registers:coRegisterTitle')} — ${projectName}</title>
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
    <div class="report-title">${t('registers:coRegisterTitle')}</div>
    <div class="report-sub">${projectName}</div>
  </div>
  <div class="report-date">${t('registers:generatedOn', { date: now })}<br>${cos.length === 1 ? t('registers:coCountOne', { n: cos.length }) : t('registers:coCountOther', { n: cos.length })}</div>
</div>

<div class="stats">
  <div class="stat"><div class="stat-val">${summary.total}</div><div class="stat-lbl">${t('registers:totalCos')}</div></div>
  <div class="stat" style="background:#f0fdf4;border-color:#bbf7d0"><div class="stat-val" style="color:#16a34a">${summary.approved}</div><div class="stat-lbl">${t('registers:coStatusApproved')}</div></div>
  <div class="stat" style="background:#eff6ff;border-color:#bfdbfe"><div class="stat-val" style="color:#2563eb">${summary.pending}</div><div class="stat-lbl">${t('registers:pendingLabel')}</div></div>
  <div class="stat" style="background:${totalCost >= 0 ? '#fef2f2' : '#f0fdf4'};border-color:${totalCost >= 0 ? '#fecaca' : '#bbf7d0'}">
    <div class="stat-val" style="color:${totalCost >= 0 ? '#dc2626' : '#16a34a'};font-size:14pt">${fmtCost(totalCost)}</div>
    <div class="stat-lbl">${t('registers:totalCostImpact')}</div>
  </div>
  <div class="stat" style="background:#fff7ed;border-color:#fed7aa">
    <div class="stat-val" style="color:#ea580c">${totalDays >= 0 ? (totalDays > 0 ? '+' : '') : ''}${totalDays}</div>
    <div class="stat-lbl">${t('registers:scheduleDays')}</div>
  </div>
</div>

<div class="section-title">${t('registers:coRegisterTitle')}</div>
<table>
  <thead><tr>
    <th style="width:65px">${t('registers:coNo')}</th>
    <th>${t('common:title')}</th>
    <th style="width:90px">${t('common:type')}</th>
    <th style="width:95px">${t('common:status')}</th>
    <th style="width:95px">${t('registers:raisedBy')}</th>
    <th style="width:105px">${t('registers:submittedTo')}</th>
    <th style="width:72px">${t('registers:dateRaised')}</th>
    <th style="width:72px">${t('registers:requiredBy')}</th>
    <th style="width:80px;text-align:right">${t('registers:costImpact')}</th>
    <th style="width:55px;text-align:center">${t('registers:daysShort')}</th>
  </tr></thead>
  <tbody>
    ${tableRows || `<tr><td colspan="10" style="text-align:center;color:#94a3b8;font-style:italic;padding:16px">${t('registers:noChangeOrdersLogged')}</td></tr>`}
    ${cos.length > 0 ? `<tr class="totals-row">
      <td colspan="8" style="text-align:right;font-size:8pt;color:#64748b;text-transform:uppercase;letter-spacing:.05em">${t('registers:totalsLabel')}</td>
      <td style="text-align:right;font-family:monospace;color:${totalCost >= 0 ? '#dc2626' : '#16a34a'}">${fmtCost(totalCost)}</td>
      <td style="text-align:center;color:#ea580c">${totalDays >= 0 ? (totalDays > 0 ? '+' : '') : ''}${totalDays}</td>
    </tr>` : ''}
  </tbody>
</table>

${detailSections ? `
  <div style="margin-top:20px">
    <div class="section-title">${t('registers:coDetailsSectionTitle')}</div>
    ${detailSections}
  </div>
` : ''}

<div class="footer">
  <span>${t('registers:coRegisterTitle')} — ${projectName}</span>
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
  const { t } = useTranslation(['registers', 'common']);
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
        toast.success(t('registers:changeOrderUpdated'));
      } else {
        const co = await tauriAdapter.invoke<any>('co:create', payload);
        if (co) emitDataChanged({ type: 'change_order', action: 'create', id: co.id });
        toast.success(t('registers:changeOrderCreated'));
      }
      onOpenChange(false); onSaved();
    } catch (err) {
      console.error('[CoForm] save failed:', err);
      toast.error(t('registers:changeOrderSaveFailed'));
    } finally { setLoading(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[680px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? t('registers:editChangeOrder') : t('registers:newChangeOrder')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-3 py-2">
          <div className="grid gap-1.5">
            <Label>{t('registers:projectRequired')}</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder={t('registers:selectProject')} /></SelectTrigger>
              <SelectContent>{projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('registers:coNumberLabel')}</Label>
              <Input value={coNumber} onChange={e => setCoNumber(e.target.value)} placeholder="CO-001" />
            </div>
            <div className="grid gap-1.5 col-span-2">
              <Label>{t('registers:titleRequired')}</Label>
              <Input value={title} onChange={e => setTitle(e.target.value)} placeholder={t('registers:changeOrderTitlePlaceholder')} required />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('common:type')}</Label>
              <Select value={coType} onValueChange={v => setCoType(v as CoType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.keys(TYPE_LABEL_KEY).map((k) => <SelectItem key={k} value={k}>{t(TYPE_LABEL_KEY[k as CoType])}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>{t('common:status')}</Label>
              <Select value={status} onValueChange={v => setStatus(v as CoStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.keys(STATUS_CONFIG).map((k) => <SelectItem key={k} value={k}>{t(STATUS_LABEL_KEY[k as CoStatus])}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>{t('registers:contractRef')}</Label>
              <Input value={contractRef} onChange={e => setContractRef(e.target.value)} placeholder={t('registers:clauseItemPlaceholder')} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('registers:raisedBy')}</Label>
              <Input value={raisedBy} onChange={e => setRaisedBy(e.target.value)} placeholder={t('registers:nameCompanyPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('registers:submittedTo')}</Label>
              <Input value={submittedTo} onChange={e => setSubmittedTo(e.target.value)} placeholder={t('registers:recipientPlaceholder')} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('registers:dateRaised')}</Label>
              <DatePicker date={dateRaised} setDate={setDateRaised} placeholder={t('registers:pickDate')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('registers:dateRequired')}</Label>
              <DatePicker date={dateRequired} setDate={setDateRequired} placeholder={t('registers:pickDate')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('registers:dateApproved')}</Label>
              <DatePicker date={dateApproved} setDate={setDateApproved} placeholder={t('registers:pickDate')} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5"><DollarSign className="h-3.5 w-3.5" />{t('registers:costImpact')}</Label>
              <Input type="number" value={costImpact} onChange={e => setCostImpact(e.target.value)} placeholder={t('registers:costImpactExamplePlaceholder')} />
              <p className="text-xs text-muted-foreground">{t('registers:costImpactHelperText')}</p>
            </div>
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" />{t('registers:scheduleImpactDaysLabel')}</Label>
              <Input type="number" value={scheduleImpactDays} onChange={e => setScheduleImpactDays(e.target.value)} placeholder={t('registers:scheduleImpactExamplePlaceholder')} />
            </div>
          </div>
          {projectRfis.length > 0 && (
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5"><Link2 className="h-3.5 w-3.5" />{t('registers:linkedRfiOptional')}</Label>
              <Select value={linkedRfiId || '__none__'} onValueChange={v => setLinkedRfiId(v === '__none__' ? '' : v)}>
                <SelectTrigger><SelectValue placeholder={t('common:none')} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t('common:none')}</SelectItem>
                  {projectRfis.map(r => <SelectItem key={r.id} value={r.id}>{r.rfiNo}{r.subject ? ` — ${r.subject}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label>{t('registers:descriptionScope')}</Label>
            <Textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} placeholder={t('registers:describeChangePlaceholder')} />
          </div>
          <div className="grid gap-1.5">
            <Label>{t('common:notes')}</Label>
            <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} placeholder={t('registers:internalNotesPlaceholder')} />
          </div>
          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common:cancel')}</Button>
            <Button type="submit" disabled={loading || !title.trim() || !projectId}>
              {loading ? t('common:saving') : initial ? t('registers:saveChanges') : t('registers:createChangeOrder')}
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
  const { t } = useTranslation(['registers', 'common']);
  if (!co) return null;
  const sc = statusCfg(co.status, t);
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
                  {typeLabel(co.coType, t)}
                </span>
              </div>
            </div>
            <Button size="sm" variant="outline" className="shrink-0 mt-0.5" onClick={() => { onEdit(co); onClose(); }}>
              <Edit2 className="h-3.5 w-3.5 mr-1.5" />{t('common:edit')}
            </Button>
          </div>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-2">
          <Field label={t('registers:coNumberLabel')} value={co.coNumber} />
          <Field label={t('common:type')} value={typeLabel(co.coType, t)} />
          <Field label={t('common:status')} value={sc.label} />
          <Field label={t('registers:raisedBy')} value={co.raisedBy} />
          <Field label={t('registers:submittedTo')} value={co.submittedTo} />
          <Field label={t('registers:dateRaised')} value={co.dateRaised ? formatDate(co.dateRaised) : null} />
          <Field label={t('registers:dateRequired')} value={co.dateRequired ? formatDate(co.dateRequired) : null} />
          <Field label={t('registers:dateApproved')} value={co.dateApproved ? formatDate(co.dateApproved) : null} />
          <Field label={t('registers:costImpact')} value={co.costImpact !== 0 ? formatCost(co.costImpact) : '—'} />
          <Field label={t('registers:scheduleImpactLabel')} value={co.scheduleImpactDays !== 0 ? (Math.abs(co.scheduleImpactDays) === 1 ? t('registers:dayCountOne', { n: co.scheduleImpactDays }) : t('registers:dayCountOther', { n: co.scheduleImpactDays })) : null} />
          <Field label={t('registers:contractRef')} value={co.contractRef} />
          <Field label={t('common:project')} value={co.projectName || co.projectId} />
          <Field label={t('common:description')} value={co.description} block />
          {/* Notes: hide raw JSON for Tilkynning items — they have their own view */}
          {!isTilkynning(co.notes) && <Field label={t('common:notes')} value={co.notes} block />}
          {isTilkynning(co.notes) && (
            <div className="col-span-2 text-xs text-muted-foreground italic">
              {t('registers:tilkynningOpenViaEditHint')}
            </div>
          )}
          {co.linkedRfiId && (
            <div className="col-span-2">
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300 border border-orange-300">
                <Link2 className="h-3 w-3" />{t('registers:linkedRfiValue', { id: co.linkedRfiId })}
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
  const { t } = useTranslation(['registers', 'common']);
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
      toast.success(t('registers:changeOrderDeleted')); setDeleting(null); load();
    } catch { toast.error(t('common:deleteFailed')); }
  };

  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const visibility = partitionByProjectVisibility(cos, (row) => row.projectId, parked, { showParked, explicitProjectId: projectFilter });
  const inView = visibility.visible;

  const filtered = inView.filter(c => {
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


  /**
   * Set one status on every selected row.
   *
   * The batch reports itself honestly: a partial failure says how many landed
   * and why, and the rows that did NOT land stay selected so a retry is one
   * click. A batch that clears its selection regardless of outcome is the
   * Catch-Up "Accept All" bug, which counted refused writes as successes.
   */
  const handleBulkStatus = async (status: string) => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      const outcome = await applyToSelection(selectedIds, (id) =>
        tauriAdapter.invoke('co:update', { id, data: { status } })
      );
      emitDataChanged({ type: 'change_order', action: 'update', id: '' });

      const partial = describePartialFailure(outcome);
      if (partial) {
        toast.error(t('registers:bulkStatusFailed'), partial);
        setSelectedIds(new Set(outcome.failedIds));
      } else {
        toast.success(t('registers:bulkStatusUpdated', { status: t(STATUS_LABEL_KEY[status as CoStatus]), n: outcome.succeeded }));
        setSelectedIds(new Set());
      }
      load();
    } finally {
      setBulkDeleting(false);
    }
  };

  const bulkStatusOptions = CHANGE_ORDER_STATUSES.map((s) => ({ value: s, label: t(STATUS_LABEL_KEY[s]) }));

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      await Promise.all([...selectedIds].map((id) => tauriAdapter.invoke('co:delete', id)));
      emitDataChanged({ type: 'change_order', action: 'delete', id: '' });
      toast.success(selectedIds.size === 1 ? t('registers:deletedCoCountOne', { n: selectedIds.size }) : t('registers:deletedCoCountOther', { n: selectedIds.size }));
      setSelectedIds(new Set());
      load();
    } catch (err) {
      toast.error(t('registers:bulkDeleteCoFailed'));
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
      toast.success(t('registers:wordDocDownloaded'));
    } catch (err: any) {
      console.error('[ChangeOrderRegister] Word export failed:', err);
      toast.error(t('registers:wordExportFailed'));
    }
  };

  const hasFilters = projectFilter !== 'all' || statusFilter !== 'all' || typeFilter !== 'all' || subtypeFilter !== 'all' || !!search;

  const counts = Object.fromEntries(
    (['draft','submitted','under_review','approved','rejected'] as CoStatus[]).map(s => [s, inView.filter(c => c.status === s).length])
  ) as Record<CoStatus, number>;

  const totalCostApproved = inView.filter(c => c.status === 'approved').reduce((sum, c) => sum + c.costImpact, 0);
  const totalCostPending = inView.filter(c => ['submitted','under_review'].includes(c.status)).reduce((sum, c) => sum + c.costImpact, 0);
  const defaultProjectId = fixedProjectId || projects.find(p => p.status === 'active')?.id;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b shrink-0">
        <div className="flex items-center gap-3">
          <DollarSign className="h-5 w-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">{t('registers:coRegisterTitle')}</h1>
            <p className="text-xs text-muted-foreground">{t('registers:coRegisterSubtitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const pName = fixedProjectId
              ? projects.find(p => p.id === fixedProjectId)?.name
              : projectFilter !== 'all'
                ? projects.find(p => p.id === projectFilter)?.name
                : t('registers:allProjects');
            const ok = printCORegister(filtered, pName || t('registers:allProjects'), t);
            if (ok) toast.success(t('registers:reportSentToPrinter')); else toast.error(t('registers:printDialogFailed'));
          }} disabled={filtered.length === 0}>
            <Printer className="h-3.5 w-3.5" />{t('registers:reportButton')}
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const ok = exportCOsToCSV(filtered, t);
            if (ok) toast.success(filtered.length === 1 ? t('registers:exportedCoToCsvOne', { n: filtered.length }) : t('registers:exportedCoToCsvOther', { n: filtered.length })); else toast.error(t('registers:csvExportFailed'));
          }} disabled={filtered.length === 0}>
            <Download className="h-3.5 w-3.5" />CSV
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { setTilkynningEditId(null); setTilkynningEditData(null); setTilkynningEditProjectId(null); setTilkynningEditStatus(null); setTilkynningOpen(true); }}>
            <Sparkles className="h-4 w-4" />Tilkynning
          </Button>
          <Button onClick={() => { setEditing(null); setFormOpen(true); }} size="sm" className="gap-1.5">
            <Plus className="h-4 w-4" />{t('registers:newChangeOrder')}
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
              <Icon className="h-3 w-3" />{t(STATUS_LABEL_KEY[s])}<span className="font-bold ml-0.5">{counts[s] || 0}</span>
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-4 text-xs text-muted-foreground self-center whitespace-nowrap">
          {totalCostApproved !== 0 && (
            <span className={totalCostApproved >= 0 ? 'text-green-600 dark:text-green-400 font-medium' : 'text-red-600 dark:text-red-400 font-medium'}>
              {t('registers:approvedColonValue', { amount: formatCost(totalCostApproved) })}
            </span>
          )}
          {totalCostPending !== 0 && (
            <span className="text-yellow-600 dark:text-yellow-400 font-medium">{t('registers:pendingColonValue', { amount: formatCost(totalCostPending) })}</span>
          )}
          <span>{t('registers:totalCount', { n: inView.length })}</span>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-2 px-6 py-2 border-b shrink-0 flex-wrap">
        <Filter className="h-3.5 w-3.5 text-muted-foreground" />
        <Input value={search} onChange={e => { setSearch(e.target.value); setSelectedIds(new Set()); }} placeholder={t('registers:coSearchPlaceholder')} className="h-7 w-52 text-sm" />
        {!fixedProjectId && (
          <Select value={projectFilter} onValueChange={(v) => { setProjectFilter(v); setSelectedIds(new Set()); }}>
            <SelectTrigger className="h-7 w-40 text-xs"><SelectValue placeholder={t('registers:allProjects')} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('registers:allProjects')}</SelectItem>
              {projects.map(p => <SelectItem key={p.id} value={p.id}>{projectOptionLabel(p)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setSelectedIds(new Set()); }}>
          <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder={t('registers:allTypes')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('registers:allTypes')}</SelectItem>
            {Object.keys(TYPE_LABEL_KEY).map((k) => <SelectItem key={k} value={k}>{t(TYPE_LABEL_KEY[k as CoType])}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={subtypeFilter} onValueChange={(v) => { setSubtypeFilter(v as typeof subtypeFilter); setSelectedIds(new Set()); }}>
          <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder={t('registers:allRecords')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('registers:allRecords')}</SelectItem>
            <SelectItem value="manual">{t('registers:manualCos')}</SelectItem>
            <SelectItem value="tilkynning">Tilkynningar</SelectItem>
          </SelectContent>
        </Select>
        {hasFilters && (
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setProjectFilter('all'); setStatusFilter('all'); setTypeFilter('all'); setSubtypeFilter('all'); setSearch(''); setSelectedIds(new Set()); }}>
            <X className="h-3 w-3" />{t('common:clear')}
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{t('registers:filteredOfTotal', { filtered: filtered.length, total: inView.length })}</span>
      </div>
      <ParkedProjectsNotice hiddenCount={visibility.hiddenCount} hasParked={parked.size > 0} className="mx-6 my-2" />

      {/* Table */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">{t('common:loading')}</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-60 gap-3 text-muted-foreground">
            <DollarSign className="h-10 w-10 opacity-30" />
            <p className="text-sm">{hasFilters || visibility.hiddenCount > 0 ? t('registers:noCosMatchFilters') : t('registers:noCosYet')}</p>
            {!hasFilters && visibility.hiddenCount === 0 && <Button size="sm" onClick={() => { setEditing(null); setFormOpen(true); }}>{t('registers:newChangeOrder')}</Button>}
          </div>
        ) : (
          <>
          <BulkActionBar
            count={selectedIds.size}
            allSelected={allSelected}
            onToggleSelectAll={toggleSelectAll}
            onClear={() => setSelectedIds(new Set())}
            statusOptions={bulkStatusOptions}
            onApplyStatus={handleBulkStatus}
            onDelete={handleBulkDelete}
            busy={bulkDeleting}
            deleteLabel={t('registers:deleteCount', { n: selectedIds.size })}
          />
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background border-b">
              <tr className="text-xs text-muted-foreground uppercase">
                <th className="w-8 px-2">
                  <input type="checkbox" className="rounded border-border" checked={allSelected} onChange={toggleSelectAll} aria-label={t('registers:selectAll')} />
                </th>
                <th className="text-left px-4 py-2 w-24">{t('registers:coNo')}</th>
                <th className="text-left px-4 py-2">{t('common:title')}</th>
                <th className="text-left px-4 py-2 w-28">{t('common:type')}</th>
                <th className="text-left px-4 py-2 w-28">{t('registers:raisedBy')}</th>
                <th className="text-left px-4 py-2 w-28">{t('registers:dateRaised')}</th>
                <th className="text-right px-4 py-2 w-28">{t('registers:costImpact')}</th>
                <th className="text-right px-4 py-2 w-20">{t('registers:daysShort')}</th>
                <th className="text-left px-4 py-2 w-36">{t('common:status')}</th>
                <th className="px-4 py-2 w-16"></th>
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {filtered.map(c => {
                  const sc = statusCfg(c.status, t);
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
                      <td className="px-4 py-2.5 text-xs text-muted-foreground">{typeLabel(c.coType, t)}</td>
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
                            <Button variant="ghost" size="icon" className="h-6 w-6" title={t('registers:printTilkynningTooltip')} onClick={(e) => {
                              e.stopPropagation();
                              const d = parseTilkynning(c.notes);
                              if (d) {
                                const ok = printHtmlReport(buildChangeNotificationHtml(d));
                                if (ok) toast.success(t('registers:tilkynningSentToPrinter')); else toast.error(t('registers:tilkynningPrintDialogFailed'));
                              }
                            }}>
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {isTilkynning(c.notes) && (
                            <Button variant="ghost" size="icon" className="h-6 w-6" title={t('registers:downloadAsWordDoc')} onClick={(e) => {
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
        title={t('registers:deleteChangeOrderTitle')}
        description={t('registers:deleteChangeOrderConfirmDescription', { title: deleting?.title })}
        confirmText={t('common:delete')} variant="destructive" onConfirm={handleDelete}
      />
    </div>
  );
}
