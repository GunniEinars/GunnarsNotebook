import { useState, useEffect, useCallback } from 'react';
import { printHtmlReport, downloadCSV } from '../lib/exportUtils';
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
  Square,
  CheckSquare2,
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
import type { Project } from '@/shared/types';
import type { Rfi as RfiWire } from '../lib/bindings';

// ── Types ─────────────────────────────────────────────────────────────────────

export type RfiStatus = 'draft' | 'submitted' | 'under_review' | 'answered' | 'closed' | 'rejected';
export type RfiPriority = 'low' | 'medium' | 'high' | 'critical';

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

const STATUS_CONFIG: Record<RfiStatus, { label: string; color: string; icon: React.ComponentType<any> }> = {
  draft:        { label: 'Draft',        color: 'bg-muted text-muted-foreground border-border',                      icon: MessageSquare },
  submitted:    { label: 'Submitted',    color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',      icon: HelpCircle },
  under_review: { label: 'Under Review', color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300', icon: Clock },
  answered:     { label: 'Answered',     color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',   icon: CheckCircle2 },
  closed:       { label: 'Closed',       color: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',       icon: CheckCircle2 },
  rejected:     { label: 'Rejected',     color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',           icon: XCircle },
};

// Safe accessor — an RFI whose status isn't in STATUS_CONFIG (legacy/dirty data) must
// not crash the page; fall back to a neutral chip showing the raw status string.
function statusCfg(status: string): { label: string; color: string; icon: React.ComponentType<any> } {
  return STATUS_CONFIG[status as RfiStatus]
    ?? { label: status || 'Unknown', color: 'bg-muted text-muted-foreground border-border', icon: STATUS_CONFIG.draft.icon };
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

function exportRfisToCSV(rfis: Rfi[]): boolean {
  const headers = ['RFI No.', 'Subject', 'Status', 'Priority', 'Raised By', 'Sent To', 'Date Raised', 'Response Due', 'Cost Impact', 'Project', 'Question', 'Response'];
  const rows = rfis.map(r => [
    r.rfiNo, r.subject, statusCfg(r.status).label, r.priority,
    r.raisedBy, r.sentTo,
    r.dateRaised ? new Date(r.dateRaised).toLocaleDateString('en-GB') : '',
    r.responseDue ? new Date(r.responseDue).toLocaleDateString('en-GB') : '',
    r.costImpact ? 'Yes' : 'No',
    r.projectName || r.projectId, r.question, r.response,
  ]);
  return downloadCSV(headers, rows, `rfi-log-${new Date().toISOString().slice(0, 10)}.csv`);
}

function printRfiRegister(rfis: Rfi[], projectName = 'All Projects'): boolean {
  const fmtDate = (ms: number | null) => ms ? new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  const now = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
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
    open: rfis.filter(r => ['submitted', 'under_review'].includes(r.status)).length,
    answered: rfis.filter(r => r.status === 'answered' || r.status === 'closed').length,
    overdue: rfis.filter(r => r.responseDue && r.responseDue < today && !['answered', 'closed', 'rejected'].includes(r.status)).length,
    costImpact: rfis.filter(r => r.costImpact).length,
  };

  const tableRows = rfis.map((r, i) => {
    const overdue = r.responseDue && r.responseDue < today && !['answered', 'closed', 'rejected'].includes(r.status);
    return `<tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}${overdue ? ';border-left:3px solid #ef4444' : ''}">
      <td style="font-weight:700;font-family:monospace;color:#0f172a;white-space:nowrap">${r.rfiNo || '—'}</td>
      <td style="font-weight:600;color:#0f172a">${r.subject}</td>
      <td><span style="display:inline-block;padding:1px 7px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[r.status]};color:${statusColor[r.status]};border:1px solid ${statusColor[r.status]}40">${statusCfg(r.status).label}</span></td>
      <td style="font-weight:700;color:${priorityColor[r.priority]}">${r.priority.charAt(0).toUpperCase() + r.priority.slice(1)}</td>
      <td style="color:#475569;font-size:8.5pt">${r.raisedBy || '—'}</td>
      <td style="color:#475569;font-size:8.5pt">${r.sentTo || '—'}</td>
      <td style="color:#64748b;white-space:nowrap;font-size:8.5pt">${fmtDate(r.dateRaised)}</td>
      <td style="color:${overdue ? '#ef4444' : '#64748b'};font-weight:${overdue ? '700' : '400'};white-space:nowrap;font-size:8.5pt">${fmtDate(r.responseDue)}${overdue ? ' ⚠' : ''}</td>
      <td style="text-align:center;color:${r.costImpact ? '#ea580c' : '#94a3b8'};font-weight:${r.costImpact ? '700' : '400'}">${r.costImpact ? '✓' : '—'}</td>
    </tr>`;
  }).join('');

  const detailSections = rfis
    .filter(r => r.question || r.response)
    .map(r => {
      const overdue = r.responseDue && r.responseDue < today && !['answered', 'closed', 'rejected'].includes(r.status);
      return `<div class="detail-card">
        <div class="detail-header">
          <span class="detail-ref">${r.rfiNo || '—'}</span>
          <span class="detail-subject">${r.subject}</span>
          <span style="margin-left:auto;display:flex;gap:6px;align-items:center">
            <span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[r.status]};color:${statusColor[r.status]};border:1px solid ${statusColor[r.status]}40">${statusCfg(r.status).label}</span>
            <span style="font-weight:700;color:${priorityColor[r.priority]};font-size:8pt">${r.priority.toUpperCase()}</span>
          </span>
        </div>
        <div class="detail-meta">
          Raised by: <strong>${r.raisedBy || '—'}</strong> &nbsp;·&nbsp;
          Sent to: <strong>${r.sentTo || '—'}</strong> &nbsp;·&nbsp;
          Date raised: <strong>${fmtDate(r.dateRaised)}</strong> &nbsp;·&nbsp;
          Response due: <strong style="color:${overdue ? '#ef4444' : 'inherit'}">${fmtDate(r.responseDue)}${overdue ? ' ⚠ OVERDUE' : ''}</strong>
          ${r.specRef ? ` &nbsp;·&nbsp; Spec Ref: <strong>${r.specRef}</strong>` : ''}
          ${r.costImpact ? ` &nbsp;·&nbsp; <span style="color:#ea580c;font-weight:700">⚑ Cost Impact${r.costNote ? ': ' + r.costNote : ''}</span>` : ''}
        </div>
        ${r.question ? `<div class="detail-section"><div class="detail-label">Question</div><div class="detail-text">${r.question}</div></div>` : ''}
        ${r.response ? `<div class="detail-section" style="background:#f0fdf4;border-left-color:#22c55e"><div class="detail-label" style="color:#16a34a">Response</div><div class="detail-text">${r.response}</div></div>` : ''}
      </div>`;
    }).join('');

  const html = `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<title>RFI Log — ${projectName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 landscape;margin:12mm 14mm}
  body{font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}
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
    <div class="report-title">RFI Log</div>
    <div class="report-sub">${projectName}</div>
  </div>
  <div class="report-date">Generated ${now}<br>${rfis.length} RFI${rfis.length !== 1 ? 's' : ''}</div>
</div>

<div class="stats">
  <div class="stat"><div class="stat-val">${summary.total}</div><div class="stat-lbl">Total RFIs</div></div>
  <div class="stat" style="background:#eff6ff;border-color:#bfdbfe"><div class="stat-val" style="color:#2563eb">${summary.open}</div><div class="stat-lbl">Open</div></div>
  <div class="stat" style="background:#f0fdf4;border-color:#bbf7d0"><div class="stat-val" style="color:#16a34a">${summary.answered}</div><div class="stat-lbl">Answered / Closed</div></div>
  <div class="stat" style="background:#fef2f2;border-color:#fecaca"><div class="stat-val" style="color:#dc2626">${summary.overdue}</div><div class="stat-lbl">Overdue</div></div>
  <div class="stat" style="background:#fff7ed;border-color:#fed7aa"><div class="stat-val" style="color:#ea580c">${summary.costImpact}</div><div class="stat-lbl">Cost Impact</div></div>
</div>

<div class="section-title">RFI Register</div>
<table>
  <thead><tr>
    <th style="width:70px">RFI No.</th>
    <th>Subject</th>
    <th style="width:100px">Status</th>
    <th style="width:70px">Priority</th>
    <th style="width:100px">Raised By</th>
    <th style="width:110px">Sent To</th>
    <th style="width:75px">Date Raised</th>
    <th style="width:80px">Due</th>
    <th style="width:40px;text-align:center">Cost</th>
  </tr></thead>
  <tbody>${tableRows || '<tr><td colspan="9" style="text-align:center;color:#94a3b8;font-style:italic;padding:16px">No RFIs logged.</td></tr>'}</tbody>
</table>

${detailSections ? `
  <div class="page-break"></div>
  <div class="section-title" style="margin-top:0">RFI Details</div>
  ${detailSections}
` : ''}

<div class="footer">
  <span>RFI Log — ${projectName}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>
</body></html>`;

  return printHtmlReport(html);
}

function printRfi(r: Rfi) {
  const sc = statusCfg(r.status);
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
  @media print { @page { size: A4; margin: 20mm; } body { padding: 0; } button { display: none; } }
</style></head><body>
<div class="header">
  <div>
    <p style="font-size:10px;color:#888;text-transform:uppercase;font-weight:700;margin-bottom:4px;">Request for Information</p>
    <h1>${r.rfiNo ? `RFI ${r.rfiNo}` : 'RFI'}</h1>
    <p class="subtitle">${r.projectName || r.projectId} &nbsp;&bull;&nbsp; ${new Date().toLocaleDateString()}</p>
  </div>
  <span class="badge">${sc.label}</span>
</div>
<p class="subject">${r.subject}</p>
<div class="grid2">
  <div class="field"><label>Raised By</label><span>${r.raisedBy || '—'}</span></div>
  <div class="field"><label>Sent To</label><span>${r.sentTo || '—'}</span></div>
  <div class="field"><label>Date Raised</label><span>${r.dateRaised ? new Date(r.dateRaised).toLocaleDateString() : '—'}</span></div>
  <div class="field"><label>Response Due</label><span>${r.responseDue ? new Date(r.responseDue).toLocaleDateString() : '—'}</span></div>
  <div class="field"><label>Priority</label><span style="font-weight:600;">${r.priority.charAt(0).toUpperCase() + r.priority.slice(1)}</span></div>
  <div class="field"><label>Spec. Reference</label><span>${r.specRef || '—'}</span></div>
</div>
${r.question ? `<div class="section"><div class="section-title">Question</div><p>${r.question.replace(/\n/g, '<br>')}</p></div>` : ''}
${r.response ? `<div class="section"><div class="section-title">Response</div><p>${r.response.replace(/\n/g, '<br>')}</p></div>` : ''}
${r.costImpact ? `<div class="cost-alert">⚠ Cost Impact${r.costNote ? ` — ${r.costNote}` : ''}</div>` : ''}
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
        await tauriAdapter.invoke('rfi:update', { id: initial.id, data: payload });
        emitDataChanged({ type: 'rfi', action: 'update', id: initial.id });
        toast.success('RFI updated');
      } else {
        const rfi = await tauriAdapter.invoke<any>('rfi:create', payload);
        if (rfi) emitDataChanged({ type: 'rfi', action: 'create', id: rfi.id });
        toast.success('RFI created');
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      console.error('[RfiForm] save failed:', err);
      toast.error('Failed to save RFI');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit RFI' : 'New RFI'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-3 py-2">
          {/* Row 1: Project */}
          <div className="grid gap-1.5">
            <Label>Project</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder="Select project" /></SelectTrigger>
              <SelectContent>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {/* Row 2: RFI No + Subject */}
          <div className="grid grid-cols-4 gap-3">
            <div className="grid gap-1.5 col-span-1">
              <Label>RFI No.</Label>
              <Input value={rfiNo} onChange={(e) => setRfiNo(e.target.value)} placeholder="RFI-001" />
            </div>
            <div className="grid gap-1.5 col-span-3">
              <Label>Subject *</Label>
              <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Brief RFI subject" required />
            </div>
          </div>
          {/* Row 3: Spec Ref + Priority + Status */}
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>Spec. Reference</Label>
              <Input value={specRef} onChange={(e) => setSpecRef(e.target.value)} placeholder="Clause / Drawing ref" />
            </div>
            <div className="grid gap-1.5">
              <Label>Priority</Label>
              <Select value={priority} onValueChange={(v) => setPriority(v as RfiPriority)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="critical">Critical</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as RfiStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_CONFIG).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {/* Row 4: Raised By + Sent To */}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Raised By</Label>
              <Input value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} placeholder="Your name / team" />
            </div>
            <div className="grid gap-1.5">
              <Label>Sent To</Label>
              <Input value={sentTo} onChange={(e) => setSentTo(e.target.value)} placeholder="Client / consultant" />
            </div>
          </div>
          {/* Row 5: Dates */}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Date Raised</Label>
              <DatePicker date={dateRaised} setDate={setDateRaised} placeholder="Pick date" />
            </div>
            <div className="grid gap-1.5">
              <Label>Response Due</Label>
              <DatePicker date={responseDue} setDate={setResponseDue} placeholder="Pick date" />
            </div>
          </div>
          {/* Question */}
          <div className="grid gap-1.5">
            <Label>Question / Description</Label>
            <Textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={3} placeholder="Describe the question or clarification needed…" />
          </div>
          {/* Response */}
          <div className="grid gap-1.5">
            <Label>Response Received</Label>
            <Textarea value={response} onChange={(e) => setResponse(e.target.value)} rows={2} placeholder="Fill in when response is received…" />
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
              <DollarSign className="h-3.5 w-3.5" />Has Cost / Programme Impact
            </Label>
          </div>
          {costImpact && (
            <div className="grid gap-1.5">
              <Label>Cost / Impact Note</Label>
              <Input value={costNote} onChange={(e) => setCostNote(e.target.value)} placeholder="Estimated cost or programme impact…" />
            </div>
          )}
          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={loading || !subject.trim() || !projectId}>
              {loading ? 'Saving…' : initial ? 'Save Changes' : 'Create RFI'}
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
  if (!rfi) return null;
  const sc = statusCfg(rfi.status);
  const isOverdue = rfi.responseDue && rfi.responseDue < Date.now() && !['answered', 'closed'].includes(rfi.status);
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
                  {rfi.priority.charAt(0).toUpperCase() + rfi.priority.slice(1)}
                </span>
              </div>
            </div>
            <Button size="sm" variant="outline" className="shrink-0 mt-0.5" onClick={() => { onEdit(rfi); onClose(); }}>
              <Edit2 className="h-3.5 w-3.5 mr-1.5" />Edit
            </Button>
          </div>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-2">
          <Field label="Project" value={rfi.projectName || rfi.projectId} />
          <Field label="RFI No." value={rfi.rfiNo} />
          <Field label="Spec. Reference" value={rfi.specRef} />
          <Field label="Raised By" value={rfi.raisedBy} />
          <Field label="Sent To" value={rfi.sentTo} />
          <Field label="Date Raised" value={rfi.dateRaised ? new Date(rfi.dateRaised).toLocaleDateString() : null} />
          <Field label="Response Due" value={rfi.responseDue ? `${new Date(rfi.responseDue).toLocaleDateString()}${isOverdue ? ' ⚠ Overdue' : ''}` : null} />
          <Field label="Question" value={rfi.question} block />
          <Field label="Response" value={rfi.response} block />
          {rfi.costImpact && (
            <div className="col-span-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Cost / Impact Note</div>
              <div className="text-sm text-amber-600 dark:text-amber-400">
                ⚠ Has cost/programme impact{rfi.costNote ? ` — ${rfi.costNote}` : ''}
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
  const [rfis, setRfis] = useState<Rfi[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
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

  useEffect(() => {
    setSelectedIds(new Set());
  }, [projectFilter, statusFilter, priorityFilter, overdueOnly, search]);

  const load = useCallback(async () => {
    try {
      const [rfiList, projList] = await Promise.all([
        tauriAdapter.invoke<any[]>('rfi:list', {}),
        tauriAdapter.invoke<Project[]>('project:list', {}),
      ]);
      const projs = projList || [];
      setProjects(projs);
      setRfis((rfiList || []).map((r: any) => backendToRfi(r, projs)));
    } catch (err) {
      console.error('[RfiLog] load failed:', err);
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
      toast.success('RFI deleted');
      setDeleting(null);
      load();
    } catch {
      toast.error('Failed to delete');
    }
  };

  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      const lines = text.split(/\r?\n/).filter(Boolean);
      if (lines.length < 2) { toast.error('CSV must have a header row and at least one data row'); return; }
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
        const projectName = (row['project'] || '').toLowerCase();
        const projectId = projects.find((p) => p.name.toLowerCase().includes(projectName))?.id || defaultProjectId;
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
      toast.success(`Imported ${created} RFI${created !== 1 ? 's' : ''}`);
      setCsvModalOpen(false);
      setCsvRows([]);
      load();
    } catch (err) {
      toast.error('Import failed');
      console.error('[RfiLog] CSV import error:', err);
    } finally {
      setCsvImporting(false);
    }
  };

  const filtered = rfis.filter((r) => {
    if (projectFilter !== 'all' && r.projectId !== projectFilter) return false;
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (priorityFilter !== 'all' && r.priority !== priorityFilter) return false;
    if (overdueOnly) {
      const openStatuses = ['draft', 'submitted', 'under_review'];
      if (!openStatuses.includes(r.status)) return false;
      if (!r.responseDue || r.responseDue >= Date.now()) return false;
    }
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

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      for (const id of selectedIds) {
        await tauriAdapter.invoke('rfi:delete', id);
      }
      emitDataChanged({ type: 'rfi', action: 'delete', id: '' });
      toast.success(`Deleted ${selectedIds.size} RFI${selectedIds.size !== 1 ? 's' : ''}`);
      setSelectedIds(new Set());
      load();
    } catch {
      toast.error('Bulk delete failed');
    } finally {
      setBulkDeleting(false);
    }
  };

  const hasFilters = projectFilter !== 'all' || statusFilter !== 'all' || priorityFilter !== 'all' || overdueOnly || !!search;

  const counts = Object.fromEntries(
    (['draft','submitted','under_review','answered','closed'] as RfiStatus[]).map((s) => [s, rfis.filter((r) => r.status === s).length])
  ) as Record<RfiStatus, number>;

  const overdue = rfis.filter((r) => r.responseDue && r.responseDue < Date.now() && !['answered','closed'].includes(r.status)).length;

  const defaultProjectId = projects.find((p) => p.status === 'active')?.id;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b shrink-0">
        <div className="flex items-center gap-3">
          <ClipboardList className="h-5 w-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">RFI Log</h1>
            <p className="text-xs text-muted-foreground">Requests for Information — track, send, and close</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {overdue > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300 px-3 py-1 text-xs font-semibold">
              <AlertTriangle className="h-3 w-3" />{overdue} overdue
            </span>
          )}
          <button
            onClick={() => setCompact(c => !c)}
            className={`h-8 px-2.5 rounded border text-xs font-medium transition-colors ${compact ? 'bg-primary/10 border-primary/30 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
            title="Toggle compact rows"
          >
            {compact ? 'Comfortable' : 'Compact'}
          </button>
          <button
            onClick={() => setShowCols(s => ({ ...s, raisedBy: !s.raisedBy }))}
            className={`h-8 px-2.5 rounded border text-xs font-medium transition-colors ${!showCols.raisedBy ? 'bg-muted border-border text-muted-foreground line-through' : 'border-border text-muted-foreground hover:text-foreground'}`}
            title="Toggle Raised By column"
          >From</button>
          <button
            onClick={() => setShowCols(s => ({ ...s, sentTo: !s.sentTo }))}
            className={`h-8 px-2.5 rounded border text-xs font-medium transition-colors ${!showCols.sentTo ? 'bg-muted border-border text-muted-foreground line-through' : 'border-border text-muted-foreground hover:text-foreground'}`}
            title="Toggle Sent To column"
          >To</button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const pName = projectFilter !== 'all' ? projects.find(p => p.id === projectFilter)?.name : 'All Projects';
            const ok = printRfiRegister(filtered, pName);
            if (ok) toast.success('Report sent to printer'); else toast.error('Could not open print dialog');
          }} disabled={filtered.length === 0}>
            <Printer className="h-3.5 w-3.5" />Report
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const ok = exportRfisToCSV(filtered);
            if (ok) toast.success(`Exported ${filtered.length} RFI${filtered.length !== 1 ? 's' : ''} to CSV`); else toast.error('CSV export failed');
          }} disabled={filtered.length === 0}>
            <Download className="h-3.5 w-3.5" />CSV
          </Button>
          <label title="Import RFIs from CSV">
            <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs pointer-events-none" asChild>
              <span><Upload className="h-3.5 w-3.5" />Import</span>
            </Button>
            <input type="file" accept=".csv" className="hidden" onChange={handleCsvFile} />
          </label>
          <Button onClick={() => { setEditing(null); setFormOpen(true); }} size="sm" className="gap-1.5">
            <Plus className="h-4 w-4" />New RFI
          </Button>
        </div>
      </div>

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
              {cfg.label}
              <span className="font-bold ml-0.5">{counts[s] || 0}</span>
            </button>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground self-center">{rfis.length} total</span>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-2 px-6 py-2 border-b shrink-0 flex-wrap">
        <Filter className="h-3.5 w-3.5 text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search subject, RFI no…" className="h-7 w-52 text-sm" />
        <Select value={projectFilter} onValueChange={setProjectFilter}>
          <SelectTrigger className="h-7 w-40 text-xs"><SelectValue placeholder="All Projects" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Projects</SelectItem>
            {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
          <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder="All Priorities" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Priorities</SelectItem>
            <SelectItem value="low">Low</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="critical">Critical</SelectItem>
          </SelectContent>
        </Select>
        {overdueOnly && (
          <button
            onClick={() => setOverdueOnly(false)}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-700"
          >
            Overdue only <X className="h-2.5 w-2.5" />
          </button>
        )}
        {hasFilters && (
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setProjectFilter('all'); setStatusFilter('all'); setPriorityFilter('all'); setOverdueOnly(false); setSearch(''); }}>
            <X className="h-3 w-3" />Clear
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{filtered.length} of {rfis.length}</span>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-60 gap-3 text-muted-foreground">
            <HelpCircle className="h-10 w-10 opacity-30" />
            <p className="text-sm">{hasFilters ? 'No RFIs match your filters.' : 'No RFIs yet. Create your first one.'}</p>
            {!hasFilters && <Button size="sm" onClick={() => { setEditing(null); setFormOpen(true); }}>New RFI</Button>}
          </div>
        ) : (
          <>
          {selectedIds.size > 0 && (
            <div className="mx-4 mt-3 mb-1 flex items-center gap-3 px-3 py-2 rounded-lg bg-primary/5 border border-primary/20">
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
                <th className="px-3 py-2 w-8">
                  <input
                    type="checkbox"
                    className="rounded border-border w-4 h-4 cursor-pointer"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="text-left px-4 py-2 w-24">RFI No.</th>
                <th className="text-left px-4 py-2">Subject</th>
                {showCols.raisedBy && <th className="text-left px-4 py-2 w-28">Raised By</th>}
                {showCols.sentTo && <th className="text-left px-4 py-2 w-32">Sent To</th>}
                <th className="text-left px-4 py-2 w-28">Due</th>
                <th className="text-left px-4 py-2 w-36">Status</th>
                <th className="px-4 py-2 w-20"></th>
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {filtered.map((r) => {
                  const sc = statusCfg(r.status);
                  const StatusIcon = sc.icon;
                  const isOverdue = r.responseDue && r.responseDue < Date.now() && !['answered','closed'].includes(r.status);
                  return (
                    <>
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
                          {!compact && <div className={`text-xs font-medium ${PRIORITY_COLOR[r.priority]}`}>{r.priority}</div>}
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
                              {new Date(r.responseDue).toLocaleDateString()}
                              {isOverdue && ' ⚠'}
                            </span>
                          ) : '—'}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                            <StatusIcon className="h-3 w-3" />{sc.label}
                          </span>
                          {r.costImpact && <span className="ml-1 text-xs text-orange-600" title="Has cost impact">💰</span>}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button variant="ghost" size="icon" className="h-6 w-6" title="Print RFI" onClick={(e) => { e.stopPropagation(); printRfi(r); }}>
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={(e) => { e.stopPropagation(); setEditing(r); setFormOpen(true); }}>
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setDeleting(r); }}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </motion.tr>
                    </>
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
        title="Delete RFI"
        description={`Delete RFI "${deleting?.rfiNo || deleting?.subject}"? This cannot be undone.`}
        confirmText="Delete"
        variant="destructive"
        onConfirm={handleDelete}
      />

      {/* CSV Import Preview Dialog */}
      <Dialog open={csvModalOpen} onOpenChange={(v) => !csvImporting && setCsvModalOpen(v)}>
        <DialogContent className="sm:max-w-2xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Import RFIs from CSV</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{csvRows.length} row{csvRows.length !== 1 ? 's' : ''} detected. Review before importing:</p>
          <div className="overflow-auto flex-1 rounded border text-xs">
            <table className="w-full">
              <thead className="bg-muted sticky top-0">
                <tr>
                  {['RFI No.', 'Subject', 'Status', 'Priority', 'Project'].map((h) => (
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
                    <td className="px-3 py-1.5 max-w-[120px] truncate">{row['project'] || '(default)'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {csvRows.length > 20 && <p className="text-xs text-muted-foreground">Showing first 20 of {csvRows.length} rows</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCsvModalOpen(false)} disabled={csvImporting}>Cancel</Button>
            <Button onClick={handleCsvImport} disabled={csvImporting}>
              {csvImporting ? 'Importing…' : `Import ${csvRows.length} RFI${csvRows.length !== 1 ? 's' : ''}`}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
