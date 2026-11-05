import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import { AtlasCurrentTargetChip } from '../components/ai/AtlasCurrentTargetChip';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { isOverdueRfi, isAwaitingResponse, RFI_STATUSES } from '../lib/rfiStatus';
import { resolveWriteTarget } from '../lib/targetResolution';
import { BulkActionBar } from '../components/registers/BulkActionBar';
import { RfiNumberBackfillDialog } from '../components/registers/RfiNumberBackfillDialog';
import { applyToSelection, describePartialFailure } from '../lib/bulkRegisterUpdate';
import { printHtmlReport, esc, downloadCSV } from '../lib/exportUtils';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus,
  HelpCircle,
  ClipboardList,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Edit2,
  Trash2,
  Filter,
  X,
  DollarSign,
  MessageSquare,
  Download,
  Printer,
  Upload,
  Hash,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { DatePicker } from '../components/ui/date-picker';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { useToast } from '../components/ui/toast';
import { ChainSuggestionBanner } from '../components/registers/ChainSuggestionBanner';
import { getRfiChainSuggestions } from '../lib/registerChainService';
import { RelatedItemsSection } from '../components/registers/RelatedItemsSection';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '../components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { tauriAdapter } from '../lib/tauriAdapter';
import { emitDataChanged, DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import { ipc } from '../lib/ipc';
import { AtlasMonitoringCell } from '../components/registers/AtlasMonitoringCell';
import type { Project } from '@/shared/types';
import type { Rfi as RfiWire } from '../lib/bindings';
import type { ScheduledIntent } from '../lib/bindings';
import { formatDate } from '../lib/dateFormat';
import {
  isResolvableRfi,
  pickRfiResolutionMission,
  rfiResolutionMonitoringState,
  startRfiResolutionMonitoring,
} from '../lib/autonomousAgent/rfiResolution';
import type { MissionMonitoringState } from '../lib/autonomousAgent/missionMonitoring';
import { missionRuntimeIsLive } from '../lib/autonomousAgent/commitmentStatus';
import { isManageableProject } from '../lib/projectLifecycle';
import { useCommitmentRuntimeSnapshot } from '../lib/useCommitmentRuntime';

/** Atlas monitoring state → label key; the RFI's own status stays authoritative. */
const ATLAS_STATE_LABEL_KEY: Record<MissionMonitoringState, string> = {
  monitoring: 'project:atlasStateMonitoring',
  saved: 'project:atlasStateSaved',
  needs_attention: 'project:atlasStateNeedsAttention',
  completed: 'project:atlasStateCompleted',
  blocked: 'project:atlasStateBlocked',
};

// ── Types ─────────────────────────────────────────────────────────────────────

export type RfiStatus = 'draft' | 'submitted' | 'under_review' | 'answered' | 'closed' | 'rejected';
export type RfiPriority = 'low' | 'medium' | 'high' | 'critical';

// Translation function shape — module-level helpers (print/CSV/status label
// lookups) run outside React so they take `t` as a parameter rather than the hook.
type TFn = (key: string, options?: Record<string, unknown>) => string;

// Rfi derives from the ts-rs–generated wire type (`lib/bindings/Rfi.ts`, the single
// source of truth from the Rust struct). If Rust renames/retypes/removes a field,
// this fails to compile — eliminating the silent field-name drift bug class.
// We narrow status/priority to their enums and keep two UI-only conveniences.
export interface Rfi extends Omit<RfiWire, 'status' | 'priority' | 'projectId'> {
  status: RfiStatus;
  priority: RfiPriority;
  projectId: string;       // UI always operates within a selected project
  projectName?: string;    // frontend-only display convenience (not from Rust)
}

// ── Config ────────────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<RfiStatus, { color: string; icon: React.ComponentType<any> }> = {
  draft:        { color: 'bg-muted text-muted-foreground border-border',                      icon: MessageSquare },
  submitted:    { color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',      icon: HelpCircle },
  under_review: { color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300', icon: Clock },
  answered:     { color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',   icon: CheckCircle2 },
  closed:       { color: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',       icon: CheckCircle2 },
  rejected:     { color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',           icon: XCircle },
};

const STATUS_LABEL_KEY: Record<RfiStatus, string> = {
  draft: 'registers:rfiStatusDraft',
  submitted: 'registers:rfiStatusSubmitted',
  under_review: 'registers:rfiStatusUnderReview',
  answered: 'registers:rfiStatusAnswered',
  closed: 'registers:rfiStatusClosed',
  rejected: 'registers:rfiStatusRejected',
};

const PRIORITY_LABEL_KEY: Record<RfiPriority, string> = {
  low: 'registers:priorityLow',
  medium: 'registers:priorityMedium',
  high: 'registers:priorityHigh',
  critical: 'registers:priorityCritical',
};

// Safe accessor — an RFI whose status isn't in STATUS_CONFIG (legacy/dirty data) must
// not crash the page; fall back to a neutral chip showing the raw status string.
function statusCfg(status: string, t: TFn): { label: string; color: string; icon: React.ComponentType<any> } {
  const known = STATUS_CONFIG[status as RfiStatus];
  if (known) return { ...known, label: t(STATUS_LABEL_KEY[status as RfiStatus]) };
  return { label: status || t('common:unknown'), color: 'bg-muted text-muted-foreground border-border', icon: STATUS_CONFIG.draft.icon };
}

function priorityLabel(priority: RfiPriority, t: TFn): string {
  return t(PRIORITY_LABEL_KEY[priority]);
}

const PRIORITY_COLOR: Record<RfiPriority, string> = {
  low:      'text-green-600',
  medium:   'text-yellow-600',
  high:     'text-orange-600',
  critical: 'text-red-600',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function backendToRfi(r: any, projects: Project[]): Rfi {
  return {
    id: r.id,
    rfiNo: r.rfiNo || '',
    subject: r.subject || '',
    question: r.question || '',
    response: r.response || '',
    specRef: r.specRef || '',
    raisedBy: r.raisedBy || '',
    sentTo: r.sentTo || '',
    dateRaised: r.dateRaised ?? null,
    responseDue: r.responseDue ?? null,
    status: (r.status as RfiStatus) || 'draft',
    priority: (r.priority as RfiPriority) || 'medium',
    category: r.category || 'other',
    assignedTo: r.assignedTo ?? null,
    answeredAt: r.answeredAt ?? null,
    tags: r.tags || [],
    costImpact: r.costImpact || false,
    costNote: r.costNote || '',
    projectId: r.projectId || '',
    projectName: projects.find((p) => p.id === r.projectId)?.name,
    createdAt: r.createdAt || Date.now(),
    updatedAt: r.updatedAt || Date.now(),
  };
}

function exportRfisToCSV(rfis: Rfi[], t: TFn): boolean {
  const headers = [
    t('registers:rfiNo'), t('registers:subject'), t('common:status'), t('common:priority'),
    t('registers:raisedBy'), t('registers:sentTo'), t('registers:dateRaised'), t('registers:responseDue'),
    t('registers:costImpact'), t('common:project'), t('registers:question'), t('registers:response'),
  ];
  const rows = rfis.map(r => [
    r.rfiNo, r.subject, statusCfg(r.status, t).label, r.priority,
    r.raisedBy, r.sentTo,
    r.dateRaised ? formatDate(r.dateRaised) : '',
    r.responseDue ? formatDate(r.responseDue) : '',
    r.costImpact ? t('common:yes') : t('common:no'),
    r.projectName || r.projectId, r.question, r.response,
  ]);
  return downloadCSV(headers, rows, `rfi-log-${new Date().toISOString().slice(0, 10)}.csv`);
}

function printRfiRegister(rfis: Rfi[], projectName: string, t: TFn): boolean {
  const fmtDate = (ms: number | null) => ms ? formatDate(ms) : '—';
  const now = formatDate(Date.now());
  const today = Date.now();

  const priorityColor: Record<RfiPriority, string> = {
    low: '#16a34a', medium: '#ca8a04', high: '#ea580c', critical: '#dc2626',
  };
  const statusColor: Record<RfiStatus, string> = {
    draft: '#94a3b8', submitted: '#3b82f6', under_review: '#f59e0b',
    answered: '#22c55e', closed: '#6b7280', rejected: '#ef4444',
  };
  const statusBg: Record<RfiStatus, string> = {
    draft: '#f8fafc', submitted: '#eff6ff', under_review: '#fffbeb',
    answered: '#f0fdf4', closed: '#f9fafb', rejected: '#fef2f2',
  };

  const summary = {
    total: rfis.length,
    // `isAwaitingResponse` includes `draft` deliberately — an RFI written but
    // never sent is still an unanswered question. Same predicate the register,
    // the hand-over and Atlas now use, so the printed report cannot disagree.
    open: rfis.filter(isAwaitingResponse).length,
    answered: rfis.filter(r => r.status === 'answered' || r.status === 'closed').length,
    overdue: rfis.filter((r) => isOverdueRfi(r, today)).length,
    costImpact: rfis.filter(r => r.costImpact).length,
  };

  // Every interpolated value is escaped: an RFI's subject, question, response,
  // sender and cost note can all originate in ingested email text or in model
  // output, and this string is written into a print document. `esc` is the same
  // helper the print sink's refusal check backstops.
  const tableRows = rfis.map((r, i) => {
    const overdue = isOverdueRfi(r, today);
    return `<tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}${overdue ? ';border-left:3px solid #ef4444' : ''}">
      <td style="font-weight:700;font-family:monospace;color:#0f172a;white-space:nowrap">${esc(r.rfiNo || '—')}</td>
      <td style="font-weight:600;color:#0f172a">${esc(r.subject)}</td>
      <td><span style="display:inline-block;padding:1px 7px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[r.status]};color:${statusColor[r.status]};border:1px solid ${statusColor[r.status]}40">${esc(statusCfg(r.status, t).label)}</span></td>
      <td style="font-weight:700;color:${priorityColor[r.priority]}">${esc(priorityLabel(r.priority, t))}</td>
      <td style="color:#475569;font-size:8.5pt">${esc(r.raisedBy || '—')}</td>
      <td style="color:#475569;font-size:8.5pt">${esc(r.sentTo || '—')}</td>
      <td style="color:#64748b;white-space:nowrap;font-size:8.5pt">${esc(fmtDate(r.dateRaised))}</td>
      <td style="color:${overdue ? '#ef4444' : '#64748b'};font-weight:${overdue ? '700' : '400'};white-space:nowrap;font-size:8.5pt">${esc(fmtDate(r.responseDue))}${overdue ? t('registers:overdueAllCapsSuffix') : ''}</td>
      <td style="text-align:center;color:${r.costImpact ? '#ea580c' : '#94a3b8'};font-weight:${r.costImpact ? '700' : '400'}">${r.costImpact ? '✓' : '—'}</td>
    </tr>`;
  }).join('');

  const detailSections = rfis
    .filter(r => r.question || r.response)
    .map(r => {
      const overdue = isOverdueRfi(r, today);
      return `<div class="detail-card">
        <div class="detail-header">
          <span class="detail-ref">${esc(r.rfiNo || '—')}</span>
          <span class="detail-subject">${esc(r.subject)}</span>
          <span style="margin-left:auto;display:flex;gap:6px;align-items:center">
            <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[r.status]};color:${statusColor[r.status]};border:1px solid ${statusColor[r.status]}40">${esc(statusCfg(r.status, t).label)}</span>
            <span style="font-weight:700;color:${priorityColor[r.priority]};font-size:8pt">${esc(priorityLabel(r.priority, t).toUpperCase())}</span>
          </span>
        </div>
        <div class="detail-meta">
          ${t('registers:raisedByColon')} <strong>${esc(r.raisedBy || '—')}</strong> &nbsp;·&nbsp;
          ${t('registers:sentToColon')} <strong>${esc(r.sentTo || '—')}</strong> &nbsp;·&nbsp;
          ${t('registers:dateRaisedColon')} <strong>${esc(fmtDate(r.dateRaised))}</strong> &nbsp;·&nbsp;
          ${t('registers:responseDueColon')} <strong style="color:${overdue ? '#ef4444' : 'inherit'}">${esc(fmtDate(r.responseDue))}${overdue ? t('registers:overdueAllCapsSuffix') : ''}</strong>
          ${r.specRef ? ` &nbsp;·&nbsp; ${t('registers:specRefColon')} <strong>${esc(r.specRef)}</strong>` : ''}
          ${r.costImpact ? ` &nbsp;·&nbsp; <span style="color:#ea580c;font-weight:700">${t('registers:costImpactFlagLabel')}${r.costNote ? ': ' + esc(r.costNote) : ''}</span>` : ''}
        </div>
        ${r.question ? `<div class="detail-section"><div class="detail-label">${t('registers:question')}</div><div class="detail-text">${esc(r.question).replace(/\n/g, '<br>')}</div></div>` : ''}
        ${r.response ? `<div class="detail-section" style="background:#f0fdf4;border-left-color:#22c55e"><div class="detail-label" style="color:#16a34a">${t('registers:response')}</div><div class="detail-text">${esc(r.response).replace(/\n/g, '<br>')}</div></div>` : ''}
      </div>`;
    }).join('');

  const html = `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<title>${t('registers:rfiLogTitle')} — ${esc(projectName)}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 landscape;margin:0}
  body{margin:12mm 14mm;font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}
  .report-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid #4f46e5}
  .report-title{font-size:20pt;font-weight:800;color:#0f172a;letter-spacing:-0.5px}
  .report-sub{font-size:9.5pt;color:#64748b;margin-top:3px}
  .report-date{font-size:8.5pt;color:#94a3b8;text-align:right;margin-top:4px}
  .stats{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:18px}
  .stat{padding:8px 12px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc}
  .stat-val{font-size:18pt;font-weight:800;line-height:1;color:#0f172a}
  .stat-lbl{font-size:7.5pt;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-top:2px}
  .section-title{font-size:10pt;font-weight:700;color:#0f172a;letter-spacing:.03em;text-transform:uppercase;margin-bottom:8px;padding-bottom:5px;border-bottom:1px solid #e2e8f0}
  table{width:100%;border-collapse:collapse}
  th{background:#4f46e5;color:#fff;text-align:left;padding:5px 8px;font-size:7.5pt;font-weight:600;letter-spacing:.07em;text-transform:uppercase;white-space:nowrap}
  td{padding:5px 8px;border-bottom:1px solid #f1f5f9;vertical-align:middle}
  .detail-card{margin-top:14px;border:1px solid #e2e8f0;border-radius:6px;overflow:hidden;page-break-inside:avoid}
  .detail-header{display:flex;align-items:baseline;gap:10px;padding:7px 12px;background:#4f46e5;color:#fff}
  .detail-ref{font-family:monospace;font-weight:800;font-size:9.5pt;white-space:nowrap}
  .detail-subject{font-weight:700;font-size:9.5pt;flex:1}
  .detail-meta{padding:5px 12px;font-size:8pt;color:#475569;background:#f8fafc;border-bottom:1px solid #e2e8f0}
  .detail-section{padding:8px 12px;border-left:3px solid #4f46e5;margin:0}
  .detail-label{font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-bottom:3px}
  .detail-text{font-size:8.5pt;color:#1e293b;line-height:1.5;white-space:pre-wrap}
  .footer{margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8}
  .page-break{page-break-before:always}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head><body>

<div class="report-header">
  <div>
    <div class="report-title">${t('registers:rfiLogTitle')}</div>
    <div class="report-sub">${projectName}</div>
  </div>
  <div class="report-date">${t('registers:generatedOn', { date: now })}<br>${rfis.length === 1 ? t('registers:rfiCountOne', { n: rfis.length }) : t('registers:rfiCountOther', { n: rfis.length })}</div>
</div>

<div class="stats">
  <div class="stat"><div class="stat-val">${summary.total}</div><div class="stat-lbl">${t('registers:totalRfis')}</div></div>
  <div class="stat" style="background:#eff6ff;border-color:#bfdbfe"><div class="stat-val" style="color:#2563eb">${summary.open}</div><div class="stat-lbl">${t('registers:open')}</div></div>
  <div class="stat" style="background:#f0fdf4;border-color:#bbf7d0"><div class="stat-val" style="color:#16a34a">${summary.answered}</div><div class="stat-lbl">${t('registers:answeredOrClosed')}</div></div>
  <div class="stat" style="background:#fef2f2;border-color:#fecaca"><div class="stat-val" style="color:#dc2626">${summary.overdue}</div><div class="stat-lbl">${t('registers:overdue')}</div></div>
  <div class="stat" style="background:#fff7ed;border-color:#fed7aa"><div class="stat-val" style="color:#ea580c">${summary.costImpact}</div><div class="stat-lbl">${t('registers:costImpact')}</div></div>
</div>

<div class="section-title">${t('registers:rfiRegisterSectionTitle')}</div>
<table>
  <thead><tr>
    <th style="width:70px">${t('registers:rfiNo')}</th>
    <th>${t('registers:subject')}</th>
    <th style="width:100px">${t('common:status')}</th>
    <th style="width:70px">${t('common:priority')}</th>
    <th style="width:100px">${t('registers:raisedBy')}</th>
    <th style="width:110px">${t('registers:sentTo')}</th>
    <th style="width:75px">${t('registers:dateRaised')}</th>
    <th style="width:80px">${t('registers:due')}</th>
    <th style="width:40px;text-align:center">${t('registers:cost')}</th>
  </tr></thead>
  <tbody>${tableRows || `<tr><td colspan="9" style="text-align:center;color:#94a3b8;font-style:italic;padding:16px">${t('registers:noRfisLogged')}</td></tr>`}</tbody>
</table>

${detailSections ? `
  <div class="page-break"></div>
  <div class="section-title" style="margin-top:0">${t('registers:rfiDetailsSectionTitle')}</div>
  ${detailSections}
` : ''}

<div class="footer">
  <span>${t('registers:rfiLogTitle')} — ${projectName}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>
</body></html>`;

  return printHtmlReport(html);
}

function printRfi(r: Rfi, t: TFn) {
  const sc = statusCfg(r.status, t);
  const badgeColors: Record<RfiStatus, string> = {
    draft: '#94a3b8', submitted: '#3b82f6', under_review: '#f59e0b',
    answered: '#22c55e', closed: '#6b7280', rejected: '#ef4444',
  };
  const html = `<!DOCTYPE html><html><head><title>RFI ${r.rfiNo || r.subject}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; padding: 32px; color: #1a1a1a; font-size: 13px; line-height: 1.6; }
  .header { border-top: 4px solid #4f46e5; padding-top: 16px; display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; }
  .badge { display: inline-block; padding: 3px 12px; border-radius: 12px; font-size: 11px; font-weight: 700; color: white; background: ${badgeColors[r.status] || '#6b7280'}; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  .subtitle { color: #666; font-size: 12px; margin-top: 2px; }
  .subject { font-size: 15px; font-weight: 600; margin-bottom: 18px; border-bottom: 1px solid #e5e7eb; padding-bottom: 12px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 20px; }
  .field label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #888; display: block; margin-bottom: 3px; }
  .section { margin-bottom: 16px; }
  .section-title { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #888; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; margin-bottom: 8px; }
  .cost-alert { background: #fff7ed; border: 1px solid #fdba74; border-radius: 6px; padding: 10px 14px; margin-top: 16px; color: #9a3412; font-weight: 600; }
  @media print { @page { size: A4; margin: 0; } body { padding: 20mm; } button { display: none; } }
</style></head><body>
<div class="header">
  <div>
    <p style="font-size:10px;color:#888;text-transform:uppercase;font-weight:700;margin-bottom:4px;">${t('registers:requestForInformation')}</p>
    <h1>${r.rfiNo ? `RFI ${r.rfiNo}` : 'RFI'}</h1>
    <p class="subtitle">${r.projectName || r.projectId} &nbsp;&bull;&nbsp; ${formatDate(Date.now())}</p>
  </div>
  <span class="badge">${sc.label}</span>
</div>
<p class="subject">${esc(r.subject)}</p>
<div class="grid2">
  <div class="field"><label>${t('registers:raisedBy')}</label><span>${esc(r.raisedBy || '—')}</span></div>
  <div class="field"><label>${t('registers:sentTo')}</label><span>${esc(r.sentTo || '—')}</span></div>
  <div class="field"><label>${t('registers:dateRaised')}</label><span>${r.dateRaised ? esc(formatDate(r.dateRaised)) : '—'}</span></div>
  <div class="field"><label>${t('registers:responseDue')}</label><span>${r.responseDue ? esc(formatDate(r.responseDue)) : '—'}</span></div>
  <div class="field"><label>${t('common:priority')}</label><span style="font-weight:600;">${esc(priorityLabel(r.priority, t))}</span></div>
  <div class="field"><label>${t('registers:specReference')}</label><span>${esc(r.specRef || '—')}</span></div>
</div>
${r.question ? `<div class="section"><div class="section-title">${t('registers:question')}</div><p>${esc(r.question).replace(/\n/g, '<br>')}</p></div>` : ''}
${r.response ? `<div class="section"><div class="section-title">${t('registers:response')}</div><p>${esc(r.response).replace(/\n/g, '<br>')}</p></div>` : ''}
${r.costImpact ? `<div class="cost-alert">${t('registers:costImpactWarningLabel')}${r.costNote ? ` — ${esc(r.costNote)}` : ''}</div>` : ''}
</body></html>`;
  printHtmlReport(html);
}

// ── Form Modal ────────────────────────────────────────────────────────────────

interface RfiFormProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial?: Rfi | null;
  projects: Project[];
  defaultProjectId?: string;
  onSaved: () => void;
}

function RfiForm({ open, onOpenChange, initial, projects, defaultProjectId, onSaved }: RfiFormProps) {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);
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
  const [projectId, setProjectId] = useState(defaultProjectId || '');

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
        setProjectId(initial.projectId);
      } else {
        setRfiNo(''); setSubject(''); setQuestion(''); setResponse(''); setSpecRef('');
        setRaisedBy(''); setSentTo(''); setDateRaised(undefined); setResponseDue(undefined);
        setStatus('draft'); setPriority('medium'); setCostImpact(false); setCostNote('');
        setProjectId(defaultProjectId || projects[0]?.id || '');
      }
    }
  }, [open, initial, defaultProjectId, projects]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !projectId) return;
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
        // The register derives the semantic event from its own write — without the
        // before/after status a change here is invisible to a Mission watching the
        // RFI, and completion waits for the fallback sweep. The tool path has
        // always emitted it; the register never did.
        emitDataChanged(
          { type: 'rfi', action: 'update', id: initial.id, projectId: initial.projectId || projectId },
          {
            origin: 'user',
            previous: { status: initial.status },
            current: { status: updated?.status ?? status },
          },
        );
        toast.success(t('registers:rfiUpdated'));
      } else {
        const rfi = await tauriAdapter.invoke<any>('rfi:create', payload);
        if (rfi) emitDataChanged({ type: 'rfi', action: 'create', id: rfi.id, projectId });
        toast.success(t('registers:rfiCreated'));
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      console.error('[RfiForm] save failed:', err);
      toast.error(t('registers:rfiSaveFailed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? t('registers:editRfi') : t('registers:newRfi')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-3 py-2">
          {/* Row 1: Project */}
          <div className="grid gap-1.5">
            <Label>{t('common:project')}</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder={t('registers:selectProject')} /></SelectTrigger>
              <SelectContent>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {/* Row 2: RFI No + Subject */}
          <div className="grid grid-cols-4 gap-3">
            <div className="grid gap-1.5 col-span-1">
              <Label>{t('registers:rfiNo')}</Label>
              <Input value={rfiNo} onChange={(e) => setRfiNo(e.target.value)} placeholder="RFI-001" />
            </div>
            <div className="grid gap-1.5 col-span-3">
              <Label>{t('registers:subjectRequired')}</Label>
              <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={t('registers:subjectPlaceholder')} required />
            </div>
          </div>
          {/* Row 3: Spec Ref + Priority + Status */}
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('registers:specReference')}</Label>
              <Input value={specRef} onChange={(e) => setSpecRef(e.target.value)} placeholder={t('registers:specRefPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('common:priority')}</Label>
              <Select value={priority} onValueChange={(v) => setPriority(v as RfiPriority)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{t('registers:priorityLow')}</SelectItem>
                  <SelectItem value="medium">{t('registers:priorityMedium')}</SelectItem>
                  <SelectItem value="high">{t('registers:priorityHigh')}</SelectItem>
                  <SelectItem value="critical">{t('registers:priorityCritical')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>{t('common:status')}</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as RfiStatus)}>
                <SelectTrigger data-testid="rfi-status-select"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.keys(STATUS_CONFIG).map((k) => <SelectItem key={k} value={k}>{t(STATUS_LABEL_KEY[k as RfiStatus])}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {/* Row 4: Raised By + Sent To */}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('registers:raisedBy')}</Label>
              <Input value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} placeholder={t('registers:raisedByPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('registers:sentTo')}</Label>
              <Input value={sentTo} onChange={(e) => setSentTo(e.target.value)} placeholder={t('registers:sentToPlaceholder')} />
            </div>
          </div>
          {/* Row 5: Dates */}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('registers:dateRaised')}</Label>
              <DatePicker date={dateRaised} setDate={setDateRaised} placeholder={t('registers:pickDate')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('registers:responseDue')}</Label>
              <DatePicker date={responseDue} setDate={setResponseDue} placeholder={t('registers:pickDate')} />
            </div>
          </div>
          {/* Question */}
          <div className="grid gap-1.5">
            <Label>{t('registers:questionDescription')}</Label>
            <Textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={3} placeholder={t('registers:questionPlaceholder')} />
          </div>
          {/* Response */}
          <div className="grid gap-1.5">
            <Label>{t('registers:responseReceived')}</Label>
            <Textarea value={response} onChange={(e) => setResponse(e.target.value)} rows={2} placeholder={t('registers:responsePlaceholder')} />
          </div>
          {/* Cost Impact */}
          <div className="flex items-center gap-3">
            <input
              id="costImpact"
              type="checkbox"
              checked={costImpact}
              onChange={(e) => setCostImpact(e.target.checked)}
              className="h-4 w-4 rounded border-input"
            />
            <Label htmlFor="costImpact" className="cursor-pointer flex items-center gap-1.5">
              <DollarSign className="h-3.5 w-3.5" />{t('registers:hasCostImpact')}
            </Label>
          </div>
          {costImpact && (
            <div className="grid gap-1.5">
              <Label>{t('registers:costImpactNote')}</Label>
              <Input value={costNote} onChange={(e) => setCostNote(e.target.value)} placeholder={t('registers:costImpactNotePlaceholder')} />
            </div>
          )}
          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common:cancel')}</Button>
            <Button type="submit" data-testid="rfi-save" disabled={loading || !subject.trim() || !projectId}>
              {loading ? t('common:saving') : initial ? t('registers:saveChanges') : t('registers:createRfi')}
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

function RfiDetailDialog({ rfi, onClose, onEdit }: { rfi: Rfi | null; onClose: () => void; onEdit: (r: Rfi) => void }) {
  const { t } = useTranslation(['registers', 'common']);
  if (!rfi) return null;
  const sc = statusCfg(rfi.status, t);
  const isOverdue = isOverdueRfi(rfi);
  return (
    <Dialog open={!!rfi} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[620px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="flex-1">
              <DialogTitle>{rfi.rfiNo ? `RFI ${rfi.rfiNo}` : 'RFI'} — {rfi.subject}</DialogTitle>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                  {sc.label}
                </span>
                <span className={`text-xs font-medium ${PRIORITY_COLOR[rfi.priority]}`}>
                  {priorityLabel(rfi.priority, t)}
                </span>
              </div>
            </div>
            <Button size="sm" variant="outline" className="shrink-0 mt-0.5" onClick={() => { onEdit(rfi); onClose(); }}>
              <Edit2 className="h-3.5 w-3.5 mr-1.5" />{t('common:edit')}
            </Button>
          </div>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-2">
          <Field label={t('common:project')} value={rfi.projectName || rfi.projectId} />
          <Field label={t('registers:rfiNo')} value={rfi.rfiNo} />
          <Field label={t('registers:specReference')} value={rfi.specRef} />
          <Field label={t('registers:raisedBy')} value={rfi.raisedBy} />
          <Field label={t('registers:sentTo')} value={rfi.sentTo} />
          <Field label={t('registers:dateRaised')} value={rfi.dateRaised ? formatDate(rfi.dateRaised) : null} />
          <Field label={t('registers:responseDue')} value={rfi.responseDue ? `${formatDate(rfi.responseDue)}${isOverdue ? t('registers:overdueInlineSuffix') : ''}` : null} />
          <Field label={t('registers:question')} value={rfi.question} block />
          <Field label={t('registers:response')} value={rfi.response} block />
          {rfi.costImpact && (
            <div className="col-span-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">{t('registers:costImpactNote')}</div>
              <div className="text-sm text-amber-600 dark:text-amber-400">
                {t('registers:hasCostImpactNote')}{rfi.costNote ? ` — ${rfi.costNote}` : ''}
              </div>
            </div>
          )}
        </div>
        <RelatedItemsSection type="rfi-tasks" sourceId={rfi.id} subject={rfi.subject} rfiNo={rfi.rfiNo} projectId={rfi.projectId} />
        <ChainSuggestionBanner suggestions={getRfiChainSuggestions(rfi)} />
      </DialogContent>
    </Dialog>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export function RfiLog() {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common', 'project']);
  const [rfis, setRfis] = useState<Rfi[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [missions, setMissions] = useState<ScheduledIntent[]>([]);
  const [monitoringBusyId, setMonitoringBusyId] = useState<string | null>(null);
  const commitmentRuntime = useCommitmentRuntimeSnapshot();
  const missionRuntimeActive = missionRuntimeIsLive(commitmentRuntime);
  // A Mission on a Frozen/Closed project is DEFERRED, so the loop being live is
  // not enough for a per-row "Monitoring" badge. An unknown project fails
  // closed for the badge (it does not hide the RFI itself).
  const missionActiveForProject = (projectId: string): boolean => {
    const project = projects.find((p) => p.id === projectId);
    return missionRuntimeActive && !!project && isManageableProject(project);
  };
  const [loading, setLoading] = useState(true);
  /** The register read failed — shown as a failure, never as "no RFIs". */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Rfi | null>(null);
  const [deleting, setDeleting] = useState<Rfi | null>(null);
  const [viewing, setViewing] = useState<Rfi | null>(null);

  // Filters
  const [projectFilter, setProjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [compact, setCompact] = useState(false);
  const [showCols, setShowCols] = useState({ raisedBy: true, sentTo: true });
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([]);
  const [csvImporting, setCsvImporting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [backfillOpen, setBackfillOpen] = useState(false);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [projectFilter, statusFilter, priorityFilter, overdueOnly, search]);

  // Stage 2 — ground "this RFI" from the open/selected row. CONTEXT only. A
  // closed detail dialog clears the kind; the page's unmount clears it too.
  useEffect(() => {
    const store = useAtlasContextStore.getState();
    if (viewing) {
      store.publishCurrentObject({
        kind: 'rfi',
        id: viewing.id,
        projectId: viewing.projectId,
        title: viewing.subject,
        source: 'open',
      });
    } else {
      store.clearCurrentObject('rfi');
    }
    const selected = rfis
      .filter((r) => selectedIds.has(r.id))
      .map((r) => ({
        kind: 'rfi' as const,
        id: r.id,
        projectId: r.projectId,
        title: r.subject,
        source: 'selected' as const,
      }));
    store.setSelectedObjectsForKind('rfi', selected);
    const surfaceProject = viewing?.projectId ?? (selected.length === 1 ? selected[0].projectId : null);
    store.setSurfaceProject(surfaceProject ?? null);
  }, [viewing, selectedIds, rfis]);

  useEffect(
    () => () => {
      const store = useAtlasContextStore.getState();
      store.clearKind('rfi');
      store.setSurfaceProject(null);
    },
    []
  );

  const load = useCallback(async () => {
    try {
      const [rfiList, projList, missionList] = await Promise.all([
        tauriAdapter.invoke<any[]>('rfi:list', {}),
        tauriAdapter.invoke<Project[]>('project:list', {}),
        // A Mission read failure must NOT blank the log — the Atlas column
        // degrades to "not monitored", which is honest.
        ipc.scheduledIntent.list().catch(() => [] as ScheduledIntent[]),
      ]);
      const projs = projList || [];
      setProjects(projs);
      setRfis((rfiList || []).map((r: any) => backendToRfi(r, projs)));
      setMissions(missionList || []);
      setLoadError(null);
    } catch (err) {
      console.error('[RfiLog] load failed:', err);
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  // Initialize filters from URL query params
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const urlProject = params.get('projectId');
    const urlStatus = params.get('status');
    const urlOverdue = params.get('overdue');
    if (urlProject) setProjectFilter(urlProject);
    if (urlStatus) setStatusFilter(urlStatus);
    if (urlOverdue === 'true') setOverdueOnly(true);
    if (urlProject || urlStatus || urlOverdue) {
      window.location.hash = '#/rfis';
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const handler = (e: Event) => {
      const { type } = (e as CustomEvent<DataChangedDetail>).detail;
      if (type === 'rfi' || type === 'all') load();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await tauriAdapter.invoke('rfi:delete', deleting.id);
      emitDataChanged({ type: 'rfi', action: 'delete', id: deleting.id });
      toast.success(t('registers:rfiDeleted'));
      setDeleting(null);
      load();
    } catch {
      toast.error(t('common:deleteFailed'));
    }
  };

  /**
   * "Monitor resolution" — the same deterministic door as the project's RFI tab
   * (ATLAS_PM_WORKFLOWS.md workflow #2), for the cross-project log. The clicked
   * row already owns the canonical project + RFI id, so nothing is resolved by
   * name and no model is involved. An existing Mission is reported, not
   * duplicated.
   */
  const handleMonitor = async (r: Rfi) => {
    if (pickRfiResolutionMission(missions, r.id)) {
      toast.info(t('project:atlasAlreadyMonitoring', { label: r.rfiNo || r.subject }));
      return;
    }
    setMonitoringBusyId(r.id);
    try {
      const result = await startRfiResolutionMonitoring({ projectId: r.projectId, rfi: r });
      if (!result.ok) {
        if (result.reason === 'not-awaiting-response') {
          toast.error(t('project:atlasRfiMonitorNotPossible', { status: statusCfg(r.status, t).label }));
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
        emitDataChanged({ type: 'event', action: 'create', id: result.mission.id, projectId: r.projectId });
        if (!missionRuntimeActive) {
          // P1-03 — the Mission is saved; it is not being monitored.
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
      console.error('[RfiLog] monitor failed:', error);
      toast.error(t('project:atlasMonitorFailed'), String(error));
    } finally {
      setMonitoringBusyId(null);
    }
  };

  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      const lines = text.split(/\r?\n/).filter(Boolean);
      if (lines.length < 2) { toast.error(t('registers:csvHeaderRowRequired')); return; }
      const headers = lines[0].split(',').map((h) => h.replace(/^"|"$/g, '').trim().toLowerCase());
      const rows = lines.slice(1).map((line) => {
        const vals = line.match(/(".*?"|[^,]+|(?<=,)(?=,)|(?<=,)$|^(?=,))/g) || [];
        const row: Record<string, string> = {};
        headers.forEach((h, i) => { row[h] = (vals[i] || '').replace(/^"|"$/g, '').trim(); });
        return row;
      }).filter((r) => r['subject'] || r['rfi no.'] || r['rfi no']);
      setCsvRows(rows);
      setCsvModalOpen(true);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCsvImport = async () => {
    if (!csvRows.length) return;
    setCsvImporting(true);
    let created = 0;
    const defaultProjectId = projects.find((p) => p.status === 'active')?.id || projects[0]?.id || '';
    try {
      for (const row of csvRows) {
        const subject = row['subject'] || row['rfi subject'] || '';
        if (!subject) continue;
        // FINAL_READINESS_AUDIT.md P1: `p.name.includes(projectName)` matches
        // EVERY project when the CSV's "project" column is blank (an empty
        // string is a substring of anything), so a row with no project cell
        // silently landed in `projects[0]` — not even the active-project
        // default — and an ambiguous partial name picked whichever project
        // the array happened to return first. Shares `resolveWriteTarget`
        // with every other project-name resolution in the app: exact name
        // wins, a unique partial resolves, anything else (including a blank
        // column) falls to the SAME default this page already used for "no
        // project column at all" — never an arbitrary guess.
        const projectNameRaw = row['project'] || '';
        const projectMatch = projectNameRaw
          ? resolveWriteTarget(projects, projectNameRaw, (p: any) => p.name, 'project', 'project')
          : null;
        const projectId = (projectMatch?.kind === 'resolved' ? projectMatch.entity.id : null) || defaultProjectId;
        const parseDue = (val: string) => { const d = new Date(val); return isNaN(d.getTime()) ? null : d.getTime(); };
        await tauriAdapter.invoke('rfi:create', {
          rfiNo: row['rfi no.'] || row['rfi no'] || row['rfino'] || '',
          subject,
          question: row['question'] || '',
          response: row['response'] || '',
          specRef: row['spec. reference'] || row['spec reference'] || row['specref'] || '',
          raisedBy: row['raised by'] || row['raisedby'] || '',
          sentTo: row['sent to'] || row['sentto'] || '',
          dateRaised: parseDue(row['date raised'] || row['dateraised'] || ''),
          responseDue: parseDue(row['response due'] || row['responsedue'] || ''),
          status: (row['status'] || 'submitted') as RfiStatus,
          priority: (row['priority'] || 'medium') as RfiPriority,
          costImpact: (row['cost impact'] || '').toLowerCase() === 'yes',
          costNote: row['cost note'] || '',
          projectId,
        });
        created++;
      }
      emitDataChanged({ type: 'rfi', action: 'create', id: '' });
      toast.success(created === 1 ? t('registers:importRfiCountOne', { n: created }) : t('registers:importRfiCountOther', { n: created }));
      setCsvModalOpen(false);
      setCsvRows([]);
      load();
    } catch (err) {
      toast.error(t('registers:csvImportFailed'));
      console.error('[RfiLog] CSV import error:', err);
    } finally {
      setCsvImporting(false);
    }
  };

  // Frozen/closed projects are set aside — from the rows AND from every count
  // on this page, or a closed job's RFIs would keep the red "overdue" badge lit.
  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const visibility = partitionByProjectVisibility(rfis, (r) => r.projectId, parked, { showParked, explicitProjectId: projectFilter });
  const inView = visibility.visible;

  const filtered = inView.filter((r) => {
    if (projectFilter !== 'all' && r.projectId !== projectFilter) return false;
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (priorityFilter !== 'all' && r.priority !== priorityFilter) return false;
    // The shared predicate — the hand-rolled open set here omitted the legacy
    // `open`/`pending` rows `rfiStatus.ts` counts as awaiting a response.
    if (overdueOnly && !isOverdueRfi(r)) return false;
    if (search && !r.subject.toLowerCase().includes(search.toLowerCase()) &&
        !r.rfiNo.toLowerCase().includes(search.toLowerCase()) &&
        !r.sentTo.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const allSelected = filtered.length > 0 && filtered.every((rfi) => selectedIds.has(rfi.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((r) => r.id)));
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
      const byId = new Map(rfis.map((r) => [r.id, r]));
      const outcome = await applyToSelection(selectedIds, async (id) => {
        const updated = await tauriAdapter.invoke<any>('rfi:update', { id, data: { status } });
        // ONE semantic event per row that actually landed, carrying its own
        // canonical id and before/after status. The previous batched
        // `emitDataChanged({ id: '' })` carried no identity, so a Mission
        // watching any of these RFIs saw nothing and waited for the fallback
        // sweep — even when the batch was exactly "close these RFIs".
        emitDataChanged(
          { type: 'rfi', action: 'update', id, projectId: byId.get(id)?.projectId },
          {
            origin: 'user',
            previous: { status: byId.get(id)?.status },
            current: { status: updated?.status ?? status },
          },
        );
        return updated;
      });

      const partial = describePartialFailure(outcome);
      if (partial) {
        toast.error(t('registers:bulkStatusFailed'), partial);
        setSelectedIds(new Set(outcome.failedIds));
      } else {
        toast.success(t('registers:bulkStatusUpdated', { status: t(STATUS_LABEL_KEY[status as RfiStatus]), n: outcome.succeeded }));
        setSelectedIds(new Set());
      }
      load();
    } finally {
      setBulkDeleting(false);
    }
  };

  // Vocabulary comes from rfiStatus.ts, never retyped here — a register must not
  // offer a status it cannot render.
  const bulkStatusOptions = RFI_STATUSES.map((s) => ({ value: s, label: t(STATUS_LABEL_KEY[s]) }));

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      for (const id of selectedIds) {
        await tauriAdapter.invoke('rfi:delete', id);
      }
      emitDataChanged({ type: 'rfi', action: 'delete', id: '' });
      toast.success(selectedIds.size === 1 ? t('registers:deletedRfiCountOne', { n: selectedIds.size }) : t('registers:deletedRfiCountOther', { n: selectedIds.size }));
      setSelectedIds(new Set());
      load();
    } catch {
      toast.error(t('registers:bulkDeleteFailed'));
    } finally {
      setBulkDeleting(false);
    }
  };

  const hasFilters = projectFilter !== 'all' || statusFilter !== 'all' || priorityFilter !== 'all' || overdueOnly || !!search;

  const counts = Object.fromEntries(
    (['draft','submitted','under_review','answered','closed'] as RfiStatus[]).map((s) => [s, inView.filter((r) => r.status === s).length])
  ) as Record<RfiStatus, number>;

  const overdue = inView.filter((r) => isOverdueRfi(r)).length;

  const defaultProjectId = projects.find((p) => p.status === 'active')?.id;

  return (
    <div className="flex flex-col h-full">
      <div className="px-6 pt-3">
        <AtlasCurrentTargetChip
          projectId={projectFilter !== 'all' ? projectFilter : undefined}
          kinds={['rfi']}
        />
      </div>
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b shrink-0">
        <div className="flex items-center gap-3">
          <ClipboardList className="h-5 w-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">{t('registers:rfiLogTitle')}</h1>
            <p className="text-xs text-muted-foreground">{t('registers:rfiLogSubtitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {overdue > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300 px-3 py-1 text-xs font-semibold">
              <AlertTriangle className="h-3 w-3" />{t('registers:overdueCountLabel', { n: overdue })}
            </span>
          )}
          <button
            onClick={() => setCompact(c => !c)}
            className={`h-8 px-2.5 rounded border text-xs font-medium transition-colors ${compact ? 'bg-primary/10 border-primary/30 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
            title={t('registers:toggleCompactRows')}
          >
            {compact ? t('registers:comfortable') : t('registers:compact')}
          </button>
          <button
            onClick={() => setShowCols(s => ({ ...s, raisedBy: !s.raisedBy }))}
            className={`h-8 px-2.5 rounded border text-xs font-medium transition-colors ${!showCols.raisedBy ? 'bg-muted border-border text-muted-foreground line-through' : 'border-border text-muted-foreground hover:text-foreground'}`}
            title={t('registers:toggleRaisedByColumn')}
          >{t('registers:fromColumnShort')}</button>
          <button
            onClick={() => setShowCols(s => ({ ...s, sentTo: !s.sentTo }))}
            className={`h-8 px-2.5 rounded border text-xs font-medium transition-colors ${!showCols.sentTo ? 'bg-muted border-border text-muted-foreground line-through' : 'border-border text-muted-foreground hover:text-foreground'}`}
            title={t('registers:toggleSentToColumn')}
          >{t('registers:toColumnShort')}</button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const pName = projectFilter !== 'all' ? projects.find(p => p.id === projectFilter)?.name : t('registers:allProjects');
            const ok = printRfiRegister(filtered, pName || t('registers:allProjects'), t);
            if (ok) toast.success(t('registers:reportSentToPrinter')); else toast.error(t('registers:printDialogFailed'));
          }} disabled={filtered.length === 0}>
            <Printer className="h-3.5 w-3.5" />{t('registers:reportButton')}
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const ok = exportRfisToCSV(filtered, t);
            if (ok) toast.success(filtered.length === 1 ? t('registers:exportedRfisToCsvOne', { n: filtered.length }) : t('registers:exportedRfisToCsvOther', { n: filtered.length })); else toast.error(t('registers:csvExportFailed'));
          }} disabled={filtered.length === 0}>
            <Download className="h-3.5 w-3.5" />CSV
          </Button>
          <label title={t('registers:importRfisFromCsv')}>
            <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs pointer-events-none" asChild>
              <span><Upload className="h-3.5 w-3.5" />{t('common:import')}</span>
            </Button>
            <input type="file" accept=".csv" className="hidden" onChange={handleCsvFile} />
          </label>
          {projectFilter !== 'all' && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 h-8 text-xs"
              onClick={() => setBackfillOpen(true)}
              title="Number unnumbered RFIs in this project (preview first)"
            >
              <Hash className="h-3.5 w-3.5" />Number RFIs
            </Button>
          )}
          <Button onClick={() => { setEditing(null); setFormOpen(true); }} size="sm" className="gap-1.5">
            <Plus className="h-4 w-4" />{t('registers:newRfi')}
          </Button>
        </div>
      </div>

      <RfiNumberBackfillDialog
        open={backfillOpen}
        onOpenChange={setBackfillOpen}
        projectId={projectFilter !== 'all' ? projectFilter : ''}
        onApplied={load}
      />

      {/* Status summary strip */}
      <div className="flex gap-3 px-6 py-3 border-b bg-muted/30 shrink-0 overflow-x-auto">
        {(['draft','submitted','under_review','answered','closed'] as RfiStatus[]).map((s) => {
          const cfg = STATUS_CONFIG[s];
          const Icon = cfg.icon;
          return (
            <button
              key={s}
              onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border transition-all ${statusFilter === s ? 'ring-2 ring-primary' : ''} ${cfg.color}`}
            >
              <Icon className="h-3 w-3" />
              {t(STATUS_LABEL_KEY[s])}
              <span className="font-bold ml-0.5">{counts[s] || 0}</span>
            </button>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground self-center">{t('registers:totalCount', { n: inView.length })}</span>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-2 px-6 py-2 border-b shrink-0 flex-wrap">
        <Filter className="h-3.5 w-3.5 text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('registers:rfiSearchPlaceholder')} className="h-7 w-52 text-sm" />
        <Select value={projectFilter} onValueChange={setProjectFilter}>
          <SelectTrigger className="h-7 w-40 text-xs"><SelectValue placeholder={t('registers:allProjects')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('registers:allProjects')}</SelectItem>
            {projects.map((p) => <SelectItem key={p.id} value={p.id}>{projectOptionLabel(p)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
          <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder={t('registers:allPriorities')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('registers:allPriorities')}</SelectItem>
            <SelectItem value="low">{t('registers:priorityLow')}</SelectItem>
            <SelectItem value="medium">{t('registers:priorityMedium')}</SelectItem>
            <SelectItem value="high">{t('registers:priorityHigh')}</SelectItem>
            <SelectItem value="critical">{t('registers:priorityCritical')}</SelectItem>
          </SelectContent>
        </Select>
        {overdueOnly && (
          <button
            onClick={() => setOverdueOnly(false)}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-700"
          >
            {t('registers:overdueOnlyFilter')} <X className="h-2.5 w-2.5" />
          </button>
        )}
        {hasFilters && (
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setProjectFilter('all'); setStatusFilter('all'); setPriorityFilter('all'); setOverdueOnly(false); setSearch(''); }}>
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
        ) : loadError ? (
          // A failed read rendered as the "no RFIs yet" empty state — so a
          // database problem looked like a project with no RFIs, on the
          // contractual register the whole ÍST 35 workflow turns on.
          <div className="flex flex-col items-center justify-center h-60 gap-3" data-testid="rfi-load-error">
            <AlertTriangle className="h-10 w-10 text-red-400/60" />
            <p className="text-sm text-red-300">{t('registers:loadFailed')}</p>
            <p className="text-xs text-muted-foreground max-w-md text-center break-words">{loadError}</p>
            <Button size="sm" variant="outline" onClick={() => { setLoadError(null); void load(); }}>
              {t('common:retry')}
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-60 gap-3 text-muted-foreground">
            <HelpCircle className="h-10 w-10 opacity-30" />
            {/* "No RFIs yet" would be false when rows are only set aside. */}
            <p className="text-sm">{hasFilters || visibility.hiddenCount > 0 ? t('registers:noRfisMatchFilters') : t('registers:noRfisYet')}</p>
            {!hasFilters && visibility.hiddenCount === 0 && <Button size="sm" onClick={() => { setEditing(null); setFormOpen(true); }}>{t('registers:newRfi')}</Button>}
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
                <th className="px-3 py-2 w-8">
                  <input
                    type="checkbox"
                    className="rounded border-border w-4 h-4 cursor-pointer"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="text-left px-4 py-2 w-24">{t('registers:rfiNo')}</th>
                <th className="text-left px-4 py-2">{t('registers:subject')}</th>
                {showCols.raisedBy && <th className="text-left px-4 py-2 w-28">{t('registers:raisedBy')}</th>}
                {showCols.sentTo && <th className="text-left px-4 py-2 w-32">{t('registers:sentTo')}</th>}
                <th className="text-left px-4 py-2 w-28">{t('registers:due')}</th>
                <th className="text-left px-4 py-2 w-36">{t('common:status')}</th>
                <th className="text-left px-4 py-2 w-28">{t('project:atlasColumn')}</th>
                <th className="px-4 py-2 w-20"></th>
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {filtered.map((r) => {
                  const sc = statusCfg(r.status, t);
                  const StatusIcon = sc.icon;
                  // Was hand-rolled: `!['answered','closed'].includes(status)`,
                  // which counts a REJECTED RFI — and any unknown status — as
                  // still overdue. Ask the shared predicate.
                  const isOverdue = isOverdueRfi(r);
                  return (
                      <motion.tr
                        key={r.id}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="border-b hover:bg-muted/40 transition-colors group cursor-pointer"
                        onClick={() => setViewing(r)}
                      >
                        <td className={`px-3 ${compact ? 'py-1' : 'py-2.5'}`} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="rounded border-border w-4 h-4 cursor-pointer"
                            checked={selectedIds.has(r.id)}
                            onChange={() => {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(r.id)) next.delete(r.id); else next.add(r.id);
                                return next;
                              });
                            }}
                          />
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="font-mono text-xs font-semibold">{r.rfiNo || '—'}</div>
                          {!compact && <div className={`text-xs font-medium ${PRIORITY_COLOR[r.priority]}`}>{priorityLabel(r.priority, t)}</div>}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="font-medium line-clamp-1">{r.subject}</div>
                          {!compact && <div className="text-xs text-muted-foreground">{r.specRef}</div>}
                        </td>
                        {showCols.raisedBy && <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs`}>{r.raisedBy || '—'}</td>}
                        {showCols.sentTo && <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs`}>{r.sentTo || '—'}</td>}
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs`}>
                          {r.responseDue ? (
                            <span className={isOverdue ? 'text-red-600 font-semibold' : 'text-muted-foreground'}>
                              {formatDate(r.responseDue)}
                              {isOverdue && ' ⚠'}
                            </span>
                          ) : '—'}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                            <StatusIcon className="h-3 w-3" />{sc.label}
                          </span>
                          {r.costImpact && <span className="ml-1 text-xs text-orange-600" title={t('registers:costImpact')}>💰</span>}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`} onClick={(e) => e.stopPropagation()} data-testid="rfi-atlas-cell">
                          <AtlasMonitoringCell
                                      state={rfiResolutionMonitoringState(
                                        pickRfiResolutionMission(missions, r.id),
                                        missionActiveForProject(r.projectId),
                                      )}
                            stateLabel={(state) => t(ATLAS_STATE_LABEL_KEY[state])}
                            monitorLabel={t('project:monitorResolutionButton')}
                            monitorTitle={t('project:monitorResolutionHint')}
                            busy={monitoringBusyId === r.id}
                            canMonitor={isResolvableRfi(r)}
                            onMonitor={() => void handleMonitor(r)}
                            testIdPrefix="rfi"
                          />
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button variant="ghost" size="icon" className="h-6 w-6" title={t('registers:printRfiTooltip')} onClick={(e) => { e.stopPropagation(); printRfi(r, t); }}>
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" data-testid="rfi-edit" onClick={(e) => { e.stopPropagation(); setEditing(r); setFormOpen(true); }}>
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setDeleting(r); }}>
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

      <RfiDetailDialog rfi={viewing} onClose={() => setViewing(null)} onEdit={(r) => { setEditing(r); setFormOpen(true); }} />

      <RfiForm
        open={formOpen}
        onOpenChange={setFormOpen}
        initial={editing}
        projects={projects}
        defaultProjectId={defaultProjectId}
        onSaved={load}
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={t('registers:deleteRfiTitle')}
        description={t('registers:deleteRfiConfirmDescription', { ref: deleting?.rfiNo || deleting?.subject })}
        confirmText={t('common:delete')}
        variant="destructive"
        onConfirm={handleDelete}
      />

      {/* CSV Import Preview Dialog */}
      <Dialog open={csvModalOpen} onOpenChange={(v) => !csvImporting && setCsvModalOpen(v)}>
        <DialogContent className="sm:max-w-2xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>{t('registers:importRfisFromCsv')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{csvRows.length === 1 ? t('registers:csvRowsDetectedOne', { n: csvRows.length }) : t('registers:csvRowsDetectedOther', { n: csvRows.length })}</p>
          <div className="overflow-auto flex-1 rounded border text-xs">
            <table className="w-full">
              <thead className="bg-muted sticky top-0">
                <tr>
                  {[t('registers:rfiNo'), t('registers:subject'), t('common:status'), t('common:priority'), t('common:project')].map((h) => (
                    <th key={h} className="text-left px-3 py-2 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {csvRows.slice(0, 20).map((row, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-3 py-1.5">{row['rfi no.'] || row['rfi no'] || '—'}</td>
                    <td className="px-3 py-1.5 max-w-[200px] truncate">{row['subject'] || '—'}</td>
                    <td className="px-3 py-1.5">{row['status'] || 'submitted'}</td>
                    <td className="px-3 py-1.5">{row['priority'] || 'medium'}</td>
                    <td className="px-3 py-1.5 max-w-[120px] truncate">{row['project'] || t('registers:defaultProjectLabel')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {csvRows.length > 20 && <p className="text-xs text-muted-foreground">{t('registers:showingFirstRows', { shown: 20, total: csvRows.length })}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCsvModalOpen(false)} disabled={csvImporting}>{t('common:cancel')}</Button>
            <Button onClick={handleCsvImport} disabled={csvImporting}>
              {csvImporting ? t('registers:importingEllipsis') : (csvRows.length === 1 ? t('registers:importRfiCountOne', { n: csvRows.length }) : t('registers:importRfiCountOther', { n: csvRows.length }))}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
